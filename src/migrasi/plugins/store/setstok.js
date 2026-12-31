import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'setstok',
    alias: ['gantistok'],
    category: 'store',
    description: 'Ganti SELURUH stok produk dengan isi baru (admin)',
    usage: '.setstok nama|isi (satu baris per item)',
    example: '.setstok alight motion|a@gmail.com:pw1;;b@gmail.com:pw2',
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
    const i = text.indexOf('|')
    if (i === -1) {
        return m.reply(
            S.hdr('GANTI SELURUH STOK') +
            `Format: ${P}setstok nama|isi\n\n` +
            `Perhatian: perintah ini mengganti semua stok lama. Untuk menambah stok gunakan ${P}addlist.`
        )
    }

    const name = text.slice(0, i).trim()
    const items = S.parseItems(text.slice(i + 1))
    const r = S.findProduct(m.chat, name)
    if (!r.product) return m.reply(S.notFoundText(r, name, P))

    const before = r.product.stock.length
    S.replaceStock(r.product, items)
    await S.hideMessage(m)
    return m.reply(
        S.hdr('STOK DIGANTI') +
        `Produk: *${r.product.name}*\n` +
        `Sebelumnya: ${before}\n` +
        `Sekarang: *${items.length}*`
    )
}

export { pluginConfig as config, handler }
