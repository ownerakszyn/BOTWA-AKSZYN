import config from '../../config.js';
import db from '../db.js';
import {
  footerText,
  formatDateTimeLoose,
  formatRupiah,
  makeRefId,
  sendButtons,
  sendList,
  sendTextWithButtons,
  truncate,
  userJidOf
} from '../helpers.js';
import { unwrapData, isNotFoundError } from '../sekalipay.js';
import { toUserMessage } from '../errors.js';
import { estimateTotal, formatTopup, formatTransaction, getRequirements, isOrderTerminal, isTopupTerminal } from '../order.js';
import { estimateInvoiceAmount } from './catalogForm.js';
import { renderQrPng } from './qrImage.js';
import { orderFromSnapshot, orderSnapshot, submitOrder } from './orderService.js';
import { getPaymentGateway } from './paymentGateway.js';
import { getSession, updateSession, clearSession } from '../state.js';

/**
 * Layanan pembayaran otomatis:
 * - customer_topup: buat invoice QRIS/e-wallet, tampilkan QR, poll status,
 *   lalu buat order setelah pembayaran lunas. Order tidak pernah dibuat sebelum bayar.
 * - reseller_topup / addinvoice: tagihan tambahan untuk order yang sudah menunggu.
 */

const runtime = { api: null, logger: null, getSock: null, lastSock: null };
let pollTimer = null;
let polling = false;

const TERMINAL_PAID = new Set(['paid', 'completed', 'success', 'succeeded']);
// Batas waktu kredit dari pembayaran yang belum bisa diproses jadi order (30 hari).
const CREDIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TERMINAL_FAILED = new Set(['failed', 'canceled', 'cancelled', 'refunded', 'expired']);
const lower = (value) => String(value ?? '').toLowerCase();

export const orderKey = (jid) => `order:${jid}`;

export function configurePayment({ api, logger, getSock } = {}) {
  if (api) runtime.api = api;
  if (logger) runtime.logger = logger;
  if (getSock) runtime.getSock = getSock;
}

function rememberRuntime(ctx) {
  if (ctx?.api) runtime.api = ctx.api;
  if (ctx?.logger) runtime.logger = ctx.logger;
  if (ctx?.sock) runtime.lastSock = ctx.sock;
}

function activeSock() {
  try {
    const sock = runtime.getSock?.();
    if (sock) return sock;
  } catch {
    // abaikan
  }
  return runtime.lastSock;
}

function sessionTtl() {
  return Math.max(config.store.orderExpireMs, config.payment.pollTimeoutMs + 60_000);
}

function manualTtl() {
  return Math.max(sessionTtl(), config.payment.manual.paymentExpireMs + 60_000);
}

function extractBalance(response) {
  const data = unwrapData(response);
  const value = data.balance ?? data.amount ?? response?.balance;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toTimestamp(value, fallback) {
  if (!value) return fallback;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? fallback : time;
}

// ---------- Context untuk kirim pesan dari background ----------

// Pesan pembayaran/order langsung kirim (tanpa antrean antiban) agar alur
// tidak tertunda atau terblokir.
const CRITICAL = { antiban: false };

export function buildUserCtx({ api, sock, logger, jid }) {
  return {
    sock,
    jid,
    api,
    logger,
    async sendText(text) {
      if (!sock) return;
      await sock.sendMessage(jid, { text }, CRITICAL);
    },
    async sendButtons(payload) {
      if (!sock) return;
      return sendButtons(sock, jid, payload, undefined, CRITICAL);
    },
    async sendList(payload) {
      if (!sock) return;
      return sendList(sock, jid, payload, undefined, CRITICAL);
    },
    async sendImage(image, caption) {
      if (!sock) return;
      await sock.sendMessage(jid, { image, caption }, CRITICAL);
    }
  };
}

async function sendImageMsg(ctx, image, caption) {
  if (typeof ctx.sendImage === 'function') return ctx.sendImage(image, caption);
  if (ctx.sock) return ctx.sock.sendMessage(ctx.jid, { image, caption }, CRITICAL);
  return null;
}

export async function sendPaymentQr(ctx, data = {}, options = {}) {
  const link = data.payment_link || data.payment_url || null;
  const qrLink = data.qr_link || null;
  const amountText = data.amount !== undefined && data.amount !== null ? `Total bayar: *${formatRupiah(data.amount)}*` : '';
  const expiry = data.expired_at || data.expires_at;
  const validity = expiry ? `Berlaku sampai ${formatDateTimeLoose(expiry)}.` : '';
  const body =
    options.body || ['Scan QR berikut untuk membayar.', amountText, validity].filter(Boolean).join('\n');
  const buttons = Array.isArray(options.buttons) ? options.buttons : [];
  const urlButtons = Array.isArray(options.urlButtons)
    ? options.urlButtons
    : link
      ? [{ text: '💳 Buka Pembayaran', url: String(link) }]
      : [];

  // QR dan tombol dikirim dalam SATU pesan (gambar header + tombol) agar tidak dianggap spam.
  let image = null;
  try {
    if (qrLink) {
      image = { url: qrLink };
    } else if (link) {
      // Renderer PNG murni JS (tanpa canvas/modul native) agar jalan di Termux.
      image = renderQrPng(String(link), { width: config.payment.qrImageWidth, margin: 4 });
    }
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'Gagal mengirim QR pembayaran');
  }

  if (!image && !buttons.length && !urlButtons.length) {
    await ctx.sendText(body);
    return;
  }

  try {
    await ctx.sendButtons({
      title: '💳 Pembayaran',
      body,
      footer: footerText(),
      image,
      buttons,
      urlButtons
    });
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'Gagal mengirim tagihan pembayaran');
    if (image) {
      try {
        await sendImageMsg(ctx, image, body);
      } catch {
        // abaikan
      }
    }
    await ctx.sendText(body);
  }
}

// ---------- Channel ----------

export function normalizeChannel(raw = {}) {
  return {
    service: String(raw.service || raw.code || raw.payment_code || ''),
    name: raw.name || raw.service || raw.code || '-',
    type: raw.type || '-',
    minimum: Number(raw.minimum || 0) || 0,
    maximum: Number(raw.maximum || 0) || 0,
    feeFlat: Number(raw.fee_flat ?? raw.feeFlat ?? 0) || 0,
    feePercentage: Number(raw.fee_percentage ?? raw.feePercentage ?? 0) || 0,
    status: lower(raw.status || 'off')
  };
}

// Bentuk respons channel bisa berbeda antar versi API:
// response.data, response.data.data, response.data.channels, response.channels, atau array langsung.
export function normalizeChannelList(response) {
  const candidates = [
    response,
    response?.data,
    response?.channels,
    response?.data?.data,
    response?.data?.channels,
    response?.data?.data?.channels
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.map(normalizeChannel).filter((channel) => channel.service);
  }
  return [];
}

// Semua channel (aktif dan nonaktif). Nonaktif tetap tampil tetapi tidak bisa dipilih.
export async function fetchChannels(api) {
  const response = await api.channels();
  return normalizeChannelList(response);
}

export async function fetchActiveChannels(api) {
  const channels = await fetchChannels(api);
  return channels.filter((channel) => channel.status === 'on');
}

export async function showChannelPicker(ctx, order, flow) {
  rememberRuntime(ctx);
  const key = orderKey(userJidOf(ctx));
  order.paymentMode = 'auto';
  order.paymentFlow = flow;
  order.orderPrice = Number(order.orderPrice ?? estimateTotal(order.row, order));

  let channels;
  try {
    channels = await fetchActiveChannels(ctx.api);
  } catch (error) {
    ctx.logger?.warn?.(
      { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Gagal ambil channel pembayaran'
    );
    await ctx.sendText(`Gagal memuat channel pembayaran: ${toUserMessage(error)}`);
    return false;
  }

  if (!channels.length) {
    await ctx.sendText('Belum ada channel pembayaran yang aktif. Hubungi admin.');
    return false;
  }

  if (flow === 'customer_topup' && !config.payment.auto.customerTopup.allowChannelSelection) {
    const preferred =
      channels.find((channel) => channel.service === config.payment.auto.customerTopup.defaultChannel) || channels[0];
    return selectChannelForOrder(ctx, order, preferred.service);
  }

  const step = flow === 'customer_topup' ? 'customer_topup_channel' : 'select_topup_channel';
  updateSession(
    key,
    { ...order, step, paymentFlow: flow, paymentMode: 'auto', orderPrice: order.orderPrice, submitting: false },
    sessionTtl()
  );

  const rows = channels.slice(0, 10).map((channel) => ({
    id: `payment:channel:${encodeURIComponent(channel.service)}`,
    title: truncate(channel.name || channel.service, 24),
    description: truncate(
      `Min ${formatRupiah(channel.minimum)} • Maks ${formatRupiah(channel.maximum)} • biaya ${channel.feePercentage}%${
        channel.feeFlat ? ` + ${formatRupiah(channel.feeFlat)}` : ''
      }`,
      72
    )
  }));

  const isCustomerTopup = flow === 'customer_topup';
  const title = isCustomerTopup ? '💳 Pilih Metode Pembayaran' : '💳 Top Up Saldo';
  const body = isCustomerTopup
    ? `Total order: *${formatRupiah(order.orderPrice)}*\nPilih channel QRIS/e-wallet. Nominal top up = harga order; biaya channel ditambahkan otomatis oleh payment gateway di total tagihan.`
    : `Saldo reseller belum cukup untuk order *${formatRupiah(order.orderPrice)}*. Pilih channel untuk top up saldo.`;

  await ctx.sendList({
    title,
    body,
    footer: footerText(),
    buttonText: 'Pilih Channel',
    sections: [{ title: 'Channel aktif', rows }]
  });
  return true;
}

/**
 * Tawarkan top up saldo reseller ketika saldo kurang (strategi reseller_balance).
 */
export async function offerResellerTopup(ctx, order, { balance } = {}) {
  rememberRuntime(ctx);
  const key = orderKey(userJidOf(ctx));
  const orderPrice = Number(order.orderPrice ?? estimateTotal(order.row, order));

  let currentBalance = Number.isFinite(Number(balance)) ? Number(balance) : null;
  if (currentBalance === null) {
    try {
      currentBalance = extractBalance(await ctx.api.balance());
    } catch (error) {
      ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Gagal cek saldo sebelum top up');
    }
  }

  if (currentBalance !== null && currentBalance >= orderPrice) return false;

  const need = Math.max(1, orderPrice - (currentBalance ?? 0));
  order.orderPrice = orderPrice;
  order.pendingNeed = need;
  order.topupRefId = null;
  order.paymentFlow = 'reseller_topup';
  order.paymentMode = 'auto';
  order.step = 'confirm';

  updateSession(
    key,
    {
      ...order,
      step: 'confirm',
      pendingNeed: need,
      topupRefId: null,
      orderPrice,
      paymentFlow: 'reseller_topup',
      submission: false,
      submitting: false
    },
    sessionTtl()
  );

  return showChannelPicker(ctx, order, 'reseller_topup');
}

export async function startCustomerTopup(ctx, order) {
  rememberRuntime(ctx);
  order.paymentMode = 'auto';
  order.autoStrategy = 'customer_topup';
  order.orderPrice = Number(order.orderPrice ?? estimateTotal(order.row, order));
  order.topupCredit = Number(order.topupCredit || 0);
  return showChannelPicker(ctx, order, 'customer_topup');
}

/**
 * Ambil harga final item dari gateway untuk pengecekan sebelum membuat tagihan.
 * Aman untuk varian (pakai id varian, tolak bila id detail berbeda) dan open denom
 * (minta harga dengan provider_qty, tanpa mengalikan qty dua kali).
 */
async function fetchFinalOrderPrice(ctx, order = {}) {
  if (typeof ctx.api?.itemDetail !== 'function' || !order.row) return null;
  const row = order.row;
  const itemId = row.variantId ?? row.itemId ?? row.id;
  if (itemId === undefined || itemId === null || itemId === '') return null;
  const req = getRequirements(row);
  const providerQty = Number(order.fields?.provider_qty ?? order.providerQty ?? 0);
  // Open denom: harga bergantung pada nominal, jadi lewati cek bila nominal belum diisi.
  if (req.openDenom && (!Number.isFinite(providerQty) || providerQty <= 0)) return null;

  let detail;
  try {
    detail = unwrapData(
      await ctx.api.itemDetail(itemId, {
        quantity: 1,
        ...(req.openDenom ? { providerQty } : {})
      })
    );
  } catch {
    return null;
  }
  if (!detail || typeof detail !== 'object') return null;

  // Jangan pakai harga item lain bila gateway mengembalikan id yang berbeda.
  const detailId = detail.variant_id ?? detail.variantId ?? detail.id ?? detail.item_id;
  if (detailId !== undefined && detailId !== null && String(detailId) !== String(itemId)) return null;

  const unitPrice = Number(detail.price);
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) return null;

  let total;
  if (req.openDenom) {
    // Detil sudah diminta dengan provider_qty; estimateTotal memakai harga dasar + nominal provider.
    total = estimateTotal({ ...row, price: unitPrice }, { ...order, price: unitPrice });
  } else {
    // itemDetail diminta quantity 1, jadi kalikan sendiri dengan jumlah order.
    total = unitPrice * Math.max(1, Number(order.quantity) || 1);
  }
  if (!Number.isFinite(total) || total <= 0) return null;
  return { itemId, unitPrice, total };
}

export async function selectChannelForOrder(ctx, order, service) {
  rememberRuntime(ctx);
  const key = orderKey(userJidOf(ctx));

  let channel;
  try {
    const channels = await fetchActiveChannels(ctx.api);
    channel = channels.find((entry) => entry.service === String(service));
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Gagal ambil channel');
    await ctx.sendText(`Gagal memuat channel: ${toUserMessage(error)}`);
    return false;
  }

  if (!channel) {
    await ctx.sendButtons({
      title: 'Channel Tidak Tersedia',
      body: 'Channel ini sedang nonaktif atau tidak ditemukan. Pilih channel lain.',
      footer: footerText(),
      buttons: [{ id: 'payment:retry', text: '🔄 Pilih Channel' }, { id: 'order:cancel', text: '❌ Batal' }]
    });
    return false;
  }

  const flow = order.paymentFlow || (order.autoStrategy === 'customer_topup' ? 'customer_topup' : 'reseller_topup');
  const orderPrice = Number(order.orderPrice ?? estimateTotal(order.row, order));
  const credit = Number(order.topupCredit || 0);

  // Cocokkan harga katalog lokal dengan harga final gateway sebelum membuat tagihan.
  const finalPrice = await fetchFinalOrderPrice(ctx, order);
  if (finalPrice && Math.abs(finalPrice.total - orderPrice) >= 1) {
    order.row = { ...order.row, price: finalPrice.unitPrice };
    order.price = finalPrice.unitPrice;
    order.orderPrice = finalPrice.total;
    updateSession(key, { ...order, orderPrice: finalPrice.total, step: 'confirm', submitting: false }, sessionTtl());
    await ctx.sendText(
      `Harga *${truncate(order.row.displayName || 'produk', 50)}* berubah dari ${formatRupiah(orderPrice)} menjadi ${formatRupiah(finalPrice.total)}. Pilih metode pembayaran lagi untuk melanjutkan.`
    );
    await showChannelPicker(ctx, order, flow);
    return false;
  }

  let need;
  if (flow === 'customer_topup') {
    need = Math.max(1, orderPrice - credit);
  } else {
    need = Math.max(1, Number(order.pendingNeed || orderPrice - credit || orderPrice));
  }

  let amount = estimateInvoiceAmount(need);
  if (channel.minimum && amount < channel.minimum) amount = channel.minimum;
  if (channel.maximum && amount > channel.maximum) {
    await ctx.sendText(
      `Nominal tagihan ${formatRupiah(amount)} melebihi batas maksimum channel ${channel.name} (${formatRupiah(
        channel.maximum
      )}). Pilih channel lain atau hubungi admin.`
    );
    await showChannelPicker(ctx, order, flow);
    return false;
  }

  const refId = order.topupRefId || makeRefId('TP');
  order.topupRefId = refId;
  order.paymentMode = 'auto';
  order.autoStrategy = flow === 'customer_topup' ? 'customer_topup' : 'reseller_balance';
  order.paymentFlow = flow;
  order.orderPrice = orderPrice;
  order.topupAmount = amount;
  order.submitting = false;

  updateSession(key, { ...order, step: 'submitting', submitting: true, topupRefId: refId }, sessionTtl());

  let response;
  try {
    const invoice = await getPaymentGateway(ctx.api).createInvoice({
      refId,
      amount,
      channel: channel.service,
      metadata: { jid: userJidOf(ctx), orderPrice }
    });
    response = invoice.raw;
  } catch (error) {
    const code = String(error?.code || '');
    ctx.logger?.warn?.(
      { code, status: error?.status, apiMessage: error?.message, apiResponse: error?.data, refId },
      'Gagal membuat tagihan top up'
    );

    // Response hilang / timeout / ref sudah ada: cek tagihan dengan ref yang sama; jangan buat ref baru.
    if (['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR', 'REF_ID_ALREADY_EXIST'].includes(code)) {
      const existing = await tryFetchTransaction(ctx.api, refId);
      if (existing) {
        response = existing;
      } else {
        updateSession(
          key,
          { ...order, step: 'confirm', submitting: false, topupRefId: code === 'REF_ID_ALREADY_EXIST' ? null : refId },
          sessionTtl()
        );
        await ctx.sendButtons({
          title: 'Status Belum Pasti',
          body: `Koneksi ke server terputus. Tagihan dengan ref *${refId}* mungkin sudah dibuat.\n\nCoba periksa tagihan yang sama atau batalkan.`,
          footer: footerText(),
          buttons: [
            { id: 'payment:retry', text: '🔄 Cek & Coba Lagi' },
            { id: 'order:cancel', text: '❌ Batal' }
          ]
        });
        return false;
      }
    } else {
      updateSession(key, { ...order, step: 'confirm', submitting: false, topupRefId: null }, sessionTtl());
      await ctx.sendText(`Gagal membuat tagihan: ${toUserMessage(error)}`);
      await ctx.sendButtons({
        title: 'Pembayaran Gagal',
        body: 'Kamu bisa mencoba lagi atau memilih metode lain.',
        footer: footerText(),
        buttons: [
          { id: 'payment:retry', text: '🔄 Coba Lagi' },
          { id: 'order:cancel', text: '❌ Batal' }
        ]
      });
      return false;
    }
  }

  const data = unwrapData(response);
  const finalRefId = data.ref_id || refId;
  const status = lower(data.status || 'pending');
  const now = Date.now();
  const invoiceExpiry = toTimestamp(data.expired_at || data.expires_at, now + config.payment.pollTimeoutMs);
  const expiresAt = Math.min(invoiceExpiry, now + config.payment.pollTimeoutMs);

  order.topupRefId = finalRefId;
  order.topupAmount = data.amount ?? amount;
  order.topupPrice = data.price ?? null;
  order.topupChannel = channel.service;
  order.step = 'topup_waiting';
  order.submitting = false;

  updateSession(
    key,
    {
      ...order,
      step: 'topup_waiting',
      submitting: false,
      topupRefId: finalRefId,
      topupAmount: order.topupAmount,
      topupPrice: order.topupPrice,
      topupChannel: channel.service,
      orderPrice
    },
    sessionTtl()
  );

  db.addTopup({
    refId: finalRefId,
    jid: userJidOf(ctx),
    code: data.payment_code || channel.service,
    amount: order.topupAmount,
    price: order.topupPrice,
    status,
    lastStatus: status,
    terminal: isTopupTerminal(status),
    purpose: 'purchase'
  });

  db.addPendingPurchase({
    topupRefId: finalRefId,
    jid: userJidOf(ctx),
    orderSnapshot: orderSnapshot(order),
    mode: flow,
    need,
    orderPrice,
    topupCredit: credit,
    amount: order.topupAmount,
    price: order.topupPrice,
    channel: channel.service,
    status: 'pending',
    expiresAt,
    orderRefId: order.orderRefId || null,
    createdAt: now,
    nextPollAt: now + Math.max(25, config.payment.pollIntervalMs)
  });

  ensurePoller();

  // Satu pesan berisi QR, detail tagihan, dan tombol Buka Link / Batal / Bantuan.
  await sendPaymentQr(ctx, data, {
    body: [
      formatTopup(response, { title: '💳 *Tagihan Pembayaran*' }),
      '',
      'Status dicek otomatis. Setelah dibayar, order dilanjutkan tanpa input ulang.'
    ].join('\n'),
    buttons: [
      { id: 'order:cancel', text: '❌ Batal' },
      { id: 'menu:help', text: '🆘 Bantuan' }
    ]
  });
  return true;
}

// ---------- Polling pembayaran ----------

export function ensurePoller() {
  if (pollTimer || !config.payment.enabled) return;
  const interval = Math.max(25, Math.min(Number(config.payment.pollIntervalMs) || 5000, 30000));
  pollTimer = setInterval(() => {
    // Jangan proses tagihan tanpa koneksi WhatsApp agar notifikasi tidak hilang.
    if (!activeSock()) return;
    pollPendingPayments().catch(() => {});
  }, interval);
  if (typeof pollTimer.unref === 'function') pollTimer.unref();
}

export function stopPoller() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

export async function pollPendingPayments({
  force = false,
  api = runtime.api,
  sock = activeSock(),
  logger = runtime.logger
} = {}) {
  if (polling || !api) return;
  polling = true;
  try {
    const now = Date.now();
    for (const record of db.listPendingPurchases()) {
      if (!['pending', 'cancel_requested', 'paid'].includes(record.status)) continue;
      if (!force && now < Number(record.nextPollAt || 0)) continue;
      await processPendingRecord(record, { api, sock, logger });
    }
  } finally {
    polling = false;
  }
}

async function processPendingRecord(record, { api, sock, logger }) {
  const now = Date.now();
  const userCtx = buildUserCtx({ api, sock, logger, jid: record.jid });

  // Sudah lunas tetapi pemrosesan order tertunda: coba lanjutkan lagi tanpa polling invoice
  // dan tanpa menganggapnya kedaluwarsa.
  if (record.status === 'paid') {
    await handlePaid(record, { price: record.price, amount: record.amount, status: 'paid' }, { api, sock, logger });
    return;
  }

  if (record.expiresAt && now > Number(record.expiresAt)) {
    await expirePendingRecord(record, { api, sock, logger, userCtx });
    return;
  }

  let response;
  let data;
  try {
    const invoice = await getPaymentGateway(api).getInvoice(record.topupRefId);
    response = invoice.raw;
    data = unwrapData(response);
  } catch (error) {
    if (isNotFoundError(error)) {
      db.updatePendingPurchase(record.topupRefId, { nextPollAt: now + 10_000 });
      return;
    }
    logger?.warn?.({ refId: record.topupRefId, code: error.code, status: error.status }, 'Polling pembayaran gagal');
    db.updatePendingPurchase(record.topupRefId, { nextPollAt: now + Math.max(10_000, config.payment.pollIntervalMs) });
    return;
  }

  const status = lower(data.status || 'pending');

  if (TERMINAL_PAID.has(status)) {
    await handlePaid(record, data, { api, sock, logger });
    return;
  }

  if (TERMINAL_FAILED.has(status)) {
    db.updateTopup(record.topupRefId, { status, lastStatus: status, terminal: true });
    db.deletePendingPurchase(record.topupRefId);
    const key = orderKey(record.jid);
    const session = getSession(key);
    if (session && session.topupRefId === record.topupRefId) {
      updateSession(key, { step: 'confirm', topupRefId: null, submitting: false }, sessionTtl());
    }
    // Invoice yang sudah dibatalkan user: rekonsiliasi selesai tanpa notifikasi tambahan.
    if (record.status === 'cancel_requested') return;
    await notifyUser(userCtx, {
      title: 'Pembayaran Gagal',
      body: `Pembayaran dengan ref *${record.topupRefId}* berstatus *${status}*. Kamu bisa mencoba bayar lagi.`,
      buttons: [
        { id: 'payment:retry', text: '🔄 Coba Bayar' },
        { id: 'order:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  db.updateTopup(record.topupRefId, { status, lastStatus: status });
  db.updatePendingPurchase(record.topupRefId, {
    lastStatus: status,
    nextPollAt: now + Math.max(25, Math.min(10_000, Number(config.payment.pollIntervalMs) * 2))
  });
}

async function expirePendingRecord(record, { api, sock, logger, userCtx }) {
  db.updateTopup(record.topupRefId, { status: 'expired', lastStatus: 'expired', terminal: true });
  db.deletePendingPurchase(record.topupRefId);

  const key = orderKey(record.jid);
  const session = getSession(key);
  if (session && session.topupRefId === record.topupRefId) {
    updateSession(key, { step: 'confirm', topupRefId: null, submitting: false }, sessionTtl());
  }

  if (record.status === 'cancel_requested') return;

  await notifyUser(userCtx, {
    title: 'Pembayaran Kedaluwarsa',
    body: `Tagihan *${record.topupRefId}* sudah kedaluwarsa atau melewati batas waktu pengecekan. Order belum dibuat dan saldo tidak dipotong.`,
    buttons: [
      { id: 'payment:retry', text: '🔄 Coba Bayar' },
      { id: 'order:cancel', text: '❌ Batal' }
    ]
  });

  if (record.orderRefId) {
    notifyOwners(
      api,
      sock,
      logger,
      `⏰ Tagihan ${record.topupRefId} untuk ${record.jid} kedaluwarsa sebelum dicek (ref order ${record.orderRefId}).`
    );
  }
}

async function notifyUser(userCtx, { title, body, buttons = [] }) {
  try {
    if (buttons.length) {
      await userCtx.sendButtons({ title, body, footer: footerText(), buttons });
    } else {
      await userCtx.sendText(`${title}\n\n${body}`);
    }
  } catch (error) {
    userCtx.logger?.warn?.({ error: error.message }, 'Gagal kirim notifikasi ke user');
  }
}

export async function handlePaid(record, data, { api, sock, logger }) {
  db.updateTopup(record.topupRefId, {
    status: 'paid',
    lastStatus: 'paid',
    terminal: true,
    amount: data.amount ?? record.amount,
    price: data.price ?? record.price
  });
  db.updatePendingPurchase(record.topupRefId, {
    status: 'paid',
    paidAt: record.paidAt || Date.now(),
    price: data.price ?? record.price
  });

  // Bandingkan nominal bersih dari gateway dengan tagihan yang diminta.
  const expectedNeed = Number(record.need ?? record.orderPrice ?? 0);
  const gatewayPrice = Number(data?.price);
  if (Number.isFinite(gatewayPrice) && gatewayPrice > 0 && expectedNeed > 0 && gatewayPrice !== expectedNeed) {
    db.updatePendingPurchase(record.topupRefId, { priceMismatch: gatewayPrice - expectedNeed });
    notifyOwners(
      api,
      sock,
      logger,
      `⚠️ Nominal gateway ${record.topupRefId} (${formatRupiah(gatewayPrice)}) berbeda dari tagihan (${formatRupiah(expectedNeed)}). Cek sebelum memproses.`
    );
  }

  try {
    await resumeOrderAfterPaid(record, data, { api, sock, logger });
  } catch (error) {
    const attempts = Number(record.paidAttempts || 0) + 1;
    const maxAttempts = 5;
    logger?.error?.(
      { error: error.message, refId: record.topupRefId, attempts },
      'Gagal lanjutkan order setelah bayar'
    );
    if (attempts >= maxAttempts) {
      // Sudah dicoba beberapa kali: catat sebagai dana menggantung agar owner bisa rekonsiliasi.
      db.updatePendingPurchase(record.topupRefId, {
        status: 'paid_order_failed',
        error: String(error?.code || 'PAID_PROCESS_FAILED'),
        errorMessage: String(error?.message || '').slice(0, 200),
        paidCredit: Number(data.price ?? record.price ?? 0),
        paidAttempts: attempts,
        orderRefId: record.orderRefId || null,
        failedAt: Date.now(),
        creditExpiresAt: Date.now() + CREDIT_TTL_MS
      });
      notifyOwners(
        api,
        sock,
        logger,
        `⚠️ Pembayaran ${record.topupRefId} lunas tetapi gagal diproses setelah ${attempts} percobaan untuk ${record.jid}.`
      );
    } else {
      // Biarkan poller mencoba lagi (status paid tidak dianggap kedaluwarsa).
      db.updatePendingPurchase(record.topupRefId, {
        status: 'paid',
        paidAttempts: attempts,
        lastError: String(error?.code || error?.message || 'PAID_PROCESS_FAILED').slice(0, 200),
        nextPollAt: Date.now() + Math.max(25, config.payment.pollIntervalMs)
      });
    }
  }
}

async function resumeOrderAfterPaid(record, topupData, { api, sock, logger }) {
  const userCtx = buildUserCtx({ api, sock, logger, jid: record.jid });
  const orderPrice = Number(record.orderPrice ?? record.orderSnapshot?.orderPrice ?? 0);
  const paidPrice = Number(topupData?.price ?? record.price ?? 0);
  const previousCredit = Number(record.topupCredit || 0);
  const credit = previousCredit + (Number.isFinite(paidPrice) ? paidPrice : 0);
  const mode = record.mode || 'reseller_balance';
  const key = orderKey(record.jid);

  let availableBalance = null;
  const shouldCheckBalance =
    mode === 'reseller_topup' || mode === 'addinvoice' || !config.payment.auto.customerTopup.requirePriceCoverOrder;
  if (shouldCheckBalance) {
    try {
      availableBalance = extractBalance(await api.balance());
    } catch (error) {
      logger?.warn?.({ code: error.code, status: error.status }, 'Gagal cek saldo setelah top up');
    }
  }

  let sufficient = true;
  const useCreditCheck =
    (mode === 'customer_topup' || mode === 'addinvoice') &&
    config.payment.auto.customerTopup.requirePriceCoverOrder;
  if (useCreditCheck) {
    sufficient = credit >= orderPrice;
  } else if (availableBalance !== null) {
    sufficient = availableBalance >= orderPrice;
  }

  if (!sufficient) {
    const remaining = Math.max(
      1,
      orderPrice - (useCreditCheck ? credit : availableBalance !== null ? availableBalance : credit)
    );
    await handlePaidButInsufficient({
      record,
      orderPrice,
      credit,
      remaining,
      mode,
      api,
      sock,
      logger,
      userCtx
    });
    return;
  }

  if (!config.payment.auto.resumeOrderAfterTopup) {
    db.updatePendingPurchase(record.topupRefId, { status: 'paid_waiting_admin' });
    await notifyUser(userCtx, {
      title: '✅ Pembayaran Diterima',
      body: `Pembayaran *${record.topupRefId}* sudah masuk. Order akan diproses admin.`,
      buttons: [{ id: 'menu:help', text: '🆘 Bantuan' }]
    });
    return;
  }

  const snapshot = record.orderSnapshot || {};
  const order = orderFromSnapshot(snapshot, {
    orderPrice,
    topupCredit: credit,
    orderRefId: record.orderRefId || null,
    topupRefId: record.topupRefId,
    paymentMode: 'auto',
    autoStrategy: mode === 'customer_topup' ? 'customer_topup' : 'reseller_balance'
  });
  if (!order.orderRefId) {
    order.orderRefId = makeRefId('WA');
    db.updatePendingPurchase(record.topupRefId, { orderRefId: order.orderRefId });
  }
  order.refId = order.orderRefId;

  updateSession(
    key,
    {
      ...order,
      step: 'submitting',
      refId: order.refId,
      orderRefId: order.orderRefId,
      orderPrice,
      topupRefId: record.topupRefId
    },
    sessionTtl()
  );

  try {
    // Idempoten: cek transaksi lama dengan ref yang sama sebelum membuat ulang.
    let result = await tryFetchTransaction(api, order.refId);
    if (!result) {
      const submitted = await submitOrder(api, order, {
        refId: order.refId,
        save: (patch) => updateSession(key, patch, sessionTtl())
      });
      result = submitted.result;
    }
    db.updatePendingPurchase(record.topupRefId, { status: 'completed', orderRefId: order.refId });
    try {
      await notifyOrderSuccess(userCtx, order, result);
    } catch (error) {
      // Order sudah dibuat di gateway; gagal kirim WhatsApp tidak boleh mengubahnya jadi gagal.
      logger?.warn?.(
        { error: error.message, refId: record.topupRefId, orderRefId: order.refId },
        'Order dibuat tetapi pesan sukses gagal dikirim'
      );
      notifyOwners(
        api,
        sock,
        logger,
        `⚠️ Order ${order.refId} untuk ${record.jid} sudah dibuat, tetapi pesan sukses gagal dikirim ke user.`
      );
    }
    db.deletePendingPurchase(record.topupRefId);
    clearSession(key);
  } catch (error) {
    const code = String(error?.code || '');
    if (code === 'BALANCE_IS_INSUFFICIENT') {
      db.updatePendingPurchase(record.topupRefId, { status: 'paid_but_insufficient' });
      updateSession(
        key,
        {
          ...orderFromSnapshot(snapshot, { orderPrice }),
          step: 'confirm',
          orderPrice,
          topupCredit: credit,
          pendingNeed: orderPrice,
          topupRefId: null,
          paymentFlow: 'reseller_topup',
          submitting: false
        },
        sessionTtl()
      );
      await notifyUser(userCtx, {
        title: '💰 Saldo Belum Cukup',
        body: `Pembayaran diterima, tetapi saldo reseller belum cukup untuk order *${formatRupiah(orderPrice)}*.`,
        buttons: [
          { id: 'payment:addinvoice', text: '💳 Tambah Tagihan' },
          { id: 'menu:help', text: '🆘 Hubungi Admin' }
        ]
      });
      return;
    }

    if (['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR'].includes(code)) {
      const existing = await tryFetchTransaction(api, order.refId);
      if (existing) {
        db.updatePendingPurchase(record.topupRefId, { status: 'completed', orderRefId: order.refId });
        try {
          await notifyOrderSuccess(userCtx, order, existing);
        } catch (error) {
          logger?.warn?.(
            { error: error.message, refId: record.topupRefId, orderRefId: order.refId },
            'Order sudah ada tetapi pesan sukses gagal dikirim'
          );
          notifyOwners(
            api,
            sock,
            logger,
            `⚠️ Order ${order.refId} untuk ${record.jid} sudah ada, tetapi pesan sukses gagal dikirim ke user.`
          );
        }
        db.deletePendingPurchase(record.topupRefId);
        clearSession(key);
        return;
      }
      db.updatePendingPurchase(record.topupRefId, { status: 'order_uncertain', orderRefId: order.refId });
      updateSession(
        key,
        { ...order, step: 'order_uncertain', orderRefId: order.refId, refId: order.refId, submitting: false },
        sessionTtl()
      );
      await notifyUser(userCtx, {
        title: 'Status Belum Pasti',
        body: `Pembayaran diterima. Order dengan ref *${order.refId}* belum pasti karena koneksi terputus. Tekan tombol untuk memeriksa order yang sama.`,
        buttons: [
          { id: 'payment:resume', text: '🔄 Cek & Proses' },
          { id: 'menu:help', text: '🆘 Bantuan' }
        ]
      });
      notifyOwners(
        api,
        sock,
        logger,
        `⚠️ Order ${order.refId} untuk ${record.jid} belum pasti setelah pembayaran ${record.topupRefId}.`
      );
      return;
    }

    logger?.warn?.(
      { code, status: error?.status, apiMessage: error?.message, refId: record.topupRefId },
      'Gagal membuat order setelah pembayaran'
    );
    db.updatePendingPurchase(record.topupRefId, {
      status: 'paid_order_failed',
      error: code,
      orderRefId: order.refId || record.orderRefId || null,
      paidCredit: credit,
      failedAt: Date.now(),
      creditExpiresAt: Date.now() + CREDIT_TTL_MS
    });
    await notifyUser(userCtx, {
      title: 'Order Gagal',
      body: `Pembayaran diterima, tetapi order gagal dibuat: ${toUserMessage(error)}. Admin sudah diberi tahu.`,
      buttons: [{ id: 'menu:help', text: '🆘 Hubungi Admin' }]
    });
    notifyOwners(
      api,
      sock,
      logger,
      `⚠️ Pembayaran ${record.topupRefId} diterima tetapi order gagal untuk ${record.jid}: ${code}`
    );
  }
}

async function handlePaidButInsufficient({ record, orderPrice, credit, remaining, mode, api, sock, logger, userCtx }) {
  db.updatePendingPurchase(record.topupRefId, {
    status: 'paid_but_insufficient',
    credited: credit,
    remaining,
    paidCredit: credit,
    creditExpiresAt: Date.now() + CREDIT_TTL_MS
  });

  const key = orderKey(record.jid);
  const snapshot = record.orderSnapshot || {};
  updateSession(
    key,
    {
      ...orderFromSnapshot(snapshot, { orderPrice }),
      step: 'paid_but_insufficient',
      orderPrice,
      topupCredit: credit,
      pendingNeed: remaining,
      topupRefId: null,
      paymentFlow: 'addinvoice',
      submitting: false
    },
    sessionTtl()
  );

  await notifyUser(userCtx, {
    title: '⚠️ Pembayaran Kurang',
    body: [
      `Pembayaran berhasil, tetapi saldo yang masuk (*${formatRupiah(credit)}*) belum cukup untuk harga order (*${formatRupiah(orderPrice)}*) setelah biaya channel.`,
      '',
      `Kurang: *${formatRupiah(remaining)}*.`,
      'Pilih *Tambah Tagihan* untuk membayar kekurangannya atau hubungi admin.'
    ].join('\n'),
    buttons: [
      { id: 'payment:addinvoice', text: '➕ Tambah Tagihan' },
      { id: 'menu:help', text: '🆘 Hubungi Admin' },
      { id: 'order:cancel', text: '❌ Batal' }
    ]
  });

  notifyOwners(
    api,
    sock,
    logger,
    [
      '⚠️ Pembayaran manual otomatis kurang (paid_but_insufficient)',
      `Ref top up: ${record.topupRefId}`,
      `User: ${record.jid}`,
      `Masuk: ${formatRupiah(credit)} • Harga order: ${formatRupiah(orderPrice)} • Kurang: ${formatRupiah(remaining)}`,
      `Mode: ${mode}`
    ].join('\n')
  );
}

export async function addInvoiceForOrder(ctx, order) {
  rememberRuntime(ctx);
  const key = orderKey(userJidOf(ctx));
  const orderPrice = Number(order.orderPrice ?? estimateTotal(order.row, order));
  const credit = Number(order.topupCredit || 0);
  const need = Math.max(1, Number(order.pendingNeed || orderPrice - credit || orderPrice));

  order.orderPrice = orderPrice;
  order.pendingNeed = need;
  order.topupRefId = null;
  order.paymentFlow = 'addinvoice';
  order.step = 'confirm';

  updateSession(key, { ...order, step: 'confirm', pendingNeed: need, topupRefId: null, orderPrice }, sessionTtl());
  return showChannelPicker(ctx, order, 'addinvoice');
}

export async function retryUncertainOrder(ctx, order) {
  rememberRuntime(ctx);
  const key = orderKey(userJidOf(ctx));
  const orderPrice = Number(order.orderPrice ?? estimateTotal(order.row, order));
  order.refId = order.orderRefId;
  updateSession(key, { ...order, step: 'submitting', submitting: true, refId: order.refId }, sessionTtl());

  try {
    let result = await tryFetchTransaction(ctx.api, order.refId);
    if (!result) {
      const submitted = await submitOrder(ctx.api, order, {
        refId: order.refId,
        save: (patch) => updateSession(key, patch, sessionTtl())
      });
      result = submitted.result;
    }
    await notifyOrderSuccess(ctx, order, result);
    if (order.topupRefId) db.deletePendingPurchase(order.topupRefId);
    clearSession(key);
  } catch (error) {
    if (String(error?.code || '') === 'BALANCE_IS_INSUFFICIENT') {
      if (order.topupRefId) db.updatePendingPurchase(order.topupRefId, { status: 'paid_but_insufficient' });
      const remaining = orderPrice;
      updateSession(
        key,
        { ...order, step: 'confirm', submitting: false, orderPrice, topupCredit: order.topupCredit || 0, pendingNeed: remaining, paymentFlow: 'reseller_topup' },
        sessionTtl()
      );
      order.step = 'confirm';
      order.pendingNeed = remaining;
      order.paymentFlow = 'reseller_topup';
      await ctx.sendText(`Saldo reseller belum cukup untuk order *${formatRupiah(orderPrice)}*. Pilih top up tambahan atau hubungi admin.`);
      await ctx.sendButtons({
        title: '💰 Saldo Kurang',
        body: `Harga order: ${formatRupiah(orderPrice)}`,
        footer: footerText(),
        buttons: [
          { id: 'payment:addinvoice', text: '💳 Tambah Tagihan' },
          { id: 'menu:help', text: '🆘 Hubungi Admin' }
        ]
      });
      return;
    }
    ctx.logger?.warn?.({ code: error?.code, status: error?.status, refId: order.refId }, 'Cek & proses order gagal');
    await ctx.sendText(`Gagal memproses order: ${toUserMessage(error)}`);
  }
}

export async function notifyOrderSuccess(ctx, order, result) {
  const data = unwrapData(result);
  const refId = data.ref_id || order.refId;
  const status = lower(data.status || 'pending');

  db.addOrder({
    refId,
    jid: userJidOf(ctx),
    itemId: order.row.id,
    itemName: order.row.displayName,
    price: order.price,
    quantity: order.quantity,
    status,
    lastStatus: status,
    terminal: isOrderTerminal(result)
  });

  await sendTextWithButtons(ctx, formatTransaction(result), {
    footer: footerText(),
    buttons: [
      { id: `trx:detail:${refId}`, text: '🔎 Cek Status' },
      { id: `buy:${order.row.id}`, text: '🔁 Beli Lagi' },
      { id: 'menu:home', text: '🏠 Menu' }
    ]
  });
}

// ---------- Cek status / manual admin ----------

export async function checkPaymentByRef(ctx, refId) {
  rememberRuntime(ctx);
  const record = db.getPendingPurchase(refId);
  const response = await ctx.api.transaction(refId);
  const data = unwrapData(response);
  const status = lower(data.status || 'pending');

  if (record && ['pending', 'paid'].includes(record.status) && TERMINAL_PAID.has(status)) {
    await handlePaid(record, data, { api: ctx.api, sock: ctx.sock, logger: ctx.logger });
    return { response, data, status, resumed: true };
  }

  if (record && record.status === 'pending' && TERMINAL_FAILED.has(status)) {
    db.updateTopup(refId, { status, lastStatus: status, terminal: true });
    db.deletePendingPurchase(refId);
    const key = orderKey(userJidOf(ctx));
    const session = getSession(key);
    if (session && session.topupRefId === refId) updateSession(key, { step: 'confirm', topupRefId: null }, sessionTtl());
  }

  return { response, data, status, resumed: false };
}

export async function tryFetchTransaction(api, refId) {
  if (!refId) return null;
  try {
    const invoice = await getPaymentGateway(api).getInvoice(refId);
    const response = invoice.raw;
    const data = unwrapData(response);
    if (data && (data.ref_id || data.id || data.invoice || data.status)) return response;
    return null;
  } catch {
    return null;
  }
}

export function notifyOwners(api, sock, logger, text) {
  if (!sock || !config.owner.numbers.length) return;
  for (const number of config.owner.numbers) {
    const jid = `${number}@s.whatsapp.net`;
    Promise.resolve(sock.sendMessage(jid, { text }, CRITICAL)).catch((error) => {
      logger?.warn?.({ jid, error: error.message }, 'Gagal kirim notifikasi ke owner');
    });
  }
}

export { manualTtl, sessionTtl };
