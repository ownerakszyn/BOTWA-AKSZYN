import fs from 'fs'
import { setAssetFromInput } from '../../compat/lib/uploader.js'
import path from 'path'
import te from '../../compat/lib/error.js'
import { resolveMediaOrLink, hasLinkInput } from '../../compat/lib/media-input.js'
const pluginConfig = {
    name: 'ganti-bot-winner.jpg',
    alias: ['gantibotwinner', 'setbotwinner'],
    category: 'owner',
    description: 'Ganti gambar bot-winner.jpg (thumbnail game winner)',
    usage: '.ganti-bot-winner.jpg (reply/kirim gambar) atau .ganti-bot-winner.jpg <url>',
    example: '.ganti-bot-winner.jpg https://contoh.com/gambar.jpg',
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
        return m.reply(`🏆 *ɢᴀɴᴛɪ ᴄʟᴏᴜᴅ-ᴡɪɴɴᴇʀ.ᴊᴘɢ*\n\n> Kirim/reply gambar untuk mengganti\n> atau kirim link: ${m.prefix}${m.command} <url>\n> File: assets/images/bot-winner.jpg`)
    }

    try {
        const { buffer, isLink, linkUrl } = await resolveMediaOrLink(m)

        if (!buffer) {
            return m.reply(`❌ Gagal mendownload gambar${isLink ? ' dari link' : ''}`)
        }

        const newUrl = await setAssetFromInput('bot-winner', { buffer, linkUrl, filename: 'bot-winner.jpg' })

        m.reply(`✅ *ʙᴇʀʜᴀsɪʟ*\n\n> Gambar bot-winner.jpg telah diganti${isLink ? `\n> Sumber: link (${linkUrl})` : ''}`)

    } catch (error) {
        await m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }