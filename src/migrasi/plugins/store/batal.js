import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'batal',
    alias: ['cancelorder', 'batalorder'],
    category: 'store',
    description: 'Batalkan pesanan yang belum dibayar',
    usage: '.batal  (admin: .batal ORDxxxx)',
    example: '.batal',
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

    const isAdm = m.isAdmin || m.isOwner
    const id = (m.args?.[0] || '').toUpperCase()
    let order

    if (id) {
        order = S.getOrder(id)
        if (!order || order.chat !== m.chat) return m.reply('Pesanan tidak ditemukan di grup ini.')
        if (order.buyer !== m.sender && !isAdm) return m.reply('Itu bukan pesananmu.')
    } else {
        order = S.getPendingOrder(m.sender)
        if (!order) return m.reply('Kamu tidak punya pesanan yang menunggu pembayaran.')
    }

    try {
        const r = await S.cancelOrderByUser(order)
        if (r.paid) {
            return m.reply(
                S.hdr('TIDAK BISA DIBATALKAN') +
                `Pembayaran *${order.id}* ternyata sudah masuk, jadi pesanan tidak bisa dibatalkan. Produk dikirim ke chat pribadi.`
            )
        }
        return m.reply(
            S.hdr('PESANAN DIBATALKAN') +
            `Pesanan *${order.id}* telah dibatalkan dan stok dikembalikan.\n\n` +
            `Jangan membayar QR yang sudah dibatalkan.`
        )
    } catch (e) {
        return m.reply(S.hdr('GAGAL MEMBATALKAN') + e.message)
    }
}

export { pluginConfig as config, handler }
