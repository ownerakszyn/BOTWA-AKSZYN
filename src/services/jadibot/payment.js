/**
 * Masa aktif, trial, paket, dan pembayaran jadibot.
 * Pembayaran otomatis memakai gateway milik instance jadibot (API key wajib
 * diatur pemiliknya sendiri). Pembayaran manual dikonfirmasi owner lewat chat
 * atau panel admin. Aktivasi selalu idempoten.
 */
import config from '../../../config.js';
import db, { flushDatabase } from '../../db.js';
import { formatRupiah, makeRefId } from '../../helpers.js';
import { getJadibotRuntime } from './runtime.js';
import { SekaliPayClient, unwrapData } from '../../sekalipay.js';
import { verifyWebhookSignature } from '../paymentGateway.js';
import {
  encryptSecret,
  emptyGateway,
  isValidBaseUrl,
  isValidGatewayKey,
  maskGatewayKey,
  decryptGatewayApiKey,
  decryptGatewayWebhookSecret
} from './gatewayVault.js';

export const DAY_MS = 86_400_000;
const PENDING_ORDER_TTL_MS = 24 * 3_600_000;
const PAID_STATUSES = new Set(['paid', 'completed', 'success', 'succeeded']);
const FAILED_STATUSES = new Set(['failed', 'canceled', 'cancelled', 'refunded', 'expired']);

const FLOW_HARI = new Set([3, 1]);

export const GATEWAY_KEY_MISSING_ERROR =
  'Anda belum mengatur API key. Atur lewat *!jadibotkey set <provider> <baseUrl> <apiKey>* di chat bot utama atau chat bot jadibot, atau pilih pembayaran manual.';

export function normalizeJbNumber(value = '') {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits;
}

export function isValidJbNumber(value = '') {
  const digits = normalizeJbNumber(value);
  return /^\d{8,15}$/.test(digits) && digits.startsWith('62') ? digits : '';
}

export function jbPlans() {
  const override = db.getSetting('jadibot.prices');
  const base = Array.isArray(config.jadibot?.plans) ? config.jadibot.plans : [];
  return base.map((plan) => {
    const price = Number(override?.[plan.id]);
    return { ...plan, harga: Number.isFinite(price) && price >= 0 ? price : plan.harga };
  });
}

export function findJbPlan(id = '') {
  const key = String(id || '').trim().toLowerCase();
  return jbPlans().find((plan) => plan.id === key) || null;
}

export function jbStoreAddon() {
  const override = db.getSetting('jadibot.storeAddon');
  const price = Number(override?.harga);
  const days = Number(override?.hari);
  const base = config.jadibot?.storeAddon || { harga: 20000, hari: 30 };
  return {
    harga: Number.isFinite(price) && price >= 0 ? price : base.harga,
    hari: Number.isFinite(days) && days > 0 ? days : base.hari
  };
}

export function trialUsed(number) {
  const key = normalizeJbNumber(number);
  const record = db.getJbInstance(key) || db.findJbInstanceByNumber(key);
  return Boolean(record?.trialUsed);
}

export function instanceStatusText(record, now = Date.now()) {
  if (!record) return 'Belum ada';
  const left = Number(record.expiresAt || 0) - now;
  const sisa = left > 0 ? `${Math.ceil(left / DAY_MS)} hari` : 'habis';
  const storeLeft = Number(record.storeExpiresAt || 0) - now;
  const store = record.storeActive && storeLeft > 0 ? `aktif (${Math.ceil(storeLeft / DAY_MS)} hari)` : 'tidak aktif';
  return `${record.status || '-'} • sisa ${sisa} • Store: ${store}`;
}

function notifyUser(manager, jid, text) {
  return manager?.notifyUser?.(jid, text);
}

function findInstanceRecordByNumber(number) {
  const digits = normalizeJbNumber(number);
  if (!digits) return null;
  return db.getJbInstance(digits) || db.findJbInstanceByNumber(digits) || null;
}

function keyFromJidLocal(jid = '') {
  return String(jid || '').replace(/@.*/, '').replace(/\D/g, '');
}

/**
 * Pilih client gateway milik instance jadibot (F17).
 * API key wajib diatur pemilik jadibot sendiri; tidak ada fallback ke gateway
 * bot utama. Bila key kosong/nonaktif/rusak hasilnya client null.
 */
export function resolveGatewayForRecord(record) {
  const gateway = record?.gateway || null;
  const empty = { client: null, via: 'none', gateway };
  if (!gateway?.enabled) return empty;
  const apiKey = decryptGatewayApiKey(gateway);
  if (!apiKey) return empty;
  try {
    const client = new SekaliPayClient({
      baseUrl: gateway.baseUrl || config.sekalipay.baseUrl,
      apiKey,
      logger: null,
      cacheFile: null,
      timeoutMs: Math.min(10000, Number(config.sekalipay.timeoutMs) || 10000)
    });
    return { client, via: 'instance', gateway };
  } catch {
    return empty;
  }
}

/** Uji koneksi gateway dengan timeout pendek; error mentah tidak dikembalikan ke chat. */
export async function testGatewayConnection({ baseUrl, apiKey, timeoutMs = 5000 } = {}) {
  try {
    const client = new SekaliPayClient({ baseUrl, apiKey, logger: null, cacheFile: null, timeoutMs });
    const response = await client.balance();
    const data = unwrapData(response);
    const balance = Number(data.balance ?? data.saldo ?? data.amount);
    return { ok: true, balance: Number.isFinite(balance) ? balance : null };
  } catch {
    return { ok: false, error: 'GATEWAY_TEST_FAILED' };
  }
}

/** Informasi gateway yang aman ditampilkan (tanpa key/secret). */
export function gatewayInfo(record) {
  const gw = record?.gateway || {};
  return {
    configured: Boolean(gw.apiKeyCipher),
    enabled: Boolean(gw.enabled),
    provider: gw.provider || 'sekalipay',
    masked: gw.masked || '',
    baseUrl: gw.baseUrl || '',
    hasWebhookSecret: Boolean(gw.webhookSecretCipher),
    updatedAt: Number(gw.updatedAt || 0)
  };
}

/** Status gateway instance termasuk uji saldo bila aktif (key tidak pernah ditampilkan). */
export async function instanceGatewayStatus(record) {
  const info = gatewayInfo(record);
  const result = { ...info, decryptOk: false, testOk: false, balance: null };
  if (!info.configured) return result;
  const key = decryptGatewayApiKey(record.gateway);
  if (!key) return result;
  result.decryptOk = true;
  if (info.enabled) {
    const test = await testGatewayConnection({ baseUrl: info.baseUrl || config.sekalipay.baseUrl, apiKey: key });
    if (test.ok) {
      result.testOk = true;
      result.balance = test.balance;
    }
  }
  return result;
}

/** Uji key lalu simpan terenkripsi ke record instance (dipakai chat dan panel admin). */
export async function testAndSaveInstanceGateway({
  number,
  provider = 'sekalipay',
  baseUrl = '',
  apiKey = '',
  webhookSecret = '',
  now = Date.now()
} = {}) {
  const record = findInstanceRecordByNumber(number);
  if (!record) return { ok: false, error: 'Instance tidak ditemukan.' };
  const providerName = String(provider || 'sekalipay').trim().toLowerCase();
  if (providerName !== 'sekalipay') return { ok: false, error: 'Provider belum didukung. Gunakan sekalipay.' };
  const url = String(baseUrl || '').trim();
  if (!isValidBaseUrl(url)) return { ok: false, error: 'Base URL tidak valid. Gunakan URL https:// publik, bukan http atau alamat internal.' };
  const key = String(apiKey || '').trim();
  if (!isValidGatewayKey(key)) return { ok: false, error: 'Format API key tidak valid.' };
  const test = await testGatewayConnection({ baseUrl: url, apiKey: key });
  if (!test.ok) return { ok: false, error: 'Key gateway gagal diuji. Cek provider, base URL, dan key lalu coba lagi.' };

  const old = record.gateway || {};
  const encryptedKey = encryptSecret(key);
  const gateway = {
    ...emptyGateway(),
    ...old,
    enabled: true,
    provider: providerName,
    baseUrl: url,
    apiKeyCipher: encryptedKey.cipher,
    apiKeyIv: encryptedKey.iv,
    apiKeyTag: encryptedKey.tag,
    masked: maskGatewayKey(key),
    updatedAt: now
  };
  if (webhookSecret) {
    const encryptedSecret = encryptSecret(String(webhookSecret));
    gateway.webhookSecretCipher = encryptedSecret.cipher;
    gateway.webhookSecretIv = encryptedSecret.iv;
    gateway.webhookSecretTag = encryptedSecret.tag;
  }
  db.setJbInstance(record.key, { gateway });
  flushDatabase();
  return { ok: true, gateway, masked: gateway.masked, provider: providerName, balance: test.balance, number: record.number || record.key };
}

/** Nyalakan/nonaktifkan key instance tanpa menghapus ciphertext. */
export function setInstanceGatewayEnabled(number, enabled, now = Date.now()) {
  const record = findInstanceRecordByNumber(number);
  if (!record) return { ok: false, error: 'Instance tidak ditemukan.' };
  const gateway = { ...emptyGateway(), ...(record.gateway || {}) };
  if (enabled && !gateway.apiKeyCipher) return { ok: false, error: 'Belum ada key gateway tersimpan. Set key dulu.' };
  gateway.enabled = Boolean(enabled);
  gateway.updatedAt = now;
  db.setJbInstance(record.key, { gateway });
  flushDatabase();
  return { ok: true, gateway, masked: gateway.masked || '', number: record.number || record.key };
}

/** Hapus key dan secret gateway instance; order otomatis berikutnya ditolak sampai key diatur lagi. */
export function resetInstanceGateway(number, now = Date.now()) {
  const record = findInstanceRecordByNumber(number);
  if (!record) return { ok: false, error: 'Instance tidak ditemukan.' };
  const gateway = { ...emptyGateway(), updatedAt: now };
  db.setJbInstance(record.key, { gateway });
  flushDatabase();
  return { ok: true, gateway, masked: '', number: record.number || record.key };
}

async function createAutoInvoice(order, resolved = {}) {
  const api = resolved.client;
  const via = resolved.via;
  if (!api || typeof api.topupBalance !== 'function') {
    return { ok: false, via, error: GATEWAY_KEY_MISSING_ERROR };
  }
  // Ref deterministik: sama dengan ID order. Jika respons hilang, ref tetap
  // tersimpan sehingga polling dan cek transaksi bisa memulihkan tagihan yang sama.
  const refId = order.payment_ref || order.id;
  // Pesan aman: detail error gateway (bisa memuat data merchant) tidak pernah masuk chat.
  const safeError = () => 'Gagal membuat tagihan otomatis. Coba lagi atau pilih pembayaran manual.';
  try {
    const response = await api.topupBalance({
      refId,
      code: config.jadibot.autoChannel,
      amount: order.harga
    });
    const data = unwrapData(response);
    const paymentRef = data.ref_id || refId;
    const qrLink = data.qr_link || null;
    const paymentLink = data.payment_link || data.payment_url || null;
    db.updateJbOrder(order.id, {
      payment_ref: paymentRef,
      invoice: { qrLink, paymentLink, invoice: data.invoice || null },
      invoiceError: '',
      gatewayVia: via
    });
    return { ok: true, paymentRef, qrLink, paymentLink, via };
  } catch (error) {
    const code = String(error?.code || '');
    if (
      ['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR', 'REF_ID_ALREADY_EXIST'].includes(code) &&
      typeof api.transaction === 'function'
    ) {
      try {
        const existing = await api.transaction(refId);
        const data = unwrapData(existing);
        if (data && (data.ref_id || data.invoice || data.status)) {
          const qrLink = data.qr_link || null;
          const paymentLink = data.payment_link || data.payment_url || null;
          db.updateJbOrder(order.id, {
            payment_ref: data.ref_id || refId,
            invoice: { qrLink, paymentLink, invoice: data.invoice || null },
            invoiceError: '',
            gatewayVia: via
          });
          return { ok: true, paymentRef: data.ref_id || refId, qrLink, paymentLink, recovered: true, via };
        }
      } catch {
        // Tagihan belum terbentuk; biarkan user mencoba lagi.
      }
    }
    db.updateJbOrder(order.id, { payment_ref: refId, invoiceError: safeError(), gatewayVia: via });
    return { ok: false, via, error: safeError() };
  }
}

// Verifikasi nominal pembayaran otomatis. price = nominal bersih (tanpa fee),
// amount = total bayar (termasuk fee). Jika price tidak dikirim webhook, cek ke gateway.
async function verifyPaidAmount(event, order, api) {
  const expected = Number(order.harga);
  const toNum = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
  const price = toNum(event.price);
  const amount = toNum(event.amount);
  if (price !== null) return Number.isFinite(price) && price === expected;
  if (amount !== null) {
    if (!Number.isFinite(amount) || amount < expected) return false;
    if (amount === expected) return true;
  }
  if (api && typeof api.transaction === 'function' && order.payment_ref) {
    try {
      const data = unwrapData(await api.transaction(order.payment_ref));
      const status = String(data.status || '').toLowerCase();
      if (!PAID_STATUSES.has(status)) return false;
      const apiPrice = toNum(data.price);
      const apiAmount = toNum(data.amount);
      if (apiPrice !== null) return apiPrice === expected;
      return apiAmount !== null && apiAmount >= expected;
    } catch {
      return false;
    }
  }
  return false;
}

export async function createJbOrder({
  type = 'bot',
  ownerJid = '',
  number = '',
  botNumber = '',
  planId = '',
  method = 'auto',
  now = Date.now()
} = {}) {
  const ownerNumber = String(ownerJid || '').replace(/@.*/, '').replace(/\D/g, '');
  // number/botNumber = nomor bot target (bukan nomor pemesan).
  const target = normalizeJbNumber(botNumber || number);
  if (!ownerNumber || !target) return { ok: false, error: 'Nomor bot tidak valid. Gunakan format 628xxxxxxxx.' };
  // Nomor bot milik akun lain tidak boleh dibelikan paket/add-on oleh akun ini.
  const targetRecord = findInstanceRecordByNumber(target);
  const targetOwner = keyFromJidLocal(targetRecord?.ownerJid) || String(targetRecord?.ownerNumber || '').replace(/\D/g, '');
  if (targetOwner && targetOwner !== ownerNumber) {
    return { ok: false, error: 'Nomor bot ini milik akun lain.' };
  }
  const orderMethod = method === 'manual' ? 'manual' : 'auto';
  const resolvedGateway = orderMethod === 'auto' ? resolveGatewayForRecord(targetRecord) : null;
  // API key wajib untuk order otomatis; tanpa key pesan jelas dan tidak ada order.
  if (orderMethod === 'auto' && !resolvedGateway.client) {
    return { ok: false, error: GATEWAY_KEY_MISSING_ERROR };
  }

  let paket;
  let harga;
  let days;
  if (type === 'store') {
    const addon = jbStoreAddon();
    paket = 'store';
    harga = addon.harga;
    days = addon.hari;
  } else {
    const plan = findJbPlan(planId);
    if (!plan) return { ok: false, error: 'Paket tidak tersedia.' };
    paket = plan.id;
    harga = plan.harga;
    days = plan.hari;
  }

  const id = makeRefId(type === 'store' ? 'JBS' : 'JB');
  const order = db.addJbOrder({
    id,
    type,
    ownerJid: String(ownerJid || ''),
    ownerNumber,
    number: target,
    paket,
    harga,
    days,
    method: orderMethod,
    status: 'PENDING',
    payment_ref: id,
    bukti: '',
    waktu: now,
    // Metadata instance target untuk memilih client gateway yang sama saat webhook/polling.
    instance_number: target,
    gatewayVia: orderMethod === 'auto' ? 'instance' : 'owner'
  });
  // Order baru langsung ditulis sinkron agar aman bila proses mati.
  flushDatabase();

  if (order.method === 'auto') {
    const invoice = await createAutoInvoice(order, resolvedGateway);
    if (!invoice.ok) {
      flushDatabase();
      return { ok: false, error: invoice.error, order: db.getJbOrder(id) };
    }
    flushDatabase();
    return { ok: true, order: db.getJbOrder(id), invoice };
  }
  return { ok: true, order };
}

/** Aktivasi order yang sudah PAID. Idempoten: order PAID tidak menambah masa aktif dua kali. */
export async function applyPaidOrder(order, { manager, now = Date.now() } = {}) {
  if (!order) return { ok: false, error: 'ORDER_NOT_FOUND' };
  if (order.status === 'PAID') return { ok: true, duplicate: true, order };
  if (['REJECTED', 'CANCELED', 'EXPIRED'].includes(order.status)) {
    return { ok: false, error: 'ORDER_NOT_PENDING' };
  }
  // Catat jalur pembayaran (instance/owner) dan komisi owner bila diaktifkan.
  const paidVia = order.gatewayVia === 'instance' ? 'instance' : 'owner';
  const paidPatch = { status: 'PAID', paidAt: now, updatedAt: now, paidVia };
  const commissionPercent = Math.min(100, Math.max(0, Number(config.jadibot.commissionPercent) || 0));
  if (paidVia === 'instance' && commissionPercent > 0) {
    // Hanya catatan laporan; tidak memotong saldo otomatis.
    paidPatch.commissionPercent = commissionPercent;
    paidPatch.commissionAmount = Math.round((Number(order.harga || 0) * commissionPercent) / 100);
  }
  db.updateJbOrder(order.id, paidPatch);
  // Tulis DB sinkron tepat setelah status PAID agar tidak hilang bila proses mati.
  flushDatabase();
  const days = Number(order.days) || 0;

  if (order.type === 'store') {
    const record = db.getJbInstance(order.number) || db.findJbInstanceByNumber(order.number) || null;
    const base = Math.max(now, Number(record?.storeExpiresAt || 0));
    const key = record?.key || order.number;
    db.setJbInstance(key, {
      ...(record || {}),
      key,
      ownerJid: record?.ownerJid || order.ownerJid || `${order.ownerNumber || order.number}@s.whatsapp.net`,
      number: record?.number || order.number,
      status: record?.status || 'PENDING',
      storeActive: true,
      storeExpiresAt: base + days * DAY_MS
    });
    flushDatabase();
    await notifyUser(manager, order.ownerJid, `✅ Add-on Store aktif untuk *${order.number}* sampai ${new Date(base + days * DAY_MS).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.`);
  } else {
    if (manager?.activate) {
      const activated = await manager.activate({
        ownerJid: order.ownerJid,
        number: order.number,
        days,
        plan: order.paket,
        orderId: order.id,
        now
      });
      if (activated && activated.ok === false) {
        // Aktivasi gagal: kembalikan order ke PENDING agar bisa dikonfirmasi ulang.
        db.updateJbOrder(order.id, { status: 'PENDING', paidAt: 0, updatedAt: now });
        flushDatabase();
        return { ok: false, error: activated.error || 'Gagal mengaktifkan bot jadibot.' };
      }
    }
    flushDatabase();
  }
  return { ok: true, order: db.getJbOrder(order.id) };
}

/** Tangani webhook pembayaran khusus order jadibot. */
export async function handleJadibotWebhook({ event, api, manager, now = Date.now(), payload, signature } = {}) {
  manager = manager || getJadibotRuntime()?.manager;
  if (!event?.refId) return { ok: false, error: 'INVALID_EVENT' };
  const order = db.findJbOrderByRef(event.refId);
  if (!order) return { ok: false, error: 'ORDER_NOT_FOUND' };

  // Buka record instance: verifikasi signature memakai secret instance bila ada,
  // selain itu secret global owner. Signature salah ditolak tanpa menandai event selesai.
  const instanceRecord = findInstanceRecordByNumber(order.instance_number || order.number);
  if (payload !== undefined && signature !== undefined) {
    // Secret instance hanya untuk order yang memakai gateway instance; fallback owner memakai secret global.
    const instanceSecret = order.gatewayVia === 'instance' ? decryptGatewayWebhookSecret(instanceRecord?.gateway) : '';
    const secret = instanceSecret || config.payment.webhook.secret || '';
    if (!secret || !verifyWebhookSignature(payload, signature, secret)) {
      return { ok: false, error: 'INVALID_SIGNATURE', order };
    }
  }
  // Samakan client verifikasi nominal dengan gateway pembuat invoice. Order lama
  // yang dibuat lewat gateway owner tetap diverifikasi dengan client owner.
  const client = order.gatewayVia === 'owner' ? api : resolveGatewayForRecord(instanceRecord).client;

  const status = String(event.status || '').toLowerCase();
  if (FAILED_STATUSES.has(status)) {
    if (order.status === 'PENDING') {
      db.updateJbOrder(order.id, { status: 'CANCELED', canceledAt: now });
      flushDatabase();
    }
    return { ok: true, handled: status, order: db.getJbOrder(order.id) };
  }
  if (!PAID_STATUSES.has(status)) return { ok: true, handled: 'pending' };

  // Validasi nominal: harga harus sama dengan nominal bayar (price) atau amount.
  const amountOk = await verifyPaidAmount(event, order, client);
  if (!amountOk) {
    return { ok: false, error: 'AMOUNT_MISMATCH', order };
  }
  if (order.status === 'PAID') return { ok: true, duplicate: true, order };

  // Catat kelebihan bayar agar tidak hilang dari laporan komisi/rekonsiliasi.
  const expectedHarga = Number(order.harga || 0);
  const paidNominal = Number(event.price ?? event.amount);
  if (Number.isFinite(paidNominal) && paidNominal > expectedHarga) {
    db.updateJbOrder(order.id, { overpaid: paidNominal - expectedHarga, paidAmount: paidNominal });
  }

  const result = await applyPaidOrder(order, { manager, now });
  return { ...result, handled: 'paid' };
}

export async function confirmManualOrder(orderId, { manager, now = Date.now(), by = '' } = {}) {
  manager = manager || getJadibotRuntime()?.manager;
  const order = db.getJbOrder(orderId);
  if (!order) return { ok: false, error: 'Order tidak ditemukan.' };
  if (order.status === 'PAID') return { ok: true, duplicate: true, order };
  if (order.status !== 'PENDING') return { ok: false, error: `Order sudah ${order.status}.` };
  // Bukti harus tersimpan di disk (proofPath), bukan hanya penanda tipe.
  if (!order.proofPath || !order.bukti) return { ok: false, error: 'Bukti pembayaran belum dikirim user.' };
  db.updateJbOrder(order.id, { confirmedBy: String(by || '') });
  const result = await applyPaidOrder(order, { manager, now });
  if (result.ok) flushDatabase();
  return result.ok ? { ok: true, order: result.order } : result;
}

export async function rejectManualOrder(orderId, { manager, now = Date.now(), reason = 'Ditolak admin.', by = '' } = {}) {
  manager = manager || getJadibotRuntime()?.manager;
  const order = db.getJbOrder(orderId);
  if (!order) return { ok: false, error: 'Order tidak ditemukan.' };
  if (!['PENDING', 'PAID'].includes(order.status)) return { ok: false, error: `Order sudah ${order.status}.` };
  if (order.status === 'PAID') return { ok: false, error: 'Order sudah PAID dan tidak bisa ditolak.' };
  db.updateJbOrder(order.id, { status: 'REJECTED', rejectedAt: now, rejectReason: reason, rejectedBy: String(by || '') });
  flushDatabase();
  await notifyUser(manager, order.ownerJid, `❌ Pembayaran manual order *${order.id}* ditolak. Alasan: ${reason}`);
  return { ok: true, order: db.getJbOrder(order.id) };
}

/** Cron masa aktif: peringatan H-3/H-1, tutup instance expired, nonaktifkan add-on store. */
export async function checkJadibotExpiry({ manager, now = Date.now(), logger } = {}) {
  let closed = 0;
  let warned = 0;
  let expiredOrders = 0;
  // Order PENDING (manual maupun otomatis) lewat 24 jam ditandai EXPIRED.
  for (const order of db.listJbOrders()) {
    if (order.status !== 'PENDING') continue;
    const age = now - Number(order.createdAt || order.waktu || 0);
    if (age <= PENDING_ORDER_TTL_MS) continue;
    db.updateJbOrder(order.id, { status: 'EXPIRED', expiredAt: now });
    expiredOrders += 1;
    if (order.method === 'manual') {
      await notifyUser(
        manager,
        order.ownerJid,
        `⌛ Order *${order.id}* kedaluwarsa karena bukti/konfirmasi belum diterima dalam 24 jam. Buat order baru.`
      );
    }
  }
  if (expiredOrders) flushDatabase();
  for (const record of db.listJbInstances()) {
    try {
      if (['ACTIVE', 'TRIAL'].includes(record.status)) {
        const expiresAt = Number(record.expiresAt || 0);
        const left = expiresAt - now;
        if (left <= 0) {
          await manager?.expireInstance?.(record.key, now);
          await notifyUser(manager, record.ownerJid, `⏰ Masa aktif bot *${record.number || record.key}* sudah habis. Perpanjang paket untuk menyalakan lagi.`);
          closed += 1;
        } else {
          const days = Math.ceil(left / DAY_MS);
          if (days <= 3 && days > 1 && !record.warned3) {
            db.setJbInstance(record.key, { warned3: now });
            await notifyUser(manager, record.ownerJid, `⚠️ Masa aktif bot *${record.number || record.key}* akan habis dalam ${days} hari.`);
            warned += 1;
          }
          if (left <= DAY_MS && !record.warned1) {
            db.setJbInstance(record.key, { warned1: now });
            await notifyUser(manager, record.ownerJid, `⚠️ Masa aktif bot *${record.number || record.key}* akan habis dalam 1 hari.`);
            warned += 1;
          }
        }
      }
      if (record.storeActive && Number(record.storeExpiresAt || 0) <= now) {
        db.setJbInstance(record.key, { storeActive: false });
        await notifyUser(manager, record.ownerJid, `ℹ️ Add-on Store untuk *${record.number || record.key}* sudah berakhir. Bot tetap berjalan, fitur toko nonaktif.`);
      }
    } catch (error) {
      logger?.warn?.({ error: error.message, key: record.key }, 'jadibot: gagal cek masa aktif');
    }
  }
  manager?.purgeSessions?.(now);
  return { closed, warned, expiredOrders };
}

/** Polling cadangan untuk order otomatis bila webhook belum masuk. */
export async function pollPendingJbOrders({ api, manager, logger, now = Date.now() } = {}) {
  manager = manager || getJadibotRuntime()?.manager;
  let checked = 0;
  let paid = 0;
  for (const order of db.listJbOrders()) {
    if (order.status !== 'PENDING' || order.method !== 'auto' || !order.payment_ref) continue;
    // Order lewat 24 jam tidak dipolling lagi (ditandai EXPIRED oleh checkJadibotExpiry).
    if (now - Number(order.createdAt || 0) > PENDING_ORDER_TTL_MS) continue;
    const instanceRecord = findInstanceRecordByNumber(order.instance_number || order.number);
    const client = order.gatewayVia === 'owner' ? api : resolveGatewayForRecord(instanceRecord).client;
    if (!client || typeof client.transaction !== 'function') continue;
    checked += 1;
    try {
      const response = await client.transaction(order.payment_ref);
      const data = unwrapData(response);
      const status = String(data.status || '').toLowerCase();
      if (!PAID_STATUSES.has(status)) continue;
      const toNum = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
      const apiPrice = toNum(data.price);
      const apiAmount = toNum(data.amount);
      const amountOk =
        apiPrice !== null ? apiPrice === Number(order.harga) : apiAmount !== null && apiAmount >= Number(order.harga);
      if (!amountOk) continue;
      const expectedHarga = Number(order.harga || 0);
      const paidNominal = apiPrice !== null ? apiPrice : apiAmount;
      if (Number.isFinite(paidNominal) && paidNominal > expectedHarga) {
        db.updateJbOrder(order.id, { overpaid: paidNominal - expectedHarga, paidAmount: paidNominal });
      }
      const result = await applyPaidOrder(order, { manager, now });
      if (result.ok && !result.duplicate) paid += 1;
    } catch (error) {
      logger?.debug?.({ error: error?.message, orderId: order.id }, 'jadibot: polling order gagal');
    }
  }
  return { checked, paid };
}

export { formatRupiah, FLOW_HARI };
