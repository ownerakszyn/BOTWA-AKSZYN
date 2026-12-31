import fs from 'fs'
import { setAssetFromInput } from '../../compat/lib/uploader.js'
import path from 'path'
import te from '../../compat/lib/error.js'
const pluginConfig = {
    name: 'ganti-bot-v9.jpg',
    alias: ['gantibotv9', 'setbotv9'],
    category: 'owner',
    description: 'Ganti gambar bot-v9.jpg (thumbnail welcome)',
    usage: '.ganti-bot-v9.jpg (reply/kirim gambar)',
    example: '.ganti-bot-welcome.jpg',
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
    
    if (!isImage) {
        return m.reply(`🖼️ *ɢᴀɴᴛɪ ᴄʟᴏᴜᴅ-ᴠ9.ᴊᴘɢ*\n\n> Kirim/reply gambar untuk mengganti\n> File: assets/images/bot-v9.jpg`)
    }
    
    try {
        let buffer
        if (m.quoted && m.quoted.isMedia) {
            buffer = await m.quoted.download()
        } else if (m.isMedia) {
            buffer = await m.download()
        }
        
        if (!buffer) {
            return m.reply(`❌ Gagal mendownload gambar`)
        }
        
        const newUrl = await setAssetFromInput('bot-v9', { buffer, filename: 'bot-v9.jpg' })
        
        m.reply(`✅ *ʙᴇʀʜᴀsɪʟ*\n\n> Gambar bot-v9.jpg telah diganti`)
        
    } catch (error) {
        await m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }