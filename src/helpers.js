import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../config.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Baca gambar header menu dari folder project. Null jika tidak ada.
// Dipakai bot utama dan bot jadibot agar header menu sama.
export function loadMenuImage() {
  if (!config.menu?.image) return null;
  try {
    const filePath = path.resolve(PROJECT_ROOT, config.menu.image);
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

export const formatRupiah = (value) => {
  const number = Number(value || 0);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: config.store.currency,
    maximumFractionDigits: 0
  }).format(Number.isFinite(number) ? number : 0);
};

export const cleanNumber = (value = '') => String(value).replace(/[^\d]/g, '');

// Format tanggal ISO ke WIB yang mudah dibaca. Mengembalikan string asli jika tidak valid.
export function formatDateTimeLoose(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${get('day')}/${get('month')}/${get('year')} ${String(get('hour')).padStart(2, '0')}:${get('minute')} WIB`;
}

// Format durasi uptime ke bahasa Indonesia, contoh: "3 jam, 10 menit, 38 detik".
export function formatUptime(totalSeconds = 0) {
  let seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const days = Math.floor(seconds / 86400);
  seconds %= 86400;
  const hours = Math.floor(seconds / 3600);
  seconds %= 3600;
  const minutes = Math.floor(seconds / 60);
  seconds %= 60;
  const parts = [];
  if (days) parts.push(`${days} hari`);
  if (hours) parts.push(`${hours} jam`);
  if (minutes) parts.push(`${minutes} menit`);
  if (seconds || !parts.length) parts.push(`${seconds} detik`);
  return parts.join(', ');
}

export const truncate = (value, max) => {
  const text = String(value ?? '');
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
};

export const getSenderNumber = (jid = '') => cleanNumber(String(jid).split('@')[0]);

/**
 * Cek owner. Menerima ctx, array ID, atau satu jid.
 * Mendukung jid LID: ID alternatif (senderPn / remoteJidAlt) ikut diperiksa.
 */
export const isOwner = (input) => {
  const ids = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? [input]
      : input?.senderIds || [input?.jid];
  return ids
    .filter(Boolean)
    .some((id) => config.owner.numbers.includes(getSenderNumber(id)));
};

/**
 * Kunci identitas per orang untuk sesi dan data milik user.
 * Di chat pribadi sama dengan jid chat; di grup memakai jid pengirim
 * agar sesi antar anggota tidak tertukar.
 */
export const userJidOf = (ctx) => ctx?.userJid || ctx?.jid || '';

export const makeRefId = (prefix = 'WA') => {
  const now = new Date();
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0')
  ].join('');
  const time = [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0')
  ].join('');
  const random = crypto.randomBytes(3).toString('hex').toUpperCase();
  const cleanPrefix = String(prefix || 'WA').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'WA';
  return `${cleanPrefix}-${date}-${time}-${random}`.slice(0, 50);
};

export function fillTemplate(template, values = {}) {
  return String(template ?? '').replace(/\{(\w+)\}/g, (_, key) => values[key] ?? `{${key}}`);
}

/**
 * Ambil ID interaksi dari respons tombol, list, atau native flow (Baileys 7.x).
 */
export function extractInteraction(message) {
  const content = message?.message;
  if (!content) return null;

  const template = content.templateButtonReplyMessage;
  if (template?.selectedId) {
    return normalizeInteraction('button', template.selectedId, template.selectedDisplayText, template);
  }

  const buttonsResponse = content.buttonsResponseMessage;
  if (buttonsResponse?.selectedButtonId) {
    return normalizeInteraction('button', buttonsResponse.selectedButtonId, buttonsResponse.selectedDisplayText, buttonsResponse);
  }

  const list = content.listResponseMessage;
  const listId = list?.singleSelectReply?.selectedRowId || list?.selectedRowId;
  if (listId) {
    return normalizeInteraction(
      'list',
      listId,
      list?.singleSelectReply?.selectedRowTitle || list?.title || '',
      list
    );
  }

  const interactive = content.interactiveResponseMessage;
  if (interactive) {
    const flow = interactive.nativeFlowResponseMessage;
    let id = flow?.id;
    let text = flow?.displayText || interactive.body?.text || '';

    if (!id && flow?.paramsJson) {
      try {
        const params = JSON.parse(flow.paramsJson);
        id = params.id || params.flow_token;
        text = params.display_text || text;
      } catch {
        // Abaikan JSON rusak; handler lain bisa membaca raw.
      }
    }

    if (id) return normalizeInteraction('interactive', id, text, interactive);
  }

  return null;
}

function normalizeInteraction(type, id, text, raw) {
  const cleanId = String(id || '').slice(0, 200);
  if (!cleanId) return null;
  return { type, id: cleanId, text: String(text || ''), raw };
}

export function getText(message) {
  const content = message?.message;
  if (!content) return '';
  return String(
    content.conversation ||
      content.extendedTextMessage?.text ||
      content.imageMessage?.caption ||
      content.videoMessage?.caption ||
      ''
  ).trim();
}

/**
 * Kirim pesan tombol (native flow, maks. 3 tombol total).
 * Bisa menggabungkan tombol quick reply (`buttons`) dan tombol URL (`urlButtons`)
 * dalam satu pesan, serta gambar header lewat `image`.
 */
export async function sendButtons(
  sock,
  jid,
  { title, body, footer, image, buttons = [], urlButtons = [] } = {},
  quoted,
  options = {}
) {
  const sendOptions = { ...(quoted ? { quoted } : {}), ...options };
  const finalOptions = Object.keys(sendOptions).length ? sendOptions : undefined;
  const quickButtons = buttons
    .filter((button) => button && button.id && button.text)
    .slice(0, 3)
    .map((button) => ({
      type: 'quick_reply',
      id: String(button.id).slice(0, 200),
      text: truncate(button.text, 20)
    }));

  const linkButtons = urlButtons
    .filter((button) => button && button.url && button.text)
    .slice(0, 3)
    .map((button) => ({
      type: 'cta_url',
      text: truncate(button.text, 20),
      url: String(button.url)
    }));

  const nativeButtons = [...linkButtons, ...quickButtons].slice(0, 3);

  if (!nativeButtons.length) {
    return sock.sendMessage(
      jid,
      { text: [title, body].filter(Boolean).join('\n\n') },
      finalOptions
    );
  }

  const payload = {
    interactive: {
      header: image ? { image } : title ? { title: truncate(title, 60) } : undefined,
      body: truncate(body || '', 1024),
      footer: footer ? truncate(footer, 60) : undefined,
      nativeFlow: { buttons: nativeButtons }
    }
  };

  return sock.sendMessage(jid, payload, finalOptions);
}

/**
 * Kirim list single select (maks. 10 baris total).
 * Jika baris <= 3, otomatis dikirim sebagai tombol quick reply.
 */
export async function sendList(
  sock,
  jid,
  { title, body, footer, image, buttonText = 'Pilih', sections = [], maxRows = 10 } = {},
  quoted,
  options = {}
) {
  const sendOptions = { ...(quoted ? { quoted } : {}), ...options };
  const finalOptions = Object.keys(sendOptions).length ? sendOptions : undefined;
  const limitedSections = [];
  let total = 0;

  for (const section of sections) {
    if (total >= maxRows) break;
    const rows = [];
    for (const row of section.rows || []) {
      if (total >= maxRows) break;
      if (!row || !row.id || !row.title) continue;
      rows.push({
        id: truncate(row.id, 200),
        title: truncate(row.title, 24),
        description: row.description ? truncate(row.description, 72) : ''
      });
      total += 1;
    }
    if (rows.length) {
      limitedSections.push({ title: truncate(section.title || 'Menu', 24), rows });
    }
  }

  const flatRows = limitedSections.flatMap((section) => section.rows);

  if (!flatRows.length) {
    return sock.sendMessage(
      jid,
      { text: [title, body].filter(Boolean).join('\n\n') },
      finalOptions
    );
  }

  if (flatRows.length <= 3) {
    return sendButtons(
      sock,
      jid,
      {
        title,
        body,
        footer,
        buttons: flatRows.map((row) => ({ id: row.id, text: row.title }))
      },
      quoted,
      options
    );
  }

  return sock.sendMessage(
    jid,
    {
      interactive: {
        header: image ? { image } : title ? { title: truncate(title, 60) } : undefined,
        body: truncate(body || '', 1024),
        footer: footer ? truncate(footer, 60) : undefined,
        nativeFlow: {
          buttons: [
            {
              type: 'single_select',
              title: truncate(buttonText, 20),
              sections: limitedSections
            }
          ]
        }
      }
    },
    finalOptions
  );
}

// Pecah pesan panjang agar tidak melebihi batas WhatsApp.
export function splitText(text, maxLength = config.bot.maxMessageLength) {
  const content = String(text ?? '');
  if (content.length <= maxLength) return [content];

  const chunks = [];
  let current = '';
  for (const line of content.split('\n')) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxLength) {
      if (current) chunks.push(current);
      if (line.length > maxLength) {
        for (let i = 0; i < line.length; i += maxLength) {
          chunks.push(line.slice(i, i + maxLength));
        }
        current = '';
      } else {
        current = line;
      }
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

export async function sendLongText(ctx, text) {
  const chunks = splitText(text);
  for (const chunk of chunks) {
    await ctx.sendText(chunk);
  }
}

// Kirim teks dan tombol dalam satu pesan agar tidak terpisah jadi dua pesan.
// Jika teks lebih dari batas body tombol (1024), teks dikirim dulu lalu tombol.
export async function sendTextWithButtons(ctx, text, { title, footer, buttons = [] } = {}) {
  const content = String(text ?? '');
  if (content.length > 1024) {
    await sendLongText(ctx, content);
    await ctx.sendButtons({ title, footer, buttons });
    return;
  }
  await ctx.sendButtons({ title, body: content, footer, buttons });
}

// ---------- Grup (akszyn) ----------
const CONTEXT_CONTENT_KEYS = [
  'extendedTextMessage',
  'imageMessage',
  'videoMessage',
  'documentMessage',
  'audioMessage',
  'stickerMessage'
];

export function getContextInfo(message) {
  const content = message?.message || {};
  for (const key of CONTEXT_CONTENT_KEYS) {
    const info = content[key]?.contextInfo;
    if (info && typeof info === 'object') return info;
  }
  return null;
}

export function getMentionedJids(message) {
  const info = getContextInfo(message);
  const list = info?.mentionedJid;
  return Array.isArray(list) ? list.filter(Boolean) : [];
}

export function getQuoted(message) {
  const info = getContextInfo(message);
  if (!info?.quotedMessage) return null;
  const text =
    info.quotedMessage.conversation ||
    info.quotedMessage.extendedTextMessage?.text ||
    info.quotedMessage.imageMessage?.caption ||
    info.quotedMessage.videoMessage?.caption ||
    '';
  return {
    info,
    message: info.quotedMessage,
    key: {
      remoteJid: message?.key?.remoteJid,
      id: info.stanzaId,
      participant: info.participant,
      fromMe: false
    },
    sender: info.participant || null,
    text: String(text || ''),
    type: Object.keys(info.quotedMessage).find((key) => key !== 'messageContextInfo') || null
  };
}

export function footerText() {
  return fillTemplate(config.bot.footer, { name: config.bot.name });
}

export const cleanDigits = (value = '') => String(value).replace(/[^\d]/g, '');

let cachedPublicIp = null;

// Ambil IP publik perangkat (untuk whitelist IP di SekaliPay). Hasil di-cache.
export async function getPublicIp({ force = false } = {}) {
  if (cachedPublicIp && !force) return cachedPublicIp;
  const sources = [
    'https://api.ipify.org',
    'https://ipv4.icanhazip.com',
    'https://ifconfig.me/ip',
    'https://checkip.amazonaws.com',
    'https://ipinfo.io/ip'
  ];
  for (const url of sources) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(4000), headers: { 'User-Agent': 'curl/8.0' } });
      if (!response.ok) continue;
      const text = (await response.text()).trim();
      if (/^[0-9a-fA-F:.]{3,45}$/.test(text)) {
        cachedPublicIp = text;
        return text;
      }
    } catch {
      // Coba sumber berikutnya.
    }
  }
  return cachedPublicIp;
}
