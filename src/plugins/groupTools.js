import config from '../../config.js';
import { footerText, formatUptime, truncate } from '../helpers.js';
import {
  addGroupNote,
  deleteGroupNote,
  digitsOf,
  getGroupNote,
  getGroupMute,
  getGroupSettings,
  isBotIdentity,
  isParticipantAdmin,
  listGroupMutes,
  listGroupNotes,
  parseDurationMs,
  parseGroupCommand,
  participantJid,
  removeGroupMute,
  resolveMember,
  sameMember,
  setGroupMute,
  updateGroupSettings,
  userPart,
  wibDateKey
} from '../services/groupStore.js';
import { restoreGcTimers, setGcSockProvider } from '../services/groupTimer.js';

/**
 * Fitur grup tambahan (akszyn): catatan, mute member, anti-hapus/edit,
 * tag admin, pesan sementara, pin, permintaan gabung, giveaway, absen.
 */

const COMMANDS = new Set([
  'note',
  'addnote',
  'delnote',
  'listnote',
  'mute',
  'unmute',
  'listmute',
  'antidelete',
  'antiedit',
  'tagadmin',
  'ephemeral',
  'pin',
  'unpin',
  'listreq',
  'acc',
  'tolakreq',
  'giveaway',
  'ikut',
  'gapeserta',
  'gaend',
  'gabatal',
  'absen',
  'listabsen',
  'resetabsen',
  'addcmd',
  'delcmd',
  'listcmd'
]);

// Nama yang tidak boleh dipakai perintah buatan (bentrok dengan perintah bawaan).
const RESERVED_CUSTOM = new Set([
  ...COMMANDS,
  'kick',
  'remove',
  'tendang',
  'add',
  'addmember',
  'promote',
  'demote',
  'tagall',
  'all',
  'hidetag',
  'ht',
  'linkgc',
  'resetlinkgc',
  'open',
  'close',
  'groupinfo',
  'infogc',
  'setnamegc',
  'setdeskgc',
  'setppgc',
  'getppgc',
  'poll',
  'listadmin',
  'afk',
  'antilink',
  'antitoxic',
  'antisticker',
  'antidocument',
  'antimedia',
  'slowmode',
  'warn',
  'listwarn',
  'resetwarn',
  'setmaxwarn',
  'addtoxic',
  'deltoxic',
  'listtoxic',
  'welcome',
  'goodbye',
  'setwelcome',
  'setgoodbye',
  'rulesgrup',
  'setrulesgrup',
  'resetrulesgrup',
  'menu',
  'help',
  'bantuan',
  'owner',
  'katalog',
  'topup',
  'riwayat',
  'saldo',
  'admin',
  'stop'
]);
const MAX_CUSTOM_CMDS = 30;
const MAX_CUSTOM_TEXT = 1000;
const CUSTOM_NAME_RE = /^[a-z0-9_-]{1,20}$/;

const MAX_MUTE_MS = 30 * 86_400_000;
const MAX_GIVEAWAY_MS = 7 * 86_400_000;
const MAX_GIVEAWAY_PARTICIPANTS = 2000;

const tag = (jid) => `@${userPart(jid)}`;

function pickTarget(ctx) {
  if (ctx.quoted?.sender) return ctx.quoted.sender;
  if (ctx.mentionedJids.length) return ctx.mentionedJids[0];
  const arg = ctx.args.find((item) => /^\d{6,}$/.test(item.replace(/^@/, '')));
  if (arg) {
    const digits = String(arg).replace(/\D/g, '');
    return `${digits.startsWith('0') ? `62${digits.slice(1)}` : digits}@s.whatsapp.net`;
  }
  return null;
}

function senderOf(ctx) {
  const member =
    ctx.senderMember ||
    resolveMember(ctx.participants, [ctx.sender, ctx.senderActionJid, ...(ctx.senderIds || [])].filter(Boolean));
  return {
    member,
    mentionJid: member?.mentionJid || ctx.sender,
    actionJid: member?.actionJid || ctx.senderActionJid || ctx.sender
  };
}

function adminMentionJids(participants = []) {
  return [
    ...new Set(
      participants
        .filter(isParticipantAdmin)
        .map((participant) => resolveMember([participant], [participantJid(participant)])?.mentionJid || participantJid(participant))
        .filter(Boolean)
    )
  ];
}

async function finishGiveaway(ctx, giveaway) {
  const participants = Array.isArray(giveaway.participants) ? giveaway.participants : [];
  const pool = [...new Set(participants.filter(Boolean))];
  const winnerCount = Math.min(Math.max(Number.parseInt(giveaway.winners, 10) || 1, 1), pool.length);
  const winners = [];
  for (let index = 0; index < winnerCount; index += 1) {
    const picked = Math.floor(Math.random() * pool.length);
    winners.push(pool.splice(picked, 1)[0]);
  }
  const updated = {
    ...giveaway,
    participants: Array.isArray(giveaway.participants) ? giveaway.participants : [],
    winnersList: winners,
    done: true,
    endedAt: Date.now(),
    cancelled: false
  };
  updateGroupSettings(ctx.jid, { giveaway: updated });

  if (!winners.length) {
    await ctx.reply(
      `🎁 *Giveaway selesai*\n\nHadiah: ${truncate(giveaway.prize, 200)}\nPeserta: 0\n\nTidak ada pemenang karena belum ada peserta.`
    );
    return;
  }
  await ctx.reply(
    `🎉 *GIVEAWAY SELESAI*\n\nHadiah: ${truncate(giveaway.prize, 200)}\nPemenang: ${winners.map(tag).join(', ')}\n\n${footerText()}`,
    { mentions: winners }
  );
}

export default {
  name: 'groupTools',
  description:
    'Fitur grup tambahan: catatan, mute member, antidelete/antiedit, tagadmin, ephemeral, pin, permintaan gabung, giveaway, absen, perintah buatan.',

  init(ctx = {}) {
    if (typeof ctx.getSock === 'function') setGcSockProvider(ctx.getSock);
    restoreGcTimers();
  },

  async onMessage(ctx, { text }) {
    if (!ctx.isGroup) return false;
    if (!config.features.groupTools) return false;

    const raw = String(text || '').trim();
    const prefix = config.bot.prefix || '!';
    const parsed = parseGroupCommand(raw, prefix);
    const cmd = parsed?.cmd || '';
    const rest = parsed?.rest || '';
    const args = parsed?.args || [];

    if (!ctx.groupMetadata) {
      if (parsed && COMMANDS.has(cmd)) {
        await ctx.reply('❌ Info grup belum bisa diambil dari WhatsApp. Coba lagi sebentar.');
        return true;
      }
      return false;
    }

    let settings = getGroupSettings(ctx.jid);

    // Giveaway berakhir otomatis saat ada pesan grup berikutnya.
    if (settings.giveaway && !settings.giveaway.done && Date.now() >= Number(settings.giveaway.until || 0)) {
      await finishGiveaway(ctx, settings.giveaway);
      settings = getGroupSettings(ctx.jid);
    }

    // Perintah buatan grup: dipicu saat member mengetik prefix + nama perintah.
    const custom = parsed && cmd && settings.customCmds?.[cmd] ? settings.customCmds[cmd] : null;
    if (custom && !COMMANDS.has(cmd)) {
      await ctx.reply(truncate(custom.text, MAX_CUSTOM_TEXT));
      return true;
    }

    if (!parsed || !COMMANDS.has(cmd)) return false;

    const requireAdmin = async () => {
      await ctx.reply('❌ Perintah ini khusus admin grup.');
      return true;
    };
    const requireBotAdmin = async () => {
      await ctx.reply('❌ Bot harus jadi admin grup untuk perintah ini.');
      return true;
    };

    // ---------- Perintah buatan grup ----------
    if (cmd === 'addcmd') {
      if (!ctx.isAdmin) return requireAdmin();
      const name = String(args[0] || '').toLowerCase();
      const content = rest.slice(String(args[0] || '').length).trim();
      if (!name || !content) {
        await ctx.reply(`Gunakan: *${prefix}addcmd <nama> <isi>*\nContoh: *${prefix}addcmd sapa Halo dari bot*`);
        return true;
      }
      if (!CUSTOM_NAME_RE.test(name)) {
        await ctx.reply('❌ Nama perintah: huruf kecil, angka, _ atau - (maks 20 karakter).');
        return true;
      }
      if (RESERVED_CUSTOM.has(name)) {
        await ctx.reply(`❌ Nama *${name}* sudah dipakai perintah bawaan. Pilih nama lain.`);
        return true;
      }
      if (content.length > MAX_CUSTOM_TEXT) {
        await ctx.reply(`❌ Isi perintah terlalu panjang (${content.length}/${MAX_CUSTOM_TEXT} karakter).`);
        return true;
      }
      const customCmds = { ...(settings.customCmds || {}) };
      if (!customCmds[name] && Object.keys(customCmds).length >= MAX_CUSTOM_CMDS) {
        await ctx.reply(`❌ Perintah buatan sudah penuh (maksimal ${MAX_CUSTOM_CMDS}). Hapus yang lain dulu.`);
        return true;
      }
      const existed = Boolean(customCmds[name]);
      const sender = senderOf(ctx);
      customCmds[name] = { text: content, by: sender.mentionJid, at: Date.now() };
      updateGroupSettings(ctx.jid, { customCmds });
      settings = getGroupSettings(ctx.jid);
      await ctx.reply(
        `✅ Perintah *${prefix}${name}* ${existed ? 'diperbarui' : 'ditambahkan'}.\nCoba ketik *${prefix}${name}* untuk memicu.`
      );
      return true;
    }

    if (cmd === 'delcmd') {
      if (!ctx.isAdmin) return requireAdmin();
      const name = String(args[0] || '').toLowerCase();
      const customCmds = { ...(settings.customCmds || {}) };
      if (!name || !customCmds[name]) {
        await ctx.reply(`Gunakan: *${prefix}delcmd <nama>*\nLihat daftar: *${prefix}listcmd*`);
        return true;
      }
      delete customCmds[name];
      updateGroupSettings(ctx.jid, { customCmds });
      settings = getGroupSettings(ctx.jid);
      await ctx.reply(`🗑️ Perintah *${prefix}${name}* dihapus.`);
      return true;
    }

    if (cmd === 'listcmd') {
      const names = Object.keys(settings.customCmds || {}).sort();
      if (!names.length) {
        await ctx.reply(`Belum ada perintah buatan. Admin bisa menambah dengan *${prefix}addcmd <nama> <isi>*.`);
        return true;
      }
      const lines = names.map(
        (name, index) => `${index + 1}. *${prefix}${name}* — ${truncate(settings.customCmds[name].text.replace(/\s+/g, ' '), 50)}`
      );
      await ctx.reply(`⌨️ *Perintah Buatan (${names.length})*\n\n${lines.join('\n')}`);
      return true;
    }

    // ---------- Anti-hapus & anti-edit ----------
    if (cmd === 'antidelete' || cmd === 'antiedit') {
      if (!ctx.isAdmin) return requireAdmin();
      const sub = (args[0] || '').toLowerCase();
      if (sub !== 'on' && sub !== 'off') {
        await ctx.reply(
          `Status *${cmd}*: ${settings[cmd] ? '✅ ON' : '❌ OFF'}\n\nGunakan: *${prefix}${cmd} on* atau *${prefix}${cmd} off*`
        );
        return true;
      }
      updateGroupSettings(ctx.jid, { [cmd]: sub === 'on' });
      await ctx.reply(`✅ *${cmd}* ${sub === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    }

    // ---------- Catatan grup ----------
    if (cmd === 'addnote') {
      if (!ctx.isAdmin) return requireAdmin();
      const name = args[0] || '';
      const content = rest.slice(name.length).trim();
      if (!name || !content) {
        await ctx.reply(`Gunakan: *${prefix}addnote <nama> <isi>*\nContoh: *${prefix}addnote aturan Dilarang spam*`);
        return true;
      }
      const result = addGroupNote(ctx.jid, name, content);
      if (!result.ok) {
        await ctx.reply(
          result.reason === 'limit'
            ? `❌ Catatan grup sudah penuh (maksimal 50). Hapus catatan lain dulu.`
            : `❌ Nama catatan tidak valid. Pakai huruf kecil, angka, _ atau - (maks 20 karakter).`
        );
        return true;
      }
      await ctx.reply(`✅ Catatan *${result.key}* disimpan. Lihat dengan *${prefix}note ${result.key}*.`);
      return true;
    }

    if (cmd === 'delnote') {
      if (!ctx.isAdmin) return requireAdmin();
      const removed = deleteGroupNote(ctx.jid, args[0] || '');
      await ctx.reply(removed ? `✅ Catatan *${args[0]}* dihapus.` : `ℹ️ Catatan tidak ditemukan.`);
      return true;
    }

    if (cmd === 'note') {
      const name = args[0] || '';
      if (!name) {
        await ctx.reply(`Gunakan: *${prefix}note <nama>*\nLihat semua: *${prefix}listnote*`);
        return true;
      }
      const content = getGroupNote(ctx.jid, name);
      await ctx.reply(content || `ℹ️ Catatan *${truncate(name, 20)}* tidak ditemukan.`);
      return true;
    }

    if (cmd === 'listnote') {
      const notes = listGroupNotes(ctx.jid);
      if (!notes.length) {
        await ctx.reply(`Belum ada catatan grup. Admin bisa menambah dengan *${prefix}addnote <nama> <isi>*.`);
        return true;
      }
      const lines = notes
        .slice(0, 30)
        .map((note, index) => `${index + 1}. *${note.name}* — ${truncate(note.text.replace(/\s+/g, ' '), 60)}`);
      await ctx.reply(
        `📝 *CATATAN GRUP (${notes.length})*\n\n${lines.join('\n')}${notes.length > 30 ? '\n…' : ''}\n\nBuka: *${prefix}note <nama>*`
      );
      return true;
    }

    // ---------- Mute member ----------
    if (cmd === 'mute' || cmd === 'unmute') {
      if (!ctx.isAdmin) return requireAdmin();
      const target = pickTarget(ctx);
      if (!target) {
        await ctx.reply(
          `Gunakan: *${prefix}${cmd} @user${cmd === 'mute' ? ' [durasi]' : ''}*\nContoh: *${prefix}mute @user 10m*`
        );
        return true;
      }
      const targetMember = ctx.participants ? resolveMember(ctx.participants, [target]) : null;
      if (!targetMember) {
        await ctx.reply('❌ Target tidak ditemukan di grup ini.');
        return true;
      }
      const targetJid = targetMember.mentionJid || target;
      const sender = senderOf(ctx);
      if (sender.member && sameMember(sender.member, targetMember)) {
        await ctx.reply('❌ Tidak bisa menargetkan diri sendiri.');
        return true;
      }
      if (targetMember.isAdmin) {
        await ctx.reply('❌ Tidak bisa mute admin grup.');
        return true;
      }
      if (isBotIdentity(ctx.sock, [targetJid, targetMember.actionJid, target].filter(Boolean))) {
        await ctx.reply('❌ Tidak bisa mute bot sendiri.');
        return true;
      }

      if (cmd === 'unmute') {
        const removed = removeGroupMute(ctx.jid, targetJid);
        await ctx.reply(removed ? `🔊 ${tag(targetJid)} tidak lagi dimute.` : `ℹ️ ${tag(targetJid)} tidak sedang dimute.`, {
          mentions: [targetJid]
        });
        return true;
      }

      const durationToken = args.find(
        (item) => !item.startsWith('@') && /^\d+[a-z]*$/i.test(item) && parseDurationMs(item)
      );
      let durationMs = 3_600_000;
      if (durationToken) {
        durationMs = parseDurationMs(durationToken);
        if (durationMs > MAX_MUTE_MS) {
          await ctx.reply('❌ Durasi mute maksimal 30 hari.\nContoh: *10m*, *2h*, *1d*.');
          return true;
        }
      }
      setGroupMute(ctx.jid, targetJid, Date.now() + durationMs, sender.mentionJid);
      await ctx.reply(
        `🔇 ${tag(targetJid)} dimute selama ${formatUptime(durationMs / 1000)}.\nPesan dari member yang dimute akan dihapus otomatis.`,
        { mentions: [targetJid] }
      );
      return true;
    }

    if (cmd === 'listmute') {
      if (!ctx.isAdmin) return requireAdmin();
      const mutes = listGroupMutes(ctx.jid);
      if (!mutes.length) {
        await ctx.reply('✅ Tidak ada member yang sedang dimute.');
        return true;
      }
      const lines = mutes
        .slice(0, 40)
        .map((item, index) => `${index + 1}. @${item.user} — sisa ${formatUptime(Math.max(0, (item.until - Date.now()) / 1000))}`);
      await ctx.reply(`🔇 *Daftar Mute (${mutes.length})*\n\n${lines.join('\n')}`, {
        mentions: mutes.slice(0, 40).map((item) => item.user)
      });
      return true;
    }

    // ---------- Tag admin ----------
    if (cmd === 'tagadmin') {
      const mentions = adminMentionJids(ctx.participants || []);
      if (!mentions.length) {
        await ctx.reply('Tidak ada admin di grup ini.');
        return true;
      }
      const body = rest || 'Tag Admin';
      await ctx.reply(`${truncate(body, 500)}\n\n${mentions.map(tag).join(' ')}`, { mentions });
      return true;
    }

    // ---------- Pesan sementara (ephemeral) ----------
    if (cmd === 'ephemeral') {
      if (!ctx.isAdmin) return requireAdmin();
      if (!ctx.botIsAdmin) return requireBotAdmin();
      const modes = { off: 0, '0': 0, '1d': 86_400, '7d': 604_800, '90d': 7_776_000 };
      const arg = (args[0] || '').toLowerCase();
      if (!arg) {
        const current = Number(ctx.groupMetadata?.ephemeralDuration || 0);
        await ctx.reply(
          `🕒 *Pesan sementara*: ${current ? `${Math.round(current / 86_400)} hari` : '❌ OFF'}\n\nGunakan: *${prefix}ephemeral off|1d|7d|90d*`
        );
        return true;
      }
      if (!(arg in modes)) {
        await ctx.reply(`Gunakan: *${prefix}ephemeral off|1d|7d|90d*`);
        return true;
      }
      try {
        await ctx.sock.groupToggleEphemeral(ctx.jid, modes[arg]);
        await ctx.reply(modes[arg] ? `✅ Pesan sementara diaktifkan (${arg}).` : '✅ Pesan sementara dinonaktifkan.');
      } catch (error) {
        await ctx.reply(`❌ Gagal ubah pesan sementara: ${error.message}`);
      }
      return true;
    }

    // ---------- Pin / unpin pesan ----------
    if (cmd === 'pin' || cmd === 'unpin') {
      if (!ctx.isAdmin) return requireAdmin();
      if (!ctx.botIsAdmin) return requireBotAdmin();
      const quotedId = ctx.quoted?.key?.id;
      if (!quotedId) {
        await ctx.reply(
          `Reply pesan yang mau ${cmd === 'pin' ? 'disematkan' : 'dilepas sematannya'} dengan *${prefix}${cmd}*.`
        );
        return true;
      }
      const key = { remoteJid: ctx.jid, id: String(quotedId), fromMe: false };
      if (ctx.quoted.key.participant) key.participant = ctx.quoted.key.participant;
      try {
        await ctx.sock.sendMessage(
          ctx.jid,
          cmd === 'pin' ? { pin: key, type: 1, time: 7 * 86_400 } : { pin: key, type: 2 }
        );
        await ctx.reply(cmd === 'pin' ? '📌 Pesan disematkan.' : '📍 Sematan pesan dilepas.');
      } catch (error) {
        await ctx.reply(`❌ Gagal ${cmd === 'pin' ? 'sematkan' : 'lepas sematan'} pesan: ${error.message}`);
      }
      return true;
    }

    // ---------- Permintaan bergabung ----------
    if (cmd === 'listreq' || cmd === 'acc' || cmd === 'tolakreq') {
      if (!ctx.isAdmin) return requireAdmin();
      if (!ctx.botIsAdmin) return requireBotAdmin();
      let pending;
      try {
        pending = await ctx.sock.groupRequestParticipantsList(ctx.jid);
      } catch (error) {
        await ctx.reply(`❌ Gagal ambil permintaan bergabung: ${error.message}`);
        return true;
      }
      pending = Array.isArray(pending) ? pending.filter((item) => item?.jid) : [];
      if (!pending.length) {
        await ctx.reply('✅ Tidak ada permintaan bergabung.');
        return true;
      }

      if (cmd === 'listreq') {
        const shown = pending.slice(0, 30);
        const lines = shown.map((item, index) => `${index + 1}. @${userPart(item.jid)}`);
        await ctx.reply(
          `📥 *Permintaan Bergabung (${pending.length})*\n\n${lines.join('\n')}${pending.length > 30 ? '\n…' : ''}\n\n` +
            `Setujui: *${prefix}acc <nomor|all>*\nTolak: *${prefix}tolakreq <nomor|all>*`,
          { mentions: shown.map((item) => item.jid) }
        );
        return true;
      }

      const arg = (args[0] || '').toLowerCase();
      let targets = [];
      if (arg === 'all') {
        targets = pending.map((item) => item.jid);
      } else {
        let digits = arg.replace(/\D/g, '');
        if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
        if (!digits) {
          await ctx.reply(`Gunakan: *${prefix}${cmd} <nomor|all>*\nContoh: *${prefix}${cmd} 6281234567890*`);
          return true;
        }
        targets = pending.filter((item) => digitsOf(item.jid) === digits).map((item) => item.jid);
      }
      if (!targets.length) {
        await ctx.reply(`❌ Nomor tidak ada di daftar permintaan. Cek dengan *${prefix}listreq*.`);
        return true;
      }
      const action = cmd === 'acc' ? 'approve' : 'reject';
      try {
        const result = await ctx.sock.groupRequestParticipantsUpdate(ctx.jid, targets, action);
        const failed = Array.isArray(result) ? result.filter((item) => Number(item?.status) >= 400).length : 0;
        const ok = targets.length - failed;
        await ctx.reply(
          `${cmd === 'acc' ? '✅' : '🚫'} ${ok} permintaan ${cmd === 'acc' ? 'disetujui' : 'ditolak'}.` +
            (failed ? `\n⚠️ ${failed} gagal diproses.` : '')
        );
      } catch (error) {
        await ctx.reply(`❌ Gagal ${cmd === 'acc' ? 'menyetujui' : 'menolak'} permintaan: ${error.message}`);
      }
      return true;
    }

    // ---------- Giveaway ----------
    if (cmd === 'giveaway') {
      if (!ctx.isAdmin) return requireAdmin();
      if (settings.giveaway && !settings.giveaway.done) {
        await ctx.reply(
          `⚠️ Masih ada giveaway aktif (hadiah: ${truncate(settings.giveaway.prize, 100)}).\n` +
            `Akhiri: *${prefix}gaend* • Batalkan: *${prefix}gabatal*`
        );
        return true;
      }
      const parts = rest.split('|').map((part) => part.trim());
      const prize = parts[0] || '';
      const durationMs = parseDurationMs(parts[1] || '');
      if (!prize || !durationMs) {
        await ctx.reply(
          `Gunakan: *${prefix}giveaway <hadiah> | <durasi> | [pemenang]*\n` +
            `Contoh: *${prefix}giveaway Pulsa 10rb | 10m | 1*\n` +
            `Durasi: 30s, 10m, 2h, 1d (maks 7 hari).`
        );
        return true;
      }
      if (durationMs > MAX_GIVEAWAY_MS) {
        await ctx.reply('❌ Durasi giveaway maksimal 7 hari.');
        return true;
      }
      const winners = Math.min(Math.max(Number.parseInt(parts[2], 10) || 1, 1), 20);
      const sender = senderOf(ctx);
      const giveaway = {
        prize: truncate(prize, 200),
        until: Date.now() + durationMs,
        winners,
        participants: [],
        by: sender.mentionJid,
        createdAt: Date.now(),
        done: false
      };
      updateGroupSettings(ctx.jid, { giveaway });
      await ctx.reply(
        `🎁 *GIVEAWAY DIMULAI!*\n\nHadiah: ${giveaway.prize}\nPemenang: ${winners}\n` +
          `Berakhir: ${formatUptime(durationMs / 1000)} lagi\n\nIkut dengan mengetik *${prefix}ikut*`
      );
      return true;
    }

    if (cmd === 'ikut') {
      const giveaway = settings.giveaway;
      if (!giveaway || giveaway.done) {
        await ctx.reply('ℹ️ Tidak ada giveaway yang sedang berjalan.');
        return true;
      }
      const sender = senderOf(ctx);
      const me = sender.mentionJid;
      const participants = Array.isArray(giveaway.participants) ? giveaway.participants : [];
      const already = participants.some(
        (item) => userPart(item) === userPart(me) || (digitsOf(item) && digitsOf(item) === digitsOf(me))
      );
      if (already) {
        await ctx.reply(`ℹ️ ${tag(me)} sudah ikut giveaway ini.`, { mentions: [me] });
        return true;
      }
      if (participants.length >= MAX_GIVEAWAY_PARTICIPANTS) {
        await ctx.reply('❌ Peserta giveaway sudah penuh.');
        return true;
      }
      updateGroupSettings(ctx.jid, { giveaway: { ...giveaway, participants: [...participants, me] } });
      await ctx.reply(
        `✅ ${tag(me)} ikut giveaway *${truncate(giveaway.prize, 100)}*! (${participants.length + 1} peserta)`,
        { mentions: [me] }
      );
      return true;
    }

    if (cmd === 'gapeserta') {
      const giveaway = settings.giveaway;
      if (!giveaway || giveaway.done) {
        await ctx.reply('ℹ️ Tidak ada giveaway yang sedang berjalan.');
        return true;
      }
      const participants = Array.isArray(giveaway.participants) ? giveaway.participants : [];
      const shown = participants.slice(0, 30);
      await ctx.reply(
        `👥 *Peserta Giveaway* (${participants.length})\n\n${shown.map(tag).join(', ') || '-'}${
          participants.length > 30 ? '\n…' : ''
        }`,
        { mentions: shown }
      );
      return true;
    }

    if (cmd === 'gaend') {
      if (!ctx.isAdmin) return requireAdmin();
      const giveaway = settings.giveaway;
      if (!giveaway || giveaway.done) {
        await ctx.reply('ℹ️ Tidak ada giveaway yang sedang berjalan.');
        return true;
      }
      await finishGiveaway(ctx, giveaway);
      return true;
    }

    if (cmd === 'gabatal') {
      if (!ctx.isAdmin) return requireAdmin();
      const giveaway = settings.giveaway;
      if (!giveaway || giveaway.done) {
        await ctx.reply('ℹ️ Tidak ada giveaway yang sedang berjalan.');
        return true;
      }
      updateGroupSettings(ctx.jid, { giveaway: { ...giveaway, done: true, cancelled: true, endedAt: Date.now() } });
      await ctx.reply(`❌ Giveaway dibatalkan. Hadiah: ${truncate(giveaway.prize, 200)}`);
      return true;
    }

    // ---------- Absen harian ----------
    if (cmd === 'absen' || cmd === 'listabsen' || cmd === 'resetabsen') {
      const today = wibDateKey();
      const users = settings.absen?.date === today ? { ...(settings.absen.users || {}) } : {};
      const sender = senderOf(ctx);
      const me = sender.mentionJid;
      const key = digitsOf(me) || userPart(me);

      if (cmd === 'listabsen') {
        const entries = Object.values(users);
        if (!entries.length) {
          await ctx.reply(`Belum ada yang absen hari ini (${today}). Ketik *${prefix}absen* untuk absen.`);
          return true;
        }
        const shown = entries.slice(0, 30);
        const lines = shown.map((entry, index) => {
          const note = entry.note ? ` — ${truncate(entry.note, 40)}` : '';
          return `${index + 1}. ${tag(entry.jid)}${note}`;
        });
        await ctx.reply(`📝 *ABSEN ${today}* (${entries.length})\n\n${lines.join('\n')}${entries.length > 30 ? '\n…' : ''}`, {
          mentions: shown.map((entry) => entry.jid)
        });
        return true;
      }

      if (cmd === 'resetabsen') {
        if (!ctx.isAdmin) return requireAdmin();
        updateGroupSettings(ctx.jid, { absen: { date: today, users: {} } });
        await ctx.reply(`✅ Daftar absen hari ini (${today}) direset.`);
        return true;
      }

      if (users[key]) {
        await ctx.reply(`✅ ${tag(me)} sudah absen hari ini (${today}).`, { mentions: [me] });
        return true;
      }
      users[key] = {
        jid: me,
        name: truncate(ctx.message?.pushName || '', 40),
        note: truncate(rest, 100),
        at: Date.now()
      };
      updateGroupSettings(ctx.jid, { absen: { date: today, users } });
      await ctx.reply(
        `📝 *ABSEN ${today}* (${Object.keys(users).length})\n\n${tag(me)} tercatat hadir.${rest ? `\nKeterangan: ${truncate(rest, 100)}` : ''}`,
        { mentions: [me] }
      );
      return true;
    }

    return false;
  }
};
