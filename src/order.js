import config from '../config.js';
import { formatRupiah, formatDateTimeLoose } from './helpers.js';
import { unwrapData } from './sekalipay.js';

const PLAIN_NOTE_MAX = 50;

const ORDER_TERMINAL_STATUSES = new Set(['completed', 'failed', 'canceled', 'cancelled', 'refunded', 'expired']);
const TOPUP_TERMINAL_STATUSES = new Set([
  'paid',
  'success',
  'succeeded',
  'completed',
  'failed',
  'expired',
  'canceled',
  'cancelled',
  'refunded'
]);
const NEUTRAL_CHECK_CODES = new Set([
  'PURCHASE_CHECK_UNAVAILABLE',
  'PURCHASE_CHECK_UNSUPPORTED',
  'PURCHASE_CHECK_RATE_LIMITED',
  'PURCHASE_CHECK_INVALID_PARAMS'
]);

const CHECK_MESSAGES = {
  BALANCE_IS_INSUFFICIENT: 'Saldo reseller tidak mencukupi untuk order ini.',
  PRODUCT_TEMPORARILY_UNAVAILABLE: 'Produk sedang tidak tersedia. Coba lagi nanti.',
  ITEM_ID_NOT_VALID: 'Produk sudah tidak aktif.',
  PROVIDER_QTY_NOT_ALLOWED: 'Nominal tidak diizinkan untuk produk ini.',
  BELOW_MIN_ORDER: 'Jumlah di bawah minimal order.',
  ABOVE_MAX_ORDER: 'Jumlah di atas maksimal order.'
};

const lower = (value) => String(value ?? '').toLowerCase();

/**
 * Tentukan kebutuhan input untuk satu varian berdasarkan kontrak SekaliPay:
 * order_process, required_fields, provider_meta, dan validation.
 */
export function getRequirements(row = {}) {
  const fields = Array.isArray(row.requiredFields) ? row.requiredFields : [];
  const findField = (key) => fields.find((field) => lower(field.key) === key);

  const providerQtyField = findField('provider_qty');
  const zoneField = findField('zone_id');
  const noteField = findField('note') || findField('target') || findField('user_id') || findField('customer_id');

  const openDenom = (Boolean(row.providerMeta?.openDenom) || Boolean(providerQtyField)) && config.store.askProviderQtyForOpenDenom;
  const process = lower(row.orderProcess);
  const noteRequiredByProcess = (config.store.noteRequiredFor || []).map(lower).includes(process);
  const isSmm = process === 'smm';
  const isManual = process === 'manual';

  const validationFields = Array.isArray(row.validation?.fields) ? row.validation.fields : [];
  const validationField = validationFields.find((field) => ['customer_id', 'user_id', 'target'].includes(lower(field.key)));

  const targetRequired = isSmm || openDenom || noteRequiredByProcess || Boolean(noteField?.required && lower(noteField.key) !== 'zone_id');
  const targetOptional = !targetRequired && isManual && config.store.askNoteForManual;
  const needsTarget = targetRequired || targetOptional;

  const requiresZone =
    config.store.askZoneForGame &&
    (Boolean(row.validation?.requiresZoneId) || Boolean(zoneField));

  return {
    process,
    isSmm,
    isManual,
    openDenom,
    needsTarget,
    targetRequired,
    targetOptional,
    requiresZone,
    targetLabel: isSmm
      ? 'Link atau username target SMM'
      : noteField?.label || validationField?.label || (openDenom ? 'Nomor tujuan' : 'Nomor tujuan / User ID'),
    zoneLabel: validationFields.find((field) => lower(field.key) === 'zone_id')?.label || zoneField?.label || 'Zone / Server ID',
    qtyLabel: row.providerMeta?.qtyLabel || providerQtyField?.label || 'Nominal',
    providerQtyField,
    maxPlainNoteLength: PLAIN_NOTE_MAX
  };
}

export function getProviderQtyBounds(row = {}) {
  const meta = row.providerMeta || {};
  const field = (row.requiredFields || []).find((item) => lower(item.key) === 'provider_qty') || {};
  return {
    min: meta.minQty ?? field.min ?? null,
    max: meta.maxQty ?? field.max ?? null,
    step: meta.stepQty ?? field.step ?? 1
  };
}

export function validateProviderQty(row, value) {
  const bounds = getProviderQtyBounds(row);
  const qty = Number(value);

  if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
    return { ok: false, message: 'Nominal tidak valid. Kirim angka bulat tanpa titik atau koma.' };
  }
  if (bounds.min !== null && bounds.min !== undefined && qty < Number(bounds.min)) {
    return { ok: false, message: `Nominal minimal ${formatRupiah(bounds.min)}.` };
  }
  if (bounds.max !== null && bounds.max !== undefined && qty > Number(bounds.max)) {
    return { ok: false, message: `Nominal maksimal ${formatRupiah(bounds.max)}.` };
  }
  const step = Number(bounds.step || 1);
  if (step > 1) {
    const base = Number(bounds.min || 0);
    if ((qty - base) % step !== 0) {
      return { ok: false, message: `Nominal harus kelipatan ${step}${base ? ` mulai dari ${formatRupiah(base)}` : ''}.` };
    }
  }
  return { ok: true };
}

export function validateTargetInput(row, rawValue) {
  const req = getRequirements(row);
  const value = String(rawValue ?? '').trim();

  if (!value) return { ok: false, message: 'Target tidak boleh kosong.' };
  if (/\s/.test(value)) return { ok: false, message: 'Target tidak boleh mengandung spasi.' };
  if (value.length > (req.isSmm || req.openDenom ? 200 : PLAIN_NOTE_MAX)) {
    return {
      ok: false,
      message: `Target terlalu panjang (maksimal ${req.isSmm || req.openDenom ? 200 : PLAIN_NOTE_MAX} karakter).`
    };
  }
  return { ok: true };
}

export function validateZoneInput(rawValue) {
  const value = String(rawValue ?? '').trim();
  if (!/^[A-Za-z0-9._-]{1,20}$/.test(value)) {
    return { ok: false, message: 'Zone atau Server ID tidak valid. Kirim huruf/angka saja, maksimal 20 karakter.' };
  }
  return { ok: true };
}

/**
 * Bangun `note` sesuai tipe produk:
 * - SMM: JSON string { target, opt_smm, comment_smm }
 * - Open denom: JSON string { target, provider_qty, zone_id? }
 * - Lainnya: string target biasa
 */
export function buildNote(row, { target = '', zoneId = '', providerQty = null } = {}) {
  const req = getRequirements(row);

  if (req.isSmm) {
    return JSON.stringify({
      target: String(target),
      opt_smm: [],
      comment_smm: ''
    });
  }

  if (req.openDenom) {
    const payload = {
      target: String(target),
      provider_qty: Number(providerQty)
    };
    if (zoneId) payload.zone_id = String(zoneId);
    return JSON.stringify(payload);
  }

  return String(target || '');
}

export function isNeutralCheck(check) {
  if (!check || typeof check !== 'object') return true;
  if (check.purchasable !== false) return true;
  return NEUTRAL_CHECK_CODES.has(String(check.code || ''));
}

export function purchaseCheckReason(check) {
  const code = String(check?.code || '');
  return CHECK_MESSAGES[code] || check?.message || 'Produk belum bisa dibeli saat ini.';
}

/**
 * Ambil ulang detail item (harga, stok, seller_note) dan purchase_check.
 * Gagal tidak menghentikan order; nilai lama dipertahankan.
 */
export async function refreshDetail(client, order) {
  try {
    const req = getRequirements(order.row);
    // Minta harga satuan (quantity 1) agar estimateTotal mengalikan qty sekali saja.
    const response = await client.itemDetail(order.row.id, {
      quantity: 1,
      ...(req.openDenom && order.providerQty ? { providerQty: order.providerQty } : {})
    });
    const data = unwrapData(response);
    if (!data || typeof data !== 'object') return order;

    const price = Number(data.price);
    if (data.price !== undefined && Number.isFinite(price)) order.price = price;
    if (data.stock !== undefined && data.stock !== null) order.row.stock = Number(data.stock);
    if (data.seller_note) order.row.sellerNote = data.seller_note;
    order.check = data.purchase_check && typeof data.purchase_check === 'object' ? data.purchase_check : null;
    order.checkedAt = Date.now();
    return order;
  } catch {
    // Purchase check bersifat opsional. Jangan blokir order karena gagal cek.
    return order;
  }
}

export function estimateTotal(row, order) {
  if (row.providerMeta?.openDenom || getRequirements(row).openDenom) {
    const basePrice = Math.max(0, Number(order.price || 0));
    const providerQty = Math.max(0, Number(order.fields?.provider_qty ?? order.providerQty ?? 0));
    if (providerQty > 0) {
      // Harga item open denom adalah biaya/admin produk; nominal provider_qty ditambahkan.
      // Bila API sudah mengembalikan harga total (>= nominal), pakai harga itu.
      return basePrice < providerQty ? basePrice + providerQty : basePrice;
    }
    return basePrice;
  }
  return Number(order.price || 0) * Number(order.quantity || 1);
}

// ---------- Status helpers ----------

export function isOrderTerminal(statusOrPayload) {
  if (statusOrPayload && typeof statusOrPayload === 'object') {
    const data = unwrapData(statusOrPayload);
    const status = lower(data.status);
    if (ORDER_TERMINAL_STATUSES.has(status)) return true;
    const h2h = data.h2h_results || statusOrPayload.h2h_results || [];
    if (Array.isArray(h2h) && h2h.length) {
      return h2h.every((entry) => {
        const dispatch = lower(entry.dispatch_status);
        if (dispatch === 'completed' || dispatch === 'failed') return true;
        const total = Number(entry.total_units || 0);
        return total > 0 && Number(entry.delivered_units || 0) + Number(entry.failed_units || 0) >= total;
      });
    }
    return false;
  }
  return ORDER_TERMINAL_STATUSES.has(lower(statusOrPayload));
}

export function isTopupTerminal(statusOrPayload) {
  const status = typeof statusOrPayload === 'object' ? lower(unwrapData(statusOrPayload).status) : lower(statusOrPayload);
  return TOPUP_TERMINAL_STATUSES.has(status);
}

export function statusEmoji(status) {
  const value = lower(status);
  if (['completed', 'paid', 'success', 'succeeded', 'sent'].includes(value)) return '✅';
  if (['failed', 'canceled', 'cancelled', 'expired'].includes(value)) return '❌';
  if (['refunded'].includes(value)) return '↩️';
  if (['partial'].includes(value)) return '⚠️';
  return '⏳';
}

// ---------- Formatters ----------

function formatItems(data) {
  const lines = [];
  const items = Array.isArray(data.items) ? data.items : [];

  for (const item of items) {
    const name = [item.product_name, item.variant_name].filter(Boolean).join(' — ') || 'Item';
    const qty = item.qty ?? item.quantity ?? 1;
    const price = item.price !== undefined ? ` (${formatRupiah(item.price)})` : '';
    lines.push(`• ${name} x${qty}${price}`);

    if (item.product_license) {
      lines.push(`  🔑 Data: ${item.product_license}`);
    }
    if (Array.isArray(item.licenses)) {
      for (const license of item.licenses) {
        if (license?.product_license) lines.push(`  🔑 Data: ${license.product_license}`);
      }
    }
    if (item.seller_note) {
      lines.push(`  ℹ️ ${item.seller_note}`);
    }
    if (item.status && lower(item.status) !== lower(data.status)) {
      lines.push(`  Status item: ${item.status}`);
    }
    if (lower(item.order_process) === 'manual' && !item.product_license && !(item.licenses?.length)) {
      lines.push('  ⏳ Menunggu proses admin.');
    }
  }

  return lines;
}

function formatH2h(payload, data) {
  const lines = [];
  const results = data.h2h_results || payload?.h2h_results || [];
  if (!Array.isArray(results) || !results.length) return lines;

  lines.push('', '🚚 *Hasil H2H*');
  for (const entry of results) {
    const dispatch = entry.dispatch_status || '-';
    lines.push(`Status: ${statusEmoji(dispatch)} ${dispatch}`);

    for (const unit of entry.units || []) {
      const info = unit.sn || unit.message || unit.log_message || unit.dispatch_status || '-';
      lines.push(`  • ${info}${unit.dispatch_status ? ` (${unit.dispatch_status})` : ''}`);
    }
    if (!entry.units?.length && (entry.sn || entry.log_message)) {
      lines.push(`  SN/Info: ${entry.sn || entry.log_message}`);
    }
    if (entry.total_units !== undefined) {
      lines.push(`  Unit: ${entry.delivered_units ?? 0} terkirim, ${entry.failed_units ?? 0} gagal, total ${entry.total_units}`);
    }
    if (lower(dispatch) === 'failed') {
      lines.push('  Catatan: saldo dikembalikan otomatis.');
    }
  }
  return lines;
}

function formatSmm(data) {
  const lines = [];
  const results = data.smm_results || [];
  if (!Array.isArray(results) || !results.length) return lines;

  lines.push('', '📈 *Hasil SMM*');
  for (const entry of results) {
    const parts = [];
    if (entry.order_id) parts.push(`Order ID: ${entry.order_id}`);
    if (entry.status) parts.push(`Status: ${entry.status}`);
    if (entry.start_count !== undefined) parts.push(`Awal: ${entry.start_count}`);
    if (entry.delivered_count !== undefined) parts.push(`Terkirim: ${entry.delivered_count}`);
    if (entry.remains !== undefined) parts.push(`Sisa: ${entry.remains}`);
    if (entry.refund_amount !== undefined && entry.refund_amount !== null) parts.push(`Refund: ${formatRupiah(entry.refund_amount)}`);
    lines.push(`• ${parts.join(' • ') || '-'}`);
  }
  return lines;
}

export function formatTransaction(payload, { title = '✅ *Pesanan berhasil dibuat*' } = {}) {
  const data = unwrapData(payload);
  const refId = data.ref_id || data.invoice || '-';
  const status = data.status || '-';
  const lines = [title, '', `Ref: *${refId}*`];

  if (data.invoice && data.invoice !== refId) lines.push(`Invoice: ${data.invoice}`);
  lines.push(`Status: *${statusEmoji(status)} ${status}*`);
  if (data.amount !== undefined && data.amount !== null) lines.push(`Total: ${formatRupiah(data.amount)}`);
  if (data.created_at) lines.push(`Dibuat: ${formatDateTimeLoose(data.created_at)}`);

  const itemLines = formatItems(data);
  if (itemLines.length) lines.push('', ...itemLines);

  lines.push(...formatH2h(payload, data));
  lines.push(...formatSmm(data));

  const paymentLink = data.payment_link || data.payment_url;
  if (paymentLink) lines.push('', `💳 Link pembayaran: ${paymentLink}`);
  if (data.qr_link) lines.push(`📱 QR: ${data.qr_link}`);
  if (data.expired_at) lines.push(`⏰ Berlaku sampai: ${formatDateTimeLoose(data.expired_at)}`);

  const pendingStatus = !isOrderTerminal(data);
  if (pendingStatus && !paymentLink) {
    lines.push('', 'Pesanan masih diproses. Kamu akan mendapat notifikasi otomatis saat status berubah.');
  }

  return lines.join('\n').trim();
}

export function formatTopup(payload, { title = '💳 *Top Up Saldo*' } = {}) {
  const data = unwrapData(payload);
  const refId = data.ref_id || data.invoice || '-';
  const status = data.status || '-';
  const lines = [title, '', `Ref: *${refId}*`];

  if (data.invoice && data.invoice !== refId) lines.push(`Invoice: ${data.invoice}`);
  lines.push(`Status: *${statusEmoji(status)} ${status}*`);
  if (data.payment_code) lines.push(`Channel: ${data.payment_code}`);
  if (data.amount !== undefined && data.amount !== null) lines.push(`Total bayar: *${formatRupiah(data.amount)}*`);
  if (data.price !== undefined && data.price !== null) lines.push(`Nominal saldo: ${formatRupiah(data.price)}`);
  if (data.fees !== undefined && data.fees !== null) lines.push(`Biaya: ${formatRupiah(data.fees)}`);

  const paymentLink = data.payment_link || data.payment_url;
  if (paymentLink) lines.push('', `💳 Link pembayaran: ${paymentLink}`);
  if (data.qr_link) lines.push(`📱 QR: ${data.qr_link}`);
  const expiry = data.expired_at || data.expires_at;
  if (expiry) lines.push(`⏰ Berlaku sampai: ${formatDateTimeLoose(expiry)}`);
  if (!paymentLink && !data.qr_link && !isTopupTerminal(status)) {
    lines.push('', 'Link pembayaran belum tersedia. Tekan *Cek Status* beberapa saat lagi.');
  }

  return lines.join('\n').trim();
}
