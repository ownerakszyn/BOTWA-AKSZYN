import config from '../../config.js';
import { getSession, updateSession } from '../state.js';
import { isOwner, sendLongText, footerText, userJidOf } from '../helpers.js';
import { toUserMessage } from '../errors.js';
import { formatTopup as formatTopupText } from '../order.js';
import { getFormRequirements } from '../services/catalogForm.js';
import {
  addInvoiceForOrder,
  checkPaymentByRef,
  configurePayment,
  ensurePoller,
  orderKey,
  retryUncertainOrder,
  selectChannelForOrder,
  sessionTtl,
  showChannelPicker,
  startCustomerTopup
} from '../services/paymentService.js';
import { startManualPayment } from '../services/manualOrderService.js';
import db from '../db.js';

const lower = (value) => String(value ?? '').toLowerCase();
const CHANNEL_STEPS = new Set(['select_topup_channel', 'customer_topup_channel']);

export default {
  name: 'payment',
  description: 'Alur pembayaran otomatis (saldo reseller / top up pelanggan) dan cek status pembayaran.',

  init(ctx) {
    configurePayment({ api: ctx.api, logger: ctx.logger, getSock: ctx.getSock });
    // Lanjutkan polling tagihan pending yang tersimpan sebelum bot restart.
    if (db.listPendingPurchases().some((record) => record.status === 'pending')) ensurePoller();
  },

  async onMessage(ctx, { text }) {
    const trimmed = text.trim();
    const lowerText = trimmed.toLowerCase();
    const prefix = config.bot.prefix;

    const checkPaymentMatch = trimmed.match(/^(?:[.*?!$#/]?)checkpayment(?:\s+([\s\S]+))?$/i);
    if (checkPaymentMatch) {
      if (!isOwner(ctx)) {
        await ctx.sendText('Perintah ini khusus owner/admin.');
        return true;
      }
      const refId = String(checkPaymentMatch[1] || '').trim();
      if (!refId) {
        await ctx.sendText(`Gunakan: ${prefix}checkpayment <ref_id>`);
        return true;
      }
      await checkPaymentForAdmin(ctx, refId);
      return true;
    }

    return false;
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;

    if (id === 'pay:auto' || id === 'store:confirm') {
      await handleAuto(ctx);
      return true;
    }

    if (id === 'pay:manual') {
      await handleManual(ctx);
      return true;
    }

    if (id === 'order:cancel') {
      await ctx.plugins.store?.cancelOrder?.(ctx);
      return true;
    }

    if (id.startsWith('payment:channel:')) {
      const service = decodeURIComponent(id.slice('payment:channel:'.length));
      await handleChannelSelect(ctx, service);
      return true;
    }

    if (id === 'payment:retry') {
      await handleRetry(ctx);
      return true;
    }

    if (id === 'payment:addinvoice') {
      await handleAddInvoice(ctx);
      return true;
    }

    if (id === 'payment:resume') {
      await handleResumeUncertain(ctx);
      return true;
    }

    if (id.startsWith('payment:check:')) {
      await handleCheckStatus(ctx, id.slice('payment:check:'.length));
      return true;
    }

    return false;
  }
};

async function handleAuto(ctx) {
  const key = orderKey(userJidOf(ctx));
  const order = getSession(key);

  if (!order || order.submitting) {
    if (order?.submitting) {
      await ctx.sendText('Order sedang diproses, mohon tunggu...');
      return;
    }
    await ctx.sendText('Sesi order sudah berakhir. Ketik *menu* untuk mulai lagi.');
    return;
  }

  if (order.step !== 'confirm') {
    if (CHANNEL_STEPS.has(order.step)) {
      await showChannelPicker(ctx, order, order.paymentFlow || 'reseller_topup');
      return;
    }
    await ctx.sendText('Pilihan ini sudah tidak berlaku. Ikuti langkah order di chat ini.');
    return;
  }

  if (!config.payment.enabled || !config.payment.allowAuto || !config.payment.modes.includes('auto')) {
    await ctx.sendText('Pembayaran otomatis sedang dinonaktifkan. Pilih metode lain atau hubungi admin.');
    return;
  }

  const row = order.row;
  const req = getFormRequirements(row);

  if (config.payment.requireValidationBeforeOrder && row.validation?.available && !order.validation) {
    await ctx.sendButtons({
      title: '🔍 Cek ID Dulu',
      body: 'Produk ini perlu dicek ID-nya sebelum order. Tekan tombol di bawah.',
      footer: footerText(),
      buttons: [
        { id: `validate:${row.id}`, text: '🔍 Check ID' },
        { id: 'order:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  if (!config.payment.auto.customerTopup.enabled) {
    await ctx.sendText('Pembayaran otomatis butuh tagihan QRIS/e-wallet, tetapi fitur itu sedang dinonaktifkan. Pilih metode lain atau hubungi admin.');
    return;
  }

  // Pembayaran otomatis selalu membuat tagihan dulu, menampilkan QR,
  // dan menunggu lunas. Order TIDAK dibuat sebelum pembayaran diterima.
  order.paymentMode = 'auto';
  order.autoStrategy = 'customer_topup';
  order.topupCredit = 0;
  order.pendingNeed = null;
  order.topupRefId = null;
  delete order.paymentFlow;
  order.orderPrice = order.orderPrice ?? null;
  order.step = 'confirm';
  updateSession(
    key,
    {
      ...order,
      step: 'confirm',
      paymentMode: 'auto',
      autoStrategy: 'customer_topup',
      topupCredit: 0,
      pendingNeed: null,
      topupRefId: null,
      submitting: false
    },
    sessionTtl()
  );

  await startCustomerTopup(ctx, order);
}

async function handleManual(ctx) {
  const key = orderKey(userJidOf(ctx));
  const order = getSession(key);

  if (!order) {
    await ctx.sendText('Sesi order sudah berakhir. Ketik *menu* untuk mulai lagi.');
    return;
  }
  if (order.step !== 'confirm') {
    if (order.step === 'manual_waiting_payment') {
      await ctx.sendText('Kirim screenshot/foto bukti transfer ke chat ini, atau ketik *batal*.');
      return;
    }
    await ctx.sendText('Pilihan ini sudah tidak berlaku. Ikuti langkah order di chat ini.');
    return;
  }
  if (!config.payment.enabled || !config.payment.allowManual || !config.payment.modes.includes('manual')) {
    await ctx.sendText('Pembayaran manual sedang dinonaktifkan. Pilih metode lain atau hubungi admin.');
    return;
  }
  if (order.submitting) {
    await ctx.sendText('Order sedang diproses, mohon tunggu...');
    return;
  }

  await startManualPayment(ctx, order);
}

async function handleChannelSelect(ctx, service) {
  const key = orderKey(userJidOf(ctx));
  const order = getSession(key);
  if (!order || !CHANNEL_STEPS.has(order.step)) {
    await ctx.sendText('Sesi pembayaran sudah berakhir. Ketik *menu* untuk mulai lagi.');
    return;
  }
  await selectChannelForOrder(ctx, order, service);
}

async function handleRetry(ctx) {
  const key = orderKey(userJidOf(ctx));
  const order = getSession(key);
  if (!order) {
    await ctx.sendText('Sesi order sudah berakhir. Ketik *menu* untuk mulai lagi.');
    return;
  }

  if (order.step === 'topup_waiting' && order.topupRefId) {
    await handleCheckStatus(ctx, order.topupRefId, { fromRetry: true });
    return;
  }

  if (CHANNEL_STEPS.has(order.step)) {
    await showChannelPicker(ctx, order, order.paymentFlow || 'reseller_topup');
    return;
  }

  if (order.step === 'confirm' || order.step === 'paid_but_insufficient') {
    await handleAuto(ctx);
    return;
  }

  await ctx.sendText('Sesi order sudah berakhir. Ketik *menu* untuk mulai lagi.');
}

async function handleAddInvoice(ctx) {
  const key = orderKey(userJidOf(ctx));
  const order = getSession(key);
  if (!order) {
    await ctx.sendText('Sesi order sudah berakhir. Ketik *menu* untuk mulai lagi.');
    return;
  }
  if (!['paid_but_insufficient', 'order_uncertain', 'confirm'].includes(order.step)) {
    await ctx.sendText('Tidak ada tagihan tambahan untuk sesi ini.');
    return;
  }
  await addInvoiceForOrder(ctx, order);
}

async function handleResumeUncertain(ctx) {
  const key = orderKey(userJidOf(ctx));
  const order = getSession(key);
  if (!order || order.step !== 'order_uncertain' || !order.orderRefId) {
    await ctx.sendText('Tidak ada order yang menunggu pengecekan. Ketik *menu* untuk mulai.');
    return;
  }
  await retryUncertainOrder(ctx, order);
}

async function handleCheckStatus(ctx, refId, { fromRetry = false } = {}) {
  if (!refId) {
    await ctx.sendText('Ref tagihan tidak ditemukan.');
    return;
  }
  try {
    const result = await checkPaymentByRef(ctx, refId);
    if (result.resumed) {
      if (!fromRetry) {
        await ctx.sendText(`✅ Pembayaran *${refId}* sudah diterima. Order sedang dilanjutkan.`);
      }
      return;
    }

    const text = formatTopupText(result.response, { title: '🔎 *Status Pembayaran*' });
    await sendLongText(ctx, text);
    if (result.status === 'pending') {
      await ctx.sendText('Pembayaran masih menunggu. Kamu akan mendapat kabar otomatis setelah dibayar.');
    }
  } catch (error) {
    ctx.logger?.warn?.(
      { refId, code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Gagal cek status pembayaran'
    );
    if (error.status === 404 || error.code === 'HTTP_404' || error.code === 'NOT_FOUND') {
      await ctx.sendText('Tagihan belum ditemukan di server. Coba lagi beberapa saat lagi.');
      return;
    }
    await ctx.sendText(`Gagal cek status pembayaran: ${toUserMessage(error)}`);
  }
}

async function checkPaymentForAdmin(ctx, refId) {
  const pending = db.getPendingPurchase(refId);
  try {
    const result = await checkPaymentByRef(ctx, refId);
    const text = formatTopupText(result.response, { title: '🔎 *Status Pembayaran*' });
    await sendLongText(ctx, text);
    if (result.resumed) {
      await ctx.sendText(`✅ Pembayaran *${refId}* lunas. Order pending sudah dilanjutkan otomatis.`);
    } else if (result.status === 'paid' || result.status === 'completed') {
      if (pending && ['paid_but_insufficient', 'paid_order_failed', 'completed'].includes(pending.status)) {
        await ctx.sendText(
          `Tagihan *${refId}* sudah dibayar. Status order pending: *${pending.status}*.${
            pending.status === 'paid_but_insufficient' ? '\nSaldo masuk kurang dari harga order — user sudah ditawari tagihan tambahan.' : ''
          }`
        );
      } else {
        await ctx.sendText(`Tagihan *${refId}* sudah dibayar. Tidak ada order pending yang menunggu.`);
      }
    } else if (result.status === 'pending') {
      await ctx.sendText(`Tagihan *${refId}* masih menunggu pembayaran.`);
    }
  } catch (error) {
    ctx.logger?.warn?.({ refId, code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data }, 'Gagal cek pembayaran');
    if (error.status === 404 || error.code === 'HTTP_404' || error.code === 'NOT_FOUND') {
      await ctx.sendText(`Transaksi *${refId}* tidak ditemukan.`);
      return;
    }
    await ctx.sendText(`Gagal cek pembayaran: ${toUserMessage(error)}`);
  }
}
