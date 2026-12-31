import * as S from '../../compat/lib/meldastore.js'
import * as meldapay from '../../compat/lib/meldapay.js'

const pluginConfig = {
    name: 'storemode',
    alias: ['tokomode'],
    category: 'group', // category group supaya .storemode on tetap bisa dipakai saat store belum aktif
    description: 'Nyalakan/matikan Store di grup ini',
    usage: '.storemode on | off | status',
    example: '.storemode on',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    cooldown: 3,
    energi: 0,
    isEnabled: true
}

async function handler(m) {
    const isAdm = m.isAdmin || m.isOwner
    const P = m.prefix ?? ''
    const sub = (m.args?.[0] || 'status').toLowerCase()

    if (sub === 'status') {
        const on = S.isStoreOn(m.chat)
        const products = S.listProducts(m.chat)
        return m.reply(
            S.hdr('STORE GRUP INI') +
            `Status: ${on ? 'AKTIF' : 'MATI'}\n` +
            `Produk: ${products.length}\n` +
            `Stok total: ${products.reduce((a, p) => a + p.stock.length, 0)}\n` +
            `Pembayaran: ${meldapay.isConfigured() ? 'Meldapay siap' : 'apiKey belum diisi'}\n` +
            `Webhook: ${meldapay.hasWebhookSecret() ? 'secret terisi' : 'hanya polling'}\n\n` +
            `Bantuan: ${P}storehelp`
        )
    }

    if (!isAdm) return m.reply('Hanya admin grup yang bisa mengatur Store.')

    if (sub === 'on') {
        const changed = S.setStoreMode(m.chat, true)
        return m.reply(
            changed
                ? S.hdr('STORE DIAKTIFKAN') +
                  `Store sekarang aktif di grup ini.\n\n` +
                  `Tambah produk: ${P}addlist nama|harga|isi\n` +
                  `Lihat daftar: ${P}list\n` +
                  `Bantuan: ${P}storehelp`
                : `Store sudah aktif di grup ini.`
        )
    }

    if (sub === 'off') {
        const changed = S.setStoreMode(m.chat, false)
        return m.reply(
            changed
                ? S.hdr('STORE DIMATIKAN') + `Store dimatikan di grup ini. Data produk tetap tersimpan.`
                : `Store memang sedang mati di grup ini.`
        )
    }

    if (sub === 'saldo') {
        if (!m.isOwner) return m.reply('Khusus owner bot.')
        try {
            const bal = await meldapay.getBalance()
            return m.reply(S.hdr('SALDO MELDAPAY') + `Saldo: *${S.fmtRp(bal)}*`)
        } catch (e) {
            return m.reply(e.message)
        }
    }

    if (sub === 'migrasi') {
        if (!m.isOwner) return m.reply('Khusus owner bot.')
        const r = S.migrateLegacy(m.chat)
        return m.reply(S.hdr('MIGRASI SELESAI') + `Produk baru: ${r.prod}\nStok diimpor: ${r.stok}`)
    }

    return m.reply(`Gunakan: ${P}storemode on / off / status`)
}

export { pluginConfig as config, handler }
