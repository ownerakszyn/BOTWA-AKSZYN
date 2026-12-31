/**
 * AUVALYS POSTER MAKER
 * API    : Snowping
 * Upload : Uguu.se
 * Format : ESM (pluginConfig + handler)
 */

const pluginConfig = {
    name: 'auvalys',
    alias: ['sposter'],
    category: 'maker',
    description: 'Buat poster Auvalys dari foto + daftar lagu',
    usage: '.auvalys Lagu 1 | Lagu 2',
    example: '.auvalys Lagu 1 | Lagu 2',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 10,
    energi: 1,
    isEnabled: true
}

async function handler(m, { sock }) {
    const react = async (emoji) => {
        try {
            if (typeof m.react === 'function') return await m.react(emoji)
            await sock.sendMessage(m.chat, { react: { text: emoji, key: m.key } })
        } catch {}
    }

    try {
        // Judul lagu dipisah "|"
        const text = m.text || (Array.isArray(m.args) ? m.args.join(' ') : '') || ''
        const songs = text.split('|').map(v => v.trim()).filter(Boolean)

        if (!songs.length) {
            return m.reply(
                `📌 *CARA PAKAI*\n\n` +
                `Kirim foto dengan caption, atau reply foto dengan:\n` +
                `> ${pluginConfig.usage}\n\n` +
                `Maksimal 5 lagu, pisahkan dengan |`
            )
        }

        if (songs.length > 5) {
            return m.reply('❌ Maksimal hanya 5 lagu ya!')
        }

        // Ambil foto dari pesan sendiri (caption) atau pesan yang di-reply
        // m.quoted bot ini tidak punya .mimetype/.msg, jadi cek lewat isImage/type
        const isImage = (t) =>
            !!t && (
                t.isImage === true ||
                t.type === 'imageMessage' ||
                /^image\//i.test((t.msg || t).mimetype || '')
            )
        const target = isImage(m) ? m : (isImage(m.quoted) ? m.quoted : null)

        if (!target) {
            return m.reply('❌ Kirim foto dengan caption perintah, atau reply foto terlebih dahulu!')
        }

        const buffer = await target.download()
        if (!buffer || !buffer.length) {
            throw new Error('Gagal mengunduh gambar dari WhatsApp.')
        }

        await react('⏳')

        // API butuh URL, jadi foto diunggah otomatis di balik layar
        const imageUrl = await uploadUguu(buffer, 'auvalys-poster.jpg')

        const api = new URL('https://api.snowping.cfd/api/maker/auvalys-poster')
        api.searchParams.set('image', imageUrl)
        api.searchParams.set('songs', songs.join('|'))
        api.searchParams.set('mode', 'behind')

        const response = await fetch(api, {
            method: 'GET',
            signal: AbortSignal.timeout(180000)
        })
        if (!response.ok) throw new Error(`API error: HTTP ${response.status}`)

        const json = await response.json()
        if (json.status !== 200 || !json.result?.url) {
            throw new Error(json.message || 'API tidak berhasil membuat poster.')
        }

        const result = await fetch(json.result.url, {
            signal: AbortSignal.timeout(120000)
        })
        if (!result.ok) throw new Error('Gagal mengambil hasil poster.')

        const poster = Buffer.from(await result.arrayBuffer())
        if (!poster.length) throw new Error('Hasil poster kosong.')

        await sock.sendMessage(m.chat, {
            image: poster,
            caption:
                `❀ *AUVALYS POSTER* ❀\n\n` +
                `🎵 *Songs:*\n` +
                songs.map((s, i) => `${i + 1}. ${s}`).join('\n') +
                `\n\n📦 Size: ${json.result.size || 'Unknown'}\n` 
        }, { quoted: m })

        await react('✨')
    } catch (error) {
        console.error('Auvalys Plugin Error:', error)
        await react('❌')
        await m.reply('❌ *GAGAL*\n\n> ' + error.message)
    }
}

// Uploader Uguu.se
async function uploadUguu(buffer, filename = 'image.jpg') {
    const form = new FormData()
    form.append('files[]', new Blob([buffer], { type: 'image/jpeg' }), filename)

    const response = await fetch('https://uguu.se/upload', {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(120000)
    })
    if (!response.ok) throw new Error(`Uguu upload error: HTTP ${response.status}`)

    const json = await response.json()
    const url = json.files?.[0]?.url || json.files?.[0]?.url_full || json.url

    if (!url || !/^https?:\/\//i.test(url)) {
        throw new Error('Uguu gagal memberikan URL gambar.')
    }
    return url
}

export { pluginConfig as config, handler }