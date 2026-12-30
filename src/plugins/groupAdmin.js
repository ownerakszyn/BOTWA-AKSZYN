import config from '../../config.js';
import { downloadMediaMessage } from 'baileys';
import { footerText, formatDateTimeLoose, formatUptime, truncate } from '../helpers.js';
import {
  collectBotIds,
  isParticipantAdmin,
  parseDurationMs,
  parseGroupCommand,
  participantJid,
  resolveMember,
  sameMember,
  sameUser
} from '../services/groupStore.js';
import { MAX_GC_TIMER_MS, clearGroupTimer, setGroupTimer } from '../services/groupTimer.js';

/**
 * Perintah admin grup (akszyn).
 * kick, add, promote, demote, tagall, hidetag/ht, linkgc, resetlinkgc,
 * open, close, groupinfo, setnamegc, setdeskgc, setppgc, getppgc, poll, listadmin.
 */

const COMMANDS = new Map([
  ['kick', 'kick'],
  ['remove', 'kick'],
  ['tendang', 'kick'],
  ['add', 'add'],
  ['addmember', 'add'],
  ['promote', 'promote'],
  ['demote', 'demote'],
  ['tagall', 'tagall'],
  ['all', 'tagall'],
  ['hidetag', 'hidetag'],
  ['ht', 'hidetag'],
  ['linkgc', 'linkgc'],
  ['resetlinkgc', 'resetlinkgc'],
  ['open', 'open'],
  ['close', 'close'],
  ['groupinfo', 'groupinfo'],
  ['infogc', 'groupinfo'],
  ['setnamegc', 'setnamegc'],
  ['setdeskgc', 'setdeskgc'],
  ['setppgc', 'setppgc'],
  ['getppgc', 'getppgc'],
  ['poll', 'poll'],
  ['listadmin', 'listadmin']
]);

function resolveTarget(ctx) {
  const m = ctx.message;
  if (ctx.quoted?.sender) return ctx.quoted.sender;
  if (ctx.mentionedJids.length) return ctx.mentionedJids[0];
  const arg = ctx.args.find((item) => /\d{6,}/.test(item));
  if (arg) return `${arg.replace(/\D/g, '')}@s.whatsapp.net`;
  return null;
}

function mentionJidsOf(participants = []) {
  return participants
    .map((participant) => resolveMember([participant], [participantJid(participant)])?.mentionJid || participantJid(participant))
    .filter(Boolean);
}

function mentionTag(jid) {
  return `@${String(jid || '').split('@')[0].split(':')[0]}`;
}

function formatDate(seconds) {
  if (!seconds) return '-';
  const date = new Date(Number(seconds) * 1000);
  if (Number.isNaN(date.getTime())) return '-';
  return formatDateTimeLoose(date.toISOString());
}

async function deleteOrReply(ctx, text, options) {
  return ctx.reply(text, options);
}

export default {
  name: 'groupAdmin',
  description: 'Perintah admin grup: kick, add, promote, demote, tagall, hidetag, linkgc, open/close, info, set nama/desk/pp, poll.',

  async onMessage(ctx, { text }) {
    if (!ctx.isGroup) return false;
    if (!config.features.groupAdmin) return false;

    const prefix = config.bot.prefix || '!';
    const parsed = parseGroupCommand(text, prefix);
    if (!parsed) return false;
    const cmd = COMMANDS.get(parsed.cmd);
    if (!cmd) return false;

    const rest = parsed.rest;
    const args = parsed.args;
    if (!ctx.groupMetadata) {
      await ctx.reply('❌ Info grup belum bisa diambil dari WhatsApp. Coba lagi sebentar.');
      return true;
    }
    const meta = ctx.groupMetadata;

    const denyAdmin = async () => {
      await ctx.reply('❌ Perintah ini khusus admin grup.');
      return true;
    };
    const denyBot = async () => {
      await ctx.reply('❌ Bot harus jadi admin grup untuk perintah ini.');
      return true;
    };

    if (cmd === 'tagall' || cmd === 'hidetag') {
      if (!ctx.isAdmin) return denyAdmin();
      const participants = meta.participants || [];
      if (!participants.length) {
        await ctx.reply('❌ Tidak ada member di grup ini.');
        return true;
      }
      const mentions = mentionJidsOf(participants);
      const senderMember =
        ctx.senderMember || resolveMember(participants, [ctx.sender, ctx.senderActionJid, ...ctx.senderIds].filter(Boolean));
      const caption = rest || 'Tag All Members';

      if (cmd === 'hidetag') {
        const quotedContent = ctx.quoted?.message || null;
        const quotedType = ctx.quoted?.type;
        if (quotedContent && ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'].includes(quotedType)) {
          try {
            const buffer = await downloadMediaMessage(
              { key: ctx.quoted.key, message: quotedContent },
              'buffer',
              {},
              { logger: ctx.logger, reuploadRequest: ctx.sock?.updateMediaMessage }
            );
            const media = quotedContent[quotedType] || {};
            if (quotedType === 'imageMessage') {
              await ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: rest || media.caption || '', mentions });
              return true;
            }
            if (quotedType === 'videoMessage') {
              await ctx.sock.sendMessage(ctx.jid, { video: buffer, caption: rest || media.caption || '', mentions });
              return true;
            }
            if (quotedType === 'audioMessage') {
              await ctx.sock.sendMessage(ctx.jid, { audio: buffer, mimetype: media.mimetype, ptt: Boolean(media.ptt), mentions });
              if (rest) await ctx.sock.sendMessage(ctx.jid, { text: rest, mentions });
              return true;
            }
            if (quotedType === 'stickerMessage') {
              await ctx.sock.sendMessage(ctx.jid, { sticker: buffer, mentions });
              if (rest) await ctx.sock.sendMessage(ctx.jid, { text: rest, mentions });
              return true;
            }
            await ctx.sock.sendMessage(ctx.jid, {
              document: buffer,
              mimetype: media.mimetype,
              fileName: media.fileName || 'file',
              mentions
            });
            if (rest) await ctx.sock.sendMessage(ctx.jid, { text: rest, mentions });
            return true;
          } catch (error) {
            ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal unduh media hidetag');
          }
        }
        const finalText = rest || ctx.quoted?.text || 'Tag All Members';
        await ctx.sock.sendMessage(ctx.jid, { text: finalText, mentions });
        return true;
      }

      const lines = participants
        .filter((p) => !senderMember || p !== senderMember.participant)
        .map((p) => mentionTag(resolveMember([p], [participantJid(p)])?.mentionJid || participantJid(p)));
      const list = (lines.length ? lines : participants.map((p) => mentionTag(resolveMember([p], [participantJid(p)])?.mentionJid || participantJid(p)))).join('\n');
      await ctx.sock.sendMessage(ctx.jid, {
        text: `*Pesan:* ${caption}\n\n━━━ ${participants.length} MEMBER ━━━\n${list}`,
        mentions
      });
      return true;
    }

    if (cmd === 'groupinfo') {
      const admins = (meta.participants || []).filter(isParticipantAdmin);
      const lines = [
        '👥 *INFO GRUP*',
        '',
        `Nama: ${meta.subject || '-'}`,
        `ID: ${ctx.jid}`,
        `Pemilik: ${meta.owner ? mentionTag(meta.owner) : '-'}`,
        `Dibuat: ${formatDate(meta.creation)}`,
        `Member: ${(meta.participants || []).length}`,
        `Admin: ${admins.length}`,
        `Deskripsi: ${truncate(meta.desc || '-', 300)}`,
        '',
        footerText()
      ];
      await ctx.reply(lines.join('\n'), { mentions: meta.owner ? [meta.owner] : [] });
      return true;
    }

    if (cmd === 'listadmin') {
      const admins = mentionJidsOf((meta.participants || []).filter(isParticipantAdmin));
      if (!admins.length) {
        await ctx.reply('Tidak ada admin di grup ini.');
        return true;
      }
      await ctx.reply(
        `👑 *Daftar Admin (${admins.length})*\n\n${admins.map((jid) => `• ${mentionTag(jid)}`).join('\n')}`,
        { mentions: admins }
      );
      return true;
    }

    if (!ctx.isAdmin) return denyAdmin();

    if (cmd === 'linkgc') {
      if (!ctx.botIsAdmin) return denyBot();
      try {
        const code = await ctx.sock.groupInviteCode(ctx.jid);
        await ctx.reply(`🔗 *Link Grup*\n\nhttps://chat.whatsapp.com/${code}`);
      } catch (error) {
        await ctx.reply(`❌ Gagal ambil link grup: ${error.message}`);
      }
      return true;
    }

    if (cmd === 'resetlinkgc') {
      if (!ctx.botIsAdmin) return denyBot();
      try {
        const code = await ctx.sock.groupRevokeInvite(ctx.jid);
        await ctx.reply(`✅ Link grup direset.\n\nhttps://chat.whatsapp.com/${code}`);
      } catch (error) {
        await ctx.reply(`❌ Gagal reset link grup: ${error.message}`);
      }
      return true;
    }

    if (cmd === 'open' || cmd === 'close') {
      if (!ctx.botIsAdmin) return denyBot();
      let durationMs = null;
      if (rest) {
        durationMs = parseDurationMs(rest);
        if (!durationMs) {
          await ctx.reply(
            `Durasi tidak valid. Contoh: *${prefix}${cmd} 30m* (s = detik, m = menit, h = jam, d = hari, maks 7 hari).`
          );
          return true;
        }
        if (durationMs > MAX_GC_TIMER_MS) {
          await ctx.reply('❌ Durasi maksimal 7 hari.');
          return true;
        }
      }
      try {
        await ctx.sock.groupSettingUpdate(ctx.jid, cmd === 'open' ? 'not_announcement' : 'announcement');
        if (durationMs) {
          const next = cmd === 'open' ? 'close' : 'open';
          setGroupTimer(ctx.jid, next, Date.now() + durationMs);
          await ctx.reply(
            `${cmd === 'open' ? '🔓 Grup dibuka' : '🔒 Grup ditutup'} selama ${formatUptime(durationMs / 1000)}.\n` +
              `Otomatis ${next === 'open' ? 'dibuka' : 'ditutup'} lagi nanti.`
          );
        } else {
          clearGroupTimer(ctx.jid);
          await ctx.reply(
            cmd === 'open'
              ? '✅ Grup dibuka. Semua member bisa mengirim pesan.'
              : '✅ Grup ditutup. Hanya admin yang bisa mengirim pesan.'
          );
        }
      } catch (error) {
        await ctx.reply(`❌ Gagal ubah pengaturan grup: ${error.message}`);
      }
      return true;
    }

    if (cmd === 'setnamegc') {
      if (!ctx.botIsAdmin) return denyBot();
      if (!rest) {
        await ctx.reply(`Gunakan: *${prefix}setnamegc <nama baru>*`);
        return true;
      }
      try {
        await ctx.sock.groupUpdateSubject(ctx.jid, truncate(rest, 100));
        await ctx.reply('✅ Nama grup diperbarui.');
      } catch (error) {
        await ctx.reply(`❌ Gagal ubah nama grup: ${error.message}`);
      }
      return true;
    }

    if (cmd === 'setdeskgc') {
      if (!ctx.botIsAdmin) return denyBot();
      if (!rest) {
        await ctx.reply(`Gunakan: *${prefix}setdeskgc <deskripsi baru>*`);
        return true;
      }
      try {
        await ctx.sock.groupUpdateDescription(ctx.jid, truncate(rest, 500));
        await ctx.reply('✅ Deskripsi grup diperbarui.');
      } catch (error) {
        await ctx.reply(`❌ Gagal ubah deskripsi grup: ${error.message}`);
      }
      return true;
    }

    if (cmd === 'setppgc') {
      if (!ctx.botIsAdmin) return denyBot();
      const content = ctx.message?.message || {};
      const quotedContent = ctx.quoted?.message || null;
      const imageSource = quotedContent?.imageMessage
        ? { key: ctx.quoted.key, message: quotedContent }
        : content.imageMessage
          ? { key: ctx.message.key, message: content }
          : null;
      if (!imageSource) {
        await ctx.reply(`Reply sebuah foto dengan *${prefix}setppgc*, atau kirim foto dengan caption *${prefix}setppgc*.`);
        return true;
      }
      try {
        const buffer = await downloadMediaMessage(
          imageSource,
          'buffer',
          {},
          { logger: ctx.logger, reuploadRequest: ctx.sock?.updateMediaMessage }
        );
        await ctx.sock.updateProfilePicture(ctx.jid, { url: buffer });
        await ctx.reply('✅ Foto profil grup diperbarui.');
      } catch (error) {
        await ctx.reply(`❌ Gagal ubah foto profil grup: ${error.message}`);
      }
      return true;
    }

    if (cmd === 'getppgc') {
      try {
        const url = await ctx.sock.profilePictureUrl(ctx.jid, 'image');
        if (!url) throw new Error('tidak ada foto');
        const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const buffer = Buffer.from(await response.arrayBuffer());
        await ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: `🖼️ Foto profil grup *${meta.subject || ''}*` }, { quoted: ctx.message });
      } catch (error) {
        await ctx.reply('❌ Grup ini tidak punya foto profil atau foto tidak bisa diambil.');
      }
      return true;
    }

    if (cmd === 'poll') {
      const parts = rest.split('|').map((item) => item.trim()).filter(Boolean);
      if (parts.length < 3) {
        await ctx.reply(`Gunakan: *${prefix}poll <pertanyaan> | opsi1 | opsi2* (minimal 2 opsi)`);
        return true;
      }
      try {
        await ctx.sock.sendMessage(ctx.jid, {
          poll: {
            name: truncate(parts[0], 200),
            values: parts.slice(1, 13).map((item) => truncate(item, 100)),
            selectableCount: 1
          }
        });
      } catch (error) {
        await ctx.reply(`❌ Gagal membuat poll: ${error.message}`);
      }
      return true;
    }

    if (cmd === 'kick' || cmd === 'promote' || cmd === 'demote') {
      if (!ctx.botIsAdmin) return denyBot();
      const target = resolveTarget(ctx);
      if (!target) {
        await ctx.reply(`❌ Target tidak ditemukan. Reply pesan user, mention, atau tulis nomor.\nContoh: *${prefix}${cmd} @user*`);
        return true;
      }
      const targetMember = resolveMember(ctx.participants, [target]);
      if (!targetMember) {
        await ctx.reply('❌ User tidak ditemukan di grup ini.');
        return true;
      }
      const senderMember =
        ctx.senderMember || resolveMember(ctx.participants, [ctx.sender, ctx.senderActionJid, ...ctx.senderIds].filter(Boolean));
      const targetMention = targetMember.mentionJid || target;
      const targetActionId = targetMember.actionJid || target;
      const targetIsBot =
        collectBotIds(ctx.sock).some((botId) => targetMember.candidates.some((candidate) => sameUser(botId, candidate))) ||
        collectBotIds(ctx.sock).some((botId) => sameUser(botId, target));
      if ((senderMember && sameMember(senderMember, targetMember)) || (!senderMember && sameUser(ctx.sender, targetMention))) {
        await ctx.reply('❌ Tidak bisa menargetkan diri sendiri.');
        return true;
      }
      if (targetIsBot) {
        await ctx.reply('❌ Tidak bisa menargetkan bot sendiri.');
        return true;
      }
      if (cmd === 'kick' && isParticipantAdmin(targetMember.participant)) {
        await ctx.reply('❌ Tidak bisa kick admin grup.');
        return true;
      }
      try {
        const action = cmd === 'kick' ? 'remove' : cmd === 'promote' ? 'promote' : 'demote';
        const result = await ctx.sock.groupParticipantsUpdate(ctx.jid, [targetActionId], action);
        const failed = Array.isArray(result) && result.some((item) => Number(item?.status) >= 400);
        if (failed) throw new Error('WhatsApp menolak permintaan');
        const labels = {
          kick: 'dikeluarkan dari grup',
          promote: 'dijadikan admin',
          demote: 'diturunkan dari admin'
        };
        await ctx.reply(`✅ ${mentionTag(targetMention)} ${labels[cmd]}.`, {
          mentions: [targetMention]
        });
      } catch (error) {
        await ctx.reply(`❌ Gagal ${cmd}: ${error.message}`);
      }
      return true;
    }

    if (cmd === 'add') {
      if (!ctx.botIsAdmin) return denyBot();
      const numbers = args
        .map((arg) => arg.replace(/\D/g, ''))
        .map((num) => (num.startsWith('0') ? `62${num.slice(1)}` : num))
        .filter((num) => num.length >= 8 && num.length <= 15);
      if (!numbers.length) {
        await ctx.reply(`Gunakan: *${prefix}add <nomor1> [nomor2]*\nContoh: *${prefix}add 6281234567890*`);
        return true;
      }
      const jids = numbers.map((num) => `${num}@s.whatsapp.net`);
      try {
        const result = await ctx.sock.groupParticipantsUpdate(ctx.jid, jids, 'add');
        const lines = numbers.map((num, index) => {
          const status = Number(result?.[index]?.status || 200);
          return `• ${num}: ${status < 400 ? '✅ ditambahkan' : `❌ gagal (${status})`}`;
        });
        await ctx.reply(`👥 *Hasil Tambah Member*\n\n${lines.join('\n')}`);
      } catch (error) {
        await ctx.reply(`❌ Gagal menambah member: ${error.message}`);
      }
      return true;
    }

    return false;
  }
};
