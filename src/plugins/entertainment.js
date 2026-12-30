import config from '../../config.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import {
  GOMBALAN,
  HODAM_LIST,
  KERANG_ANSWERS,
  KUIS_LIST,
  QUOTES,
  RAMALAN_LIST,
  TEBAK_LIST,
  normalizeAnswer,
  normalizeSuit,
  pickRandom,
  shipLabel,
  shipPercent,
  suitOutcome
} from '../lib/entertainment.js';

/**
 * Hiburan grup & chat (akszyn), semua offline dengan data lokal.
 * Perintah: kerangajaib, cekjodoh, cekhodam, ramalan, kapal/ship, quotes,
 * gombalan, suit, tebak-tebakan, kuis.
 */

const COMMANDS = new Set([
  'kerangajaib',
  'cekjodoh',
  'cekhodam',
  'ramalan',
  'kapal',
  'ship',
  'quotes',
  'gombalan',
  'suit',
  'tebak-tebakan',
  'tebaktebakan',
  'kuis'
]);

const COOLDOWN_MS = 1500;
const QUIZ_TIMEOUT_MS = 5 * 60 * 1000;
const cooldown = new Map();
const pending = new Map();

export function resetEntertainmentState() {
  cooldown.clear();
  pending.clear();
}

function parseCommand(text) {
  const trimmed = String(text || '').trim();
  const prefixes = groupCommandPrefixes(config.bot.prefix || '!');
  const used = prefixes.find((item) => trimmed.startsWith(item));
  if (!used) return null;
  const rest = trimmed.slice(used.length).trim();
  if (!rest) return null;
  const match = /^([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(rest);
  if (!match) return null;
  return {
    cmd: match[1].toLowerCase(),
    body: (match[2] || '').trim()
  };
}

function senderKey(ctx) {
  return ctx.isGroup ? ctx.sender || `${ctx.senderNumber}` : ctx.jid;
}

function senderName(ctx) {
  return String(ctx.message?.pushName || '').trim() || ctx.senderNumber || 'Kamu';
}

function pairNames(ctx, body = '') {
  const me = senderName(ctx);
  if (ctx.quoted?.sender) return [me, String(ctx.quoted.sender).split('@')[0].split(':')[0]];
  if (ctx.mentionedJids?.length) return [me, String(ctx.mentionedJids[0]).split('@')[0].split(':')[0]];
  const parts = String(body || '')
    .split(/\s*(?:&|\||,|\bdan\b)\s*/i)
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length >= 2) return [parts[0], parts.slice(1).join(' ')];
  if (parts.length === 1) return [me, parts[0]];
  return null;
}

function shipText(label, first, second) {
  const percent = shipPercent(first, second);
  const bar = '█'.repeat(Math.round(percent / 10)).padEnd(10, '░');
  return (
    `${label} *${first}* ❤ *${second}*\n\n` +
    `${bar} *${percent}%*\n${shipLabel(percent)}\n\n_Hiburan saja, bukan ramalan._`
  );
}

function startQuiz(ctx, type) {
  const pool = type === 'kuis' ? KUIS_LIST : TEBAK_LIST;
  const item = pickRandom(pool);
  const key = senderKey(ctx);
  pending.set(key, {
    type,
    answer: item.a,
    question: item.q,
    attempts: 0,
    at: Date.now()
  });
  return (
    `${type === 'kuis' ? '🧠 *KUIS*' : '🤔 *TEBAK-TEBAKAN*'}\n\n${item.q}\n\n` +
    `_Balas dengan jawabanmu dalam 5 menit._`
  );
}

export default {
  name: 'entertainment',
  description: 'Hiburan lokal: kerangajaib, cekjodoh, cekhodam, ramalan, kapal/ship, quotes, gombalan, suit, tebak-tebakan, kuis.',

  async onMessage(ctx, { text }) {
    if (!config.features.entertainment) return false;
    const raw = String(text || '').trim();
    const parsed = parseCommand(raw);
    const cmd = parsed?.cmd || '';
    const key = senderKey(ctx);

    // Jawaban tebak-tebakan/kuis (hanya untuk pengirim yang sama).
    const waiting = pending.get(key);
    if (waiting) {
      if (Date.now() - waiting.at > QUIZ_TIMEOUT_MS) {
        pending.delete(key);
      } else if (!parsed || !COMMANDS.has(cmd)) {
        if (!raw) return false;
        waiting.attempts += 1;
        if (normalizeAnswer(raw) === normalizeAnswer(waiting.answer)) {
          pending.delete(key);
          await ctx.reply(`✅ *Benar!* Jawabannya: *${waiting.answer}*`);
          return true;
        }
        if (waiting.attempts >= 2) {
          pending.delete(key);
          await ctx.reply(`❌ Masih salah. Jawabannya: *${waiting.answer}*`);
          return true;
        }
        await ctx.reply(`❌ Salah. Sisa kesempatan: ${2 - waiting.attempts}. Coba lagi!`);
        return true;
      } else {
        pending.delete(key);
      }
    }

    if (!parsed || !COMMANDS.has(cmd)) return false;

    const cooldownKey = `${ctx.jid}:${cmd}`;
    const now = Date.now();
    const last = cooldown.get(cooldownKey) || 0;
    if (now - last < COOLDOWN_MS) {
      await ctx.reply('⏳ Tunggu sebentar sebelum memakai perintah ini lagi.');
      return true;
    }
    cooldown.set(cooldownKey, now);
    if (cooldown.size > 2000) {
      for (const [entryKey, at] of cooldown.entries()) {
        if (now - at > 5 * 60_000) cooldown.delete(entryKey);
      }
    }

    const body = parsed.body;

    if (cmd === 'kerangajaib') {
      const question = body || '';
      await ctx.reply(
        `🐚 *Kerang Ajaib*\n\n${question ? `❓ ${question}\n` : ''}💰 ${pickRandom(KERANG_ANSWERS)}`
      );
      return true;
    }

    if (cmd === 'cekjodoh' || cmd === 'kapal' || cmd === 'ship') {
      const names = pairNames(ctx, body);
      if (!names) {
        await ctx.reply(
          `💞 Gunakan: *${config.bot.prefix}${cmd} <nama1> & <nama2>*\natau reply/mention seseorang.\n` +
            `Contoh: ${config.bot.prefix}${cmd} Andi & Sinta`
        );
        return true;
      }
      const label = cmd === 'cekjodoh' ? '💘 *Cek Jodoh*' : '🚢 *Kapal/Ship*';
      await ctx.reply(shipText(label, names[0], names[1]));
      return true;
    }

    if (cmd === 'cekhodam') {
      const name = body || senderName(ctx);
      await ctx.reply(`🔮 *Cek Hodam*\n\nNama: *${name}*\nHodam: *${pickRandom(HODAM_LIST)}*\n\n_Hiburan saja._`);
      return true;
    }

    if (cmd === 'ramalan') {
      const topic = body || 'hari ini';
      await ctx.reply(`🌙 *Ramalan ${topic}*\n\n${pickRandom(RAMALAN_LIST)}\n\n_Hiburan saja, bukan prediksi pasti._`);
      return true;
    }

    if (cmd === 'quotes') {
      await ctx.reply(`✨ "${pickRandom(QUOTES)}"`);
      return true;
    }

    if (cmd === 'gombalan') {
      await ctx.reply(`💌 ${pickRandom(GOMBALAN)}`);
      return true;
    }

    if (cmd === 'suit') {
      const userPick = normalizeSuit(body);
      if (!userPick) {
        await ctx.reply(`✊✋✌️ Gunakan: *${config.bot.prefix}suit batu|gunting|kertas*`);
        return true;
      }
      const botPick = pickRandom(['batu', 'gunting', 'kertas']);
      const outcome = suitOutcome(userPick, botPick);
      const verdict = outcome === 'win' ? '🎉 Kamu menang!' : outcome === 'lose' ? '😅 Bot menang!' : '🤝 Seri!';
      await ctx.reply(`✊ *Suit*\n\nKamu: *${userPick}*\nBot: *${botPick}*\n\n${verdict}`);
      return true;
    }

    if (cmd === 'tebak-tebakan' || cmd === 'tebaktebakan' || cmd === 'kuis') {
      const type = cmd === 'kuis' ? 'kuis' : 'tebak';
      await ctx.reply(startQuiz(ctx, type));
      return true;
    }

    return false;
  }
};
