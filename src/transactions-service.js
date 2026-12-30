import { isOwner, userJidOf } from './helpers.js';
import { unwrapData } from './sekalipay.js';
import { isOrderTerminal, isTopupTerminal } from './order.js';
import db from './db.js';

// User biasa hanya boleh melihat transaksi miliknya sendiri. Owner boleh semua.
export function ownershipAllowed(ctx, record) {
  if (isOwner(ctx)) return true;
  if (!record) return false;
  return record.jid === userJidOf(ctx);
}

// Sinkronkan status transaksi terbaru ke database lokal.
export function refreshStoredRecord(payload, record) {
  if (!record?.refId) return null;
  const data = unwrapData(payload);
  const status = String(data.status || record.status || 'pending').toLowerCase();

  if (db.getOrder(record.refId)) {
    return db.updateOrder(record.refId, {
      status,
      lastStatus: status,
      terminal: record.terminal || isOrderTerminal(data)
    });
  }

  if (db.getTopup(record.refId)) {
    return db.updateTopup(record.refId, {
      status,
      lastStatus: status,
      terminal: record.terminal || isTopupTerminal(status)
    });
  }

  return null;
}

export function detectKind(record, payload) {
  if (record?.kind) return record.kind;
  const data = unwrapData(payload);
  if (data.payment_code && !(Array.isArray(data.items) && data.items.length)) return 'topup';
  return 'order';
}
