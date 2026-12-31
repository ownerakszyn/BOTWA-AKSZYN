import { createRequire } from 'node:module'
import te from '../../compat/lib/error.js'

// Logika asli (react-stiker.js punya Sahril2nd & JavraaXaturn) disimpan apa adanya di src/lib/rstc-core.cjs
const require = createRequire(import.meta.url)
const core = require('../../compat/lib/rstc-core.cjs')

const pluginConfig = {
    name: 'rstc',
    alias: ['reactstc', 'unrstc', 'rstcundo', 'hapusrstc', 'delrstc'],
    category: 'owner',
    description: 'React ke pesan pakai stiker (biasa & bersuara), kelola daftar, auto react, dan hapus react',
    usage: '.rstc <angka> | .rstc add | .rstc list | .rstc auto on | .unrstc',
    example: '.rstc 5 (reply pesan yang mau di-react)',
    isOwner: true,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 2,
    energi: 0,
    isEnabled: true
}

// Core mencari koneksi lewat global.__sock untuk memasang hook auto react + perekam stiker masuk.
// Bot ini menyimpannya di global.sock, jadi disalin sekali begitu tersedia.
const link = setInterval(() => {
    if (global.sock && global.__sock !== global.sock) global.__sock = global.sock
}, 2000)
if (link.unref) link.unref()

const hasQuotedCtx = (msg) =>
    !!msg && Object.values(msg).some(v => v && typeof v === 'object' && v.contextInfo && v.contextInfo.quotedMessage)

// Susun objek pesan mentah ({ key, message }) seperti yang diharapkan core
function rawOf(m, args) {
    const key = m.key || m.fakeObj?.key || {
        remoteJid: m.chat,
        fromMe: !!m.fromMe,
        id: m.id,
        participant: m.sender
    }
    let message = m.message || m.fakeObj?.message
    if (!hasQuotedCtx(message) && m.quoted?.message) {
        message = {
            extendedTextMessage: {
                text: `${m.prefix || '.'}${m.command || 'rstc'} ${args.join(' ')}`.trim(),
                contextInfo: {
                    stanzaId: m.quoted.key?.id || m.quoted.id,
                    participant: m.quoted.key?.participant || m.quoted.sender,
                    quotedMessage: m.quoted.message
                }
            }
        }
    } else if (!message) {
        message = { conversation: `${m.prefix || '.'}${m.command || 'rstc'} ${args.join(' ')}`.trim() }
    }
    return { key, message }
}

async function handler(m, { sock }) {
    const args = Array.isArray(m.args) && m.args.length
        ? m.args.map(String)
        : String(m.text || '').trim().split(/\s+/).filter(Boolean)
    try {
        await core.execute(sock || global.sock, rawOf(m, args), args)
    } catch (err) {
        console.error('[rstc] gagal:', err)
        return m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }