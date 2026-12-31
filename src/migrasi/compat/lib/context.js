import config from '../../adapters/config.js';

const FAST_ANSWER_PRAISES = [
  '⚡ Kilat banget! Jawabanmu cepat tepat.',
  '🚀 Super cepat! Otak encer!',
  '🔥 Mantap! Jawaban kilat!',
  '🎯 Tepat sekali!'
];
const FAST_ANSWER_THRESHOLD = 4000;
const FAST_ANSWER_BONUS = { exp: 50, balance: 500, limit: 1 };
let gameThumbBuffer = null;
let rpgThumbBuffer = null;
let winnerThumbBuffer = null;

function getRandomPraise() {
  return FAST_ANSWER_PRAISES[Math.floor(Math.random() * FAST_ANSWER_PRAISES.length)];
}

function saluranCtx() {
  return {
    forwardingScore: 9,
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: config.saluran?.id || '',
      newsletterName: config.saluran?.name || config.bot.name,
      serverMessageId: 127
    }
  };
}

function createFakeQuoted(displayName = config.bot.name) {
  return {
    key: { fromMe: false, participant: '0@s.whatsapp.net', remoteJid: 'status@broadcast' },
    message: {
      contactMessage: {
        displayName,
        vcard: `BEGIN:VCARD\nVERSION:3.0\nFN:${displayName}\nORG:Bot\nEND:VCARD`
      }
    }
  };
}

function getGameContextInfo() {
  return saluranCtx();
}
function getWinnerContextInfo() {
  return saluranCtx();
}
function getRpgContextInfo(title, body) {
  const base = saluranCtx();
  if (title || body) {
    base.externalAdReply = {
      title: title || config.bot.name,
      body: body || '',
      sourceUrl: config.saluran?.link || '',
      mediaType: 1,
      renderLargerThumbnail: false,
      thumbnail: rpgThumbBuffer
    };
  }
  return base;
}

async function sendPlain(sock, jid, text, title, body, options = {}) {
  const full = [title, body, text].filter(Boolean).join('\n\n');
  try {
    return await sock.sendMessage(jid, { text: full }, { ...(options.quoted ? { quoted: options.quoted } : {}) });
  } catch {
    return { key: { id: '', remoteJid: jid, fromMe: true } };
  }
}

async function sendGamePreview(sock, jid, text, title, body, options = {}) {
  return sendPlain(sock, jid, text, title || '🎮 Game', body, options);
}
async function sendWinnerPreview(sock, jid, text, title, body, options = {}) {
  return sendPlain(sock, jid, text, title || '🏆 Winner', body, options);
}
async function sendRpgPreview(sock, jid, text, title, body, options = {}) {
  return sendPlain(sock, jid, text, title || '🗡️ RPG', body, options);
}
async function sendToolsPreview(sock, jid, text, title, body, options = {}) {
  return sendPlain(sock, jid, text, title || '🧰 Tools', body, options);
}
function checkFastAnswer() {
  return { fast: false, bonus: null, praise: '' };
}

export {
  saluranCtx,
  getGameContextInfo,
  getWinnerContextInfo,
  getRpgContextInfo,
  sendGamePreview,
  sendWinnerPreview,
  sendRpgPreview,
  sendToolsPreview,
  createFakeQuoted,
  checkFastAnswer,
  getRandomPraise,
  gameThumbBuffer,
  rpgThumbBuffer,
  winnerThumbBuffer,
  FAST_ANSWER_THRESHOLD,
  FAST_ANSWER_BONUS,
  FAST_ANSWER_PRAISES
};
