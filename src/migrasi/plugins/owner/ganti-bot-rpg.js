import fs from 'fs'
import { setAssetFromInput } from '../../compat/lib/uploader.js'
import path from 'path'
import te from '../../compat/lib/error.js'
const pluginConfig = {
    name: 'ganti-bot-rpg.jpg',
    alias: ['gantirpg', 'setbotrpg'],
    category: 'owner',
    description: 'Ganti gambar bot-rpg.jpg (thumbnail rpg)',
    usage: '.ganti-bot-rpg.jpg (reply/kirim gambar)',
    example: '.ganti-bot-rpg.jpg',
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
        return m.reply(`🖼️ *ɢᴀɴᴛɪ ᴄʟᴏᴜᴅ-ʀᴘɢ.ᴊᴘɢ*\n\n> Kirim/reply gambar untuk mengganti\n> File: assets/images/bot-rpg.jpg`)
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
        
        const newUrl = await setAssetFromInput('bot-rpg', { buffer, filename: 'bot-rpg.jpg' })
        
        m.reply(`✅ *ʙᴇʀʜᴀsɪʟ*\n\n> Gambar bot-rpg.jpg telah diganti`)
        
    } catch (error) {
        await m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }