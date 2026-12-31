import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'setalias',
    alias: ['singkatan', 'alias'],
    category: 'store',
    description: 'Tambah singkatan nama produk (admin)',
    usage: '.setalias nama|singkatan',
    example: '.setalias alight motion|am',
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

    const [name, alias] = (m.text || '').split('|').map((x) => x.trim())
    if (!name || !alias) {
        return m.reply(
            S.hdr('SINGKATAN PRODUK') +
            `Format: ${P}setalias nama|singkatan\n` +
            `Contoh: ${P}setalias alight motion|am\n\n` +
            `Setelah itu pembeli cukup mengetik: ${P}order am`
        )
    }

    const r = S.findProduct(m.chat, name)
    if (!r.product) return m.reply(S.notFoundText(r, name, P))
    if (!S.setAlias(m.chat, r.product, alias)) return m.reply('Singkatan itu sudah dipakai produk lain.')

    return m.reply(S.hdr('SINGKATAN DITAMBAHKAN') + `*${r.product.name}* sekarang bisa dipanggil dengan: ${r.product.aliases.join(', ')}`)
}

export { pluginConfig as config, handler }
