import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'list',
    alias: ['listproduk', 'produk', 'katalog', 'liststore', 'daftarproduk'],
    category: 'store',
    description: 'Lihat daftar produk (pakai nama, tanpa nomor)',
    usage: '.list [nama produk]',
    example: '.list alight motion',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    cooldown: 3,
    energi: 0,
    isEnabled: true
}

async function handler(m) {
    const err = S.guardStore(m)
    if (err) return m.reply(err)
    const P = m.prefix ?? ''

    const stokText = (p) => (p.special ? 'Tersedia' : p.stock.length > 0 ? `${p.stock.length} tersedia` : 'Habis')

    const q = (m.text || '').trim()
    if (q) {
        const r = S.findProduct(m.chat, q)
        if (!r.product) return m.reply(S.notFoundText(r, q, P))
        const p = r.product
        return m.reply(
            S.hdr(p.name.toUpperCase()) +
            `Harga: ${S.fmtRp(p.price)}\n` +
            `Stok: ${stokText(p)}\n` +
            `Terjual: ${p.sold || 0}\n` +
            (p.aliases?.length ? `Singkatan: ${p.aliases.join(', ')}\n` : '') +
            (p.special ? `Pengiriman: ${S.specialInfo(p).detail}\n` : `Pengiriman: otomatis ke chat pribadi\n`) +
            `\nCara beli: ${P}order ${p.name}`
        )
    }

    const products = S.listProducts(m.chat)
    if (!products.length) {
        const isAdm = m.isAdmin || m.isOwner
        return m.reply(
            S.hdr('DAFTAR PRODUK') +
            `Belum ada produk.` +
            (isAdm ? `\n\nTambah produk:\n${P}addlist nama|harga|isi` : '')
        )
    }

    let t = S.hdr('DAFTAR PRODUK')
    products.forEach((p, i) => {
        t += `\n${i + 1}. *${p.name}*${p.aliases?.length ? ` (${p.aliases.join(', ')})` : ''}\n`
        t += `    ${S.fmtRp(p.price)}  |  ${stokText(p)}\n`
    })
    t += `\n${S.LINE}\n`
    t += `Cara beli: ${P}order <nama> [jumlah]\n`
    t += `Contoh: ${P}order ${products[0].name}\n`
    t += `Detail produk: ${P}list <nama>`
    return m.reply(t)
}

export { pluginConfig as config, handler }
