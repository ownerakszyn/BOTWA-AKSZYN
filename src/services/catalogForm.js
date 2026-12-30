import config from '../../config.js';
import { cleanDigits, formatRupiah } from '../helpers.js';

/**
 * Form dinamis berdasarkan kontrak katalog SekaliPay:
 * required_fields, provider_meta, validation, dan order_process.
 * Tidak ada field produk yang di-hardcode: semua berasal dari katalog.
 */

const TARGET_KEYS = new Set([
  'note',
  'target',
  'customer_id',
  'user_id',
  'userid',
  'phone',
  'number',
  'msisdn',
  'email',
  'tujuan',
  'nomor'
]);
const ZONE_KEYS = new Set(['zone_id', 'server_id', 'zone', 'server', 'zoneid', 'serverid']);
const QTY_KEYS = new Set(['provider_qty', 'amount', 'nominal', 'qty', 'quantity']);
const SMM_TARGET_KEYS = new Set(['link', 'url', 'note', 'target']);
const POSTPAID_PROCESS = new Set(['postpaid', 'bill', 'tagihan', 'inquiry', 'pascabayar']);

const lower = (value) => String(value ?? '').toLowerCase();
const toNumberOrNull = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export function isPostpaidProduct(row = {}) {
  const process = lower(row.orderProcess);
  const raw = row.raw || {};
  const type = lower(raw.type || raw.product_type || raw.order_type);
  return Boolean(
    POSTPAID_PROCESS.has(process) ||
      raw.is_postpaid === true ||
      raw.postpaid === true ||
      raw.inquiry === true ||
      POSTPAID_PROCESS.has(type)
  );
}

function canonicalKey(rawKey, process) {
  const key = lower(rawKey).trim();
  if (!key) return null;

  if (process === 'smm' && SMM_TARGET_KEYS.has(key)) return 'target';
  if (key === 'opt_smm' || key === 'option_smm' || key === 'options_smm') return 'opt_smm';
  if (key === 'comment_smm' || key === 'comments_smm') return 'comment_smm';
  if (TARGET_KEYS.has(key)) return 'target';
  if (ZONE_KEYS.has(key)) return 'zone_id';
  if (QTY_KEYS.has(key)) return 'provider_qty';
  return `extra:${key}`;
}

function makeStep(key, field, process) {
  const kind = key === 'target' ? 'target' : key === 'zone_id' ? 'zone' : key === 'provider_qty' ? 'provider_qty' : key === 'opt_smm' ? 'opt_smm' : key === 'comment_smm' ? 'comment_smm' : 'extra';
  const required = field.required !== false;
  const stepKey =
    key === 'zone_id'
      ? 'zone'
      : key === 'provider_qty'
        ? 'provider_qty'
        : key.startsWith('extra:')
          ? `field:${key.slice(6)}`
          : key;

  return {
    key,
    sourceKey: field.sourceKey || key,
    label: String(field.label || defaultLabel(kind, process, key)),
    required,
    optional: !required,
    kind,
    stepKey,
    min: toNumberOrNull(field.min),
    max: toNumberOrNull(field.max),
    step: toNumberOrNull(field.step),
    numeric: kind === 'provider_qty' || (kind === 'extra' && (field.min !== null || field.max !== null))
  };
}

function defaultLabel(kind, process, key) {
  if (kind === 'zone') return 'Zone / Server ID';
  if (kind === 'provider_qty') return 'Nominal';
  if (kind === 'opt_smm') return 'Opsi tambahan SMM (opsional)';
  if (kind === 'comment_smm') return 'Komentar SMM';
  if (kind === 'extra') return key.replace(/^extra:/, '');
  if (process === 'smm') return 'Link atau username target SMM';
  if (process === 'manual') return 'Catatan untuk admin';
  if (isPostpaidProduct({ orderProcess: process })) return 'Nomor pelanggan / ID';
  if (process === 'h2h') return 'Nomor tujuan / User ID';
  return 'Nomor tujuan / User ID';
}

/**
 * Susun daftar langkah form untuk satu varian.
 * Urutan: target -> zone -> field tambahan/SMM -> nominal (provider_qty).
 */
export function getFormRequirements(row = {}) {
  const process = lower(row.orderProcess) || 'auto';
  const isSmm = process === 'smm';
  const isManual = process === 'manual';
  const isPostpaid = isPostpaidProduct(row);
  const fields = Array.isArray(row.requiredFields) ? row.requiredFields : [];
  const stepMap = new Map();

  const addStep = (rawKey, field = {}) => {
    const key = canonicalKey(rawKey, process);
    if (!key) return;
    const existing = stepMap.get(key);
    if (existing) {
      // Merge: pertahankan label pertama, required jika salah satu required.
      existing.required = existing.required || field.required !== false;
      existing.optional = !existing.required;
      if (field.label && (!existing.label || existing.label === defaultLabel(existing.kind, process, key))) {
        existing.label = String(field.label);
      }
      if (existing.min === null && field.min !== undefined) existing.min = toNumberOrNull(field.min);
      if (existing.max === null && field.max !== undefined) existing.max = toNumberOrNull(field.max);
      if (existing.step === null && field.step !== undefined) existing.step = toNumberOrNull(field.step);
      return;
    }
    stepMap.set(key, makeStep(key, field, process));
  };

  for (const field of fields) {
    if (!field || typeof field !== 'object' || !field.key) continue;
    addStep(field.key, {
      label: field.label,
      required: field.required !== false,
      min: field.min,
      max: field.max,
      step: field.step,
      sourceKey: field.key
    });
  }

  // provider_meta.open_denom: minta nominal sesuai min/max/step.
  const providerQtyField = stepMap.get('provider_qty');
  const openDenom =
    Boolean(row.providerMeta?.openDenom) || Boolean(providerQtyField);
  if (openDenom && config.store.askProviderQtyForOpenDenom) {
    const meta = row.providerMeta || {};
    const qtyLabel = meta.qtyLabel || providerQtyField?.label || 'Nominal';
    if (providerQtyField) {
      if (providerQtyField.min === null) providerQtyField.min = toNumberOrNull(meta.minQty);
      if (providerQtyField.max === null) providerQtyField.max = toNumberOrNull(meta.maxQty);
      if (providerQtyField.step === null) providerQtyField.step = toNumberOrNull(meta.stepQty);
      providerQtyField.label = qtyLabel;
      providerQtyField.numeric = true;
    } else {
      stepMap.set(
        'provider_qty',
        makeStep(
          'provider_qty',
          {
            label: qtyLabel,
            required: true,
            min: meta.minQty,
            max: meta.maxQty,
            step: meta.stepQty
          },
          process
        )
      );
    }
  } else if (stepMap.has('provider_qty') && config.store.askProviderQtyForOpenDenom === false) {
    // Flag dimatikan: jangan minta nominal.
    stepMap.delete('provider_qty');
  }

  // Validasi ID: produk game/e-wallet dengan validation.available.
  const validationFields = Array.isArray(row.validation?.fields) ? row.validation.fields : [];
  const validationAvailable = Boolean(row.validation?.available);
  if (validationAvailable) {
    if (!stepMap.has('target')) {
      const customerField = validationFields.find((field) =>
        ['customer_id', 'user_id', 'target'].includes(lower(field.key))
      );
      addStep('target', {
        label: customerField?.label || 'User ID / Nomor tujuan',
        required: customerField ? customerField.required !== false : true,
        sourceKey: customerField?.key || 'customer_id'
      });
    }
    if (row.validation?.requiresZoneId || validationFields.some((field) => ZONE_KEYS.has(lower(field.key)))) {
      if (!stepMap.has('zone_id')) {
        const zoneField = validationFields.find((field) => lower(field.key) === 'zone_id');
        addStep('zone_id', {
          label: zoneField?.label || 'Zone / Server ID',
          required: true,
          sourceKey: zoneField?.key || 'zone_id'
        });
      }
    }
  }

  // Produk SMM wajib punya target.
  if (isSmm && !stepMap.has('target')) {
    addStep('target', { label: 'Link atau username target SMM', required: true });
  }

  // Produk open denom/e-wallet butuh nomor tujuan.
  if (openDenom && !stepMap.has('target')) {
    addStep('target', { label: 'Nomor tujuan', required: true });
  }

  // Produk postpaid butuh nomor pelanggan untuk inquiry.
  if (isPostpaid && !stepMap.has('target')) {
    addStep('target', { label: 'Nomor pelanggan / ID', required: true });
  }

  // Fallback H2H tanpa required_fields tetap butuh target.
  if (!fields.length && (config.store.noteRequiredFor || []).map(lower).includes(process) && !stepMap.has('target')) {
    addStep('target', { label: defaultLabel('target', process, 'target'), required: true });
  }

  // Produk manual: catatan opsional hanya jika diaktifkan.
  if (isManual && !stepMap.has('target') && !fields.length && config.store.askNoteForManual) {
    addStep('target', { label: 'Catatan untuk admin', required: false });
  }

  const orderIndex = (step) => {
    if (step.kind === 'target') return 0;
    if (step.kind === 'zone') return 1;
    if (step.kind === 'provider_qty') return 9;
    return 5;
  };

  const steps = [...stepMap.values()].sort((a, b) => orderIndex(a) - orderIndex(b));

  return {
    process,
    isSmm,
    isManual,
    isPostpaid,
    openDenom,
    validationAvailable,
    steps
  };
}

export function hasFieldValue(fields = {}, key) {
  if (!Object.prototype.hasOwnProperty.call(fields, key)) return false;
  const value = fields[key];
  if (Array.isArray(value)) return true;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0;
  if (typeof value === 'string') return value.length > 0;
  return value !== undefined && value !== null;
}

/**
 * Cari langkah form berikutnya yang belum diisi.
 * Field opsional boleh dilewati (skippedFields).
 */
export function findNextFieldStep(row, order = {}) {
  const req = getFormRequirements(row);
  const fields = order.fields || {};
  const skipped = order.skippedFields || {};

  for (const step of req.steps) {
    if (skipped[step.key]) continue;
    if (hasFieldValue(fields, step.key)) continue;
    return { ...step, req };
  }
  return null;
}

export function getProviderQtyBounds(row = {}) {
  const req = getFormRequirements(row);
  const step = req.steps.find((item) => item.key === 'provider_qty');
  return {
    min: step?.min ?? null,
    max: step?.max ?? null,
    step: step?.step ?? 1
  };
}

export function validateZoneValue(rawValue) {
  const value = String(rawValue ?? '').trim();
  if (!/^[A-Za-z0-9._-]{1,20}$/.test(value)) {
    return { ok: false, message: 'Zone atau Server ID tidak valid. Kirim huruf/angka saja, maksimal 20 karakter.' };
  }
  return { ok: true };
}

export function validateProviderQtyValue(step, rawValue) {
  const digits = cleanDigits(rawValue);
  if (!digits) return { ok: false, message: 'Nominal tidak valid. Kirim angka bulat tanpa titik atau koma.' };
  const qty = Number(digits);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
    return { ok: false, message: 'Nominal tidak valid. Kirim angka bulat tanpa titik atau koma.' };
  }
  if (step.min !== null && step.min !== undefined && qty < Number(step.min)) {
    return { ok: false, message: `Nominal minimal ${formatRupiah(step.min)}.` };
  }
  if (step.max !== null && step.max !== undefined && qty > Number(step.max)) {
    return { ok: false, message: `Nominal maksimal ${formatRupiah(step.max)}.` };
  }
  const stepValue = Number(step.step || 1);
  if (stepValue > 1) {
    const base = Number(step.min || 0);
    if ((qty - base) % stepValue !== 0) {
      return {
        ok: false,
        message: `Nominal harus kelipatan ${stepValue}${base ? ` mulai dari ${formatRupiah(base)}` : ''}.`
      };
    }
  }
  return { ok: true, value: qty };
}

/**
 * Validasi input user untuk satu langkah form.
 */
export function parseFieldInput(row, step, rawValue) {
  const value = String(rawValue ?? '').trim();
  const req = getFormRequirements(row);

  if (step.kind === 'zone') {
    const check = validateZoneValue(value);
    return check.ok ? { ok: true, value } : check;
  }

  if (step.kind === 'provider_qty') {
    return validateProviderQtyValue(step, value);
  }

  if (step.kind === 'opt_smm') {
    const items = value
      .split(/[,\n]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (items.length > 10) return { ok: false, message: 'Maksimal 10 opsi tambahan.' };
    return { ok: true, value: items };
  }

  if (step.kind === 'comment_smm') {
    if (!value) return { ok: false, message: 'Komentar tidak boleh kosong. Ketik *skip* untuk melewati.' };
    if (value.length > 200) return { ok: false, message: 'Komentar terlalu panjang (maksimal 200 karakter).' };
    return { ok: true, value };
  }

  if (step.kind === 'extra' && step.numeric) {
    return validateProviderQtyValue(step, value);
  }

  // target dan field teks lain.
  if (!value) return { ok: false, message: `${step.label} tidak boleh kosong.` };
  if (/\s/.test(value)) return { ok: false, message: `${step.label} tidak boleh mengandung spasi.` };
  const maxLength = req.isSmm || req.openDenom ? 200 : 64;
  if (value.length > maxLength) {
    return { ok: false, message: `${step.label} terlalu panjang (maksimal ${maxLength} karakter).` };
  }
  return { ok: true, value };
}

/**
 * Mapping nilai field ke field legacy yang dipakai tampilan/riwayat.
 */
export function applyFieldValue(order, key, value) {
  order.fields = { ...(order.fields || {}), [key]: value };
  if (key === 'target') order.target = Array.isArray(value) ? value.join(', ') : value;
  if (key === 'zone_id') order.zoneId = value;
  if (key === 'provider_qty') order.providerQty = value;
  return order;
}

/**
 * Bangun `note` sesuai tipe produk:
 * - SMM: JSON { target, opt_smm, comment_smm }
 * - Open denom: JSON { target, provider_qty, zone_id? }
 * - Ada field tambahan: JSON { target, ...extras }
 * - Lainnya: string target biasa
 */
export function buildNote(row, state = {}) {
  const req = getFormRequirements(row);
  const fields = state.fields || {};
  const target = fields.target ?? state.target ?? '';
  const zoneId = fields.zone_id ?? state.zoneId ?? '';
  const providerQty = fields.provider_qty ?? state.providerQty ?? null;

  if (req.isSmm) {
    const optSmm = Array.isArray(fields.opt_smm)
      ? fields.opt_smm
      : typeof fields.opt_smm === 'string' && fields.opt_smm
        ? [fields.opt_smm]
        : [];
    return JSON.stringify({
      target: String(target),
      opt_smm: optSmm,
      comment_smm: String(fields.comment_smm || '')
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

  const extras = Object.entries(fields).filter(([key]) => key.startsWith('extra:'));
  if (extras.length) {
    const payload = { target: String(target) };
    if (zoneId) payload.zone_id = String(zoneId);
    for (const [key, value] of extras) payload[key.slice('extra:'.length)] = value;
    return JSON.stringify(payload);
  }

  return String(target || '');
}

/**
 * Data `carts[0]` untuk POST /v1/trx.
 */
export function buildCart(row, state = {}, { quantity = 1, inquiryToken } = {}) {
  const req = getFormRequirements(row);
  const fields = state.fields || {};
  const note = buildNote(row, state);
  const cart = {
    item_id: Number(row.id),
    quantity: Number(quantity || 1)
  };

  if (note !== undefined && note !== null && note !== '') cart.note = note;
  const zoneId = fields.zone_id ?? state.zoneId;
  if (zoneId) cart.zone_id = String(zoneId);
  const providerQty = fields.provider_qty ?? state.providerQty;
  if (req.openDenom && providerQty !== null && providerQty !== undefined) {
    cart.provider_qty = Number(providerQty);
  }
  if (inquiryToken) cart.inquiry_token = inquiryToken;
  return cart;
}

/**
 * Nominal top up yang diminta ke POST /v1/balance.
 * Menurut dokumentasi SekaliPay, `amount` request adalah nominal top up (saldo)
 * DI LUAR biaya. Server menambahkan `fees` sendiri: response `amount` = total
 * tagihan (yang dibayar), response `price` = saldo yang masuk.
 * Jadi jangan menambahkan estimasi fee ke amount request.
 */
export function estimateInvoiceAmount(orderPrice) {
  const price = Math.max(0, Number(orderPrice) || 0);
  return Math.max(1, Math.ceil(price));
}
