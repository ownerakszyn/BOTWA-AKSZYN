/**
 * Log error ringan untuk owner (errorlog).
 * Disimpan di database lewat settings, maksimal 50 entri terakhir.
 * Tidak menyimpan API key, token, atau isi pesan pribadi.
 */
import db from '../db.js';

const SETTING_KEY = 'errors.log';
const MAX_ENTRIES = 50;

function sanitize(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/\b(sk|pk|rk)_[A-Za-z0-9_-]{4,}/g, '[disensor]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [disensor]')
    .replace(/\b(apikey|api_key|token|password|secret)=([^\s&]+)/gi, '$1=[disensor]')
    .trim()
    .slice(0, 300);
}

function load() {
  const saved = db.getSetting(SETTING_KEY);
  return Array.isArray(saved) ? saved.filter((item) => item && typeof item === 'object') : [];
}

export function logError({ scope = '', plugin = '', error, code = '' } = {}) {
  const entry = {
    at: Date.now(),
    scope: sanitize(scope).slice(0, 40) || 'app',
    plugin: sanitize(plugin).slice(0, 40),
    code: sanitize(code || error?.code || '').slice(0, 40),
    message: sanitize(error?.message || error || 'Error tanpa pesan')
  };
  const list = load();
  list.push(entry);
  while (list.length > MAX_ENTRIES) list.shift();
  db.setSetting(SETTING_KEY, list);
  return entry;
}

export function listErrors(limit = 10) {
  const max = Math.min(MAX_ENTRIES, Math.max(1, Number(limit) || 10));
  return load().slice(-max).reverse();
}

export function clearErrors() {
  db.setSetting(SETTING_KEY, null);
}
