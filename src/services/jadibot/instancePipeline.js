/**
 * Pipeline plugin untuk bot jadibot (rancangan 1).
 * Menjalankan plugin bot utama yang sama dengan ctx milik instance: socket,
 * prefix, nama bot, dan owner instance. Semua pembacaan config/db/state selama
 * pipeline berjalan dibatasi oleh scope instance (src/services/scope.js).
 *
 * Plugin toko/keranjang bot utama (store, topup, payment, admin, ownerTools,
 * jpm, rental, dll.) tidak dimuat di sini karena bot instance punya sistem
 * toko dan gateway sendiri di services/jadibot. Plugin jadibot ikut dimuat
 * agar !jadibot bisa dipakai di bot instance; perintah khusus owner bot utama
 * tetap hanya untuk owner bot utama (ctx.isMainOwner).
 */
import config, { baseConfig } from '../../../config.js';
import {
  extractInteraction,
  getContextInfo,
  getMentionedJids,
  getQuoted,
  getSenderNumber,
  sendButtons,
  sendList
} from '../../helpers.js';
import {
  collectBotIds,
  groupCommandPrefixes,
  hasGroupCommandPrefix,
  isBotGroupAdmin,
  isBotIdentity,
  normalizeJid,
  resolveMember
} from '../groupStore.js';
import { runInScope } from '../scope.js';
import { logError } from '../errorLog.js';
import { welcomeText } from '../../plugins/menu.js';

// Fitur bot utama yang aman dan relevan dijalankan di bot instance.
const INSTANCE_PLUGIN_FILES = [
  'tools',
  'sticker',
  'vamx',
  'entertainment',
  'qc',
  'rvo',
  'channel',
  'owner',
  'groupAdmin',
  'groupGuard',
  'groupTools',
  'groupWelcome',
  'groupSecurity',
  'jadibot',
  'migrasi'
];

let pluginsPromise = null;
const groupMetadataCache = new Map();

async function loadInstancePlugins() {
  if (!pluginsPromise) {
    pluginsPromise = (async () => {
      const list = [];
      for (const name of INSTANCE_PLUGIN_FILES) {
        if (config.features[name] === false) continue;
        const module = await import(`../../plugins/${name}.js`);
        const plugin = module.default;
        if (plugin?.name) list.push(plugin);
      }
      return list;
    })();
  }
  return pluginsPromise;
}

export function resetInstancePipeline() {
  pluginsPromise = null;
  groupMetadataCache.clear();
}

async function getGroupMetadata(socket, jid) {
  const ttl = config.group?.metadataCacheMs ?? 30000;
  const cached = groupMetadataCache.get(jid);
  if (cached && Date.now() - cached.at < ttl) return cached.meta;
  try {
    const meta = await socket.groupMetadata(jid);
    groupMetadataCache.set(jid, { at: Date.now(), meta });
    if (groupMetadataCache.size > 200) groupMetadataCache.delete(groupMetadataCache.keys().next().value);
    return meta;
  } catch {
    return cached?.meta || null;
  }
}

const digitsOf = (value) => String(value || '').replace(/@.*/, '').replace(/\D/g, '');
const isPnJid = (jid = '') => String(jid).endsWith('@s.whatsapp.net');

function messageContentText(message) {
  const content = message?.message || {};
  return String(content.conversation || content.extendedTextMessage?.text || '').trim();
}

// Scope aktif untuk satu instance: prefix, nama bot, owner, dan socket sendiri.
export function instanceScopeFor(record, socket) {
  const number = String(record?.number || record?.key || '');
  const ownerDigits = digitsOf(record?.ownerJid) || String(record?.ownerNumber || '').replace(/\D/g, '');
  const ownerNumbers = [...new Set([ownerDigits, number.replace(/\D/g, '')].filter(Boolean))];
  return {
    key: number.replace(/\D/g, '') || 'instance',
    prefix: record?.prefix || config.jadibot?.prefix || '!',
    botName: record?.botName || config.bot.name,
    ownerNumbers,
    getSock: () => socket || null
  };
}

function normalizePrefix(rawText, prefix) {
  const raw = String(rawText || '');
  if (!raw || raw.startsWith(prefix)) return raw;
  const matched = groupCommandPrefixes(prefix).find((item) => raw.startsWith(item));
  if (!matched) return raw;
  return `${prefix}${raw.slice(matched.length)}`;
}

/**
 * Jalankan pesan masuk pada plugin bot utama dengan identitas instance.
 * Mengembalikan true jika ada plugin yang menangani.
 */
export async function runInstanceMessage({
  record,
  message,
  socket,
  logger = null,
  now = Date.now(),
  isOwnerDevice = false,
  text: overrideText = null,
  plugins: providedPlugins = null
} = {}) {
  if (!record || !message || !socket) return false;
  const jid = message?.key?.remoteJid;
  if (!jid || jid === 'status@broadcast' || String(jid).endsWith('@broadcast') || String(jid).endsWith('@newsletter')) {
    return false;
  }

  const scope = instanceScopeFor(record, socket);
  const rawText = overrideText !== null ? String(overrideText ?? '') : messageContentText(message);

  return runInScope(scope, async () => {
    try {
      const plugins = Array.isArray(providedPlugins) ? providedPlugins : await loadInstancePlugins();
      const isGroup = String(jid).endsWith('@g.us');
      const text = normalizePrefix(rawText, scope.prefix);
      const interaction = extractInteraction(message);
      const hasMedia = Boolean(
        message.message?.imageMessage ||
          message.message?.videoMessage ||
          message.message?.documentMessage ||
          message.message?.stickerMessage ||
          message.message?.audioMessage
      );
      if (!text && !interaction && !hasMedia) return false;

      const senderIds = isGroup
        ? [message.key.participant, message.key.participantAlt, message.key.senderPn]
        : [jid, message.key.senderPn, message.key.remoteJidAlt, message.key.participant, message.key.participantAlt];
      const cleanSenderIds = senderIds
        .map(normalizeJid)
        .filter(Boolean)
        .filter((id, index, list) => list.indexOf(id) === index);
      const pnSender = cleanSenderIds.find((id) => isPnJid(id)) || (isGroup ? cleanSenderIds[0] : jid) || jid;
      const userJid = isGroup ? `${getSenderNumber(pnSender)}@s.whatsapp.net` : jid;
      const groupMetadata = isGroup ? await getGroupMetadata(socket, jid) : null;
      const participants = groupMetadata?.participants || [];
      const rawSender = isGroup ? message.key.participant || message.key.participantAlt || jid : jid;
      const senderMember = isGroup
        ? resolveMember(participants, [rawSender, message.key.participantAlt, message.key.senderPn, ...cleanSenderIds])
        : null;
      const sender = senderMember?.mentionJid || rawSender;
      const senderActionJid = senderMember?.actionJid || rawSender;
      const allSenderIds = isGroup
        ? [...new Set([...cleanSenderIds, ...(senderMember?.candidates || []), rawSender].map(normalizeJid).filter(Boolean))]
        : cleanSenderIds;
      const ownerNumbers = scope.ownerNumbers;
      const owner = Boolean(isOwnerDevice) || allSenderIds.some((id) => ownerNumbers.includes(getSenderNumber(id)));
      const mainOwnerNumbers = Array.isArray(baseConfig.owner?.numbers) ? baseConfig.owner.numbers : [];
      const isMainOwner =
        Boolean(isOwnerDevice) === false && allSenderIds.some((id) => mainOwnerNumbers.includes(getSenderNumber(id)));
      const senderIsBot = isGroup && isBotIdentity(socket, allSenderIds);
      const senderAdmin = isGroup ? owner || Boolean(senderMember?.isAdmin) || senderIsBot : owner;
      const botIds = collectBotIds(socket);
      const trimmedText = text.trim();
      const isCommand = isGroup
        ? hasGroupCommandPrefix(trimmedText)
        : trimmedText.startsWith(scope.prefix) || trimmedText.startsWith('/');
      const firstToken = trimmedText.split(/\s+/)[0] || '';
      const command = isCommand ? firstToken.replace(/^[.*?!$#\/]/, '').toLowerCase() : '';
      const restText = isCommand ? trimmedText.slice(firstToken.length).trim() : trimmedText;
      const args = restText ? restText.split(/\s+/) : [];

      const activeSock = socket;
      const quoteOptions = { quoted: message };
      const ctx = {
        sock: activeSock,
        jid,
        userJid: userJid || jid,
        prefix: scope.prefix,
        message,
        api: null,
        config,
        logger,
        plugins: Object.fromEntries(plugins.map((plugin) => [plugin.name, plugin])),
        senderIds: allSenderIds,
        senderNumber: getSenderNumber(pnSender),
        isOwner: owner,
        isInstance: true,
        isMainOwner,
        mainOwnerNumbers,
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

        async sendText(content, options = {}) {
          return activeSock.sendMessage(jid, { text: content }, { ...quoteOptions, ...options });
        },

        async reply(content, options = {}) {
          if (typeof content === 'string') {
            return activeSock.sendMessage(jid, { text: content, ...options }, quoteOptions);
          }
          return activeSock.sendMessage(jid, { ...content, ...options }, quoteOptions);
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
          return activeSock.sendMessage(jid, { image, caption }, quoteOptions);
        },

        getSock() {
          return activeSock;
        }
      };

      if (interaction) {
        for (const plugin of plugins) {
          try {
            if (interaction.type === 'list' && typeof plugin.onList === 'function') {
              const handled = await plugin.onList(ctx, interaction);
              if (handled) return true;
            }
          } catch (error) {
            logger?.error?.({ plugin: plugin.name, error: error.message }, 'Plugin instance error (onList)');
            logError({ scope: 'jadibot:onList', plugin: plugin.name, error });
            continue;
          }
          try {
            if (typeof plugin.onButton === 'function') {
              const handled = await plugin.onButton(ctx, interaction);
              if (handled) return true;
            }
          } catch (error) {
            logger?.error?.({ plugin: plugin.name, error: error.message }, 'Plugin instance error (onButton)');
            logError({ scope: 'jadibot:onButton', plugin: plugin.name, error });
            continue;
          }
        }
        return false;
      }

      for (const plugin of plugins) {
        if (typeof plugin.onMessage !== 'function') continue;
        try {
          const handled = await plugin.onMessage(ctx, { text, message });
          if (handled) return true;
        } catch (error) {
          logger?.error?.({ plugin: plugin.name, error: error.message }, 'Plugin instance error');
          logError({ scope: 'jadibot:onMessage', plugin: plugin.name, error });
        }
      }

      if (text && /^(halo|hi|hello|hallo|assalamualaikum|salam|p|tes)$/i.test(trimmedText)) {
        await ctx.sendText(welcomeText());
        return true;
      }

      return false;
    } catch (error) {
      logger?.error?.({ error: error.message }, 'Pipeline instance gagal');
      logError({ scope: 'jadibot:pipeline', error });
      return false;
    }
  });
}

/** Teruskan update peserta grup (welcome/goodbye/captcha) ke plugin instance. */
export async function runInstanceGroupParticipants({ record, event, socket, logger = null } = {}) {
  if (!record || !event?.id || !socket) return false;
  const scope = instanceScopeFor(record, socket);
  return runInScope(scope, async () => {
    try {
      const plugins = await loadInstancePlugins();
      const groupMetadata = await getGroupMetadata(socket, event.id);
      for (const plugin of plugins) {
        if (typeof plugin.onGroupParticipants !== 'function') continue;
        try {
          await plugin.onGroupParticipants(
            {
              sock: socket,
              logger,
              config,
              plugins: Object.fromEntries(plugins.map((entry) => [entry.name, entry])),
              groupJid: event.id,
              author: event.author,
              action: event.action,
              participants: event.participants || [],
              groupMetadata
            },
            event
          );
        } catch (error) {
          logger?.error?.({ plugin: plugin.name, error: error.message }, 'Plugin instance error (group-participants)');
          logError({ scope: 'jadibot:group-participants', plugin: plugin.name, error });
        }
      }
      return true;
    } catch (error) {
      logger?.error?.({ error: error.message }, 'Pipeline peserta grup instance gagal');
      return false;
    }
  });
}

