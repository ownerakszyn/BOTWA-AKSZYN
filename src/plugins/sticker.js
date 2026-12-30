import { downloadMediaMessage } from 'baileys';
import config from '../../config.js';
import { parseGroupCommand } from '../services/groupStore.js';
import {
  addStickerExif,
  imageExtension,
  imageToSticker,
  isWebp,
  videoExtension,
  videoToSticker,
  webpToImage,
  webpToVideo
} from '../services/sticker.js';

/**
 * Sticker system (akszyn) memakai FFmpeg sistem.
 * Perintah: sticker/stiker, toimg, tovideo, swm.
 */

const COMMANDS = new Set(['sticker', 'stiker', 'toimg', 'tovideo', 'swm']);
const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'stickerMessage', 'documentMessage'];

function findMedia(ctx) {
  if (ctx.quoted?.message) {
    const type = MEDIA_TYPES.find((key) => ctx.quoted.message[key]);
    if (type) {
      return {
        key: ctx.quoted.key,
        message: ctx.quoted.message,
        type,
        media: ctx.quoted.message[type]
      };
    }
  }
  const content = ctx.message?.message || {};
  const type = MEDIA_TYPES.find((key) => content[key]);
  if (type) {
    return { key: ctx.message.key, message: content, type, media: content[type] };
  }
  return null;
}

async function downloadSource(ctx, source) {
  if (typeof ctx.downloadMedia === 'function') {
    return ctx.downloadMedia(source);
  }
  return downloadMediaMessage(
    { key: source.key, message: source.message },
    'buffer',
    {},
    { logger: ctx.logger, reuploadRequest: ctx.sock?.updateMediaMessage }
  );
}

function mediaKind(source) {
  const mimetype = String(source.media?.mimetype || '').toLowerCase();
  if (source.type === 'videoMessage' || mimetype.startsWith('video/')) return 'video';
  if (source.type === 'stickerMessage' || mimetype === 'image/webp') return 'sticker';
  if (source.type === 'imageMessage' || imageExtension(mimetype)) return 'image';
  return '';
}

async function handleSticker(ctx, { cmd, args, rest }) {
  const source = findMedia(ctx);
  if (!source) {
    await ctx.reply(
      `❌ Kirim media dengan caption *${config.bot.prefix}${cmd}* atau reply media.\n\n` +
        `• *${config.bot.prefix}sticker* — gambar/video/GIF jadi stiker\n` +
        `• *${config.bot.prefix}swm <pack> | <author>* — stiker + watermark\n` +
        `• *${config.bot.prefix}toimg* — stiker jadi gambar\n` +
        `• *${config.bot.prefix}tovideo* — stiker jadi video`
    );
    return true;
  }

  const kind = mediaKind(source);
  const mimetype = String(source.media?.mimetype || '').toLowerCase();
  const declaredSize = Number(source.media?.fileLength || 0);
  if (declaredSize > 10 * 1024 * 1024) {
    await ctx.reply('❌ Media terlalu besar (maks 10 MB).');
    return true;
  }

  if (cmd === 'toimg') {
    if (kind !== 'sticker' && mimetype !== 'image/webp') {
      await ctx.reply(`❌ Reply stiker dengan *${config.bot.prefix}toimg*.`);
      return true;
    }
    const buffer = await downloadSource(ctx, source);
    const png = await webpToImage(buffer);
    await ctx.sendImage(png, '🖼️ Sticker jadi gambar');
    return true;
  }

  if (cmd === 'tovideo') {
    if (kind !== 'sticker' && mimetype !== 'image/webp') {
      await ctx.reply(`❌ Reply stiker dengan *${config.bot.prefix}tovideo*.`);
      return true;
    }
    const buffer = await downloadSource(ctx, source);
    const mp4 = await webpToVideo(buffer);
    await ctx.sock.sendMessage(
      ctx.jid,
      { video: mp4, mimetype: 'video/mp4', gifPlayback: true },
      { quoted: ctx.message }
    );
    return true;
  }

  // sticker / swm
  if (!kind || kind === 'sticker') {
    if (kind === 'sticker') {
      const buffer = await downloadSource(ctx, source);
      if (!isWebp(buffer)) throw new Error('Sticker tidak valid.');
      let out = buffer;
      if (cmd === 'swm') out = addStickerExif(buffer, parseWatermark(rest));
      await ctx.sock.sendMessage(ctx.jid, { sticker: out }, { quoted: ctx.message });
      return true;
    }
    await ctx.reply(`❌ Jenis media tidak didukung. Gunakan gambar, video pendek, atau stiker.`);
    return true;
  }

  const buffer = await downloadSource(ctx, source);
  let sticker;
  if (kind === 'video') {
    if (!videoExtension(mimetype)) throw new Error('Format video tidak didukung. Gunakan MP4, WEBM, MOV, atau 3GP.');
    sticker = await videoToSticker(buffer, mimetype);
  } else {
    if (!imageExtension(mimetype)) throw new Error('Format gambar tidak didukung. Gunakan JPG, PNG, WEBP, atau GIF.');
    sticker = await imageToSticker(buffer, mimetype);
  }
  if (cmd === 'swm') sticker = addStickerExif(sticker, parseWatermark(rest));
  await ctx.sock.sendMessage(ctx.jid, { sticker }, { quoted: ctx.message });
  return true;
}

function parseWatermark(rest = '') {
  const value = String(rest || '').trim();
  const defaults = { packname: config.bot.name || 'akszyn-Md', author: config.owner.name || 'Akszayn' };
  if (!value) return defaults;
  const parts = value.split('|').map((item) => item.trim());
  return {
    packname: parts[0] || defaults.packname,
    author: parts[1] || defaults.author
  };
}

export default {
  name: 'sticker',
  description: 'Sticker system berbasis FFmpeg sistem: sticker, swm, toimg, tovideo.',

  async onMessage(ctx, { text }) {
    if (!config.features.sticker) return false;
    const prefix = config.bot.prefix || '!';
    const textClean = String(text || '').trim();
    const parsed = parseGroupCommand(textClean, prefix);
    const cmd = parsed?.cmd || (textClean.toLowerCase() === 'sticker' || textClean.toLowerCase() === 'stiker' ? textClean.toLowerCase() : '');
    if (!COMMANDS.has(cmd)) return false;
    try {
      if (!parsed && !findMedia(ctx)) return false;
      if (!parsed && ctx.message?.message && !MEDIA_TYPES.some((key) => ctx.message.message[key])) return false;
      return await handleSticker(ctx, {
        cmd,
        args: parsed?.args || [],
        rest: parsed?.rest || ''
      });
    } catch (error) {
      await ctx.reply(`❌ ${error.message}`);
      return true;
    }
  }
};
