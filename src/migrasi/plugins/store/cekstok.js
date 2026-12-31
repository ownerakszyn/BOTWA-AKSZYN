import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'cekstok',
    alias: ['stok', 'stokproduk'],
    category: 'store',
    description: 'Cek stok produk (admin melihat isi yang disamarkan)',
    usage: '.cekstok [nama]',
    example: '.cekstok alight motion',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    cooldown: 2,
    energi: 0,
    isEnabled: true
}

async function handler(m) {
    const err = S.guardStore(m)
    if (err) return m.reply(err)
    const isAdm = m.isAdmin || m.isOwner
    const q = (m.text || '').trim()
    const stokText = (p) => (p.special ? 'Tersedia (tanpa stok)' : p.stock.length > 0 ? `${p.stock.length}` : 'Habis')

    if (!q) {
        const products = S.listProducts(m.chat)
        if (!products.length) return m.reply(S.hdr('STOK PRODUK') + 'Belum ada produk.')
        return m.reply(S.hdr('STOK PRODUK') + products.map((p) => `- ${p.name}: ${stokText(p)}`).join('\n'))
    }

    const r = S.findProduct(m.chat, q)
    if (!r.product) return m.reply(S.notFoundText(r, q, m.prefix ?? ''))
    const p = r.product

    let t = S.hdr(p.name.toUpperCase()) + `Stok: ${stokText(p)}\n`
    if (isAdm && p.stock.length) {
        t += `\n*Isi stok (disamarkan)*\n`
        t += p.stock.slice(0, 20).map((s, i) => `${i + 1}. ${S.maskItem(s.content)}`).join('\n')
        if (p.stock.length > 20) t += `\n... dan ${p.stock.length - 20} lainnya`
    }
    return m.reply(t)
}

export { pluginConfig as config, handler }
