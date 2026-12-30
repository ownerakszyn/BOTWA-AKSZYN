/**
 * Statistik pemakaian perintah (topcmd).
 * Disimpan di database lewat settings agar bertahan setelah restart.
 * Hanya nama perintah dan jumlah; tidak menyimpan isi pesan.
 */
import db from '../db.js';

const SETTING_KEY = 'stats.commands';
const MAX_COMMANDS = 200;

function load() {
  const saved = db.getSetting(SETTING_KEY);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return saved;
}

function save(stats) {
  db.setSetting(SETTING_KEY, stats);
}

export function recordCommand(name) {
  const command = String(name || '').trim().toLowerCase().slice(0, 32);
  if (!command) return null;
  const stats = load();
  const current = stats[command] || { count: 0, lastAt: 0 };
  stats[command] = { count: Number(current.count || 0) + 1, lastAt: Date.now() };

  const names = Object.keys(stats);
  if (names.length > MAX_COMMANDS) {
    names
      .sort((a, b) => Number(stats[a].count || 0) - Number(stats[b].count || 0))
      .slice(0, names.length - MAX_COMMANDS)
      .forEach((key) => delete stats[key]);
  }
  save(stats);
  return stats[command];
}

export function getTopCommands(limit = 10) {
  const max = Math.min(50, Math.max(1, Number(limit) || 10));
  const stats = load();
  return Object.entries(stats)
    .map(([name, info]) => ({ name, count: Number(info?.count || 0), lastAt: Number(info?.lastAt || 0) }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, max);
}

export function resetCommandStats() {
  db.setSetting(SETTING_KEY, null);
}
