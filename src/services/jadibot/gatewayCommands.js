/**
 * Teks dan pembatas percobaan bersama untuk perintah !jadibotkey.
 * Dipakai bot utama (plugins/jadibot.js) dan chat bot jadibot (instanceHandler.js)
 * agar panduan dan format status tidak berbeda.
 */
import { formatRupiah } from '../../helpers.js';

export function keyGuideText(prefix, { withNumber = false } = {}) {
  const setLines = [`• ${prefix}jadibotkey set <provider> <baseUrl> <apiKey>`];
  if (withNumber) setLines.push(`• ${prefix}jadibotkey set <nomor> <provider> <baseUrl> <apiKey>`);
  return [
    '🔐 *API Key Payment Gateway (wajib)*',
    '',
    'Pemilik bot jadibot mengatur API key gateway sendiri. Key dipakai untuk membuat tagihan order otomatis.',
    'Key disimpan terenkripsi dan hanya ditampilkan sebagian (4 karakter terakhir).',
    'Jika API key belum diatur atau nonaktif, order otomatis ditolak dengan pesan "Anda belum mengatur API key". Pembayaran manual tetap bisa.',
    '',
    '*Perintah:*',
    ...setLines,
    `• ${prefix}jadibotkey status`,
    `• ${prefix}jadibotkey on`,
    `• ${prefix}jadibotkey off — nonaktifkan sementara (order otomatis ditolak)`,
    `• ${prefix}jadibotkey reset — hapus key tersimpan`,
    '',
    'Provider didukung: *sekalipay*.',
    '⚠️ Key adalah rahasia merchant. Hapus pesan berisi key setelah terkirim.'
  ].join('\n');
}

/** Satu baris ringkas status gateway (tanpa key penuh). */
export function gatewayStatusDetail(status) {
  const state = status.enabled ? 'aktif' : 'nonaktif';
  let detail = `${status.provider} ${status.masked} • ${state}`;
  if (status.enabled && !status.decryptOk) detail += ' • key rusak, atur ulang API key';
  else if (status.enabled && status.testOk) detail += ` • saldo ${formatRupiah(status.balance || 0)}`;
  else if (status.enabled) detail += ' • uji koneksi gagal';
  return detail;
}

/** Batasi percobaan set key: default 5 kali per 10 menit per kunci. */
export function createKeyAttemptLimiter({ windowMs = 10 * 60 * 1000, max = 5 } = {}) {
  const attempts = new Map();
  return function keySetAllowed(key, now = Date.now()) {
    const list = (attempts.get(key) || []).filter((time) => now - time < windowMs);
    if (list.length >= max) {
      attempts.set(key, list);
      return false;
    }
    list.push(now);
    attempts.set(key, list);
    return true;
  };
}
