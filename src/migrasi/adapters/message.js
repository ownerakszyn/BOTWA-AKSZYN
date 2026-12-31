/**
 * Adapter objek `m` (gaya plugin sumber) ke ctx plugin bot ini.
 */
import config from '../../../config.js';

const getType = (content = {}) => Object.keys(content).find((key) => key !== 'messageContextInfo') || null;

function mediaOf(content = {}) {
  const type = getType(content);
  const map = {
    imageMessage: 'image',
    videoMessage: 'video',
    audioMessage: 'audio',
    stickerMessage: 'sticker',
    documentMessage: 'document'
  };
  return { type, mediaType: map[type] || null, mediaContent: type ? content[type] : null };
}

async function download(message, sock) {
  if (!message) return null;
  try {
    const baileys = await import('baileys');
    const buffer = await baileys.downloadMediaMessage(
      message,
      'buffer',
      {},
      {
        logger: console,
        reuploadRequest: typeof sock?.updateMediaMessage === 'function' ? sock.updateMediaMessage.bind(sock) : undefined
      }
    );
    return buffer || null;
  } catch {
    return null;
  }
}

function wrapSock(rawSock) {
  if (!rawSock) return rawSock;
  return new Proxy(rawSock, {
    get(target, prop) {
      if (prop === 'sendPreview') {
        return async (jid, data = {}, options = {}) => {
          const text = [data.title, data.description, data.caption].filter(Boolean).join('\n');
          return target.sendMessage(jid, { text }, options?.quoted ? { quoted: options.quoted } : {});
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

export function createMessage(ctx, { command, prefix, text = '', args = [] }) {
  const sock = wrapSock(ctx.sock);
  const mentionedJid = [...(ctx.mentionedJids || [])];
  const sender = ctx.sender || ctx.userJid || ctx.jid;
  const pushName = ctx.message?.pushName || '';
  const rawMessage = ctx.message || {};
  const content = rawMessage.message || {};
  const current = mediaOf(content);
  const quotedRaw = ctx.quoted || null;
  const quotedContent = quotedRaw?.message || {};
  const quotedMedia = mediaOf(quotedContent);

  const send = (payload, options = {}) =>
    sock.sendMessage(ctx.jid, payload, {
      quoted: options.quoted === false ? undefined : ctx.message,
      ...(options.quoted && options.quoted !== true ? { quoted: options.quoted } : {})
    });

  const quoted = quotedRaw
    ? {
        ...quotedRaw,
        chat: ctx.jid,
        sender: quotedRaw.sender || quotedRaw.key?.participant || null,
        body: quotedRaw.text || '',
        caption: quotedRaw.text || '',
        id: quotedRaw.key?.id || quotedRaw.id || '',
        stanzaId: quotedRaw.key?.id || quotedRaw.id || '',
        fromMe: Boolean(quotedRaw.key?.fromMe),
        isBaileys: false,
        type: quotedMedia.type,
        mtype: quotedMedia.type,
        mimetype: quotedMedia.mediaContent?.mimetype || '',
        isMedia: Boolean(quotedMedia.mediaType),
        isImage: quotedMedia.mediaType === 'image',
        isVideo: quotedMedia.mediaType === 'video',
        isAudio: quotedMedia.mediaType === 'audio',
        isSticker: quotedMedia.mediaType === 'sticker',
        isDocument: quotedMedia.mediaType === 'document',
        download: async () =>
          download(
            {
              key: quotedRaw.key || { remoteJid: ctx.jid, id: quotedRaw.id, participant: quotedRaw.sender },
              message: quotedContent
            },
            sock
          )
      }
    : null;

  const m = {
    sock,
    conn: sock,
    chat: ctx.jid,
    from: ctx.jid,
    jid: ctx.jid,
    sender,
    pushName,
    botNumber: String(sock?.user?.id || '').split(':')[0].split('@')[0] || '',
    isGroup: Boolean(ctx.isGroup),
    isPrivate: !ctx.isGroup,
    isOwner: Boolean(ctx.isOwner),
    isAdmin: Boolean(ctx.isAdmin),
    isBotAdmin: Boolean(ctx.botIsAdmin),
    isPremium: false,
    isVip: false,
    isPartner: false,
    isBanned: false,
    isRegistered: false,
    prefix,
    command,
    args,
    text: String(text || '').trim(),
    fullArgs: String(text || '').trim(),
    body: `${prefix}${command}${text ? ` ${text}` : ''}`,
    mentionedJid,
    key: rawMessage.key || {},
    id: rawMessage.key?.id || '',
    messageTimestamp: rawMessage.messageTimestamp || Math.floor(Date.now() / 1000),
    fromMe: Boolean(rawMessage.key?.fromMe),
    msg: content,
    message: content,
    type: current.type,
    mtype: current.type,
    mimetype: current.mediaContent?.mimetype || '',
    isMedia: Boolean(current.mediaType),
    isImage: current.mediaType === 'image',
    isVideo: current.mediaType === 'video',
    isAudio: current.mediaType === 'audio',
    isSticker: current.mediaType === 'sticker',
    isDocument: current.mediaType === 'document',
    isQuoted: Boolean(quotedRaw),
    quoted,
    quotedBody: quoted?.body || '',
    groupMetadata: ctx.groupMetadata || null,
    groupMembers: ctx.groupMetadata?.participants || [],
    groupName: ctx.groupMetadata?.subject || '',
    groupJid: ctx.jid,
    participants: ctx.groupMetadata?.participants || [],
    contextInfo: ctx.contextInfo || null,
    download: async () => download(rawMessage, sock),
    getQuotedObj: async () => quoted,
    reply: async (contentValue, options = {}) => {
      if (contentValue && typeof contentValue === 'object') {
        const payload = { ...contentValue };
        if (Array.isArray(options.mentions) && options.mentions.length) payload.mentions = options.mentions;
        if (options.caption && !payload.caption) payload.caption = options.caption;
        return send(payload, options);
      }
      const payload = { text: String(contentValue ?? '') };
      if (Array.isArray(options.mentions) && options.mentions.length) payload.mentions = options.mentions;
      return send(payload, options);
    },
    replyQuoted: async (contentValue, options = {}) => send(typeof contentValue === 'string' ? { text: contentValue } : contentValue, options),
    delete: async (target = rawMessage) => {
      try {
        return await sock.sendMessage(ctx.jid, { delete: target.key || target });
      } catch {
        return null;
      }
    }
  };

  m.react = async (emoji) => {
    if (typeof ctx.react === 'function') return ctx.react(emoji);
    try {
      return await sock.sendMessage(ctx.jid, { react: { text: String(emoji || ''), key: ctx.message.key } });
    } catch {
      return null;
    }
  };

  return m;
}

export const sourceConfig = config;
