import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../config.js';
import db, { flushDatabase } from '../db.js';
import { formatRupiah, footerText, getText, sendButtons, truncate, userJidOf } from '../helpers.js';
import { clearSession, getSession, setSession, updateSession } from '../state.js';
import { createJadibotManager, keyFromJid } from '../services/jadibot/manager.js';
import { renderQrPng } from '../services/qrImage.js';
import {
  checkJadibotExpiry,
  confirmManualOrder,
  createJbOrder,
  findJbPlan,
  instanceStatusText,
  isValidJbNumber,
  jbPlans,
  jbStoreAddon,
  pollPendingJbOrders,
  rejectManualOrder,
  normalizeJbNumber,
  testAndSaveInstanceGateway,
  setInstanceGatewayEnabled,
  resetInstanceGateway,
  instanceGatewayStatus,
  gatewayInfo
} from '../services/jadibot/payment.js';
import { getJadibotRuntime, setJadibotRuntime } from '../services/jadibot/runtime.js';
import { startJadibotAdminServer } from '../services/jadibot/adminPanel.js';
import { createKeyAttemptLimiter, gatewayStatusDetail, keyGuideText } from '../services/jadibot/gatewayCommands.js';

/**
 * Jadibot: bot kedua per nomor dengan sesi, socket, listener, dan antrean terpisah.
 * Perintah user: !jadibot. Perintah owner: !stopjadibotall, !stopjadibotuser,
 * !listjadibot, !startjadibotuser, !jadibotconfirm, !jadibotreject.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const USER_COMMANDS = new Set(['jadibot']);
const OWNER_COMMANDS = new Set([
  'stopjadibotall',
  'stopjadibotuser',
  'listjadibot',
  'startjadibotuser',
  'jadibotconfirm',
  'jadibotreject'
]);
const INTERVAL_MS = 5 * 60 * 1000;
const PROOF_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const DOC_MIMES = [...IMAGE_MIMES, 'application/pdf'];
const inputKey = (jid) => `jb-input:${jid}`;
const confirmKey = (jid) => `jb-confirm:${jid}`;
const manualKey = (jid) => `jb-manual:${jid}`;
const ORDER_ID_RE = /JBS?-\d{8}-\d{6}-[A-F0-9]{6}/i;

const normalizeOrderId = (value = '') => String(value || '').trim().replace(/^[`*_"'\s]+|[`*_"'\s]+$/g, '').toUpperCase();

// Perintah khusus owner bot. Di bot instance, yang boleh hanya owner bot utama
// agar instance tidak bisa menghentikan atau mengonfirmasi order instance lain.
const isJadibotOwner = (ctx = {}) => {
  if (ctx.isInstance) return Boolean(ctx.isMainOwner);
  return Boolean(ctx.isOwner);
};

// Cari ID order di teks pesan atau pesan yang dibalas (mis. owner reply bukti).
function orderIdFromMessage(message) {
  const content = message?.message || {};
  const quoted =
    content.extendedTextMessage?.contextInfo?.quotedMessage ||
    content.imageMessage?.contextInfo?.quotedMessage ||
    content.documentMessage?.contextInfo?.quotedMessage;
  const texts = [
    getText(message),
    quoted?.conversation,
    quoted?.extendedTextMessage?.text,
    quoted?.imageMessage?.caption,
    quoted?.documentMessage?.caption
  ].filter(Boolean);
  for (const text of texts) {
    const match = String(text).match(ORDER_ID_RE);
    if (match) return match[0].toUpperCase();
  }
  return '';
}

function pendingManualOrderId() {
  const pending = db
    .listJbOrders()
    .filter((order) => order.status === 'PENDING' && order.method === 'manual' && order.proofPath)
    .sort((a, b) => Number(b.proofAt || b.createdAt || 0) - Number(a.proofAt || a.createdAt || 0));
  return pending[0]?.id || '';
}

let expiryInterval = null;
let pollInterval = null;
let pollingJb = false;
let adminServer = null;
// Rate limit percobaan set key gateway: 5 kali / 10 menit per nomor pemilik.
const keySetAllowed = createKeyAttemptLimiter();

function pickOwnerInstance(ownerJid, requestedNumber = '') {
  const key = keyFromJid(ownerJid);
  const owned = recordsOfOwner(ownerJid);
  if (requestedNumber) {
    const target = normalizeJbNumber(requestedNumber);
    return owned.find((record) => record.key === target || record.number === target) || null;
  }
  const active = owned
    .filter((record) => ['ACTIVE', 'TRIAL'].includes(record.status) && Number(record.expiresAt || 0) > Date.now())
    .sort((a, b) => Number(b.expiresAt || 0) - Number(a.expiresAt || 0));
  return active[0] || owned[0] || (key ? db.getJbInstance(key) : null) || null;
}

function runtimeManager() {
  return getJadibotRuntime()?.manager || null;
}

function parseCommand(text, prefix) {
  const raw = String(text || '').trim();
  const match = raw.match(/^[.*?!$#/]([a-z0-9]+)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  return { cmd: match[1].toLowerCase(), rest: String(match[2] || '').trim() };
}

function formatDate(ts) {
  if (!ts) return '-';
  return new Date(Number(ts)).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function trialPolicyText() {
  const scope = config.jadibot.trialScope === 'owner' ? 'owner' : 'number';
  return scope === 'owner'
    ? `Trial gratis ${config.jadibot.trialHours} jam sekali per pemilik (pilih manual, tidak otomatis).`
    : `Trial gratis ${config.jadibot.trialHours} jam sekali untuk setiap nomor bot (pilih manual, tidak otomatis).`;
}

function ownerNumber(record) {
  return record?.key || keyFromJid(record?.ownerJid);
}

function recordsOfOwner(jid) {
  const key = keyFromJid(jid);
  return db.listJbInstances().filter(
    (record) => record.key === key || record.ownerNumber === key || keyFromJid(record.ownerJid) === key
  );
}

function trialScopeLabel() {
  const scope = config.jadibot.trialScope === 'owner' ? 'pemilik' : 'nomor bot';
  return `${config.jadibot.trialHours} jam sekali per ${scope}`;
}

function normalizePlanChoice(planId) {
  const raw = String(planId || '').trim().toLowerCase();
  if (raw === 'trial') return 'trial';
  return findJbPlan(raw)?.id || '';
}

async function showJadibotMenu(ctx) {
  const prefix = config.bot.prefix || '!';
  const rows = [
    { id: 'jb:plan:trial', title: 'Trial Gratis', description: trialScopeLabel() },
    ...jbPlans()
      .slice(0, 4)
      .map((plan) => ({
        id: `jb:plan:${plan.id}`,
        title: truncate(plan.nama, 24),
        description: `${formatRupiah(plan.harga)} • ${plan.hari} hari`
      })),
    { id: 'jb:pairing', title: 'Pairing Code', description: 'Tautkan nomor dengan kode 8 digit' },
    { id: 'jb:qr', title: 'QR Code', description: 'Tautkan nomor dengan scan QR' },
    { id: 'jb:storeaddon', title: 'Unlock Fitur Store', description: `Add-on toko ${formatRupiah(jbStoreAddon().harga)}` },
    { id: 'jb:status', title: 'Status Bot Saya', description: 'Status, sisa hari, dan add-on' },
    { id: 'jb:bantuan', title: 'Bantuan', description: 'Panduan jadi bot dan toko' }
  ];
  await ctx.sendList({
    title: '🤖 Menu Jadi Bot',
    body:
      `Jadikan nomor lain sebagai bot *${config.bot.name}* dengan sesi terpisah dari bot utama.\n` +
      `${trialPolicyText()}\n` +
      `Pilih Trial atau paket dulu. Setelah memilih, bot meminta nomor bot lalu mengirim kode pairing/QR.\n\n` +
      `Ketik *${prefix}jadibot* untuk membuka menu ini lagi.`,
    footer: footerText(),
    buttonText: 'Pilih Menu',
    sections: [{ title: 'Jadi Bot', rows: rows.slice(0, 10) }]
  });
}

function helpText() {
  const p = config.bot.prefix || '!';
  return [
    `*${config.bot.name} — Bantuan Jadi Bot*`,
    '',
    `• *${p}jadibot* — buka menu jadi bot`,
    '• *Pairing Code* — masukkan nomor bot format 628xxxxxxxx tanpa +, lalu masukkan kode 8 digit di WhatsApp → Perangkat Tertaut → Tautkan dengan nomor telepon.',
    '• *QR Code* — masukkan nomor bot format 628xxxxxxxx, lalu scan QR dari WhatsApp → Perangkat Tertaut. QR berlaku 60 detik dan dibatalkan setelah 3 menit tanpa scan.',
    `• ${trialPolicyText()}`,
    `• Bila paket belum dipilih, setelah nomor bot dikirim bot mengirim daftar pilihan Trial, 1 Minggu, 2 Minggu, 3 Minggu, dan 1 Bulan. Setelah kamu memilih, bot langsung memulai pairing/QR.`,
    `• Paket berbayar menumpuk ke sisa masa aktif.`,
    `• Add-on Store wajib dibeli terpisah: ${formatRupiah(jbStoreAddon().harga)} / ${jbStoreAddon().hari} hari.`,
    `• Bukti transfer manual: kirim gambar/dokumen (maks 5 MB) setelah order manual dibuat.`,
    '',
    '*Perintah di nomor bot jadibot:*',
    `!menu, !store, !checkout <id> [jumlah], !stok, !daftarproduk, !tambahproduk nama | harga | stok | kategori | gambar, !editproduk <id>, !hapusproduk <id>, !setkategori <id> <kategori>, !setgambar <id>, !orderlist, !orderdone <id>, !orderbatal <id>`,
    '',
    '*Gateway sendiri (wajib untuk order otomatis):*',
    `${p}jadibotkey — panduan; ${p}jadibotkey set <provider> <baseUrl> <apiKey>; ${p}jadibotkey status; ${p}jadibotkey off|reset. Tanpa API key, order otomatis ditolak; pembayaran manual tetap bisa.`,
    '',
    '*Perintah owner:*',
    `${p}listjadibot, ${p}stopjadibotuser <nomor>, ${p}stopjadibotall [hapus], ${p}startjadibotuser <nomor>, ${p}jadibotconfirm <id>, ${p}jadibotreject <id>, ${p}jadibotkey <nomor> on|off|reset`
  ].join('\n');
}

async function showPlans(ctx) {
  const plans = jbPlans();
  const addon = jbStoreAddon();
  const rows = [
    {
      id: 'jb:plan:trial',
      title: 'Trial Gratis',
      description: `${config.jadibot.trialHours} jam, pilih setelah nomor tertaut`
    },
    ...plans.slice(0, 8).map((plan) => ({
      id: `jb:plan:${plan.id}`,
      title: truncate(plan.nama, 24),
      description: `${formatRupiah(plan.harga)} • ${plan.hari} hari`
    }))
  ];
  rows.push({
    id: 'jb:plan:store',
    title: 'Add-on Store',
    description: `${formatRupiah(addon.harga)} • ${addon.hari} hari`
  });
  await ctx.sendList({
    title: '💳 Paket Jadibot',
    body: 'Pilih Trial gratis, paket bot, atau add-on Store. Masa aktif paket bot menumpuk jika masih aktif.',
    footer: footerText(),
    buttonText: 'Pilih Paket',
    sections: [{ title: 'Paket', rows: rows.slice(0, 10) }]
  });
}

async function showPlanDetail(ctx, planId, botNumber = '') {
  if (planId === 'trial') {
    await ctx.sendButtons({
      title: '🎁 Trial Gratis',
      body:
        `${trialPolicyText()}\n` +
        'Pilih Pairing Code atau QR, lalu kirim nomor bot. Bot langsung mengirim kode pairing/QR, dan Trial aktif otomatis setelah nomor tertaut.',
      footer: footerText(),
      buttons: [
        { id: 'jb:pairing:trial', text: '🔐 Pairing Code' },
        { id: 'jb:qr:trial', text: '📱 QR Code' }
      ]
    });
    return;
  }
  const numberSuffix = isValidJbNumber(botNumber) ? `:${botNumber}` : '';
  if (planId === 'store') {
    const addon = jbStoreAddon();
    await ctx.sendButtons({
      title: '🛒 Add-on Store',
      body:
        `Unlock fitur Store untuk bot jadibot kamu.\nHarga: *${formatRupiah(addon.harga)}* / ${addon.hari} hari.\n` +
        'Add-on ini terpisah dari paket bot. Bot tetap jalan walau add-on habis.',
      footer: footerText(),
      buttons: [
        { id: `jb:buy:store:auto${numberSuffix}`, text: '💳 Bayar Otomatis' },
        { id: `jb:buy:store:manual${numberSuffix}`, text: '🏦 Transfer Manual' }
      ]
    });
    return;
  }
  const plan = findJbPlan(planId);
  if (!plan) {
    await ctx.sendText('❌ Paket tidak tersedia.');
    return;
  }
  await ctx.sendButtons({
    title: `Paket ${plan.nama}`,
    body: `Harga: *${formatRupiah(plan.harga)}*\nMasa aktif: ${plan.hari} hari.\nPilih metode pembayaran:`,
    footer: footerText(),
    buttons: [
      { id: `jb:buy:${plan.id}:auto${numberSuffix}`, text: '💳 Bayar Otomatis' },
      { id: `jb:buy:${plan.id}:manual${numberSuffix}`, text: '🏦 Transfer Manual' }
    ]
  });
}

async function showStatus(ctx) {
  const records = recordsOfOwner(userJidOf(ctx));
  if (!records.length) {
    await ctx.sendText('ℹ️ Kamu belum punya bot jadibot. Buka *!jadibot*, tautkan nomor, lalu pilih Trial atau paket.');
    return;
  }
  const now = Date.now();
  const lines = records.slice(0, 10).map((record) => {
    const left = Math.max(0, Number(record.expiresAt || 0) - now);
    const storeLeft = Math.max(0, Number(record.storeExpiresAt || 0) - now);
    return (
      `• Nomor: *${record.number || record.key}*\n` +
      `  Status: *${instanceStatusText(record, now)}*\n` +
      `  Paket: ${record.plan || '-'} • aktif sampai ${formatDate(record.expiresAt)} WIB (${left > 0 ? `${Math.ceil(left / 86_400_000)} hari` : 'habis'})\n` +
      `  Store: ${record.storeActive && storeLeft > 0 ? `aktif ${Math.ceil(storeLeft / 86_400_000)} hari` : 'nonaktif'}`
    );
  });
  await ctx.sendText(
    `🤖 *Status Bot Jadibot*\n\n${lines.join('\n\n')}` +
      (records.length > 10 ? `\n\n…dan ${records.length - 10} nomor lain.` : '')
  );
}

async function notifyOwners(ctx, text) {
  for (const number of config.owner.numbers || []) {
    try {
      if (`${number}@s.whatsapp.net` === ctx.jid) await ctx.sendText(text);
      else if (ctx.sock?.sendMessage) await ctx.sock.sendMessage(`${number}@s.whatsapp.net`, { text }, { antiban: false });
    } catch {
      // Abaikan.
    }
  }
}

async function startInputPairing(ctx, planId = '') {
  setSession(inputKey(userJidOf(ctx)), { step: 'pairing', planId: normalizePlanChoice(planId) }, 120_000);
  await ctx.sendText(
    '🔐 *Pairing Code*\n\nKirim nomor bot format internasional tanpa + (contoh *6281234567890*).\nKetik perintah lain untuk batal.'
  );
}

async function startInputQr(ctx, planId = '') {
  setSession(inputKey(userJidOf(ctx)), { step: 'qr', planId: normalizePlanChoice(planId) }, 120_000);
  await ctx.sendText(
    '📱 *QR Code*\n\nKirim nomor bot yang akan ditautkan, format 628xxxxxxxx tanpa + (contoh *6281234567890*).\nKetik perintah lain untuk batal.'
  );
}

function isActiveRecord(record, at = Date.now()) {
  return Boolean(record && ['ACTIVE', 'TRIAL'].includes(record.status) && Number(record.expiresAt || 0) > at);
}

async function sendPreLinkPlanPicker(ctx, number, mode, manager) {
  // Paket sudah aktif tetapi nomor belum tertaut (mis. bayar dulu baru tautkan):
  // langsung mulai pairing/QR dengan paket aktif, jangan minta pilih paket lagi.
  const existing = db.getJbInstance(normalizeJbNumber(number)) || db.findJbInstanceByNumber(number);
  if (isActiveRecord(existing) && !manager?.hasLinkedSession?.(number)) {
    return handleGo(ctx, mode, '', number);
  }
  const trialEligible = manager?.trialEligibleFor ? manager.trialEligibleFor(userJidOf(ctx), number) : false;
  const rows = [];
  if (trialEligible) {
    rows.push({
      id: `jb:go:${mode}:trial:${number}`,
      title: 'Trial Gratis',
      description: trialScopeLabel()
    });
  }
  for (const plan of jbPlans().slice(0, 9 - rows.length)) {
    rows.push({
      id: `jb:go:${mode}:${plan.id}:${number}`,
      title: truncate(plan.nama, 24),
      description: `${formatRupiah(plan.harga)} • ${plan.hari} hari`
    });
  }
  const label = mode === 'qr' ? 'QR Code' : 'Pairing Code';
  await ctx.sendList({
    title: '🎁 Pilih Paket Jadibot',
    body:
      `Nomor bot *${number}* siap ditautkan lewat ${label}.\n` +
      (trialEligible
        ? `Pilih Trial gratis ${config.jadibot.trialHours} jam atau paket berbayar dulu. Setelah memilih, bot langsung mengirim ${label}.`
        : `Trial sudah pernah dipakai. Pilih paket berbayar dulu. Setelah memilih, bot langsung mengirim ${label}.`),
    footer: footerText(),
    buttonText: 'Pilih Paket',
    sections: [{ title: 'Paket', rows }]
  });
}

async function startInputBuy(ctx, planId, method) {
  setSession(inputKey(userJidOf(ctx)), { step: 'buy-number', planId, method }, 120_000);
  const planName = planId === 'store' ? 'Add-on Store' : findJbPlan(planId)?.nama || planId;
  await ctx.sendText(
    `🧾 *Order ${planName}*\n\n` +
      'Kirim nomor bot yang akan diaktifkan, format 628xxxxxxxx tanpa + (contoh *6281234567890*).\n' +
      'Ketik perintah lain untuk batal.'
  );
}

async function handleGo(ctx, mode, planChoice, rawNumber) {
  const manager = runtimeManager();
  if (!manager) {
    await ctx.sendText('❌ Layanan jadibot belum siap.');
    return true;
  }
  const target = isValidJbNumber(rawNumber);
  if (!target) {
    await ctx.sendText('❌ Nomor bot tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi. Ketuk paket di menu *jadibot* untuk mencoba lagi.');
    return true;
  }
  const existing = db.getJbInstance(target) || db.findJbInstanceByNumber(target);
  const existingOwner = keyFromJid(existing?.ownerJid) || String(existing?.ownerNumber || '');
  if (existingOwner && existingOwner !== keyFromJid(userJidOf(ctx))) {
    await ctx.sendText('❌ Nomor bot ini milik akun lain.');
    return true;
  }
  const stillActive = isActiveRecord(existing);
  if (stillActive && manager.hasLinkedSession?.(target)) {
    await ctx.sendText(`ℹ️ Bot *${target}* masih aktif. Perpanjang paket lewat menu *jadibot*.`);
    return true;
  }
  // Aktif tetapi belum tertaut: pakai paket yang sudah aktif untuk menautkan nomor.
  let planId = normalizePlanChoice(planChoice);
  if (!planId && stillActive) planId = normalizePlanChoice(existing?.plan) || 'mingguan';
  if (!planId) {
    await ctx.sendText('❌ Paket tidak tersedia. Buka menu *jadibot* untuk memilih ulang.');
    return true;
  }
  if (existing && manager.resendChoicePrompt && (await manager.resendChoicePrompt(target))) {
    await ctx.sendText(
      `ℹ️ Nomor bot *${target}* sudah tertaut dan menunggu pilihan paket. Daftar pilihan dikirim ulang; pilih Trial atau paket di chat ini.`
    );
    return true;
  }
  const result =
    mode === 'qr'
      ? await manager.startQr({ userJid: userJidOf(ctx), number: target, plan: planId })
      : await manager.startPairing({ userJid: userJidOf(ctx), number: target, plan: planId });
  if (!result.ok) {
    await ctx.sendText(
      result.error === 'COOLDOWN'
        ? `⛔ Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(result.retryInMs / 60000)} menit.`
        : `❌ ${result.error}`
    );
    return true;
  }
  const planName = planId === 'trial' ? `Trial Gratis ${config.jadibot.trialHours} jam` : findJbPlan(planId)?.nama || planId;
  const activeNote = stillActive ? `Paket *${planName}* sudah aktif. ` : `Paket: *${planName}*. `;
  await ctx.sendText(
    mode === 'qr'
      ? `📱 ${activeNote}QR untuk nomor *${target}* sedang dibuat dan dikirim di chat ini. Scan lewat WhatsApp → Perangkat Tertaut.`
      : `⏳ ${activeNote}Menyiapkan kode pairing untuk nomor *${target}*...`
  );
  return true;
}

async function handleBuy(ctx, planId, method, botNumber) {
  const manager = runtimeManager();
  if (!manager) {
    await ctx.sendText('❌ Layanan jadibot belum siap.');
    return;
  }
  const target = isValidJbNumber(botNumber);
  if (!target) {
    await ctx.sendText('❌ Nomor bot tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi. Ketuk paket di menu *jadibot* untuk mencoba lagi.');
    return;
  }
  const type = planId === 'store' ? 'store' : 'bot';
  const result = await createJbOrder({
    type,
    ownerJid: userJidOf(ctx),
    number: target,
    botNumber: target,
    planId,
    method,
    api: ctx.api
  });
  if (!result.ok) {
    await ctx.sendText(`❌ ${result.error}`);
    return;
  }
  const order = result.order;
  if (method === 'auto') {
    const invoice = result.invoice || {};
    const lines = [
      `🧾 *Order ${order.id}*`,
      `Paket: *${order.paket}* • ${formatRupiah(order.harga)}`,
      `Nomor bot: *${order.number}*`,
      `Ref pembayaran: *${invoice.paymentRef || order.payment_ref}*`,
      '',
      'Selesaikan pembayaran. Bot aktif otomatis setelah pembayaran sukses.'
    ];
    if (invoice.paymentLink) lines.push(`Link bayar: ${invoice.paymentLink}`);
    await ctx.sendText(lines.join('\n'));
    if (invoice.qrLink) {
      try {
        const png = renderQrPng(invoice.qrLink, { width: 384 });
        await ctx.sendImage(png, `QR pembayaran order ${order.id}`);
      } catch {
        // Teks link sudah terkirim.
      }
    }
    return;
  }
  setSession(manualKey(userJidOf(ctx)), { orderId: order.id }, 24 * 60 * 60 * 1000);
  const linked = manager.hasLinkedSession ? manager.hasLinkedSession(target) : true;
  await ctx.sendText(
    `🧾 *Order Manual ${order.id}*\nPaket: *${order.paket}* • ${formatRupiah(order.harga)}\nNomor bot: *${order.number}*\n\n` +
      `${config.jadibot.manualInstructions}\n\n` +
      'Setelah bukti dikirim, owner akan mengonfirmasi. Ketik *batal* untuk membatalkan.' +
      (linked
        ? ''
        : '\n\nℹ️ Nomor bot belum tertaut. Setelah pembayaran dikonfirmasi, buka menu *jadibot* → Pairing Code/QR untuk menautkan nomor ini.')
  );
}

function proofExtension(mimetype = '', type = 'image') {
  const mime = String(mimetype || '').toLowerCase();
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('pdf')) return 'pdf';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  return type === 'document' ? 'bin' : 'jpg';
}

async function downloadProofMedia(ctx, message) {
  if (typeof ctx.downloadMediaMessage === 'function') return ctx.downloadMediaMessage(message);
  if (typeof ctx.downloadMedia === 'function') return ctx.downloadMedia(message);
  const baileys = await import('baileys');
  return baileys.downloadMediaMessage(message, 'buffer', {}, {
    logger: ctx.logger,
    reuploadRequest: ctx.sock?.updateMediaMessage
  });
}

async function sendOwnersProof(ctx, order, { buffer, type, mimetype, ext, caption }) {
  const payload =
    type === 'image'
      ? { image: buffer, caption }
      : { document: buffer, mimetype: mimetype || 'application/pdf', fileName: `bukti-${order.id}.${ext}`, caption };
  const buttonBody =
    `🧾 Order manual *${order.id}* menunggu konfirmasi.\n` +
    `Nomor bot: ${order.number}\nPaket: ${order.paket} (${formatRupiah(order.harga)})`;
  // Dari bot instance, bukti dan tombol konfirmasi dikirim ke owner bot utama.
  const ownerNumbers = ctx.isInstance ? ctx.mainOwnerNumbers || [] : config.owner.numbers || [];
  const ownerSock = ctx.isInstance ? getJadibotRuntime()?.getSock?.() || ctx.sock : ctx.sock;
  for (const number of ownerNumbers) {
    const jid = `${number}@s.whatsapp.net`;
    try {
      if (ownerSock?.sendMessage) await ownerSock.sendMessage(jid, payload, { antiban: false });
      else await ctx.sendText(caption);
    } catch {
      try {
        await ctx.sendText(caption);
      } catch {
        // Abaikan.
      }
    }
    // Tombol cepat untuk owner; perintah teks !jadibotconfirm tetap berlaku.
    try {
      if (ownerSock?.sendMessage) {
        await sendButtons(
          ownerSock,
          jid,
          {
            title: '💳 Konfirmasi Pembayaran',
            body: buttonBody,
            footer: footerText(),
            buttons: [
              { id: `jb:confirm:${order.id}`, text: '✅ Konfirmasi' },
              { id: `jb:reject:${order.id}`, text: '❌ Tolak' }
            ]
          },
          undefined,
          { antiban: false }
        );
      }
    } catch {
      // Caption bukti sudah memuat perintah teks konfirmasi.
    }
  }
}

async function handleManualProof(ctx, order, prefix) {
  const content = ctx.message?.message || {};
  const image = content.imageMessage;
  const doc = content.documentMessage;
  const media = image || doc;
  if (!media) return true;
  const type = image ? 'image' : 'document';
  const mimetype = String(media.mimetype || (image ? 'image/jpeg' : '')).toLowerCase();

  // Batasi tipe bukti: gambar umum atau PDF.
  const allowed = type === 'image' ? IMAGE_MIMES.includes(mimetype) : DOC_MIMES.includes(mimetype);
  if (!allowed) {
    await ctx.sendText('❌ Tipe bukti tidak didukung. Kirim gambar JPG/PNG/WEBP atau dokumen PDF.');
    return true;
  }
  const declaredSize = Number(media.fileLength || media.fileSize || 0);
  if (declaredSize > PROOF_MAX_BYTES) {
    await ctx.sendText('❌ Bukti terlalu besar. Maksimal 5 MB.');
    return true;
  }
  let buffer;
  try {
    buffer = await downloadProofMedia(ctx, { key: ctx.message.key, message: ctx.message.message });
  } catch (error) {
    await ctx.sendText(`❌ Gagal mengunduh bukti: ${error?.message || 'coba kirim ulang'}`);
    return true;
  }
  if (!buffer || !buffer.length) {
    await ctx.sendText('❌ Bukti kosong. Coba kirim ulang.');
    return true;
  }
  if (buffer.length > PROOF_MAX_BYTES) {
    await ctx.sendText('❌ Bukti terlalu besar. Maksimal 5 MB.');
    return true;
  }

  const ext = proofExtension(mimetype, type);
  const dir = path.resolve(ROOT, config.jadibot.proofDir || 'data/jadibot-proof');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Abaikan filesystem tanpa chmod.
  }
  const safeId = String(order.id).replace(/[^a-zA-Z0-9_-]/g, '');
  const proofPath = path.join(dir, `${safeId}.${ext}`);
  fs.writeFileSync(proofPath, buffer, { mode: 0o600 });
  try {
    fs.chmodSync(proofPath, 0o600);
  } catch {
    // Abaikan.
  }
  db.updateJbOrder(order.id, {
    proofPath,
    proofType: type,
    proofMime: mimetype,
    proofAt: Date.now(),
    bukti: type
  });
  flushDatabase();
  await ctx.sendText(`✅ Bukti untuk order *${order.id}* diterima. Menunggu konfirmasi owner.`);
  const caption =
    `💳 *Bukti pembayaran jadibot*\nOrder: *${order.id}*\nNomor bot: ${order.number}\n` +
    `Paket: ${order.paket} (${formatRupiah(order.harga)})\nTipe: ${type}` +
    (buffer ? ` • ${Math.round(buffer.length / 1024)} KB` : '') +
    `\n\nKetik *${prefix}jadibotconfirm ${order.id}* atau *${prefix}jadibotreject ${order.id}*.`;
  await sendOwnersProof(ctx, order, { buffer, type, mimetype, ext, caption });
  return true;
}

async function handleOwnerCommand(ctx, cmd, rest, prefix) {
  if (!isJadibotOwner(ctx)) {
    await ctx.sendText('❌ Perintah ini khusus owner bot.');
    return true;
  }
  const manager = runtimeManager();
  if (cmd === 'listjadibot') {
    // Terbaru di atas agar instance yang baru diubah mudah terlihat (maks 30 baris).
    const list = db.listJbInstances().sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
    if (!list.length) {
      await ctx.sendText('📋 Belum ada instance jadibot.');
      return true;
    }
    const now = Date.now();
    const lines = list.slice(0, 30).map((record, index) => {
      const left = Math.max(0, Number(record.expiresAt || 0) - now);
      const gw = gatewayInfo(record);
      const gwLabel = gw.configured ? `sendiri (${gw.enabled ? 'aktif' : 'nonaktif'}, ${gw.masked})` : 'belum diatur';
      return `${index + 1}. *${record.number || record.key}* — ${record.status} • sisa ${Math.ceil(left / 86_400_000)} hari • store ${record.storeActive && Number(record.storeExpiresAt || 0) > now ? 'aktif' : 'nonaktif'} • gateway: ${gwLabel}`;
    });
    await ctx.sendText(`📋 *Daftar Jadibot (${list.length})*\n\n${lines.join('\n')}`);
    return true;
  }

  if (cmd === 'stopjadibotall') {
    const removeSession = /\bhapus\b/i.test(rest);
    // Ambil target dari manager (termasuk socket yang tersambung walau status DB belum final).
    const targets = manager?.listStopTargets ? manager.listStopTargets() : db.listJbInstances().filter((record) => ['ACTIVE', 'TRIAL'].includes(record.status));
    if (!targets.length) {
      await ctx.sendText('ℹ️ Tidak ada instance aktif untuk dihentikan.');
      return true;
    }
    setSession(confirmKey(userJidOf(ctx)), { type: 'stopall', removeSession, stage: 'first' }, 120_000);
    await ctx.sendText(
      `⚠️ Akan menghentikan *${targets.length}* instance aktif${removeSession ? ' DAN menghapus folder sesinya' : ' (sesi diarsipkan, data tetap aman)'}.\n\n` +
        `Ketik *YA* untuk konfirmasi${removeSession ? ', lalu konfirmasi kedua *YA HAPUS*' : ''}. Ketik hal lain untuk batal.`
    );
    return true;
  }

  if (cmd === 'stopjadibotuser') {
    const target = normalizeJbNumber(rest.split(/\s+/)[0] || '');
    const record = target ? db.getJbInstance(target) || db.findJbInstanceByNumber(target) : null;
    if (!record) {
      await ctx.sendText(`❌ Instance tidak ditemukan. Gunakan: *${prefix}stopjadibotuser <nomor>*`);
      return true;
    }
    const now = Date.now();
    const left = Math.max(0, Number(record.expiresAt || 0) - now);
    setSession(confirmKey(userJidOf(ctx)), { type: 'stopuser', key: record.key }, 120_000);
    await ctx.sendText(
      `⚠️ Hentikan instance *${record.number || record.key}*?\nStatus: ${record.status}\nPaket: ${record.plan || '-'}\nSisa: ${Math.ceil(left / 86_400_000)} hari\n\nKetik *YA* untuk konfirmasi.`
    );
    return true;
  }

  if (cmd === 'startjadibotuser') {
    const target = normalizeJbNumber(rest.split(/\s+/)[0] || '');
    const record = target ? db.getJbInstance(target) || db.findJbInstanceByNumber(target) : null;
    if (!record) {
      await ctx.sendText('❌ Instance tidak ditemukan.');
      return true;
    }
    if (record.status === 'BANNED') {
      await ctx.sendText('❌ Instance dibanned dan tidak bisa dinyalakan.');
      return true;
    }
    if (Number(record.expiresAt || 0) <= Date.now()) {
      await ctx.sendText('❌ Masa aktif habis. Perpanjang paket dulu.');
      return true;
    }
    if (!manager) {
      await ctx.sendText('❌ Layanan jadibot belum siap.');
      return true;
    }
    const result = await manager.activate({
      ownerJid: record.ownerJid || `${record.key}@s.whatsapp.net`,
      number: record.number || record.key,
      days: 0,
      plan: record.plan
    });
    await ctx.sendText(result.ok ? `✅ Instance *${record.number || record.key}* dinyalakan ulang.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'jadibotconfirm' || cmd === 'jadibotreject') {
    const parts = rest.split(/\s+/).filter(Boolean);
    const orderId =
      normalizeOrderId(parts[0]) || orderIdFromMessage(ctx.message) || (cmd === 'jadibotconfirm' ? pendingManualOrderId() : '');
    if (!orderId) {
      await ctx.sendText(
        `Gunakan: *${prefix}${cmd} <id_order>*\nBalas pesan bukti dengan perintah ini juga bisa, atau sertakan ID order.`
      );
      return true;
    }
    const result =
      cmd === 'jadibotconfirm'
        ? await confirmManualOrder(orderId, { manager, by: ctx.senderNumber || '' })
        : await rejectManualOrder(orderId, { manager, reason: parts.slice(1).join(' ') || 'Ditolak admin.', by: ctx.senderNumber || '' });
    await ctx.sendText(result.ok ? `✅ Order *${orderId}* ${cmd === 'jadibotconfirm' ? 'dikonfirmasi dan diaktifkan' : 'ditolak'}.` : `❌ ${result.error}`);
    return true;
  }
  return false;
}

async function handleConfirmReply(ctx, session, text) {
  const answer = text.trim().toUpperCase();
  if (session.type === 'stopall') {
    if (session.removeSession && session.stage === 'first') {
      if (answer !== 'YA') {
        await ctx.sendText('Dibatalkan.');
        return;
      }
      updateSession(confirmKey(userJidOf(ctx)), { ...session, stage: 'second' }, 120_000);
      await ctx.sendText('⚠️ Konfirmasi kedua: folder sesi akan DIHAPUS permanen. Ketik *YA HAPUS* untuk lanjut.');
      return;
    }
    const expected = session.removeSession ? 'YA HAPUS' : 'YA';
    if (answer !== expected) {
      await ctx.sendText('Dibatalkan.');
      return;
    }
    const manager = runtimeManager();
    clearSession(confirmKey(userJidOf(ctx)));
    if (!manager) {
      await ctx.sendText('❌ Layanan jadibot belum siap.');
      return;
    }
    const result = await manager.stopAll({ removeSession: Boolean(session.removeSession) });
    await ctx.sendText(
      `✅ Selesai. Dihentikan: *${result.stopped}* dari *${result.total}* instance.` +
        (result.failed.length ? `\nGagal: ${result.failed.join(', ')}` : '') +
        '\nBot utama tetap online.'
    );
    return;
  }
  if (session.type === 'stopuser') {
    if (answer !== 'YA') {
      await ctx.sendText('Dibatalkan.');
      return;
    }
    clearSession(confirmKey(userJidOf(ctx)));
    const manager = runtimeManager();
    if (!manager) {
      await ctx.sendText('❌ Layanan jadibot belum siap.');
      return;
    }
    const result = await manager.stopInstance(session.key, { byOwner: true });
    await ctx.sendText(result.ok ? `✅ Instance *${session.key}* dihentikan. Data tetap tersimpan.` : `❌ ${result.error}`);
  }
}

async function handleUserKeyCommand(ctx, rest, prefix) {
  const tokens = String(rest || '').trim().split(/\s+/).filter(Boolean);
  const sub = (tokens[0] || '').toLowerCase();
  if (!sub) {
    await ctx.sendText(keyGuideText(prefix, { withNumber: true }));
    return true;
  }
  const owned = recordsOfOwner(userJidOf(ctx));
  if (!owned.length) {
    await ctx.sendText('ℹ️ Kamu belum punya bot jadibot. Buka *!jadibot* untuk memulai.');
    return true;
  }

  if (sub === 'status') {
    const lines = [];
    for (const record of owned.slice(0, 5)) {
      const status = await instanceGatewayStatus(record);
      const number = record.number || record.key;
      if (!status.configured) {
        lines.push(`• *${number}*: Anda belum mengatur API key.`);
        continue;
      }
      lines.push(`• *${number}*: ${gatewayStatusDetail(status)}`);
    }
    await ctx.sendText(`🔐 *Status Gateway Sendiri*\n\n${lines.join('\n')}`);
    return true;
  }

  if (sub === 'on' || sub === 'off' || sub === 'reset') {
    const requested = tokens[1] && isValidJbNumber(tokens[1]) ? tokens[1] : '';
    const targets = requested
      ? [pickOwnerInstance(userJidOf(ctx), requested)].filter(Boolean)
      : owned.filter((record) => gatewayInfo(record).configured);
    if (!targets.length) {
      await ctx.sendText(requested ? '❌ Nomor bot tidak ditemukan di akunmu.' : 'ℹ️ Belum ada key gateway tersimpan.');
      return true;
    }
    const numbers = [];
    const failed = [];
    for (const record of targets) {
      const number = record.number || record.key;
      if (sub === 'on') {
        const result = setInstanceGatewayEnabled(number, true);
        if (!result.ok) {
          failed.push(`${number}: ${result.error}`);
          continue;
        }
      } else if (sub === 'off') {
        setInstanceGatewayEnabled(number, false);
      } else {
        resetInstanceGateway(number);
      }
      numbers.push(number);
    }
    if (!numbers.length) {
      await ctx.sendText(`❌ ${failed.join('\n') || 'Gagal mengubah gateway.'}`);
      return true;
    }
    const failedNote = failed.length ? `\nGagal: ${failed.join('; ')}` : '';
    await ctx.sendText(
      sub === 'on'
        ? `✅ Gateway sendiri diaktifkan untuk *${numbers.join(', ')}*.${failedNote}`
        : sub === 'off'
          ? `✅ Gateway sendiri dinonaktifkan untuk *${numbers.join(', ')}*. Order otomatis ditolak sampai API key diaktifkan lagi; pembayaran manual tetap bisa.${failedNote}`
          : `✅ Key gateway dihapus untuk *${numbers.join(', ')}*. Anda belum mengatur API key; order otomatis ditolak sampai key diatur lagi. Pembayaran manual tetap bisa.${failedNote}`
    );
    return true;
  }

  if (sub === 'set') {
    // Rate limit percobaan set key per nomor pemilik.
    const ownerNumber = keyFromJid(userJidOf(ctx));
    if (!keySetAllowed(ownerNumber)) {
      await ctx.sendText('⛔ Terlalu banyak percobaan set key. Coba lagi dalam 10 menit.');
      return true;
    }
    let idx = 1;
    let requested = '';
    if (tokens[idx] && isValidJbNumber(tokens[idx])) {
      requested = tokens[idx];
      idx += 1;
    }
    const restTokens = tokens.slice(idx);
    if (restTokens.length !== 3) {
      await ctx.sendText(`Gunakan: *${prefix}jadibotkey set <provider> <baseUrl> <apiKey>*\nAtau: *${prefix}jadibotkey set <nomor> <provider> <baseUrl> <apiKey>*`);
      return true;
    }
    const [provider, baseUrl, apiKey] = restTokens;
    const record = pickOwnerInstance(userJidOf(ctx), requested);
    if (!record) {
      await ctx.sendText('❌ Instance tidak ditemukan. Pastikan nomor bot milikmu.');
      return true;
    }
    const result = await testAndSaveInstanceGateway({ number: record.number || record.key, provider, baseUrl, apiKey });
    if (!result.ok) {
      // Pesan error aman: tidak pernah memuat key atau body error gateway.
      await ctx.sendText(`❌ ${result.error}`);
      return true;
    }
    await ctx.sendText(
      `✅ Key gateway tersimpan untuk bot *${result.number}*.\nProvider: ${result.provider}\nKey: *${result.masked}*` +
        (result.balance !== null && result.balance !== undefined ? `\nSaldo: *${formatRupiah(result.balance)}*` : '') +
        '\n\nOrder otomatis berikutnya memakai gateway ini. Hapus pesan berisi key dari chat.'
    );
    return true;
  }

  await ctx.sendText(`❌ Subperintah tidak dikenal.\n\n${keyGuideText(prefix, { withNumber: true })}`);
  return true;
}

async function handleOwnerKeyCommand(ctx, rawNumber, action) {
  const target = normalizeJbNumber(rawNumber);
  const record = db.getJbInstance(target) || db.findJbInstanceByNumber(target);
  if (!record) {
    await ctx.sendText('❌ Instance tidak ditemukan.');
    return true;
  }
  const number = record.number || record.key;
  if (action === 'on') {
    const result = setInstanceGatewayEnabled(target, true);
    await ctx.sendText(
      result.ok
        ? `✅ Gateway sendiri untuk *${number}* diaktifkan (${result.masked}).`
        : `❌ ${result.error}`
    );
    return true;
  }
  if (action === 'off') {
    setInstanceGatewayEnabled(target, false);
    await ctx.sendText(`✅ Gateway sendiri untuk *${number}* dinonaktifkan. Order otomatis ditolak sampai API key diaktifkan lagi.`);
    return true;
  }
  if (action === 'reset') {
    resetInstanceGateway(target);
    await ctx.sendText(`✅ Key gateway untuk *${number}* dihapus. Anda belum mengatur API key; order otomatis ditolak sampai key diatur lagi.`);
    return true;
  }
  await ctx.sendText('Gunakan: *!jadibotkey <nomor> on|off|reset*');
  return true;
}

async function handleInteraction(ctx, id) {
  if (!id || !id.startsWith('jb:')) return false;
  const manager = runtimeManager();
  const parts = id.split(':');

  if (parts[1] === 'pairing' && !parts[2]?.includes(':')) {
    await startInputPairing(ctx, parts[2] || '');
    return true;
  }
  if (parts[1] === 'qr') {
    if (!manager) {
      await ctx.sendText('❌ Layanan jadibot belum siap.');
      return true;
    }
    // Nomor target bot diminta dulu sebelum QR dibuat.
    await startInputQr(ctx, parts[2] || '');
    return true;
  }
  if (parts[1] === 'go' && parts[2] && parts[3] && parts[4]) {
    const mode = parts[2] === 'qr' ? 'qr' : 'pairing';
    return handleGo(ctx, mode, parts[3], parts[4]);
  }
  if (id === 'jb:paket') {
    await showPlans(ctx);
    return true;
  }
  if (id === 'jb:storeaddon') {
    await showPlanDetail(ctx, 'store');
    return true;
  }
  if (id === 'jb:status') {
    await showStatus(ctx);
    return true;
  }
  if (id === 'jb:bantuan') {
    await ctx.sendText(helpText());
    return true;
  }
  if (parts[1] === 'plan' && parts[2]) {
    await showPlanDetail(ctx, parts.slice(2).join(':'));
    return true;
  }
  if (parts[1] === 'pick' && parts[2] && parts[3]) {
    const kind = parts[2];
    const target = isValidJbNumber(parts[3]);
    const record = target ? db.getJbInstance(target) || db.findJbInstanceByNumber(target) : null;
    const recordOwner = keyFromJid(record?.ownerJid) || String(record?.ownerNumber || '');
    if (!record || recordOwner !== keyFromJid(userJidOf(ctx))) {
      await ctx.sendText('❌ Nomor bot tidak ditemukan di akunmu.');
      return true;
    }
    if (kind === 'trial') {
      if (!manager) {
        await ctx.sendText('❌ Layanan jadibot belum siap.');
        return true;
      }
      const result = await manager.startTrial({ ownerJid: userJidOf(ctx), number: target });
      await ctx.sendText(result.ok ? `✅ Trial gratis untuk *${target}* diaktifkan.` : `❌ ${result.error}`);
      return true;
    }
    await showPlanDetail(ctx, kind, target);
    return true;
  }
  if (parts[1] === 'buy' && parts[2] && parts[3]) {
    const method = parts[3] === 'manual' ? 'manual' : 'auto';
    const explicitNumber = isValidJbNumber(parts[4] || '');
    if (explicitNumber) {
      await handleBuy(ctx, parts[2], method, explicitNumber);
      return true;
    }
    // Nomor bot target diminta dulu sebelum order dibuat.
    await startInputBuy(ctx, parts[2], method);
    return true;
  }
  if (parts[1] === 'confirm' || parts[1] === 'reject') {
    if (!isJadibotOwner(ctx)) {
      await ctx.sendText('❌ Perintah ini khusus owner bot.');
      return true;
    }
    const orderId = normalizeOrderId(parts.slice(2).join(':'));
    if (!orderId) {
      await ctx.sendText('❌ Order tidak ditemukan.');
      return true;
    }
    const result =
      parts[1] === 'confirm'
        ? await confirmManualOrder(orderId, { manager, by: ctx.senderNumber || '' })
        : await rejectManualOrder(orderId, { manager, by: ctx.senderNumber || '' });
    await ctx.sendText(
      result.ok
        ? `✅ Order *${orderId}* ${parts[1] === 'confirm' ? 'dikonfirmasi dan diaktifkan' : 'ditolak'}.`
        : `❌ ${result.error}`
    );
    return true;
  }
  return false;
}

export default {
  name: 'jadibot',
  description: 'Jadi bot: instance terisolasi, pairing/QR, trial, paket, pembayaran, add-on store, stop owner.',

  async init(ctx = {}) {
    if (!config.features.jadibot) return;
    const manager = createJadibotManager({
      logger: ctx.logger || null,
      getUserSock: ctx.getSock || (() => null)
    });
    setJadibotRuntime({ manager, api: ctx.api || null, logger: ctx.logger || null, getSock: ctx.getSock || (() => null) });

    adminServer = startJadibotAdminServer({ manager, logger: ctx.logger || null });
    await manager.restoreActive().catch(() => {});
    if (!expiryInterval) {
      expiryInterval = setInterval(() => {
        const runtime = getJadibotRuntime();
        if (!runtime?.manager) return;
        void checkJadibotExpiry({ manager: runtime.manager, logger: runtime.logger }).catch(() => {});
      }, INTERVAL_MS);
      expiryInterval.unref?.();
    }
    if (!pollInterval) {
      const pollMs = Math.max(3000, Math.min(Number(config.payment.pollIntervalMs) || 10000, 30000));
      pollInterval = setInterval(() => {
        if (pollingJb) return;
        const runtime = getJadibotRuntime();
        // Polling tetap jalan walau gateway bot utama tidak diatur; order instance memakai key instance.
        if (!runtime?.manager) return;
        pollingJb = true;
        void pollPendingJbOrders({ api: runtime.api, manager: runtime.manager, logger: runtime.logger })
          .catch(() => {})
          .finally(() => {
            pollingJb = false;
          });
      }, pollMs);
      pollInterval.unref?.();
    }
  },

  async onMessage(ctx, { text }) {
    if (!config.features.jadibot) return false;
    const prefix = config.bot.prefix || '!';
    const raw = String(text || '').trim();

    // Bukti pembayaran manual: gambar/dokumen bisa datang tanpa caption, jadi cek sebelum raw kosong.
    const manualEarly = getSession(manualKey(userJidOf(ctx)));
    const contentEarly = ctx.message?.message || {};
    if (contentEarly.imageMessage || contentEarly.documentMessage) {
      let order = manualEarly ? db.getJbOrder(manualEarly.orderId) : null;
      if (!order || order.status !== 'PENDING') {
        // Order sudah diproses/kedaluwarsa: lepas sesi agar media lain tidak tertelan.
        if (manualEarly) clearSession(manualKey(userJidOf(ctx)));
        // Sesi bisa hilang bila bot restart: cari order manual pending milik pengirim.
        const sender = keyFromJid(userJidOf(ctx));
        order =
          db
            .listJbOrders()
            .filter(
              (item) =>
                item.status === 'PENDING' &&
                item.method === 'manual' &&
                !item.proofPath &&
                keyFromJid(item.ownerJid) === sender
            )
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))[0] || null;
      }
      if (order) {
        await handleManualProof(ctx, order, prefix);
        return true;
      }
    }
    if (!raw) return false;
    if (/jadibot/i.test(raw)) {
      ctx.logger?.info?.({ jid: userJidOf(ctx), isGroup: Boolean(ctx.isGroup), text: raw.slice(0, 80) }, 'Jadibot: pesan diterima');
    }
    // Di chat pribadi, perintah tanpa prefix (mis. "jadibot") tetap diterima.
    const bareJadibot = !ctx.isGroup && /^jadibot$/i.test(raw);

    // Balasan konfirmasi owner (YA / YA HAPUS) atau input pairing/QR/nomor target order.
    const confirm = getSession(confirmKey(userJidOf(ctx)));
    if (confirm) {
      if (raw.startsWith(prefix) || raw.startsWith('/') || bareJadibot) {
        clearSession(confirmKey(userJidOf(ctx)));
      } else {
        await handleConfirmReply(ctx, confirm, raw);
        return true;
      }
    }
    const input = getSession(inputKey(userJidOf(ctx)));
    if (input) {
      if (raw.startsWith(prefix) || raw.startsWith('/') || bareJadibot) {
        clearSession(inputKey(userJidOf(ctx)));
      } else if (input.step === 'pairing') {
        const manager = runtimeManager();
        clearSession(inputKey(userJidOf(ctx)));
        if (!isValidJbNumber(raw)) {
          await ctx.sendText('❌ Nomor tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi. Ketuk *Pairing Code* di menu *jadibot* untuk mencoba lagi.');
          return true;
        }
        if (!manager) {
          await ctx.sendText('❌ Layanan jadibot belum siap.');
          return true;
        }
        const number = isValidJbNumber(raw);
        const chosenPlan = normalizePlanChoice(input.planId);
        if (!chosenPlan) {
          // Daftar pilihan dikirim dulu; nomor yang sudah berbayar langsung ditautkan.
          await sendPreLinkPlanPicker(ctx, number, 'pairing', manager);
          return true;
        }
        const result = await manager.startPairing({ userJid: userJidOf(ctx), number, plan: chosenPlan });
        if (!result.ok) {
          await ctx.sendText(
            result.error === 'COOLDOWN'
              ? `⛔ Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(result.retryInMs / 60000)} menit.`
              : `❌ ${result.error}`
          );
          return true;
        }
        await ctx.sendText('⏳ Menyiapkan kode pairing...');
        return true;
      } else if (input.step === 'qr') {
        const manager = runtimeManager();
        clearSession(inputKey(userJidOf(ctx)));
        if (!isValidJbNumber(raw)) {
          await ctx.sendText('❌ Nomor bot tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi. Ketuk *QR Code* di menu *jadibot* untuk mencoba lagi.');
          return true;
        }
        if (!manager) {
          await ctx.sendText('❌ Layanan jadibot belum siap.');
          return true;
        }
        const number = isValidJbNumber(raw);
        const chosenPlan = normalizePlanChoice(input.planId);
        if (!chosenPlan) {
          // Daftar pilihan dikirim dulu; nomor yang sudah berbayar langsung ditautkan.
          await sendPreLinkPlanPicker(ctx, number, 'qr', manager);
          return true;
        }
        const result = await manager.startQr({ userJid: userJidOf(ctx), number, plan: chosenPlan });
        await ctx.sendText(
          result.ok
            ? `📱 QR untuk nomor *${result.number}* sedang dibuat dan dikirim di chat ini. Scan lewat WhatsApp → Perangkat Tertaut.`
            : `❌ ${result.error}`
        );
        return true;
      } else if (input.step === 'buy-number') {
        clearSession(inputKey(userJidOf(ctx)));
        await handleBuy(ctx, input.planId, input.method, raw);
        return true;
      }
    }

    // Sesi manual: batal menunggu bukti.
    const manual = getSession(manualKey(userJidOf(ctx)));
    if (manual && /^batal$/i.test(raw)) {
      clearSession(manualKey(userJidOf(ctx)));
      await ctx.sendText('ℹ️ Menunggu bukti dibatalkan. Order tetap tersimpan.');
      return true;
    }

    let parsed = parseCommand(raw, prefix) || (bareJadibot ? { cmd: 'jadibot', rest: '' } : null);
    if (!parsed && !ctx.isGroup) {
      // Perintah konfirmasi owner boleh tanpa prefix di chat pribadi.
      const bare = raw.match(/^(jadibot(?:confirm|reject))\b[\s]*([\s\S]*)$/i);
      if (bare) parsed = { cmd: bare[1].toLowerCase(), rest: String(bare[2] || '').trim() };
    }
    if (!parsed) return false;

    // F17: kelola API key payment gateway milik instance.
    if (parsed.cmd === 'jadibotkey') {
      const ownerMatch = parsed.rest.match(/^(\+?\d[\d\s-]{6,})\s+(on|off|reset)$/i);
      if (ownerMatch) {
        if (!isJadibotOwner(ctx)) {
          await ctx.sendText('❌ Perintah ini khusus owner bot.');
          return true;
        }
        await handleOwnerKeyCommand(ctx, ownerMatch[1].replace(/\D/g, ''), ownerMatch[2].toLowerCase());
        return true;
      }
      return handleUserKeyCommand(ctx, parsed.rest, prefix);
    }

    if (USER_COMMANDS.has(parsed.cmd)) {
      const parts = parsed.rest.split(/\s+/);
      const arg = parts[0]?.toLowerCase() || '';
      if (arg === 'pairing') {
        const number = parts[1] ? isValidJbNumber(parts[1]) : '';
        if (parts[1] && !number) {
          await ctx.sendText('❌ Nomor tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi.');
          return true;
        }
        if (number) {
          const manager = runtimeManager();
          if (!manager) {
            await ctx.sendText('❌ Layanan jadibot belum siap.');
            return true;
          }
          await sendPreLinkPlanPicker(ctx, number, 'pairing', manager);
        } else {
          await startInputPairing(ctx);
        }
        return true;
      }
      if (arg === 'qr') {
        const number = parts[1] ? isValidJbNumber(parts[1]) : '';
        if (parts[1] && !number) {
          await ctx.sendText('❌ Nomor bot tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi.');
          return true;
        }
        if (number) {
          const manager = runtimeManager();
          if (!manager) {
            await ctx.sendText('❌ Layanan jadibot belum siap.');
            return true;
          }
          await sendPreLinkPlanPicker(ctx, number, 'qr', manager);
        } else {
          await handleInteraction(ctx, 'jb:qr');
        }
        return true;
      }
      if (arg === 'status') {
        await showStatus(ctx);
        return true;
      }
      if (arg === 'bantuan') {
        await ctx.sendText(helpText());
        return true;
      }
      ctx.logger?.info?.({ jid: userJidOf(ctx) }, 'Jadibot: mengirim menu jadi bot');
      await showJadibotMenu(ctx);
      ctx.logger?.info?.({ jid: userJidOf(ctx) }, 'Jadibot: menu jadi bot terkirim');
      return true;
    }

    if (OWNER_COMMANDS.has(parsed.cmd)) {
      return handleOwnerCommand(ctx, parsed.cmd, parsed.rest, prefix);
    }
    return false;
  },

  async onButton(ctx, interaction) {
    if (!config.features.jadibot) return false;
    return handleInteraction(ctx, interaction?.id);
  },

  async onList(ctx, interaction) {
    if (!config.features.jadibot) return false;
    return handleInteraction(ctx, interaction?.id);
  }
};
