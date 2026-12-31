import te from '../../compat/lib/error.js'

const API = 'https://api.bot.invalid/downloader/soundcloud?url='
const MAX_PLAYLIST_SEND = 5 // maksimal track yang dikirim dari playlist

const pluginConfig = {
    name: 'soundcloud',
    alias: ['scdl', 'sc'],
    category: 'downloader',
    description: 'Download lagu dari link SoundCloud (track / playlist)',
    usage: '.soundcloud <link>',
    example: '.soundcloud https://soundcloud.com/artist/track',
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

function fmtDur(sec) {
    sec = Number(sec) || 0
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

function fmtNum(n) {
    n = Number(n)
    if (!n) return '-'
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K'
    return String(n)
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
const MAX_BYTES = 60 * 1024 * 1024

// Unduh stream HLS (.m3u8) langsung di Node lalu gabungkan segmennya (tanpa ffmpeg)
async function hlsDownload(url) {
    const get = (u) => fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) })

    const pl = await get(url)
    if (!pl.ok) throw new Error(`playlist HTTP ${pl.status}`)
    const text = await pl.text()
    if (/#EXT-X-KEY:(?!METHOD=NONE)/i.test(text)) throw new Error('stream terenkripsi')

    const base = pl.url || url
    const mapMatch = text.match(/#EXT-X-MAP:[^\n]*URI="([^"]+)"/i)
    const segs = text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => new URL(l, base).href)
    if (!segs.length) throw new Error('playlist kosong')

    const urls = mapMatch ? [new URL(mapMatch[1], base).href, ...segs] : segs
    const parts = new Array(urls.length)
    let next = 0, total = 0

    async function worker() {
        while (next < urls.length) {
            const i = next++
            const r = await get(urls[i])
            if (!r.ok) throw new Error(`segmen ${i} HTTP ${r.status}`)
            parts[i] = Buffer.from(await r.arrayBuffer())
            total += parts[i].length
            if (total > MAX_BYTES) throw new Error('file terlalu besar')
        }
    }
    await Promise.all(Array.from({ length: 5 }, worker))

    // Segmen mp4/aac (ada EXT-X-MAP) jadi m4a; selain itu mp3
    return mapMatch
        ? { buffer: Buffer.concat(parts), mime: 'audio/mp4', ext: 'm4a' }
        : { buffer: Buffer.concat(parts), mime: 'audio/mpeg', ext: 'mp3' }
}

const safeName = (s) => String(s || 'soundcloud').replace(/[\\/:*?"<>|]/g, '').slice(0, 80)

async function sendTrack(sock, m, t) {
    const link = t.download || t.stream
    const caption =
        `🎧 *sᴏᴜɴᴅᴄʟᴏᴜᴅ*\n\n` +
        `> *Judul:* ${t.title || '-'}\n` +
        `> *Artis:* ${t.artist || '-'}\n` +
        `> *Durasi:* ${fmtDur(t.duration_sec)}\n` +
        `> *Putar:* ${fmtNum(t.playback_count)} · *Suka:* ${fmtNum(t.likes_count)}` +
        (t.genre ? `\n> *Genre:* ${t.genre}` : '')

    if (t.artwork_url) {
        await sock.sendMessage(m.chat, { image: { url: t.artwork_url }, caption }, { quoted: m })
    } else {
        await m.reply(caption)
    }

    if (!link) return m.reply(`⚠️ Link audio untuk *${t.title}* tidak tersedia.`)

    const base = safeName(`${t.artist || ''} - ${t.title || ''}`)
    let audio = { url: link }, mime = 'audio/mpeg', ext = 'mp3'

    // Stream HLS (.m3u8) tidak bisa dikirim langsung: unduh & gabungkan segmennya dulu
    if (/\.m3u8/i.test(link)) {
        try {
            const r = await hlsDownload(link)
            audio = r.buffer; mime = r.mime; ext = r.ext
        } catch (e) {
            console.error('[soundcloud] unduh HLS gagal:', e)
            return m.reply(`⚠️ Gagal mengunduh stream *${t.title}*.\n> ${String(e.message).slice(0, 120)}`)
        }
    }

    await sock.sendMessage(m.chat, { audio, mimetype: mime, fileName: `${base}.${ext}` }, { quoted: m })
}

async function handler(m, { sock }) {
    const url = extractUrl(m.text || m.args?.join(' ')) || extractUrl(m.quoted?.text)

    if (!url) {
        return m.reply(
            `⚠️ *ᴄᴀʀᴀ ᴘᴀᴋᴀɪ*\n\n` +
            `> \`${m.prefix}${m.command} <link soundcloud>\`\n\n` +
            `*Contoh:* ${m.prefix}${m.command} https://soundcloud.com/artist/track`
        )
    }

    await m.reply(`🕕 *ᴍᴇɴɢᴀᴍʙɪʟ ʟᴀɢᴜ...*`)

    try {
        const res = await fetch(API + encodeURIComponent(url), {
            signal: AbortSignal.timeout(90000)
        })
        const data = await res.json().catch(() => null)

        if (!res.ok || !data?.status || !data.result) {
            return m.reply(`❌ ${data?.error || 'Lagu tidak ditemukan. Pastikan link valid dan tidak private.'}`)
        }

        const r = data.result

        if (r.kind === 'track') {
            await sendTrack(sock, m, r)
        } else if (Array.isArray(r.tracks) && r.tracks.length) {
            const list = r.tracks
                .map((t, i) => `${i + 1}. ${t.title} — ${t.artist || '-'} (${fmtDur(t.duration_sec)})`)
                .join('\n')
            await m.reply(
                `📀 *${r.title || 'Playlist'}*\n` +
                `> *Pemilik:* ${r.user || '-'}\n` +
                `> *Jumlah:* ${r.track_count || r.tracks.length} lagu\n\n${list}\n\n` +
                `_Mengirim ${Math.min(r.tracks.length, MAX_PLAYLIST_SEND)} lagu pertama..._`
            )
            for (const t of r.tracks.slice(0, MAX_PLAYLIST_SEND)) {
                try { await sendTrack(sock, m, t) } catch (e) { console.error('[soundcloud] gagal kirim track:', e) }
            }
        } else {
            return m.reply(`❌ Tidak ada lagu yang bisa diambil dari link tersebut.`)
        }

        m.react('✅')
    } catch (err) {
        console.error('[soundcloud] gagal:', err)
        return m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }