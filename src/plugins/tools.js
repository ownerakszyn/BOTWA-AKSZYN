import config from '../../config.js';
import db from '../db.js';
import { userJidOf } from '../helpers.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import { renderQrPng } from '../services/qrImage.js';
import {
  buildReadMore,
  convertUnits,
  decodeBase64,
  encodeBase64,
  hitungZakat,
  renderBarcodePng,
  safeCalc,
  terbilang,
  unitListText,
  worldClock,
  WORLD_CITIES
} from '../lib/reusableTools.js';

/**
 * Buyer tools lokal (tanpa API): calc, base64, terbilang, konversi, zakat,
 * readmore, qrcode, barcode, worldclock, pomodoro, todo.
 */

const COMMANDS = new Set([
  'calc',
  'hitung',
  'base64',
  'b64',
  'terbilang',
  'bilang',
  'konversi',
  'convert',
  'zakat',
  'readmore',
  'qrcode',
  'qr',
  'barcode',
  'worldclock',
  'jamdunia',
  'waktu',
  'pomodoro',
  'todo'
]);

const PREFIX = config.bot.prefix || '!';
const TODO_LIMIT = 50;
const POMODORO_MAX_MIN = 120;
const pomodoroTimers = new Map();

function parseCommand(text) {
  const trimmed = String(text || '').trim();
  const prefixes = groupCommandPrefixes(config.bot.prefix || '!');
  const used = prefixes.find((item) => trimmed.startsWith(item));
  if (!used) return null;
  const rest = trimmed.slice(used.length).trim();
  if (!rest) return null;
  const head = rest.split(/\s+/)[0].toLowerCase();
  const body = rest.slice(rest.indexOf(rest.split(/\s+/)[0]) + rest.split(/\s+/)[0].length).trim();
  return { cmd: head, body, args: body ? body.split(/\s+/) : [] };
}

function todoKey(jid) {
  return `tools.todo.${jid}`;
}

function getTodo(jid) {
  const saved = db.getSetting(todoKey(jid));
  return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string') : [];
}

function saveTodo(jid, list) {
  const trimmed = list.slice(0, TODO_LIMIT);
  db.setSetting(todoKey(jid), trimmed.length ? trimmed : null);
  return trimmed;
}

function stopPomodoro(jid) {
  const timer = pomodoroTimers.get(jid);
  if (!timer) return false;
  clearTimeout(timer);
  pomodoroTimers.delete(jid);
  return true;
}

function startPomodoro(ctx, minutes, label) {
  stopPomodoro(userJidOf(ctx));
  const timer = setTimeout(async () => {
    pomodoroTimers.delete(userJidOf(ctx));
    try {
      const text = `⏰ *Pomodoro selesai!*${label ? `\n${label}` : ''}\nIstirahat sebentar, lalu lanjut lagi.`;
      await ctx.sock.sendMessage(userJidOf(ctx), { text });
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal kirim notifikasi pomodoro');
    }
  }, minutes * 60_000);
  timer.unref?.();
  pomodoroTimers.set(userJidOf(ctx), timer);
}

function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} menit`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} jam ${rest} menit` : `${hours} jam`;
}

function toolsHelp(prefix) {
  return [
    '🛠️ *Buyer Tools*',
    '',
    `• *${prefix}calc <ekspresi>* — kalkulator (contoh: calc 2+3*4)`,
    `• *${prefix}base64 encode|decode <teks>* — encode/decode Base64`,
    `• *${prefix}terbilang <angka>* — angka jadi kata`,
    `• *${prefix}konversi <nilai> <dari> <ke>* — konversi satuan`,
    `• *${prefix}zakat maal|fitrah|penghasilan ...* — kalkulator zakat`,
    `• *${prefix}readmore <judul> | <isi>* — teks WhatsApp baca selengkapnya`,
    `• *${prefix}qrcode <teks>* — buat QR`,
    `• *${prefix}barcode <teks>* — buat barcode Code128`,
    `• *${prefix}worldclock <kota>* — jam dunia`,
    `• *${prefix}pomodoro <menit> [label]* / *${prefix}pomodoro off* / *${prefix}pomodoro status*`,
    `• *${prefix}todo add|list|done|del|clear ...* — daftar tugas pribadi`
  ].join('\n');
}

export default {
  name: 'tools',
  description: 'Buyer tools lokal: calc, base64, terbilang, konversi, zakat, readmore, qrcode, barcode, worldclock, pomodoro, todo.',

  async onMessage(ctx, { text }) {
    if (!config.features.tools) return false;
    const parsed = parseCommand(text);
    if (!parsed || !COMMANDS.has(parsed.cmd)) return false;
    const { cmd, body, args } = parsed;
    const prefix = PREFIX;

    try {
      // ---------- calc ----------
      if (cmd === 'calc' || cmd === 'hitung') {
        if (!body) {
          await ctx.sendText(`🧮 Gunakan: *${prefix}calc <ekspresi>*\nContoh: ${prefix}calc (12+8)*3`);
          return true;
        }
        const result = safeCalc(body);
        await ctx.sendText(`🧮 \`${body}\` = *${result}*`);
        return true;
      }

      // ---------- base64 ----------
      if (cmd === 'base64' || cmd === 'b64') {
        const sub = (args[0] || '').toLowerCase();
        const rest = body.slice((args[0] || '').length).trim();
        if (!['encode', 'decode', 'enc', 'dec'].includes(sub) || !rest) {
          await ctx.sendText(
            `🔐 *Base64*\n\n• *${prefix}base64 encode <teks>*\n• *${prefix}base64 decode <base64>*`
          );
          return true;
        }
        if (sub === 'encode' || sub === 'enc') {
          await ctx.sendText(`🔐 *Hasil encode:*\n\n${encodeBase64(rest)}`);
        } else {
          await ctx.sendText(`🔓 *Hasil decode:*\n\n${decodeBase64(rest).slice(0, 2000)}`);
        }
        return true;
      }

      // ---------- terbilang ----------
      if (cmd === 'terbilang' || cmd === 'bilang') {
        if (!body) {
          await ctx.sendText(`🔢 Gunakan: *${prefix}terbilang <angka>*\nContoh: ${prefix}terbilang 125000`);
          return true;
        }
        await ctx.sendText(`🔢 ${body.replace(/\s+/g, '')} = *${terbilang(body)}*`);
        return true;
      }

      // ---------- konversi ----------
      if (cmd === 'konversi' || cmd === 'convert') {
        if (args.length < 3) {
          await ctx.sendText(
            `📏 *Konversi Satuan*\n\nGunakan: *${prefix}konversi <nilai> <dari> <ke>*\n` +
              `Contoh: ${prefix}konversi 10 km m\n\n${unitListText()}`
          );
          return true;
        }
        const value = Number(String(args[0]).replace(',', '.'));
        if (!Number.isFinite(value)) throw new Error('Nilai harus berupa angka.');
        const out = convertUnits(value, args[1], args[2]);
        await ctx.sendText(`📏 ${value} ${out.from} = *${out.result} ${out.to}*`);
        return true;
      }

      // ---------- zakat ----------
      if (cmd === 'zakat') {
        const jenis = (args[0] || '').toLowerCase();
        if (!jenis) {
          await ctx.sendText(
            `🕌 *Kalkulator Zakat*\n\n` +
              `• *${prefix}zakat maal <harta> [nisab]*\n` +
              `• *${prefix}zakat fitrah <jiwa> [harga beras/kg]*\n` +
              `• *${prefix}zakat penghasilan <gaji bulanan> [nisab]*`
          );
          return true;
        }
        await ctx.sendText(hitungZakat(jenis, args.slice(1)));
        return true;
      }

      // ---------- readmore ----------
      if (cmd === 'readmore') {
        if (!body) {
          await ctx.sendText(`📖 Gunakan: *${prefix}readmore <judul> | <isi>*`);
          return true;
        }
        let title = '';
        let content = body;
        if (body.includes('|')) {
          const index = body.indexOf('|');
          title = body.slice(0, index).trim();
          content = body.slice(index + 1).trim();
        } else if (body.includes('\n')) {
          const index = body.indexOf('\n');
          title = body.slice(0, index).trim();
          content = body.slice(index + 1).trim();
        }
        if (content.length > 3000) throw new Error('Isi readmore maksimal 3000 karakter.');
        await ctx.sendText(buildReadMore(title, content));
        return true;
      }

      // ---------- qrcode ----------
      if (cmd === 'qrcode' || cmd === 'qr') {
        if (!body) {
          await ctx.sendText(`🔳 Gunakan: *${prefix}qrcode <teks>*`);
          return true;
        }
        if (body.length > 500) throw new Error('Teks QR maksimal 500 karakter.');
        const png = renderQrPng(body, { width: 512 });
        await ctx.sendImage(png, `🔳 QR: ${body.slice(0, 80)}`);
        return true;
      }

      // ---------- barcode ----------
      if (cmd === 'barcode') {
        if (!body) {
          await ctx.sendText(`📊 Gunakan: *${prefix}barcode <teks>* (ASCII, maks 60 karakter)`);
          return true;
        }
        const png = renderBarcodePng(body, { moduleWidth: 2 });
        await ctx.sendImage(png, `📊 Code128: ${body}`);
        return true;
      }

      // ---------- worldclock ----------
      if (cmd === 'worldclock' || cmd === 'jamdunia' || cmd === 'waktu') {
        if (!args[0]) {
          await ctx.sendText(
            `🕒 *Jam Dunia*\n\nGunakan: *${prefix}worldclock <kota>*\nKota: ` +
              WORLD_CITIES.map((item) => item.aliases[0]).join(', ')
          );
          return true;
        }
        const clock = worldClock(args.join(' '));
        await ctx.sendText(`🕒 *${clock.label}*\n${clock.time}\n${clock.date}\nZona: ${clock.tz}`);
        return true;
      }

      // ---------- pomodoro ----------
      if (cmd === 'pomodoro') {
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'off' || sub === 'stop' || sub === 'batal') {
          const stopped = stopPomodoro(userJidOf(ctx));
          await ctx.sendText(stopped ? '⏹️ Pomodoro dihentikan.' : 'ℹ️ Tidak ada pomodoro yang berjalan.');
          return true;
        }
        if (sub === 'status' || sub === 'cek') {
          const active = pomodoroTimers.has(userJidOf(ctx));
          await ctx.sendText(active ? '⏳ Pomodoro sedang berjalan di chat ini.' : 'ℹ️ Tidak ada pomodoro yang berjalan.');
          return true;
        }
        const minutes = Number(sub);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > POMODORO_MAX_MIN) {
          await ctx.sendText(
            `🍅 *Pomodoro*\n\n• *${prefix}pomodoro <1-${POMODORO_MAX_MIN}> [label]*\n` +
              `• *${prefix}pomodoro status*\n• *${prefix}pomodoro off*`
          );
          return true;
        }
        const label = args.slice(1).join(' ').trim().slice(0, 100);
        startPomodoro(ctx, minutes, label);
        await ctx.sendText(
          `🍅 *Pomodoro dimulai*\nDurasi: ${formatDuration(minutes)}${label ? `\nTugas: ${label}` : ''}\n\n` +
            `Bot akan mengingatkan saat waktu habis. Ketik *${prefix}pomodoro off* untuk membatalkan.`
        );
        return true;
      }

      // ---------- todo ----------
      if (cmd === 'todo') {
        const sub = (args[0] || '').toLowerCase();
        const rest = body.slice((args[0] || '').length).trim();
        const list = getTodo(userJidOf(ctx));

        if (!sub || sub === 'list') {
          if (!list.length) {
            await ctx.sendText(`📝 *Todo kosong.*\n\nTambah dengan: *${prefix}todo add <tugas>*`);
            return true;
          }
          const lines = list.map((item, index) => `${index + 1}. ${item}`);
          await ctx.sendText(`📝 *Todo (${list.length}/${TODO_LIMIT})*\n\n${lines.join('\n')}`);
          return true;
        }

        if (sub === 'add') {
          if (!rest) {
            await ctx.sendText(`Gunakan: *${prefix}todo add <tugas>*`);
            return true;
          }
          if (list.length >= TODO_LIMIT) {
            await ctx.sendText(`❌ Todo penuh (${TODO_LIMIT} tugas). Hapus tugas lama dulu.`);
            return true;
          }
          list.push(rest.slice(0, 120));
          saveTodo(userJidOf(ctx), list);
          await ctx.sendText(`✅ Tugas ditambahkan (${list.length}/${TODO_LIMIT}).`);
          return true;
        }

        if (sub === 'done' || sub === 'del' || sub === 'hapus') {
          const index = Number(args[1]);
          if (!Number.isInteger(index) || index < 1 || index > list.length) {
            await ctx.sendText(`❌ Nomor tugas tidak valid. Lihat daftar: *${prefix}todo list*`);
            return true;
          }
          const [removed] = list.splice(index - 1, 1);
          saveTodo(userJidOf(ctx), list);
          await ctx.sendText(`${sub === 'done' ? '✅ Selesai' : '🗑️ Dihapus'}: *${removed}*`);
          return true;
        }

        if (sub === 'clear' || sub === 'reset') {
          saveTodo(userJidOf(ctx), []);
          await ctx.sendText('🧹 Todo dikosongkan.');
          return true;
        }

        await ctx.sendText(
          `📝 *Todo*\n\n• *${prefix}todo add <tugas>*\n• *${prefix}todo list*\n` +
            `• *${prefix}todo done <nomor>*\n• *${prefix}todo del <nomor>*\n• *${prefix}todo clear*`
        );
        return true;
      }

      await ctx.sendText(toolsHelp(prefix));
      return true;
    } catch (error) {
      await ctx.sendText(`❌ ${error.message}`);
      return true;
    }
  }
};
