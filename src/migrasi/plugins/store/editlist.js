import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'editlist',
    alias: ['editharga', 'setharga'],
    category: 'store',
    description: 'Ubah harga produk (admin)',
    usage: '.editlist nama|harga baru',
    example: '.editlist alight motion|6000',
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
    const i = text.lastIndexOf('|')
    if (i === -1) {
        return m.reply(
            S.hdr('UBAH HARGA') +
            `Format: ${P}editlist nama|harga baru\nContoh: ${P}editlist alight motion|6000`
        )
    }

    const name = text.slice(0, i).trim()
    const price = S.parsePrice(text.slice(i + 1))
    if (!price) return m.reply('Harga tidak valid. Contoh: 6000 atau 6k.')

    const r = S.findProduct(m.chat, name)
    if (!r.product) return m.reply(S.notFoundText(r, name, P))

    const old = r.product.price
    S.setPrice(r.product, price)
    return m.reply(
        S.hdr('HARGA DIUBAH') +
        `Produk: *${r.product.name}*\n` +
        `Sebelumnya: ${S.fmtRp(old)}\n` +
        `Sekarang: *${S.fmtRp(price)}*\n\n` +
        `Pesanan yang sudah dibuat tetap memakai harga lama.`
    )
}

export { pluginConfig as config, handler }
