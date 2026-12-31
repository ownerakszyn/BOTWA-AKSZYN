/**
 * Jembatan perintah hasil migrasi (format plugin sumber) ke pipeline bot ini.
 * Dimuat di bot utama dan bot instance.
 */
import config from '../../config.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import { createMessage } from '../migrasi/adapters/message.js';
import { getMigrasiPlugin, loadMigrasiPlugins, getMigrasiPlugins } from '../migrasi/loader.js';
import { getSession } from '../migrasi/compat/lib/game-data.js';

const cooldowns = new Map();

function parseCommand(rawText) {
  const trimmed = String(rawText || '').trim();
  const prefix = config.bot.prefix;
  const prefixes = groupCommandPrefixes(prefix);
  const matched = prefixes.find((item) => trimmed.startsWith(item));
  if (!matched) return null;
  const rest = trimmed.slice(matched.length).trim();
  if (!rest) return null;
  const match = /^([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(rest);
  if (!match) return null;
  const text = (match[2] || '').trim();
  return {
    prefix,
    command: match[1].toLowerCase(),
    text,
    args: text ? text.split(/\s+/) : []
  };
}

async function sendSafe(ctx, text) {
  if (typeof ctx.reply === 'function') return ctx.reply(text);
  try {
    return await ctx.sock?.sendMessage(ctx.jid, { text }, { quoted: ctx.message });
  } catch {
    return null;
  }
}

function friendlyError(parsed, ctx, error) {
  const message = String(error?.message || '');
  if (/belum tersedia|belum dipasang|belum dikonfigurasi|butuh API|dependensi/i.test(message)) {
    return `⚠️ Fitur *${parsed.prefix}${parsed.command}* belum tersedia di bot ini: ${message.replace(/^Fitur migrasi\s*/i, '')}`.slice(0, 1000);
  }
  return `⚠️ Perintah *${parsed.prefix}${parsed.command}* gagal dijalankan. Coba lagi nanti atau hubungi owner bot.`;
}

export default {
  name: 'migrasi',
  description: 'Perintah tambahan hasil migrasi fitur bot (format plugin adaptor).',

  async init() {
    await loadMigrasiPlugins();
  },

  async onMessage(ctx, { text }) {
    await loadMigrasiPlugins();
    const parsed = parseCommand(text);
    if (!parsed) {
      // Jawaban game aktif: teruskan ke answerHandler plugin game yang sesinya jalan.
      const session = getSession(ctx.jid);
      if (!session) return false;
      const gamePlugin = getMigrasiPlugins().find(
        (item) => typeof item.answerHandler === 'function' && String(item.config?.name || '').toLowerCase() === String(session.gameType).toLowerCase()
      );
      if (!gamePlugin) return false;
      const rawText = String(text || '').trim();
      const prefix = config.bot.prefix;
      const answerMessage = createMessage(ctx, { command: '', prefix, text: rawText, args: rawText ? rawText.split(/\s+/) : [] });
      answerMessage.body = rawText;
      try {
        return Boolean(await gamePlugin.answerHandler(answerMessage, answerMessage.sock));
      } catch {
        return false;
      }
    }
    const plugin = getMigrasiPlugin(parsed.command);
    if (!plugin) return false;
    if (plugin.config.isOwner && !ctx.isOwner) {
      await sendSafe(ctx, '❌ Perintah ini khusus owner.');
      return true;
    }

    const senderKey = ctx.sender || ctx.userJid || ctx.jid;
    const cooldownMs = Number(plugin.config.cooldown || 0) * 1000;
    if (cooldownMs > 0) {
      const key = `${senderKey}:${plugin.config.name}`;
      const now = Date.now();
      const last = cooldowns.get(key) || 0;
      if (now - last < cooldownMs) {
        await sendSafe(ctx, '⏳ Tunggu sebentar sebelum memakai perintah ini lagi.');
        return true;
      }
      cooldowns.set(key, now);
      if (cooldowns.size > 2000) {
        for (const [entryKey, at] of cooldowns.entries()) {
          if (now - at > 10 * 60_000) cooldowns.delete(entryKey);
        }
      }
    }

    const m = createMessage(ctx, parsed);
    try {
      await plugin.handler(m, {
        sock: m.sock,
        store: null,
        config,
        args: parsed.args,
        text: parsed.text,
        usedPrefix: parsed.prefix,
        prefix: parsed.prefix,
        command: parsed.command,
        m,
        quoted: ctx.quoted || null,
        mentionedJid: m.mentionedJid,
        groupMetadata: ctx.groupMetadata || null,
        participants: ctx.groupMetadata?.participants || []
      });
    } catch (error) {
      await sendSafe(ctx, friendlyError(parsed, ctx, error)).catch(() => {});
    }
    return true;
  }
};
