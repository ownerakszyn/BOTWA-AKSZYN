import * as S from '../../compat/lib/meldastore.js'

const pending = new Map() // chat:sender -> expiry

const pluginConfig = {
    name: 'clearlist',
    alias: ['hapussemualist'],
    category: 'store',
    description: 'Hapus SEMUA produk di grup ini (dengan konfirmasi)',
    usage: '.clearlist lalu .clearlist ya',
    example: '.clearlist',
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

    const key = `${m.chat}:${m.sender}`
    const arg = (m.args?.[0] || '').toLowerCase()
    const count = S.listProducts(m.chat).length

    if (arg === 'ya') {
        const exp = pending.get(key)
        if (!exp || exp < Date.now()) {
            return m.reply(`Konfirmasi sudah kedaluwarsa. Ulangi dengan: ${P}clearlist`)
        }
        pending.delete(key)
        const n = S.clearGroupProducts(m.chat)
        return m.reply(S.hdr('SEMUA PRODUK DIHAPUS') + `${n} produk beserta stoknya telah dihapus.`)
    }

    if (!count) return m.reply('Tidak ada produk untuk dihapus.')
    pending.set(key, Date.now() + 30_000)
    return m.reply(
        S.hdr('HAPUS SEMUA PRODUK?') +
        `${count} produk beserta seluruh stoknya akan dihapus permanen.\n\n` +
        `Ketik: ${P}clearlist ya\n(dalam 30 detik untuk melanjutkan)`
    )
}

export { pluginConfig as config, handler }
