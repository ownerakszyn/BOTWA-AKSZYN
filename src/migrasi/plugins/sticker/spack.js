import {
    findAlbumForMessage,
    waitForAlbum,
    downloadAlbumImages,
    getAlbumInfo,
    dropAlbum,
    debugAlbumLookup
} from '../../compat/lib/album-collector.js'

const pluginConfig = {
    name: 'spack',
    alias: ['albumpack', 'albumtopack', 'apack'],
    category: 'sticker',
    description: 'Jadikan album foto (banyak foto sekaligus) satu sticker pack native',
    usage: '.spack namapack|deskripsi',
    example: 'Kirim album foto lalu reply albumnya dengan → .spack Bot Pack|Sticker keren',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 10,
    energi: 2,
    isEnabled: true
}

const MAX_STICKERS = 30

async function handler(m, { sock, config: botConfig, args }) {
    const input = (args || []).join(' ').trim()
    const [packname, description] = input.includes('|')
        ? input.split('|').map((s) => s.trim())
        : [input || null, null]

    // Collector global (dipasang di connection.js) sudah merekam album sejak foto dikirim,
    // jadi album yang dikirim SEBELUM command tetap ketemu.
    const parentId = findAlbumForMessage(m, sock)

    if (!parentId) {
        debugAlbumLookup(m)
        return m.reply(
            `⚠️ *ᴀʟʙᴜᴍ ᴛɪᴅᴀᴋ ᴅɪᴛᴇᴍᴜᴋᴀɴ*\n\n` +
            `> Kirim beberapa foto sekaligus (pilih multi lalu kirim sebagai album).\n` +
            `> Lalu *reply albumnya* dengan command ini, atau ketik langsung setelah album terkirim.\n\n` +
            `*Cara penggunaan:*\n` +
            `> Reply album → \`${m.prefix}spack namapack|deskripsi\``
        )
    }

    await m.react('🕕')

    // tunggu sampai semua foto album masuk
    await waitForAlbum(parentId)
    const info = getAlbumInfo(parentId)
    const items = await downloadAlbumImages(parentId, MAX_STICKERS)

    if (items.length === 0) {
        await m.react('❌')
        return m.reply(
            `⚠️ *ꜰᴏᴛᴏ ᴛɪᴅᴀᴋ ʙɪsᴀ ᴅɪᴀᴍʙɪʟ*\n\n` +
            `> Album ketemu, tapi foto gagal diunduh (mungkin sudah kedaluwarsa).\n` +
            `> Coba kirim ulang albumnya.`
        )
    }

    const finalPackname = packname || botConfig.sticker?.packname || botConfig.bot?.name || 'Bot Album Pack'
    const finalAuthor = botConfig.sticker?.author || botConfig.owner?.name || 'Bot Bot'
    const finalDescription = description || `Sticker pack dari ${items.length} foto album`

    try {
        await sock.sendStickerPack(m.chat, items, m, {
            name: finalPackname,
            packname: finalPackname,
            publisher: finalAuthor,
            author: finalAuthor,
            description: finalDescription,
            emojis: ['🖼️']
        })

        dropAlbum(parentId)
        await m.react('✅')

        const missing = info?.expected && items.length < info.expected
            ? `\n> ⚠️ ${info.expected - items.length} foto tidak terambil.`
            : ''
        await m.reply(`✅ Sticker pack *"${finalPackname}"* berhasil dibuat dari *${items.length}* foto.${missing}`)
    } catch (error) {
        await m.react('❌')
        await m.reply(
            `❌ *ᴇʀʀᴏʀ*\n\n` +
            `> Gagal membuat sticker pack.\n` +
            `> _${error.message}_`
        )
    }
}

export { pluginConfig as config, handler }
