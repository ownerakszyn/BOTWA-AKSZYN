/**
 * Handler pesan untuk nomor jadibot. Terpisah total dari handler bot utama:
 * pesan instance tidak pernah diteruskan ke plugin bot utama.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db from '../../db.js';
import {
  extractInteraction,
  footerText,
  formatRupiah,
  formatUptime,
  getText,
  loadMenuImage,
  truncate
} from '../../helpers.js';
import * as store from './store.js';
import { getJadibotRuntime } from './runtime.js';
import {
  testAndSaveInstanceGateway,
  setInstanceGatewayEnabled,
  resetInstanceGateway,
  instanceGatewayStatus
} from './payment.js';
import { createKeyAttemptLimiter, gatewayStatusDetail, keyGuideText } from './gatewayCommands.js';
import { runInstanceMessage } from './instancePipeline.js';
import { buildMenuText, buildMenuItems, paginateMenuItems, buildFeatureListSections, commandGuide, featureMenuText } from '../../plugins/menu.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');

// Perintah PUBLIK: siapa saja yang chat ke bot instance boleh memakai.
const PUBLIC_COMMANDS = new Set(['store', 'checkout', 'stok']);
// Perintah PEMILIK: hanya pengirim yang nomornya cocok record.ownerJid atau pesan fromMe.
const OWNER_COMMANDS = new Set([
  'tambahproduk',
  'editproduk',
  'hapusproduk',
  'setkategori',
  'daftarproduk',
  'orderlist',
  'orderdone',
  'orderbatal',
  'setgambar'
]);
const STORE_COMMANDS = new Set([...PUBLIC_COMMANDS, ...OWNER_COMMANDS]);
// Perintah pemilik untuk API key gateway: tidak bergantung pada add-on Store.
const GATEWAY_COMMANDS = new Set(['jadibotkey']);
const KNOWN_COMMANDS = new Set([...STORE_COMMANDS, ...GATEWAY_COMMANDS]);
const MENU_COMMANDS = new Set(['menu', 'start', 'mulai']);
const HELP_COMMANDS = new Set(['help', 'bantuan']);
// Rate limit percobaan set key gateway per nomor bot: 5 kali / 10 menit.
const keySetAllowed = createKeyAttemptLimiter();
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const digitsOf = (value) => String(value || '').replace(/@.*/, '').replace(/\D/g, '');

function formatDate(ts) {
  if (!ts) return '-';
  return new Date(Number(ts)).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function parsePipeArgs(rest = '') {
  return String(rest || '')
    .split('|')
    .map((item) => item.trim());
}

function instanceHelpText(prefix) {
  return [
    `*${config.bot.name} — Bantuan*`,
    '',
    '*Perintah toko:*',
    `• ${prefix}menu — buka menu`,
    `• ${prefix}bantuan — bantuan ini`,
    `• ${prefix}store — katalog produk`,
    `• ${prefix}checkout <id> [jumlah] — order produk`,
    `• ${prefix}stok — ringkasan stok`,
    '',
    '*Perintah pemilik:*',
    `• ${prefix}daftarproduk — daftar produk`,
    `• ${prefix}tambahproduk nama | harga | stok | kategori | gambar`,
    `• ${prefix}editproduk <id> nama=.. | harga=.. | stok=.. | kategori=..`,
    `• ${prefix}hapusproduk <id>`,
    `• ${prefix}setkategori <id> <kategori>`,
    `• ${prefix}setgambar <id> — balas/kirim gambar dengan caption ini`,
    `• ${prefix}orderlist — daftar order toko`,
    `• ${prefix}orderdone <id> — tandai order selesai`,
    `• ${prefix}orderbatal <id> — batalkan order dan kembalikan stok`,
    `• ${prefix}jadibotkey — atur API key payment gateway (wajib untuk order otomatis)`,
    '',
    '*Fitur bot:*',
    `• ${prefix}menu — buka semua fitur (tools, sticker, AI, hiburan, channel, fitur grup)`,
    'Fitur bot utama ikut aktif di bot ini: kalkulator, QR, sticker, AI, hiburan, dan fitur grup.'
  ].join('\n');
}

function compactHelp(prefix) {
  return ['❓ Perintah tidak dikenal.', '', '*Perintah tersedia:*', '', instanceHelpText(prefix)].join('\n');
}

async function handleGatewayCommand({ record, reply, prefix, rest, number }) {
  const tokens = String(rest || '').trim().split(/\s+/).filter(Boolean);
  const sub = (tokens[0] || '').toLowerCase();
  if (!sub) {
    reply(keyGuideText(prefix));
    return true;
  }

  if (sub === 'status') {
    const fresh = db.getJbInstance(record.key) || db.findJbInstanceByNumber(number) || record;
    const status = await instanceGatewayStatus(fresh);
    if (!status.configured) {
      reply(`🔐 *Status Gateway Sendiri*\n\nBot: *${number}*\nAnda belum mengatur API key.`);
      return true;
    }
    reply(`🔐 *Status Gateway Sendiri*\n\nBot: *${number}*\n• ${gatewayStatusDetail(status)}`);
    return true;
  }

  if (sub === 'on') {
    const result = setInstanceGatewayEnabled(number, true);
    reply(
      result.ok
        ? `✅ Gateway sendiri untuk bot *${number}* diaktifkan (${result.masked}).`
        : `❌ ${result.error}`
    );
    return true;
  }

  if (sub === 'off') {
    setInstanceGatewayEnabled(number, false);
    reply(
      `✅ Gateway sendiri untuk bot *${number}* dinonaktifkan. Order otomatis ditolak sampai API key diaktifkan lagi; pembayaran manual tetap bisa.`
    );
    return true;
  }

  if (sub === 'reset') {
    resetInstanceGateway(number);
    reply(
      `✅ Key gateway untuk bot *${number}* dihapus. Anda belum mengatur API key; order otomatis ditolak sampai key diatur lagi. Pembayaran manual tetap bisa.`
    );
    return true;
  }

  if (sub === 'set') {
    const parts = tokens.slice(1);
    if (parts.length !== 3) {
      reply(`Gunakan: *${prefix}jadibotkey set <provider> <baseUrl> <apiKey>*`);
      return true;
    }
    if (!keySetAllowed(number)) {
      reply('⛔ Terlalu banyak percobaan set key. Coba lagi dalam 10 menit.');
      return true;
    }
    const [provider, baseUrl, apiKey] = parts;
    const result = await testAndSaveInstanceGateway({ number, provider, baseUrl, apiKey });
    if (!result.ok) {
      // Pesan error aman: tidak pernah memuat key atau body error gateway.
      reply(`❌ ${result.error}`);
      return true;
    }
    reply(
      `✅ Key gateway tersimpan untuk bot *${result.number}*.\nProvider: ${result.provider}\nKey: *${result.masked}*` +
        (result.balance !== null && result.balance !== undefined ? `\nSaldo: *${formatRupiah(result.balance)}*` : '') +
        '\n\nOrder otomatis berikutnya memakai gateway ini. Hapus pesan berisi key dari chat.'
    );
    return true;
  }

  reply(`❌ Subperintah tidak dikenal.\n\n${keyGuideText(prefix)}`);
  return true;
}

function mediaExtension(mimetype = '') {
  const type = String(mimetype || '').toLowerCase();
  if (type.includes('png')) return 'png';
  if (type.includes('webp')) return 'webp';
  if (type.includes('gif')) return 'gif';
  if (type.includes('pdf')) return 'pdf';
  if (type.includes('jpeg') || type.includes('jpg')) return 'jpg';
  return 'jpg';
}

// Kartu menu bot instance memakai format yang sama dengan menu bot utama
// (buildMenuText): header, BOT INFO, USER INFO, daftar perintah, dan footer.
export function instanceMenuText(record, now = Date.now(), info = {}) {
  const prefix = record.prefix || config.jadibot?.prefix || '!';
  const active = store.isStoreActive(record, now);
  const left = Math.max(0, Number(record.expiresAt || 0) - now);
  const days = Math.ceil(left / 86_400_000);
  return buildMenuText({
    owner: Boolean(info.owner),
    isGroup: Boolean(info.isGroup),
    groupName: truncate(info.groupName || '', 20),
    pushName: info.pushName || '',
    senderNumber: info.senderNumber || '-',
    prefix,
    page: Number(info.page) || 0,
    totalPages: Number(info.totalPages) || 1,
    instance: {
      number: record.number || record.key,
      status: record.status,
      days,
      active,
      expiresAt: formatDate(record.expiresAt)
    }
  });
}

// Baris menu instance = baris toko bot ini + semua baris menu bot utama (ikut otomatis).
function buildInstanceMenuRows({ owner }) {
  const items = [
    { section: 'Bot Ini', id: 'inst:store', title: '🛒 Katalog Toko', description: 'Lihat produk, harga, dan stok' },
    { section: 'Bot Ini', id: 'inst:stok', title: '📊 Stok', description: 'Ringkasan stok produk' },
    { section: 'Bot Ini', id: 'inst:help', title: '❓ Bantuan', description: 'Panduan perintah bot ini' }
  ];
  if (owner) {
    items.push(
      { section: 'Bot Ini', id: 'inst:daftarproduk', title: '📦 Daftar Produk', description: 'Daftar produk dan gambar' },
      { section: 'Bot Ini', id: 'inst:orderlist', title: '🧾 Order Toko', description: 'Daftar order masuk' },
      { section: 'Bot Ini', id: 'inst:key', title: '🔐 Gateway', description: 'Atur API key payment gateway' }
    );
  }
  for (const item of buildMenuItems({ owner })) items.push(item);
  return items;
}

export function instanceMenuSections({ owner = false, page = 0 } = {}) {
  return paginateMenuItems(buildInstanceMenuRows({ owner }), page, {
    perPage: 8,
    pageId: (n) => `inst:menu:${n}`
  });
}

// Kirim menu instance dengan tampilan yang sama seperti bot utama: kartu teks,
// gambar header menu, dan list single select berhalaman.
async function sendInstanceMenu({ record, message, reply, sendList, now, owner, page = 0 }) {
  const isGroup = String(message?.key?.remoteJid || '').endsWith('@g.us');
  const senderNumber = digitsOf(message?.key?.participant || message?.key?.remoteJid || '');
  const prefix = record.prefix || config.jadibot?.prefix || '!';
  const menu = instanceMenuSections({ owner, page });
  const body = instanceMenuText(record, now, {
    owner,
    isGroup,
    pushName: message?.pushName || '',
    senderNumber,
    page: menu.page,
    totalPages: menu.totalPages
  });
  const image = loadMenuImage();
  if (typeof sendList === 'function') {
    const sent = await sendList({
      image,
      title: config.menu?.title || '🛍️ MENU UTAMA',
      body,
      footer: footerText(),
      buttonText: config.menu?.buttonText || 'Buka Menu',
      sections: menu.sections
    });
    // Semua fitur juga dikirim sebagai teks agar terbaca tanpa membuka sublist.
    await reply(
      `*╭─〔 🛍️ ${config.bot.name.toUpperCase()} — SEMUA FITUR 〕*\n\n` +
        featureMenuText({ prefix, all: true, compact: true })
    );
    return sent;
  }
  // Fallback teks: tetap memuat kata "Perintah" agar tes lama tetap valid.
  const lines = menu.sections.flatMap((section) =>
    section.rows.map((row) => `• ${row.title} — ${row.description}`)
  );
  const fallback = `${body}\n\n*Daftar Perintah/Menu:*\n${lines.join('\n')}`;
  if (image) await reply({ image, caption: fallback });
  else await reply(fallback);
  return true;
}

async function sendInstanceFeatureList({ groupKey, page = 0, owner = false, reply, sendList }) {
  const result = buildFeatureListSections(groupKey, {
    owner,
    page,
    pageId: (n) => `inst:fl:${groupKey}:${n}`,
    cmdId: (cmd) => `inst:cmd:${cmd}`,
    backId: 'inst:menu'
  });
  if (!result.group) return false;
  const rows = result.sections.flatMap((section) => section.rows);
  const body = `${result.group.title}\n${result.group.description}\n\nHalaman ${result.page + 1}/${result.totalPages}. Pilih fitur untuk lihat cara pakai.`;
  if (typeof sendList === 'function') {
    await sendList({
      title: truncate(`${result.group.title} — ${config.bot.name}`, 60),
      body,
      footer: footerText(),
      buttonText: 'Pilih Fitur',
      sections: [{ title: truncate(result.group.title, 24), rows }]
    });
    return true;
  }
  reply(
    `${body}\n\n${rows
      .filter((row) => row.id.startsWith('inst:cmd:'))
      .map((row) => `• ${row.title} — ${row.description}`)
      .join('\n')}`
  );
  return true;
}

// Pilihan tombol/list menu instance dipetakan ke perintah bot instance.
const MENU_CHOICE_COMMANDS = {
  store: 'store',
  stok: 'stok',
  help: 'bantuan',
  bantuan: 'bantuan',
  daftarproduk: 'daftarproduk',
  orderlist: 'orderlist',
  key: 'jadibotkey'
};

// Unduh gambar produk dari pesan instance (bisa diinjeksi untuk uji).
async function downloadInstanceMedia(message, args) {
  if (typeof args.downloadMedia === 'function') return args.downloadMedia(message);
  const baileys = await import('baileys');
  return baileys.downloadMediaMessage(message, 'buffer', {}, { logger: args.logger || undefined });
}

function handleSetGambar({ record, message, reply, prefix, rest, number, args, now }) {
  const id = rest.split(/\s+/)[0];
  if (!id) {
    reply(`Gunakan balasan gambar dengan caption: *${prefix}setgambar <id>*`);
    return true;
  }
  const media = message?.message?.imageMessage;
  if (!media) {
    reply(`Kirim/balas gambar produk dengan caption *${prefix}setgambar <id>*.`);
    return true;
  }
  if (!String(media.mimetype || '').toLowerCase().startsWith('image/')) {
    reply('❌ File harus berupa gambar.');
    return true;
  }
  const size = Number(media.fileLength || media.fileSize || 0);
  if (size && size > MAX_IMAGE_BYTES) {
    reply('❌ Gambar terlalu besar. Maksimal 5 MB.');
    return true;
  }
  if (!store.getProduct(number, id)) {
    reply('❌ Produk tidak ditemukan.');
    return true;
  }
  return (async () => {
    try {
      const buffer = await downloadInstanceMedia(message, args);
      if (!buffer || !buffer.length) throw new Error('Buffer kosong');
      if (buffer.length > MAX_IMAGE_BYTES) {
        reply('❌ Gambar terlalu besar. Maksimal 5 MB.');
        return true;
      }
      const ext = mediaExtension(media.mimetype);
      const dir = path.resolve(ROOT, config.jadibot?.mediaDir || 'data/jadibot-media', digitsOf(number));
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      try {
        fs.chmodSync(dir, 0o700);
      } catch {
        // Abaikan filesystem tanpa chmod.
      }
      const filePath = path.join(dir, `${String(id).replace(/[^a-zA-Z0-9_-]/g, '')}.${ext}`);
      fs.writeFileSync(filePath, buffer, { mode: 0o600 });
      const result = store.setProductImage(number, id, filePath);
      reply(result.ok ? `✅ Gambar produk *${id}* disimpan.` : `❌ ${result.error}`);
    } catch (error) {
      reply(`❌ Gagal mengunduh gambar: ${error?.message || 'tidak diketahui'}`);
    }
    return true;
  })();
}

export function handleInstanceCommand({ record, message, reply, sendList, now = Date.now(), isOwnerDevice = false, sock = null, logger = null, ...args } = {}) {
  const text = String(getText(message) || '').trim();
  const prefix = record.prefix || config.jadibot?.prefix || '!';
  // Otorisasi: perintah pemilik hanya untuk ownerJid atau pesan fromMe akun bot.
  const ownerDigits = digitsOf(record.ownerJid);
  const senderDigits = digitsOf(message?.key?.participant || message?.key?.remoteJid || '');
  const isOwner = Boolean(isOwnerDevice) || (Boolean(ownerDigits) && senderDigits === ownerDigits);
  // Jalankan perintah di pipeline plugin bot utama dengan identitas instance.
  // Mengembalikan null jika tidak ada socket (mis. uji tanpa socket).
  const runPlugins = (textValue, overrideText = textValue) => {
    if (!sock || typeof sock.sendMessage !== 'function') return null;
    const run = typeof args.runPipeline === 'function' ? args.runPipeline : runInstanceMessage;
    return run({ record, message, socket: sock, logger, now, isOwnerDevice, text: overrideText });
  };

  const interaction = extractInteraction(message);
  const interactionId = interaction?.id || '';
  // Baris menu bot utama yang ikut tampil di menu instance.
  if (interactionId.startsWith('menu:') || interactionId.startsWith('admin:')) {
    const id = interactionId;
    const clickCommand = (target) =>
      handleInstanceCommand({
        record,
        message: { key: message.key, pushName: message.pushName, message: { conversation: `${prefix}${target}` } },
        reply,
        sendList,
        now,
        isOwnerDevice,
        ...args
      });
    if (id === 'menu:catalog') return clickCommand('store');
    if (id === 'menu:help') return clickCommand('bantuan');
    if (id === 'menu:home' || id === 'menu:menu') {
      return Promise.resolve(sendInstanceMenu({ record, message, reply, sendList, now, owner: isOwner })).then(() => true);
    }
    if (id.startsWith('menu:page:')) {
      const page = Number(id.split(':')[2]) || 0;
      return Promise.resolve(sendInstanceMenu({ record, message, reply, sendList, now, owner: isOwner, page })).then(() => true);
    }
    if (id === 'menu:grouphelp') {
      reply(featureMenuText({ prefix, all: true, compact: true }));
      return true;
    }
    if (id === 'menu:ownerhelp') return sendInstanceFeatureList({ groupKey: 'owner', owner: isOwner, reply, sendList });
    if (id.startsWith('menu:features:')) {
      const [, , key, page] = id.split(':');
      return sendInstanceFeatureList({ groupKey: key, page: Number(page) || 0, owner: isOwner, reply, sendList });
    }
    if (id.startsWith('menu:cmd:')) {
      const cmd = id.slice('menu:cmd:'.length);
      const pending = runPlugins(`${prefix}${cmd}`, `${prefix}${cmd}`);
      if (!pending) {
        reply(`${commandGuide(cmd, { prefix })}\n\nℹ️ Perintah ini dijalankan di chat bot utama.`);
        return true;
      }
      return Promise.resolve(pending).then((handled) => {
        if (!handled) {
          reply(`${commandGuide(cmd, { prefix })}\n\nℹ️ Perintah ini khusus bot utama (tidak tersedia di bot instance).`);
        }
        return true;
      });
    }
    if (id === 'admin:open') {
      reply('🛠️ Panel admin ada di bot utama. Buka *!admin* di chat bot utama.');
      return true;
    }
    reply(
      `ℹ️ Fitur ini ada di bot utama. Ketuk *menu* yang sama di chat bot utama untuk memakainya.`
    );
    return true;
  }
  if (interactionId.startsWith('inst:')) {
    const choice = interactionId.slice(5).toLowerCase();
    if (choice === 'menu') {
      // Kembalikan promise agar error kirim tertangkap pemanggil (manager).
      return Promise.resolve(sendInstanceMenu({ record, message, reply, sendList, now, owner: isOwner })).then(() => true);
    }
    if (choice.startsWith('menu:')) {
      const page = Number(choice.split(':')[1]) || 0;
      return Promise.resolve(sendInstanceMenu({ record, message, reply, sendList, now, owner: isOwner, page })).then(() => true);
    }
    if (choice.startsWith('fl:')) {
      const [, key, page] = choice.split(':');
      return sendInstanceFeatureList({ groupKey: key, page: Number(page) || 0, owner: isOwner, reply, sendList });
    }
    if (choice.startsWith('cmd:')) {
      const cmd = choice.slice(4);
      const pending = runPlugins(`${prefix}${cmd}`, `${prefix}${cmd}`);
      if (!pending) {
        reply(`${commandGuide(cmd, { prefix })}\n\nℹ️ Perintah ini dijalankan di chat bot utama.`);
        return true;
      }
      return Promise.resolve(pending).then((handled) => {
        if (!handled) {
          reply(`${commandGuide(cmd, { prefix })}\n\nℹ️ Perintah ini khusus bot utama (tidak tersedia di bot instance).`);
        }
        return true;
      });
    }
    const target = MENU_CHOICE_COMMANDS[choice];
    if (!target) return false;
    return handleInstanceCommand({
      record,
      message: { key: message.key, pushName: message.pushName, message: { conversation: `${prefix}${target}` } },
      reply,
      sendList,
      now,
      isOwnerDevice,
      ...args
    });
  }

  if (!text) {
    // Pesan media (gambar/video/stiker/dokumen) tetap diteruskan ke plugin.
    const pending = runPlugins('', '');
    if (!pending) return false;
    return Promise.resolve(pending);
  }
  const match = text.match(/^[.*?!$#/]([a-z0-9]+)(?:\s+([\s\S]*))?$/i);
  const cmd = match ? match[1].toLowerCase() : text.toLowerCase();
  const rest = match ? String(match[2] || '').trim() : '';

  if (MENU_COMMANDS.has(cmd)) {
    return Promise.resolve(sendInstanceMenu({ record, message, reply, sendList, now, owner: isOwner })).then(() => true);
  }

  if (HELP_COMMANDS.has(cmd)) {
    reply(instanceHelpText(prefix));
    return true;
  }

  // Bukan perintah toko/gateway: coba jalankan lewat plugin bot utama (clone).
  // Jika plugin tidak menangani, prefix dikenal dibalas bantuan singkat.
  if (!KNOWN_COMMANDS.has(cmd)) {
    const pending = runPlugins(text, text);
    if (!pending) {
      if (match) {
        reply(compactHelp(prefix));
        return true;
      }
      return false;
    }
    return Promise.resolve(pending).then((handled) => {
      if (!handled && match) {
        reply(compactHelp(prefix));
        return true;
      }
      return handled;
    });
  }

  const isGatewayCmd = GATEWAY_COMMANDS.has(cmd);
  if ((OWNER_COMMANDS.has(cmd) || isGatewayCmd) && !isOwner) {
    reply('⛔ Perintah ini khusus pemilik bot.');
    return true;
  }

  const number = record.number || record.key;

  // API key gateway diatur pemilik kapan saja, termasuk saat add-on Store nonaktif.
  if (isGatewayCmd) {
    return handleGatewayCommand({ record, reply, prefix, rest, number });
  }

  if (!store.isStoreActive(record, now)) {
    reply('ℹ️ Add-on *Store* belum aktif atau sudah berakhir. Bot tetap berjalan; beli/perpanjang add-on lewat chat bot utama.');
    return true;
  }

  if (cmd === 'store') {
    const products = store.listProducts(number);
    if (!products.length) {
      reply('🛒 Toko masih kosong. Pemilik bisa menambah produk dengan *!tambahproduk nama | harga | stok | kategori*.');
      return true;
    }
    const lines = products
      .slice(0, 30)
      .map((item) => `• *${item.id}* ${truncate(item.nama, 40)} — ${formatRupiah(item.harga)} (stok ${item.stok}) [${item.kategori}]`);
    const textKatalog = `🛒 *Katalog Toko*\n\n${lines.join('\n')}\n\nCheckout: *${prefix}checkout <id> [jumlah]*`;
    // Kirim gambar produk utama bila ada.
    const withImage = products.find((item) => item.gambar && fs.existsSync(item.gambar));
    if (withImage) {
      try {
        const image = fs.readFileSync(withImage.gambar);
        reply({ image, caption: textKatalog });
        return true;
      } catch {
        // Gambar gagal dibaca: kirim teks saja.
      }
    }
    reply(textKatalog);
    return true;
  }

  if (cmd === 'daftarproduk') {
    const products = store.listProducts(number);
    if (!products.length) {
      reply('📦 Belum ada produk.');
      return true;
    }
    const lines = products.map(
      (item, index) =>
        `${index + 1}. *${item.id}* ${truncate(item.nama, 40)} | ${formatRupiah(item.harga)} | stok ${item.stok} | ${item.kategori}${item.gambar ? ' | gambar: ada' : ''}`
    );
    reply(`📦 *Daftar Produk (${products.length})*\n\n${lines.join('\n')}`);
    return true;
  }

  if (cmd === 'tambahproduk') {
    const [nama, harga, stok, kategori, gambar] = parsePipeArgs(rest);
    const result = store.addProduct(number, { nama, harga, stok: stok === undefined || stok === '' ? 0 : stok, kategori, gambar });
    reply(result.ok ? `✅ Produk *${result.product.nama}* ditambahkan. ID: *${result.product.id}*` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'editproduk') {
    const [id, ...parts] = rest.split(/\s+/);
    if (!id) {
      reply(`Gunakan: *${prefix}editproduk <id> nama=.. | harga=.. | stok=.. | kategori=..*`);
      return true;
    }
    const joined = rest.slice(id.length).trim();
    const patch = {};
    for (const piece of joined.split('|').map((item) => item.trim()).filter(Boolean)) {
      const idx = piece.indexOf('=');
      if (idx < 1) continue;
      const key = piece.slice(0, idx).trim().toLowerCase();
      const value = piece.slice(idx + 1).trim();
      if (['nama', 'harga', 'stok', 'kategori', 'gambar'].includes(key)) patch[key] = value;
    }
    if (!Object.keys(patch).length) {
      reply('❌ Tidak ada field yang diubah. Contoh: *!editproduk P1-A1BC harga=25000 | stok=10*');
      return true;
    }
    const result = store.editProduct(number, id, patch);
    reply(result.ok ? `✅ Produk *${result.product.id}* diperbarui.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'hapusproduk') {
    if (!rest) {
      reply(`Gunakan: *${prefix}hapusproduk <id>*`);
      return true;
    }
    const result = store.deleteProduct(number, rest.split(/\s+/)[0]);
    reply(result.ok ? `✅ Produk *${rest.split(/\s+/)[0]}* dihapus.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'setkategori') {
    const [id, ...kategori] = rest.split(/\s+/);
    if (!id || !kategori.length) {
      reply(`Gunakan: *${prefix}setkategori <id> <kategori>*`);
      return true;
    }
    const result = store.setKategori(number, id, kategori.join(' '));
    reply(result.ok ? `✅ Kategori produk *${result.product.id}* menjadi *${result.product.kategori}*.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'setgambar') {
    return handleSetGambar({ record, message, reply, prefix, rest, number, args, now });
  }

  if (cmd === 'checkout') {
    const [id, qty] = rest.split(/\s+/);
    if (!id) {
      reply(`Gunakan: *${prefix}checkout <id> [jumlah]*`);
      return true;
    }
    const senderRaw = String(message?.key?.participant || message?.key?.remoteJid || '');
    const senderNumber = digitsOf(senderRaw);
    const result = store.checkout(number, id, {
      buyer: senderNumber || senderRaw.split('@')[0],
      buyerJid: senderRaw,
      buyerNumber: senderNumber,
      qty: qty === undefined ? 1 : qty,
      now
    });
    reply(
      result.ok
        ? `✅ Checkout berhasil.\nOrder: *${result.order.id}*\nProduk: *${result.order.nama}* x${result.order.qty}\nTotal: *${formatRupiah(result.order.total)}*\nSisa stok: ${result.product.stok}`
        : `❌ ${result.error}`
    );
    if (result.ok) {
      // Notifikasi ke pemilik instance lewat bot utama (tidak menunda balasan pembeli).
      try {
        const manager = getJadibotRuntime()?.manager;
        const ownerJid = record.ownerJid || `${ownerDigits}@s.whatsapp.net`;
        if (manager?.notifyUser && ownerDigits) {
          void manager.notifyUser(
            ownerJid,
            `🛒 *Order toko baru* di bot *${number}*\nOrder: *${result.order.id}*\nProduk: ${result.order.nama} x${result.order.qty}\nTotal: *${formatRupiah(result.order.total)}*\nPembeli: ${result.order.buyerNumber || result.order.buyer || '-'}`
          );
        }
      } catch {
        // Notifikasi gagal tidak membatalkan order.
      }
    }
    return true;
  }

  if (cmd === 'stok') {
    const products = store.listProducts(number);
    const lines = products.length
      ? products.map((item) => `• *${item.id}* ${truncate(item.nama, 30)}: ${item.stok}`).join('\n')
      : 'Belum ada produk.';
    reply(`📊 *Stok Toko*\n\n${lines}\n\nTotal stok: *${store.totalStock(number)}*`);
    return true;
  }

  if (cmd === 'orderlist') {
    const orders = store.listOrders(number);
    if (!orders.length) {
      reply('📋 Belum ada order toko.');
      return true;
    }
    const lines = orders
      .slice(-20)
      .reverse()
      .map(
        (order) =>
          `• *${order.id}* — ${order.status} • ${truncate(order.nama, 30)} x${order.qty} • ${formatRupiah(order.total)} • pembeli ${order.buyerNumber || order.buyer || '-'}`
      );
    reply(`📋 *Order Toko (${orders.length})*\n\n${lines.join('\n')}\n\nSelesai: *${prefix}orderdone <id>*\nBatal: *${prefix}orderbatal <id>*`);
    return true;
  }

  if (cmd === 'orderdone') {
    const id = rest.split(/\s+/)[0];
    if (!id) {
      reply(`Gunakan: *${prefix}orderdone <id>*`);
      return true;
    }
    const result = store.setOrderStatus(number, id, 'DONE', { now });
    reply(result.ok ? `✅ Order *${result.order.id}* ditandai DONE.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'orderbatal') {
    const id = rest.split(/\s+/)[0];
    if (!id) {
      reply(`Gunakan: *${prefix}orderbatal <id>*`);
      return true;
    }
    const result = store.setOrderStatus(number, id, 'CANCELED', { now });
    reply(result.ok ? `✅ Order *${result.order.id}* dibatalkan dan stok dikembalikan.` : `❌ ${result.error}`);
    return true;
  }

  return false;
}

export function findInstanceRecord(ownerJid) {
  const key = String(ownerJid || '').replace(/@.*/, '').replace(/\D/g, '');
  return db.getJbInstance(key) || db.findJbInstanceByNumber(key);
}
