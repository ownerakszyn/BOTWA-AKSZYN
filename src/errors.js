// Pesan error ramah pengguna. Jangan pernah menampilkan stack trace atau API key.

const MESSAGES = {
  INVALID_API_KEY: 'Ada masalah pada konfigurasi API key. Hubungi admin.',
  MISSING_API_KEY: 'API key payment gateway belum diatur. Hubungi admin.',
  ACCOUNT_MUST_BE_RESELLER: 'Akun API bukan akun reseller. Hubungi admin.',
  INVALID_IP: 'IP server belum di-whitelist di payment gateway. Hubungi admin.',
  THE_ACCOUNT_HAS_BEEN_SUSPENDED: 'Akun reseller sedang disuspend. Hubungi admin.',
  BALANCE_IS_INSUFFICIENT: 'Saldo reseller tidak mencukupi. Hubungi admin untuk top up.',
  REF_ID_ALREADY_EXIST: 'Order ini sudah pernah dibuat. Cek status transaksinya dulu.',
  REQUIRED_FIELD_MISSING: 'Data tujuan atau nominal belum lengkap. Periksa lagi isinya.',
  SMM_ORDER_REQUIRES_JSON_NOTE: 'Format target SMM tidak sesuai. Masukkan target lagi.',
  PRODUCT_TEMPORARILY_UNAVAILABLE: 'Produk sedang tidak tersedia. Coba lagi nanti.',
  ITEM_ID_NOT_VALID: 'Produk sudah tidak aktif.',
  OUT_OF_STOCK: 'Stok produk habis.',
  INSUFFICIENT_STOCK: 'Stok produk tidak mencukupi.',
  LOCK_EXPIRED: 'Stok lock sudah kedaluwarsa. Order ulang.',
  LOCK_MISMATCH: 'Item atau jumlah tidak sesuai dengan stok lock. Order ulang.',
  LOCK_ALREADY_USED: 'Stok lock sudah dipakai.',
  LOCK_RELEASED: 'Stok lock sudah dilepas.',
  LOCK_NOT_FOUND: 'Stok lock tidak ditemukan.',
  MAX_ACTIVE_LOCKS_REACHED: 'Terlalu banyak stok lock aktif. Coba lagi nanti.',
  LOCK_NOT_REQUIRED: 'Produk ini tidak memerlukan stok lock.',
  VALIDATION_SERVICE_UNAVAILABLE: 'Layanan cek ID sedang tidak tersedia. Coba lagi nanti.',
  VALIDATION_NOT_AVAILABLE: 'Produk ini tidak mendukung cek ID.',
  ZONE_ID_REQUIRED: 'Zone atau Server ID wajib diisi.',
  NOT_FOUND: 'Akun tidak ditemukan. Periksa kembali ID yang dimasukkan.',
  ITEM_NOT_FOUND: 'Produk tidak ditemukan atau sudah tidak aktif.',
  CODE_NOT_FOUND_OR_INACTIVE: 'Channel pembayaran sedang tidak tersedia. Pilih channel lain.',
  TOPUP_DAILY_LIMIT: 'Batas top up harian tercapai. Coba lagi besok.',
  TRX_DAILY_LIMIT: 'Batas transaksi harian tercapai. Coba lagi besok.',
  POSTPAID_INQUIRY_EXPIRED: 'Token tagihan kedaluwarsa. Cek tagihan lagi.',
  BELOW_MIN_ORDER: 'Jumlah di bawah minimal order.',
  ABOVE_MAX_ORDER: 'Jumlah di atas maksimal order.',
  PROVIDER_QTY_NOT_ALLOWED: 'Nominal tidak diizinkan untuk produk ini.',
  TIMEOUT: 'Server tidak merespons (timeout). Coba lagi.',
  NETWORK_ERROR: 'Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.',
  HTTP_401: 'Akses ke payment gateway ditolak (401). Periksa API key dan whitelist IP di dashboard payment gateway.',
  HTTP_403: 'Akses ke payment gateway ditolak (403). Periksa izin akun atau whitelist IP di dashboard payment gateway.',
  HTTP_429: 'Terlalu banyak permintaan ke payment gateway. Coba lagi beberapa saat.',
  CATALOG_REBUILDING: 'Katalog payment gateway sedang diperbarui server. Coba lagi sebentar.',
  HTTP_5XX: 'Server sedang mengalami gangguan. Coba lagi beberapa saat.',
  INTERNAL_SERVER_ERROR: 'Server sedang mengalami gangguan. Coba lagi beberapa saat.'
};

const FALLBACK = 'Terjadi kesalahan saat memproses permintaan. Coba lagi atau hubungi admin.';

export function toUserMessage(error, fallback = FALLBACK) {
  const code = String(error?.code || '');

  if (MESSAGES[code]) return MESSAGES[code];
  if (code.startsWith('AMOUNT_MINIMUM_IS_')) return 'Nominal di bawah batas minimum channel.';
  if (code.startsWith('AMOUNT_MAXIMUM_IS_')) return 'Nominal di atas batas maksimum channel.';
  if (code.startsWith('HTTP_5') || Number(error?.status) >= 500) return MESSAGES.HTTP_5XX;
  if (code === 'HTTP_404') return 'Data tidak ditemukan.';
  return fallback;
}

// Error yang aman untuk langsung ditampilkan sebagai pesan pengguna.
export function isValidationInputError(error) {
  const code = String(error?.code || '');
  return code === 'NOT_FOUND' || code === 'ZONE_ID_REQUIRED';
}
