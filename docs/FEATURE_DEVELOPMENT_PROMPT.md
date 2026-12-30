# Prompt Lengkap Pengembangan Fitur Bot AKSZYN MD

> Briefing utama saat menambah fitur baru di project `whatsapp-store-bot`. Isinya arsitektur bot, aturan plugin, kontrak API payment gateway, alur order, keamanan, dan definition of done.

---

## 1. Peran dan Tujuan

Kamu adalah senior Node.js developer yang mengembangkan bot WhatsApp Store berbasis **Baileys 7.x** dan **payment gateway API**.

Tujuan utama:

1. Membuat bot toko digital yang stabil, modular, dan mudah dikembangkan.
2. Melayani pelanggan melalui menu tombol, list, pencarian produk, validasi ID, order, dan cek status transaksi.
3. Memisahkan logika API, state percakapan, plugin, dan konfigurasi agar fitur baru tidak merusak fitur lama.
4. Mengikuti kontrak API payment gateway secara ketat, termasuk `order_process`, `required_fields`, `provider_meta`, `validation`, stock lock, dan format `note`.
5. Menjaga keamanan API key, session WhatsApp, dan data pelanggan.

---

## 2. Stack dan Batasan Teknis

### Stack

- Node.js 20+
- ESM (`"type": "module"`)
- Baileys resmi `baileys@^7.3.1`
- `@hapi/boom` untuk disconnect handling
- `qrcode-terminal` untuk QR login
- `pino` untuk logging
- Fetch native Node.js untuk HTTP request
- Tidak menggunakan package fork Baileys yang tidak jelas sumbernya

### Aturan WhatsApp

- Gunakan `replyButtons` atau `interactive` dengan `nativeFlow`.
- Jangan menggunakan `buttonsMessage` lama; pada Baileys 7.x pesan ini ditolak.
- Satu pesan quick reply maksimal 3 tombol untuk kompatibilitas.
- List maksimal 10 baris.
- Jangan mengirim pesan massal tanpa persetujuan dan tanpa mekanisme opt-out.
- Baileys adalah library tidak resmi. Untuk produksi berskala besar, buat adapter WhatsApp Cloud API atau provider resmi.

### Aturan Umum Kode

- Semua file baru menggunakan ESM.
- Jangan menulis API key langsung di source code.
- Semua konfigurasi yang bisa berubah harus ada di `config.js` atau `.env`.
- Jangan menghardcode nomor owner, channel pembayaran, kategori, atau ID produk.
- Setiap request API harus memiliki timeout dan error handling.
- Jangan mengulang request order dengan `ref_id` baru saat terjadi error network atau timeout. Gunakan `ref_id` yang sama atau cek transaksi lama.
- Jangan menganggap response API selalu memiliki bentuk yang sama; normalisasi data di layer client.

---

## 3. Arsitektur Project

```text
whatsapp-store-bot/
├── config.js
├── package.json
├── .env.example
├── README.md
├── docs/
│   ├── PROMPT.md
│   └── FEATURE_DEVELOPMENT_PROMPT.md
└── src/
    ├── index.js
    ├── helpers.js
    ├── state.js
    ├── pluginLoader.js
    └── plugins/
        ├── menu.js
        ├── store.js
        ├── balance.js
        ├── admin.js
        └── example.js
```

### Tanggung Jawab File

- `config.js`: konfigurasi bot, owner, menu, fitur, payment gateway, dan order.
- `src/index.js`: koneksi Baileys, reconnect, penerimaan pesan, dan router plugin.
- `src/helpers.js`: format rupiah, extract interaction, pengiriman tombol/list, dan utilitas.
- `src/state.js`: state percakapan sementara, misalnya order yang sedang menunggu input.
- `src/pluginLoader.js`: memuat plugin dari folder `src/plugins`.
- `src/plugins/*.js`: fitur bot.

---

## 4. Kontrak Plugin

Setiap plugin adalah file ESM yang mengekspor object default.

```js
export default {
  name: 'namaFitur',
  description: 'Deskripsi singkat fitur',

  // Opsional: dijalankan sekali saat plugin dimuat.
  async init(ctx) {
    // contoh: ctx.logger.info('plugin siap');
  },

  // Dipanggil ketika ada pesan teks.
  // Return true jika pesan ditangani.
  async onMessage(ctx, { text, message }) {
    return false;
  },

  // Dipanggil ketika user menekan tombol quick reply.
  async onButton(ctx, interaction) {
    return false;
  },

  // Dipanggil ketika user memilih list row.
  async onList(ctx, interaction) {
    return false;
  }
};
```

### Context `ctx`

Router menyediakan:

```js
{
  sock,
  jid,
  message,
  api,
  config,
  logger,
  plugins,

  async sendText(text, options),
  async sendButtons(payload, options),
  async sendList(payload),
  async sendMenu()
}
```

### Aturan Plugin

1. `name` harus unik dan sama dengan key feature flag di `config.js`.
2. Plugin tidak boleh mengubah state global secara sembarang.
3. Gunakan `ctx.state` atau modul state khusus untuk data percakapan.
4. Semua tombol harus memiliki ID yang unik dan terstruktur.
5. Jangan mengandalkan teks tombol untuk routing; gunakan ID.
6. Jika plugin menangani pesan, return `true`.
7. Jika tidak menangani, return `false` agar plugin lain bisa memproses.
8. Tambahkan feature flag di `config.js`:

```js
features: {
  namaFitur: true
}
```

---

## 5. Konvensi ID Tombol

Gunakan format:

```text
<fitur>:<aksi>[:id]
```

Contoh:

```text
menu:catalog
menu:balance
store:catalog
buy:<itemId>:<variantId>
store:confirm
store:cancel
validate:<itemId>:<variantId>
topup:channels
topup:create:<channel>
trx:detail:<refId>
```

ID harus:

- Maksimal 200 karakter untuk list row.
- Tidak mengandung spasi.
- Tidak menggunakan teks tampilan sebagai ID.
- Stabil dan tidak berubah tanpa alasan kompatibilitas.

---

## 6. State Percakapan

Gunakan state sementara untuk alur multi-langkah.

Contoh state order:

```js
{
  step: 'target' | 'confirm' | 'submitting' | 'done',
  itemId,
  variantId,
  itemName,
  variantName,
  price,
  quantity,
  note,
  zoneId,
  providerQty,
  inquiryToken,
  lockToken,
  orderProcess,
  expiresAt
}
```

Aturan:

- State harus kedaluwarsa, misalnya 10 menit.
- Saat user membatalkan, hapus state.
- Saat order berhasil, hapus state.
- Saat API gagal, jangan hapus seluruh data jika user masih bisa retry; kembalikan ke step konfirmasi.
- Jangan menyimpan API key, password, atau data sensitif pelanggan di state log.

---

## 7. Konfigurasi `config.js`

Semua pengaturan harus bisa diubah tanpa mengubah logika inti.

Contoh struktur:

```js
export default {
  bot: {
    name: 'Toko Bot MD',
    prefix: '!',
    sessionDir: 'auth_info_baileys',
    onlyDirectChat: true,
    welcome: 'Halo, selamat datang di *{name}*.'
  },

  owner: {
    numbers: ['6281234567890']
  },

  features: {
    menu: true,
    store: true,
    balance: true,
    admin: true,
    topup: true,
    validation: true,
    transactions: true
  },

  sekalipay: {
    baseUrl: process.env.PAYMENT_BASE_URL || '',
    apiKey: process.env.PAYMENT_API_KEY || '',
    timeoutMs: 20000,
    orderPayloadStyle: 'carts',
    defaultQuantity: 1,
    catalogCacheTtlMs: 60000,
    maxCatalogRows: 10
  },

  store: {
    currency: 'IDR',
    orderExpireMs: 10 * 60 * 1000,
    noteRequiredFor: ['h2h', 'smm'],
    askNoteForManual: false,
    askZoneForGame: true,
    askProviderQtyForOpenDenom: true,
    useStockLock: true
  }
};
```

`.env`:

```env
PAYMENT_API_KEY=sk_live_xxx
OWNER_NUMBERS=6281234567890
```

---

## 8. Kontrak API Payment Gateway

### 8.1 Autentikasi

Semua request harus menyertakan:

```http
X-APIKEY: <API_KEY>
Accept: application/json
Content-Type: application/json
```

Header `Content-Type` hanya wajib untuk request dengan body.

Error umum:

- `401 INVALID_API_KEY`: API key salah.
- `401 ACCOUNT_MUST_BE_RESELLER`: akun bukan reseller.
- `401 INVALID_IP`: IP server belum diwhitelist.
- `403 THE_ACCOUNT_HAS_BEEN_SUSPENDED`: akun disuspend.
- `400 BALANCE_IS_INSUFFICIENT`: saldo kurang.
- `422 REF_ID_ALREADY_EXIST`: ref ID sudah dipakai.
- `422 REQUIRED_FIELD_MISSING`: field wajib tidak dikirim.
- `503 PRODUCT_TEMPORARILY_UNAVAILABLE`: produk sementara tidak tersedia.

IP whitelist hanya menerima IP publik. IP loopback, privat, dan CGNAT ditolak.

---

### 8.2 Endpoint yang Tersedia

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/v1/balance` | Cek saldo |
| POST | `/v1/balance` | Buat top-up saldo |
| GET | `/v1/balance/channels` | Daftar channel pembayaran |
| GET | `/v1/balance/mutations` | Mutasi saldo |
| GET | `/v1/item` | Daftar item/produk |
| GET | `/v1/item/{id}` | Detail item dan purchase check |
| POST | `/v1/item/validate` | Validasi ID akun |
| GET | `/v1/validation/services` | Daftar layanan validasi |
| POST | `/v1/item/lock` | Lock stok |
| GET | `/v1/item/lock` | Daftar lock aktif |
| DELETE | `/v1/item/lock/{lock_token}` | Release lock |
| GET | `/v1/trx` | Daftar transaksi |
| POST | `/v1/trx` | Buat transaksi |
| GET | `/v1/trx/{ref_id}` | Detail transaksi |
| POST | `/v1/trx/inquiry` | Cek tagihan pascabayar |
| GET | `/v1/leaderboard` | Top 10 reseller |
| GET | `/v1/leaderboard/profile` | Ranking user |
| POST | `/v1/order/sandbox` | Sandbox order |

---

### 8.3 Katalog dan Struktur Bersarang

`GET /v1/item?per_page=all` dapat mengembalikan struktur:

```json
{
  "message": "OK",
  "data": [
    {
      "id": 1,
      "name": "Aplikasi Premium",
      "products": [
        {
          "id": 10,
          "name": "Gemini Advanced",
          "variants": [
            {
              "id": 3342,
              "sku": "GA-1BAB",
              "name": "12 Bulan",
              "price": 6000,
              "order_process": "h2h",
              "h2h_provider": "h2h",
              "provider_meta": {
                "open_denom": true,
                "min_qty": 10000,
                "max_qty": 10000000,
                "step_qty": 1,
                "qty_label": "Nominal"
              },
              "required_fields": [
                {
                  "key": "note",
                  "label": "User ID",
                  "required": true
                },
                {
                  "key": "provider_qty",
                  "label": "Nominal",
                  "required": true,
                  "min": 10000,
                  "max": 10000000
                }
              ],
              "validation": {
                "available": true,
                "endpoint": "/api/v1/item/validate",
                "requires_zone_id": true,
                "fields": [
                  { "key": "customer_id", "label": "User ID", "required": true },
                  { "key": "zone_id", "label": "Server ID", "required": true }
                ]
              },
              "stock": 50
            }
          ]
        }
      ]
    }
  ],
  "meta": {
    "total_items": 2891,
    "is_delta": false
  },
  "server_time": "2026-02-26T22:00:00+07:00"
}
```

Normalisasi harus menangani:

1. Item dengan `variants[]` langsung.
2. Item dengan `products[].variants[]`.
3. Baris variant datar.
4. `required_fields` sebagai array object, bukan hanya string.
5. `provider_meta.open_denom`, `min_qty`, `max_qty`, `step_qty`.
6. `validation.available`, `requires_zone_id`, dan `fields`.
7. `stock`, `order_process`, `h2h_provider`, dan `seller_note`.

Contoh normalisasi target:

```js
{
  itemId,
  productId,
  productName,
  variantId,
  variantName,
  sku,
  price,
  stock,
  category,
  orderProcess,
  h2hProvider,
  providerMeta,
  requiredFields,
  validation,
  sellerNote,
  raw
}
```

Untuk sinkronisasi delta, gunakan:

```text
GET /v1/item?per_page=all&updated_since=<server_time>
```

Simpan `server_time` dan dedupe berdasarkan `id`.

---

### 8.4 Detail Item dan Purchase Check

`GET /v1/item/{id}` dapat dipanggil dengan:

```text
GET /v1/item/123?quantity=2
GET /v1/item/123?quantity=1&provider_qty=10000
```

Response `purchase_check`:

```json
{
  "purchasable": false,
  "code": "BALANCE_IS_INSUFFICIENT",
  "message": "..."
}
```

Kode yang mungkin:

- `BALANCE_IS_INSUFFICIENT`
- `PRODUCT_TEMPORARILY_UNAVAILABLE`
- `ITEM_ID_NOT_VALID`
- `PROVIDER_QTY_NOT_ALLOWED`
- `BELOW_MIN_ORDER`
- `ABOVE_MAX_ORDER`
- `PURCHASE_CHECK_UNAVAILABLE`
- `PURCHASE_CHECK_UNSUPPORTED`
- `PURCHASE_CHECK_RATE_LIMITED`
- `PURCHASE_CHECK_INVALID_PARAMS`

Aturan:

- `purchasable: true` bukan reservasi stok.
- `purchasable: null` jangan dianggap gagal mutlak; tampilkan pesan netral atau lanjutkan dengan penanganan error order.
- Cek ini maksimal 30 request/menit per akun untuk yang memakai quantity.
- Jangan polling purchase check terus-menerus.

---

### 8.5 Validasi ID Akun

`POST /v1/item/validate`

Body:

```json
{
  "item_id": 123,
  "customer_id": "256632355",
  "zone_id": "9402"
}
```

`zone_id` wajib jika `validation.requires_zone_id === true`.

Response:

```json
{
  "message": "OK",
  "data": {
    "display_name": "Aqaa. (Malaysia)",
    "account_name": "Aqaa.",
    "region": "Malaysia",
    "region_code": "MY",
    "cached": false,
    "details": {}
  }
}
```

Error:

- `404 NOT_FOUND`: akun tidak ditemukan.
- `503 VALIDATION_SERVICE_UNAVAILABLE`: layanan validasi sementara gangguan.
- `404 ITEM_NOT_FOUND`: item tidak aktif.
- `422 VALIDATION_NOT_AVAILABLE`: item tidak mendukung validasi.
- `422 ZONE_ID_REQUIRED`: zone ID wajib.

Bot sebaiknya:

1. Menampilkan tombol `Cek ID` hanya jika `validation.available`.
2. Meminta `customer_id`.
3. Meminta `zone_id` jika diperlukan.
4. Menampilkan nama/region hasil validasi.
5. Menyimpan hasil validasi ke state order agar bisa dipakai saat create transaction.

---

### 8.6 Stock Lock

Untuk produk dengan stok dan pembayaran yang memerlukan reservasi, gunakan:

```http
POST /v1/item/lock
```

Body:

```json
{
  "item_id": 123,
  "quantity": 1,
  "lock_duration": 600
}
```

Response:

```json
{
  "success": true,
  "data": {
    "lock_token": "LCK-a1b2c3d4-...",
    "item_id": 123,
    "quantity": 1,
    "locked_at": "2026-02-27T20:00:00Z",
    "expires_at": "2026-02-27T20:10:00Z"
  }
}
```

Aturan:

- Lock maksimal 600 detik.
- Maksimal 50 lock aktif per akun.
- Tidak diperlukan untuk produk unlimited seperti manual/h2h.
- Saat order, kirim `lock_token` di level atas dan pastikan `item_id` serta `quantity` di cart cocok.
- Jika user batal, release lock dengan:

```http
DELETE /v1/item/lock/{lock_token}
```

Error:

- `404 ITEM_NOT_FOUND`
- `422 INSUFFICIENT_STOCK`
- `422 MINIMUM_ORDER_NOT_MET`
- `422 LOCK_NOT_REQUIRED`
- `429 MAX_ACTIVE_LOCKS_REACHED`
- `404 LOCK_NOT_FOUND`
- `422 LOCK_ALREADY_USED`
- `422 LOCK_EXPIRED`
- `422 LOCK_RELEASED`
- `422 LOCK_MISMATCH`

---

### 8.7 Membuat Transaksi

`POST /v1/trx`

Body dasar:

```json
{
  "ref_id": "WA-20261227-ABC123",
  "carts": [
    {
      "item_id": 123,
      "quantity": 1,
      "note": "08123456789"
    }
  ]
}
```

`ref_id`:

- Maksimal 50 karakter.
- Unik di seluruh platform.
- Tidak boleh diawali `GW-` atau variasi ejaan sistem.
- Gunakan prefix khas bot, misalnya `WA-`.
- Idempoten: jika timeout/network error, jangan buat ref baru; cek transaksi lama atau ulangi dengan ref yang sama.

#### Item Open Denom

Jika `provider_meta.open_denom === true`, `note` harus berupa JSON string:

```json
{
  "target": "081234567890",
  "provider_qty": 10000,
  "zone_id": "9402"
}
```

Contoh cart:

```json
{
  "item_id": 2451,
  "quantity": 1,
  "note": "{\"target\":\"081234567890\",\"provider_qty\":10000}"
}
```

`provider_qty` juga bisa dikirim sebagai field cart sesuai `required_fields`.

#### Produk SMM

`note` harus JSON string:

```json
{
  "target": "https://instagram.com/username",
  "opt_smm": ["@username"],
  "comment_smm": ""
}
```

Jika format salah, API mengembalikan:

```text
400 SMM_ORDER_REQUIRES_JSON_NOTE
```

#### Game dengan Zone

Jika `required_fields` meminta zone/server, kirim:

```json
{
  "item_id": 123,
  "quantity": 1,
  "note": "256632355",
  "zone_id": "9402"
}
```

#### Stock Lock

Jika memakai lock:

```json
{
  "ref_id": "WA-20261227-ABC123",
  "lock_token": "LCK-a1b2c3d4-...",
  "carts": [
    {
      "item_id": 123,
      "quantity": 1
    }
  ]
}
```

#### Produk Pascabayar

Untuk tagihan, alurnya:

1. `POST /v1/trx/inquiry` dengan `item_id` dan `target`.
2. Simpan `inquiry_token`.
3. Buat order dengan `inquiry_token` dan `note` berisi target.

```json
{
  "ref_id": "TAG-20260212-001",
  "carts": [
    {
      "item_id": 1234,
      "quantity": 1,
      "note": "121314141414",
      "inquiry_token": "9f1c2e3a-..."
    }
  ]
}
```

`inquiry_token` berlaku 10 menit dan sekali pakai.

---

### 8.8 Response Order

Response utama:

```json
{
  "message": "OK",
  "data": {
    "id": 99899,
    "ref_id": "TRX-001",
    "invoice": "SPY...",
    "status": "completed",
    "items": [
      {
        "variant_id": 8,
        "variant_name": "1 Tahun",
        "product_name": "Spotify",
        "product_license": "user@mail.com|pass",
        "seller_note": "Instruksi pemakaian",
        "price": 50000,
        "qty": 1,
        "note": "08123456789",
        "order_process": "auto"
      }
    ]
  },
  "h2h_results": [],
  "smm_results": []
}
```

#### Auto

Tampilkan:

- `product_license`
- `seller_note`
- Status order.

#### Manual

Status awal bisa `pending`. Admin memproses lalu mengirim via webhook `order.item.sent`.

Webhook payload:

```json
{
  "event": "order.item.sent",
  "timestamp": "2026-02-12T00:24:15+07:00",
  "data": {
    "invoice": "SPY...",
    "ref_id": "INV-...",
    "transaction_status": "paid",
    "item": {
      "order_item_id": "...",
      "variant_id": 9,
      "variant_name": "Ios 1 Bulan",
      "product_name": "Apple Music",
      "order_process": "manual",
      "quantity": 1,
      "price": 3325,
      "status": "sent",
      "note": "...",
      "licenses": [
        {
          "product_license": "user@email.com|password123",
          "note": null
        }
      ],
      "sent_at": "2026-02-12T00:24:15+07:00"
    }
  }
}
```

Jika webhook tidak dihandle, sistem tetap mengirim `order.completed`.

#### H2H

Tampilkan:

- `sn`
- `dispatch_status`
- `log_message`
- `total_units`, `delivered_units`, `failed_units`
- `units[]` untuk quantity > 1.

Jangan anggap selesai hanya karena satu SN muncul. Order selesai ketika:

- `dispatch_status === "completed"`, atau
- `delivered_units + failed_units === total_units`.

Jika `dispatch_status === "failed"`, `sn` bisa berisi pesan error. Saldo otomatis dikembalikan.

#### SMM

Tampilkan:

- `order_id`
- `status`
- `start_count`
- `remains`
- `delivered_count`
- `refund_amount`

Status bisa `Pending`, `In progress`, `Completed`, `Partial`, atau `Canceled`.

---

### 8.9 Transaksi

`GET /v1/trx`

Query:

- `page`
- `per_page`

Response berisi `data.transactions[]` dan `data.pagination`.

`GET /v1/trx/{ref_id}`

Gunakan untuk:

- Cek status setelah timeout.
- Cek order manual.
- Menampilkan SN, lisensi, atau hasil SMM.
- Mengatasi `REF_ID_ALREADY_EXIST`.

---

### 8.10 Top-Up Saldo

`GET /v1/balance/channels`

Setiap channel memiliki:

- `service`
- `name`
- `type`
- `minimum`
- `maximum`
- `fee_flat`
- `fee_percentage`
- `status`
- `sort_order`

Channel dengan `status: "off"` harus ditampilkan nonaktif, bukan dihapus.

`POST /v1/balance`

Body:

```json
{
  "ref_id": "TP-1717000000",
  "code": "QRIS_CUSTOM",
  "amount": 100000
}
```

Penting:

- `amount` adalah total yang dibayar, bukan nominal saldo yang masuk.
- `price` adalah nominal saldo.
- `fees` adalah biaya.
- Nominal final ada pada response.
- Gunakan `expired_at` sebagai acuan masa berlaku.
- Jika `payment_link` atau `qr_link` null, jangan buat ref baru; cek status atau ulangi dengan ref yang sama.

`GET /v1/balance/mutations`

Query:

- `page`
- `per_page`
- `direction`: `credit` atau `debit`
- `type`: `topup`, `payment`, `refund`, dll.

---

### 8.11 Leaderboard

- `GET /v1/leaderboard`: top 10 reseller.
- `GET /v1/leaderboard/profile`: ranking user.

Jangan menampilkan data sensitif seperti API key, email, atau nomor telepon lengkap tanpa izin.

---

## 9. Alur Order yang Disarankan

1. User membuka menu.
2. User memilih katalog atau mencari produk.
3. Bot menampilkan variant dalam list.
4. User memilih variant.
5. Bot mengambil detail item via `GET /v1/item/{id}`.
6. Jika produk mendukung validasi, bot menawarkan tombol cek ID.
7. Bot meminta:
   - `customer_id`/target,
   - `zone_id` jika diperlukan,
   - `provider_qty` jika open denom,
   - `note` untuk SMM atau instruksi manual.
8. Bot menampilkan ringkasan dan tombol konfirmasi.
9. Jika stok perlu dikunci, bot memanggil `POST /v1/item/lock`.
10. Bot memanggil `POST /v1/trx` dengan `ref_id`, `carts`, dan `lock_token` jika ada.
11. Bot menampilkan hasil sesuai `order_process`.
12. Jika order pending/manual, bot bisa menyimpan `ref_id` dan menunggu webhook atau polling.
13. Jika user batal sebelum order, release lock.

---

## 10. Contoh Plugin: Validasi ID

```js
import config from '../../config.js';

export default {
  name: 'validation',
  description: 'Validasi ID akun game/e-wallet sebelum order.',

  async onButton(ctx, interaction) {
    if (!interaction.id.startsWith('validate:')) return false;

    const [, itemId, variantId] = interaction.id.split(':');
    const item = await ctx.api.itemDetail(variantId || itemId);
    const validation = item.data?.validation || item.validation;

    if (!validation?.available) {
      await ctx.sendText('Produk ini tidak mendukung validasi ID.');
      return true;
    }

    ctx.state.set(`validate:${ctx.jid}`, {
      itemId,
      variantId,
      step: validation.requires_zone_id ? 'customer_id' : 'customer_id'
    });

    await ctx.sendText('Kirim ID akun/nomor tujuan kamu.');
    return true;
  },

  async onMessage(ctx, { text }) {
    const pending = ctx.state.get(`validate:${ctx.jid}`);
    if (!pending) return false;

    // Implementasi lengkap:
    // 1. jika perlu zone_id, minta zone setelah customer_id.
    // 2. panggil ctx.api.validateAccount({ item_id, customer_id, zone_id }).
    // 3. tampilkan nama/region.
    // 4. simpan hasil ke state order.
    return true;
  }
};
```

Catatan: `ctx.state` dapat diimplementasikan dengan Map atau modul `state.js` yang sudah ada.

---

## 11. Contoh Plugin: Top-Up Saldo

```js
export default {
  name: 'topup',
  description: 'Top-up saldo reseller melalui channel pembayaran.',

  async onButton(ctx, interaction) {
    if (interaction.id === 'topup:channels') {
      const response = await ctx.api.channels();
      const channels = response.data || [];

      const rows = channels
        .filter((channel) => channel.status === 'on')
        .map((channel) => ({
          id: `topup:create:${channel.service}`,
          title: channel.name,
          description: `Min ${channel.minimum} • Max ${channel.maximum}`
        }));

      await ctx.sendList({
        title: 'Top Up Saldo',
        body: 'Pilih metode pembayaran.',
        buttonText: 'Pilih Channel',
        sections: [{ title: 'Channel aktif', rows }]
      });

      return true;
    }

    if (interaction.id.startsWith('topup:create:')) {
      const code = interaction.id.replace('topup:create:', '');
      ctx.state.set(`topup:${ctx.jid}`, { code, step: 'amount' });
      await ctx.sendText('Kirim nominal top-up dalam Rupiah, contoh: 100000.');
      return true;
    }

    return false;
  }
};
```

Saat membuat top-up:

```js
const result = await ctx.api.topupBalance({
  refId: makeRefId('TP'),
  code,
  amount
});

const payment = result.data;
await ctx.sendText(
  `Tagihan: ${payment.amount}\n` +
  `Status: ${payment.status}\n` +
  `Link: ${payment.payment_link || payment.payment_url || '-'}\n` +
  `QR: ${payment.qr_link || '-'}\n` +
  `Expired: ${payment.expired_at || payment.expires_at || '-'}`
);
```

---

## 12. Penanganan Error

Setiap error API harus dikonversi menjadi pesan yang ramah:

| Kode | Pesan untuk user |
|---|---|
| `INVALID_API_KEY` | Konfigurasi API key bermasalah. Hubungi admin. |
| `INVALID_IP` | IP server belum diwhitelist. |
| `BALANCE_IS_INSUFFICIENT` | Saldo reseller tidak cukup. |
| `REF_ID_ALREADY_EXIST` | Order sudah pernah dibuat. Cek status transaksi. |
| `REQUIRED_FIELD_MISSING` | Data tujuan/nominal belum lengkap. |
| `SMM_ORDER_REQUIRES_JSON_NOTE` | Format target SMM salah. |
| `PRODUCT_TEMPORARILY_UNAVAILABLE` | Produk sedang tidak tersedia. Coba lagi nanti. |
| `LOCK_EXPIRED` | Stok lock expired. Buat order ulang. |
| `LOCK_MISMATCH` | Item/quantity tidak cocok dengan lock. |
| `VALIDATION_SERVICE_UNAVAILABLE` | Layanan cek ID sedang gangguan. |
| `POSTPAID_INQUIRY_EXPIRED` | Token tagihan expired. Cek tagihan ulang. |

Jangan menampilkan stack trace atau API key ke user.

---

## 13. Idempotensi dan Retry

- Gunakan `ref_id` unik untuk setiap order.
- Jika request timeout, jangan langsung membuat `ref_id` baru.
- Cek `GET /v1/trx/{ref_id}`.
- Jika transaksi sudah ada, tampilkan statusnya.
- Untuk top-up, gunakan `ref_id` yang sama jika user mengulang pembayaran.
- Untuk stock lock, release lock jika order dibatalkan atau gagal karena user.
- Jangan retry otomatis untuk error validasi, saldo kurang, atau ref ID duplikat.

---

## 14. Keamanan

1. Jangan commit `.env`, folder `auth_info_baileys`, atau session WhatsApp.
2. Jangan menampilkan API key di pesan, log, atau response `!settings`.
3. Batasi perintah admin ke nomor owner.
4. Jangan menyimpan data pelanggan lebih lama dari yang diperlukan.
5. Jangan mengirim nomor target, ID akun, atau transaksi ke grup publik.
6. Gunakan whitelist IP server.
7. Gunakan package Baileys resmi dan periksa dependensi.
8. Untuk webhook, verifikasi signature jika payment gateway menyediakan mekanisme verifikasi.
9. Jangan menjalankan bot dengan nomor pribadi utama.

---

## 15. Testing

Sebelum deploy:

1. Jalankan syntax check:

```bash
node --check src/index.js
```

2. Test konfigurasi:

```bash
node -e "import('./config.js').then(m=>console.log(m.default.bot.name))"
```

3. Gunakan endpoint sandbox:

```http
POST /v1/order/sandbox
```

4. Test alur:
   - menu
   - katalog
   - pencarian
   - validasi ID
   - input target
   - open denom
   - SMM JSON note
   - konfirmasi
   - order sukses
   - order gagal
   - cancel
   - cek transaksi
   - top-up channel
   - release lock

5. Test error:
   - API key salah
   - IP tidak terdaftar
   - saldo kurang
   - ref ID duplikat
   - field wajib hilang
   - produk unavailable
   - lock expired
   - timeout

---

## 16. Definition of Done

Sebuah fitur dianggap selesai jika:

- Plugin baru terdaftar dan bisa dimatikan via `config.js`.
- Tombol dan list menggunakan ID yang stabil.
- State percakapan kedaluwarsa dan bisa dibatalkan.
- Semua field wajib dari `required_fields` ditangani.
- Format `note` sesuai jenis produk.
- Error API ditangani dengan pesan ramah.
- Tidak ada API key atau session yang ter-commit.
- `node --check` berhasil.
- Dokumentasi perintah dan konfigurasi diperbarui.
- Jika ada endpoint baru, method client ditambahkan di modul client payment gateway.
- Jika ada alur order baru, response formatter diperbarui.

---

## 17. Prompt Siap Pakai untuk AI

Salin bagian ini ke AI coding assistant:

```text
Kamu adalah senior Node.js developer. Kembangkan project AKSZYN MD di folder ini.

Gunakan Baileys 7.x resmi, ESM, plugin system yang sudah ada, dan payment gateway API. Jangan mengubah arsitektur plugin tanpa alasan yang jelas.

Tugas:
1. Tambahkan fitur [NAMAKAN FITUR].
2. Baca dokumentasi payment gateway berikut: [TEMPELKAN DOKUMENTASI TERKAIT].
3. Tambahkan method API yang dibutuhkan di modul client payment gateway.
4. Buat plugin baru di src/plugins jika perlu.
5. Tambahkan feature flag di config.js.
6. Gunakan tombol native flow dan list sesuai batas Baileys 7.x.
7. Tangani state percakapan, timeout, error, idempotensi ref_id, dan pembatalan.
8. Jangan menampilkan API key atau stack trace ke user.
9. Update README dan docs jika ada perintah atau konfigurasi baru.
10. Jalankan node --check pada semua file yang diubah.

Kontrak penting:
- POST /v1/trx memakai carts[].
- H2H dan SMM memerlukan note.
- SMM note harus JSON string: {target, opt_smm, comment_smm}.
- Open denom note harus JSON string: {target, provider_qty, zone_id?}.
- Game dengan zona memerlukan zone_id.
- Stock lock memakai lock_token dan harus dirilis saat batal.
- Top-up amount adalah total tagihan, bukan nominal saldo.
- Order manual dapat dikirim via webhook order.item.sent.
- Jangan membuat ref_id baru saat timeout; cek transaksi lama.

Output:
- Daftar file yang diubah/dibuat.
- Penjelasan alur user.
- Contoh perintah dan tombol.
- Cara testing.
- Catatan risiko atau field API yang masih perlu dikonfirmasi.
```

---

## 18. Fitur Lanjutan yang Bisa Ditambahkan

- Cek tagihan PLN/BPJS/IndiHome dengan inquiry.
- Top-up saldo dengan QRIS/VA dan polling status pembayaran.
- Riwayat transaksi per user.
- Notifikasi order sukses/gagal.
- Webhook `order.item.sent` untuk produk manual.
- Pencarian produk berdasarkan kategori.
- Pagination katalog.
- Favorite produk.
- Harga jual dan margin reseller.
- Laporan penjualan harian.
- Mutasi saldo dan audit.
- Leaderboard reseller.
- Admin broadcast dengan opt-out.
- Adapter WhatsApp Cloud API.
- Database persistent untuk user, order, dan lock.
- Dashboard admin berbasis web.

---

## 19. Catatan Akhir

Jangan menganggap semua item memiliki bentuk yang sama. Selalu baca:

- `order_process`
- `required_fields`
- `provider_meta`
- `validation`
- `stock`
- `seller_note`
- `h2h_provider`

Jika dokumentasi dan response aktual berbeda, jadikan response aktual sebagai sumber kebenaran sementara, lalu catat perbedaan di README atau issue.
