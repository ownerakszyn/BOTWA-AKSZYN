import te from '../../compat/lib/error.js'
import { getSocket } from '../../compat/connection.js'
import { getDatabase } from '../../compat/lib/database.js'

const pluginConfig = {
    name: 'restart',
    alias: ['reset', 'reboot', 'restartbot'],
    category: 'owner',
    description: 'Restart bot process',
    usage: '.restart',
    example: '.restart',
    isOwner: true,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 30,
    energi: 0,
    isEnabled: true
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function handler(m, { sock }) {
    try {
        // Dimuat saat dipakai + cache-bust: setelah .updatezip, modul lama di memori tidak bikin error export
        const lib = await import('../../compat/lib/restart-notice.js' + Date.now())
        const { saveRestartNotice, restartCaption: caption, safeEdit, fmtUptime: uptime, entry, statusTable, liveRows } = lib
        const { createStepsCard } = await import('../../compat/lib/airich-steps.js')

        await m.react('🔄')

        const closeSock = () => {
            try {
                const currentSock = getSocket()
                if (currentSock) currentSock.end()
            } catch {}
        }

        // ---- Jalur utama: kartu Rich Response (progress + Steps), gaya aiv2 ----
        const card = await createStepsCard(sock, m.chat, {
            title: 'Restarting bot…',
            steps: [entry('Preparing restart', `PID ${process.pid} · uptime ${uptime()}`)]
        })

        if (card.ok) {
            const status = () => statusTable(liveRows(sock))

            await card.update({ title: 'Saving database…', answer: status() })
            await sleep(600)

            let dbOk = true
            try { getDatabase().save() } catch { dbOk = false }
            card.steps.push(entry('Saving database', dbOk ? 'Database saved.' : 'Save failed, restarting anyway.'))
            await card.update({ title: 'Closing WhatsApp connection…', answer: status() })
            await sleep(600)

            card.steps.push(entry('Closing WA connection', 'Socket closed, the panel will start the process again.'))
            await card.update({ title: 'Restarting…', answer: status() })

            console.log(`[Restart] Triggered by: ${m.sender}`)
            console.log(`[Restart] PID: ${process.pid} | Uptime: ${uptime()}`)

            saveRestartNotice({ chat: m.chat, oldPid: process.pid, rich: { id: card.id, steps: card.steps } })
            await sleep(1200)
            closeSock()
            await sleep(500)
            process.exit(0)
            return
        }

        // ---- Fallback: pesan teks biasa yang diedit ----
        const warn = new Set()
        const statusMsg = await sock.sendMessage(m.chat, { text: caption(0, new Set(), sock) }, { quoted: m })
        const key = statusMsg.key
        const edit = (txt) => safeEdit(sock, m.chat, key, txt)

        await sleep(800)
        await edit(caption(1, warn, sock))

        try { getDatabase().save() } catch { warn.add(1) }

        await sleep(800)
        await edit(caption(2, warn, sock))

        console.log(`[Restart] Triggered by: ${m.sender}`)
        console.log(`[Restart] PID: ${process.pid} | Uptime: ${uptime()}`)

        // edit terakhir dikirim SEBELUM socket ditutup, kalau tidak, tidak akan pernah terkirim
        await sleep(800)
        await edit(caption(3, warn, sock))
        await sleep(1200)

        saveRestartNotice({ chat: m.chat, key, oldPid: process.pid })
        closeSock()

        await sleep(500)
        process.exit(0)

    } catch (error) {
        console.error('[Restart] Error:', error)
        await m.react('☢️')
        await m.reply(te(m.prefix, m.command, m.pushName))
    }
}

export { pluginConfig as config, handler }
