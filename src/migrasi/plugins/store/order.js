import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'order',
    alias: ['pesan', 'belilist', 'orderlist'],
    category: 'store',
    description: 'Beli produk (bayar QRIS, produk dikirim otomatis ke PM)',
    usage: '.order nama [jumlah]',
    example: '.order alight motion 2',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}

const hhmm = (ms) =>
    new Date(ms).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }).replace('.', ':')

async function handler(m, { sock }) {
    const err = S.guardStore(m)
    if (err) return m.reply(err)
    const P = m.prefix ?? ''

    const text = (m.text || '').trim()
    if (!text) {
        return m.reply(
            S.hdr('CARA PEMESANAN') +
            `Format: ${P}order nama [jumlah]\n` +
            `Contoh: ${P}order alight motion\n\n` +
            `Lihat daftar produk: ${P}list`
        )
    }

    // coba seluruh teks sebagai nama dulu; kalau tidak ketemu & ada angka di akhir -> itu jumlah
    let qty = 1
    let r = S.findProduct(m.chat, text)
    let nameUsed = text
    if (!r.product && !r.ambiguous) {
        const mt = text.match(/^(.*\S)\s+(\d{1,3})$/)
        if (mt) {
            const r2 = S.findProduct(m.chat, mt[1])
            if (r2.product || r2.ambiguous) {
                r = r2
                qty = parseInt(mt[2], 10)
                nameUsed = mt[1]
            }
        }
    }
    if (!r.product) return m.reply(S.notFoundText(r, nameUsed, P))
    const product = r.product

    let order
    try {
        order = await S.createOrder({ chat: m.chat, buyer: m.sender, product, qty })
    } catch (e) {
        if (e.code === 'HAS_PENDING') {
            return m.reply(
                S.hdr('PESANAN MASIH AKTIF') +
                `Kamu masih punya pesanan yang belum dibayar${e.order ? ` (*${e.order.id}*)` : ''}.\n` +
                `Selesaikan pembayarannya atau batalkan dengan: ${P}batal`
            )
        }
        if (e.code === 'GATEWAY' || e.code === 'NO_CONFIG') {
            return m.reply(S.hdr('PEMBAYARAN GAGAL') + `Gagal membuat pembayaran: ${e.message}`)
        }
        return m.reply(S.hdr('PESANAN GAGAL') + e.message)
    }

    const caption =
        S.hdr('PESANAN DIBUAT') +
        `Order: *${order.id}*\n` +
        `Produk: ${order.productName} x${order.qty}\n` +
        `Harga: ${S.fmtRp(order.amount)}\n` +
        `Biaya admin: ${S.fmtRp(order.fee)}\n` +
        `Total bayar: *${S.fmtRp(order.total)}*\n` +
        `Bayar sebelum: *${hhmm(order.expiresAt)} WIB*\n` +
        `${S.LINE}\n` +
        `Scan QRIS di atas untuk membayar. Produk dikirim otomatis ke chat pribadi setelah pembayaran terdeteksi.\n` +
        (order.paymentLink ? `\nLink bayar: ${order.paymentLink}\n` : '') +
        `\nBatalkan pesanan: ${P}batal`

    try {
        if (order.qrisImage) {
            await sock.sendMessage(m.chat, { image: { url: order.qrisImage }, caption, mentions: [m.sender] }, { quoted: m })
        } else {
            await m.reply(caption)
        }
    } catch {
        await m.reply(caption)
    }
}

export { pluginConfig as config, handler }
