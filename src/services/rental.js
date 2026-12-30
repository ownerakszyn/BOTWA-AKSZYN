/**
 * Layanan sewa bot: paket, status sewa aktif, dan mode sewa.
 * Data sewa disimpan di database (koleksi rentals).
 */
import config from '../../config.js';
import db from '../db.js';

export const MIN_RENTAL_MS = 60_000;
export const MAX_RENTAL_MS = 366 * 86_400_000;
export const PERMANENT_RENTAL_MS = 100 * 365 * 86_400_000;

export function rentalPlans() {
  return Array.isArray(config.rental?.plans) ? config.rental.plans : [];
}

export function findRentalPlan(input = '') {
  const key = String(input || '').trim().toLowerCase();
  if (!key) return null;
  return (
    rentalPlans().find(
      (plan) => String(plan.id || '').toLowerCase() === key || String(plan.nama || '').toLowerCase() === key
    ) || null
  );
}

/** Mode sewa: true = bot hanya melayani grup yang punya sewa aktif. */
export function isSewaModeEnabled() {
  const saved = db.getSetting('rental.sewamode');
  return typeof saved === 'boolean' ? saved : Boolean(config.rental?.onlyRentedGroups);
}

export function setSewaMode(enabled) {
  db.setSetting('rental.sewamode', Boolean(enabled));
  return isSewaModeEnabled();
}

export function isAutoLeaveEnabled() {
  return Boolean(config.rental?.autoLeave);
}

export function isRentalActive(groupJid, now = Date.now()) {
  if (!groupJid) return false;
  const rental = db.getRental(String(groupJid).toLowerCase());
  return Boolean(rental && Number(rental.expiresAt || 0) > now);
}
