import config from '../../config.js';
import db from '../db.js';
import { footerText, formatRupiah, truncate } from '../helpers.js';
import {
  getAntiCall,
  getAutoBio,
  getAutoRead,
  getAutoTyping,
  getBotMode,
  setAntiCall,
  setAutoBio,
  setAutoRead,
  setAutoTyping,
  setBotMode
} from '../services/botSettings.js';
import { searchCommands } from '../services/commandCatalog.js';
import { createBackup } from '../services/backup.js';
import { groupCommandPrefixes, parseGroupCommand } from '../services/groupStore.js';
import { getTopCommands } from '../services/commandStats.js';
import { clearErrors, listErrors } from '../services/errorLog.js';

/**
 * Alat owner (akszyn): mode bot (publik/pribadi), bio bot, daftar plugin.
 * Hanya bisa dipakai nomor owner.
 */

const COMMANDS = new Set([
  'mode',
  'setbio',
  'plugins',
  'pluginlist',
  'topcmd',
  'errorlog',
  'carifitur',
  'autobio',
  'autoread',
  'autotyping',
  'anticall',
  'backup',
  'rekonsiliasi',
  'reconcile',
  'dana',
  'kredit',
  'refund'
]);
const BIO_MAX = 139;
const BioMax = () => BIO_MAX;

function parseCommand(text) {
  const prefix = config.bot.prefix || '!';
  const trimmed = String(text || '').trim();
  const parsed = parseGroupCommand(trimmed, prefix);
  if (!parsed) return null;
  const used = groupCommandPrefixes(prefix).find((item) => trimmed.startsWith(item)) || prefix;
  return { cmd: parsed.cmd, body: parsed.rest, prefix: used };
}

export default {
  name: 'ownerTools',
  description:
    'Alat owner: mode bot, setbio, plugins, topcmd, errorlog, carifitur, autobio, autoread, autotyping, anticall, backup, rekonsiliasi, kredit, refund.',

  async onMessage(ctx, { text }) {
    if (!config.features.ownerTools) return false;
    const parsed = parseCommand(text);
    if (!parsed || !COMMANDS.has(parsed.cmd)) return false;
    if (!ctx.isOwner) {
      await ctx.sendText('❌ Perintah ini khusus owner bot.');
      return true;
    }
    const { cmd, body, prefix } = parsed;

    if (cmd === 'mode') {
      if (!body) {
        const mode = getBotMode();
        await ctx.sendText(
          `🤖 *Mode Bot*: ${mode === 'Pribadi' ? '🔒 Pribadi' : '🔓 Publik'}\n\n` +
            `• *${prefix}mode public* — semua user dilayani.\n` +
            `• *${prefix}mode self* — hanya owner yang dilayani.\n\n${footerText()}`
        );
        return true;
      }
      if (!/^(public|publik|self|pribadi|private)$/i.test(body)) {
        await ctx.sendText(`Gunakan: *${prefix}mode public* atau *${prefix}mode self*`);
        return true;
      }
      const mode = setBotMode(body);
      await ctx.sendText(
        mode === 'Pribadi'
          ? '🔒 Mode bot diubah ke *Pribadi*. Hanya owner yang dilayani.'
          : '🔓 Mode bot diubah ke *Publik*. Semua user dilayani.'
      );
      return true;
    }

    if (cmd === 'setbio') {
      const bio = body.replace(/\s+/g, ' ').trim();
      if (!bio) {
        await ctx.sendText(`Gunakan: *${prefix}setbio <teks>* (maks ${BIO_MAX} karakter)`);
        return true;
      }
      if (bio.length > BIO_MAX) {
        await ctx.sendText(`❌ Bio terlalu panjang (${bio.length}/${BIO_MAX} karakter).`);
        return true;
      }
      if (typeof ctx.sock?.updateProfileStatus !== 'function') {
        await ctx.sendText('❌ Perangkat ini tidak mendukung ubah bio.');
        return true;
      }
      try {
        await ctx.sock.updateProfileStatus(bio);
        await ctx.sendText(`✅ Bio bot diperbarui:\n${truncate(bio, BIO_MAX)}`);
      } catch (error) {
        await ctx.sendText(`❌ Gagal ubah bio: ${truncate(error.message, 160)}`);
      }
      return true;
    }

    if (cmd === 'topcmd') {
      const limit = Number.parseInt(body, 10);
      const rows = getTopCommands(Number.isFinite(limit) && limit > 0 ? limit : 10);
      if (!rows.length) {
        await ctx.sendText('📊 Belum ada statistik perintah.');
        return true;
      }
      const lines = rows.map((row, index) => `${index + 1}. *${row.name}* — ${row.count}x`);
      await ctx.sendText(`📊 *Perintah Terpopuler*\n\n${lines.join('\n')}`);
      return true;
    }

    if (cmd === 'errorlog') {
      const arg = body.trim().toLowerCase();
      if (arg === 'clear' || arg === 'reset') {
        clearErrors();
        await ctx.sendText('🧹 Log error dikosongkan.');
        return true;
      }
      const limit = Number.parseInt(arg, 10);
      const rows = listErrors(Number.isFinite(limit) && limit > 0 ? limit : 10);
      if (!rows.length) {
        await ctx.sendText('✅ Belum ada error tercatat.');
        return true;
      }
      const lines = rows.map((row) => {
        const time = new Date(row.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        const where = [row.scope, row.plugin].filter(Boolean).join('/');
        return `• [${time}] ${where}${row.code ? ` (${row.code})` : ''}\n  ${row.message}`;
      });
      await ctx.sendText(`⚠️ *Error Log (${rows.length} terbaru)*\n\n${lines.join('\n')}`);
      return true;
    }

    if (cmd === 'carifitur') {
      const keyword = body.trim();
      if (!keyword) {
        await ctx.sendText(`🔎 Gunakan: *${prefix}carifitur <kata kunci>*\nContoh: ${prefix}carifitur sticker`);
        return true;
      }
      const rows = searchCommands(keyword, 20);
      if (!rows.length) {
        await ctx.sendText(`🔎 Tidak ada fitur yang cocok dengan *${truncate(keyword, 60)}*.`);
        return true;
      }
      const lines = rows.map((row) => `• *${prefix}${row.cmd}* — ${row.desc}`);
      await ctx.sendText(`🔎 *Hasil carifitur (${rows.length})*\n\n${lines.join('\n')}`);
      return true;
    }

    if (cmd === 'autobio') {
      const current = getAutoBio();
      const arg = body.trim();
      if (!arg || /^status$/i.test(arg)) {
        await ctx.sendText(
          `📝 *Autobio*: ${current.enabled ? '✅ ON' : '❌ OFF'}\n` +
            `Teks: ${current.text ? truncate(current.text, 139) : '-'}\n\n` +
            `Gunakan: *${prefix}autobio <teks>* atau *${prefix}autobio off*`
        );
        return true;
      }
      if (/^(off|stop|hapus)$/i.test(arg)) {
        setAutoBio({ enabled: false });
        await ctx.sendText('✅ Bio otomatis dinonaktifkan.');
        return true;
      }
      const bio = arg.replace(/^set\s+/i, '').trim();
      if (!bio) {
        await ctx.sendText(`Gunakan: *${prefix}autobio <teks>* (maks ${BioMax()} karakter)`);
        return true;
      }
      if (bio.length > BioMax()) {
        await ctx.sendText(`❌ Bio terlalu panjang (${bio.length}/${BioMax()} karakter).`);
        return true;
      }
      setAutoBio({ enabled: true, text: bio });
      if (typeof ctx.sock?.updateProfileStatus === 'function') {
        try {
          await ctx.sock.updateProfileStatus(bio);
          await ctx.sendText(`✅ Bio otomatis aktif dan bio bot diperbarui:\n${truncate(bio, BioMax())}`);
        } catch (error) {
          await ctx.sendText(`⚠️ Bio otomatis disimpan, tapi gagal update sekarang: ${truncate(error.message, 160)}`);
        }
      } else {
        await ctx.sendText('✅ Bio otomatis disimpan. Perangkat ini tidak mendukung update bio sekarang.');
      }
      return true;
    }

    if (cmd === 'autoread' || cmd === 'autotyping' || cmd === 'anticall') {
      const state = {
        autoread: { get: getAutoRead, set: setAutoRead, label: 'Autoread', desc: 'otomatis menandai pesan sudah dibaca' },
        autotyping: { get: getAutoTyping, set: setAutoTyping, label: 'Autotyping', desc: 'menampilkan status mengetik sebelum balas' },
        anticall: { get: getAntiCall, set: setAntiCall, label: 'Anticall', desc: 'otomatis menolak panggilan masuk' }
      }[cmd];
      const sub = body.trim().toLowerCase();
      if (sub === 'on' || sub === 'off') {
        const enabled = state.set(sub === 'on');
        await ctx.sendText(`✅ *${state.label}* ${enabled ? 'diaktifkan' : 'dinonaktifkan'}.`);
        return true;
      }
      const active = state.get();
      await ctx.sendText(
        `⚙️ *${state.label}*: ${active ? '✅ ON' : '❌ OFF'}\n_${state.desc}_\n\n` +
          `Gunakan: *${prefix}${cmd} on* / *${prefix}${cmd} off*`
      );
      return true;
    }

    if (cmd === 'backup') {
      try {
        const result = createBackup();
        await ctx.sendText(
          `💾 *Backup berhasil*\n\nFile: ${result.name}\nUkuran: ${(result.size / 1024).toFixed(1)} KB\nJumlah backup tersimpan: ${result.count}`
        );
      } catch (error) {
        await ctx.sendText(`❌ Backup gagal: ${truncate(error.message, 160)}`);
      }
      return true;
    }

    if (cmd === 'rekonsiliasi' || cmd === 'reconcile' || cmd === 'dana') {
      const pending = db
        .listPendingPurchases()
        .filter((record) => ['paid_order_failed', 'paid_but_insufficient', 'paid_waiting_admin'].includes(record.status));
      if (!pending.length) {
        await ctx.sendText('✅ Tidak ada dana menggantung yang perlu direkonsiliasi.');
        return true;
      }
      const total = pending.reduce(
        (sum, record) => sum + Number(record.paidCredit ?? record.credited ?? record.price ?? 0),
        0
      );
      const lines = pending.slice(0, 10).map((record) => {
        const amount = Number(record.paidCredit ?? record.credited ?? record.price ?? 0);
        return `• ${record.topupRefId} — ${record.status} — ${formatRupiah(amount)} — ${record.jid}`;
      });
      await ctx.sendText(
        [
          `🧾 *Rekonsiliasi dana* (${pending.length} record)`,
          '',
          ...lines,
          ...(pending.length > 10 ? [`… dan ${pending.length - 10} lainnya`] : []),
          '',
          `Total: *${formatRupiah(total)}*`,
          `Tandai selesai: *${prefix}refund <ref>* setelah dana dikembalikan/dikredit manual.`
        ].join('\n')
      );
      return true;
    }

    if (cmd === 'kredit') {
      const parts = body.trim().split(/\s+/);
      const target = parts[0] || '';
      const nominal = Number(parts[1]);
      if (!target || !Number.isFinite(nominal) || nominal <= 0) {
        await ctx.sendText(`Gunakan: *${prefix}kredit <nomor|jid> <nominal> [catatan]*`);
        return true;
      }
      const jid = target.includes('@') ? target : `${target.replace(/\D/g, '')}@s.whatsapp.net`;
      const mutation = db.addCreditMutation({
        type: 'credit',
        jid,
        amount: nominal,
        note: parts.slice(2).join(' '),
        by: ctx.senderNumber || null
      });
      await ctx.sendText(
        `✅ Kredit manual dicatat.\n\nID: ${mutation.id}\nUser: ${jid}\nNominal: ${formatRupiah(nominal)}\nCatatan: ${mutation.note || '-'}`
      );
      return true;
    }

    if (cmd === 'refund') {
      const parts = body.trim().split(/\s+/);
      const refId = parts[0] || '';
      if (!refId) {
        await ctx.sendText(`Gunakan: *${prefix}refund <ref> [catatan]*`);
        return true;
      }
      const pending = db.getPendingPurchase(refId);
      const record = pending || db.getTopup(refId);
      if (!record) {
        await ctx.sendText(`Order/top up *${refId}* tidak ditemukan.`);
        return true;
      }
      const alreadyRefunded =
        pending?.status === 'refunded_manual' ||
        db.listCreditMutations().some((item) => item.type === 'refund' && item.refId === refId);
      if (alreadyRefunded) {
        await ctx.sendText(
          `ℹ️ Refund manual untuk *${refId}* sudah dicatat sebelumnya${pending?.refundNote ? ` (catatan: ${pending.refundNote})` : ''}. Tidak dicatat ulang.`
        );
        return true;
      }
      const amount = Number(record.paidCredit ?? record.credited ?? record.price ?? record.amount ?? 0);
      if (!Number.isFinite(amount) || amount <= 0) {
        await ctx.sendText(`Nominal refund untuk *${refId}* tidak diketahui. Cek record dulu.`);
        return true;
      }
      const note = parts.slice(1).join(' ');
      const mutation = db.addCreditMutation({
        type: 'refund',
        refId,
        jid: record.jid || '',
        amount,
        note,
        by: ctx.senderNumber || null
      });
      if (pending) {
        db.updatePendingPurchase(refId, { status: 'refunded_manual', refundedAt: Date.now(), refundNote: note });
      }
      await ctx.sendText(
        `✅ Refund manual dicatat.\n\nID: ${mutation.id}\nRef: ${refId}\nNominal: ${formatRupiah(amount)}\nCatatan: ${note || '-'}`
      );
      return true;
    }

    // plugins / pluginlist
    const names = Object.keys(ctx.plugins || {}).sort();
    if (!names.length) {
      await ctx.sendText('Belum ada plugin yang dimuat.');
      return true;
    }
    const lines = names.map((name, index) => {
      const active = ctx.config?.features?.[name] !== false;
      return `${index + 1}. ${name} — ${active ? '✅ aktif' : '❌ nonaktif'}`;
    });
    await ctx.sendText(`🧩 *Plugin (${names.length})*\n\n${lines.join('\n')}`);
    return true;
  }
};
