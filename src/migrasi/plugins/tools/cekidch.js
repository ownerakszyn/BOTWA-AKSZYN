import config from '../../adapters/config.js'
import te from '../../compat/lib/error.js'

// Gambar default (aset "bot" di config.js, host cdn.bot.invalid)
const DEFAULT_IMG = 'https://cdn.bot.invalid/D3tx-RvMzG.jpg'

// Cache sementara (hilang saat bot restart): jid channel -> foto & info dari link
const channelCache = new Map()

const pluginConfig = {
    name: 'cekidch',
    alias: ['idch', 'channelid', 'infoch', 'channelinfo'],
    category: 'tools',
    description: 'Cek ID dan info lengkap channel dari link',
    usage: '.cekidch <link channel>',
    example: '.cekidch https://whatsapp.com/channel/000000000000000000',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}


function formatDate(timestamp) {
    if (!timestamp) return '—'
    const d = new Date(typeof timestamp === 'number' && timestamp < 1e12 ? timestamp * 1000 : timestamp)
    const pad = n => String(n).padStart(2, '0')
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatSubs(count) {
    if (!count || count === 0) return '0'
    if (count >= 1_000_000) return (count / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
    if (count >= 1_000) return (count / 1_000).toFixed(1).replace(/\.0$/, '') + 'K'
    return String(count)
}

// Batasi waktu tunggu supaya satu panggilan yang menggantung tidak bikin command lama
const withTimeout = (promise, ms) =>
    Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])

const decodeHtml = s => String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

const truncate = (str, max) => {
    const chars = Array.from(str)
    return chars.length > max ? chars.slice(0, max).join('') + '...' : str
}

// Fallback: ambil info publik dari halaman channel (tanpa MEX/Argo)
async function scrapeChannel(url) {
    const code = url.match(/channel\/([^/?#\s]+)/i)?.[1]
    if (!code) return null
    const res = await fetch(`https://whatsapp.com/channel/${code}`, {
        headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' },
        signal: AbortSignal.timeout(8000)
    })
    if (!res.ok) return null
    const html = await res.text()
    const og = p => decodeHtml(html.match(new RegExp(`<meta[^>]+property=["']og:${p}["'][^>]+content=["']([^"']*)["']`, 'i'))?.[1])
    const name = og('title')
    if (!name) return null
    const rawDesc = og('description')
    const followers = rawDesc.match(/([\d.,]+\s*[KMkm]?)\s*(?:followers|pengikut)/i)?.[1]
    // buang awalan "Channel • 1.9K followers • "
    const desc = rawDesc.replace(/^\s*(?:Channel|Saluran)\s*[•·]\s*[\d.,]+\s*[KMkm]?\s*(?:followers|pengikut)\s*[•·]?\s*/i, '')
    return { id: null, name, description: desc, followersText: followers, preview: og('image'), fallback: true }
}

async function getChannelInfo(sock, url) {
    try {
        return await sock.cekIDSaluran(url)
    } catch (err) {
        // WhatsApp pindah ke format Argo -> library belum support
        if (/argo|wire type|xwa2_newsletter/i.test(err?.message || '')) {
            console.warn('[CekIdCh] MEX Argo belum didukung library, pakai fallback scrape')
            return await scrapeChannel(url)
        }
        throw err
    }
}

// Ambil newsletterJid dari pesan channel yang di-forward (tanpa MEX/Argo)
function findForwardedNewsletter(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 6) return null
    const info = obj.forwardedNewsletterMessageInfo
    if (info?.newsletterJid) return info
    for (const key of Object.keys(obj)) {
        if (key === 'jpegThumbnail' || key === 'mediaKey') continue
        const found = findForwardedNewsletter(obj[key], depth + 1)
        if (found) return found
    }
    return null
}

async function handler(m, { sock }) {
    const text = m.text?.trim()
    // contextInfo sering dibuang dari quotedMessage, jadi ambil pesan aslinya dari store bot
    let fwd = findForwardedNewsletter(m.quoted?.message)
    if (!fwd && m.quoted?.id) {
        try {
            const original = await sock.store?.loadMessage(m.chat, m.quoted.id)
            fwd = findForwardedNewsletter(original?.message)
        } catch {}
    }

    if (!text && !fwd && m.quoted) {
        return m.reply(
            `── . ──\n\n` +
            `> Pesan yang di-reply bukan forward dari channel, atau sudah tidak ada di cache bot.\n` +
            `> Forward ulang pesan channel-nya, lalu reply \`${m.prefix}cekidch\``
        )
    }

    if (!text && !fwd) {
        return m.reply(
            `── . 𝗖𝗘𝗞 𝗜𝗗 𝗖𝗛𝗔𝗡𝗡𝗘𝗟 . ── 𝜗ৎ\n\n` +
            `> Masukkan link channel WhatsApp\n` +
            `> \`${m.prefix}cekidch https://whatsapp.com/channel/000000000000000000\`\n\n` +
            `> Atau reply pesan channel yang di-forward dengan \`${m.prefix}cekidch\``
        )
    }

    if (text && !text.includes('https://whatsapp.com/channel/')) {
        return m.reply(`── . ──\n\n> Link channel tidak valid .•`)
    }

    m.react('🕕')

    try {
        let metadata = null
        if (text) {
            try { metadata = await withTimeout(getChannelInfo(sock, text), 12000) } catch (e) { if (!fwd) throw e }
        }

        // Lengkapi / ganti dengan data dari pesan channel yang di-forward
        if (fwd) {
            metadata = {
                ...(metadata || {}),
                id: metadata?.id || fwd.newsletterJid,
                name: metadata?.name || fwd.newsletterName,
                fallback: metadata ? metadata.fallback : true
            }
        }

        // Jalur forward: coba ambil info lengkap + foto channel berdasarkan JID (paralel, maks 4 detik)
        if (fwd && !metadata.preview && channelCache.has(metadata.id)) {
            metadata = { ...metadata, ...channelCache.get(metadata.id) }
        }
        if (fwd && !metadata.preview) {
            const jid = metadata.id
            const [full, pp] = await Promise.all([
                withTimeout(sock.newsletterMetadata('jid', jid), 4000).catch(() => null),
                withTimeout(sock.profilePictureUrl(jid, 'image'), 4000).catch(() => null)
            ])
            if (full?.id) {
                metadata = {
                    ...metadata,
                    name: full.name || metadata.name,
                    description: full.description || metadata.description,
                    subscribers: full.subscribers ?? metadata.subscribers,
                    verification: full.verification ?? metadata.verification,
                    creation_time: full.creation_time ?? metadata.creation_time,
                    preview: full.preview || full.picture || metadata.preview,
                    fallback: false
                }
            }
            if (!metadata.preview && pp) metadata.preview = pp
        }

        if (!metadata?.id && !metadata?.name) {
            m.react('✘')
            return m.reply(`── . ──\n\n> Channel tidak ditemukan .•`)
        }

        // Simpan foto/info dari link supaya reply-forward berikutnya bisa pakai
        if (metadata.id && text && metadata.preview) {
            channelCache.set(metadata.id, {
                name: metadata.name,
                description: metadata.description,
                followersText: metadata.followersText,
                subscribers: metadata.subscribers,
                verification: metadata.verification,
                creation_time: metadata.creation_time,
                preview: metadata.preview,
                fallback: metadata.fallback
            })
        }

        const chName = metadata.name || 'Unknown'
        const chId = metadata.id || null
        const chSubs = metadata.followersText ?? (metadata.fallback ? '—' : formatSubs(metadata.subscribers ?? metadata.subscribers_count ?? 0))
        const chDesc = metadata.description || '—'
        const chVerified = metadata.verification === 'VERIFIED' ? '✓ Verified' : (metadata.fallback ? '—' : 'Unverified')
        const chCreated = metadata.fallback ? '—' : formatDate(metadata.creation_time)
        const hasPic = metadata.preview && metadata.preview !== 'https://mmg.whatsapp.net'
        const chPic = hasPic ? metadata.preview : DEFAULT_IMG

        const descPreview = truncate(chDesc, 120)

        const infoText =
            `── . 𝗖𝗛𝗔𝗡𝗡𝗘𝗟 𝗜𝗡𝗙𝗢 . ──\n\n` +
            `〔 *${chName}* 〕---⬣\n` +
            `│   ɴᴀᴍᴀ       : *${chName}*\n` +
            `│   ɪᴅ            : ${chId ? `\`${chId}\`` : '_tidak tersedia_'}\n` +
            `│   sᴜʙsᴄʀɪʙᴇʀ : *${chSubs}*\n` +
            `│   sᴛᴀᴛᴜs     : *${chVerified}*\n` +
            `│   ᴅɪʙᴜᴀᴛ      : *${chCreated}*\n` +
            `│   ᴅᴇsᴋʀɪᴘsɪ  : ${descPreview}\n` +
            `⬣` +
            ((metadata.fallback && !chId)
                ? `\n\n> ⚠︎ ID tidak tersedia. Reply pesan channel yang di-forward dengan \`${m.prefix}cekidch\` untuk dapat ID.`
                : '')

        const buttons = []
        if (chId) {
            buttons.push({
                name: 'cta_copy',
                buttonParamsJson: JSON.stringify({ display_text: ' Copy ID Channel', copy_code: chId })
            })
        }
        if (text) {
            buttons.push({
                name: 'cta_url',
                buttonParamsJson: JSON.stringify({ display_text: ' Buka Channel', url: text })
            })
        }

        const sendOpts = { buttons, footer: `© ${config.bot?.name || 'Bot-Bot'}` }
        try {
            await sock.sendButton(m.chat, chPic || null, infoText, m, sendOpts)
        } catch (imgErr) {
            // gambar gagal diunduh -> kirim tanpa gambar
            console.warn('[CekIdCh] kirim dengan gambar gagal:', imgErr.message)
            await sock.sendButton(m.chat, null, infoText, m, sendOpts)
        }

        m.react('✅')

    } catch (error) {
        console.error('[CekIdCh] Error:', error.message)
        m.react('☢')
        m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }