import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../data');
const dataCache = new Map();
const sessions = new Map();

function getAllData(fileName) {
  const data = loadData(fileName);
  return Array.isArray(data) ? data : data?.data || [];
}
function getItemByIndex(fileName, index) {
  const list = getAllData(fileName);
  return list[Number(index) || 0] || null;
}
function searchItem(fileName, keyword) {
  const needle = String(keyword || '').toLowerCase();
  if (!needle) return [];
  return getAllData(fileName).filter((item) => JSON.stringify(item).toLowerCase().includes(needle));
}

function loadData(fileName) {
  if (!fileName) return null;
  const key = path.basename(String(fileName));
  if (dataCache.has(key)) return dataCache.get(key);
  let value = null;
  for (const candidate of [key, key.endsWith('.json') ? key : `${key}.json`]) {
    const full = path.join(DATA_DIR, candidate);
    if (!fs.existsSync(full)) continue;
    try {
      value = JSON.parse(fs.readFileSync(full, 'utf8'));
      break;
    } catch {
      value = null;
    }
  }
  dataCache.set(key, value);
  return value;
}

function asArray(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const key of ['data', 'items', 'list', 'soal']) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  return [];
}

function getRandomItem(fileName) {
  const list = asArray(loadData(fileName));
  if (!list.length) return null;
  return list[Math.floor(Math.random() * list.length)];
}

function createSession(chatId, gameType, question, messageKey, timeout = 60000) {
  endSession(chatId);
  const session = {
    chatId,
    gameType,
    question,
    messageKey: messageKey || null,
    attempts: 0,
    createdAt: Date.now(),
    endTime: Date.now() + (Number(timeout) || 60000),
    timer: null,
    scores: {},
    usedWords: []
  };
  sessions.set(chatId, session);
  return session;
}
function getSession(chatId) {
  return sessions.get(chatId) || null;
}
function endSession(chatId) {
  const session = sessions.get(chatId);
  if (session?.timer) clearTimeout(session.timer);
  sessions.delete(chatId);
  return session || null;
}
function hasActiveSession(chatId) {
  return sessions.has(chatId);
}
function setSessionTimer(chatId, callback, delayMs = null) {
  const session = sessions.get(chatId);
  if (!session) return false;
  if (session.timer) clearTimeout(session.timer);
  const wait = delayMs ?? Math.max(0, session.endTime - Date.now());
  session.timer = setTimeout(async () => {
    if (getSession(chatId) === session) sessions.delete(chatId);
    try {
      await callback?.();
    } catch {}
  }, wait);
  if (typeof session.timer.unref === 'function') session.timer.unref();
  return true;
}
function getRemainingTime(chatId) {
  const session = sessions.get(chatId);
  if (!session) return 0;
  return Math.max(0, session.endTime - Date.now());
}
function formatRemainingTime(ms = 0) {
  const total = Math.max(0, Math.ceil(Number(ms) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
function isSurrender(text = '') {
  return /^(nyerah|surrender|skip|menyerah)$/i.test(String(text || '').trim());
}
function isReplyToGame(m, session) {
  if (!session) return false;
  const replyId = m?.quoted?.id || m?.quoted?.key?.id || '';
  const targetId = session.messageKey?.id || session.messageKey || '';
  if (!targetId) return true;
  return String(replyId) === String(targetId);
}
function normalizeAnswer(value = '') {
  return String(value || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function levenshtein(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  const rows = Array.from({ length: s.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= t.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= s.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
    }
  }
  return rows[s.length][t.length];
}
function getSimilarity(a, b) {
  const first = normalizeAnswer(a);
  const second = normalizeAnswer(b);
  if (!first || !second) return 0;
  if (first === second) return 1;
  const distance = levenshtein(first, second);
  return 1 - distance / Math.max(first.length, second.length);
}
function checkAnswerAdvanced(answer, input) {
  const target = normalizeAnswer(answer);
  const user = normalizeAnswer(input);
  if (!target || !user) return { status: 'wrong', similarity: 0 };
  if (target === user) return { status: 'correct', similarity: 1 };
  const similarity = getSimilarity(target, user);
  if (similarity >= 0.8) return { status: 'close', similarity };
  return { status: 'wrong', similarity };
}
function getHint(answer = '', count = 2) {
  const text = String(answer || '');
  const words = text.split(/\s+/);
  return words
    .map((word) => {
      if (word.length <= Math.max(1, Number(count))) return word[0] + '*'.repeat(Math.max(0, word.length - 1));
      return word[0] + '*'.repeat(word.length - 1);
    })
    .join(' ');
}
function getProgressiveHint(answer = '', attempts = 1) {
  const text = String(answer || '');
  const reveal = Math.min(text.length, Math.max(1, Number(attempts) || 1));
  return `${text.slice(0, reveal)}${'*'.repeat(Math.max(0, text.length - reveal))}`;
}
function getRandomReward() {
  const limit = Math.floor(Math.random() * 3) + 1;
  const koin = (Math.floor(Math.random() * 30) + 10) * 50;
  const exp = (Math.floor(Math.random() * 20) + 10) * 10;
  return { limit, energi: limit, koin, balance: koin, exp };
}

export {
  DATA_DIR,
  getAllData,
  getItemByIndex,
  searchItem,
  loadData,
  getRandomItem,
  createSession,
  getSession,
  endSession,
  hasActiveSession,
  setSessionTimer,
  getRemainingTime,
  formatRemainingTime,
  isSurrender,
  isReplyToGame,
  checkAnswerAdvanced,
  getHint,
  getProgressiveHint,
  getRandomReward,
  getSimilarity
};
export default {
  DATA_DIR,
  getAllData,
  getItemByIndex,
  searchItem,
  loadData,
  getRandomItem,
  createSession,
  getSession,
  endSession,
  hasActiveSession,
  setSessionTimer,
  getRemainingTime,
  formatRemainingTime,
  isSurrender,
  isReplyToGame,
  checkAnswerAdvanced,
  getHint,
  getProgressiveHint,
  getRandomReward,
  getSimilarity
};
