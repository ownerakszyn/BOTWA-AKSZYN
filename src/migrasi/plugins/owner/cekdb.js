import { getDatabase } from '../../compat/lib/database.js'

const pluginConfig = {
    name: 'cekdb',
    alias: ['cekgcdb', 'dbgc', 'cekdatabasegc'],
    category: 'owner',
    description: 'Cek data database sebuah grup berdasarkan ID grup',
    usage: '.cekdb <idgc>',
    example: '.cekdb 120363408577012139',
    isOwner: true,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 3,
    energi: 0,
    isEnabled: true
}

const onoff = (v) => (v ? '✅ ON' : '❌ OFF')
const fmtDate = (t) => {
    if (!t) return '-'
    if (t === Infinity || t === -1) return 'Permanent'
    const d = new Date(t)
    return isNaN(d) ? String(t) : d.toLocaleString('id-ID', { timeZone: 'Asia/Makassar' }) + ' WITA'
}
const short = (s, n = 60) => {
    const t = String(s ?? '-').replace(/\s+/g, ' ')
    return t.length > n ? t.slice(0, n) + '…' : t
}

// Terima: 120363...  |  120363...@g.us  |  (kosong di dalam grup = grup itu sendiri)
function normalizeGroupId(input, m) {
    const raw = (input || '').trim()
    if (!raw) return m.isGroup ? m.chat : null
    const digits = raw.replace(/@g\.us$/i, '').replace(/[^0-9-]/g, '')
    return digits ? `${digits}@g.us` : null
}

async function getLiveInfo(sock, jid) {
    try {
        const meta = await Promise.race([
            sock.groupMetadata(jid),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
        ])
        const botNum = (sock.user?.id || '').split(':')[0].split('@')[0]
        const me = meta.participants?.find((p) =>
            [p.id, p.jid, p.lid, p.phoneNumber].some((x) => x && String(x).split(':')[0].split('@')[0] === botNum)
        )
        return {
            ok: true,
            subject: meta.subject,
            size: meta.participants?.length ?? meta.size ?? 0,
            botAdmin: !!me?.admin,
            botInGroup: !!me,
            announce: !!meta.announce,
            restrict: !!meta.restrict
        }
    } catch (e) {
        return { ok: false, reason: e.message }
    }
}

async function handler(m, { sock }) {
    const jid = normalizeGroupId(m.args[0], m)
    if (!jid) {
        return m.reply(
            `❌ ID grup wajib diisi!\n\n` +
            `Contoh: *${m.prefix}cekdb 120363408577012139*\n` +
            `Atau ketik *${m.prefix}cekdb* di dalam grup yang mau dicek.`
        )
    }

    await m.react('🔎')

    const db = getDatabase()
    const g = db.getGroup(jid)
    const sewa = db.sewa?.groups?.[jid] || null
    const live = await getLiveInfo(sock, jid)

    let t = `🔎 *CEK DATABASE GRUP*\n\n`
    t += `〔 Identitas 〕\n`
    t += `│ ID     : ${jid}\n`
    t += `│ Nama DB: ${g ? short(g.name) : '-'}\n`
    t += `│ Di DB  : ${g ? '✅ Ada' : '❌ Tidak ada'}\n`
    t += `\n\n`

    t += `〔 Status Bot di Grup (live) 〕\n`
    if (live.ok) {
        t += `│ Nama    : ${short(live.subject)}\n`
        t += `│ Member  : ${live.size}\n`
        t += `│ Bot ada : ${live.botInGroup ? '✅ Ya' : '❌ Tidak terdeteksi'}\n`
        t += `│ Bot admin: ${live.botAdmin ? '✅ Ya' : '❌ Bukan'}\n`
        t += `│ Hanya admin kirim pesan: ${live.announce ? '✅ Ya' : '❌ Tidak'}\n`
    } else {
        t += `│ ⚠️ Gagal ambil info live: ${short(live.reason, 50)}\n`
        t += `│ (bot mungkin sudah tidak ada di grup ini)\n`
    }
    t += `\n\n`

    if (g) {
        const chatKeys = Object.keys(g.chat || {}).length
        t += `〔 Pengaturan Grup 〕\n`
        t += `│ Welcome : ${onoff(g.welcome)}\n`
        t += `│ Goodbye : ${onoff(g.goodbye ?? g.leave)}\n`
        t += `│ Antilink: ${onoff(g.antilink)}\n`
        t += `│ Antitoxic: ${onoff(g.antitoxic)}\n`
        t += `│ Mute    : ${onoff(g.mute)}\n`
        t += `│ Game    : ${onoff(g.game)}\n`
        t += `│ RPG     : ${onoff(g.rpg)}\n`
        t += `│ Warning : ${Array.isArray(g.warnings) ? g.warnings.length : 0} data\n`
        t += `│ Pesan welcome: ${g.welcomeMsg ? short(g.welcomeMsg, 40) : '(default)'}\n`
        t += `│ Pesan goodbye: ${g.goodbyeMsg ? short(g.goodbyeMsg, 40) : '(default)'}\n`
        t += `│ Data chat    : ${chatKeys} entri\n`
        t += `\n\n`

        const known = new Set([
            'jid', 'name', 'welcome', 'leave', 'goodbye', 'antilink', 'antitoxic', 'mute', 'game', 'rpg',
            'warnings', 'welcomeMsg', 'goodbyeMsg', 'intro', 'chat'
        ])
        const extra = Object.keys(g).filter((k) => !known.has(k))
        if (extra.length) {
            t += `〔 Field Lain 〕\n`
            for (const k of extra.slice(0, 15)) {
                const v = g[k]
                const shown = typeof v === 'object' && v !== null ? `{${Object.keys(v).length} key}` : short(v, 40)
                t += `│ ${k}: ${shown}\n`
            }
            if (extra.length > 15) t += `│ …dan ${extra.length - 15} field lainnya\n`
            t += `\n\n`
        }
    }

    t += `〔 Sewa / Premium 〕\n`
    if (sewa) {
        t += `│ Status : ✅ Terdaftar\n`
        t += `│ Expired: ${fmtDate(sewa.expiredAt ?? sewa.expired ?? sewa.expiry)}\n`
        if (sewa.addedBy) t += `│ Oleh   : ${String(sewa.addedBy).split('@')[0]}\n`
    } else {
        t += `│ Status : ❌ Tidak terdaftar\n`
    }
    t += ``

    if (!g && !sewa) {
        t += `\n\n💡 Grup ini belum punya data di database. Data dibuat otomatis saat ada aktivitas atau pengaturan grup.`
    }

    await m.reply(t)
    await m.react('✅')
}

export { pluginConfig as config, handler }
