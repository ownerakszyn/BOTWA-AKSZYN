import config from '../../config.js';
import { makeRefId } from '../helpers.js';
import { buildNote, buildCart } from './catalogForm.js';
import { unwrapData } from '../sekalipay.js';

/**
 * Layanan order: stock lock, ref_id idempoten, pembuatan transaksi POST /v1/trx.
 */

export function needsStockLock(row = {}) {
  return config.store.useStockLock && Number(row.stock) > 0;
}

export function legacyAliasesFromFields(fields = {}) {
  return {
    target: fields.target ?? '',
    zoneId: fields.zone_id ?? '',
    providerQty: fields.provider_qty ?? null
  };
}

export async function ensureLock(api, order) {
  if (!needsStockLock(order.row)) return null;
  if (order.lockToken) return order.lockToken;

  try {
    const response = await api.lockStock({
      itemId: order.row.id,
      quantity: order.quantity,
      durationSec: config.store.lockDurationSec
    });
    const lock = unwrapData(response);
    if (!lock?.lock_token) {
      throw Object.assign(new Error('lock_token kosong'), { code: 'LOCK_NOT_FOUND' });
    }
    order.lockToken = lock.lock_token;
    order.lockExpiresAt = lock.expires_at || null;
    return order.lockToken;
  } catch (error) {
    if (error.code === 'LOCK_NOT_REQUIRED') return null;
    throw error;
  }
}

export async function releaseLock(api, order) {
  const token = order?.lockToken;
  if (!token) return;
  order.lockToken = null;
  try {
    await api.releaseLock(token);
  } catch {
    // Lepas lock gagal: tidak perlu menghentikan flow.
  }
}

export function ensureRefId(order, prefix = 'WA') {
  if (!order.refId) order.refId = makeRefId(prefix);
  return order.refId;
}

/**
 * Buat transaksi dengan lock dan ref yang sama bila diulang.
 * `save` dipanggil setiap state berubah agar ref/lock tersimpan.
 */
export async function submitOrder(api, order, { refId, save } = {}) {
  const ensure = (patch) => {
    if (save) save(patch);
  };

  if (refId) order.refId = refId;
  const finalRefId = ensureRefId(order);
  ensure({ refId: finalRefId });

  const lockToken = await ensureLock(api, order);
  if (lockToken) ensure({ lockToken: order.lockToken, lockExpiresAt: order.lockExpiresAt });

  const note = buildNote(order.row, order);
  const cart = buildCart(order.row, order, { quantity: order.quantity, inquiryToken: order.inquiryToken });
  const zoneId = cart.zone_id;
  const providerQty = cart.provider_qty;

  const result = await api.createOrder({
    refId: finalRefId,
    itemId: order.row.id,
    quantity: order.quantity,
    note,
    zoneId,
    providerQty,
    lockToken: order.lockToken || undefined,
    inquiryToken: order.inquiryToken || undefined
  });

  return { result, refId: finalRefId };
}

/**
 * Snapshot order yang aman disimpan ke database (tanpa data internal socket).
 */
export function orderSnapshot(order) {
  return {
    row: order.row,
    quantity: order.quantity,
    fields: order.fields || {},
    skippedFields: order.skippedFields || {},
    price: order.price,
    orderPrice: order.orderPrice,
    target: order.target || '',
    zoneId: order.zoneId || '',
    providerQty: order.providerQty ?? null,
    inquiry: order.inquiry || null,
    inquiryToken: order.inquiryToken || null,
    validation: order.validation || null
  };
}

export function orderFromSnapshot(snapshot = {}, extra = {}) {
  return {
    row: snapshot.row,
    quantity: snapshot.quantity || 1,
    fields: { ...(snapshot.fields || {}) },
    skippedFields: { ...(snapshot.skippedFields || {}) },
    price: snapshot.price ?? snapshot.row?.price ?? 0,
    orderPrice: snapshot.orderPrice ?? snapshot.price ?? snapshot.row?.price ?? 0,
    target: snapshot.target || snapshot.fields?.target || '',
    zoneId: snapshot.zoneId || snapshot.fields?.zone_id || '',
    providerQty: snapshot.providerQty ?? snapshot.fields?.provider_qty ?? null,
    inquiry: snapshot.inquiry || null,
    inquiryToken: snapshot.inquiryToken || null,
    validation: snapshot.validation || null,
    lockToken: null,
    lockExpiresAt: null,
    refId: null,
    submitting: false,
    paymentMode: null,
    autoStrategy: null,
    ...extra
  };
}
