import crypto from 'node:crypto';
import config from '../../config.js';
import db from '../db.js';
import { unwrapData } from '../sekalipay.js';
import { decryptGatewayWebhookSecret } from './jadibot/gatewayVault.js';

/**
 * Abstraksi payment gateway agar mudah diganti (SekaliPay saldo, Midtrans, Xendit, Duitku, dll).
 *
 * Interface PaymentGateway:
 *   createInvoice({ refId, amount, channel, metadata }) -> invoice
 *   getInvoice(refId)                                   -> invoice
 *   verifyWebhook(payload, signature)                   -> boolean
 *   refund?(refId, reason)                              -> hasil refund
 *
 * Catatan model pembayaran:
 * - SekaliPayBalanceGateway memakai POST /v1/balance (top up saldo reseller).
 * - Untuk pelanggan yang membayar langsung ke merchant (bukan saldo reseller),
 *   buat adapter gateway lain yang mengimplementasikan interface yang sama.
 */

const PAID_STATUSES = new Set(['paid', 'completed', 'success', 'succeeded']);
const FAILED_STATUSES = new Set(['failed', 'canceled', 'cancelled', 'refunded', 'expired']);
const lower = (value) => String(value ?? '').toLowerCase();

function normalizeInvoice(response, refId) {
  const data = unwrapData(response);
  const fees =
    data.fees ??
    data.fee ??
    data.fee_total ??
    (Number(data.amount) && Number(data.price) ? Number(data.amount) - Number(data.price) : null);
  return {
    refId: data.ref_id || refId || null,
    amount: data.amount ?? null,
    price: data.price ?? null,
    fees,
    status: lower(data.status || 'pending'),
    paymentLink: data.payment_link || data.payment_url || null,
    qrLink: data.qr_link || null,
    expiresAt: data.expired_at || data.expires_at || null
  };
}

export class SekaliPayBalanceGateway {
  constructor(api, options = {}) {
    this.api = api;
    this.secret = options.webhookSecret ?? config.payment.webhook?.secret ?? '';
  }

  async createInvoice({ refId, amount, channel, metadata } = {}) {
    const response = await this.api.topupBalance({ refId, code: channel, amount: Number(amount) });
    return { ...normalizeInvoice(response, refId), metadata: metadata || null, raw: response };
  }

  async getInvoice(refId) {
    const response = await this.api.transaction(refId);
    return { ...normalizeInvoice(response, refId), raw: response };
  }

  /**
   * Verifikasi signature webhook HMAC-SHA256 atas payload mentah.
   * Format header: "<hex>" atau "sha256=<hex>".
   */
  verifyWebhook(payload, signature) {
    return verifyWebhookSignature(payload, signature, this.secret);
  }

  async refund() {
    throw Object.assign(new Error('Refund tidak didukung untuk gateway saldo.'), {
      code: 'REFUND_NOT_SUPPORTED'
    });
  }
}

/** Verifikasi signature HMAC-SHA256 atas payload mentah dengan secret tertentu. */
export function verifyWebhookSignature(payload, signature, secret) {
  if (!secret) return false;
  if (!signature) return false;
  const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ''), 'utf8');
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const provided = String(signature).trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const expectedBuffer = Buffer.from(expected, 'hex');
  const providedBuffer = Buffer.from(provided, 'hex');
  if (expectedBuffer.length !== providedBuffer.length) return false;
  return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
}

/** Buat gateway aktif. Ganti fungsi ini untuk memakai payment gateway lain. */
export function getPaymentGateway(api) {
  return new SekaliPayBalanceGateway(api);
}

/** Baca body request HTTP dengan batas ukuran; lempar error BODY_TOO_LARGE bila lewat. */
export async function readBodyLimited(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > maxBytes) {
      throw Object.assign(new Error('Body terlalu besar.'), { code: 'BODY_TOO_LARGE' });
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parsePayload(payload) {
  if (payload && typeof payload === 'object' && !Buffer.isBuffer(payload)) return payload;
  try {
    return JSON.parse(String(payload ?? ''));
  } catch {
    return null;
  }
}

function eventFromPayload(body) {
  const data = body?.data && typeof body.data === 'object' ? body.data : body || {};
  const refId = data.ref_id || data.refId || body?.ref_id || null;
  const status = lower(data.status || body?.status || body?.event || 'pending');
  const eventId =
    body?.id || body?.event_id || body?.webhook_id || data.event_id || (refId ? `${refId}:${status}` : null);
  return {
    eventId: eventId ? String(eventId) : null,
    refId: refId ? String(refId) : null,
    status,
    amount: data.amount ?? null,
    price: data.price ?? null,
    data
  };
}

/**
 * Proses webhook pembayaran: verifikasi signature, idempotency per event ID,
 * lalu lanjutkan order jika lunas. Aman dipanggil berulang (retry).
 */
function jadibotWebhookSecret(refId) {
  const order = db.findJbOrderByRef(refId);
  // Secret instance hanya dipakai untuk order yang invoicenya dibuat lewat gateway instance.
  // Order yang jatuh ke gateway owner diverifikasi dengan secret global owner.
  if (!order || order.gatewayVia !== 'instance') return '';
  const record = db.getJbInstance(order.instance_number || order.number) || db.findJbInstanceByNumber(order.instance_number || order.number);
  return decryptGatewayWebhookSecret(record?.gateway);
}

export async function handleWebhook({ payload, signature, api, sock = null, logger = null } = {}) {
  const gateway = getPaymentGateway(api);
  const body = parsePayload(payload);
  if (!body) return { ok: false, error: 'INVALID_PAYLOAD' };

  const event = eventFromPayload(body);
  if (!event.eventId || !event.refId) return { ok: false, error: 'INVALID_EVENT' };

  // Verifikasi signature: secret global owner, atau secret instance jadibot bila ada (F17).
  let verified = gateway.verifyWebhook(payload, signature);
  let jbOrder = null;
  if (!verified) {
    const instanceSecret = jadibotWebhookSecret(event.refId);
    if (instanceSecret) {
      verified = verifyWebhookSignature(payload, signature, instanceSecret);
      jbOrder = db.findJbOrderByRef(event.refId);
    }
  }
  if (!verified) {
    return { ok: false, error: 'INVALID_SIGNATURE' };
  }

  if (db.hasWebhookEvent(event.eventId)) {
    return { ok: true, duplicate: true, eventId: event.eventId, refId: event.refId };
  }
  db.markWebhookEvent(event.eventId);

  const record = db.getPendingPurchase(event.refId);
  if (!record) {
    // Coba order jadibot (pembayaran otomatis instance bot).
    jbOrder = jbOrder || db.findJbOrderByRef(event.refId);
    if (jbOrder) {
      const jadibotPayment = await import('./jadibot/payment.js');
      const result = await jadibotPayment.handleJadibotWebhook({ event, api, logger, payload, signature });
      // Tolak validasi (mis. nominal salah/signature salah) tidak menandai event selesai,
      // agar webhook sah berikutnya dengan event ID sama tetap bisa diproses.
      if (!result.ok) db.unmarkWebhookEvent(event.eventId);
      return { ...result, eventId: event.eventId, refId: event.refId };
    }
    return { ok: true, ignored: true, eventId: event.eventId, refId: event.refId };
  }

  if (PAID_STATUSES.has(event.status)) {
    const paymentService = await import('./paymentService.js');
    try {
      await paymentService.handlePaid(record, event.data, { api, sock, logger });
    } catch (error) {
      // Lepas tanda event agar retry gateway dengan event ID sama tetap diproses.
      db.unmarkWebhookEvent(event.eventId);
      throw error;
    }
    return { ok: true, handled: 'paid', eventId: event.eventId, refId: event.refId };
  }

  if (FAILED_STATUSES.has(event.status)) {
    db.updateTopup(event.refId, { status: event.status, lastStatus: event.status, terminal: true });
    db.deletePendingPurchase(event.refId);
    return { ok: true, handled: event.status, eventId: event.eventId, refId: event.refId };
  }

  db.updateTopup(event.refId, { status: event.status, lastStatus: event.status });
  return { ok: true, handled: 'pending', eventId: event.eventId, refId: event.refId };
}
