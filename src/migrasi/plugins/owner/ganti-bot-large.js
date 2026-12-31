import fs from 'fs'
import { setAssetFromInput } from '../../compat/lib/uploader.js'
import path from 'path'
import config from '../../adapters/config.js'
import te from '../../compat/lib/error.js'
import { resolveMediaOrLink, hasLinkInput } from '../../compat/lib/media-input.js'
const pluginConfig = {
    name: 'bot-large',
    alias: ['setbotlarge', 'gantibotlarge'],
    category: 'owner',
    description: 'Preset: Ganti gambar bot.jpg, serta bot-v7 hingga bot-v11.jpg sekaligus',
    usage: '.bot-large (reply/kirim gambar) atau .bot-large <url>',
    example: '.bot-large https://contoh.com/gambar.jpg',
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
        return m.reply(`🖼️ *ᴄʟᴏᴜᴅ ʟᴀʀɢᴇ ᴘʀᴇsᴇᴛ*\n\n> Kirim/reply gambar untuk mengganti kumpulan foto besar (bot.jpg, bot-v7.jpg s/d bot-v11.jpg) sekaligus.\n> atau kirim link: ${m.prefix}${m.command} <url>\n> Pastikan rasio gambar sesuai dengan yang diinginkan.`)
    }

    await m.react('🕕')

    try {
        const { buffer, isLink, linkUrl } = await resolveMediaOrLink(m)

        if (!buffer) {
            await m.react('❌')
            return m.reply(`❌ Gagal mendownload gambar${isLink ? ' dari link' : ''}`)
        }

        const targetKeys = ['bot', 'bot-v7', 'bot-v8', 'bot-v9', 'bot-v11']
        const targetImages = targetKeys

        const newUrl = await setAssetFromInput(targetKeys[0], { buffer, linkUrl, filename: 'bot.jpg' })
        for (const k of targetKeys.slice(1)) {
            await setAssetFromInput(k, { linkUrl: config.assets?.[targetKeys[0]] || newUrl })
        }

        await m.react('✅')
        m.reply(`✅ *ʙᴇʀʜᴀsɪʟ*\n\n> Gambar bundle *bot-large* berhasil diganti secara massal.\n> Mencakup: ${targetImages.join(', ')}\n> Sudah aktif tanpa restart.\n> Link: ${newUrl}${isLink ? `\n> Sumber: link (${linkUrl})` : ''}`)

    } catch (error) {
        await m.react('☢')
        await m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }
