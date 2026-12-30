import config from '../../config.js';
import {
  findViewOnce,
  recentViewOnceIds,
  recentIncomingMessages
} from '../services/viewOnceStore.js';

/**
 * RVO (Read View Once): buka media view once dengan cara reply pesan view once
 * lalu ketik !rvo (atau rvo). Bot mengunduh media dan mengirim ulang sebagai
 * media biasa tanpa flag view once.
 */

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage'];
const WRAPPER_KEYS = [
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'ephemeralMessage',
  'documentWithCaptionMessage',
  'deviceSentMessage',
  'editedMessage',
  'associatedChildMessage'
];
const VIEW_ONCE_WRAPPERS = [
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension'
];

function unwrapMessage(message) {
  let current = message;
  let wrappedViewOnce = false;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const key = WRAPPER_KEYS.find((wrapper) => current[wrapper]?.message);
    if (!key) break;
    if (VIEW_ONCE_WRAPPERS.includes(key)) wrappedViewOnce = true;
    current = current[key].message;
  }
  return { message: current, wrappedViewOnce };
}

/**
 * Ambil media dari pesan yang di-reply (quoted message).
 * Mengembalikan { type, media, quoted, stanzaId, participant, wrappedViewOnce, isViewOnce } atau null.
 */
export function getQuotedMedia(message) {
  const content = message?.message || {};
  const contextInfo =
    content.extendedTextMessage?.contextInfo ||
    content.imageMessage?.contextInfo ||
    content.videoMessage?.contextInfo ||
    content.audioMessage?.contextInfo;
  const quoted = contextInfo?.quotedMessage;
  if (!quoted || typeof quoted !== 'object') return null;

  const { message: unwrapped, wrappedViewOnce } = unwrapMessage(quoted);
  if (!unwrapped || typeof unwrapped !== 'object') return null;

  for (const type of MEDIA_TYPES) {
    const media = unwrapped[type];
    if (media && typeof media === 'object') {
      return {
        type,
        media,
        quoted,
        stanzaId: contextInfo.stanzaId || null,
        participant: contextInfo.participant || null,
        wrappedViewOnce,
        isViewOnce: wrappedViewOnce || media.viewOnce === true
      };
    }
  }
  return null;
}

function isRvoCommand(text) {
  const command = String(text || '').trim().toLowerCase();
  const prefix = config.bot.prefix || '!';
  return [`${prefix}rvo`, 'rvo', '/rvo'].includes(command);
}

async function downloadQuotedMedia(ctx, message, quotedInfo) {
  // Quoted view once sering tidak punya url/directPath. Utamakan pesan asli yang
  // tersimpan di cache (saat pesan view once masuk), lalu coba quoted message.
  const cached = findViewOnce({
    id: quotedInfo.stanzaId,
    mediaKey: quotedInfo.media?.mediaKey,
    jid: ctx.jid
  });
  if (cached?.buffer) return cached.buffer;
  if (cached?.pending) {
    const prefetched = await cached.pending;
    if (prefetched) return prefetched;
  }
  const candidates = [];
  if (cached?.message) candidates.push(cached.message);
  candidates.push({
    key: {
      ...(message?.key || {}),
      ...(quotedInfo.stanzaId ? { id: quotedInfo.stanzaId } : {})
    },
    // Kirim hanya konten media yang sudah di-unwrap agar kompatibel dengan
    // pesan view once yang dibungkus viewOnceMessage/viewOnceMessageV2.
    message: { [quotedInfo.type]: quotedInfo.media }
  });

  const runDownload = async (target) => {
    if (typeof ctx.downloadMediaMessage === 'function') {
      return ctx.downloadMediaMessage({ message: target, quoted: quotedInfo });
    }
    const baileys = await import('baileys');
    return baileys.downloadMediaMessage(
      target,
      'buffer',
      {},
      { logger: ctx.logger, reuploadRequest: ctx.sock?.updateMediaMessage }
    );
  };

  let lastError = null;
  for (const target of candidates) {
    try {
      return await runDownload(target);
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError && /media key/i.test(lastError.message || '')) {
    throw new Error(
      'Kunci media hangus dan tidak ada di memori. Pastikan pesan view once dikirim *setelah* bot menyala.'
    );
  }
  throw lastError || new Error('Media view once tidak ditemukan');
}

function buildMediaPayload(quotedInfo, buffer) {
  const { type, media } = quotedInfo;
  const caption = media.caption ? String(media.caption) : '';
  const tag = `🔓 *RVO Terbuka!*${caption ? `\n\n📝 Keterangan: ${caption}` : ''}`;

  if (type === 'imageMessage') {
    return {
      image: buffer,
      mimetype: media.mimetype || 'image/jpeg',
      caption: tag
    };
  }
  if (type === 'videoMessage') {
    return {
      video: buffer,
      mimetype: media.mimetype || 'video/mp4',
      caption: tag,
      gifPlayback: Boolean(media.gifPlayback)
    };
  }
  if (type === 'documentMessage') {
    return {
      document: buffer,
      mimetype: media.mimetype || 'application/pdf',
      fileName: media.fileName || 'view-once',
      caption: tag
    };
  }
  return {
    audio: buffer,
    mimetype: media.mimetype || 'audio/ogg; codecs=opus',
    ptt: Boolean(media.ptt)
  };
}

export default {
  name: 'rvo',
  description: 'Buka media view once dengan reply pesan lalu ketik !rvo.',

  async onMessage(ctx, { text, message }) {
    if (!isRvoCommand(text)) return false;

    const sourceMessage = message || ctx.message;
    const quotedInfo = getQuotedMedia(sourceMessage);
    if (!quotedInfo) {
      await ctx.sendText(
        `Reply pesan *view once* (foto, video, atau audio) dengan *${config.bot.prefix}rvo*.`
      );
      return true;
    }

    if (!quotedInfo.isViewOnce) {
      await ctx.sendText(`❌ Pesan yang direply bukan View Once (1x lihat). (${quotedInfo.type})`);
      return true;
    }

    if (!ctx.sock || typeof ctx.sock.sendMessage !== 'function') {
      await ctx.sendText('Bot belum terhubung ke WhatsApp. Coba lagi sebentar.');
      return true;
    }

    try {
      await ctx.sendText('⏳ Membuka segel privasi pesan...');
      const buffer = await downloadQuotedMedia(ctx, sourceMessage, quotedInfo);
      if (!buffer) throw new Error('Buffer media kosong');
      const payload = buildMediaPayload(quotedInfo, buffer);
      await ctx.sock.sendMessage(ctx.jid, payload, { quoted: sourceMessage });
    } catch (error) {
      const cached = findViewOnce({
        id: quotedInfo.stanzaId,
        mediaKey: quotedInfo.media?.mediaKey,
        jid: ctx.jid
      });
      ctx.logger?.warn?.(
        {
          error: error.message,
          type: quotedInfo.type,
          stanzaId: quotedInfo.stanzaId,
          hasCache: Boolean(cached),
          hasMediaKey: Boolean(quotedInfo.media?.mediaKey),
          hasUrl: Boolean(quotedInfo.media?.url || quotedInfo.media?.directPath),
          recentCache: recentViewOnceIds(5)
        },
        'Gagal membuka pesan view once'
      );
      const hasMediaSource = Boolean(
        quotedInfo.media?.mediaKey && (quotedInfo.media?.url || quotedInfo.media?.directPath)
      );
      if (!cached && !hasMediaSource) {
        // Sejak update WhatsApp, media view once ditahan dari perangkat tertaut.
        await ctx.sendText(
          '❌ Gagal membuka pesan view once: WhatsApp tidak mengirim media view once ke perangkat tertaut (bot). Media itu hanya ada di HP utama. Buka langsung di HP.'
        );
        return true;
      }
      const cacheInfo = recentViewOnceIds(3)
        .map((item) => `${String(item.id).slice(-6)}:${item.type}${item.hasBuffer ? ':buffer' : ''}`)
        .join(', ');
      const incomingInfo = recentIncomingMessages(5)
        .map(
          (item) =>
            `${String(item.id || '').slice(-6)}:${item.upsertType || '?'}:${item.fromMe ? 'me' : 'in'}:${(item.keys || []).join('+') || 'KOSONG'}` +
            `${item.stubType ? `:stub=${item.stubType}` : ''}` +
            `${item.preview ? `:${item.preview}` : ''}`
        )
        .join(' | ');
      await ctx.sendText(
        `❌ Gagal membuka pesan view once: ${error.message}\n` +
          `Info: cache=${cached ? 'ada' : 'tidak ada'}, cache terakhir=${cacheInfo || 'kosong'}\n` +
          `Pesan masuk terakhir: ${incomingInfo || 'kosong'}`
      );
    }
    return true;
  }
};
