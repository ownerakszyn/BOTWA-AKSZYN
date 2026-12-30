/**
 * Panel admin jadibot sederhana (HTML tanpa framework).
 * Aktif hanya jika JADIBOT_ADMIN_PORT diisi.
 * - Token tidak pernah diterima lewat query string: pakai header x-admin-token
 *   atau field form login (POST /login) yang membuat sesi cookie HttpOnly.
 * - Setiap form memakai nonce CSRF per sesi; percobaan auth gagal dibatasi.
 * - Default bind 127.0.0.1 (JADIBOT_ADMIN_HOST untuk LAN).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db from '../../db.js';
import { formatRupiah } from '../../helpers.js';
import {
  confirmManualOrder,
  rejectManualOrder,
  jbPlans,
  jbStoreAddon,
  testAndSaveInstanceGateway,
  setInstanceGatewayEnabled,
  resetInstanceGateway,
  gatewayInfo
} from './payment.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const SESSION_TTL_MS = 30 * 60 * 1000;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_MAX = 10;
const MAX_BODY_BYTES = 16 * 1024;

const escapeHtml = (value = '') =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function safeEqual(a = '', b = '') {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      out[part.slice(0, idx).trim()] = decodeURIComponent(raw);
    } catch {
      // Cookie rusak diabaikan, bukan bikin handler error.
    }
  }
  return out;
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Body terlalu besar.'), { code: 'BODY_TOO_LARGE' });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function contentTypeFor(filePath = '') {
  const ext = path.extname(String(filePath)).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.pdf') return 'application/pdf';
  return 'application/octet-stream';
}

export function createJadibotAdminHandler({ manager, config: cfg = config, now = () => Date.now(), logger = null } = {}) {
  const sessions = new Map(); // sid -> { csrf, expiresAt, flash }
  const failures = new Map(); // ip -> { count, resetAt }
  const proofRoot = path.resolve(ROOT, cfg.jadibot?.proofDir || 'data/jadibot-proof');
  const trustProxy = Boolean(cfg.jadibot?.adminTrustProxy);

  function clientIp(req) {
    if (trustProxy) {
      const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (forwarded) return forwarded;
    }
    return String(req.socket?.remoteAddress || 'unknown');
  }

  function isHttpsRequest(req) {
    if (req.socket?.encrypted) return true;
    if (!trustProxy) return false;
    return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
  }

  function isRateLimited(ip, at) {
    const entry = failures.get(ip);
    if (!entry) return false;
    if (entry.resetAt <= at) {
      failures.delete(ip);
      return false;
    }
    return entry.count >= FAIL_MAX;
  }

  function recordFailure(ip, at) {
    const entry = failures.get(ip);
    if (!entry || entry.resetAt <= at) failures.set(ip, { count: 1, resetAt: at + FAIL_WINDOW_MS });
    else entry.count += 1;
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const token = cfg.jadibot?.adminToken || '';
    const at = now();
    const ip = clientIp(req);
    const method = req.method || 'GET';

    const respond = (status, body, type = 'text/html; charset=utf-8', headers = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
      res.end(body);
    };

    if (!token) {
      respond(403, 'Panel admin nonaktif: JADIBOT_ADMIN_TOKEN belum diisi.', 'text/plain; charset=utf-8');
      return;
    }

    const loginPage = (message = '') =>
      `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Admin Jadibot</title></head><body>` +
      `<h1>Panel Admin Jadibot</h1>${message ? `<p>${escapeHtml(message)}</p>` : ''}` +
      `<form method="POST" action="/login"><label>Token admin <input type="password" name="token" autocomplete="current-password" required></label> <button>Masuk</button></form>` +
      `</body></html>`;

    // Sesi panel dari cookie.
    const cookies = parseCookies(req.headers.cookie || '');
    const sid = cookies.jadibot_admin || '';
    let session = sid ? sessions.get(sid) : null;
    if (session && session.expiresAt <= at) {
      sessions.delete(sid);
      session = null;
    }

    // Login (field form) — satu-satunya tempat token boleh dikirim di body.
    if (method === 'POST' && url.pathname === '/login') {
      if (isRateLimited(ip, at)) {
        respond(429, 'Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.', 'text/plain; charset=utf-8');
        return;
      }
      let body;
      try {
        body = new URLSearchParams(await readBody(req));
      } catch {
        respond(400, 'Permintaan tidak valid.', 'text/plain; charset=utf-8');
        return;
      }
      const provided = body.get('token') || '';
      if (!safeEqual(provided, token)) {
        recordFailure(ip, at);
        respond(401, loginPage('Token admin salah.'), 'text/html; charset=utf-8');
        return;
      }
      failures.delete(ip);
      const newSid = crypto.randomBytes(24).toString('hex');
      sessions.set(newSid, { csrf: crypto.randomBytes(16).toString('hex'), expiresAt: at + SESSION_TTL_MS, flash: '' });
      // Batasi jumlah sesi agar memori tidak tumbuh tanpa batas.
      if (sessions.size > 50) {
        const oldest = [...sessions.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt).slice(0, sessions.size - 50);
        for (const [key] of oldest) sessions.delete(key);
      }
      const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
      respond(303, '', 'text/plain; charset=utf-8', {
        Location: '/',
        'Set-Cookie': `jadibot_admin=${newSid}; HttpOnly; SameSite=Strict${secureFlag}; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
      });
      return;
    }

    // Token di query string tidak pernah diterima sebagai auth.
    if (!session && url.searchParams.has('token')) {
      recordFailure(ip, at);
      respond(401, 'Token di query string tidak didukung. Pakai header x-admin-token atau form login.', 'text/plain; charset=utf-8');
      return;
    }

    // Auth: sesi cookie valid ATAU header x-admin-token (API). Query token ditolak.
    const headerToken = req.headers['x-admin-token'];
    const hasHeaderAuth = headerToken !== undefined && safeEqual(String(headerToken), token);
    const authed = Boolean(session) || hasHeaderAuth;
    if (!authed) {
      if (headerToken !== undefined && !hasHeaderAuth) recordFailure(ip, at);
      if (isRateLimited(ip, at)) {
        respond(429, 'Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.', 'text/plain; charset=utf-8');
        return;
      }
      if (method === 'GET' && url.pathname === '/') {
        respond(200, loginPage(), 'text/html; charset=utf-8');
        return;
      }
      respond(401, 'Akses ditolak. Token admin salah.', 'text/plain; charset=utf-8');
      return;
    }
    if (method === 'GET' && url.pathname === '/') {
      const flash = session?.flash || '';
      if (session) session.flash = '';
      const csrf = session?.csrf || '';
      const csrfField = csrf ? `<input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">` : '';
      const instances = db.listJbInstances();
      const orders = db.listJbOrders().slice(-50).reverse();
      const plans = jbPlans();
      const addon = jbStoreAddon();
      const gatewayCell = (record) => {
        const gw = gatewayInfo(record);
        const key = escapeHtml(record.key);
        const statusText = gw.configured
          ? `${gw.provider} <code>${escapeHtml(gw.masked)}</code> (${gw.enabled ? 'aktif' : 'nonaktif'})${gw.hasWebhookSecret ? ' • webhook secret: ada' : ''}`
          : 'Anda belum mengatur API key';
        // Hanya tombol nonaktif/aktif, reset, dan form set manual. Tidak ada tombol lihat key.
        const toggle = gw.configured
          ? `<form method="POST" action="/gateway">${csrfField}<input type="hidden" name="number" value="${key}"><input type="hidden" name="action" value="${gw.enabled ? 'off' : 'on'}"><button>${gw.enabled ? 'Nonaktifkan' : 'Aktifkan'}</button></form>` +
            `<form method="POST" action="/gateway">${csrfField}<input type="hidden" name="number" value="${key}"><input type="hidden" name="action" value="reset"><button>Reset</button></form>`
          : '';
        const setForm =
          `<form method="POST" action="/gateway">${csrfField}<input type="hidden" name="number" value="${key}"><input type="hidden" name="action" value="set">` +
          `<input name="provider" value="sekalipay" size="8" placeholder="provider">` +
          `<input name="baseUrl" placeholder="https://.../api" size="18">` +
          `<input name="apiKey" type="password" placeholder="api key" autocomplete="off" size="14">` +
          `<input name="webhookSecret" type="password" placeholder="webhook secret (opsional)" autocomplete="off" size="14">` +
          `<button>Set Key</button></form>`;
        return `<td>${statusText}<br>${toggle}${setForm}</td>`;
      };
      const rows = instances
        .map((record) => {
          const left = Math.max(0, Number(record.expiresAt || 0) - at);
          const days = Math.ceil(left / 86_400_000);
          return `<tr><td>${escapeHtml(record.number || record.key)}</td><td>${escapeHtml(record.status)}${
            record.stopReason ? `<br><small>${escapeHtml(record.stopReason)}</small>` : ''
          }</td><td>${escapeHtml(record.plan || '-')}</td><td>${days} hari</td><td>${escapeHtml(
            record.storeActive && Number(record.storeExpiresAt || 0) > at ? 'aktif' : 'nonaktif'
          )}</td>${gatewayCell(record)}<td><form method="POST" action="/stop">${csrfField}<input type="hidden" name="number" value="${escapeHtml(
            record.key
          )}"><button>Stop</button></form></td></tr>`;
        })
        .join('');
      const proofCell = (order) => {
        if (!order.proofPath) return order.bukti ? `<small>${escapeHtml(order.bukti)} (tanpa file)</small>` : '-';
        const href = `/proof?id=${encodeURIComponent(order.id)}`;
        if (order.proofType === 'image') {
          return `<a href="${href}"><img src="${href}" alt="Bukti ${escapeHtml(order.id)}" width="120"></a>`;
        }
        return `<a href="${href}">Unduh bukti</a>`;
      };
      const orderRows = orders
        .map(
          (order) =>
            `<tr><td>${escapeHtml(order.id)}</td><td>${escapeHtml(order.type)}</td><td>${escapeHtml(order.number)}</td><td>${escapeHtml(
              order.paket
            )}</td><td>${escapeHtml(formatRupiah(order.harga))}</td><td>${escapeHtml(order.status)}</td><td>${escapeHtml(
              order.method
            )}</td><td>${proofCell(order)}</td><td>${
              order.status === 'PENDING' && order.method === 'manual'
                ? `<form method="POST" action="/order/confirm">${csrfField}<input type="hidden" name="id" value="${escapeHtml(
                    order.id
                  )}"><button>Konfirmasi</button></form><form method="POST" action="/order/reject">${csrfField}<input type="hidden" name="id" value="${escapeHtml(
                    order.id
                  )}"><button>Tolak</button></form>`
                : ''
            }</td></tr>`
        )
        .join('');
      const planInputs = plans
        .map(
          (plan) =>
            `<label>${escapeHtml(plan.nama)} <input name="plan_${escapeHtml(plan.id)}" value="${escapeHtml(plan.harga)}" size="8"></label>`
        )
        .join(' ');
      respond(
        200,
        `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Admin Jadibot</title></head><body>
<h1>Panel Admin Jadibot</h1>
${flash ? `<p id="result"><strong>${escapeHtml(flash)}</strong></p>` : '<p id="result"></p>'}
<h2>Instance</h2>
<form method="POST" action="/stop-all">${csrfField}<button>Stop Semua</button></form>
<table border="1" cellpadding="4"><tr><th>Nomor</th><th>Status</th><th>Paket</th><th>Sisa</th><th>Store</th><th>Gateway</th><th>Aksi</th></tr>${
          rows || '<tr><td colspan="7">Belum ada instance</td></tr>'
        }</table>
<h2>Order</h2><table border="1" cellpadding="4"><tr><th>ID</th><th>Tipe</th><th>Nomor</th><th>Paket</th><th>Harga</th><th>Status</th><th>Metode</th><th>Bukti</th><th>Aksi</th></tr>${
          orderRows || '<tr><td colspan="9">Belum ada order</td></tr>'
        }</table>
<h2>Harga</h2><form method="POST" action="/prices">${csrfField}${planInputs} <label>Add-on Store <input name="store_price" value="${escapeHtml(
          addon.harga
        )}" size="8"></label> <button>Simpan Harga</button></form>
</body></html>`
      );
      return;
    }

    // Bukti pembayaran (gambar/dokumen) hanya untuk pemegang token/sesi.
    if (method === 'GET' && url.pathname === '/proof') {
      const order = db.getJbOrder(url.searchParams.get('id') || '');
      if (!order || !order.proofPath) {
        respond(404, 'Bukti tidak ditemukan.', 'text/plain; charset=utf-8');
        return;
      }
      const filePath = path.resolve(order.proofPath);
      if (!filePath.startsWith(proofRoot + path.sep) || !fs.existsSync(filePath)) {
        respond(404, 'File bukti tidak ditemukan.', 'text/plain; charset=utf-8');
        return;
      }
      const type = contentTypeFor(filePath);
      const disposition = String(type).startsWith('image/') ? 'inline' : 'attachment';
      const fileName = path.basename(filePath);
      respond(200, fs.readFileSync(filePath), type, {
        'Content-Disposition': `${disposition}; filename="${fileName}"`
      });
      return;
    }

    if (method === 'POST') {
      let body;
      try {
        body = new URLSearchParams(await readBody(req));
      } catch {
        respond(400, 'Permintaan tidak valid.', 'text/plain; charset=utf-8');
        return;
      }
      // CSRF untuk aksi berbasis sesi cookie.
      if (session && !safeEqual(body.get('_csrf') || '', session.csrf)) {
        respond(403, 'Token CSRF tidak valid. Muat ulang halaman.', 'text/plain; charset=utf-8');
        return;
      }
      const finish = (ok, message) => {
        if (session) {
          session.flash = message;
          respond(303, '', 'text/plain; charset=utf-8', { Location: '/' });
        } else {
          respond(ok ? 200 : 400, message, 'text/plain; charset=utf-8');
        }
      };
      try {
        if (url.pathname === '/stop-all') {
          const result = await manager.stopAll({ reason: 'Stop semua dari panel admin' });
          finish(true, `Stop semua: ${result.stopped}/${result.total} instance dihentikan.`);
          return;
        }
        if (url.pathname === '/stop') {
          const result = await manager.stopInstance(body.get('number') || '', {
            reason: 'Dihentikan dari panel admin',
            byOwner: true
          });
          finish(result.ok, result.ok ? `Instance ${body.get('number') || ''} dihentikan.` : result.error || 'Gagal.');
          return;
        }
        if (url.pathname === '/order/confirm') {
          const result = await confirmManualOrder(body.get('id') || '', { manager, now: now(), by: 'panel' });
          finish(result.ok, result.ok ? `Order ${body.get('id') || ''} dikonfirmasi dan diaktifkan.` : result.error || 'Gagal.');
          return;
        }
        if (url.pathname === '/order/reject') {
          const result = await rejectManualOrder(body.get('id') || '', {
            manager,
            now: now(),
            by: 'panel',
            reason: 'Ditolak dari panel admin'
          });
          finish(result.ok, result.ok ? `Order ${body.get('id') || ''} ditolak.` : result.error || 'Gagal.');
          return;
        }
        if (url.pathname === '/gateway') {
          const action = String(body.get('action') || '').toLowerCase();
          const number = body.get('number') || '';
          if (action === 'set') {
            const result = await testAndSaveInstanceGateway({
              number,
              provider: body.get('provider') || 'sekalipay',
              baseUrl: body.get('baseUrl') || '',
              apiKey: body.get('apiKey') || '',
              webhookSecret: body.get('webhookSecret') || '',
              now: now()
            });
            finish(result.ok, result.ok ? `Key gateway ${result.number} tersimpan (${result.masked}).` : result.error || 'Gagal menyimpan key.');
            return;
          }
          if (action === 'on' || action === 'off') {
            const result = setInstanceGatewayEnabled(number, action === 'on', now());
            finish(result.ok, result.ok ? `Gateway ${number} ${action === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.` : result.error || 'Gagal.');
            return;
          }
          if (action === 'reset') {
            const result = resetInstanceGateway(number, now());
            finish(result.ok, result.ok ? `Key gateway ${number} dihapus.` : result.error || 'Gagal.');
            return;
          }
          finish(false, 'Aksi gateway tidak dikenal.');
          return;
        }
        if (url.pathname === '/prices') {
          const prices = {};
          for (const plan of jbPlans()) {
            const value = Number(body.get(`plan_${plan.id}`));
            if (Number.isFinite(value) && value >= 0) prices[plan.id] = Math.round(value);
          }
          db.setSetting('jadibot.prices', prices);
          const storePrice = Number(body.get('store_price'));
          if (Number.isFinite(storePrice) && storePrice >= 0) {
            db.setSetting('jadibot.storeAddon', { ...jbStoreAddon(), harga: Math.round(storePrice) });
          }
          finish(true, 'Harga disimpan.');
          return;
        }
      } catch (error) {
        logger?.warn?.({ error: error.message }, 'jadibot: aksi panel admin gagal');
        if (session) {
          session.flash = 'Terjadi kesalahan.';
          respond(303, '', 'text/plain; charset=utf-8', { Location: '/' });
        } else {
          respond(500, 'Terjadi kesalahan.', 'text/plain; charset=utf-8');
        }
        return;
      }
    }
    respond(404, 'Tidak ditemukan.', 'text/plain; charset=utf-8');
  }

  // Bungkus agar error tak terduga dibalas 500, bukan promise gagal yang mematikan proses.
  return async function handle(req, res) {
    try {
      await handleRequest(req, res);
    } catch (error) {
      logger?.warn?.({ error: error.message }, 'jadibot: handler panel admin gagal');
      try {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Terjadi kesalahan.');
        }
      } catch {
        // Abaikan.
      }
    }
  };
}

export function startJadibotAdminServer({ manager, config: cfg = config, logger = null } = {}) {
  const port = Number(cfg.jadibot?.adminPort || 0);
  const token = cfg.jadibot?.adminToken || '';
  if (!port || !token) return null;
  const host = cfg.jadibot?.adminHost || '127.0.0.1';
  const server = http.createServer(createJadibotAdminHandler({ manager, config: cfg, logger }));
  server.on('error', (error) => logger?.warn?.({ error: error.message }, 'jadibot: panel admin gagal start'));
  server.listen(port, host, () => logger?.info?.({ port, host }, 'Panel admin jadibot aktif'));
  server.unref?.();
  return server;
}
