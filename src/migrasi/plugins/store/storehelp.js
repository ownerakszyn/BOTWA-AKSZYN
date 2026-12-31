const pluginConfig = {
    name: 'storehelp',
    alias: ['bantuanstore', 'helpstore'],
    category: 'group',
    description: 'Panduan lengkap fitur Store',
    usage: '.storehelp',
    example: '.storehelp',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}

async function handler(m) {
    const p = m.prefix ?? ''
    return m.reply(
S.hdr('PANDUAN STORE') + `
*Untuk pembeli*
- ${p}list : lihat produk (harga dan stok)
- ${p}list nama : detail satu produk
- ${p}order nama [jumlah] : buat pesanan, bayar via QRIS
- ${p}batal : batalkan pesanan yang belum dibayar
- ${p}kirimulang : kirim ulang produk bila chat pribadi gagal
- amlink (di chat pribadi bot) : ambil link login Alight Motion dari inbox email pesananmu
Produk dikirim otomatis ke chat pribadi setelah pembayaran. Nama produk tidak peka huruf besar/kecil dan boleh disingkat.

*Untuk admin grup*
- ${p}storemode on / off : nyalakan atau matikan store
- ${p}addlist nama|harga|isi : tambah produk atau stok
- ${p}addam [nama|]harga : tambah produk Alight Motion Premium otomatis
- ${p}dellist nama : hapus produk
- ${p}dellist nama|1 : hapus 1 stok terakhir
- ${p}dellist nama|isi persis : hapus stok tertentu
- ${p}editlist nama|harga : ubah harga
- ${p}renamelist lama|baru : ganti nama
- ${p}setalias nama|singkatan : mis. am untuk alight motion
- ${p}cekstok [nama] : cek stok
- ${p}setstok nama|isi : ganti seluruh stok
- ${p}clearlist : hapus semua produk (konfirmasi)
- ${p}batal ORDxxxx / ${p}kirimulang ORDxxxx : kelola pesanan pembeli

*Owner*
- ${p}storemode saldo : saldo Meldapay
- ${p}storemode migrasi : impor produk dari store lama`)
}

export { pluginConfig as config, handler }
