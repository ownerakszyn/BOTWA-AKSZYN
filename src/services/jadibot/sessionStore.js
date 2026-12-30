/**
 * Penyimpanan sesi jadibot: folder per instance + arsip terenkripsi (AES-256-GCM).
 * Kredensial tidak pernah dikirim ke chat dan tidak disimpan polos saat instance nonaktif.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');

export function createSessionStore({
  baseDir = 'sessions/jadibot',
  keyFile = 'data/jadibot.key',
  secret = '',
  graceDays = 3
} = {}) {
  const root = path.resolve(ROOT, baseDir);
  const archiveDir = path.join(root, 'archive');
  const resolvedKeyFile = path.resolve(ROOT, keyFile);
  const graceMs = Math.max(1, Number(graceDays) || 3) * 86_400_000;
  let cachedKey = null;

  function getKey() {
    if (cachedKey) return cachedKey;
    let raw = secret;
    if (!raw && fs.existsSync(resolvedKeyFile)) {
      try {
        raw = fs.readFileSync(resolvedKeyFile, 'utf8').trim();
      } catch {
        raw = '';
      }
    }
    if (!raw) {
      raw = crypto.randomBytes(32).toString('hex');
      fs.mkdirSync(path.dirname(resolvedKeyFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(resolvedKeyFile, raw, { mode: 0o600 });
    }
    cachedKey = crypto.createHash('sha256').update(String(raw)).digest();
    return cachedKey;
  }

  const safeNumber = (number) => String(number || '').replace(/[^\d]/g, '');
  const sessionDir = (number) => path.join(root, safeNumber(number));
  const archiveFile = (number) => path.join(archiveDir, `${safeNumber(number)}.enc`);

  // Folder sesi dibuat dengan permission ketat (0700).
  function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Windows/FS tanpa chmod: abaikan.
    }
    return dir;
  }

  function ensureSessionDir(number) {
    const id = safeNumber(number);
    if (!id) return null;
    return ensureDir(sessionDir(id));
  }

  function collectFiles(dir, prefix = '', out = {}) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) collectFiles(full, rel, out);
      else if (entry.isFile()) out[rel] = fs.readFileSync(full).toString('base64');
    }
    return out;
  }

  function hasSession(number) {
    const dir = sessionDir(number);
    try {
      return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
    } catch {
      return false;
    }
  }

  function hasArchive(number) {
    return fs.existsSync(archiveFile(number));
  }

  function archive(number) {
    const id = safeNumber(number);
    if (!id) return false;
    const dir = sessionDir(id);
    if (!hasSession(id)) return false;
    const files = collectFiles(dir);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
    const payload = cipher.update(JSON.stringify(files), 'utf8');
    const encrypted = Buffer.concat([payload, cipher.final()]);
    const tag = cipher.getAuthTag();
    ensureDir(root);
    ensureDir(archiveDir);
    const record = {
      number: id,
      archivedAt: Date.now(),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64')
    };
    const target = archiveFile(id);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
    fs.renameSync(tmp, target);
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }

  function restore(number) {
    const id = safeNumber(number);
    if (!id) return false;
    if (hasSession(id)) return true;
    const target = archiveFile(id);
    if (!fs.existsSync(target)) return false;
    try {
      const record = JSON.parse(fs.readFileSync(target, 'utf8'));
      const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(record.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
      const plain = Buffer.concat([decipher.update(Buffer.from(record.data, 'base64')), decipher.final()]);
      const files = JSON.parse(plain.toString('utf8'));
      const dir = ensureDir(sessionDir(id));
      for (const [rel, base64] of Object.entries(files || {})) {
        const dest = path.join(dir, rel);
        if (!dest.startsWith(dir + path.sep)) continue;
        ensureDir(path.dirname(dest));
        fs.writeFileSync(dest, Buffer.from(base64, 'base64'), { mode: 0o600 });
      }
      return true;
    } catch {
      return false;
    }
  }

  function deleteSession(number) {
    const id = safeNumber(number);
    if (!id) return false;
    fs.rmSync(sessionDir(id), { recursive: true, force: true });
    fs.rmSync(archiveFile(id), { force: true });
    return true;
  }

  // Hapus arsip lebih tua dari masa tenggang. Mengembalikan jumlah yang dihapus.
  function purgeExpired(now = Date.now()) {
    if (!fs.existsSync(archiveDir)) return 0;
    let removed = 0;
    for (const name of fs.readdirSync(archiveDir)) {
      if (!name.endsWith('.enc')) continue;
      const full = path.join(archiveDir, name);
      try {
        const record = JSON.parse(fs.readFileSync(full, 'utf8'));
        if (now - Number(record.archivedAt || 0) > graceMs) {
          fs.rmSync(full, { force: true });
          removed += 1;
        }
      } catch {
        // Arsip rusak: abaikan.
      }
    }
    return removed;
  }

  return {
    root,
    sessionDir,
    archiveFile,
    hasSession,
    hasArchive,
    archive,
    restore,
    ensureSessionDir,
    deleteSession,
    purgeExpired,
    graceDays
  };
}
