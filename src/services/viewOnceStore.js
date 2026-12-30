/**
 * Cache sementara pesan view once yang masuk.
 * Pesan kutipan (quotedMessage) dari view once sering tidak membawa url/directPath,
 * jadi media asli disimpan saat pesan view once masuk. Bila socket tersedia,
 * media langsung diunduh ke buffer agar tidak kedaluwarsa.
 */

const MAX_ENTRIES = 200;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PREFETCH_BYTES = 16 * 1024 * 1024;
const cache = new Map();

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

export const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage'];

function unwrap(content) {
  let current = content;
  let wrapped = false;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const next = WRAPPER_KEYS.map((key) => current[key]?.message).find(Boolean);
    if (!next) break;
    if (VIEW_ONCE_WRAPPERS.some((key) => current[key])) {
      wrapped = true;
    }
    current = next;
  }
  return { content: current, wrapped };
}

function prune(now = Date.now()) {
  for (const [id, entry] of cache.entries()) {
    if (now - entry.at > TTL_MS) cache.delete(id);
  }
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function findMedia(unwrapped) {
  const type = MEDIA_TYPES.find((mediaType) => unwrapped?.[mediaType]);
  return type ? { type, media: unwrapped[type] } : null;
}

/**
 * True hanya bila pesan ini sendiri view once (bukan sekadar mengutip view once).
 * Kutipan ada di contextInfo.quotedMessage dan tidak boleh ikut dianggap view once.
 */
export function isViewOnceContent(content) {
  if (!content || typeof content !== 'object') return false;
  const { content: unwrapped, wrapped } = unwrap(content);
  const found = findMedia(unwrapped);
  if (!found) return wrapped;
  return wrapped || Boolean(found.media?.viewOnce);
}

function shouldPrefetch(media) {
  const size = Number(media?.fileLength);
  if (Number.isFinite(size) && size > MAX_PREFETCH_BYTES) return false;
  return Boolean(media?.url || media?.directPath);
}

/**
 * Simpan pesan view once (foto/video/audio) berdasarkan key.id agar bisa diunduh
 * saat user me-reply pesan itu dengan !rvo.
 * `download` opsional: fungsi async yang menerima { key, message } dan mengembalikan Buffer.
 */
export function rememberViewOnce(message, { download, logger } = {}) {
  const id = message?.key?.id;
  const content = message?.message;
  if (!id || !content) return false;

  const { content: unwrapped, wrapped } = unwrap(content);
  const found = findMedia(unwrapped);
  if (!found) return false;
  const { type, media } = found;
  const isViewOnce = wrapped || Boolean(media?.viewOnce);
  if (!isViewOnce) return false;

  const entry = {
    at: Date.now(),
    jid: message?.key?.remoteJid || null,
    type,
    mediaKey: media?.mediaKey ? String(media.mediaKey) : null,
    message: { key: message.key, message: content },
    buffer: null,
    pending: null
  };

  if (typeof download === 'function' && shouldPrefetch(media)) {
    entry.pending = Promise.resolve()
      .then(() => download(entry.message))
      .then((buffer) => {
        if (buffer) entry.buffer = buffer;
        return buffer;
      })
      .catch((error) => {
        logger?.warn?.({ error: error?.message, id, type }, 'RVO: gagal prefetch media view once');
        return null;
      })
      .finally(() => {
        entry.pending = null;
      });
  }

  logger?.info?.(
    {
      id,
      jid: entry.jid,
      type,
      wrapped,
      viewOnce: Boolean(media?.viewOnce),
      mediaFields: Object.keys(media || {}),
      hasUrl: Boolean(media?.url || media?.directPath),
      hasMediaKey: Boolean(media?.mediaKey),
      fromMe: Boolean(message?.key?.fromMe)
    },
    'RVO: pesan view once disimpan ke cache'
  );

  cache.delete(id);
  cache.set(id, entry);
  prune();
  return true;
}

function liveEntry(entry) {
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) return null;
  return entry;
}

export function getViewOnce(id) {
  if (!id) return null;
  const entry = liveEntry(cache.get(String(id)));
  if (!entry) {
    if (cache.has(String(id))) cache.delete(String(id));
    return null;
  }
  return entry.message;
}

/**
 * Cari entri cache berdasarkan ID pesan yang dikutip, atau mediaKey bila ID tidak cocok.
 */
export function findViewOnce({ id, mediaKey, jid, maxAgeMs = 15 * 60 * 1000 } = {}) {
  const key = id ? String(id) : '';
  let entry = key ? cache.get(key) : null;
  if (entry && !liveEntry(entry)) {
    cache.delete(key);
    entry = null;
  }
  if (!entry && mediaKey) {
    const wanted = String(mediaKey);
    for (const candidate of cache.values()) {
      if (!liveEntry(candidate)) continue;
      if (candidate.mediaKey === wanted) {
        entry = candidate;
        break;
      }
    }
  }
  // Cadangan: pesan view once terakhir di chat yang sama dalam beberapa menit.
  // ID kutipan kadang berbeda dari ID pesan asli yang diterima bot.
  if (!entry && jid) {
    const now = Date.now();
    const userPart = (value) => String(value || '').split('@')[0].split(':')[0];
    const wantedUser = userPart(jid);
    let latest = null;
    for (const candidate of cache.values()) {
      if (!liveEntry(candidate)) continue;
      if (candidate.jid !== jid && userPart(candidate.jid) !== wantedUser) continue;
      if (now - candidate.at > maxAgeMs) continue;
      if (!candidate.buffer && !candidate.pending && !candidate.message) continue;
      if (!latest || candidate.at >= latest.at) latest = candidate;
    }
    entry = latest;
  }
  return entry || null;
}

// Catatan singkat semua pesan masuk terakhir untuk diagnosa RVO.
const MAX_RECENT_INCOMING = 20;
const recentIncoming = [];

export function noteIncoming(message, meta = {}) {
  const content = message?.message;
  recentIncoming.push({
    at: Date.now(),
    id: message?.key?.id ? String(message.key.id) : null,
    jid: message?.key?.remoteJid || null,
    fromMe: Boolean(message?.key?.fromMe),
    upsertType: meta.type || null,
    keys: content && typeof content === 'object' ? Object.keys(content).slice(0, 6) : [],
    stubType: message?.messageStubType || null,
    stubParams: Array.isArray(message?.messageStubParameters)
      ? message.messageStubParameters.join(',').slice(0, 60)
      : null,
    preview:
      content && typeof content === 'object'
        ? JSON.stringify(content).slice(0, 220)
        : String(content ?? '').slice(0, 220)
  });
  if (recentIncoming.length > MAX_RECENT_INCOMING) recentIncoming.shift();
}

export function recentIncomingMessages(limit = 5) {
  return recentIncoming.slice(-limit);
}

export function recentViewOnceIds(limit = 5) {
  return [...cache.entries()]
    .slice(-limit)
    .map(([id, entry]) => ({ id, jid: entry.jid, type: entry.type, hasBuffer: Boolean(entry.buffer) }));
}

export function clearViewOnceCache() {
  cache.clear();
}

/**
 * Patch proto.ClientPayload.encode agar bot terlihat sebagai klien Android.
 * WhatsApp menahan media view once dari perangkat tertaut berplatform web.
 * Dengan platform ANDROID dan tanpa webInfo, isi view once ikut dikirim ke bot.
 * Harus dipanggil sebelum makeWASocket. Butuh restart penuh; bila login gagal,
 * hapus folder session lalu pair ulang.
 */
export function patchClientPayloadForViewOnce(proto) {
  const CP = proto?.ClientPayload;
  if (!CP || typeof CP.encode !== 'function') return false;
  if (globalThis.__akszynRvoClientPatch) return true;

  const androidPlatform = CP.UserAgent?.Platform?.ANDROID ?? 0;
  const originalEncode = CP.encode;
  CP.encode = function encodeWithAndroidUserAgent(message, writer) {
    try {
      if (message?.userAgent && typeof message.userAgent === 'object') {
        message.userAgent.platform = androidPlatform;
        message.userAgent.osVersion = '13';
      }
      if (message && 'webInfo' in message) delete message.webInfo;
    } catch {
      // Jangan ganggu proses encode bila bentuk objek berbeda.
    }
    return originalEncode.call(this, message, writer);
  };
  globalThis.__akszynRvoClientPatch = true;
  return true;
}
