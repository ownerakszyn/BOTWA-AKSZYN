import fs from 'fs'
import { setAssetFromInput } from '../../compat/lib/uploader.js'
import path from 'path'
import te from '../../compat/lib/error.js'
import { resolveMediaOrLink, hasLinkInput } from '../../compat/lib/media-input.js'
const pluginConfig = {
    name: 'ganti-bot-rules.jpg',
    alias: ['gantirules', 'setbotrules'],
    category: 'owner',
    description: 'Ganti gambar bot-rules.jpg (thumbnail rules)',
    usage: '.ganti-bot-rules.jpg (reply/kirim gambar) atau .ganti-bot-rules.jpg <url>',
    example: '.ganti-bot-rules.jpg https://contoh.com/gambar.jpg',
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
        return m.reply(`🖼️ *ɢᴀɴᴛɪ ᴄʟᴏᴜᴅ-ʀᴜʟᴇs.ᴊᴘɢ*\n\n> Kirim/reply gambar untuk mengganti\n> atau kirim link: ${m.prefix}${m.command} <url>\n> File: assets/images/bot-rules.jpg`)
    }

    try {
        const { buffer, isLink, linkUrl } = await resolveMediaOrLink(m)

        if (!buffer) {
            return m.reply(`❌ Gagal mendownload gambar${isLink ? ' dari link' : ''}`)
        }

        const newUrl = await setAssetFromInput('bot-rules', { buffer, linkUrl, filename: 'bot-rules.jpg' })

        m.reply(`✅ *ʙᴇʀʜᴀsɪʟ*\n\n> Gambar bot-rules.jpg telah diganti${isLink ? `\n> Sumber: link (${linkUrl})` : ''}`)

    } catch (error) {
        await m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }