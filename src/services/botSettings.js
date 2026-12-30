/**
 * Setelan bot yang bisa diubah owner saat runtime (akszyn).
 * Nilai disimpan di database agar bertahan setelah restart.
 */
import config from '../../config.js';
import db from '../db.js';

export const normalizeBotMode = (value = '') =>
  /^(self|pribadi|private)$/i.test(String(value || '').trim()) ? 'Pribadi' : 'Publik';

export function getBotMode() {
  return normalizeBotMode(db.getSetting('bot.mode') || config.bot.mode);
}

export function setBotMode(value) {
  const mode = normalizeBotMode(value);
  db.setSetting('bot.mode', mode);
  config.bot.mode = mode;
  return mode;
}

export const isSelfMode = () => getBotMode() === 'Pribadi';

// ---------- Fitur otomatis owner (autoread, autotyping, anticall, autobio) ----------
export const getAutoRead = () => db.getSetting('bot.autoread') !== false;
export const setAutoRead = (value) => {
  const next = Boolean(value);
  db.setSetting('bot.autoread', next);
  return next;
};

export const getAutoTyping = () => db.getSetting('bot.autotyping') === true;
export const setAutoTyping = (value) => {
  const next = Boolean(value);
  db.setSetting('bot.autotyping', next);
  return next;
};

export const getAntiCall = () => db.getSetting('bot.anticall') === true;
export const setAntiCall = (value) => {
  const next = Boolean(value);
  db.setSetting('bot.anticall', next);
  return next;
};

function normalizeAutoBio(value) {
  if (!value || typeof value !== 'object') return { enabled: false, text: '' };
  return {
    enabled: Boolean(value.enabled),
    text: String(value.text || '').slice(0, 139),
    updatedAt: Number(value.updatedAt || 0)
  };
}

export const getAutoBio = () => normalizeAutoBio(db.getSetting('bot.autobio'));
export const setAutoBio = (value = {}) => {
  const next = normalizeAutoBio({ ...getAutoBio(), ...value });
  if (next.enabled && value.updatedAt === undefined) next.updatedAt = Date.now();
  db.setSetting('bot.autobio', next);
  return next;
};
