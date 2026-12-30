# Riset & Keputusan Pengembangan (Desember 2026)

Riset dari YouTube, TikTok, GitHub, dan dokumentasi resmi dipakai untuk memilih fitur bot. Bagian 2 memetakan tiap fitur ke file implementasinya.

## 1. Referensi yang dikumpulkan

### YouTube (tutorial & demo fitur)
- **OpenBot: I created a WhatsApp store that sells automatically (Catalog + Pix)** — 7 Des 2026.
  <https://www.youtube.com/watch?v=sK6I_HIKxoY>
  Demo toko di dalam chat: katalog → keranjang → checkout → pembayaran → konfirmasi otomatis lewat webhook.
- **Create Your Own WhatsApp Bot Using AI for FREE in 2026** — 22 Sep 2026.
  <https://www.youtube.com/watch?v=xsaVpVl8VAA>
  Bot Baileys 7 modular: menu, handler, command, admin.
- **Baileys WhatsApp Bot Tutorial: Easy Using Pairing Code**.
  <https://www.youtube.com/watch?v=ovmAY7xWCT0>
  Login memakai kode pairing 8 digit (tanpa scan QR).
- **Build a Self-Service Order Tracking Bot on WhatsApp** — 1 Feb 2026.
  <https://www.youtube.com/watch?v=8SsV5vMivHE>
  Cek status pesanan mandiri oleh pelanggan.
- **How to Create an AI WhatsApp Agent for Your Business | Complete Official API Guide** — 24 Agu 2026.
  <https://www.youtube.com/watch?v=ANsWFx_yvfs>
  Risiko blokir nomor pada solusi tidak resmi; jalur resmi memakai WhatsApp Business Cloud API.
- **Host a WhatsApp Bot 24/7 with Baileys (2026 Guide)** (artikel video/blog).
  <https://dev.bot-hosting.net/blog/host-a-whatsapp-bot-baileys>
  Pola session persisten, reconnect, dan penanganan logout.

### TikTok (demo fitur)
- **Chatbot WhatsApp AI untuk Pembayaran QRIS Otomatis** — <https://www.tiktok.com/@jipraks/video/7522407093580746040>
  Chatbot membuat tagihan QRIS otomatis sesuai total dan mencatat pembayaran.
- Pola yang banyak muncul di TikTok toko digital 2026: tombol interaktif di chat, katalog/list, pembayaran QRIS/VA, dan notifikasi otomatis saat pembayaran masuk.

### GitHub & dokumentasi teknis
- **KodYazicam/wabot-aq** (Baileys 7, Sep 2026) — <https://github.com/KodYazicam/wabot-aq>
  Level izin owner/moderator/user, cooldown, proteksi flood, plugin modular.
- **Baileys Wiki — Buttons and interactive messages** — <https://baileys.wiki/messaging/interactive-messages>
  Format `interactive` + `nativeFlow` (quick reply, `single_select`), pengganti `buttonsMessage` yang sudah ditolak.
- **Baileys Wiki — Pairing code** — <https://baileys.wiki/authentication/pairing-code>
- **Payment gateway API Docs** — <https://sekalipay.com/api-docs>
  Items list/detail, `required_fields`, `provider_meta`, `validation`, `purchase_check`, item validate, stock lock, transaksi (`carts[]`, `note` JSON open denom/SMM, `lock_token`, `inquiry_token`), top up & channels, leaderboard, webhook `order.item.sent`.
- **Baileys 7.3.1 (npm)** — source `lib/Utils/interactive-messages.js` dan `lib/Socket/socket.js` diperiksa langsung untuk memastikan format tombol, `requestPairingCode`, `connect()`, dan perilaku reconnect.

## 2. Fitur yang dipilih dan alasannya

| Fitur dari referensi | Sumber | Alasan dipilih | Implementasi |
|---|---|---|---|
| Checkout di dalam chat (katalog → detail → konfirmasi) | OpenBot, TikTok | Inti toko digital, kurangi langkah keluar chat | `src/plugins/store.js` |
| Tombol native flow + list single select | Baileys wiki, wabot-aq | Satu-satunya format yang dirender Baileys 7.x | `src/helpers.js` |
| Login pairing code + fallback QR | Tutorial pairing, host guide | Headless/VPS tanpa scan QR; tetap punya cadangan | `src/index.js` |
| Reconnect backoff & deteksi logout | Host guide, Baileys source | Bot 24/7 tetap hidup saat jaringan putus, tanpa koneksi ganda | `src/index.js` |
| Cek ID sebelum beli | Payment gateway validation docs | Cegah salah User ID/zone pada produk game/e-wallet | `src/plugins/validation.js` |
| Stok lock + lepas saat batal | Payment gateway stock lock docs | Cegah overselling, hemat kuota lock | `src/order.js`, `store.js` |
| `ref_id` idempoten + cek transaksi | Payment gateway create/docs | Cegah saldo terpotong dua kali saat timeout | `store.js`, `topup.js` |
| Top up QRIS/VA + cek status | TikTok QRIS, payment gateway topup docs | Reseller bisa isi saldo tanpa keluar bot | `src/plugins/topup.js` |
| Riwayat & lacak pesanan mandiri | YouTube order tracking | User tidak perlu tanya admin | `src/plugins/transactions.js` |
| Notifikasi otomatis order manual/pending | OpenBot (webhook), payment gateway `order.item.sent` | Pengganti webhook tanpa perlu server publik: polling detail transaksi | `src/notifier.js` |
| Favorit produk | Pola toko modern | Repeat order lebih cepat | `store.js`, `db.js` |
| Katalog per kategori + pagination | Katalog 2891 item payment gateway | List WhatsApp maks. 10 baris | `store.js` |
| Rate limit & proteksi broadcast opt-out | wabot-aq, aturan WhatsApp | Kurangi risiko spam/blokir | `index.js`, `admin.js` |
| Cek bisa dibeli (`purchase_check`) | Payment gateway changelog | Cegah user membayar item yang langsung ditolak | `order.js`, `store.js` |

### Fitur referensi yang sengaja tidak diambil
- **AI agent / LLM customer service** (OpenBot, video AI agent): menambah biaya & dependensi eksternal; di luar kebutuhan toko saat ini.
- **Katalog + keranjang multi-item native WhatsApp / Pix**: bergantung pada penyedia pembayaran dan Cloud API; bot memakai saldo reseller payment gateway dengan `carts[]` satu item per transaksi.
- **WhatsApp Cloud API adapter**: butuh akun Meta Business dan template approval; README tetap menyarankan migrasi ini untuk skala besar.
- **Webhook HTTP server**: polling transaksi memberi fungsi notifikasi yang sama tanpa hosting domain/HTTPS publik. Jika webhook payment gateway diaktifkan nanti, payload `order.item.sent` dapat memakai formatter `formatTransaction` yang sama.

## 3. Temuan pada kode lama (sebelum perubahan)

1. `sendMenu()` memakai `config.menu.footer` yang tidak ada → `fillTemplate(undefined)` melempar error saat menu dikirim.
2. `!help` tertangkap daftar menu lebih dulu sehingga teks bantuan tidak pernah terkirim.
3. `sendList()` memotong baris dengan `config.menu.maxCatalogRows` yang tidak ada (batas 10 baris total tidak dijamin).
4. `admin.js` menampilkan `!trx` sebagai JSON mentah; saldo & transaksi tidak dibatasi owner/user.
5. Alur order belum mendukung: stock lock, `zone_id`, `provider_qty`, `note` JSON open denom/SMM, `validation`, `purchase_check`, `ref_id` idempoten, pelepasan lock, dan pesan error ramah pengguna.
6. Normalisasi katalog belum menangani struktur `categories[].products[].variants[]` dan `required_fields` berupa objek.
7. Reconnect membuat socket baru tanpa backoff dan tanpa membedakan sesi belum terdaftar vs logout; `welcomeText` diimpor tetapi tidak dipakai.
8. Tidak ada penyimpanan untuk favorit, riwayat, atau top up; tidak ada notifier untuk order pending.

Semua poin di atas ditangani di versi 1.1.0, dan 34 skenario diverifikasi lewat `npm run smoke`.

## 4. Catatan kontrak API yang masih perlu konfirmasi

- Bentuk respons `GET /v1/leaderboard` tidak dirinci per field di dokumentasi; bot menampilkan nama (disensor) dan skor secara defensif (`total`/`score`/`amount`/`points`/`omzet`).
- Status top up melalui `GET /v1/trx/{ref_id}` mengikuti halaman Transaction Detail (menyertakan `payment_link`, `qr_link`, `expired_at`). Jika akun menempatkan top up di bucket terpisah, notifier akan berhenti sendiri setelah `NOTIFICATIONS_MAX_AGE_HOURS`.
- Apakah `provider_qty` harus dikirim di `note` JSON saja atau juga sebagai field cart: bot mengirim keduanya untuk open denom sesuai dokumentasi create transaction, sehingga tetap kompatibel.
