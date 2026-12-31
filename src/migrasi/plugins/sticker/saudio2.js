import { createRequire } from 'node:module'
import * as bot from '../../compat/vendor/baileys.js'
import { getAlbumParentId, findAlbumForMessage, downloadAlbumImages } from '../../compat/lib/album-collector.js'

const require = createRequire(import.meta.url)
const SA = require('../../compat/lib/bot-saudio2.cjs')
SA.setBaileys(bot)

const pluginConfig = {
    name: 'saudio2',
    alias: [],
    category: 'sticker',
    description: 'Audio sticker (sticker bersuara) dari link TikTok / video / gambar + audio, kualitas tinggi',
    usage: '.saudio2 <link tiktok> [-10s] [-vol 2] [-audio] [-pack]',
    example: '.saudio2 https://vt.tiktok.com/xxx -15s -vol 2\n.saudio2 help',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 15,
    energi: 3,
    isEnabled: true
}

const MAX_ALBUM_ITEMS = 30

// Upload sticker lewat prepareWAMessageMedia bawaan Baileys (cara yang sama dengan plugin audiosticker lama).
const makePrepareSticker = (sock) => async (buffer, isAnimated) => {
    const prepared = await bot.prepareWAMessageMedia({ sticker: buffer, isAnimated }, { upload: sock.waUploadToServer })
    return prepared.stickerMessage
}

async function handler(m, { sock, config: botConfig }) {
    const prefix = m.prefix || '.'
    const command = m.command || 'saudio2'
    const debug = /(^|\s)-debug(\s|$)/i.test(String(m.text || ''))
    const text = String(m.text || '').replace(/(^|\s)-debug(?=\s|$)/gi, ' ').trim()

    try {
        // Album foto (reply ke album) diambil dari collector bot; dipakai untuk mode -audio.
        let albumItems
        const q = m.quoted
        if (q && (q.type === 'albumMessage' || q.message?.albumMessage)) {
            const parentId = findAlbumForMessage(m, sock)
            if (parentId) {
                const buffers = await downloadAlbumImages(parentId, MAX_ALBUM_ITEMS)
                if (buffers.length) albumItems = buffers.map(buffer => ({ kind: 'image', buffer }))
            }
        }

        const inputs = await SA.collectAudioStickerInputs({ m, text, albumItems })

        if (inputs.mode === 'help' || inputs.mode === 'none') {
            return m.reply(SA.buildGuide(prefix, command))
        }

        await m.react('🕕')

        const result = await SA.createAndSendAudioStickers({
            alip: sock,
            chat: m.chat,
            inputs,
            keepWebp: inputs.pack || debug,
            prepareSticker: makePrepareSticker(sock)
        })

        // -debug: kirim juga WebP-nya sebagai sticker biasa, untuk cek apakah file-nya sendiri bergerak.
        if (debug) {
            for (const w of result.webps) {
                await sock.sendMessage(m.chat, { sticker: w.buffer }, { quoted: m }).catch(() => {})
            }
            await m.reply(result.sent.map((s, i) => `#${i + 1}: ${s.sticker.width}x${s.sticker.height}, animasi=${s.sticker.isAnimated}, webp=${(s.sticker.size / 1024).toFixed(0)}KB, audio=${(s.audio.size / 1024).toFixed(0)}KB, ${s.duration}s`).join('\n'))
        }

        if (inputs.pack && result.webps.length) {
            const packName = inputs.packName || botConfig?.sticker?.packname || botConfig?.bot?.name || 'Audio Sticker'
            const author = inputs.author || botConfig?.sticker?.author || botConfig?.owner?.name || 'Bot Bot'
            try {
                await sock.sendStickerPack(m.chat, result.webps.map(w => w.buffer), m, {
                    name: packName,
                    packname: packName,
                    publisher: author,
                    author,
                    description: `Audio sticker pack (${result.webps.length} sticker)`,
                    emojis: ['🔊']
                })
            } catch (error) {
                await m.reply(`⚠️ Audio sticker terkirim, tapi sticker pack gagal dibuat.\n> _${error.message}_`)
            }
        }

        const lines = []
        if (result.sent.length > 1 || result.failed.length) {
            lines.push(`✅ *${result.sent.length}* audio sticker terkirim.`)
        }
        if (result.sent.some(s => s.clamped)) lines.push('> Durasi dipotong ke maksimal 60 detik.')
        if (result.sent.some(s => s.compressed)) lines.push('> Sebagian sticker diturunkan kualitasnya karena ukuran file terlalu besar.')
        if (inputs.skipped) lines.push(`> ${inputs.skipped} item bukan video dilewati.`)
        if (result.failed.length) {
            lines.push(`❌ *${result.failed.length}* gagal:`)
            for (const f of result.failed) lines.push(`> #${f.index}: ${f.error}`)
        }
        await m.react(result.sent.length ? '✅' : '❌')
        if (lines.length) await m.reply(lines.join('\n'))
    } catch (error) {
        await m.react('❌')
        if (error?.isUsage) {
            return m.reply(`⚠️ ${error.message}\n\n> Ketik \`${prefix}${command} help\` untuk panduan.`)
        }
        console.error('[SAUDIO2 ERROR]', error)
        await m.reply(`❌ *ᴇʀʀᴏʀ*\n\n> Gagal membuat audio sticker.\n> _${error?.message || String(error)}_`)
    }
}

export { pluginConfig as config, handler }