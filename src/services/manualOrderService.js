import config from '../../config.js';
import db from '../db.js';
import {
  footerText,
  formatDateTimeLoose,
  formatRupiah,
  makeRefId,
  sendButtons,
  sendLongText,
  sendTextWithButtons,
  truncate,
  userJidOf
} from '../helpers.js';
import { toUserMessage } from '../errors.js';
import { unwrapData } from '../sekalipay.js';
import { estimateTotal, formatTransaction } from '../order.js';
import { orderFromSnapshot, orderSnapshot, releaseLock, submitOrder } from './orderService.js';
import { buildUserCtx, notifyOwners, orderKey, tryFetchTransaction } from './paymentService.js';
import { getSession, updateSession, clearSession } from '../state.js';

/**
 * Layanan pembayaran manual:
 * - kirim instruksi pembayaran,
 * - simpan bukti transfer,
 * - kirim notifikasi ke owner dengan tombol Approve/Reject,
 * - proses order setelah owner setuju (jika deductAfterApproval=true).
 */

const proofMessages = new Map();
const lower = (value) => String(value ?? '').toLowerCase();

function ownerJids() {
  return config.owner.numbers.map((number) => `${number}@s.whatsapp.net`);
}

function manualTtl() {
  return Math.max(
    config.store.orderExpireMs,
    config.payment.pollTimeoutMs + 60_000,
    config.payment.manual.paymentExpireMs + 60_000,
    config.payment.manual.ownerApprovalTimeoutMs + 60_000
  );
}

function summarizeFields(fields = {}) {
  const lines = [];
  const target = fields.target;
  if (target) lines.push(`Target/ID: ${Array.isArray(target) ? target.join(', ') : target}`);
  if (fields.zone_id) lines.push(`Server/Zone: ${fields.zone_id}`);
  if (fields.provider_qty) lines.push(`Nominal: ${formatRupiah(fields.provider_qty)}`);
  if (Array.isArray(fields.opt_smm) && fields.opt_smm.length) lines.push(`Opsi SMM: ${fields.opt_smm.join(', ')}`);
  if (fields.comment_smm) lines.push(`Komentar SMM: ${fields.comment_smm}`);
  for (const [key, value] of Object.entries(fields)) {
    if (!key.startsWith('extra:')) continue;
    lines.push(`${key.slice(6)}: ${Array.isArray(value) ? value.join(', ') : value}`);
  }
  return lines;
}

export async function startManualPayment(ctx, order) {
  const key = orderKey(userJidOf(ctx));
  const refId = order.refId || makeRefId('WA');
  const orderPrice = Number(order.orderPrice ?? estimateTotal(order.row, order));
  const deadline = Date.now() + config.payment.manual.paymentExpireMs;

  order.refId = refId;
  order.manualOrderId = refId;
  order.paymentMode = 'manual';
  order.orderPrice = orderPrice;
  order.step = 'manual_waiting_payment';
  order.submitting = false;

  updateSession(
    key,
    {
      ...order,
      step: 'manual_waiting_payment',
      paymentMode: 'manual',
      manualOrderId: refId,
      refId,
      orderPrice,
      expiresAt: deadline,
      submitting: false
    },
    manualTtl()
  );

  db.addManualOrder({
    refId,
    jid: userJidOf(ctx),
    status: 'waiting_payment',
    approvalStatus: 'pending',
    itemId: order.row.id,
    itemName: order.row.displayName,
    variantName: order.row.variantName || order.row.displayName,
    price: order.row.price,
    total: orderPrice,
    quantity: order.quantity,
    fields: order.fields || {},
    orderSnapshot: orderSnapshot(order),
    expiresAt: deadline
  });

  const fieldLines = summarizeFields(order.fields);
  const body = [
    '🧑‍💼 *Pembayaran Manual*',
    '',
    `Ref: *${refId}*`,
    `Produk: ${order.row.displayName}`,
    `Total: *${formatRupiah(orderPrice)}*`,
    ...fieldLines,
    '',
    'Transfer ke:',
    config.payment.manual.paymentInstructions,
    '',
    `Batas pembayaran: ${formatDateTimeLoose(new Date(deadline).toISOString())}`,
    '',
    'Setelah membayar, kirim screenshot/bukti transfer ke chat ini.',
    'Order diproses setelah owner mengonfirmasi pembayaran.'
  ].join('\n');

  await ctx.sendButtons({
    title: '🧑‍💼 Pembayaran Manual',
    body: body.slice(0, 1024),
    footer: footerText(),
    buttons: [
      { id: 'order:cancel', text: '❌ Batal' },
      { id: 'menu:help', text: '🆘 Bantuan' }
    ]
  });
  return true;
}

export async function submitProof(ctx, order, message, caption = '') {
  const key = orderKey(userJidOf(ctx));
  const refId = order.manualOrderId || order.refId;
  let record = db.getManualOrder(refId);
  if (!record) {
    record = db.addManualOrder({
      refId,
      jid: userJidOf(ctx),
      status: 'waiting_payment',
      approvalStatus: 'pending',
      itemId: order.row?.id,
      itemName: order.row?.displayName,
      variantName: order.row?.variantName || order.row?.displayName,
      price: order.row?.price,
      total: order.orderPrice ?? estimateTotal(order.row || {}, order),
      quantity: order.quantity,
      fields: order.fields || {},
      orderSnapshot: orderSnapshot(order),
      expiresAt: Date.now() + config.payment.manual.ownerApprovalTimeoutMs
    });
  }

  record = db.updateManualOrder(refId, {
    status: 'waiting_approval',
    approvalStatus: 'pending',
    proofCaption: caption || '',
    proofMessageKey: message?.key || null,
    proofAt: Date.now()
  });
  if (message) proofMessages.set(refId, message);

  updateSession(key, { step: 'manual_waiting_approval', proofMessageKey: message?.key || null }, manualTtl());

  await ctx.sendText(
    `✅ Bukti pembayaran diterima.\n\nRef: *${refId}*\nOrder menunggu konfirmasi owner/admin. Kamu akan mendapat kabar setelah pembayaran dicek.`
  );

  await notifyOwnerManualOrder(ctx, record, message);
}

export async function notifyOwnerManualOrder(ctx, record, message) {
  if (!config.payment.manual.notifyOwner) return;
  const sock = ctx.sock;
  if (!sock) return;

  const summary = buildOwnerSummary(record, message);
  let proofBuffer = null;
  if (message?.message?.imageMessage) {
    try {
      const baileys = await import('baileys');
      proofBuffer = await baileys.downloadMediaMessage(
        message,
        'buffer',
        {},
        { logger: ctx.logger, reuploadRequest: sock.updateMediaMessage }
      );
    } catch (error) {
      ctx.logger?.debug?.({ error: error.message }, 'Gagal mengunduh bukti untuk owner');
    }
  }

  for (const ownerJid of ownerJids()) {
    const ownerCtx = buildUserCtx({ api: ctx.api, sock, logger: ctx.logger, jid: ownerJid });
    try {
      if (proofBuffer) {
        await ownerCtx.sendImage(proofBuffer, `🧾 Bukti pembayaran ${record.refId}`);
      } else {
        await ownerCtx.sendText(summary);
      }
      await ownerCtx.sendButtons({
        title: '🧾 Order Manual Menunggu Konfirmasi',
        body: proofBuffer ? `Ref: ${record.refId}\nPilih aksi untuk order ini:` : summary.slice(0, 1024),
        footer: footerText(),
        buttons: [
          { id: `admin:approve:${record.refId}`, text: '✅ Approve' },
          { id: `admin:reject:${record.refId}`, text: '❌ Reject' }
        ]
      });
    } catch (error) {
      ctx.logger?.warn?.({ ownerJid, error: error.message }, 'Gagal kirim notifikasi manual ke owner');
    }
  }
}

function buildOwnerSummary(record, message) {
  const snapshot = record.orderSnapshot || record;
  const itemName = record.itemName || snapshot.row?.displayName || 'Produk';
  const variantName = record.variantName || snapshot.row?.variantName || '';
  const fieldLines = summarizeFields(record.fields || snapshot.fields || {});
  const proofNote = record.proofCaption || message?.message?.imageMessage?.caption || '';
  return [
    '🧾 *Order Manual Menunggu Konfirmasi*',
    '',
    `Ref: ${record.refId}`,
    `User: ${record.jid}`,
    `Produk: ${itemName}`,
    ...(variantName && variantName !== itemName ? [`Variant: ${variantName}`] : []),
    `Total: ${formatRupiah(record.total)}`,
    ...fieldLines,
    `Bukti: ${message?.message?.imageMessage ? '[image]' : '[tersimpan]'}${
      proofNote ? ` — ${truncate(proofNote, 120)}` : ''
    }`,
    '',
    'Tekan ✅ Approve untuk memproses order, atau ❌ Reject untuk menolak.'
  ].join('\n');
}

export async function approveManualOrder(ctx, refId) {
  const record = db.getManualOrder(refId);
  if (!record) {
    await ctx.sendText(`Order manual *${refId}* tidak ditemukan.`);
    return;
  }
  if (record.status === 'approved') {
    await ctx.sendText(`Order manual *${refId}* sudah disetujui sebelumnya.`);
    return;
  }
  if (record.status === 'rejected') {
    await ctx.sendText(`Order manual *${refId}* sudah ditolak.`);
    return;
  }
  if (record.status !== 'waiting_approval' && record.status !== 'waiting_payment') {
    await ctx.sendText(`Status order manual *${refId}*: ${record.status}. Tidak bisa disetujui.`);
    return;
  }
  if (record.expiresAt && Date.now() > Number(record.expiresAt)) {
    await ctx.sendText(`Order manual *${refId}* sudah kedaluwarsa. Minta user mengulang order.`);
    return;
  }

  const userCtx = buildUserCtx({ api: ctx.api, sock: ctx.sock, logger: ctx.logger, jid: record.jid });
  const now = Date.now();
  // Jejak audit bukti pembayaran: nominal yang disetujui, metode, dan catatan bukti.
  const auditPatch = {
    paidAmount: Number(record.total || 0),
    paymentMethod: 'manual',
    proofCaption: record.proofCaption || ''
  };

  // Mode tanpa potong saldo: hanya catat persetujuan, owner proses manual di luar API.
  if (!config.payment.manual.deductAfterApproval) {
    db.updateManualOrder(refId, {
      status: 'approved',
      approvalStatus: 'approved',
      approvedAt: now,
      approvedBy: ctx.senderNumber || null,
      ...auditPatch
    });
    clearIfManualSession(record.jid, refId);
    try {
      await userCtx.sendText(
        `✅ Pembayaran manual kamu sudah dikonfirmasi owner.\n\nRef: *${refId}*\nPesanan akan diproses admin dan hasilnya dikirim ke chat ini.`
      );
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'Gagal kirim konfirmasi manual ke user');
    }
    await ctx.sendText(`✅ Order manual *${refId}* disetujui. Saldo tidak dipotong (MANUAL_DEDUCT_AFTER_APPROVAL=false).`);
    return;
  }

  // Mode potong saldo: buat order lewat POST /v1/trx dengan ref yang sama.
  const snapshot = record.orderSnapshot || {};
  const order = orderFromSnapshot(snapshot, {
    refId,
    orderRefId: refId,
    paymentMode: 'manual',
    manualOrderId: refId,
    orderPrice: record.total,
    topupCredit: Number(record.total || 0)
  });

  try {
    const submitted = await submitOrder(ctx.api, order, {
      refId,
      save: (patch) => db.updateManualOrder(refId, { lockToken: patch.lockToken || null })
    });
    const result = submitted.result;
    const data = unwrapData(result);
    const status = lower(data.status || 'pending');

    db.updateManualOrder(refId, {
      status: 'approved',
      approvalStatus: 'approved',
      approvedAt: now,
      approvedBy: ctx.senderNumber || null,
      lockToken: null,
      ...auditPatch
    });
    db.addOrder({
      refId: data.ref_id || refId,
      jid: record.jid,
      itemId: record.itemId || order.row?.id,
      itemName: record.itemName || order.row?.displayName || 'Produk',
      price: record.price ?? order.price,
      quantity: record.quantity || order.quantity,
      status,
      lastStatus: status,
      terminal: Boolean(data.status && ['completed', 'failed', 'canceled', 'cancelled', 'refunded', 'expired'].includes(status)),
      manual: true
    });

    clearIfManualSession(record.jid, refId);

    try {
      await sendTextWithButtons(
        userCtx,
        `✅ *Pembayaran disetujui owner*\n\n${formatTransaction(result)}`,
        {
          footer: footerText(),
          buttons: [
            { id: `trx:detail:${data.ref_id || refId}`, text: '🔎 Cek Status' },
            { id: 'menu:history', text: '🧾 Riwayat' },
            { id: 'menu:home', text: '🏠 Menu' }
          ]
        }
      );
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'Gagal kirim hasil order manual ke user');
    }

    await ctx.sendText(`✅ Order manual *${refId}* disetujui dan diproses. Saldo reseller dipotong.`);
  } catch (error) {
    const code = String(error?.code || '');
    ctx.logger?.warn?.(
      { code, status: error?.status, apiMessage: error?.message, apiResponse: error?.data, refId },
      'Gagal memproses order manual setelah approval'
    );

    // Timeout: cek transaksi dengan ref yang sama sebelum menyerah.
    if (['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR'].includes(code)) {
      const existing = await tryFetchTransaction(ctx.api, refId);
      if (existing) {
        const data = unwrapData(existing);
        const status = lower(data.status || 'pending');
        db.updateManualOrder(refId, {
          status: 'approved',
          approvalStatus: 'approved',
          approvedAt: now,
          approvedBy: ctx.senderNumber || null,
          ...auditPatch
        });
        db.addOrder({
          refId: data.ref_id || refId,
          jid: record.jid,
          itemId: record.itemId || order.row?.id,
          itemName: record.itemName || order.row?.displayName || 'Produk',
          price: record.price ?? order.price,
          quantity: record.quantity || order.quantity,
          status,
          lastStatus: status,
          terminal: Boolean(data.status && ['completed', 'failed', 'canceled', 'cancelled', 'refunded', 'expired'].includes(status)),
          manual: true
        });
        clearIfManualSession(record.jid, refId);
        await sendLongText(userCtx, `✅ *Pembayaran disetujui owner*\n\n${formatTransaction(existing)}`);
        await ctx.sendText(`✅ Order manual *${refId}* sudah ada di server dan disetujui.`);
        return;
      }
    }

    await releaseLock(ctx.api, order);
    db.updateManualOrder(refId, { lockToken: null });

    if (code === 'BALANCE_IS_INSUFFICIENT') {
      await ctx.sendText(
        `❌ Saldo reseller tidak cukup untuk order manual *${refId}*. Top up saldo dulu, lalu tekan ✅ Approve lagi.`
      );
      return;
    }

    await ctx.sendText(
      `❌ Gagal memproses order manual *${refId}*: ${toUserMessage(error)}\n\nStatus order tetap menunggu. Perbaiki masalah lalu tekan ✅ Approve lagi.`
    );
  }
}

export async function rejectManualOrder(ctx, refId) {
  const record = db.getManualOrder(refId);
  if (!record) {
    await ctx.sendText(`Order manual *${refId}* tidak ditemukan.`);
    return;
  }
  if (record.status === 'rejected') {
    await ctx.sendText(`Order manual *${refId}* sudah ditolak.`);
    return;
  }
  if (record.status === 'approved') {
    await ctx.sendText(`Order manual *${refId}* sudah disetujui dan tidak bisa ditolak.`);
    return;
  }

  if (record.lockToken) {
    try {
      await ctx.api.releaseLock(record.lockToken);
    } catch {
      // abaikan
    }
  }

  db.updateManualOrder(refId, {
    status: 'rejected',
    approvalStatus: 'rejected',
    rejectedAt: Date.now(),
    rejectedBy: ctx.senderNumber || null,
    lockToken: null
  });

  clearIfManualSession(record.jid, refId);

  const userCtx = buildUserCtx({ api: ctx.api, sock: ctx.sock, logger: ctx.logger, jid: record.jid });
  try {
    const reason = record.rejectReason ? `\nAlasan: ${record.rejectReason}` : '';
    await userCtx.sendText(
      `❌ Maaf, pembayaran manual kamu untuk order *${refId}* ditolak owner.${reason}\n\nSaldo tidak dipotong. Kamu bisa order ulang lewat menu.`
    );
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'Gagal kirim penolakan manual ke user');
  }

  await ctx.sendText(`❌ Order manual *${refId}* ditolak. User sudah diberi tahu dan saldo tidak dipotong.`);
}

export async function cancelManualOrder(jid, refId) {
  const record = db.getManualOrder(refId);
  if (!record) return;
  if (record.status === 'waiting_payment') {
    db.updateManualOrder(refId, { status: 'canceled', approvalStatus: 'canceled' });
  }
}

function clearIfManualSession(jid, refId) {
  const key = orderKey(jid);
  const session = getSession(key);
  if (!session) return;
  if (session.manualOrderId && String(session.manualOrderId) !== String(refId)) return;
  if (!['manual_waiting_payment', 'manual_waiting_approval'].includes(session.step)) return;
  clearSession(key);
}

export { notifyOwners };
