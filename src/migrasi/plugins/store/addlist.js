import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'addlist',
    alias: ['addproduk', 'tambahlist'],
    category: 'store',
    description: 'Tambah produk / tambah stok (admin)',
    usage: '.addlist nama|harga|isi',
    example: '.addlist alight motion|5000|email@gmail.com:password',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    cooldown: 2,
    energi: 0,
    isEnabled: true
}

async function handler(m) {
    const err = S.guardStore(m, { admin: true })
    if (err) return m.reply(err)
    const P = m.prefix ?? ''

    const text = (m.text || '').trim()
    const i1 = text.indexOf('|')
    if (i1 === -1) {
        return m.reply(
            S.hdr('TAMBAH PRODUK / STOK') +
            `Format:\n${P}addlist nama|harga|isi\n\n` +
            `Contoh:\n${P}addlist alight motion|5000|email@gmail.com:password\n\n` +
            `Catatan:\n` +
            `- Banyak stok sekaligus: satu baris per item (atau pisahkan dengan ;;)\n` +
            `- Nama sudah ada: isi ditambahkan sebagai stok baru, harga tidak berubah\n` +
            `- Tambah stok saja: ${P}addlist nama|isi\n` +
            `- Harga boleh 5000, 5.000, atau 5k\n` +
            `- Produk baru otomatis diumumkan ke saluran (teks, dengan jeda)`
        )
    }

    const name = text.slice(0, i1).replace(/\s+/g, ' ').trim()
    const i2 = text.indexOf('|', i1 + 1)
    const second = (i2 === -1 ? text.slice(i1 + 1) : text.slice(i1 + 1, i2)).trim()
    const rest = i2 === -1 ? '' : text.slice(i2 + 1)

    if (name.length < 2) return m.reply('Nama produk minimal 2 karakter.')

    const exists = S.hasProduct(m.chat, name)
    let price = null
    let items = []

    if (i2 !== -1) {
        price = S.parsePrice(second)
        items = S.parseItems(rest)
        if (!price && !exists) return m.reply('Harga tidak valid. Contoh: 5000 atau 5k.')
        if (!price && exists && second !== '') return m.reply('Harga tidak valid. Contoh: 5000 atau 5k.')
    } else {
        const p = S.parsePrice(second)
        if (p) {
            price = p
        } else if (exists) {
            items = S.parseItems(second)
        } else {
            return m.reply(`Produk belum ada. Pakai format: ${P}addlist nama|harga|isi`)
        }
    }

    // produk yang sudah ada: harga TIDAK ditimpa (pakai editlist)
    const r = S.addProduct(m.chat, name, exists ? null : price, items)
    await S.hideMessage(m) // sembunyikan pesan yang berisi data akun

    let note = ''
    if (r.created && r.product.stock.length > 0) {
        const ann = await S.announceProduct(r.product, { chat: m.chat, groupName: m.groupName })
        note = ann
            ? `\n\nPengumuman produk baru dijadwalkan ke saluran (sekitar ${ann.delaySec} detik lagi).` +
              (ann.hasLink ? '' : `\nLink grup tidak ikut disertakan karena bot bukan admin grup ini.`)
            : `\n\nPengumuman ke saluran tidak dapat dijadwalkan. Cek ID saluran di config dan koneksi bot.`
    }

    return m.reply(
        S.hdr(r.created ? 'PRODUK DITAMBAHKAN' : 'STOK DITAMBAHKAN') +
        `Nama: *${r.product.name}*\n` +
        `Harga: ${S.fmtRp(r.product.price)}\n` +
        `Stok masuk: ${r.added}\n` +
        `Total stok: ${r.product.stock.length}\n\n` +
        `Isi stok tidak ditampilkan demi keamanan.` + note
    )
}

export { pluginConfig as config, handler }
