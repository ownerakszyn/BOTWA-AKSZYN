import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'dellist',
    alias: ['hapuslist', 'deletelist', 'delproduk'],
    category: 'store',
    description: 'Hapus produk atau sebagian stok (admin)',
    usage: '.dellist nama  |  .dellist nama|jumlah  |  .dellist nama|isi persis',
    example: '.dellist alight motion|1',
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
    if (!text) {
        return m.reply(
            S.hdr('HAPUS PRODUK / STOK') +
            `${P}dellist nama\n   hapus produk beserta stoknya\n\n` +
            `${P}dellist nama|1\n   hapus stok terakhir (angka = jumlah)\n\n` +
            `${P}dellist nama|isi persis\n   hapus satu stok tertentu`
        )
    }

    const i = text.indexOf('|')
    const name = (i === -1 ? text : text.slice(0, i)).trim()
    const extra = i === -1 ? '' : text.slice(i + 1).trim()

    const r = S.findProduct(m.chat, name)
    if (!r.product) return m.reply(S.notFoundText(r, name, P))
    const p = r.product

    if (!extra) {
        S.deleteProduct(m.chat, p.key)
        return m.reply(S.hdr('PRODUK DIHAPUS') + `Produk *${p.name}* dihapus (${p.stock.length} stok ikut terhapus).`)
    }

    if (/^\d{1,4}$/.test(extra)) {
        const n = S.removeStockCount(p, parseInt(extra, 10))
        return m.reply(S.hdr('STOK DIHAPUS') + `${n} stok *${p.name}* dihapus.\nSisa stok: ${p.stock.length}`)
    }

    const ok = S.removeStockByContent(p, extra)
    await S.hideMessage(m)
    if (!ok) return m.reply(`Stok dengan isi tersebut tidak ditemukan di *${p.name}*.`)
    return m.reply(S.hdr('STOK DIHAPUS') + `1 stok *${p.name}* dihapus.\nSisa stok: ${p.stock.length}`)
}

export { pluginConfig as config, handler }
