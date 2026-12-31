import fs from 'fs'
import path from 'path'
import te from '../../compat/lib/error.js'
import { updateAssetUrl, updateAssetLink } from '../../compat/lib/uploader.js'
import { hasLinkInput } from '../../compat/lib/media-input.js'
const pluginConfig = {
    name: 'ganti-bot.mp4',
    alias: ['gantibotvideo', 'setbotvideo'],
    category: 'owner',
    description: 'Ganti video bot.mp4',
    usage: '.ganti-bot.mp4 (reply/kirim video) atau .ganti-bot.mp4 <url>',
    example: '.ganti-bot.mp4 https://contoh.com/video.mp4',
    isOwner: true,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}

function extractLinkCandidate(m) {
    const argUrl = (m.args?.[0] || '').trim()
    if (/^https?:\/\//i.test(argUrl)) return argUrl
    const quotedText = (m.quoted?.text || m.quoted?.body || m.quoted?.caption || '').trim()
    if (/^https?:\/\//i.test(quotedText)) return quotedText
    return null
}

async function handler(m, { sock }) {
    const isVideo = m.type === 'videoMessage' || (m.quoted && m.quoted.type === 'videoMessage')
    const linkCandidate = extractLinkCandidate(m)

    if (!isVideo && !linkCandidate) {
        return m.reply(`🎬 *ɢᴀɴᴛɪ ᴄʟᴏᴜᴅ.ᴍᴘ4*\n\n> Kirim/reply video untuk mengganti\n> atau kirim link: ${m.prefix}${m.command} <url>\n> File: assets/video/bot.mp4`)
    }

    try {
        let buffer = null
        if (!linkCandidate) {
            if (m.quoted && m.quoted.isMedia) {
                buffer = await m.quoted.download()
            } else if (m.isMedia) {
                buffer = await m.download()
            }
            if (!buffer) {
                return m.reply(`❌ Gagal mendownload video`)
            }
        }

        await m.reply(`⏳ Sedang memproses...`)
        try {
            const newUrl = linkCandidate
                ? await updateAssetLink('bot-mp4', linkCandidate)
                : await updateAssetUrl('bot-mp4', buffer, 'bot.mp4')
            m.reply(`✅ *ʙᴇʀʜᴀsɪʟ*\n\n> File bot.mp4 telah diganti ke URL baru:\n> ${newUrl}\n> Config telah diupdate secara realtime!`)
        } catch (e) {
            m.reply(`❌ Gagal mengupload file: ${e.message}`)
        }
    } catch (error) {
        await m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }
