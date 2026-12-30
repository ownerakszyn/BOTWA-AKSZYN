import config from '../../config.js';
import { vamxDownload, vamxGet } from '../lib/vamx.js';

/**
 * QC (Quote Sticker): buat gambar quote chat berwarna.
 * Pakai: !qc <warna> <text> atau reply pesan lalu !qc <warna>.
 */

const COMMANDS = new Set(['qc', 'qcstc', 'stcqc', 'qcstic', 'qcstick', 'quotesticker']);

const COLORS = {
  pink: '#f68ac9',
  blue: '#6cace4',
  red: '#f44336',
  green: '#4caf50',
  yellow: '#ffeb3b',
  purple: '#9c27b0',
  darkblue: '#0d47a1',
  lightblue: '#03a9f4',
  ash: '#9e9e9e',
  orange: '#ff9800',
  black: '#000000',
  white: '#ffffff',
  teal: '#008080',
  lightpink: '#FFC0CB',
  chocolate: '#A52A2A',
  salmon: '#FFA07A',
  magenta: '#FF00FF',
  tan: '#D2B48C',
  wheat: '#F5DEB3',
  deeppink: '#FF1493',
  fire: '#B22222',
  skyblue: '#00BFFF',
  brightskyblue: '#1E90FF',
  hotpink: '#FF69B4',
  lightskyblue: '#87CEEB',
  seagreen: '#20B2AA',
  darkred: '#8B0000',
  orangered: '#FF4500',
  cyan: '#48D1CC',
  violet: '#BA55D3',
  mossgreen: '#00FF7F',
  darkgreen: '#008000',
  navyblue: '#191970',
  darkorange: '#FF8C00',
  darkpurple: '#9400D3',
  fuchsia: '#FF00FF',
  darkmagenta: '#8B008B',
  darkgray: '#2F4F4F',
  peachpuff: '#FFDAB9',
  darkishgreen: '#BDB76B',
  darkishred: '#DC143C',
  goldenrod: '#DAA520',
  darkishgray: '#696969',
  darkishpurple: '#483D8B',
  gold: '#FFD700',
  silver: '#C0C0C0'
};

const DEFAULT_PP = 'https://files.catbox.moe/nwvkbt.png';

async function getProfilePicture(sock, jid) {
  try {
    return await sock.profilePictureUrl(jid, 'image');
  } catch {
    return DEFAULT_PP;
  }
}

async function react(ctx, emoji) {
  try {
    await ctx.sock.sendMessage(ctx.jid, {
      react: { text: emoji, key: ctx.message.key }
    });
  } catch {}
}

// Ubah PNG hasil API jadi sticker webp kalau sharp tersedia. Kalau tidak ada, null.
async function toStickerWebp(buffer) {
  try {
    const mod = await import('sharp');
    const sharp = mod.default || mod;
    return await sharp(buffer).resize(512, 512, { fit: 'contain' }).webp().toBuffer();
  } catch {
    return null;
  }
}

export default {
  name: 'qc',
  description: 'Membuat quote sticker berwarna dari teks atau pesan yang di-reply.',

  async onMessage(ctx, { text }) {
    if (!ctx.command || !COMMANDS.has(ctx.command)) return false;

    const prefix = config.bot.prefix || '!';
    const textClean = String(text || '').trim();
    const firstToken = textClean.split(/\s+/)[0] || '';
    const args = textClean.slice(firstToken.length).trim().split(/\s+/).filter(Boolean);

    if (args.length < 1 || (args.length < 2 && !ctx.quoted)) {
      const colorList = Object.keys(COLORS).join(', ');
      await ctx.reply(
        `💬 *ǫᴜᴏᴛᴇ sᴛɪᴄᴋᴇʀ*\n\n` +
          `╭┈┈⬡「 📋 *ᴄᴀʀᴀ ᴘᴀᴋᴀɪ* 」\n` +
          `┃ ◦ \`${prefix}qc <warna> <text>\`\n` +
          `┃ ◦ Reply pesan + \`${prefix}qc <warna>\`\n` +
          `╰┈┈⬡\n\n` +
          `> Contoh: \`${prefix}qc pink Hai semuanya!\`\n\n` +
          `╭┈┈⬡「 🎨 *ᴡᴀʀɴᴀ* 」\n` +
          `┃ ${colorList}\n` +
          `╰┈┈⬡`
      );
      return true;
    }

    const color = args[0].toLowerCase();
    const backgroundColor = COLORS[color];
    if (!backgroundColor) {
      await ctx.reply(
        `❌ *ᴇʀʀᴏʀ*\n\n> Warna \`${color}\` tidak ditemukan!\n> Gunakan salah satu warna yang tersedia.`
      );
      return true;
    }

    let message = args.slice(1).join(' ');
    if (ctx.quoted && !message) {
      message = ctx.quoted.text || ctx.quoted.message?.conversation || '';
    }
    if (!message) {
      await ctx.reply(`❌ *ᴇʀʀᴏʀ*\n\n> Masukkan text untuk quote!`);
      return true;
    }
    if (message.length > 80) {
      await ctx.reply(`❌ *ᴇʀʀᴏʀ*\n\n> Maksimal 80 karakter! (Saat ini: ${message.length})`);
      return true;
    }

    await react(ctx, '🕕');

    try {
      const username = ctx.message?.pushName || 'User';
      const avatar = await getProfilePicture(ctx.sock, ctx.sender || ctx.jid);
      const qcRes = await vamxGet(
        '/api/v1/canvas/qc',
        { text: message, name: username, username },
        { timeout: 60000 }
      );
      if (!qcRes?.url) throw new Error('Response VamxAPI tidak berisi url gambar');
      const buffer = await vamxDownload(qcRes.url);

      const webp = await toStickerWebp(buffer);
      if (webp) {
        await ctx.sock.sendMessage(ctx.jid, { sticker: webp }, { quoted: ctx.message });
      } else {
        // sharp belum terpasang: kirim sebagai gambar biasa.
        await ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: `💬 ${message}` }, { quoted: ctx.message });
      }
      await react(ctx, '✅');
    } catch (error) {
      await react(ctx, '❌');
      await ctx.reply(`❌ *ᴇʀʀᴏʀ*\n\n> ${error.message}`);
    }
    return true;
  }
};
