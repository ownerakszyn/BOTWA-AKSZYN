import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'renamelist',
    alias: ['gantinama'],
    category: 'store',
    description: 'Ganti nama produk (admin)',
    usage: '.renamelist lama|baru',
    example: '.renamelist am|alight motion',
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

    const [oldName, newName] = (m.text || '').split('|').map((x) => x.trim())
    if (!oldName || !newName) return m.reply(S.hdr('GANTI NAMA PRODUK') + `Format: ${P}renamelist lama|baru`)
    if (newName.length < 2) return m.reply('Nama baru minimal 2 karakter.')

    const r = S.findProduct(m.chat, oldName)
    if (!r.product) return m.reply(S.notFoundText(r, oldName, P))

    const before = r.product.name
    if (!S.renameProduct(m.chat, r.product, newName)) {
        return m.reply(`Sudah ada produk bernama *${newName}*.`)
    }
    return m.reply(S.hdr('NAMA PRODUK DIGANTI') + `*${before}* menjadi *${r.product.name}*`)
}

export { pluginConfig as config, handler }
