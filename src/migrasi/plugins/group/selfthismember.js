import { getDatabase } from '../../compat/lib/database.js'

const pluginConfig = {
    name: 'selfthismember',
    alias: ['selfmember', 'adminonlythisgc', 'onlyadmingc'],
    category: 'group',
    description: 'Bot hanya merespon admin di grup ini saja (grup lain tidak terpengaruh)',
    usage: '.selfthismember on/off',
    example: '.selfthismember on',
    isOwner: false,
    isPremium: false,
    isGroup: true,
    isPrivate: false,
    cooldown: 3,
    energi: 0,
    isEnabled: true
}

async function handler(m) {
    if (!m.isOwner && !m.isAdmin) {
        return m.reply('❌ Hanya admin grup atau owner yang bisa mengatur ini!')
    }

    const db = getDatabase()
    const list = db.setting('adminOnlyGroups') || []
    const active = list.includes(m.chat)
    const arg = (m.args?.[0] || '').toLowerCase()

    if (!arg || arg === 'status') {
        return m.reply(
            `🔒 *sᴇʟꜰᴛʜɪsᴍᴇᴍʙᴇʀ*\n\n` +
            `> Status grup ini: ${active ? '✅ Aktif (khusus admin)' : '❌ Nonaktif'}\n\n` +
            `*Penggunaan:*\n` +
            `> \`${m.prefix}selfthismember on\`\n` +
            `> \`${m.prefix}selfthismember off\`\n\n` +
            `_Hanya berlaku di grup ini, grup lain tidak terpengaruh._`
        )
    }

    if (arg === 'on') {
        if (active) return m.reply('⚠️ Mode khusus admin sudah aktif di grup ini.')
        db.setting('adminOnlyGroups', [...list, m.chat])
        await m.react('🔒')
        return m.reply(
            '🔒 *ᴍᴏᴅᴇ ᴋʜᴜsᴜs ᴀᴅᴍɪɴ ᴀᴋᴛɪꜰ*\n\n' +
            '╭⬡「 📋 *ᴀᴋsᴇs ᴅɪ ɢʀᴜᴘ ɪɴɪ*\n' +
            '┃ ✅ Admin grup\n' +
            '┃ ✅ Owner bot\n' +
            '┃ ❌ Member biasa\n' +
            '⬡\n\n' +
            `> Grup lain tidak terpengaruh.\n` +
            `> Matikan dengan \`${m.prefix}selfthismember off\``
        )
    }

    if (arg === 'off') {
        if (!active) return m.reply('⚠️ Mode khusus admin memang belum aktif di grup ini.')
        db.setting('adminOnlyGroups', list.filter((id) => id !== m.chat))
        await m.react('🔓')
        return m.reply('🔓 *ᴍᴏᴅᴇ ᴋʜᴜsᴜs ᴀᴅᴍɪɴ ɴᴏɴᴀᴋᴛɪꜰ*\n\n> Bot kembali merespon semua member di grup ini.')
    }

    return m.reply(`❌ Argumen tidak valid. Gunakan: \`${m.prefix}selfthismember on\` atau \`off\``)
}

export { pluginConfig as config, handler }
