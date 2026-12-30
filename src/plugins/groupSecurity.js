import config from '../../config.js';
import { truncate } from '../helpers.js';
import {
  addWarn,
  collectBotIds,
  getGroupSettings,
  isBotGroupAdmin,
  parseGroupCommand,
  participantJid,
  resetWarn,
  resolveMember,
  sameUser,
  updateGroupSettings,
  userPart
} from '../services/groupStore.js';
import {
  KICK_INACTIVE_MAX_DAYS,
  KICK_INACTIVE_MIN_DAYS,
  MAX_FILTER_WORDS,
  MAX_TRUSTED,
  MAX_WHITELIST_DOMAINS,
  activitySummary,
  clearGroupSchedule,
  createCaptcha,
  findDisallowedLink,
  inactiveMembers,
  isTrusted,
  isVirtexMessage,
  memberKey,
  normalizeClock,
  normalizeDomain,
  recordActivity,
  rescheduleGroupSchedule,
  restoreGroupSchedules,
  setSecuritySockProvider,
  sweepExpiredCaptchas,
  trackJoin,
  verifyCaptchaAnswer
} from '../services/groupSecurity.js';

/**
 * Keamanan grup (akszyn): antivirtex, antiraid, captcha, filterkata,
 * whitelistlink, trusted, listinaktif, kickinaktif, temagc, jadwalgc, rekapgrup.
 */

const COMMANDS = new Set([
  'antivirtex',
  'antiraid',
  'captcha',
  'filterkata',
  'whitelistlink',
  'trusted',
  'listinaktif',
  'kickinaktif',
  'temagc',
  'jadwalgc',
  'rekapgrup'
]);

const RAID_ALERT_COOLDOWN_MS = 5 * 60 * 1000;
const raidAlertAt = new Map();
let captchaSweepTimer = null;

export function resetRaidAlerts() {
  raidAlertAt.clear();
}

function senderOf(ctx) {
  const member =
    ctx.senderMember ||
    resolveMember(ctx.participants || [], [ctx.sender, ctx.senderActionJid, ...(ctx.senderIds || [])].filter(Boolean));
  return {
    member,
    mentionJid: member?.mentionJid || ctx.sender,
    actionJid: member?.actionJid || ctx.senderActionJid || ctx.sender
  };
}

function targetFrom(ctx, args = []) {
  if (ctx.quoted?.sender) return ctx.quoted.sender;
  if (ctx.mentionedJids?.length) return ctx.mentionedJids[0];
  const arg = args.find((item) => /^\d{6,}$/.test(String(item).replace(/^@/, '')));
  if (arg) return `${String(arg).replace(/\D/g, '')}@s.whatsapp.net`;
  return null;
}

async function deleteAndWarn(ctx, reason, sender) {
  try {
    await ctx.sock.sendMessage(ctx.jid, { delete: ctx.message.key });
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal hapus pesan');
  }
  const result = addWarn(ctx.jid, sender.mentionJid, reason);
  if (result.kick && ctx.botIsAdmin) {
    try {
      await ctx.sock.groupParticipantsUpdate(ctx.jid, [sender.actionJid], 'remove');
      await ctx.reply(
        `🚫 @${userPart(sender.mentionJid)} mencapai ${result.count}/${result.max} warning dan dikeluarkan dari grup.\nAlasan terakhir: ${truncate(reason, 120)}`,
        { mentions: [sender.mentionJid] }
      );
      resetWarn(ctx.jid, sender.mentionJid);
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal kick setelah warning');
    }
    return;
  }
  await ctx.reply(
    `⚠️ @${userPart(sender.mentionJid)} mendapat warning ${result.count}/${result.max}.\nAlasan: ${truncate(reason, 200)}`,
    { mentions: [sender.mentionJid] }
  );
}

async function kickCaptchaTarget(ctx, pending, reason) {
  const mention = pending.mentionJid || pending.actionJid;
  if (ctx.botIsAdmin && pending.actionJid) {
    try {
      await ctx.sock.groupParticipantsUpdate(ctx.jid, [pending.actionJid], 'remove');
      await ctx.reply(`🚫 @${userPart(mention)} dikeluarkan: ${reason}.`, { mentions: [mention] });
      return;
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal kick target captcha');
    }
  }
  await ctx.reply(`⚠️ @${userPart(mention)} ${reason}. Bot bukan admin, jadi tidak bisa kick.`, {
    mentions: [mention]
  });
}

async function handleCommand(ctx, { cmd, args, rest, prefix, settings, sender }) {
  const denyAdmin = async () => {
    await ctx.reply('❌ Perintah ini khusus admin grup.');
    return true;
  };
  const denyBot = async () => {
    await ctx.reply('❌ Bot harus jadi admin grup untuk perintah ini.');
    return true;
  };

  // ---------- antivirtex ----------
  if (cmd === 'antivirtex') {
    if (!ctx.isAdmin) return denyAdmin();
    const mode = (args[0] || '').toLowerCase();
    if (mode !== 'on' && mode !== 'off') {
      await ctx.reply(
        `🛡️ *Antivirtex*: ${settings.antivirtex ? '✅ ON' : '❌ OFF'}\n\n` +
          `Gunakan: *${prefix}antivirtex on* / *off*`
      );
      return true;
    }
    updateGroupSettings(ctx.jid, { antivirtex: mode === 'on' });
    await ctx.reply(`✅ *antivirtex* ${mode === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.`);
    return true;
  }

  // ---------- antiraid ----------
  if (cmd === 'antiraid') {
    if (!ctx.isAdmin) return denyAdmin();
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'on' || sub === 'off') {
      updateGroupSettings(ctx.jid, { antiraid: { ...settings.antiraid, enabled: sub === 'on' } });
      await ctx.reply(`✅ *antiraid* ${sub === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    }
    if (sub === 'set') {
      const maxJoins = Number(args[1]);
      const windowSec = args[2] ? Number(args[2]) : Number(settings.antiraid.windowSec || 60);
      if (
        !Number.isInteger(maxJoins) ||
        maxJoins < 2 ||
        maxJoins > 50 ||
        !Number.isInteger(windowSec) ||
        windowSec < 10 ||
        windowSec > 600
      ) {
        await ctx.reply(
          `Gunakan: *${prefix}antiraid set <2-50 member> <10-600 detik>*\nContoh: ${prefix}antiraid set 5 60`
        );
        return true;
      }
      updateGroupSettings(ctx.jid, { antiraid: { ...settings.antiraid, maxJoins, windowSec } });
      await ctx.reply(
        `✅ Antiraid: *${maxJoins}* member dalam *${windowSec}* detik. Saat aktif, bot menutup grup sementara.`
      );
      return true;
    }
    await ctx.reply(
      `🚨 *Antiraid*: ${settings.antiraid.enabled ? '✅ ON' : '❌ OFF'}\n` +
        `Batas: ${settings.antiraid.maxJoins} join / ${settings.antiraid.windowSec} detik\n\n` +
        `Gunakan:\n• *${prefix}antiraid on* / *off*\n• *${prefix}antiraid set <max> <detik>*`
    );
    return true;
  }

  // ---------- captcha ----------
  if (cmd === 'captcha') {
    if (!ctx.isAdmin) return denyAdmin();
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'on' || sub === 'off') {
      updateGroupSettings(ctx.jid, { captcha: { ...settings.captcha, enabled: sub === 'on' } });
      await ctx.reply(
        `✅ *captcha* ${sub === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.` +
          (sub === 'on' ? '\nMember baru wajib menjawab soal matematika sederhana.' : '')
      );
      return true;
    }
    if (sub === 'timeout') {
      const sec = Number(args[1]);
      if (!Number.isInteger(sec) || sec < 60 || sec > 600) {
        await ctx.reply(`Gunakan: *${prefix}captcha timeout <60-600 detik>*`);
        return true;
      }
      updateGroupSettings(ctx.jid, { captcha: { ...settings.captcha, timeoutSec: sec } });
      await ctx.reply(`✅ Batas waktu captcha diset *${sec}* detik.`);
      return true;
    }
    await ctx.reply(
      `🛡️ *Captcha*: ${settings.captcha.enabled ? '✅ ON' : '❌ OFF'}\n` +
        `Batas waktu: ${settings.captcha.timeoutSec} detik, maksimal salah 3 kali\n\n` +
        `Gunakan:\n• *${prefix}captcha on* / *off*\n• *${prefix}captcha timeout <60-600>*`
    );
    return true;
  }

  // ---------- filterkata ----------
  if (cmd === 'filterkata') {
    if (!ctx.isAdmin) return denyAdmin();
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'on' || sub === 'off') {
      updateGroupSettings(ctx.jid, { filterKata: { ...settings.filterKata, enabled: sub === 'on' } });
      await ctx.reply(`✅ *filterkata* ${sub === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    }
    if (sub === 'add' || sub === 'del') {
      const word = String(args[1] || '').toLowerCase().trim();
      if (!word || word.length > 30) {
        await ctx.reply(`Gunakan: *${prefix}filterkata ${sub} <kata>* (maks 30 karakter)`);
        return true;
      }
      const words = new Set(settings.filterKata.words);
      if (sub === 'add') {
        if (!words.has(word) && words.size >= MAX_FILTER_WORDS) {
          await ctx.reply(`❌ Daftar kata penuh (${MAX_FILTER_WORDS}).`);
          return true;
        }
        words.add(word);
      } else {
        words.delete(word);
      }
      updateGroupSettings(ctx.jid, { filterKata: { ...settings.filterKata, words: [...words] } });
      await ctx.reply(
        sub === 'add'
          ? `✅ Kata *${word}* ditambahkan ke filterkata.`
          : `✅ Kata *${word}* dihapus dari filterkata.`
      );
      return true;
    }
    if (sub === 'list') {
      const words = settings.filterKata.words || [];
      await ctx.reply(`🚫 *Filterkata (${words.length}/${MAX_FILTER_WORDS})*\n\n${words.join(', ') || '-'}`);
      return true;
    }
    await ctx.reply(
      `🚫 *Filterkata*: ${settings.filterKata.enabled ? '✅ ON' : '❌ OFF'} (${settings.filterKata.words.length} kata)\n\n` +
        `Gunakan:\n• *${prefix}filterkata on* / *off*\n• *${prefix}filterkata add|del <kata>*\n• *${prefix}filterkata list*`
    );
    return true;
  }

  // ---------- whitelistlink ----------
  if (cmd === 'whitelistlink') {
    if (!ctx.isAdmin) return denyAdmin();
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'on' || sub === 'off') {
      updateGroupSettings(ctx.jid, { whitelistLink: { ...settings.whitelistLink, enabled: sub === 'on' } });
      await ctx.reply(`✅ *whitelistlink* ${sub === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    }
    if (sub === 'add' || sub === 'del') {
      const domain = normalizeDomain(args[1]);
      if (!domain) {
        await ctx.reply(`Gunakan: *${prefix}whitelistlink ${sub} <domain>*\nContoh: ${prefix}whitelistlink add youtube.com`);
        return true;
      }
      const domains = new Set(settings.whitelistLink.domains);
      if (sub === 'add') {
        if (!domains.has(domain) && domains.size >= MAX_WHITELIST_DOMAINS) {
          await ctx.reply(`❌ Daftar domain penuh (${MAX_WHITELIST_DOMAINS}).`);
          return true;
        }
        domains.add(domain);
      } else {
        domains.delete(domain);
      }
      updateGroupSettings(ctx.jid, { whitelistLink: { ...settings.whitelistLink, domains: [...domains] } });
      await ctx.reply(
        sub === 'add'
          ? `✅ Domain *${domain}* diizinkan.`
          : `✅ Domain *${domain}* dihapus dari whitelist.`
      );
      return true;
    }
    if (sub === 'list') {
      const domains = settings.whitelistLink.domains || [];
      await ctx.reply(`🔗 *Whitelist Link (${domains.length}/${MAX_WHITELIST_DOMAINS})*\n\n${domains.join('\n') || '-'}`);
      return true;
    }
    await ctx.reply(
      `🔗 *Whitelist Link*: ${settings.whitelistLink.enabled ? '✅ ON' : '❌ OFF'} (${settings.whitelistLink.domains.length} domain)\n\n` +
        `Gunakan:\n• *${prefix}whitelistlink on* / *off*\n• *${prefix}whitelistlink add|del <domain>*\n• *${prefix}whitelistlink list*`
    );
    return true;
  }

  // ---------- trusted ----------
  if (cmd === 'trusted') {
    if (!ctx.isAdmin) return denyAdmin();
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'add' || sub === 'del') {
      const target = targetFrom(ctx, args.slice(1));
      if (!target) {
        await ctx.reply(`Gunakan: *${prefix}trusted ${sub} @user* (reply, mention, atau nomor)`);
        return true;
      }
      const member = resolveMember(ctx.participants || [], [target]);
      if (!member) {
        await ctx.reply('❌ Target tidak ditemukan di grup ini.');
        return true;
      }
      const key = memberKey(member.mentionJid || target);
      const trusted = new Set(settings.trusted);
      if (sub === 'add') {
        if (!trusted.has(key) && trusted.size >= MAX_TRUSTED) {
          await ctx.reply(`❌ Daftar trusted penuh (${MAX_TRUSTED}).`);
          return true;
        }
        trusted.add(key);
      } else {
        trusted.delete(key);
      }
      updateGroupSettings(ctx.jid, { trusted: [...trusted] });
      await ctx.reply(
        sub === 'add'
          ? `✅ @${userPart(member.mentionJid)} masuk daftar trusted (bebas filter & captcha).`
          : `✅ @${userPart(member.mentionJid)} dihapus dari trusted.`,
        { mentions: [member.mentionJid] }
      );
      return true;
    }
    if (sub === 'list') {
      const trusted = settings.trusted || [];
      if (!trusted.length) {
        await ctx.reply('ℹ️ Belum ada member trusted.');
        return true;
      }
      const mentions = [];
      const lines = trusted.map((key, index) => {
        const member = resolveMember(ctx.participants || [], [key, `${key}@s.whatsapp.net`]);
        const mention = member?.mentionJid || `${key}@s.whatsapp.net`;
        mentions.push(mention);
        return `${index + 1}. @${userPart(mention)}`;
      });
      await ctx.reply(`✅ *Trusted (${trusted.length})*\n\n${lines.join('\n')}`, { mentions });
      return true;
    }
    await ctx.reply(
      `✅ *Trusted*: ${settings.trusted.length}/${MAX_TRUSTED} member\n\n` +
        `Gunakan:\n• *${prefix}trusted add @user*\n• *${prefix}trusted del @user*\n• *${prefix}trusted list*`
    );
    return true;
  }

  // ---------- listinaktif ----------
  if (cmd === 'listinaktif') {
    if (!ctx.isAdmin) return denyAdmin();
    const days = args[0] ? Number(args[0]) : 7;
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      await ctx.reply(`Gunakan: *${prefix}listinaktif [1-90 hari]*`);
      return true;
    }
    const participants = ctx.participants || ctx.groupMetadata?.participants || [];
    const inactive = inactiveMembers(ctx.jid, participants, days);
    if (!inactive.length) {
      await ctx.reply(`✅ Semua member aktif dalam ${days} hari terakhir.`);
      return true;
    }
    const shown = inactive.slice(0, 30);
    const lines = shown.map((item, index) => `${index + 1}. @${userPart(item.mentionJid)}`);
    await ctx.reply(
      `😴 *Member Tidak Aktif (${days} hari)*\n\n${lines.join('\n')}` +
        (inactive.length > shown.length ? `\n\n_...dan ${inactive.length - shown.length} member lain_` : ''),
      { mentions: shown.map((item) => item.mentionJid) }
    );
    return true;
  }

  // ---------- kickinaktif ----------
  if (cmd === 'kickinaktif') {
    if (!ctx.isAdmin) return denyAdmin();
    const days = Number(args[0]);
    const confirm = (args[1] || '').toLowerCase() === 'confirm';
    if (!Number.isInteger(days) || days < KICK_INACTIVE_MIN_DAYS || days > KICK_INACTIVE_MAX_DAYS) {
      await ctx.reply(
        `Gunakan: *${prefix}kickinaktif <${KICK_INACTIVE_MIN_DAYS}-${KICK_INACTIVE_MAX_DAYS} hari> confirm*\n` +
          `Contoh: ${prefix}kickinaktif 30 confirm`
      );
      return true;
    }
    const participants = ctx.participants || ctx.groupMetadata?.participants || [];
    const targets = inactiveMembers(ctx.jid, participants, days);
    if (!targets.length) {
      await ctx.reply(`✅ Tidak ada member tidak aktif selama ${days} hari.`);
      return true;
    }
    if (!confirm) {
      await ctx.reply(
        `⚠️ Akan mengeluarkan *${targets.length}* member yang tidak aktif ${days} hari (admin, bot, dan trusted tidak dihitung).\n\n` +
          `Ketik *${prefix}kickinaktif ${days} confirm* untuk lanjut.`
      );
      return true;
    }
    if (!ctx.botIsAdmin) return denyBot();
    let removed = 0;
    for (let i = 0; i < targets.length; i += 10) {
      const chunk = targets.slice(i, i + 10);
      try {
        const result = await ctx.sock.groupParticipantsUpdate(
          ctx.jid,
          chunk.map((item) => item.actionJid),
          'remove'
        );
        if (Array.isArray(result)) {
          removed += result.filter((item) => Number(item?.status || 200) < 400).length;
        } else {
          removed += chunk.length;
        }
      } catch (error) {
        ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal kick member tidak aktif');
      }
    }
    await ctx.reply(`🧹 Selesai. *${removed}* dari ${targets.length} member tidak aktif dikeluarkan.`);
    return true;
  }

  // ---------- temagc ----------
  if (cmd === 'temagc') {
    if (!ctx.isAdmin) return denyAdmin();
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'set') {
      if (!ctx.botIsAdmin) return denyBot();
      const text = rest.slice(args[0].length).trim();
      if (!text) {
        await ctx.reply(`Gunakan: *${prefix}temagc set <teks deskripsi/tema>*`);
        return true;
      }
      const value = truncate(text, 500);
      const previous = settings.theme.description ? settings.theme.previous : ctx.groupMetadata?.desc || '';
      try {
        await ctx.sock.groupUpdateDescription(ctx.jid, value);
        updateGroupSettings(ctx.jid, { theme: { description: value, previous } });
        await ctx.reply('✅ Tema/deskripsi grup diperbarui.');
      } catch (error) {
        await ctx.reply(`❌ Gagal ubah deskripsi grup: ${error.message}`);
      }
      return true;
    }
    if (sub === 'reset') {
      if (!ctx.botIsAdmin) return denyBot();
      const previous = settings.theme.previous || '';
      try {
        await ctx.sock.groupUpdateDescription(ctx.jid, previous);
        updateGroupSettings(ctx.jid, { theme: { description: previous, previous: '' } });
        await ctx.reply('✅ Deskripsi grup dikembalikan ke sebelumnya.');
      } catch (error) {
        await ctx.reply(`❌ Gagal ubah deskripsi grup: ${error.message}`);
      }
      return true;
    }
    await ctx.reply(
      `🎨 *Tema Grup*\n\nDeskripsi: ${truncate(settings.theme.description || ctx.groupMetadata?.desc || '-', 300)}\n\n` +
        `Gunakan:\n• *${prefix}temagc set <teks>*\n• *${prefix}temagc reset*`
    );
    return true;
  }

  // ---------- jadwalgc ----------
  if (cmd === 'jadwalgc') {
    if (!ctx.isAdmin) return denyAdmin();
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'set') {
      if (!ctx.botIsAdmin) return denyBot();
      const action = (args[1] || '').toLowerCase();
      const clock = normalizeClock(args[2]);
      if (!['open', 'close'].includes(action) || !clock) {
        await ctx.reply(`Gunakan: *${prefix}jadwalgc set open|close HH:MM* (WIB)\nContoh: ${prefix}jadwalgc set open 07:00`);
        return true;
      }
      const field = action === 'open' ? 'openAt' : 'closeAt';
      updateGroupSettings(ctx.jid, {
        gcSchedule: { ...settings.gcSchedule, enabled: true, [field]: clock }
      });
      const next = rescheduleGroupSchedule(ctx.jid);
      await ctx.reply(
        `⏰ Jadwal *${action}* diset jam *${clock} WIB* setiap hari.` +
          (next ? `\nAksi berikutnya: ${new Date(next.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.` : '')
      );
      return true;
    }
    if (sub === 'off') {
      clearGroupSchedule(ctx.jid);
      updateGroupSettings(ctx.jid, { gcSchedule: { ...settings.gcSchedule, enabled: false } });
      await ctx.reply('✅ Jadwal buka/tutup grup dinonaktifkan.');
      return true;
    }
    await ctx.reply(
      `⏰ *Jadwal Grup*: ${settings.gcSchedule.enabled ? '✅ ON' : '❌ OFF'}\n` +
        `Buka: ${settings.gcSchedule.openAt || '-'} WIB\nTutup: ${settings.gcSchedule.closeAt || '-'} WIB\n\n` +
        `Gunakan:\n• *${prefix}jadwalgc set open|close HH:MM*\n• *${prefix}jadwalgc off*`
    );
    return true;
  }

  // ---------- rekapgrup ----------
  if (cmd === 'rekapgrup') {
    if (!ctx.isAdmin) return denyAdmin();
    const days = args[0] ? Number(args[0]) : 7;
    if (!Number.isInteger(days) || days < 1 || days > 30) {
      await ctx.reply(`Gunakan: *${prefix}rekapgrup [1-30 hari]*`);
      return true;
    }
    const participants = ctx.participants || ctx.groupMetadata?.participants || [];
    const summary = activitySummary(ctx.jid, days);
    if (!summary.total) {
      await ctx.reply(`ℹ️ Belum ada aktivitas tercatat dalam ${days} hari terakhir.`);
      return true;
    }
    const nameMap = new Map();
    for (const participant of participants) {
      const raw = participantJid(participant);
      const member = resolveMember([participant], [raw]);
      const mention = member?.mentionJid || raw;
      const key = memberKey(mention);
      if (key) nameMap.set(key, mention);
    }
    const top = summary.top.slice(0, 10);
    const lines = top.map((item, index) => `${index + 1}. @${userPart(nameMap.get(item.key) || item.key)} — ${item.count} pesan`);
    const mentions = top.map((item) => nameMap.get(item.key)).filter(Boolean);
    const inactiveCount = inactiveMembers(ctx.jid, participants, days).length;
    await ctx.reply(
      `📊 *Rekap Grup ${days} Hari*\n\n` +
        `Total pesan: *${summary.total}*\n` +
        `Member aktif: *${summary.activeUsers}*\n` +
        `Member tidak aktif: *${inactiveCount}*\n\n` +
        `*Top member:*\n${lines.join('\n')}`,
      { mentions }
    );
    return true;
  }

  return false;
}

export default {
  name: 'groupSecurity',
  description:
    'Keamanan grup: antivirtex, antiraid, captcha, filterkata, whitelistlink, trusted, listinaktif, kickinaktif, temagc, jadwalgc, rekapgrup.',

  init(ctx = {}) {
    if (!config.features.groupSecurity) return;
    setSecuritySockProvider(ctx.getSock);
    restoreGroupSchedules();
    if (captchaSweepTimer) return;
    captchaSweepTimer = setInterval(() => {
      const sock = ctx.getSock?.();
      if (sock) void sweepExpiredCaptchas(sock, { logger: ctx.logger });
    }, 15_000);
    captchaSweepTimer.unref?.();
  },

  async onMessage(ctx, { text }) {
    if (!config.features.groupSecurity) return false;
    if (!ctx.isGroup) return false;
    const prefix = config.bot.prefix || '!';
    const raw = String(text || '').trim();
    const parsed = parseGroupCommand(raw, prefix);
    const cmd = parsed?.cmd || '';
    if (parsed && COMMANDS.has(cmd) && !ctx.groupMetadata) {
      await ctx.reply('❌ Info grup belum bisa diambil dari WhatsApp. Coba lagi sebentar.');
      return true;
    }
    if (!ctx.groupMetadata) return false;
    if (ctx.senderIsBot) return false;

    const settings = getGroupSettings(ctx.jid);
    const sender = senderOf(ctx);
    const senderKey = memberKey(sender.mentionJid);

    // Jawaban captcha untuk member baru yang masih tertunda.
    if (senderKey && settings.captchaPending?.[senderKey]) {
      const result = verifyCaptchaAnswer(ctx.jid, senderKey, raw);
      if (result.status === 'ok') {
        await ctx.reply(`✅ Captcha benar. Selamat bergabung, @${userPart(sender.mentionJid)}!`, {
          mentions: [sender.mentionJid]
        });
        return true;
      }
      if (result.status === 'expired') {
        await kickCaptchaTarget(ctx, result.pending, 'waktu captcha habis');
        return true;
      }
      if (result.status === 'failed') {
        await kickCaptchaTarget(ctx, result.pending, 'captcha salah 3 kali');
        return true;
      }
      if (result.status === 'wrong') {
        await ctx.reply(
          `❌ Jawaban salah. Sisa percobaan: ${result.remaining}.\nSoal: *${result.pending.question}*`,
          { mentions: [sender.mentionJid] }
        );
        return true;
      }
    }

    // Catat aktivitas member (bukan perintah, bukan bot).
    if (!parsed) recordActivity(ctx.jid, senderKey);

    if (parsed && COMMANDS.has(cmd)) {
      return handleCommand(ctx, {
        cmd,
        args: parsed.args,
        rest: parsed.rest,
        prefix,
        settings,
        sender
      });
    }

    // Pemeriksaan otomatis hanya untuk member biasa (bukan admin/owner/trusted).
    if (ctx.isAdmin || ctx.isOwner) return false;
    const trusted = isTrusted(settings, [
      sender.mentionJid,
      sender.actionJid,
      ctx.sender,
      ...(ctx.senderIds || [])
    ]);
    if (trusted) return false;

    if (settings.antivirtex && isVirtexMessage({ text: raw, mentionedCount: ctx.mentionedJids?.length || 0 })) {
      await deleteAndWarn(ctx, 'Pesan besar/tidak wajar (antivirtex)', sender);
      return true;
    }

    if (
      settings.filterKata?.enabled &&
      settings.filterKata.words?.length &&
      containsFilterWord(raw, settings.filterKata.words)
    ) {
      await deleteAndWarn(ctx, 'Mengandung kata terlarang (filterkata)', sender);
      return true;
    }

    if (settings.whitelistLink?.enabled) {
      const disallowed = findDisallowedLink(raw, settings.whitelistLink.domains || []);
      if (disallowed) {
        await deleteAndWarn(ctx, `Link tidak diizinkan (${disallowed.host})`, sender);
        return true;
      }
    }

    return false;
  },

  async onGroupParticipants({ sock, logger, groupJid, action, participants = [], groupMetadata }) {
    if (!config.features.groupSecurity) return;
    const settings = getGroupSettings(groupJid);

    if (action === 'remove') {
      const pending = { ...(settings.captchaPending || {}) };
      let changed = false;
      for (const participant of participants) {
        const raw = participantJid(participant);
        const member = resolveMember([participant], [raw]);
        const keys = [
          memberKey(member?.mentionJid || raw),
          memberKey(member?.actionJid || raw)
        ].filter(Boolean);
        for (const key of keys) {
          if (pending[key]) {
            delete pending[key];
            changed = true;
          }
        }
      }
      if (changed) updateGroupSettings(groupJid, { captchaPending: pending });
      return;
    }

    if (action !== 'add') return;

    // Antiraid: pantau gelombang member baru.
    if (settings.antiraid?.enabled) {
      const windowSec = Number(settings.antiraid.windowSec) || 60;
      const maxJoins = Number(settings.antiraid.maxJoins) || 5;
      const total = trackJoin(groupJid, participants.length, windowSec);
      const now = Date.now();
      const lastAlert = raidAlertAt.get(groupJid) || 0;
      if (total >= maxJoins && now - lastAlert > RAID_ALERT_COOLDOWN_MS) {
        raidAlertAt.set(groupJid, now);
        const botAdmin = isBotGroupAdmin(groupMetadata?.participants || [], collectBotIds(sock));
        let closed = false;
        if (botAdmin && typeof sock?.groupSettingUpdate === 'function') {
          try {
            await sock.groupSettingUpdate(groupJid, 'announcement');
            closed = true;
          } catch (error) {
            logger?.warn?.({ error: error.message, groupJid }, 'akszyn: antiraid gagal tutup grup');
          }
        }
        await sock
          ?.sendMessage(groupJid, {
            text:
              `🚨 *Antiraid aktif!* ${total} member bergabung dalam ${windowSec} detik.\n` +
              (closed
                ? 'Grup ditutup sementara oleh bot. Admin bisa membuka lagi dengan perintah open.'
                : 'Bot bukan admin, jadi tutup grup manual sekarang.')
          })
          .catch(() => null);
      }
    }

    // Captcha: minta member baru menjawab soal sebelum boleh chat.
    if (settings.captcha?.enabled) {
      const botIds = collectBotIds(sock);
      for (const participant of participants) {
        const raw = participantJid(participant);
        const member = resolveMember([participant], [raw]);
        const mentionJid = member?.mentionJid || raw;
        const actionJid = member?.actionJid || raw;
        if (!mentionJid) continue;
        if (member?.isAdmin) continue;
        if (botIds.some((id) => sameUser(id, raw) || sameUser(id, mentionJid))) continue;
        if (isTrusted(settings, [mentionJid, actionJid, raw])) continue;
        const challenge = createCaptcha(groupJid, {
          mentionJid,
          actionJid,
          timeoutSec: settings.captcha.timeoutSec
        });
        if (!challenge) continue;
        await sock
          ?.sendMessage(groupJid, {
            text:
              `🛡️ Halo @${userPart(mentionJid)}, selesaikan captcha dulu:\n\n` +
              `*${challenge.question}*\n\n` +
              `Balas dengan angka jawabannya dalam ${challenge.timeoutSec} detik. ` +
              `Salah 3 kali atau lewat waktu akan dikeluarkan.`,
            mentions: [mentionJid]
          })
          .catch(() => null);
      }
    }
  }
};

function containsFilterWord(text = '', words = []) {
  const value = String(text || '').toLowerCase();
  return words.some((word) => {
    const clean = String(word || '').trim().toLowerCase();
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(value);
  });
}
