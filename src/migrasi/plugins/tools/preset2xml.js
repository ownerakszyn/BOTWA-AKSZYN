import te from '../../compat/lib/error.js'

const API = 'https://api.bot.invalid/tools/preset-xml?url='
const MAX_MEDIA = 25 * 1024 * 1024 // batas total media yang dikirim (25 MB)

const pluginConfig = {
    name: 'preset2xml',
    alias: ['presetxml', 'preset5mb', 'amxml'],
    category: 'tools',
    description: 'Ambil XML preset Alight Motion 5MB dari link share (opsional beserta media)',
    usage: '.preset2xml <link> [media]',
    example: '.preset2xml https://alightcreative.com/am/share/u/xxx/p/yyy',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 15,
    energi: 1,
    isEnabled: true
}

function extractUrl(text) {
    const match = String(text || '').match(/https?:\/\/[^\s]+/i)
    return match ? match[0] : null
}

function validLink(u) {
    try {
        const x = new URL(u)
        return x.protocol === 'https:' &&
            (x.hostname === 'alightcreative.com' || x.hostname.endsWith('.alightcreative.com')) &&
            x.pathname.includes('/share/')
    } catch { return false }
}

function fmtSize(b) {
    b = Number(b) || 0
    if (b < 1024) return b + ' B'
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB'
    return (b / 1048576).toFixed(1) + ' MB'
}

async function handler(m, { sock }) {
    const raw = String(m.text || m.args?.join(' ') || '')
    const url = extractUrl(raw) || extractUrl(m.quoted?.text)
    const withMedia = /\bmedia\b/i.test(raw.replace(url || '', ''))

    if (!url) {
        return m.reply(
            `⚠️ *ᴄᴀʀᴀ ᴘᴀᴋᴀɪ*\n\n` +
            `> \`${m.prefix}${m.command} <link preset>\`\n` +
            `> \`${m.prefix}${m.command} <link preset> media\` (kirim gambar/video/audio juga)\n\n` +
            `*Contoh:* ${m.prefix}${m.command} https://alightcreative.com/am/share/u/xxx/p/yyy`
        )
    }
    if (!validLink(url)) {
        return m.reply(`❌ Link harus berupa link share Alight Motion (alightcreative.com/am/share/...).`)
    }

    await m.reply(`🕕 *ᴍᴇɴɢᴀᴍʙɪʟ ᴘʀᴇsᴇᴛ...*`)

    try {
        const res = await fetch(API + encodeURIComponent(url), {
            signal: AbortSignal.timeout(60000)
        })
        const data = await res.json().catch(() => null)
        if (!res.ok || !data?.status || !data.result) {
            return m.reply(`❌ ${data?.error || 'Preset tidak ditemukan. Pastikan link valid dan tidak private.'}`)
        }

        const xmlFiles = data.result.xml || []
        const media = (data.result.media || []).filter(f => f.name !== 'manifest.txt')
        if (!xmlFiles.length) return m.reply(`❌ Tidak ada file XML di paket ini.`)

        const title = data.result.title || 'Preset'
        const totalMedia = media.reduce((s, f) => s + (Number(f.size) || 0), 0)

        // Kirim XML
        for (const f of xmlFiles) {
            await sock.sendMessage(m.chat, {
                document: { url: f.url },
                fileName: f.name,
                mimetype: 'application/xml',
                caption:
                    `📄 *ᴘʀᴇsᴇᴛ ᴋᴇ xᴍʟ*\n\n` +
                    `> *Judul:* ${title}\n` +
                    `> *XML:* ${fmtSize(f.size)}\n` +
                    `> *Media:* ${media.length} file (${fmtSize(totalMedia)})` +
                    (media.length && !withMedia ? `\n\n_Tambah kata *media* di akhir untuk ikut kirim media._` : '')
            }, { quoted: m })
        }

        // Kirim media bila diminta
        if (withMedia && media.length) {
            if (totalMedia > MAX_MEDIA) {
                await m.reply(`⚠️ Total media ${fmtSize(totalMedia)} melebihi batas ${fmtSize(MAX_MEDIA)}. Media tidak dikirim.`)
            } else {
                for (const f of media) {
                    await sock.sendMessage(m.chat, {
                        document: { url: f.url },
                        fileName: f.name,
                        mimetype: f.mime || 'application/octet-stream'
                    }, { quoted: m })
                }
            }
        }

        m.react('✅')
    } catch (err) {
        console.error('[preset2xml] gagal:', err)
        return m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }