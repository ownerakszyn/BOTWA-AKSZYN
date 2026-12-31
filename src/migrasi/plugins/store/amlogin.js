import * as S from '../../compat/lib/meldastore.js'
import * as amAuto from '../../compat/lib/amauto.js'

const pluginConfig = {
    name: 'amlogin',
    alias: [],
    category: 'store',
    description: 'Ambil link masuk Alight Motion untuk akun yang kamu beli',
    usage: '.amlogin ORDxxxx',
    example: '.amlogin ORD1A2B',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 10,
    energi: 0,
    isEnabled: true
}

async function handler(m) {
    const id = (m.text || '').trim().toUpperCase()
    const order = id && S.getOrder(id)
    if (!order || order.buyer !== m.sender || order.special?.type !== 'am' || !order.am?.email) {
        return m.reply(S.hdr('LINK MASUK AM') + `Format: ${m.prefix ?? ''}amlogin ORDxxxx\nHanya untuk pesanan Alight Motion milikmu.`)
    }
    const link = await amAuto.latestLink(order.am.email)
    if (!link) {
        return m.reply(S.hdr('LINK BELUM ADA') + `Belum ada email masuk untuk ${order.am.email}.\nPastikan sudah menekan kirim link di Alight Motion, lalu coba lagi.`)
    }
    return m.reply(S.hdr('LINK MASUK AM') + `Buka link ini di HP yang sama dengan aplikasi Alight Motion:\n${link}`)
}

export { pluginConfig as config, handler }
