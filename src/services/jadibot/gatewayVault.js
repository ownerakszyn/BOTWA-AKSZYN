/**
 * Brankas rahasia gateway per instance jadibot (F17).
 * API key dan webhook secret dienkripsi AES-256-GCM memakai kunci turunan
 * JADIBOT_SECRET / data/jadibot.key yang sama dengan arsip sesi.
 * Plaintext tidak pernah disimpan di DB, log, atau pesan chat.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const KEY_FILE = path.resolve(ROOT, 'data/jadibot.key');
let cachedKey = null;

function resolveSecret() {
  let raw = config.jadibot?.secret || '';
  if (!raw && fs.existsSync(KEY_FILE)) {
    try {
      raw = fs.readFileSync(KEY_FILE, 'utf8').trim();
    } catch {
      raw = '';
    }
  }
  if (!raw) {
    raw = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(KEY_FILE, raw, { mode: 0o600 });
  }
  return raw;
}

function getKey() {
  if (cachedKey) return cachedKey;
  cachedKey = crypto.createHash('sha256').update(String(resolveSecret())).digest();
  return cachedKey;
}

/** Enkripsi string rahasia. Mengembalikan ciphertext + IV + authTag (base64). */
export function encryptSecret(plain) {
  const text = String(plain ?? '');
  if (!text) throw new Error('Nilai rahasia kosong.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { cipher: encrypted.toString('base64'), iv: iv.toString('base64'), tag: tag.toString('base64') };
}

/** Dekripsi hasil encryptSecret({cipher, iv, tag}). Melempar error bila rusak. */
export function decryptSecret(input) {
  const cipherText = typeof input === 'string' ? input : input?.cipher;
  const iv = typeof input === 'string' ? '' : input?.iv;
  const tag = typeof input === 'string' ? '' : input?.tag;
  if (!cipherText || !iv || !tag) throw new Error('Data rahasia tidak lengkap.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(cipherText, 'base64')), decipher.final()]);
  return plain.toString('utf8');
}

export function emptyGateway() {
  return {
    enabled: false,
    provider: 'sekalipay',
    baseUrl: '',
    apiKeyCipher: '',
    apiKeyIv: '',
    apiKeyTag: '',
    webhookSecretCipher: '',
    webhookSecretIv: '',
    webhookSecretTag: '',
    masked: '',
    updatedAt: 0
  };
}

/** Tampilkan hanya 4 karakter terakhir key; prefix umum dipertahankan. */
export function maskGatewayKey(key = '') {
  const value = String(key || '');
  if (!value) return '';
  const tail = value.slice(-4);
  const prefixMatch =
    value.match(/^([A-Za-z]{2,10}_[A-Za-z]{2,10}_)/)?.[1] || value.match(/^([A-Za-z]{2,10}_)/)?.[1] || '';
  // Prefix hanya ditampilkan bila key cukup panjang, agar karakter lain tidak ikut terbuka.
  const prefix = prefixMatch && value.length >= prefixMatch.length + 8 ? prefixMatch : '';
  return `${prefix}••••${tail}`;
}

/** Validasi dasar format key: 8–200 karakter ASCII tanpa spasi. */
export function isValidGatewayKey(value = '') {
  const key = String(value || '');
  return key.length >= 8 && key.length <= 200 && /^[\x21-\x7e]+$/.test(key);
}

function isPrivateHost(host = '') {
  const version = net.isIP(host);
  if (version === 4) {
    const [a, b] = host.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (version === 6) {
    const value = host.toLowerCase();
    if (value === '::' || value === '::1') return true;
    if (value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80')) return true;
    if (value.startsWith('::ffff:')) return isPrivateHost(value.slice(7));
    return false;
  }
  return false;
}

// Hanya https ke host publik: menolak http polos, localhost, dan IP internal (SSRF).
export function isValidBaseUrl(value = '') {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    return !isPrivateHost(host);
  } catch {
    return false;
  }
}

/** Dekripsi API key gateway; null bila kosong/rusak (pemanggil menolak order otomatis). */
export function decryptGatewayApiKey(gateway) {
  if (!gateway?.apiKeyCipher) return null;
  try {
    const key = decryptSecret({ cipher: gateway.apiKeyCipher, iv: gateway.apiKeyIv, tag: gateway.apiKeyTag });
    return key || null;
  } catch {
    return null;
  }
}

/** Dekripsi webhook secret milik instance; string kosong bila tidak ada/rusak. */
export function decryptGatewayWebhookSecret(gateway) {
  if (!gateway?.webhookSecretCipher) return '';
  try {
    return decryptSecret({
      cipher: gateway.webhookSecretCipher,
      iv: gateway.webhookSecretIv,
      tag: gateway.webhookSecretTag
    });
  } catch {
    return '';
  }
}
