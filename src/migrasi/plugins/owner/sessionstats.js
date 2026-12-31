import { getSessionStats, formatBytes } from '../../compat/lib/auto-clearsession.js'

const pluginConfig = {
    name: 'sessionstats',
    alias: ['sizesession', 'ukuransession', 'cekukuransession'],
    category: 'owner',
    description: 'Lihat jumlah file & ukuran folder session per tipe key (read-only)',
    usage: '.sessionstats',
    example: '.sessionstats',
    isOwner: true,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: true
}

const LABEL = {
    creds: '🔑 creds',
    'pre-key': '🗝️ pre-key',
    'identity-key': '🪪 identity-key',
    session: '💬 session',
    'sender-key': '📢 sender-key',
    'sender-key-memory': '🧠 sender-key-memory',
    'device-list': '📱 device-list',
    'app-state-sync-key': '🔄 app-state-sync-key',
    'app-state-sync-version': '🔄 app-state-sync-version',
    'lid-mapping': '🔗 lid-mapping',
    tctoken: '🎟️ tctoken',
    tmp: '🧹 tmp (sisa tulis)',
    other: '📄 lainnya'
}

async function handler(m, { sock }) {
    await m.react('🕐')

    let r
    try {
        r = await getSessionStats()
    } catch (e) {
        await m.react('❌')
        return m.reply(`❌ Gagal membaca session: ${e.message}`)
    }

    if (!r.ok) {
        await m.react('❌')
        return m.reply(`❌ ${r.reason}`)
    }

    const { stats, preview } = r
    const rows = Object.entries(stats.byType)
        .sort((a, b) => b[1].bytes - a[1].bytes)
        .map(([type, v]) => [LABEL[type] || type, `${v.files} file · ${formatBytes(v.bytes)}`])

    rows.push(['📦 Total', `${stats.totalFiles} file · ${formatBytes(stats.totalBytes)}`])

    if (preview) {
        const detail = Object.entries(preview.removed).map(([k, v]) => `${k}:${v}`).join(', ')
        rows.push([
            '🗑️ Akan di-prune',
            preview.removedFiles > 0
                ? `${preview.removedFiles} file · ${formatBytes(preview.freedBytes)} (${detail})`
                : 'tidak ada (sudah bersih)'
        ])
    }

    await sock.sendTable(
        m.chat,
        '📊 Cek Session',
        ['Tipe', 'Jumlah · Ukuran'],
        rows,
        m,
        {
            headerText: `Bot Strife AI\n\n Isi folder session`,
            footer: `Read-only · prune otomatis jalan tiap 6 jam`
        }
    )

    await m.react('✅')
}

export { pluginConfig as config, handler }
