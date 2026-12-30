# Prompt Pengembangan Bot AKSZYN MD

Gunakan prompt ini sebagai briefing untuk AI coding assistant atau developer.

---

## Prompt

Buat sebuah bot WhatsApp Store MD menggunakan Node.js dan Baileys versi terbaru yang stabil. Bot harus bersifat modular, mudah ditambah fitur, dan semua pengaturan utama ada di `config.js` serta environment variable `.env`.

### Tujuan

Bot digunakan untuk toko digital/reseller yang menjual produk seperti pulsa, token PLN, e-wallet, game voucher, akun premium, dan produk manual. Bot harus melayani pelanggan dengan menu tombol, katalog, pencarian produk, alur order, dan integrasi API payment gateway.

### Stack

- Node.js 20+
- ESM (`"type": "module"`)
- Baileys 7.x resmi dari WhiskeySockets
- `@hapi/boom` untuk handling disconnect
- `qrcode-terminal` untuk QR login
- `pino` untuk log
- Fetch native Node.js untuk request API
- Tidak menggunakan package fork Baileys yang tidak jelas keamanannya

### Konfigurasi

Buat `config.js` yang berisi:

- Nama bot, prefix, session directory, dan pengaturan chat.
- Nomor owner.
- Feature flags untuk menu, store, balance, admin, dan auto reply.
- Base URL dan API key payment gateway.
- Gaya payload order: `carts` atau `legacy`.
- Jumlah item per halaman, cache TTL, dan masa berlaku order.
- Teks menu, judul, footer, dan tombol.
- Pengaturan currency dan pesan sukses.

API key harus dibaca dari `process.env.PAYMENT_API_KEY`, bukan ditulis langsung ke repository.

### Plugin System

Buat sistem plugin otomatis. Setiap plugin ada di folder `src/plugins` dan mengekspor object dengan:

- `name`
- `description`
- `init(ctx)` optional
- `onMessage(ctx, { text, message })`
- `onButton(ctx, interaction)`
- `onList(ctx, interaction)` optional

Plugin harus bisa diaktifkan/dinonaktifkan melalui `config.js`.

Contoh plugin yang wajib dibuat:

1. `menu.js`: menu utama, bantuan, dan navigasi tombol.
2. `store.js`: katalog, pencarian, pemilihan variant, input target/note, konfirmasi, dan pembuatan order.
3. `balance.js`: cek saldo reseller.
4. `admin.js`: settings, cek transaksi, dan perintah owner.
5. `example.js`: contoh menambah plugin baru.

### Pesan Interaktif

Gunakan format Baileys 7.x:

- `replyButtons` atau `interactive` dengan `nativeFlow`.
- Jangan gunakan `buttonsMessage` lama karena sudah tidak dikirim pada Baileys 7.x.
- Untuk menu dengan banyak pilihan, gunakan list/native flow `single_select`.
- Batasi tombol quick reply maksimal 3 per pesan untuk kompatibilitas.
- Batasi list maksimal 10 baris.
- Tangani respons tombol dari `templateButtonReplyMessage`, `listResponseMessage`, dan `interactiveResponseMessage`.

### Alur Order

1. User mengetik `!menu` atau menekan tombol menu.
2. User memilih `Katalog`.
3. Bot mengambil produk dari `GET /v1/item`.
4. User memilih produk/variant.
5. Jika `order_process` adalah `h2h` atau `smm`, minta nomor tujuan atau link target.
6. Jika produk manual dan konfigurasi mengizinkan, minta catatan.
7. Tampilkan ringkasan dan tombol konfirmasi/batal.
8. Buat transaksi dengan `POST /v1/trx`.
9. Format response untuk:
   - `auto`: tampilkan `product_license`.
   - `manual`: tampilkan status dan catatan; lisensi bisa dikirim via webhook.
   - `h2h`: tampilkan SN, status, dan detail unit.
   - `smm`: tampilkan order ID, status, dan sisa proses.

Payload default mengikuti dokumentasi resmi:

```json
{
  "ref_id": "WA-...",
  "carts": [
    {
      "item_id": 123,
      "variant_id": 456,
      "quantity": 1,
      "note": "08123456789"
    }
  ]
}
```

Sediakan opsi `legacy` jika API key tertentu memakai payload lama.

### Client Payment Gateway

Buat class client payment gateway dengan method:

- `balance()`
- `channels()`
- `items()`
- `itemDetail(id)`
- `validateAccount(payload)`
- `transactions(params)`
- `transaction(refId)`
- `inquiry({ itemId, target })`
- `createOrder({ itemId, variantId, quantity, note, inquiryToken, refId })`

Semua request harus menyertakan header:

```http
X-APIKEY: <API_KEY>
Accept: application/json
```

Error harus dibedakan untuk API key invalid, IP tidak terdaftar, saldo kurang, ref ID duplikat, timeout, dan network error.

### Keamanan dan Produksi

- Jangan gunakan nomor pribadi utama.
- Jangan commit `.env` atau folder session.
- Jangan gunakan package fork Baileys yang tidak dikenal.
- Tambahkan reconnect otomatis.
- Simpan session dengan `useMultiFileAuthState`.
- Abaikan pesan dari diri sendiri, pesan history, dan group jika `onlyDirectChat=true`.
- Untuk order manual, dokumentasikan webhook `order.item.sent`.
- Untuk skala besar, buat adapter WhatsApp Cloud API karena Baileys tidak resmi dan dapat dibatasi/diblokir.

### Output yang Diharapkan

- `package.json`
- `config.js`
- `.env.example`
- `README.md`
- `src/index.js`
- `src/helpers.js`
- `src/state.js`
- `src/pluginLoader.js`
- `src/plugins/*.js`
- `docs/PROMPT.md`

Semua kode harus bisa dijalankan setelah `npm install` dan `npm start`, dengan catatan bahwa API key dan session WhatsApp harus diisi oleh user.

---

## Referensi Riset

- Baileys 7.3.1 dirilis 26 Desember 2026.
- Baileys 7.2.4 menghapus pengiriman `buttonsMessage`; gunakan `replyButtons` atau `interactive`.
- WhatsApp Cloud API menggunakan tombol reply maksimal 3 dan list maksimal 10 baris.
- Payment gateway menggunakan `X-APIKEY`, IP whitelist, `carts[]`, dan memiliki proses `auto`, `manual`, `h2h`, serta `smm`.
