import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../config.js';
import { formatUptime, truncate } from '../helpers.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import AkszaynBuilder from '../lib/akszyn-builder.js';

const { AIRich, Toolkit } = AkszaynBuilder;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER_ANIMATION = path.resolve(__dirname, '../../assets/owner-card.mp4');
const ANIMATION_DURATION = 4;

const ALIASES = new Set(['owner', 'creator', 'dev', 'developer']);

const TITLES = ['👑 *INFORMASI OWNER*', '👑 *KONTAK OWNER*', '👑 *OWNER BOT*'];
const TAGS = [
  'Punya kendala, request fitur, atau tertarik sewa/beli bot? Langsung chat owner ya!',
  'Butuh bantuan? Hubungi owner lewat tombol di bawah.',
  'Ada pertanyaan, bug, atau kerja sama? Owner siap membantu.',
  'Jangan ragu chat owner kalau ada kendala saat order.'
];
const NOTES = [
  'Fast response ✅',
  'Online & aktif 🟢',
  'Siap membantu 🚀',
  'Balas secepatnya ⚡'
];
const TIPS = [
  'Ketik {p}menu untuk buka katalog dan layanan',
  'Ketik {p}owner untuk menghubungi owner',
  'Ketik {p}topup untuk isi saldo',
  'Ketik {p}riwayat untuk cek pesanan',
  'Ketik {p}cari <kata> untuk cari produk'
];

const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

let animationCache = { sock: null, url: null, size: 0 };

async function uploadOwnerAnimation(sock) {
  if (animationCache.sock === sock && animationCache.url) return animationCache;
  const buffer = fs.readFileSync(OWNER_ANIMATION);
  const url = await Toolkit.resolveMedia(sock, buffer, 'video');
  if (!url) throw new Error('Gagal upload animasi owner');
  animationCache = { sock, url, size: buffer.length };
  return animationCache;
}

// GIF biasa ala WhatsApp: video mp4 tanpa suara dengan gifPlayback true.
async function sendGifBubble(ctx, caption) {
  const video = fs.readFileSync(OWNER_ANIMATION);
  await ctx.sock.sendMessage(ctx.jid, { video, gifPlayback: true, caption }, { quoted: ctx.message });
}

export function wibNow(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
      .formatToParts(now)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value])
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const weekday = DAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return {
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
    date: `${weekday}, ${day} ${MONTHS[month - 1]} ${year}`
  };
}

function formatRuntimeShort(seconds = process.uptime()) {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days) return `${days}hr ${hours}jm`;
  if (hours) return `${hours}jm ${mins}mn`;
  return `${mins}mn ${secs}dt`;
}

function parseOwnerCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (ALIASES.has(lower)) return true;
  const prefixes = groupCommandPrefixes();
  for (const prefix of prefixes) {
    if (!lower.startsWith(prefix.toLowerCase())) continue;
    const rest = lower.slice(prefix.length).trim();
    const cmd = rest.split(/\s+/)[0];
    if (ALIASES.has(cmd)) return true;
  }
  return false;
}

export function buildOwnerCard({ numbers = config.owner.numbers, name = config.owner.name, botName = config.bot.name } = {}) {
  const list = (numbers || []).map((n) => String(n).replace(/\D/g, '')).filter(Boolean);
  const cleanNumber = list.length ? pick(list) : '';
  const ownerName = truncate(name || 'Owner', 30);
  const safeBotName = botName || 'akszyn-Md';

  const body = [
    pick(TITLES),
    '',
    `▸ Nama : *${ownerName}*`,
    `▸ Bot : *${safeBotName}*`,
    `▸ Nomor : ${cleanNumber ? `https://wa.me/${cleanNumber}` : '-'}`,
    `▸ Status : ${pick(NOTES)}`,
    `▸ Uptime : ${formatUptime(process.uptime())}`,
    '',
    `_${pick(TAGS)}_`
  ].join('\n');

  return {
    cleanNumber,
    ownerName,
    body,
    footer: `© ${safeBotName} • ${ownerName}`,
    urlButtons: cleanNumber
      ? [{ text: '💬 Chat Owner', url: `https://wa.me/${cleanNumber}` }]
      : []
  };
}

async function profilePic(sock, jid) {
  if (!sock || typeof sock.profilePictureUrl !== 'function' || !jid) return null;
  try {
    const url = await sock.profilePictureUrl(jid, 'image');
    if (!url) return null;
    // Unduh lalu kirim ulang lewat builder. URL foto WhatsApp asli sering
    // gagal dimuat penerima, sehingga avatar tampil kosong/ hitam.
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return url;
    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer.length ? buffer : url;
  } catch {
    return null;
  }
}

function ownerView(session, tick = 0) {
  const {
    cleanNumber, rawOwnerName, botName, title, tag, note, featureCount, mode, botNumber, prefix
  } = session;
  const runtime = formatRuntimeShort(process.uptime());
  const runtimeLong = formatUptime(process.uptime());
  const clock = wibNow();
  const tip = TIPS[tick % TIPS.length].replaceAll('{p}', prefix);
  const menuUrl = botNumber
    ? `https://wa.me/${botNumber}?text=${encodeURIComponent(prefix + 'menu')}`
    : `https://wa.me/${cleanNumber}`;

  const infoText =
    `${title}\n` +
    `✨ Halo! Ini kontak resmi *${botName}*.\n` +
    `_Punya kendala, request fitur, atau mau order? Langsung chat owner ya._\n\n` +
    `┌─ 👤 *PROFIL OWNER*\n` +
    `│ ▸ Nama : *[${rawOwnerName}](https://wa.me/${cleanNumber})*\n` +
    `│ ▸ Peran : *Lead Developer*\n` +
    `│ ▸ Bot : *${botName}*\n` +
    `│ ▸ Nomor : [wa.me/${cleanNumber}](https://wa.me/${cleanNumber})\n` +
    `│ ▸ Status : ${note}\n` +
    `└ ▸ Runtime : ${runtimeLong}`;

  const table = [
    ['STATUS', 'MODE'],
    [`👑 ${rawOwnerName}`, mode || 'Publik'],
    ['TOTAL FITUR', 'RUNTIME'],
    [`${featureCount} fitur`, runtime]
  ];

  const catalogUrl = botNumber
    ? `https://wa.me/${botNumber}?text=${encodeURIComponent(prefix + 'katalog')}`
    : `https://wa.me/${cleanNumber}`;

  return {
    runtime,
    infoText,
    table,
    clockText: `🕒 *${clock.time} WIB*  •  ${clock.date}`,
    tipText: `💡 *Tips:* ${tip}`,
    footerText:
      `━━━━━━━━━━━━━━━\n` +
      `Tap ☰ *BUKA MENU* di tombol bawah, atau ketik ${prefix}menu\n` +
      `_${tag}_\n\n` +
      `✦ By ${rawOwnerName} • ${botName}`,
    menuUrl,
    catalogUrl,
    tip
  };
}

export function createOwnerRich(sock, session) {
  const {
    cleanNumber, rawOwnerName, botName, note, ownerAvatar, media,
    botNumber, prefix = '!'
  } = session;
  const view = ownerView(session, 0);

  const rich = new AIRich(sock, { dynamic: false });

  // Kartu geser (HScroll) di paling atas: kontak owner dan pintasan menu bot.
  rich.addCompact([
    {
      title: rawOwnerName,
      subtitle: `Lead Developer • ${botName}`,
      secondary_subtitle: `${note} • Runtime ${view.runtime}`,
      entity_id: cleanNumber,
      entity_url: `https://wa.me/${cleanNumber}`,
      entity_type: 'PERSON',
      action_type: 'MESSAGE',
      is_verified: true,
      ...(ownerAvatar ? { image: ownerAvatar } : {})
    },
    {
      title: `Menu ${botName}`,
      subtitle: 'Katalog • Top Up • Riwayat',
      secondary_subtitle: `Ketik ${prefix}menu`,
      entity_id: botNumber || cleanNumber,
      entity_url: view.menuUrl,
      entity_type: 'PAGE',
      action_type: 'MESSAGE'
    }
  ], { id: 'owner-compact' });

  rich
    .setTitle(`👑 ${botName} • Owner`)
    .setSubtitle(`@${cleanNumber}`)
    .setFooter(`© ${botName} • ${rawOwnerName}`)
    .addVideo(
      {
        url: media.url,
        mime_type: 'video/mp4',
        file_length: media.size,
        duration: ANIMATION_DURATION
      },
      { autoFill: false, id: 'owner-video' }
    )
    .addText(view.infoText, { id: 'owner-info' })
    .addTable(view.table, { id: 'owner-table' })
    .addText(view.clockText, { id: 'owner-clock' })
    .addText(view.tipText, { id: 'owner-tip' })
    .addText(view.footerText, { id: 'owner-footer' })
    .addFooterAction(
      [
        { text: '💬 CHAT OWNER', url: `https://wa.me/${cleanNumber}` },
        { text: '☰ BUKA MENU', url: view.menuUrl },
        { text: '🛒 KATALOG', url: view.catalogUrl }
      ],
      { id: 'owner-action' }
    );

  // Semua saran harus berupa perintah yang punya handler.
  rich.addSuggest(['menu', 'katalog', 'topup', 'riwayat'], { id: 'owner-suggest' });
  return rich;
}

async function sendRichOwner(ctx) {
  const list = (config.owner.numbers || []).map((n) => String(n).replace(/\D/g, '')).filter(Boolean);
  if (!list.length) throw new Error('OWNER_NUMBERS kosong');
  const cleanNumber = pick(list);
  const ownerJid = `${cleanNumber}@s.whatsapp.net`;
  const botName = config.bot?.name || 'akszyn-Md';
  const rawOwnerName = config.owner?.name || 'Owner';
  const prefix = config.bot?.prefix || '!';

  const ownerAvatar = await profilePic(ctx.sock, ownerJid);
  const media = await uploadOwnerAnimation(ctx.sock);
  const botNumber = String(ctx.sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');

  const session = {
    cleanNumber,
    ownerJid,
    rawOwnerName,
    botName,
    title: pick(TITLES),
    tag: pick(TAGS),
    note: pick(NOTES),
    ownerAvatar,
    media,
    featureCount: Object.keys(ctx.plugins || {}).length,
    mode: config.bot?.mode || 'Publik',
    botNumber,
    prefix
  };

  const rich = createOwnerRich(ctx.sock, session);
  await rich.send(ctx.jid, { quoted: ctx.message, mentions: [ownerJid] });
  return { cleanNumber, ownerJid, rawOwnerName, botName };
}

export default {
  name: 'owner',
  description: 'Tampilkan kontak owner dengan kartu AIRich AKSZYN. Prefix: . * ? ! $ # / atau prefix bot.',

  async onMessage(ctx, { text }) {
    if (!parseOwnerCommand(text)) return false;

    try {
      await sendRichOwner(ctx);
      return true;
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'Kartu AIRich owner gagal, kirim GIF dan teks biasa');
      const card = buildOwnerCard();
      try {
        await sendGifBubble(ctx, card.body);
      } catch (gifError) {
        ctx.logger?.warn?.({ error: gifError.message }, 'GIF owner gagal dikirim');
      }
      await ctx.sendButtons({
        title: '👑 Owner',
        body: `Tekan tombol di bawah untuk menghubungi *${card.ownerName}*.`,
        footer: card.footer,
        urlButtons: card.urlButtons,
        buttons: [
          { id: 'menu:help', text: '❓ Bantuan' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return true;
    }
  }
};
