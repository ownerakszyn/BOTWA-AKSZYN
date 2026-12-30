import pino from 'pino';
import qrcode from 'qrcode-terminal';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { Boom } from '@hapi/boom';
import {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestWaWebVersion,
  isLidUser,
  isPnUser,
  makeWASocket,
  proto,
  useMultiFileAuthState
} from 'baileys';

import config from '../config.js';
import {
  extractInteraction,
  footerText,
  getContextInfo,
  getMentionedJids,
  getQuoted,
  getSenderNumber,
  getText,
  isOwner,
  getPublicIp,
  loadMenuImage,
  sendButtons,
  sendList
} from './helpers.js';
import {
  collectBotIds,
  groupCommandPrefixes,
  hasGroupCommandPrefix,
  isBotGroupAdmin,
  isBotIdentity,
  normalizeJid,
  resolveMember,
  sameUser
} from './services/groupStore.js';
import { buildMenuText, buildMenuSections, groupMenuText, menuPageCount } from './plugins/menu.js';
import { handleWebhook, readBodyLimited } from './services/paymentGateway.js';
import http from 'node:http';
import { SekaliPayClient } from './sekalipay.js';
import { loadPlugins } from './pluginLoader.js';
import { cleanupSessions, getSession } from './state.js';
import db, { acquireProcessLock, flushDatabase } from './db.js';
import { createNotifier } from './notifier.js';
import {
  isViewOnceContent,
  noteIncoming,
  patchClientPayloadForViewOnce,
  rememberViewOnce
} from './services/viewOnceStore.js';
import { welcomeText } from './plugins/menu.js';
import {
  getAntiCall,
  getAutoBio,
  getAutoRead,
  getAutoTyping,
  getBotMode,
  isSelfMode
} from './services/botSettings.js';
import { recordCommand } from './services/commandStats.js';
import { logError } from './services/errorLog.js';
import { createAntibanQueue } from './services/antiban.js';
import { isRentalActive, isSewaModeEnabled } from './services/rental.js';
import { createBackup } from './services/backup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const logger = pino({ level: config.logging.level });
const api = new SekaliPayClient({ logger });
let plugins = [];
let pluginMap = {};
let sock = null;
let connected = false;
let starting = false;
let reconnectTimer = null;
let reconnectAttempt = 0;
const groupMetadataCache = new Map();

async function getGroupMetadata(socket, jid, { force = false } = {}) {
  const ttl = config.group?.metadataCacheMs ?? 30000;
  const cached = groupMetadataCache.get(jid);
  if (!force && cached && Date.now() - cached.at < ttl) return cached.meta;
  try {
    const meta = await socket.groupMetadata(jid);
    groupMetadataCache.set(jid, { at: Date.now(), meta });
    if (groupMetadataCache.size > 200) {
      groupMetadataCache.delete(groupMetadataCache.keys().next().value);
    }
    return meta;
  } catch (error) {
    logger.warn({ jid, error: error.message }, 'Gagal ambil metadata grup (akszyn)');
    return cached?.meta || null;
  }
}

const notifier = createNotifier({
  api,
  logger,
  getSock: () => (connected ? sock : null)
});

// Bio otomatis owner: dipanggil saat connect dan berkala.
async function applyAutoBio(socket) {
  const auto = getAutoBio();
  if (!auto.enabled || !auto.text) return;
  if (typeof socket?.updateProfileStatus !== 'function') return;
  try {
    await socket.updateProfileStatus(auto.text);
    logger.info('Bio otomatis diperbarui.');
  } catch (error) {
    logger.warn({ error: error.message }, 'Gagal memperbarui bio otomatis');
  }
}

// ---------- Rate limit sederhana per user ----------
const rateBuckets = new Map();

function allowRate(jid) {
  if (!config.rateLimit.enabled) return true;
  const now = Date.now();
  const windowMs = config.rateLimit.windowMs;
  const recent = (rateBuckets.get(jid) || []).filter((time) => now - time < windowMs);

  if (recent.length >= config.rateLimit.max) {
    rateBuckets.set(jid, recent);
    return false;
  }

  recent.push(now);
  rateBuckets.set(jid, recent);
  if (rateBuckets.size > 5000) {
    for (const [key, times] of rateBuckets.entries()) {
      if (!times.length || now - times[times.length - 1] > windowMs) rateBuckets.delete(key);
    }
  }
  return true;
}

// ---------- Connection ----------
// Versi WhatsApp Web bawaan Baileys cepat usang. Versi usang membuat kode/QR
// dibuat dengan benar tetapi ditolak WhatsApp saat ditautkan ("Gagal menautkan perangkat").
async function resolveWaWebVersion() {
  try {
    const result = await Promise.race([
      fetchLatestWaWebVersion(),
      new Promise((resolve) => setTimeout(() => resolve(null), 8000))
    ]);
    if (result?.version?.length === 3) {
      if (result.error) {
        logger.warn({ error: result.error?.message || String(result.error) }, 'Gagal mengambil versi WhatsApp Web terbaru; memakai versi cadangan.');
      }
      return result.version;
    }
  } catch (error) {
    logger.warn({ error: error.message }, 'Gagal mengambil versi WhatsApp Web terbaru; memakai versi cadangan.');
  }
  return undefined;
}

function normalizePairingPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits;
}

async function resolvePairingPhone() {
  let phoneNumber = normalizePairingPhone(config.bot.pairing.phoneNumber);

  if (!phoneNumber && process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    phoneNumber = normalizePairingPhone(
      await rl.question('Masukkan nomor bot tanpa + (contoh 6281234567890): ')
    );
    rl.close();
  }

  if (!phoneNumber) {
    throw new Error(
      'Nomor pairing belum diisi. Isi PAIRING_PHONE_NUMBER di .env atau jalankan di terminal interaktif.'
    );
  }

  if (!/^\d{8,15}$/.test(phoneNumber)) {
    throw new Error(
      'Nomor pairing tidak valid. Gunakan kode negara tanpa + (contoh 6281234567890).'
    );
  }

  return phoneNumber;
}

async function startBot() {
  if (starting) return;
  starting = true;

  try {
    if (config.features.rvo) {
      const patched = patchClientPayloadForViewOnce(proto);
      if (!patched) logger.warn('RVO: patch ClientPayload tidak terpasang (proto tidak tersedia).');
    }

    const { state, saveCreds } = await useMultiFileAuthState(config.bot.sessionDir);
    const isRegistered = Boolean(state.creds.registered);
    const shouldUsePairing =
      config.bot.loginMethod !== 'qr' && config.bot.pairing.enabled && !isRegistered;

    let phoneNumber = '';
    let customCode = config.bot.pairing.customCode;
    if (shouldUsePairing) {
      phoneNumber = await resolvePairingPhone();
      if (customCode && customCode.length !== 8) {
        logger.warn('PAIRING_CODE harus tepat 8 karakter; memakai kode acak.');
        customCode = '';
      }
      const maskedPhone = `${phoneNumber.slice(0, 4)}****${phoneNumber.slice(-3)}`;
      logger.info(
        { nomorPairing: maskedPhone, kodeCustom: Boolean(customCode), sessionDir: config.bot.sessionDir },
        'Pairing dimulai. Pastikan nomor di HP SAMA dengan nomorPairing.'
      );
    }

    const waVersion = await resolveWaWebVersion();
    logger.info({ version: waVersion?.join('.') || 'bawaan' }, 'Memakai versi WhatsApp Web.');

    const socket = makeWASocket({
      auth: state,
      ...(waVersion ? { version: waVersion } : {}),
      logger,
      // Default resmi Baileys: Chrome di macOS. Identitas ini dikenal server
      // untuk alur pairing code (browser kustom bisa ditolak setelah kode dimasukkan).
      browser: Browsers.macOS('Chrome'),
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: true
    });

    // Antiban: kirim lewat antrean (jeda acak + batas per menit). Pesan tidak
    // dibuang saat batas penuh. Chat yang sedang order/pembayaran, dan pesan
    // dengan opsi `antiban: false`, dikirim langsung agar alur tidak tertunda.
    const antibanQueue = createAntibanQueue();
    const rawSendMessage = socket.sendMessage.bind(socket);
    socket.sendMessage = (jid, content, options) => {
      if (options?.antiban === false) {
        const { antiban, ...rest } = options;
        return rawSendMessage(jid, content, Object.keys(rest).length ? rest : undefined);
      }
      return antibanQueue.enqueue(jid, () => rawSendMessage(jid, content, options), {
        immediate: hasActiveOrderFlow(jid)
      });
    };

    sock = socket;
    connected = false;
    const incomingChains = new Map();
    let pairingRequested = false;
    let pairingFailed = false;

    socket.ev.on('creds.update', saveCreds);

    // Anticall: tolak panggilan masuk jika fitur aktif.
    socket.ev.on('call', async (calls) => {
      if (socket !== sock) return;
      if (!getAntiCall()) return;
      for (const call of calls || []) {
        if (call?.status !== 'offer') continue;
        try {
          await socket.rejectCall(call.id, call.from);
        } catch (error) {
          logger.warn({ error: error.message }, 'Gagal menolak panggilan');
        }
        try {
          await socket.sendMessage(call.from, {
            text: '📵 Bot tidak menerima panggilan. Chat saja ya.'
          });
        } catch {
          // Abaikan jika pesan penolakan gagal dikirim.
        }
      }
    });

    const showQr = (qr) => {
      console.log('\nScan QR berikut dengan WhatsApp > Perangkat Tertaut:\n');
      qrcode.generate(qr, { small: true });
    };

    const requestPairing = async (qr) => {
      pairingRequested = true;
      try {
        const code = await socket.requestPairingCode(phoneNumber, customCode || undefined);
        if (socket !== sock) return;
        const formattedCode = String(code).match(/.{1,4}/g)?.join('-') || code;

        console.log('\n========================================');
        console.log(`KODE PAIRING: ${formattedCode}`);
        console.log('========================================');
        console.log('Buka WhatsApp > Pengaturan > Perangkat Tertaut > Tautkan Perangkat > Tautkan dengan nomor telepon.');
        console.log('Kode berlaku sementara. Jangan tutup proses sebelum login selesai.\n');
      } catch (error) {
        if (socket !== sock) return;
        pairingRequested = false;
        pairingFailed = true;
        logger.error(
          {
            error: error.message,
            statusCode: error?.output?.statusCode,
            detail: error?.data?.attrs || error?.data?.content || error?.data
          },
          'Gagal membuat pairing code; WhatsApp menolak permintaan.'
        );
        logger.error('Hentikan bot (Ctrl+C), hapus auth_info_baileys, lalu jalankan ulang.');
      }
    };

    socket.ev.on('connection.update', (update) => {
      if (socket !== sock) return;
      const { connection, lastDisconnect, qr, isNewLogin } = update;

      if (qr) {
        // Kode pairing hanya boleh diminta setelah update qr pertama.
        // Sebelum itu WebSocket belum siap dan permintaan ditolak.
        if (shouldUsePairing && !pairingFailed) {
          if (!pairingRequested) void requestPairing(qr);
        } else {
          showQr(qr);
        }
      }

      if (isNewLogin) {
        logger.info('Perangkat berhasil ditautkan. WhatsApp akan memulai ulang koneksi.');
      }

      if (connection === 'open') {
        connected = true;
        reconnectAttempt = 0;
        logger.info('Bot WhatsApp terhubung.');
        notifier.start();
        void applyAutoBio(socket);
      }

      if (connection === 'close') {
        connected = false;
        const error = lastDisconnect?.error;
        const statusCode = error instanceof Boom ? error.output.statusCode : error?.output?.statusCode;

        if (statusCode === DisconnectReason.loggedOut && isRegistered) {
          logger.error('Session logout. Hapus folder auth lalu login ulang (pairing/QR).');
          sock = null;
          return;
        }

        logger.warn(
          {
            statusCode,
            error: error?.message,
            detail: error?.data?.attrs || error?.data?.content || error?.data,
            registered: isRegistered,
            pairingPhase: shouldUsePairing && !connected
          },
          'Koneksi ditutup.'
        );
        if (shouldUsePairing && !connected) {
          logger.warn(
            'Jika statusCode 401: WhatsApp menolak penautan. Cek nomorPairing di atas sama dengan nomor HP. Jika 516: akun (biasanya WhatsApp Business) menolak penautan dari Baileys.'
          );
        }

        scheduleReconnect(statusCode);
      }
    });

    socket.ev.on('group-participants.update', async (event) => {
      if (socket !== sock) return;
      if (isSewaModeEnabled() && !isRentalActive(event.id)) return;
      try {
        groupMetadataCache.delete(event.id);
        const metadata = await getGroupMetadata(socket, event.id, { force: true });
        for (const plugin of plugins) {
          if (typeof plugin.onGroupParticipants !== 'function') continue;
          try {
            await plugin.onGroupParticipants(
              {
                sock: socket,
                logger,
                config,
                plugins: pluginMap,
                groupJid: event.id,
                author: event.author,
                action: event.action,
                participants: event.participants || [],
                groupMetadata: metadata
              },
              event
            );
          } catch (error) {
            logger.error({ plugin: plugin.name, error: error.message }, 'Plugin error (group-participants)');
            logError({ scope: 'group-participants', plugin: plugin.name, error });
          }
        }
      } catch (error) {
        logger.warn({ error: error.message, jid: event?.id }, 'Gagal memproses update peserta grup');
      }
    });

    socket.ev.on('messages.upsert', async ({ messages, type }) => {
      if (socket !== sock) return;

      // Simpan pesan view once dari semua tipe upsert (notify/append), termasuk
      // pesan dari perangkat sendiri, agar bisa dibuka lagi lewat reply !rvo.
      for (const message of messages) {
        const jid = message?.key?.remoteJid;
        if (!jid || jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) continue;
        noteIncoming(message, { type });
        const remembered = rememberViewOnce(message, {
          logger,
          download: (target) =>
            downloadMediaMessage(
              target,
              'buffer',
              {},
              { logger, reuploadRequest: socket.updateMediaMessage }
            )
        });
        const contentEmpty = !message.message || Object.keys(message.message).length === 0;
        if (!remembered && contentEmpty && message.key?.isViewOnce) {
          // WhatsApp tidak mengirim media view once ke perangkat tertaut (bot).
          logger.info(
            { id: message.key.id, jid, type },
            'RVO: pesan view once tiba tanpa media (ditahan WhatsApp untuk perangkat tertaut)'
          );
        } else if (!remembered && isViewOnceContent(message.message)) {
          logger.warn(
            {
              type,
              id: message.key.id,
              jid,
              fromMe: Boolean(message.key.fromMe),
              keys: Object.keys(message.message || {})
            },
            'RVO: pesan mirip view once tidak bisa disimpan'
          );
        }
      }

      if (type !== 'notify') return;

      // Proses pesan per chat tanpa menunggu balasan chat lain terkirim, agar
      // antrean antiban satu chat tidak menunda pesan/order dari chat lain.
      for (const message of messages) {
        const key = message?.key?.remoteJid || '';
        const previous = incomingChains.get(key) || Promise.resolve();
        const next = previous.then(async () => {
          try {
            await handleMessage(message, socket);
          } catch (error) {
            logger.error({ error: error.message, code: error.code }, 'Gagal memproses pesan');
            logError({ scope: 'message', error });
          }
        });
        incomingChains.set(key, next);
        void next.finally(() => {
          if (incomingChains.get(key) === next) incomingChains.delete(key);
        });
      }
    });

  } finally {
    starting = false;
  }
}

function scheduleReconnect(statusCode) {
  if (reconnectTimer) return;

  reconnectAttempt += 1;
  const delay = Math.min(30000, 2000 * 2 ** Math.min(reconnectAttempt - 1, 4));
  logger.warn({ statusCode, attempt: reconnectAttempt, delay }, 'Koneksi terputus, mencoba reconnect...');

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startBot().catch((error) => {
      logger.error({ error: error.message }, 'Reconnect gagal');
      scheduleReconnect(undefined);
    });
  }, delay);
}

// ---------- Message routing ----------
async function handleMessage(message, socket) {
  const jid = message.key.remoteJid;
  if (!jid) return;
  if (jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return;

  const isGroup = jid.endsWith('@g.us');
  const rawText = getText(message);

  let isSelfChat = false;
  let selfBotIds = [];
  if (message.key.fromMe) {
    // Chat ke nomor bot sendiri: perintah dari HP pemilik datang sebagai fromMe.
    // Hanya perintah di chat bot sendiri yang diproses, dan hanya teks perintah.
    const botIds = collectBotIds(socket);
    const selfChat =
      !isGroup &&
      botIds.some((id) => sameUser(id, jid) || (message.key.remoteJidAlt && sameUser(id, message.key.remoteJidAlt)));
    const trimmed = rawText.trim();
    const commandLike =
      /^[.*?!$#/][a-z0-9]+(?:\s|$)/i.test(trimmed) ||
      /^jadibot(?:confirm|reject)\b/i.test(trimmed) ||
      /^(jadibot|menu|start|mulai|help|bantuan)$/i.test(trimmed);
    if (!selfChat || !commandLike) {
      logger.debug({ jid, selfChat, text: trimmed.slice(0, 80) }, 'Pesan dari perangkat sendiri diabaikan');
      return;
    }
    isSelfChat = true;
    selfBotIds = botIds;
    logger.info({ jid, text: trimmed.slice(0, 80) }, 'Perintah dari chat sendiri diproses');
  }

  if (isGroup) {
    const groupFeatures =
      config.features.groupAdmin ||
      config.features.groupGuard ||
      config.features.groupTools ||
      config.features.groupWelcome ||
      config.features.groupSecurity ||
      config.features.tools;
    if (!groupFeatures) return;
  } else if (config.bot.onlyDirectChat && !(isPnUser(jid) || isLidUser(jid))) {
    return;
  }

  const senderIds = isGroup
    ? [message.key.participant, message.key.participantAlt, message.key.senderPn]
        .map(normalizeJid)
        .filter(Boolean)
        .filter((id, index, list) => list.indexOf(id) === index)
    : [jid, message.key.senderPn, message.key.remoteJidAlt, message.key.participant, message.key.participantAlt, ...(isSelfChat ? selfBotIds : [])]
        .map(normalizeJid)
        .filter(Boolean)
        .filter((id, index, list) => list.indexOf(id) === index);
  // Identitas per orang: di grup sesi tidak boleh dibagi ke semua anggota.
  const pnSender = senderIds.find((id) => isPnUser(id)) || (isGroup ? senderIds[0] : jid) || jid;
  const userJid = isGroup ? `${getSenderNumber(pnSender)}@s.whatsapp.net` : jid;

  // Saat user sedang mengisi data (ID, nominal, catatan), teks input dipakai apa adanya
  // agar karakter awal seperti . * atau angka tidak berubah jadi perintah.
  const text = hasActiveInputSession(userJid) ? rawText : normalizeCommandPrefix(rawText);
  const interaction = extractInteraction(message);
  const hasMedia = Boolean(message.message?.imageMessage || message.message?.documentMessage);
  if (!text && !interaction && !hasMedia && !isGroup) return;
  if (!isGroup) {
    logger.info({ jid, text: rawText.slice(0, 80) }, 'Pesan pribadi masuk');
  }

  const groupMetadata = isGroup ? await getGroupMetadata(socket, jid) : null;
  const ctx = createContext(jid, message, senderIds, { isGroup, groupMetadata, socket, userJid });
  // Mode pribadi: hanya nomor owner yang dilayani.
  if (!ctx.isOwner && isSelfMode()) {
    logger.info({ jid }, 'Pesan diabaikan: mode pribadi dan pengirim bukan owner');
    return;
  }
  // Mode sewa: di grup, hanya grup dengan sewa aktif yang dilayani (owner tetap).
  if (isGroup && !ctx.isOwner && isSewaModeEnabled() && !isRentalActive(jid)) return;
  // Owner tidak terkena rate limit agar tetap bisa menangani pesanan.
  if (!ctx.isOwner && !allowRate(jid)) {
    logger.info({ jid }, 'Pesan diabaikan karena rate limit');
    return;
  }
  db.touchUser(jid);

  if (getAutoRead()) await socket.readMessages([message.key]).catch(() => {});

  if (interaction) {
    const handled = await routeInteraction(ctx, interaction);
    if (handled) return;

    await sendButtons(
      socket,
      jid,
      {
        title: 'Menu sudah tidak aktif',
        body: 'Pilihan ini sudah kedaluwarsa atau tidak dikenali. Kirim *menu* untuk memulai lagi.',
        buttons: [{ id: 'menu:home', text: '🏠 Menu' }]
      },
      message
    );
    return;
  }

  for (const plugin of plugins) {
    if (typeof plugin.onMessage !== 'function') continue;
    try {
      const handled = await plugin.onMessage(ctx, { text, message });
      if (handled) {
        recordCommand(ctx.command);
        return;
      }
    } catch (error) {
      logger.error({ plugin: plugin.name, error: error.message, code: error.code }, 'Plugin error');
      logError({ scope: 'onMessage', plugin: plugin.name, error });
    }
  }

  if (text && isGreeting(text)) {
    await ctx.sendText(welcomeText());
    await ctx.sendMenu();
  }
}

async function routeInteraction(ctx, interaction) {
  for (const plugin of plugins) {
    try {
      if (interaction.type === 'list' && typeof plugin.onList === 'function') {
        const handled = await plugin.onList(ctx, interaction);
        if (handled) return true;
      }
    } catch (error) {
      logger.error({ plugin: plugin.name, error: error.message, code: error.code }, 'Plugin error (onList)');
      logError({ scope: 'onList', plugin: plugin.name, error });
      continue;
    }

    try {
      if (typeof plugin.onButton === 'function') {
        const handled = await plugin.onButton(ctx, interaction);
        if (handled) return true;
      }
    } catch (error) {
      logger.error({ plugin: plugin.name, error: error.message, code: error.code }, 'Plugin error (onButton)');
      logError({ scope: 'onButton', plugin: plugin.name, error });
      continue;
    }
  }
  return false;
}

function createContext(jid, message, senderIds, { isGroup = false, groupMetadata = null, socket = sock, userJid = jid } = {}) {
  const activeSock = socket || sock;
  const pnId = senderIds.find((id) => isPnUser(id)) || (isGroup ? senderIds[0] : jid) || jid;
  const participants = groupMetadata?.participants || [];
  const rawSender = isGroup ? message.key.participant || message.key.participantAlt || jid : jid;
  // Satu anggota grup bisa datang sebagai LID atau nomor telepon. Selalu petakan
  // ke data peserta grup agar mention, warning, dan aksi memakai ID yang benar.
  const senderMember = isGroup
    ? resolveMember(participants, [rawSender, message.key.participantAlt, message.key.senderPn, ...senderIds])
    : null;
  const sender = senderMember?.mentionJid || rawSender;
  const senderActionJid = senderMember?.actionJid || rawSender;
  const allSenderIds = isGroup
    ? [...new Set([...senderIds, ...(senderMember?.candidates || []), rawSender].map(normalizeJid).filter(Boolean))]
    : senderIds;
  const owner = isOwner(allSenderIds);
  const senderIsBot = isGroup && isBotIdentity(activeSock, allSenderIds);
  const senderAdmin = isGroup
    ? owner || Boolean(senderMember?.isAdmin) || senderIsBot
    : owner;
  const botIds = collectBotIds(activeSock);
  const prefix = config.bot.prefix || '!';
  const trimmedText = String(textSafe(message) || '').trim();
  const isCommand = isGroup
    ? hasGroupCommandPrefix(trimmedText)
    : trimmedText.startsWith(prefix) || trimmedText.startsWith('/');
  const firstToken = trimmedText.split(/\s+/)[0] || '';
  const command = isCommand ? firstToken.replace(/^[.*?!$#\/]/, '').toLowerCase() : '';
  const restText = isCommand ? trimmedText.slice(firstToken.length).trim() : trimmedText;
  const args = restText ? restText.split(/\s+/) : [];

  // Autotyping: tampilkan status mengetik sebelum balas jika fitur aktif.
  const withTyping = async (send) => {
    const presence = typeof activeSock?.sendPresenceUpdate === 'function' && getAutoTyping();
    if (presence) await activeSock.sendPresenceUpdate('composing', jid).catch(() => {});
    try {
      return await send();
    } finally {
      if (presence) await activeSock.sendPresenceUpdate('paused', jid).catch(() => {});
    }
  };

  return {
    sock: activeSock,
    jid,
    userJid: userJid || jid,
    message,
    api,
    config,
    logger,
    plugins: pluginMap,
    senderIds: allSenderIds,
    senderNumber: getSenderNumber(pnId),
    isOwner: owner,
    isGroup,
    groupMetadata,
    participants,
    sender,
    senderActionJid,
    senderMember,
    senderIsBot,
    isAdmin: senderAdmin,
    botIsAdmin: isGroup && participants.length ? isBotGroupAdmin(participants, botIds) : false,
    mentionedJids: getMentionedJids(message),
    quoted: getQuoted(message),
    contextInfo: getContextInfo(message),
    command,
    isCommand,
    args,
    text: trimmedText,
    restText,

    async sendText(text, options = {}) {
      return withTyping(() => activeSock.sendMessage(jid, { text }, { quoted: message, ...options }));
    },

    async reply(text, options = {}) {
      return withTyping(() => activeSock.sendMessage(jid, { text, ...options }, { quoted: message }));
    },

    async deleteMessage(target = message) {
      return activeSock.sendMessage(jid, { delete: target.key || target });
    },

    async sendButtons(payload) {
      return sendButtons(activeSock, jid, payload, message);
    },

    async sendList(payload) {
      return sendList(activeSock, jid, payload, message);
    },

    async sendImage(image, caption = '') {
      return activeSock.sendMessage(jid, { image, caption }, { quoted: message });
    },

    async sendMenu(page = 0) {
      const menu = config.menu;
      const owner = isOwner(senderIds);
      const totalPages = menuPageCount({ owner });
      const safePage = Math.min(Math.max(Number(page) || 0, 0), totalPages - 1);
      const body = buildMenuText({
        owner,
        isGroup,
        groupName: groupMetadata?.subject || '',
        pushName: message.pushName || '',
        senderNumber: getSenderNumber(pnId),
        page: safePage,
        totalPages
      });
      const image = loadMenuImage();
      const sections = buildMenuSections({ owner, isGroup, page: safePage });
      // Menu interaktif (list single select) dengan info lengkap dan semua fitur.
      const sent = await sendList(
        activeSock,
        jid,
        {
          image,
          title: menu.title,
          body,
          footer: footerText(),
          buttonText: menu.buttonText || 'Buka Menu',
          sections
        },
        message
      );
      // Di grup, kirim juga teks menu lengkap agar semua fitur terbaca.
      if (isGroup) {
        await activeSock.sendMessage(jid, { text: groupMenuText({ owner }) }, { quoted: message });
      }
      return sent;
    }
  };
}

const INPUT_ORDER_STEPS = new Set(['target', 'zone', 'provider_qty', 'quantity', 'opt_smm', 'comment_smm']);

// Chat dengan sesi order, top up, atau validasi aktif tidak boleh tertunda antiban.
function hasActiveOrderFlow(jid) {
  return Boolean(
    getSession(`order:${jid}`) || getSession(`topup:${jid}`) || getSession(`validate:${jid}`)
  );
}

// Cek apakah user sedang mengisi input yang teksnya tidak boleh diubah.
function hasActiveInputSession(jid) {
  const order = getSession(`order:${jid}`);
  if (order) {
    if (INPUT_ORDER_STEPS.has(order.step) || String(order.step || '').startsWith('field:')) return true;
    if (order.step === 'manual_waiting_payment') return true;
  }
  if (getSession(`topup:${jid}`)?.step === 'amount') return true;
  if (getSession(`validate:${jid}`)) return true;
  return false;
}

// Semua perintah menerima prefix . * ? ! $ # dan /, termasuk di chat pribadi.
// Prefix yang dipakai disamakan ke prefix bot agar semua plugin mengenalinya.
function normalizeCommandPrefix(rawText) {
  const raw = String(rawText || '');
  const prefix = config.bot.prefix || '!';
  if (!raw || raw.startsWith(prefix)) return raw;
  const matched = groupCommandPrefixes(prefix).find((item) => raw.startsWith(item));
  if (!matched) return raw;
  return `${prefix}${raw.slice(matched.length)}`;
}

function textSafe(message) {
  const content = message?.message;
  if (!content) return '';
  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    ''
  );
}

function isGreeting(text) {
  return /^(halo|hi|hello|hallo|assalamualaikum|salam|p|tes)$/i.test(text.trim());
}

// ---------- Webhook pembayaran opsional ----------
function startWebhookServer() {
  const webhook = config.payment.webhook;
  if (!webhook?.enabled) return;
  const server = http.createServer(async (req, res) => {
    const respond = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    const pathname = (() => {
      try {
        return new URL(req.url, 'http://localhost').pathname;
      } catch {
        return req.url;
      }
    })();
    if (req.method !== 'POST' || pathname !== webhook.path) {
      respond(404, { ok: false, error: 'NOT_FOUND' });
      return;
    }
    const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
    try {
      let raw;
      try {
        raw = await readBodyLimited(req, MAX_WEBHOOK_BODY_BYTES);
      } catch (error) {
        if (error?.code === 'BODY_TOO_LARGE') {
          respond(413, { ok: false, error: 'PAYLOAD_TOO_LARGE' });
          return;
        }
        throw error;
      }
      const signature = req.headers[webhook.signatureHeader.toLowerCase()] || '';
      const result = await handleWebhook({
        payload: raw,
        signature: Array.isArray(signature) ? signature[0] : signature,
        api,
        sock: connected ? sock : null,
        logger
      });
      respond(result.ok ? 200 : 400, result);
    } catch (error) {
      logger.warn({ error: error.message }, 'Webhook gagal diproses');
      respond(500, { ok: false, error: 'INTERNAL_ERROR' });
    }
  });
  server.on('error', (error) => {
    logger.error({ error: error.message, port: webhook.port }, 'Server webhook pembayaran gagal start');
  });
  const host = webhook.host || '0.0.0.0';
  server.listen(webhook.port, host, () => {
    logger.info({ host, port: webhook.port, path: webhook.path }, 'Server webhook pembayaran aktif');
  });
  server.unref?.();
}

// ---------- Housekeeping ----------
setInterval(() => {
  if (connected && sock) void applyAutoBio(sock);
}, 10 * 60_000).unref?.();

// Backup database otomatis sekali sehari (rotasi 10 berkas di backups/).
setInterval(() => {
  try {
    createBackup();
  } catch (error) {
    logger.warn({ error: error.message }, 'Backup otomatis gagal');
  }
}, 24 * 60 * 60_000).unref?.();

setInterval(() => {
  cleanupSessions();
  const now = Date.now();
  for (const [key, times] of rateBuckets.entries()) {
    if (!times.length || now - times[times.length - 1] > config.rateLimit.windowMs) rateBuckets.delete(key);
  }
}, 60_000).unref?.();

// Cegah dua proses bot memakai database yang sama.
let processLock = null;
try {
  processLock = acquireProcessLock();
} catch (error) {
  console.error(`❌ ${error.message}`);
  process.exit(1);
}
process.on('exit', () => processLock?.release());

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    flushDatabase();
    processLock?.release();
    logger.info('Bot dihentikan.');
    process.exit(0);
  });
}

// Pulihkan mode bot yang tersimpan (owner bisa ubah lewat !mode).
config.bot.mode = getBotMode();

loadPlugins({ api, config, logger, getSock: () => (connected ? sock : null) })
  .then(async (loadedPlugins) => {
    plugins = loadedPlugins;
    pluginMap = Object.fromEntries(plugins.map((plugin) => [plugin.name, plugin]));
    console.log(`✅ ${plugins.length} plugin dimuat.`);

    if (!config.sekalipay.apiKey) {
      logger.warn('PAYMENT_API_KEY belum diisi. Fitur payment gateway tidak akan berfungsi.');
    }
    if (!config.owner.numbers.length) {
      logger.warn('OWNER_NUMBERS belum diisi. Perintah owner tidak akan bisa dipakai siapa pun.');
    }

    const publicIp = await getPublicIp({ force: true });
    if (publicIp) {
      console.log(`\n🌐 IP publik perangkat: ${publicIp}`);
      console.log(`   Whitelist IP ini di dashboard payment gateway (Menu > Whitelist IP).\n`);
      logger.info({ ip: publicIp }, `IP publik perangkat: ${publicIp} (whitelist IP ini di payment gateway jika perlu)`);
    } else {
      console.log('\n⚠️ IP publik perangkat tidak bisa dideteksi. Cek koneksi internet.\n');
      logger.warn('IP publik perangkat tidak bisa dideteksi. Cek koneksi internet.');
    }

    startWebhookServer();
    await startBot();
  })
  .catch((error) => {
    console.error('❌ Gagal start bot:', error.message);
    process.exit(1);
  });
