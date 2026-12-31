import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentScope } from './src/services/scope.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadDotEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadDotEnv();

const splitNumbers = (value = '') =>
  value
    .split(',')
    .map((item) => item.trim().replace(/[^\d]/g, ''))
    .filter(Boolean);

const toNumber = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const normalizePhone = (value = '') => {
  let digits = String(value).replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits;
};

// Paket sewa bawaan. Bisa diganti lewat SEWA_PLANS (JSON array) di .env.
const DEFAULT_RENTAL_PLANS = [
  { id: 'harian', nama: '1 Hari', hari: 1, harga: 2000 },
  { id: 'mingguan', nama: '7 Hari', hari: 7, harga: 5000 },
  { id: 'bulanan', nama: '30 Hari', hari: 30, harga: 10000 },
  { id: '3bulan', nama: '90 Hari', hari: 90, harga: 20000 },
  { id: 'permanen', nama: 'Permanen', hari: null, harga: 50000 }
];

const parseRentalPlans = (raw) => {
  if (!raw) return DEFAULT_RENTAL_PLANS;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return DEFAULT_RENTAL_PLANS;
    const plans = parsed
      .map((item) => ({
        id: String(item?.id || '').trim().toLowerCase(),
        nama: String(item?.nama || '').trim(),
        hari: item?.hari === null || item?.hari === undefined ? null : Number(item.hari),
        harga: Number(item?.harga)
      }))
      .filter(
        (item) =>
          item.id &&
          item.nama &&
          Number.isFinite(item.harga) &&
          item.harga >= 0 &&
          (item.hari === null || (Number.isFinite(item.hari) && item.hari > 0))
      );
    return plans.length ? plans : DEFAULT_RENTAL_PLANS;
  } catch {
    return DEFAULT_RENTAL_PLANS;
  }
};

// Paket jadibot bawaan. Bisa diganti lewat JADIBOT_PLANS (JSON array) di .env.
const DEFAULT_JADIBOT_PLANS = [
  { id: 'mingguan', nama: '1 Minggu (7 Hari)', hari: 7, harga: 15000 },
  { id: 'duamingguan', nama: '2 Minggu (14 Hari)', hari: 14, harga: 18000 },
  { id: 'tigamingguan', nama: '3 Minggu (21 Hari)', hari: 21, harga: 21000 },
  { id: 'bulanan', nama: '1 Bulan (30 Hari)', hari: 30, harga: 25000 }
];

const parseJadibotPlans = (raw) => {
  if (!raw) return DEFAULT_JADIBOT_PLANS;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return DEFAULT_JADIBOT_PLANS;
    const plans = parsed
      .map((item) => ({
        id: String(item?.id || '').trim().toLowerCase(),
        nama: String(item?.nama || '').trim(),
        hari: Number(item?.hari),
        harga: Number(item?.harga)
      }))
      .filter(
        (item) =>
          item.id &&
          item.nama &&
          Number.isFinite(item.harga) &&
          item.harga >= 0 &&
          Number.isFinite(item.hari) &&
          item.hari > 0
      );
    return plans.length ? plans : DEFAULT_JADIBOT_PLANS;
  } catch {
    return DEFAULT_JADIBOT_PLANS;
  }
};

// Flag plugin bisa dimatikan lewat env FEATURE_<NAMA>_ENABLED=false.
// Contoh: FEATURE_STORE_ENABLED=false, FEATURE_AUTO_REPLY_ENABLED=false.
const featureFlag = (name) => {
  const key = `FEATURE_${name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()}_ENABLED`;
  return process.env[key] !== 'false';
};

const customerTopupEnabled = (process.env.CUSTOMER_TOPUP_ENABLED ?? process.env.TOPUP_ENABLED) !== 'false';

const config = {
  // API key layanan pihak ketiga. Jangan tulis key langsung di file ini.
  // Isi lewat .env: VAMX_API_KEY=...
  APIkey: {
    vamx: process.env.VAMX_API_KEY || ''
  },

  bot: {
    name: process.env.BOT_NAME || 'akszyn-Md',
    prefix: process.env.BOT_PREFIX || '!',
    sessionDir: process.env.SESSION_DIR || 'auth_info_baileys',
    // pairing = login dengan kode 8 digit; qr = scan QR.
    loginMethod: process.env.LOGIN_METHOD || 'pairing',
    mode: process.env.BOT_MODE || 'Publik',
    onlyDirectChat: process.env.ONLY_DIRECT_CHAT !== 'false',
    welcome:
      process.env.BOT_WELCOME ||
      'Halo! Selamat datang di *{name}*. Tekan tombol di bawah untuk mulai.',
    footer: process.env.BOT_FOOTER || '© {name} • AKSZYN STORE',
    maxMessageLength: toNumber(process.env.MAX_MESSAGE_LENGTH, 3500),

    pairing: {
      enabled: process.env.PAIRING_ENABLED !== 'false',
      // Nomor bot tanpa +, spasi, atau tanda hubung. Contoh: 6281234567890
      phoneNumber: normalizePhone(
        process.env.PAIRING_PHONE_NUMBER || process.env.BOT_PHONE_NUMBER || ''
      ),
      // Opsional: kode custom tepat 8 karakter. Kosongkan untuk kode acak.
      customCode: (process.env.PAIRING_CODE || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    }
  },

  owner: {
    name: process.env.OWNER_NAME || 'Akszayn',
    numbers: splitNumbers(process.env.OWNER_NUMBERS || '')
  },

  // Flag fitur. Matikan lewat env FEATURE_<NAMA>_ENABLED=false tanpa menghapus file.
  features: {
    menu: featureFlag('menu'),
    qc: featureFlag('qc'),
    owner: featureFlag('owner'),
    store: featureFlag('store'),
    validation: featureFlag('validation'),
    topup: featureFlag('topup'),
    payment: featureFlag('payment'),
    manualPayment: featureFlag('manualPayment'),
    transactions: featureFlag('transactions'),
    balance: featureFlag('balance'),
    admin: featureFlag('admin'),
    autoReply: featureFlag('autoReply'),
    rvo: featureFlag('rvo'),
    example: featureFlag('example'),
    groupAdmin: featureFlag('groupAdmin'),
    groupGuard: featureFlag('groupGuard'),
    groupTools: featureFlag('groupTools'),
    groupWelcome: featureFlag('groupWelcome'),
    groupSecurity: featureFlag('groupSecurity'),
    channel: featureFlag('channel'),
    ownerTools: featureFlag('ownerTools'),
    tools: featureFlag('tools'),
    sticker: featureFlag('sticker'),
    vamx: featureFlag('vamx'),
    entertainment: featureFlag('entertainment'),
    rental: featureFlag('rental'),
    jpm: featureFlag('jpm'),
    jadibot: featureFlag('jadibot')
  },

  // Broadcast owner ke semua grup (JPM). Jeda menjaga agar akun tidak cepat diblokir.
  broadcast: {
    jpm: {
      delayMs: Math.min(60000, Math.max(1500, toNumber(process.env.JPM_DELAY_MS, 4000))),
      maxGroups: Math.min(1000, Math.max(1, toNumber(process.env.JPM_MAX_GROUPS, 200))),
      maxTagMembers: Math.min(2000, Math.max(1, toNumber(process.env.JPM_MAX_TAG_MEMBERS, 1000)))
    }
  },

  // Fitur grup (akszyn). Semua fitur grup nonaktif per grup sampai diaktifkan admin.
  group: {
    maxWarn: toNumber(process.env.GROUP_MAX_WARN, 3),
    slowmodeMinSec: 5,
    slowmodeMaxSec: 600,
    metadataCacheMs: toNumber(process.env.GROUP_METADATA_CACHE_MS, 30000)
  },

  balance: {
    // Saldo reseller adalah saldo bot. Default: hanya owner yang bisa melihat.
    ownerOnly: process.env.BALANCE_OWNER_ONLY !== 'false'
  },

  sekalipay: {
    baseUrl: process.env.PAYMENT_BASE_URL || process.env.SEKALIPAY_BASE_URL || 'https://sekalipay.com/api',
    apiKey: process.env.PAYMENT_API_KEY || process.env.SEKALIPAY_API_KEY || '',
    timeoutMs: toNumber(process.env.PAYMENT_TIMEOUT_MS || process.env.SEKALIPAY_TIMEOUT_MS, 20000),
    // Dokumentasi resmi menggunakan carts[] untuk POST /v1/trx.
    // Jika provider/akun kamu memakai payload lama, ubah ke "legacy".
    orderPayloadStyle: process.env.ORDER_PAYLOAD_STYLE || 'carts',
    defaultQuantity: toNumber(process.env.DEFAULT_QUANTITY, 1),
    catalogCacheTtlMs: toNumber(process.env.CATALOG_CACHE_TTL_MS, 60000),
    // File cache katalog terakhir. Dipakai saat server SekaliPay gangguan (503).
    catalogCacheFile: path.resolve(
      __dirname,
      process.env.CATALOG_CACHE_FILE || 'data/catalog-cache.json'
    ),
    maxCatalogRows: 10,
    // Jumlah produk per halaman daftar produk (maks 8 agar muat navigasi).
    // Kategori/game/region/layanan memakai batas 7 baris per halaman.
    pageSize: toNumber(process.env.CATALOG_PAGE_SIZE, 8)
  },

  // Konfigurasi katalog: urutan kategori, alias nama kategori, dan prioritas game populer.
  // Game populer hanya dipakai untuk urutan; game tetap diambil dari katalog API.
  catalog: {
    categoryOrder: ['game', 'pulsa', 'data', 'ewallet', 'voucher', 'smm', 'tagihan', 'lainnya'],
    categoryAliases: {
      game: ['game', 'games', 'topup game', 'top up game', 'game voucher', 'mobile game'],
      pulsa: ['pulsa', 'pulsa hp', 'pulsa reguler', 'credit'],
      data: ['data', 'paket data', 'internet', 'kuota'],
      ewallet: ['ewallet', 'e-wallet', 'dompet digital', 'dana', 'gopay', 'ovo', 'shopeepay'],
      voucher: ['voucher', 'gift card', 'premium', 'membership', 'subscription'],
      smm: ['smm', 'sosial media', 'followers', 'likes', 'views'],
      tagihan: ['tagihan', 'pln', 'listrik', 'bpjs', 'indihome', 'pascabayar', 'postpaid']
    },
    categoryLabels: {
      game: 'Game',
      pulsa: 'Pulsa',
      data: 'Paket Data',
      ewallet: 'E-Wallet',
      voucher: 'Voucher',
      smm: 'SMM',
      tagihan: 'Tagihan/PLN',
      lainnya: 'Lainnya'
    },
    popularGames: [
      'PUBG Mobile',
      'Mobile Legends',
      'Free Fire',
      'Genshin Impact',
      'Honor of Kings',
      'Call of Duty Mobile',
      'Valorant',
      'Roblox',
      'MLBB',
      'FF'
    ],
    popularLimit: toNumber(process.env.CATALOG_POPULAR_LIMIT, 10),
    pageSize: toNumber(process.env.CATALOG_PAGE_SIZE, 8)
  },

  menu: {
    title: process.env.MENU_TITLE || '🛍️ MENU UTAMA',
    // Tampilkan nomor owner penuh di menu. Default: disamarkan.
    showOwnerNumber: process.env.MENU_SHOW_OWNER_NUMBER === 'true',
    // Gambar header menu (relatif terhadap folder project). Kosongkan untuk teks saja.
    image: process.env.MENU_IMAGE ?? 'assets/menu.jpg',
    body: process.env.MENU_BODY || 'Pilih layanan yang kamu butuhkan:',
    buttonText: process.env.MENU_BUTTON_TEXT || 'Buka Menu',
    footer: process.env.MENU_FOOTER || '',
    // Tombol quick reply maksimal 3 agar kompatibel dengan WhatsApp Cloud API.
    buttons: [
      { id: 'menu:catalog', text: '🛒 Katalog' },
      { id: 'menu:help', text: '❓ Bantuan' }
    ],
    // Tombol pengganti "Bantuan" di menu utama untuk nomor owner/admin.
    ownerButton: { id: 'admin:open', text: '🛠️ Admin' },
    // Section menu utama (maksimal 10 baris total). Baris Admin ditambah otomatis untuk owner.
    sections: [
      {
        title: 'Belanja',
        rows: [
          { id: 'menu:catalog', title: 'Katalog', description: 'Pilih kategori lalu produk' },
          { id: 'menu:favorites', title: 'Favorit', description: 'Produk yang kamu simpan' },
          { id: 'menu:history', title: 'Riwayat', description: 'Pesanan dan status terakhir' }
        ]
      },
      {
        title: 'Pembayaran',
        rows: [
          { id: 'menu:topup', title: 'Top Up', description: 'Isi saldo lewat QRIS/VA/e-wallet' },
          { id: 'menu:balance', title: 'Cek Saldo', description: 'Saldo reseller SekaliPay', ownerOnly: true }
        ]
      },
      {
        title: 'Bantuan',
        rows: [
          { id: 'menu:help', title: 'Bantuan', description: 'Cara order dan kontak admin' },
          { id: 'menu:ownerhelp', title: 'Fitur Owner', description: 'Channel, JPM, mode, bio, plugin', ownerOnly: true }
        ]
      }
    ]
  },

  store: {
    currency: process.env.CURRENCY || 'IDR',
    orderExpireMs: toNumber(process.env.ORDER_EXPIRE_MS, 10 * 60 * 1000),
    noteRequiredFor: ['h2h', 'smm'],
    // Jika true, produk manual juga diminta catatan/instruksi (opsional, bisa skip).
    askNoteForManual: process.env.ASK_NOTE_FOR_MANUAL === 'true',
    askZoneForGame: process.env.ASK_ZONE_FOR_GAME !== 'false',
    askProviderQtyForOpenDenom: process.env.ASK_PROVIDER_QTY_FOR_OPEN_DENOM !== 'false',
    // Lock stok otomatis untuk produk dengan stok terbatas.
    useStockLock: process.env.USE_STOCK_LOCK !== 'false',
    // Maksimal 600 detik sesuai dokumentasi SekaliPay.
    lockDurationSec: Math.min(600, Math.max(60, toNumber(process.env.LOCK_DURATION_SEC, 600))),
    maxQuantity: toNumber(process.env.MAX_ORDER_QUANTITY, 1000),
    // Cek bisa-dibeli (purchase_check) sebelum ringkasan konfirmasi.
    usePurchaseCheck: process.env.USE_PURCHASE_CHECK !== 'false',
    successMessage:
      process.env.ORDER_SUCCESS_MESSAGE ||
      '✅ *Pesanan berhasil dibuat*\n\nRef: *{ref_id}*\nStatus: *{status}*\n\n{details}'
  },

  // Alur pembayaran otomatis (saldo reseller / top up pelanggan) dan manual (approval owner).
  payment: {
    enabled: process.env.PAYMENT_ENABLED !== 'false',

    // auto = potong saldo/order otomatis; manual = tunggu konfirmasi owner.
    modes: ['auto', 'manual'],
    defaultMode: process.env.DEFAULT_PAYMENT_MODE || 'auto',
    allowAuto: process.env.ALLOW_AUTO_PAYMENT !== 'false',
    allowManual: process.env.ALLOW_MANUAL_PAYMENT !== 'false',

    auto: {
      // Otomatis selalu memakai customer_topup: user bayar invoice QRIS/e-wallet dulu,
      // order baru dibuat setelah pembayaran lunas. Tidak ada potong saldo sebelum bayar.
      strategy: 'customer_topup',
      requireOwnerApproval: process.env.AUTO_REQUIRE_OWNER_APPROVAL === 'true',
      checkBalanceBeforeOrder: process.env.CHECK_BALANCE_BEFORE_ORDER !== 'false',
      resumeOrderAfterTopup: process.env.RESUME_ORDER_AFTER_TOPUP !== 'false',
      customerTopup: {
        // TOPUP_ENABLED tetap diterima sebagai nama lama dari CUSTOMER_TOPUP_ENABLED.
        enabled: customerTopupEnabled,
        defaultChannel: process.env.CUSTOMER_TOPUP_CHANNEL || 'QRIS_CUSTOM',
        allowChannelSelection: process.env.CUSTOMER_TOPUP_ALLOW_SELECTION !== 'false',
        // Tidak dipakai lagi: request amount = nominal saldo, biaya channel ditambahkan SekaliPay.
        feeBufferPercent: toNumber(process.env.CUSTOMER_TOPUP_FEE_BUFFER_PERCENT, 0),
        requirePriceCoverOrder: process.env.CUSTOMER_TOPUP_REQUIRE_PRICE_COVER !== 'false',
        createOrderAfterPaid: process.env.CUSTOMER_TOPUP_CREATE_ORDER_AFTER_PAID !== 'false'
      }
    },

    manual: {
      requirePaymentProof: process.env.MANUAL_REQUIRE_PAYMENT_PROOF !== 'false',
      notifyOwner: process.env.MANUAL_NOTIFY_OWNER !== 'false',
      approvalRequired: process.env.MANUAL_APPROVAL_REQUIRED !== 'false',
      // true: setelah owner setuju, bot membuat order dan memotong saldo.
      // false: owner memproses di luar API; bot hanya mencatat persetujuan.
      deductAfterApproval: process.env.MANUAL_DEDUCT_AFTER_APPROVAL !== 'false',
      paymentInstructions:
        process.env.MANUAL_PAYMENT_INSTRUCTIONS ||
        'Silakan transfer ke rekening/QRIS yang diberikan admin, lalu kirim bukti pembayaran.',
      paymentExpireMs: toNumber(process.env.MANUAL_PAYMENT_EXPIRE_MS, 24 * 60 * 60 * 1000),
      ownerApprovalTimeoutMs: toNumber(process.env.OWNER_APPROVAL_TIMEOUT_MS, 24 * 60 * 60 * 1000)
    },

    // Webhook pembayaran opsional (server HTTP kecil di index.js).
    // Mendukung verifikasi signature HMAC-SHA256 dan idempotency per event ID.
    webhook: {
      enabled: process.env.PAYMENT_WEBHOOK_ENABLED === 'true',
      // Default semua interface agar deployment langsung tetap jalan.
      // Isi PAYMENT_WEBHOOK_HOST=127.0.0.1 bila webhook hanya lewat reverse proxy lokal.
      host: process.env.PAYMENT_WEBHOOK_HOST || '0.0.0.0',
      port: toNumber(process.env.PAYMENT_WEBHOOK_PORT, 3000),
      path: process.env.PAYMENT_WEBHOOK_PATH || '/webhooks/payment',
      secret: process.env.PAYMENT_WEBHOOK_SECRET || '',
      signatureHeader: process.env.PAYMENT_WEBHOOK_SIGNATURE_HEADER || 'x-signature'
    },

    defaultChannel: process.env.DEFAULT_PAYMENT_CHANNEL || 'QRIS_CUSTOM',
    pollIntervalMs: toNumber(process.env.PAYMENT_POLL_INTERVAL_MS, 5000),
    pollTimeoutMs: toNumber(process.env.PAYMENT_POLL_TIMEOUT_MS, 900000),
    qrImageWidth: 512,
    requireValidationBeforeOrder: process.env.REQUIRE_VALIDATION_BEFORE_ORDER === 'true',
    allowManualNoteSkip: process.env.ALLOW_MANUAL_NOTE_SKIP !== 'false'
  },

  notifications: {
    // Polling status transaksi pending (order manual / top up) lalu kirim update ke user.
    enabled: process.env.NOTIFICATIONS_ENABLED !== 'false',
    pollIntervalMs: toNumber(process.env.NOTIFICATIONS_POLL_MS, 45000),
    maxAgeHours: toNumber(process.env.NOTIFICATIONS_MAX_AGE_HOURS, 24)
  },

  rateLimit: {
    enabled: process.env.RATE_LIMIT_ENABLED !== 'false',
    windowMs: toNumber(process.env.RATE_LIMIT_WINDOW_MS, 10000),
    max: toNumber(process.env.RATE_LIMIT_MAX, 15)
  },

  // Antiban: antrean kirim dengan jeda acak dan batas laju keluar per menit.
  antiban: {
    enabled: process.env.ANTIBAN_ENABLED !== 'false',
    minDelayMs: Math.max(0, toNumber(process.env.ANTIBAN_MIN_DELAY_MS, 1200)),
    maxDelayMs: Math.max(0, toNumber(process.env.ANTIBAN_MAX_DELAY_MS, 3200)),
    perMinute: Math.max(0, toNumber(process.env.ANTIBAN_PER_MINUTE, 20)),
    perUserPerMinute: Math.max(0, toNumber(process.env.ANTIBAN_PER_USER_PER_MINUTE, 10)),
    perChatPerMinute: Math.max(0, toNumber(process.env.ANTIBAN_PER_CHAT_PER_MINUTE, 10))
  },

  // Jadibot: bot kedua per nomor, instance dan sesi terpisah dari bot utama.
  jadibot: {
    // Folder sesi instance (relatif ke folder project).
    sessionDir: process.env.JADIBOT_SESSION_DIR || 'sessions/jadibot',
    logDir: process.env.JADIBOT_LOG_DIR || 'logs/jadibot',
    // Batas instance aktif (ACTIVE/TRIAL) dalam satu waktu.
    maxInstances: Math.max(1, toNumber(process.env.JADIBOT_MAX_INSTANCES, 10)),
    // Trial gratis 24 jam. Scope: 'number' = sekali per nomor bot (default), 'owner' = sekali per pemilik.
    trialHours: Math.max(1, toNumber(process.env.JADIBOT_TRIAL_HOURS, 24)),
    trialScope: String(process.env.JADIBOT_TRIAL_SCOPE || 'number').toLowerCase() === 'owner' ? 'owner' : 'number',
    // Paket berbayar bot. Harga bisa diganti lewat JADIBOT_PLANS (JSON array).
    plans: parseJadibotPlans(process.env.JADIBOT_PLANS),
    // Add-on Store (wajib beli terpisah dari paket bot).
    storeAddon: {
      harga: Math.max(0, toNumber(process.env.JADIBOT_STORE_PRICE, 20000)),
      hari: Math.max(1, toNumber(process.env.JADIBOT_STORE_DAYS, 30))
    },
    // Pairing code: kode berlaku 60 detik, maks 5 percobaan lalu cooldown.
    pairingCodeTtlMs: Math.max(1000, toNumber(process.env.JADIBOT_PAIRING_TTL_MS, 60000)),
    maxPairingAttempts: Math.max(1, toNumber(process.env.JADIBOT_MAX_PAIRING_ATTEMPTS, 5)),
    pairingCooldownMs: Math.max(1000, toNumber(process.env.JADIBOT_PAIRING_COOLDOWN_MS, 10 * 60 * 1000)),
    // QR: refresh tiap 60 detik, batal setelah 3 menit tanpa scan.
    qrRefreshMs: Math.max(1000, toNumber(process.env.JADIBOT_QR_REFRESH_MS, 60000)),
    qrTimeoutMs: Math.max(1000, toNumber(process.env.JADIBOT_QR_TIMEOUT_MS, 3 * 60 * 1000)),
    // Sesi masa tenggang setelah expired/stop (hari), lalu dihapus.
    archiveGraceDays: Math.max(1, toNumber(process.env.JADIBOT_ARCHIVE_GRACE_DAYS, 3)),
    // Prefix default bot instance.
    prefix: process.env.JADIBOT_PREFIX || '!',
    // Kunci enkripsi sesi. Kosong = dibuat otomatis di data/jadibot.key.
    secret: process.env.JADIBOT_SECRET || '',
    // Panel admin web sederhana. Kosongkan port untuk menonaktifkan.
    adminPort: toNumber(process.env.JADIBOT_ADMIN_PORT, 0),
    // Default hanya localhost; isi JADIBOT_ADMIN_HOST=0.0.0.0 untuk membuka ke LAN.
    adminHost: process.env.JADIBOT_ADMIN_HOST || '127.0.0.1',
    adminToken: process.env.JADIBOT_ADMIN_TOKEN || '',
    // Aktifkan hanya di belakang reverse proxy agar IP klien diambil dari X-Forwarded-For.
    adminTrustProxy: process.env.JADIBOT_ADMIN_TRUST_PROXY === 'true',
    // Folder bukti pembayaran manual dan gambar produk instance.
    proofDir: process.env.JADIBOT_PROOF_DIR || 'data/jadibot-proof',
    mediaDir: process.env.JADIBOT_MEDIA_DIR || 'data/jadibot-media',
    // Kanal pembayaran otomatis gateway milik instance jadibot (SekaliPay). API key
    // wajib diatur pemilik jadibot; tidak ada fallback ke gateway bot utama.
    autoChannel: process.env.JADIBOT_PAYMENT_CHANNEL || process.env.DEFAULT_PAYMENT_CHANNEL || 'QRIS_CUSTOM',
    // F17: komisi owner (persen) dicatat pada order yang dibayar lewat gateway milik instance.
    // Tidak memotong saldo otomatis; hanya catatan laporan. 0 = nonaktif.
    commissionPercent: Math.min(100, Math.max(0, toNumber(process.env.JADIBOT_COMMISSION_PERCENT, 0))),
    // Teks pembayaran manual.
    manualInstructions:
      process.env.JADIBOT_MANUAL_INSTRUCTIONS ||
      'Transfer ke rekening/e-wallet admin, lalu kirim foto bukti pembayaran di chat ini.'
  },

  // Sewa bot untuk grup.
  rental: {
    // true = bot hanya melayani grup yang punya sewa aktif (owner tetap dilayani).
    onlyRentedGroups: process.env.SEWAMODE === 'true',
    // true = bot keluar otomatis dari grup saat masa sewa habis.
    autoLeave: process.env.SEWA_AUTO_LEAVE === 'true',
    // Daftar paket sewa. Bisa dioverride lewat SEWA_PLANS (JSON array).
    plans: parseRentalPlans(process.env.SEWA_PLANS)
  },

  database: {
    // Relatif terhadap folder project. Jangan commit file ini (berisi data pelanggan).
    file: process.env.DATABASE_FILE || 'data/db.json'
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info'
  }
};

// Nilai bot utama tanpa scope. Dipakai untuk mengenali owner bot utama saat
// scope instance aktif.
export const baseConfig = config;

// Saat bot jadibot memproses pesan (scope aktif), prefix, nama bot, dan nomor
// owner dibaca dari instance. Di luar scope, nilai bot utama dipakai apa adanya.
const scopedConfig = new Proxy(config, {
  get(target, prop, receiver) {
    const scope = currentScope();
    if (scope) {
      if (prop === 'bot') {
        return new Proxy(target.bot, {
          get(bot, key) {
            if (key === 'prefix' && scope.prefix) return scope.prefix;
            if (key === 'name' && scope.botName) return scope.botName;
            return bot[key];
          }
        });
      }
      if (prop === 'owner' && scope.ownerNumbers) {
        return { ...target.owner, numbers: scope.ownerNumbers };
      }
    }
    return Reflect.get(target, prop, receiver);
  }
});

export default scopedConfig;
