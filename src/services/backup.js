/**
 * Backup database JSON ke folder backups/ dengan nama tervalidasi.
 * Tidak menimpa database aktif dan menyimpan maksimal 10 backup terakhir.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../config.js';
import { flushDatabase } from '../db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DEFAULT_KEEP = 10;
const BACKUP_NAME = /^backup-\d{8}-\d{6}(-\d+)?\.json$/;

function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function backupDir() {
  return path.join(ROOT, process.env.BACKUP_DIR || 'backups');
}

export function dbFilePath() {
  return path.resolve(ROOT, config.database.file);
}

export function createBackup({ keep = DEFAULT_KEEP, dir = backupDir() } = {}) {
  const source = dbFilePath();
  if (!fs.existsSync(source)) throw new Error('Database belum ada, tidak ada yang bisa dibackup.');
  flushDatabase();
  fs.mkdirSync(dir, { recursive: true });

  const base = `backup-${timestamp()}`;
  let name = `${base}.json`;
  let counter = 1;
  while (fs.existsSync(path.join(dir, name))) {
    name = `${base}-${counter}.json`;
    counter += 1;
  }
  const target = path.join(dir, name);
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  const size = fs.statSync(target).size;

  // Hapus backup lama sesuai pola nama buatan sendiri.
  const existing = fs
    .readdirSync(dir)
    .filter((file) => BACKUP_NAME.test(file))
    .sort();
  const max = Math.max(1, Number(keep) || DEFAULT_KEEP);
  while (existing.length > max) {
    const old = existing.shift();
    try {
      fs.unlinkSync(path.join(dir, old));
    } catch {
      // Abaikan file yang gagal dihapus.
    }
  }
  return { name, path: target, size, count: Math.min(existing.length + 1, max) };
}

export function listBackups(dir = backupDir()) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => BACKUP_NAME.test(file))
    .sort()
    .reverse()
    .map((name) => {
      const stat = fs.statSync(path.join(dir, name));
      return { name, size: stat.size, at: stat.mtimeMs };
    });
}
