import { getDatabase } from '../../compat/lib/database.js'
const pluginConfig = {
    name: ['autodl', 'autodownload'],
    alias: [],
    category: 'group',
    description: 'Toggle auto download link sosmed',
    usage: '.autodl on/off | .autodl card on/off',
    example: '.autodl on',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    isAdmin: true,
    isBotAdmin: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}

function handler(m, { sock }) {
    const db = getDatabase()
    const args = m.args[0]?.toLowerCase()
    const sub = m.args[1]?.toLowerCase()

    const groupData = db.getGroup(m.chat)
    const current = groupData?.autodl || false
    const card = groupData?.autodlCard !== false // default aktif

    const platforms =
        `> TikTok, Instagram, Facebook\n` +
        `> YouTube, Twitter/X, Threads\n` +
        `> Pinterest, CapCut, Reddit`

    if (!args || args === 'status') {
        return m.reply(
            `🔗 *ᴀᴜᴛᴏ ᴅᴏᴡɴʟᴏᴀᴅ*\n\n` +
            `> Status: ${current ? '✅ Aktif' : '❌ Nonaktif'}\n` +
            `> Kartu progress: ${card ? '✅ Aktif' : '❌ Nonaktif'}\n\n` +
            `*Platform Support:*\n` +
            `${platforms}\n\n` +
            `*Penggunaan:*\n` +
            `> \`${m.prefix}autodl on\` - Aktifkan\n` +
            `> \`${m.prefix}autodl off\` - Nonaktifkan\n` +
            `> \`${m.prefix}autodl card on/off\` - Kartu progress & steps\n\n` +
            `_Tanpa autodl pun, \`${m.prefix}aiv2 <link>\` di grup tetap mengunduh otomatis._`
        )
    }

    if (args === 'on') {
        db.setGroup(m.chat, { ...groupData, autodl: true })
        m.react('✅')
        return m.reply(
            `✅ *ᴀᴜᴛᴏ ᴅᴏᴡɴʟᴏᴀᴅ ᴀᴋᴛɪꜰ*\n\n` +
            `> Kirim link sosmed dan bot akan auto download!\n` +
            `> Kartu progress: ${card ? 'aktif' : 'nonaktif'}\n\n` +
            `*Support:*\n${platforms}`
        )
    }

    if (args === 'off') {
        db.setGroup(m.chat, { ...groupData, autodl: false })
        m.react('❌')
        return m.reply(`❌ *ᴀᴜᴛᴏ ᴅᴏᴡɴʟᴏᴀᴅ ɴᴏɴᴀᴋᴛɪꜰ*`)
    }

    if (args === 'card' || args === 'kartu') {
        if (sub !== 'on' && sub !== 'off') {
            return m.reply(
                `🧾 *ᴋᴀʀᴛᴜ ᴘʀᴏɢʀᴇss*\n\n` +
                `> Status: ${card ? '✅ Aktif' : '❌ Nonaktif'}\n\n` +
                `> \`${m.prefix}autodl card on\`\n` +
                `> \`${m.prefix}autodl card off\``
            )
        }
        db.setGroup(m.chat, { ...groupData, autodlCard: sub === 'on' })
        m.react(sub === 'on' ? '✅' : '❌')
        return m.reply(
            sub === 'on'
                ? `✅ Kartu progress & steps *aktif*\n\n> Bot menampilkan proses download di satu kartu.`
                : `❌ Kartu progress & steps *nonaktif*\n\n> Bot hanya memakai reaksi emoji dan langsung kirim media.`
        )
    }

    return m.reply(`❌ *ᴀʀɢᴜᴍᴇɴ ᴛɪᴅᴀᴋ ᴠᴀʟɪᴅ*\n\n> Gunakan: \`on\`, \`off\`, atau \`card on/off\``)
}

export { pluginConfig as config, handler }