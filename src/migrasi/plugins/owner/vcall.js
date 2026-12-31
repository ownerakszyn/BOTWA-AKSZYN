import { VoipClient } from '../../compat/vendor/baileys.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import ffmpegInstaller from '../../compat/vendor/ffmpeg-installer.js'
import { ytdl2Buffer } from '../../scraper/ytdl2.js'

const execFileAsync = promisify(execFile)

const pluginConfig = {
    name: 'vcall',
    alias: ['voipcall', 'telpon', 'callvoip'],
    category: 'owner',
    description: 'Telepon nomor WhatsApp lewat VoIP (audio dari reply/URL, atau senyap)',
    usage: '.vcall <nomor> [detik] [url audio] | .vcall play <nomor> <judul1> | <judul2> | .vcall end | mute | unmute | status',
    example: '.vcall 0000000000 30',
    isOwner: true,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}

const DEFAULT_SECONDS = 60
const MAX_SECONDS = 600
const MAX_TRACKS = 10               // maks lagu dalam satu playlist
const MAX_PLAYLIST_SECONDS = 3600   // total durasi playlist maks 1 jam
const TRACK_MAX_BYTES = 25 * 1024 * 1024

// Satu client dipakai ulang; connectWithSocket dipanggil lagi bila socket berganti (reconnect)
if (!globalThis.__botVoip) globalThis.__botVoip = { client: null }
const holder = globalThis.__botVoip

async function getClient(sock) {
    if (!holder.client) holder.client = new VoipClient()
    const client = holder.client
    if (!client.isInitialized() || client.getSocket?.() !== sock) {
        await client.connectWithSocket(sock)
    }
    return client
}

function normalizeTarget(raw) {
    const s = String(raw || '').trim()
    if (/@(s\.whatsapp\.net|lid)$/i.test(s)) return s
    const digits = s.replace(/[^0-9]/g, '')
    return digits.length >= 8 && digits.length <= 15 ? digits : null
}

// Gabungkan beberapa lagu jadi satu file audio, supaya otomatis pindah ke lagu berikutnya.
async function buildPlaylist(queries, onProgress) {
    const tmp = os.tmpdir()
    const stamp = randomBytes(6).toString('hex')
    const inputs = []
    const titles = []
    const out = path.join(tmp, `vcall_${stamp}.ogg`)
    try {
        for (let i = 0; i < queries.length; i++) {
            onProgress?.(i + 1, queries.length, queries[i])
            const x = await ytdl2Buffer(queries[i], 'mp3', { minBytes: 20_000, maxBytes: TRACK_MAX_BYTES })
            const f = path.join(tmp, `vcall_${stamp}_${i}.mp3`)
            await fs.writeFile(f, x.buffer)
            inputs.push(f)
            titles.push(x.title || queries[i])
        }
        const args = ['-y', '-v', 'error']
        for (const f of inputs) args.push('-i', f)
        const chain = inputs.map((_, i) => `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=mono[a${i}]`).join(';')
        const join = inputs.map((_, i) => `[a${i}]`).join('') + `concat=n=${inputs.length}:v=0:a=1[out]`
        args.push('-filter_complex', `${chain};${join}`, '-map', '[out]', '-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1', out)
        await execFileAsync(ffmpegInstaller.path, args)
        let seconds = 0
        try {
            await execFileAsync(ffmpegInstaller.path, ['-i', out])
        } catch (e) {
            const mm = String(e.stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/)
            if (mm) seconds = Math.ceil(Number(mm[1]) * 3600 + Number(mm[2]) * 60 + Number(mm[3]))
        }
        return { file: out, titles, seconds, cleanup: [...inputs, out] }
    } catch (e) {
        await fs.unlink(out).catch(() => {})
        throw e
    } finally {
        await Promise.all(inputs.map((f) => fs.unlink(f).catch(() => {})))
    }
}

async function handler(m, { sock }) {
    const prefix = m.prefix
    const args = (m.text || '').trim().split(/\s+/).filter(Boolean)
    const sub = (args[0] || '').toLowerCase()

    if (!args.length) {
        return m.reply(
            `📞 *VoIP Call*\n\n` +
            `• *${prefix}vcall 0000000000* — telpon (senyap)\n` +
            `• *${prefix}vcall 0000000000 30* — durasi 30 detik\n` +
            `• Reply audio/video + *${prefix}vcall 628...* — putar audio itu\n` +
            `• *${prefix}vcall 628... 30 https://.../a.mp3* — audio dari URL\n` +
            `• *${prefix}vcall play 628... judul1 | judul2 | judul3* — putar lagu, otomatis pindah ke lagu berikutnya (maks ${MAX_TRACKS})\n` +
            `• *${prefix}vcall end* / *mute* / *unmute* / *status*`
        )
    }

    // ---- kontrol panggilan aktif ----
    if (['end', 'stop', 'tutup'].includes(sub)) {
        const client = holder.client
        if (!client?.getActiveCall()) return m.reply('❌ Tidak ada panggilan aktif.')
        client.endCall('manual')
        return m.reply('✅ Panggilan ditutup.')
    }
    if (sub === 'mute' || sub === 'unmute') {
        const client = holder.client
        if (!client?.getActiveCall()) return m.reply('❌ Tidak ada panggilan aktif.')
        client.mute(sub === 'mute')
        return m.reply(sub === 'mute' ? '🔇 Mute aktif.' : '🔊 Mute dimatikan.')
    }
    if (sub === 'status') {
        const call = holder.client?.getActiveCall()
        return m.reply(call
            ? `📞 Panggilan aktif\n┃ ID    : ${call.callId}\n┃ State : ${call.state}`
            : `📴 Tidak ada panggilan aktif. Engine ${holder.client?.isInitialized() ? 'siap' : 'belum diinisialisasi'}.`)
    }

    // ---- putar musik (playlist otomatis pindah) ----
    if (['play', 'musik', 'music'].includes(sub)) {
        const target = normalizeTarget(args[1])
        if (!target) return m.reply(`❌ Format: *${prefix}vcall play 0000000000 judul1 | judul2*`)
        const rest = (m.text || '').trim().replace(/^\S+\s+\S+\s*/, '')
        const queries = rest.split('|').map((x) => x.trim()).filter(Boolean).slice(0, MAX_TRACKS)
        if (!queries.length) return m.reply(`❌ Tulis judul lagunya. Pisahkan dengan | untuk beberapa lagu.`)

        m.react('🕕')
        let playlist
        try {
            const client = await getClient(sock)
            if (client.getActiveCall()) {
                m.react('❌')
                return m.reply(`❌ Masih ada panggilan aktif. Tutup dulu dengan *${prefix}vcall end*.`)
            }
            await m.reply(`🎵 Menyiapkan ${queries.length} lagu...`)
            playlist = await buildPlaylist(queries)
            if (!playlist.seconds) playlist.seconds = 180 * queries.length
            const seconds = Math.min(MAX_PLAYLIST_SECONDS, playlist.seconds + 5)

            const call = await client.call(target, { durationMs: seconds * 1000, audio: playlist.file })
            const cleanup = () => Promise.all(playlist.cleanup.map((f) => fs.unlink(f).catch(() => {})))
            call.on('ringing', () => m.reply('📞 Berdering...').catch?.(() => {}))
            call.on('connected', () => m.reply('✅ Terhubung, musik diputar.').catch?.(() => {}))
            call.on('error', (e) => m.reply(`⚠️ Error panggilan: ${e?.message || e}`).catch?.(() => {}))
            call.on('ended', (reason) => { cleanup(); m.reply(`📴 Panggilan berakhir: ${reason}`).catch?.(() => {}) })

            m.react('✅')
            return m.reply(
                `📞 Menelpon *${target.split('@')[0]}*\n` +
                `🎶 Playlist (${playlist.titles.length} lagu, otomatis lanjut):\n` +
                playlist.titles.map((t, i) => `${i + 1}. ${t}`).join('\n') +
                `\n⏱️ Total ± ${Math.ceil(playlist.seconds / 60)} menit`
            )
        } catch (err) {
            if (playlist) await Promise.all(playlist.cleanup.map((f) => fs.unlink(f).catch(() => {})))
            console.error('[vcall play] Error:', err)
            m.react('❌')
            return m.reply(`❌ Gagal memutar musik\n\n> ${err.message}`)
        }
    }

    // ---- mulai panggilan ----
    const target = normalizeTarget(args[0])
    if (!target) return m.reply('❌ Nomor tidak valid. Contoh: *' + prefix + 'vcall 0000000000*')

    let seconds = DEFAULT_SECONDS
    let audio = 'silence'
    for (const a of args.slice(1)) {
        if (/^\d+$/.test(a)) seconds = Math.min(MAX_SECONDS, Math.max(5, parseInt(a, 10)))
        else if (/^https?:\/\//i.test(a)) audio = a
    }

    if (audio === 'silence' && m.quoted && (m.quoted.isAudio || m.quoted.isVideo || /audio|video/i.test(m.quoted.mimetype || ''))) {
        try {
            const buf = await m.quoted.download()
            if (buf?.length) audio = buf
        } catch (e) {
            return m.reply(`❌ Gagal mengunduh audio dari reply: ${e.message}`)
        }
    }

    m.react('🕕')
    try {
        const client = await getClient(sock)
        if (client.getActiveCall()) {
            m.react('❌')
            return m.reply(`❌ Masih ada panggilan aktif. Tutup dulu dengan *${prefix}vcall end*.`)
        }

        const call = await client.call(target, { durationMs: seconds * 1000, audio })
        call.on('ringing', () => m.reply('📞 Berdering...').catch?.(() => {}))
        call.on('connected', () => m.reply('✅ Terhubung.').catch?.(() => {}))
        call.on('error', (e) => m.reply(`⚠️ Error panggilan: ${e?.message || e}`).catch?.(() => {}))
        call.on('ended', (reason) => m.reply(`📴 Panggilan berakhir: ${reason}`).catch?.(() => {}))

        m.react('✅')
        return m.reply(
            `📞 Menelpon *${target.split('@')[0]}*\n` +
            `┃ Durasi maks : ${seconds} detik\n` +
            `┃ Audio       : ${audio === 'silence' ? 'senyap' : Buffer.isBuffer(audio) ? 'dari reply' : 'URL'}`
        )
    } catch (err) {
        console.error('[vcall] Error:', err)
        m.react('❌')
        return m.reply(`❌ Gagal menelpon\n\n> ${err.message}`)
    }
}

export { pluginConfig as config, handler }