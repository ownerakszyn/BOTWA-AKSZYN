import config from '../../config.js';
import { footerText, truncate } from '../helpers.js';
import {
  getGroupSettings,
  parseGroupCommand,
  participantJid,
  resolveMember,
  updateGroupSettings,
  userPart
} from '../services/groupStore.js';

/**
 * Welcome, goodbye, dan aturan grup (akszyn).
 * Teks mendukung placeholder {name}, {group}, {desc}.
 */

function fillGroupTemplate(template, { name = '', group = '', desc = '' } = {}) {
  return String(template || '')
    .replaceAll('{name}', name)
    .replaceAll('{group}', group)
    .replaceAll('{desc}', desc);
}

export default {
  name: 'groupWelcome',
  description: 'Sambutan member baru, salam perpisahan, dan aturan grup.',

  async onMessage(ctx, { text }) {
    if (!ctx.isGroup) return false;
    if (!config.features.groupWelcome) return false;

    const raw = String(text || '').trim();
    const prefix = config.bot.prefix || '!';
    const parsed = parseGroupCommand(raw, prefix);
    if (!parsed) return false;
    const cmd = parsed.cmd;
    const rest = parsed.rest;
    const args = parsed.args;
    const welcomeCommands = ['welcome', 'goodbye', 'setrulesgrup', 'rulesgrup', 'resetrulesgrup'];
    if (welcomeCommands.includes(cmd) && !ctx.groupMetadata) {
      await ctx.reply('❌ Info grup belum bisa diambil dari WhatsApp. Coba lagi sebentar.');
      return true;
    }
    if (!ctx.groupMetadata) return false;
    const settings = getGroupSettings(ctx.jid);

    const adminOnly = async () => {
      await ctx.reply('❌ Perintah ini khusus admin grup.');
      return true;
    };

    for (const kind of ['welcome', 'goodbye']) {
      if (cmd !== kind) continue;
      if (!ctx.isAdmin) return adminOnly();
      const sub = (args[0] || '').toLowerCase();
      if (sub === 'on' || sub === 'off') {
        updateGroupSettings(ctx.jid, { [kind]: { ...settings[kind], enabled: sub === 'on' } });
        await ctx.reply(`✅ ${kind === 'welcome' ? 'Welcome' : 'Goodbye'} ${sub === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.`);
        return true;
      }
      if (sub === 'set') {
        const template = rest.slice(args[0].length).trim();
        if (!template) {
          await ctx.reply(`Gunakan: *${prefix}${kind} set <teks>*\nPlaceholder: {name}, {group}, {desc}`);
          return true;
        }
        updateGroupSettings(ctx.jid, { [kind]: { ...settings[kind], text: truncate(template, 1000) } });
        await ctx.reply(`✅ Teks ${kind === 'welcome' ? 'welcome' : 'goodbye'} disimpan.`);
        return true;
      }
      if (sub === 'reset') {
        const fallback =
          kind === 'welcome'
            ? 'Halo {name}, selamat datang di *{group}*! 👋'
            : 'Selamat tinggal {name}, sampai jumpa lagi! 👋';
        updateGroupSettings(ctx.jid, { [kind]: { ...settings[kind], text: fallback } });
        await ctx.reply(`✅ Teks ${kind} dikembalikan ke bawaan.`);
        return true;
      }
      await ctx.reply(
        `Status *${kind}*: ${settings[kind].enabled ? '✅ ON' : '❌ OFF'}\n` +
          `Teks: ${truncate(settings[kind].text, 200)}\n\n` +
          `Gunakan:\n• *${prefix}${kind} on* / *off*\n• *${prefix}${kind} set <teks>*\n• *${prefix}${kind} reset*`
      );
      return true;
    }

    if (cmd === 'setrulesgrup') {
      if (!ctx.isAdmin) return adminOnly();
      if (!rest) {
        await ctx.reply(`Gunakan: *${prefix}setrulesgrup <teks aturan>*`);
        return true;
      }
      updateGroupSettings(ctx.jid, { rules: truncate(rest, 2000) });
      await ctx.reply('✅ Aturan grup disimpan. Ketik *' + prefix + 'rulesgrup* untuk melihatnya.');
      return true;
    }

    if (cmd === 'rulesgrup') {
      if (!settings.rules) {
        await ctx.reply(`Belum ada aturan grup. Admin bisa mengatur dengan *${prefix}setrulesgrup <teks>*.`);
        return true;
      }
      await ctx.reply(`📜 *ATURAN ${truncate(ctx.groupMetadata.subject || 'GRUP', 60).toUpperCase()}*\n\n${settings.rules}\n\n${footerText()}`);
      return true;
    }

    if (cmd === 'resetrulesgrup') {
      if (!ctx.isAdmin) return adminOnly();
      updateGroupSettings(ctx.jid, { rules: '' });
      await ctx.reply('✅ Aturan grup dihapus.');
      return true;
    }

    return false;
  },

  async onGroupParticipants({ sock, logger, groupJid, action, participants = [], groupMetadata }) {
    if (!config.features.groupWelcome) return;
    if (action !== 'add' && action !== 'remove') return;
    const settings = getGroupSettings(groupJid);
    const kind = action === 'add' ? 'welcome' : 'goodbye';
    if (!settings[kind]?.enabled) return;
    const subject = groupMetadata?.subject || 'Grup';
    const desc = groupMetadata?.desc || '';
    const targets = participants
      .map((p) => {
        const raw = participantJid(p);
        return resolveMember([p], [raw])?.mentionJid || raw;
      })
      .filter(Boolean);
    if (!targets.length) return;

    for (const target of targets) {
      const name = `@${userPart(target)}`;
      const text = fillGroupTemplate(settings[kind].text, { name, group: subject, desc });
      try {
        await sock.sendMessage(groupJid, { text, mentions: [target] });
      } catch (error) {
        logger?.warn?.({ error: error.message, groupJid, target }, 'akszyn: gagal kirim pesan welcome/goodbye');
      }
    }
  }
};
