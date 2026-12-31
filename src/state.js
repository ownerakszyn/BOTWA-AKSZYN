import config from '../config.js';
import { scopedDataKey } from './services/scope.js';

// State percakapan sementara (in-memory). Semua session punya TTL dan otomatis dibersihkan.
const sessions = new Map();
const sessionKey = (key) => scopedDataKey('session', key);

export function setSession(key, data, ttlMs = config.store.orderExpireMs) {
  const session = { ...data, _expiresAt: Date.now() + ttlMs };
  sessions.set(sessionKey(key), session);
  return session;
}

export function getSession(key) {
  const session = sessions.get(sessionKey(key));
  if (!session) return null;

  if (Date.now() > session._expiresAt) {
    sessions.delete(key);
    return null;
  }

  return session;
}

export function updateSession(key, patch, ttlMs = config.store.orderExpireMs) {
  const session = getSession(key);
  if (!session) return null;
  return setSession(key, { ...session, ...patch }, ttlMs);
}

export function clearSession(key) {
  sessions.delete(sessionKey(key));
}

export function cleanupSessions() {
  const now = Date.now();
  for (const [key, session] of sessions.entries()) {
    if (now > session._expiresAt) sessions.delete(key);
  }
}

export function sessionCount() {
  return sessions.size;
}

// Alias lama agar tetap kompatibel.
export const cleanupExpiredOrders = cleanupSessions;
