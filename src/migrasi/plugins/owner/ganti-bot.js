import fs from 'fs'
import { setAssetFromInput } from '../../compat/lib/uploader.js'
import path from 'path'
import te from '../../compat/lib/error.js'
import { resolveMediaOrLink, hasLinkInput } from '../../compat/lib/media-input.js'
const pluginConfig = {
    name: 'ganti-bot.jpg',
    alias: ['gantibot', 'setbot'],
    category: 'owner',
    description: 'Ganti gambar bot.jpg (thumbnail menu)',
    usage: '.ganti-bot.jpg (reply/kirim gambar) atau .ganti-bot.jpg <url>',
    example: '.ganti-bot.jpg https://contoh.com/gambar.jpg',
    isOwner: true,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}

async function handler(m, { sock }) {
    const isImage = m.isImage || (m.quoted && m.quoted.type === 'imageMessage')
    const hasLink = hasLinkInput(m)

    if (!isImage && !hasLink) {
        return m.reply(`🖼️ *ɢᴀɴᴛɪ ᴄʟᴏᴜᴅ.ᴊᴘɢ*\n\n> Kirim/reply gambar untuk mengganti\n> atau kirim link: ${m.prefix}${m.command} <url>\n> File: assets/images/bot.jpg`)
    }

    try {
        const { buffer, isLink, linkUrl } = await resolveMediaOrLink(m)

        if (!buffer) {
            return m.reply(`❌ Gagal mendownload gambar${isLink ? ' dari link' : ''}`)
        }

        const newUrl = await setAssetFromInput('bot', { buffer, linkUrl, filename: 'bot.jpg' })

        m.reply(`✅ *ʙᴇʀʜᴀsɪʟ*\n\n> Gambar bot.jpg telah diganti\n> Sudah aktif tanpa restart\n> Link: ${newUrl}${isLink ? `\n> Sumber: link (${linkUrl})` : ''}`)

    } catch (error) {
        await m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }