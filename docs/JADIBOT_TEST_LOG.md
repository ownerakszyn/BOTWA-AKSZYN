# Log Uji Jadibot

Uji otomatis lewat `npm run smoke` (socket WhatsApp tiruan, gateway tiruan, tanpa jaringan).
Hasil akhir: 145 test lulus, 0 gagal.

| # | Skenario | Hasil | Catatan / perbaikan |
|---|----------|-------|---------------------|
| 1 | Pairing: kode terkirim, salah/kedaluwarsa di-refresh, 5x gagal cooldown, sukses kirim konfirmasi | Lulus | Perbaikan: status instance tidak lagi ditimpa `PENDING` saat refresh kode. |
| 2 | QR: gambar terkirim, refresh 60 detik, batal 3 menit tutup socket + bersihkan resource | Lulus | - |
| 3 | Trial 24 jam sekali per nomor; nomor expired tidak dapat trial kedua | Lulus | Perbaikan bersama skenario 1 (status EXPIRED dipertahankan). |
| 4 | Webhook otomatis mengaktifkan paket; ganda/replay tidak menggandakan masa aktif; amount/order salah ditolak | Lulus | - |
| 5 | Pembayaran manual: konfirmasi mengaktifkan; tolak membatalkan dan kirim notifikasi | Lulus | - |
| 6 | Expiry: peringatan H-3/H-1; expired tutup socket + status EXPIRED; perpanjangan menumpuk; sesi tenggang pulih | Lulus | - |
| 7 | Add-on Store: belum PAID ditolak; PAID jalan; expired nonaktif tapi bot tetap jalan; data antar instance terpisah | Lulus | - |
| 8 | Owner stop: non-owner ditolak; `!stopjadibotall` konfirmasi YA menghentikan semua; `!stopjadibotuser` hanya target; data tersimpan; socket turun | Lulus | Perbaikan: sesi konfirmasi owner dibuat dengan `setSession` (sebelumnya `updateSession` tidak membuat sesi baru). |
| 9 | Isolasi: error satu instance tidak keluar ke proses utama dan tercatat di log; pesan instance tidak ke bot utama; instance lain tidak ikut mati | Lulus | Perbaikan: balasan instance dibungkus try/catch agar error kirim tidak bocor. |
| 10 | Edge: reconnect tanpa instance ganda; dua permintaan nomor sama tidak membuat dua socket; pesan sebelum siap tidak hilang; restore dari DB hanya menyambungkan yang aktif | Lulus | - |
| 11 | Pembayaran otomatis kontrak gateway: webhook tanpa `price` (hanya `amount` + fee) dicek ke gateway; nominal kurang ditolak tanpa mengunci event ID; webhook tidak masuk dipulihkan polling transaksi; respons invoice hilang dipulihkan dengan ref yang sama | Lulus | Perbaikan: ref invoice = ID order (deterministik), pemulihan saat timeout/5xx, verifikasi nominal lewat `transaction`, polling tiap `PAYMENT_POLL_INTERVAL_MS`, event webhook gagal tidak ditandai selesai. |

| 12 | F1/F7/F12: perintah pemilik toko ditolak untuk pembeli, pemilik `fromMe` diterima; perintah publik tetap jalan; checkout terkunci + qty 1–100; order toko (PENDING/DONE/CANCELED, restock) + notifikasi pemilik; command tak dikenal dibalas bantuan | Lulus | Perbaikan: otorisasi perintah toko, lock stok, status order, image produk. |
| 13 | F2: order paket terikat nomor bot target; satu pemilik dengan dua nomor bot; bayar B hanya mengaktifkan B; `activate` tidak menimpa nomor/record lain | Lulus | Perbaikan: kunci instance = nomor bot target, `ownerNumber` disimpan terpisah. |
| 14 | F3/F13/F5: alur beli meminta nomor bot; bukti gambar tanpa caption diunduh, disimpan `0600`, diteruskan ke owner dengan caption lengkap; tipe/ukuran salah ditolak | Lulus | Perbaikan: `proofPath`/`proofType`/`proofAt`, batas 5 MB, typo caption manual. |
| 15 | F4/F11: flush sinkron setelah order baru dan PAID (dicek dari file DB); order PENDING manual/otomatis lewat 24 jam jadi EXPIRED + notifikasi | Lulus | Perbaikan: `flushDatabase` sinkron dan expiry order. |
| 16 | F10: `stopjadibotall` menghitung target dari manager (termasuk socket dengan status DB belum final), hanya socket target ditutup, `stoppedAt`/`stoppedBy`/`stopReason` tersimpan | Lulus | Perbaikan: `listStopTargets`, hasil `total/stopped/failed/numbers`. |
| 17 | F5/F9: alur QR lewat plugin meminta nomor target, folder sesi & caption QR memakai nomor target; scope trial `owner` vs `number` | Lulus | Perbaikan: `JADIBOT_TRIAL_SCOPE`, daftar `jbTrials`. |
| 18 | F6: panel admin menolak token di query string, login form + cookie HttpOnly, header `x-admin-token` untuk API, CSRF pada aksi, rate limit login gagal, bukti hanya untuk pemegang token, stop semua redirect dengan pesan hasil + `stopReason` | Lulus | Perbaikan: sesi panel, CSRF, rate limit, bind `127.0.0.1`. |

| 19 | F17: `!jadibotkey` panduan menyebut API key wajib; status sebelum key menampilkan "Anda belum mengatur API key"; `!jadibotkey set` key valid diuji ke gateway lalu disimpan terenkripsi + masked; key invalid ditolak tanpa mengubah DB; format salah ditolak; rate limit 5/10 menit; owner `on/off/reset`; `!listjadibot` menampilkan gateway sendiri | Lulus | Perbaikan: modul `gatewayVault.js` (AES-256-GCM), validasi & uji koneksi aman. |
| 20 | F17: invoice otomatis memakai client instance saat key aktif; tanpa API key, `off`, `reset`, atau key rusak order otomatis ditolak dengan pesan "Anda belum mengatur API key" tanpa tagihan ke gateway bot utama; `paidVia` dan komisi tercatat | Lulus | Perbaikan: `resolveGatewayForRecord` hanya memakai gateway instance (tanpa fallback owner), validasi key sebelum order dibuat, metadata `instance_number`, `gatewayVia`. |
| 21 | F17: webhook order gateway instance diverifikasi secret instance; signature salah ditolak tanpa mengunci event; retry benar diproses; instance tanpa webhook secret memakai secret global | Lulus | Perbaikan: pemilihan secret di `paymentGateway.js` dan `handleJadibotWebhook`. |
| 22 | F17: panel admin menampilkan key masked (tanpa key penuh/ciphertext/secret), reset, set manual, on/off, tolak key invalid; `stopInstance` dengan hapus sesi menghapus key dan order otomatis berikutnya ditolak dengan pesan "Anda belum mengatur API key" | Lulus | Perbaikan: form/aksi `/gateway` di panel admin, validasi key sebelum order. |
| 23 | F17: perintah `!jadibotkey` di chat bot instance (`set`, `status`, `on`, `off`, `reset`) memakai validasi & penyimpanan terenkripsi yang sama; non-pemilik ditolak; `fromMe` akun bot dianggap pemilik; key invalid/format salah ditolak tanpa mengubah DB; key tidak di-echo; rate limit 5/10 menit; tetap jalan saat add-on Store nonaktif | Lulus | Perbaikan: handler gateway di `instanceHandler.js` (`GATEWAY_COMMANDS`), tidak bergantung add-on Store. |
| 24 | F17: polling order otomatis gateway instance tetap jalan saat `api` owner null; mask key pendek hanya menampilkan 4 karakter terakhir; key panjang tetap mempertahankan prefix | Lulus | Perbaikan: guard `api` owner dihapus dari polling, prefix mask dibatasi untuk key pendek. |

Belum diuji: perilaku nyata di Termux dan WhatsApp asli (pairing/QR ke server WhatsApp, webhook gateway asli, panel admin di browser). Sandbox tidak punya `PAYMENT_API_KEY`/`PAYMENT_WEBHOOK_SECRET`, jadi kontrak gateway diuji dengan server SekaliPay tiruan yang mengikuti format yang sama dengan bot utama.
