import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import * as baileys from '../../compat/vendor/baileys.js'

const pluginConfig = {
    name: 'tema',
    alias: ['settema', 'theme', 'temagc', 'settemagc'],
    category: 'group',
    description: 'Ganti tema & wallpaper chat grup untuk semua member',
    usage: '.tema <#hex|warna|reset> atau reply foto + .tema',
    example: '.tema pink',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    isAdmin: true,
    isBotAdmin: true,
    cooldown: 30,
    energi: 10,
    isEnabled: true
}

const COLOR_PRESETS = {
    pink: 'ff69b4', biru: '1e90ff', ungu: '9b59b6', hitam: '121212', hijau: '2ecc71',
    merah: 'e74c3c', kuning: 'f1c40f', oren: 'e67e22', putih: 'f5f6fa',
}

const MAX_IMG = 10 * 1024 * 1024
const normId = (jid) => String(jid || '').split('@')[0].split(':')[0]

// ════════════════════════════════════════════════════════════
// PROTOBUF WRITER MINIMAL - INI YANG BIKIN BENERAN KE GANTI
// ════════════════════════════════════════════════════════════
class W {
    constructor() { this.b = [] }
    varint(n) {
        let v = BigInt(n)
        if (v < 0n) v += 1n << 64n
        while (v > 0x7fn) { this.b.push(Number(v & 0x7fn) | 0x80); v >>= 7n }
        this.b.push(Number(v))
        return this
    }
    tag(field, wire) { return this.varint((field << 3) | wire) }
    int(field, n) { return this.tag(field, 0).varint(n) }
    bool(field, v) { return this.int(field, v ? 1 : 0) }
    fixed32(field, n) { this.tag(field, 5); const x = Buffer.alloc(4); x.writeUInt32LE(n >>> 0); this.b.push(...x); return this }
    float(field, n) { this.tag(field, 5); const x = Buffer.alloc(4); x.writeFloatLE(n); this.b.push(...x); return this }
    bytes(field, buf) { this.tag(field, 2).varint(buf.length); this.b.push(...buf); return this }
    string(field, s) { return this.bytes(field, Buffer.from(String(s))) }
    done() { return Buffer.from(this.b) }
}

function encodeTheme(t) {
    const w = new W().int(1, t.settingTimestampMs || Date.now())
    if (t.clearTheme) {
        w.bool(2, true)
    } else if (t.solidColor) {
        const s = t.solidColor
        w.bytes(11, new W().fixed32(1, s.light).fixed32(2, s.dark).bool(3, s.doodle !== false).done())
    } else if (t.customImage) {
        const c = t.customImage
        w.bytes(13, new W()
            .string(1, c.directPath).bytes(2, c.mediaKey).bytes(3, c.fileEncSha256).bytes(4, c.fileSha256)
            .float(5, c.dimLevel || 0).done())
    }
    return w.done()
}

function pickImageNode(m) {
    const cands = [m.quoted, m].filter(Boolean)
    for (const n of cands) {
        if (n.isImage) return n
        const mime = n.msg?.mimetype || n.mimetype || ''
        if (/^image\//i.test(mime)) return n
        const mt = String(n.mtype || '')
        if (/image/i.test(mt)) return n
    }
    return null
}

async function fetchUrlBuffer(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    if (!/^image\//i.test(res.headers.get('content-type') || '')) throw new Error('URL bukan file gambar')
    return Buffer.from(await res.arrayBuffer())
}

function encryptWallpaper(img) {
    const mediaKey = crypto.randomBytes(32)
    const exp = Buffer.from(crypto.hkdfSync('sha256', mediaKey, Buffer.alloc(32), Buffer.from('WhatsApp Chat Wallpaper Keys'), 112))
    const iv = exp.subarray(0, 16)
    const cipher = crypto.createCipheriv('aes-256-cbc', exp.subarray(16, 48), iv)
    const enc = Buffer.concat([cipher.update(img), cipher.final()])
    const mac = crypto.createHmac('sha256', exp.subarray(48, 80)).update(Buffer.concat([iv, enc])).digest().subarray(0, 10)
    const encFile = Buffer.concat([enc, mac])
    return {
        encFile, mediaKey,
        fileSha256: crypto.createHash('sha256').update(img).digest(),
        fileEncSha256: crypto.createHash('sha256').update(encFile).digest(),
    }
}

async function uploadDirect(sock, encFile, fileEncSha256) {
    const conn = (await sock.refreshMediaConn?.(false).catch(() => null)) || (await sock.refreshMediaConn?.(true).catch(() => null))
    const auth = conn?.auth
    if (!auth) return null
    const hosts = conn.hosts?.length ? conn.hosts : [{ hostname: 'mmg.whatsapp.net' }]
    const token = fileEncSha256.toString('base64url')
    for (const h of hosts) {
        const url = `https://${h.hostname || h}/mms/chat-wallpaper-image/${encodeURIComponent(token)}?auth=${encodeURIComponent(auth)}&token=${encodeURIComponent(token)}`
        try {
            const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: 'https://web.whatsapp.com' }, body: encFile })
            if (!res.ok) continue
            const json = await res.json().catch(() => null)
            const dp = json?.direct_path || json?.directPath
            if (dp) return dp
        } catch {}
    }
    return null
}

async function uploadWallpaper(sock, img) {
    const { encFile, mediaKey, fileSha256, fileEncSha256 } = encryptWallpaper(img)
    const direct = await uploadDirect(sock, encFile, fileEncSha256)
    if (direct) return { directPath: direct, mediaKey, fileEncSha256, fileSha256 }

    const tmp = path.join(os.tmpdir(), `wp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.enc`)
    try {
        fs.writeFileSync(tmp, encFile)
        const up = await sock.waUploadToServer(tmp, { fileEncSha256B64: fileEncSha256.toString('base64'), mediaType: 'image' })
        if (!up?.directPath) throw new Error('Server CDN tidak mengembalikan directPath')
        return { directPath: up.directPath, mediaKey, fileEncSha256, fileSha256 }
    } finally {
        try { fs.unlinkSync(tmp) } catch {}
    }
}

async function handler(m, { sock }) {
    const chat = m.chat || m.jid
    const p = m.prefix || '.'
    const cmd = m.command || 'tema'
    const q = (m.args || []).join(' ').trim()

    const meta = await sock.groupMetadata(chat).catch(() => null)
    if (!meta) return m.reply('❌ *GAGAL MENGAMBIL INFO GRUP*\n\n> Coba lagi beberapa saat lagi.')

    const me = sock.authState?.creds?.me || sock.user || {}
    const botIds = new Set([normId(me.id), normId(me.lid)].filter(Boolean))
    const senderNum = normId(m.sender)
    const isAdm = (p2) => p2.admin === 'admin' || p2.admin === 'superadmin'
    const isSenderAdmin = meta.participants?.some((x) => (normId(x.id) === senderNum || normId(x.lid) === senderNum) && isAdm(x))
    const isBotAdmin = meta.participants?.some((x) => (botIds.has(normId(x.id)) || botIds.has(normId(x.lid))) && isAdm(x))

    if (!isSenderAdmin && !m.isOwner) return m.reply('⚠️ *KHUSUS ADMIN*\n\n> Perintah ini hanya untuk admin grup atau owner.')
    if (meta.restrict && !isBotAdmin) return m.reply('⚠️ *BOT BELUM JADI ADMIN*\n\n> Grup sedang dibatasi. Jadikan bot admin dulu agar bisa mengganti tema.')

    const imgNode = pickImageNode(m)
    const urlMatch = q.match(/^(https?:\/\/\S+)$/i)

    if (!q && !imgNode) {
        return m.reply(
            ` *TEMA GRUP* \n` +
            `> Ganti warna atau wallpaper chat grup.\n\n` +
            `*CARA PAKAI*\n` +
            `│ ◦ \`${p}${cmd} #ff69b4\` → warna hex\n` +
            `│ ◦ \`${p}${cmd} pink\` → warna cepat\n` +
            `│   _(${Object.keys(COLOR_PRESETS).join(', ')})_\n` +
            `│ ◦ Kirim / reply foto dengan \`${p}${cmd}\` → wallpaper foto\n` +
            `│ ◦ \`${p}${cmd} <link foto>\` → wallpaper dari URL\n` +
            `│ ◦ \`${p}${cmd} reset\` → kembali ke bawaan\n` +
            ``,
        )
    }

    if (typeof sock.signalRepository?.encryptGroupMessage !== 'function' || typeof sock.sendNode !== 'function') {
        return m.reply('❌ *TIDAK DIDUKUNG*\n\n> Versi Baileys bot ini belum mendukung ganti tema grup.\n> Dibutuhkan: signalRepository.encryptGroupMessage dan sendNode.')
    }

    try { await m.react('⏳') } catch {}

    try {
        const theme = { settingTimestampMs: Date.now() }
        const preset = COLOR_PRESETS[q.toLowerCase()]
        const hex = preset || (/^#?[0-9a-f]{6}$/i.test(q) ? q.replace('#', '') : null)
        let label

        if (/^(reset|hapus|clear)$/i.test(q)) {
            theme.clearTheme = true
            label = 'Kembali ke tema bawaan'
        } else if (hex) {
            const c = (0xff000000 | parseInt(hex, 16)) >>> 0
            theme.solidColor = { light: c, dark: c, doodle: true }
            label = `Warna #${hex.toUpperCase()}`
        } else if (imgNode || urlMatch) {
            const img = imgNode ? Buffer.from(await imgNode.download()) : await fetchUrlBuffer(urlMatch[1])
            if (!img?.length) throw new Error('Gambar kosong / gagal diunduh.')
            if (img.length > MAX_IMG) throw new Error('Ukuran gambar maksimal 10 MB.')
            const up = await uploadWallpaper(sock, img)
            theme.customImage = { ...up, dimLevel: 0 }
            label = imgNode ? 'Wallpaper dari foto' : 'Wallpaper dari URL'
        } else {
            return m.reply(`⚠️ *FORMAT TIDAK DIKENALI*\n\n> Gunakan kode hex (\`#ff69b4\`), nama warna, foto, link foto, atau \`${p}${cmd} reset\`.`)
        }

        const themeBytes = encodeTheme(theme)
        const inner = new W().int(2, 34).bytes(30, themeBytes).done()
        const msg = new W().bytes(12, inner).done()

        const mode = meta.addressingMode || 'lid'
        const meId = mode === 'lid' && me.lid ? me.lid : me.id
        const padded = typeof baileys.writeRandomPadMax16 === 'function' ? baileys.writeRandomPadMax16(msg) : msg
        const { ciphertext } = await sock.signalRepository.encryptGroupMessage({ group: chat, data: padded, meId })

        await sock.sendNode({
            tag: 'message',
            attrs: {
                id: baileys.generateMessageIDV2(me.id),
                to: chat,
                type: 'media',
                addressing_mode: mode,
            },
            content: [{ tag: 'enc', attrs: { v: '2', type: 'skmsg', mediatype: 'chat_theme' }, content: ciphertext }],
        })

        try { await m.react('✅') } catch {}
        return m.reply(`✅ *TEMA GRUP BERHASIL DIGANTI*\n\n> 🎨 ${label}`)
    } catch (err) {
        console.error('[tema]', err)
        try { await m.react('❌') } catch {}
        return m.reply(`❌ *GAGAL MENGGANTI TEMA*\n\n> Alasan: ${err.message}\n> Coba lagi beberapa saat lagi.`)
    }
}

export { pluginConfig as config, handler }