import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'addam',
    alias: ['addalightmotion', 'addamprem'],
    category: 'store',
    description: 'Tambah produk Alight Motion Premium otomatis (admin)',
    usage: '.addam [nama|]harga',
    example: '.addam 15000  atau  .addam alight motion premium|15000',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    cooldown: 2,
    energi: 0,
    isEnabled: true
}

const DEFAULT_NAME = 'Alight Motion Premium'

async function handler(m) {
    const err = S.guardStore(m, { admin: true })
    if (err) return m.reply(err)
    const P = m.prefix ?? ''

    const text = (m.text || '').trim()
    if (!text) {
        return m.reply(
            S.hdr('TAMBAH PRODUK ALIGHT MOTION') +
            `Format:\n${P}addam harga\n${P}addam nama|harga\n\n` +
            `Contoh:\n${P}addam 15000\n${P}addam alight motion premium|15000\n\n` +
            `Cara kerja:\n` +
            `- Setelah pembeli membayar, bot membuat email otomatis lalu mengaktifkan premium lewat API\n` +
            `- Detail login (email, paket, masa berlaku) dikirim ke chat pribadi pembeli\n` +
            `- Pembeli bisa mengirim kata amlink di chat pribadi untuk mengambil link login dari inbox email\n` +
            `- Singkatan am otomatis dipasang, jadi pembeli cukup mengetik: ${P}order am\n` +
            `- Produk tanpa stok, 1 item per pesanan, otomatis diumumkan ke saluran`
        )
    }

    const i = text.lastIndexOf('|')
    // kalau di grup ini sudah ada produk lama bernama "am", pakai itu (diubah jadi otomatis)
    const baseName = i === -1 && S.hasProduct(m.chat, 'am') ? 'am' : DEFAULT_NAME
    const name = (i === -1 ? baseName : text.slice(0, i)).replace(/\s+/g, ' ').trim()
    const price = S.parsePrice(i === -1 ? text : text.slice(i + 1))

    if (name.length < 2) return m.reply('Nama produk minimal 2 karakter.')
    if (!price) return m.reply('Harga tidak valid. Contoh: 15000 atau 15k.')

    const r = S.addSpecialProduct(m.chat, name, price, null, 'am')
    S.setAlias(m.chat, r.product, 'am')

    let note = ''
    if (r.created) {
        const ann = await S.announceProduct(r.product, { chat: m.chat, groupName: m.groupName })
        note = ann
            ? `\n\nPengumuman produk baru dijadwalkan ke saluran (sekitar ${ann.delaySec} detik lagi).` +
              (ann.hasLink ? '' : `\nLink grup tidak ikut disertakan karena bot bukan admin grup ini.`)
            : `\n\nPengumuman ke saluran tidak dapat dijadwalkan. Cek ID saluran di config dan koneksi bot.`
    }

    return m.reply(
        S.hdr(r.created ? 'PRODUK ALIGHT MOTION DITAMBAHKAN' : 'PRODUK ALIGHT MOTION DIPERBARUI') +
        `Nama: *${r.product.name}*\n` +
        `Harga: ${S.fmtRp(r.product.price)}\n` +
        `Stok: selalu tersedia\n\n` +
        `Cara beli: ${P}order am` + note
    )
}

export { pluginConfig as config, handler }
