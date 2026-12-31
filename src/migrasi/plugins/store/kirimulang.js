import * as S from '../../compat/lib/meldastore.js'

const pluginConfig = {
    name: 'kirimulang',
    alias: ['resendorder', 'kirimlagi'],
    category: 'store',
    description: 'Kirim ulang produk yang sudah dibayar tapi gagal terkirim ke PM',
    usage: '.kirimulang [ORDxxxx]',
    example: '.kirimulang',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}

async function handler(m) {
    if (m.isGroup) {
        const err = S.guardStore(m)
        if (err) return m.reply(err)
    }
    const isAdm = m.isAdmin || m.isOwner
    const id = (m.args?.[0] || '').toUpperCase()
    let order

    if (id) {
        order = S.getOrder(id)
        if (!order) return m.reply('Pesanan tidak ditemukan.')
        if (order.buyer !== m.sender && !(isAdm && m.isGroup && order.chat === m.chat)) {
            return m.reply('Itu bukan pesananmu.')
        }
    } else {
        order = S.getUndeliveredOrders(m.sender)[0]
        if (!order) return m.reply('Tidak ada pesanan berbayar yang menunggu dikirim.')
    }

    if (order.status !== 'paid_undelivered') {
        return m.reply(
            order.status === 'delivered'
                ? `Pesanan *${order.id}* sudah terkirim sebelumnya.`
                : `Status pesanan *${order.id}*: ${order.status}.`
        )
    }

    const ok = await S.deliver(order, { manual: true })
    if (ok && order.special?.type === 'am' && !order.am?.verified) {
        return m.reply(S.hdr('PROSES DIJALANKAN ULANG') + `Akun pesanan *${order.id}* sedang disiapkan ulang. Detail login dikirim ke chat pribadi dalam 1-2 menit.`)
    }
    if (ok) return m.reply(S.hdr('PRODUK TERKIRIM') + `Produk pesanan *${order.id}* sudah dikirim ke chat pribadi.`)
    return m.reply(
        S.hdr('MASIH GAGAL MENGIRIM') +
        `Produk belum bisa dikirim ke chat pribadi. Pastikan kamu pernah chat bot di pribadi, lalu coba lagi.`
    )
}

export { pluginConfig as config, handler }
