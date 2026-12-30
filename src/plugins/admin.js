import config from '../../config.js';
import { isOwner, truncate, formatDateTimeLoose, formatRupiah, footerText, getPublicIp } from '../helpers.js';
import { toUserMessage } from '../errors.js';
import db from '../db.js';

let broadcasting = false;

export default {
  name: 'admin',
  description: 'Perintah admin: settings, broadcast dengan opt-out, statistik, locks, leaderboard.',

  async onMessage(ctx, { text }) {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();
    const prefix = config.bot.prefix;

    // Publik: berhenti dari broadcast.
    if ([`${prefix}stop`, '/stop', 'stop', 'unsubscribe'].includes(lower)) {
      db.setOptOut(ctx.jid, true);
      await ctx.sendText('Kamu sudah berhenti menerima broadcast. Kirim *menu* kapan saja untuk mengaktifkan lagi.');
      return true;
    }

    // Panel admin: khusus owner. Nomor lain yang mengetik "admin" mendapat kontak admin.
    if ([`${prefix}admin`, '/admin', 'admin', `${prefix}panel`, '/panel'].includes(lower)) {
      if (!isOwner(ctx)) {
        await ctx.sendText(`Hubungi admin${config.owner.numbers.length ? ` di wa.me/${config.owner.numbers[0]}` : ' melalui nomor yang tercantum di config.js'}.`);
        return true;
      }
      await this.showPanel(ctx);
      return true;
    }

    if ([`${prefix}mutasi`, '/mutasi', `${prefix}mutations`].includes(lower)) {
      if (!isOwner(ctx)) return false;
      await this.showMutations(ctx);
      return true;
    }

    if ([`${prefix}ip`, '/ip'].includes(lower)) {
      if (!isOwner(ctx)) return false;
      await this.showPublicIp(ctx);
      return true;
    }

    // Perintah khusus owner.
    if (lower === `${prefix}settings` || lower === '/settings') {
      if (!isOwner(ctx)) return false;
      await ctx.sendText(settingsText());
      return true;
    }

    if (lower.startsWith(`${prefix}broadcast`) || lower.startsWith('/broadcast')) {
      if (!isOwner(ctx)) return false;
      await this.broadcast(ctx, trimmed);
      return true;
    }

    if (lower === `${prefix}stats` || lower === '/stats') {
      if (!isOwner(ctx)) return false;
      await this.showStats(ctx);
      return true;
    }

    if (lower === `${prefix}locks` || lower === '/locks') {
      if (!isOwner(ctx)) return false;
      await this.showLocks(ctx);
      return true;
    }

    if (lower === `${prefix}leaderboard` || lower === '/leaderboard' || lower === `${prefix}top`) {
      if (!isOwner(ctx)) return false;
      await this.showLeaderboard(ctx);
      return true;
    }

    return false;
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;
    if (!id.startsWith('admin:')) return false;

    if (!isOwner(ctx)) {
      await ctx.sendText('🛠️ Panel ini khusus owner/admin.');
      return true;
    }

    if (id === 'admin:open') {
      await this.showPanel(ctx);
      return true;
    }
    if (id === 'admin:balance') {
      await ctx.plugins.balance?.showBalance?.(ctx);
      return true;
    }
    if (id === 'admin:mutations') {
      await this.showMutations(ctx);
      return true;
    }
    if (id === 'admin:stats') {
      await this.showStats(ctx);
      return true;
    }
    if (id === 'admin:locks') {
      await this.showLocks(ctx);
      return true;
    }
    if (id === 'admin:leaderboard') {
      await this.showLeaderboard(ctx);
      return true;
    }
    if (id === 'admin:ip') {
      await this.showPublicIp(ctx);
      return true;
    }
    if (id === 'admin:settings') {
      await ctx.sendText(settingsText());
      return true;
    }
    return false;
  },

  async showPublicIp(ctx) {
    const ip = await getPublicIp({ force: true });
    if (!ip) {
      await ctx.sendText('Gagal mendeteksi IP publik. Cek koneksi internet lalu coba lagi.');
      return;
    }
    await ctx.sendText(
      `🌐 *IP Publik Perangkat*\n\n${ip}\n\nWhitelist IP ini di payment gateway jika API menolak akses (401/403).`
    );
  },

  async showPanel(ctx) {
    await ctx.sendList({
      title: '🛠️ Panel Admin',
      body: 'Menu khusus owner/admin. Pilih yang ingin dicek:',
      footer: footerText(),
      buttonText: 'Buka Menu Admin',
      sections: [
        {
          title: 'Saldo & Transaksi',
          rows: [
            { id: 'admin:balance', title: '💰 Cek Saldo', description: 'Saldo reseller' },
            { id: 'admin:mutations', title: '📜 Mutasi Saldo', description: 'Riwayat top up dan pembayaran' },
            { id: 'admin:stats', title: '📊 Statistik', description: 'Order dan top up hari ini' },
            { id: 'admin:locks', title: '🔒 Stok Lock', description: 'Lock stok yang masih aktif' }
          ]
        },
        {
          title: 'Lainnya',
          rows: [
            { id: 'admin:leaderboard', title: '🏆 Leaderboard', description: 'Top 10 reseller (disensor)' },
            { id: 'admin:ip', title: '🌐 IP Publik', description: 'IP untuk whitelist payment gateway' },
            { id: 'admin:settings', title: '⚙️ Pengaturan', description: 'Konfigurasi aktif tanpa API key' }
          ]
        }
      ]
    });
  },

  async showMutations(ctx) {
    try {
      const response = await ctx.api.mutations({ per_page: 10 });
      const payload = response?.data;
      const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
      if (!rows.length) {
        await ctx.sendText('📜 Belum ada mutasi saldo.');
        return;
      }
      const lines = rows.slice(0, 10).map((row) => {
        const direction = String(row.direction || '').toLowerCase();
        const sign = direction === 'debit' ? '-' : direction === 'credit' ? '+' : '';
        const amount = row.amount ?? row.nominal ?? row.price ?? 0;
        const type = row.type || row.kind || 'transaksi';
        const balanceAfter = row.balance_after ?? row.balance;
        const when = row.created_at || row.date || row.time;
        const parts = [`${sign}${formatRupiah(amount)}`, `(${type})`];
        if (balanceAfter !== undefined && balanceAfter !== null) parts.push(`sisa ${formatRupiah(balanceAfter)}`);
        if (when) parts.push(`• ${formatDateTimeLoose(when)}`);
        return `• ${parts.join(' ')}`;
      });
      await ctx.sendText(['📜 *Mutasi Saldo Terakhir*', '', ...lines].join('\n'));
    } catch (error) {
      ctx.logger?.warn?.(
        { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
        'Gagal ambil mutasi'
      );
      await ctx.sendText(`Gagal mengambil mutasi: ${toUserMessage(error)}`);
    }
  },

  async broadcast(ctx, trimmed) {
    if (broadcasting) {
      await ctx.sendText('Broadcast lain sedang berjalan. Tunggu sampai selesai.');
      return;
    }

    const match = trimmed.match(/^(?:[.*?!$#/])?broadcast\s+(confirm\s+)?([\s\S]+)$/i);
    if (!match || !match[1]) {
      await ctx.sendText(
        `Gunakan: *${config.bot.prefix}broadcast confirm <pesan>*\n\nBroadcast hanya dikirim ke user yang tidak memilih berhenti (!stop).`
      );
      return;
    }

    const message = match[2].trim();
    if (!message) {
      await ctx.sendText('Pesan broadcast kosong.');
      return;
    }

    const users = db.listBroadcastUsers();
    if (!users.length) {
      await ctx.sendText('Belum ada user yang bisa menerima broadcast.');
      return;
    }

    broadcasting = true;
    let sent = 0;
    let failed = 0;
    const footer = `\n\n_${config.bot.footer.replace('{name}', config.bot.name)} — ketik ${config.bot.prefix}stop untuk berhenti._`;
    await ctx.sendText(`📣 Broadcast dimulai ke ${users.length} user...`);

    try {
      for (const user of users) {
        try {
          await ctx.sock.sendMessage(user.jid, { text: truncate(message, 3500) + footer });
          sent += 1;
        } catch (error) {
          failed += 1;
          ctx.logger?.warn?.({ jid: user.jid, error: error.message }, 'Broadcast gagal ke user');
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    } finally {
      broadcasting = false;
    }

    await ctx.sendText(`📣 Broadcast selesai. Terkirim: ${sent}, gagal: ${failed}.`);
  },

  async showStats(ctx) {
    const stats = db.statsToday();
    const statusLines = Object.entries(stats.ordersByStatus).map(([status, count]) => `• ${status}: ${count}`);
    await ctx.sendText(
      [
        '📊 *Laporan Hari Ini*',
        '',
        `Total user terdaftar: ${stats.users}`,
        `Order hari ini: ${stats.orders}`,
        ...(statusLines.length ? statusLines : ['• Belum ada order']),
        `Top up hari ini: ${stats.topups}`,
        `Order manual hari ini: ${stats.manualOrders}`
      ].join('\n')
    );
  },

  async showLocks(ctx) {
    try {
      const response = await ctx.api.activeLocks();
      const locks = Array.isArray(response.data) ? response.data : Array.isArray(response) ? response : [];
      if (!locks.length) {
        await ctx.sendText('🔓 Tidak ada stok lock aktif.');
        return;
      }
      const lines = locks.slice(0, 20).map((lock) => {
        const expiry = lock.expires_at ? ` • s/d ${formatDateTimeLoose(lock.expires_at)}` : '';
        return `• ${lock.lock_token || '-'} — item ${lock.item_id ?? '-'} x${lock.quantity ?? '-'}${expiry}`;
      });
      await ctx.sendText([`🔒 *Stok Lock Aktif (${locks.length})*`, '', ...lines].join('\n'));
    } catch (error) {
      ctx.logger?.warn?.({ code: error.code }, 'Gagal ambil daftar lock');
      await ctx.sendText(`Gagal mengambil daftar lock: ${toUserMessage(error)}`);
    }
  },

  async showLeaderboard(ctx) {
    try {
      const response = await ctx.api.leaderboard();
      const rows = Array.isArray(response.data) ? response.data : Array.isArray(response.data?.data) ? response.data.data : [];
      if (!rows.length) {
        await ctx.sendText('Leaderboard masih kosong.');
        return;
      }
      const lines = rows.slice(0, 10).map((row, index) => {
        const name = maskSensitive(row.name || row.username || row.reseller || 'Reseller');
        const score = row.total ?? row.score ?? row.amount ?? row.points ?? row.omzet ?? '-';
        return `${index + 1}. ${name} — ${score}`;
      });
      await ctx.sendText(['🏆 *Top 10 Reseller*', '', ...lines].join('\n'));
    } catch (error) {
      ctx.logger?.warn?.({ code: error.code }, 'Gagal ambil leaderboard');
      await ctx.sendText(`Gagal mengambil leaderboard: ${toUserMessage(error)}`);
    }
  }
};

// Sensor nomor panjang dan email sebelum ditampilkan.
function maskSensitive(value) {
  let text = String(value ?? '');
  text = text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
  text = text.replace(/\d{5,}/g, (match) => `${match.slice(0, 2)}${'*'.repeat(Math.max(3, match.length - 4))}${match.slice(-2)}`);
  return truncate(text, 40);
}

function settingsText() {
  const safeConfig = {
    bot: {
      name: config.bot.name,
      prefix: config.bot.prefix,
      loginMethod: config.bot.loginMethod,
      onlyDirectChat: config.bot.onlyDirectChat
    },
    features: config.features,
    balance: config.balance,
    sekalipay: {
      baseUrl: config.sekalipay.baseUrl,
      orderPayloadStyle: config.sekalipay.orderPayloadStyle,
      defaultQuantity: config.sekalipay.defaultQuantity,
      maxCatalogRows: config.sekalipay.maxCatalogRows,
      pageSize: config.sekalipay.pageSize,
      apiKeyConfigured: Boolean(config.sekalipay.apiKey)
    },
    store: {
      currency: config.store.currency,
      orderExpireMs: config.store.orderExpireMs,
      noteRequiredFor: config.store.noteRequiredFor,
      askNoteForManual: config.store.askNoteForManual,
      useStockLock: config.store.useStockLock,
      lockDurationSec: config.store.lockDurationSec,
      maxQuantity: config.store.maxQuantity,
      usePurchaseCheck: config.store.usePurchaseCheck
    },
    payment: {
      enabled: config.payment.enabled,
      modes: config.payment.modes,
      defaultMode: config.payment.defaultMode,
      allowAuto: config.payment.allowAuto,
      allowManual: config.payment.allowManual,
      autoStrategy: config.payment.auto.strategy,
      checkBalanceBeforeOrder: config.payment.auto.checkBalanceBeforeOrder,
      customerTopupEnabled: config.payment.auto.customerTopup.enabled,
      customerTopupChannel: config.payment.auto.customerTopup.defaultChannel,
      customerTopupFeeBufferPercent: config.payment.auto.customerTopup.feeBufferPercent,
      manualDeductAfterApproval: config.payment.manual.deductAfterApproval,
      manualRequirePaymentProof: config.payment.manual.requirePaymentProof,
      pollIntervalMs: config.payment.pollIntervalMs,
      pollTimeoutMs: config.payment.pollTimeoutMs
    },
    notifications: config.notifications,
    rateLimit: config.rateLimit,
    ownerCount: config.owner.numbers.length
  };

  return `*Pengaturan Aktif*\n\`\`\`json\n${JSON.stringify(safeConfig, null, 2)}\n\`\`\``;
}
