/**
 * Penyimpanan dan logika fitur grup (akszyn).
 * Semua setelan grup disimpan di database JSON lewat db.js.
 */
import config from '../../config.js';
import db from '../db.js';

export const DEFAULT_TOXIC_WORDS = [
  'anjing',
  'anjir',
  'bangsat',
  'babi',
  'goblok',
  'tolol',
  'kontol',
  'memek',
  'ngentot',
  'jancok',
  'fuck',
  'shit'
];

const DEFAULT_WELCOME = 'Halo {name}, selamat datang di *{group}*! 👋';
const DEFAULT_GOODBYE = 'Selamat tinggal {name}, sampai jumpa lagi! 👋';

export function defaultGroupSettings() {
  return {
    antilink: false,
    antitoxic: false,
    antisticker: false,
    antidocument: false,
    antimedia: false,
    slowmode: { enabled: false, delay: 30, mode: 'all' },
    welcome: { enabled: false, text: DEFAULT_WELCOME },
    goodbye: { enabled: false, text: DEFAULT_GOODBYE },
    rules: '',
    toxicWords: [...DEFAULT_TOXIC_WORDS],
    warns: {},
    maxWarn: config.group?.maxWarn ?? 3,
    afk: {},
    antidelete: false,
    antiedit: false,
    notes: {},
    mutes: {},
    giveaway: null,
    absen: { date: '', users: {} },
    customCmds: {},
    gcTimer: null,
    // Keamanan grup (akszyn).
    antivirtex: false,
    antiraid: { enabled: false, maxJoins: 5, windowSec: 60 },
    captcha: { enabled: false, timeoutSec: 120 },
    filterKata: { enabled: false, words: [] },
    whitelistLink: { enabled: false, domains: [] },
    trusted: [],
    activity: {},
    captchaPending: {},
    theme: { description: '', previous: '' },
    gcSchedule: { enabled: false, openAt: '', closeAt: '' }
  };
}

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function getGroupSettings(jid) {
  const defaults = defaultGroupSettings();
  const saved = db.getGroup(jid) || {};
  return {
    ...defaults,
    ...saved,
    slowmode: { ...defaults.slowmode, ...(saved.slowmode || {}) },
    welcome: { ...defaults.welcome, ...(saved.welcome || {}) },
    goodbye: { ...defaults.goodbye, ...(saved.goodbye || {}) },
    toxicWords: Array.isArray(saved.toxicWords) ? saved.toxicWords : defaults.toxicWords,
    warns: isPlainObject(saved.warns) ? saved.warns : {},
    afk: isPlainObject(saved.afk) ? saved.afk : {},
    antidelete: Boolean(saved.antidelete),
    antiedit: Boolean(saved.antiedit),
    notes: isPlainObject(saved.notes) ? saved.notes : {},
    mutes: isPlainObject(saved.mutes) ? saved.mutes : {},
    giveaway: isPlainObject(saved.giveaway) ? saved.giveaway : null,
    absen: {
      date: typeof saved.absen?.date === 'string' ? saved.absen.date : '',
      users: isPlainObject(saved.absen?.users) ? saved.absen.users : {}
    },
    customCmds: isPlainObject(saved.customCmds) ? saved.customCmds : {},
    gcTimer: isPlainObject(saved.gcTimer) ? saved.gcTimer : null,
    antivirtex: Boolean(saved.antivirtex),
    antiraid: { ...defaults.antiraid, ...(isPlainObject(saved.antiraid) ? saved.antiraid : {}) },
    captcha: { ...defaults.captcha, ...(isPlainObject(saved.captcha) ? saved.captcha : {}) },
    filterKata: {
      ...defaults.filterKata,
      ...(isPlainObject(saved.filterKata) ? saved.filterKata : {}),
      words: Array.isArray(saved.filterKata?.words) ? saved.filterKata.words : []
    },
    whitelistLink: {
      ...defaults.whitelistLink,
      ...(isPlainObject(saved.whitelistLink) ? saved.whitelistLink : {}),
      domains: Array.isArray(saved.whitelistLink?.domains) ? saved.whitelistLink.domains : []
    },
    trusted: Array.isArray(saved.trusted) ? saved.trusted : [],
    activity: isPlainObject(saved.activity) ? saved.activity : {},
    captchaPending: isPlainObject(saved.captchaPending) ? saved.captchaPending : {},
    theme: { ...defaults.theme, ...(isPlainObject(saved.theme) ? saved.theme : {}) },
    gcSchedule: { ...defaults.gcSchedule, ...(isPlainObject(saved.gcSchedule) ? saved.gcSchedule : {}) }
  };
}

export function updateGroupSettings(jid, patch = {}) {
  const next = typeof patch === 'function' ? patch(getGroupSettings(jid)) : patch;
  return db.setGroup(jid, next);
}

// ---------- Peserta grup ----------
export function userPart(jid = '') {
  return String(jid || '').split('@')[0].split(':')[0];
}

export function digitsOf(jid = '') {
  return userPart(jid).replace(/\D/g, '');
}

/**
 * Normalisasi JID: buang suffix perangkat (:12) dan samakan @c.us ke @s.whatsapp.net.
 * Nomor polos dianggap JID telepon. Grup (@g.us) dan LID (@lid) dipertahankan.
 */
export function normalizeJid(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const [left, domainRaw] = raw.split('@');
  const user = left.split(':')[0];
  if (!user) return '';
  if (!domainRaw) return /^\d+$/.test(user) ? `${user}@s.whatsapp.net` : '';
  const domain = domainRaw.toLowerCase();
  if (domain === 'c.us') return `${user}@s.whatsapp.net`;
  return `${user}@${domain}`;
}

export function isGroupJid(jid = '') {
  return normalizeJid(jid).endsWith('@g.us');
}

export function participantCandidates(participant) {
  if (!participant) return [];
  if (typeof participant === 'string') return [participant];
  return [participant.id, participant.jid, participant.lid, participant.phoneNumber].filter(Boolean);
}

export function participantJid(participant) {
  if (!participant) return '';
  if (typeof participant === 'string') return participant;
  return participant.jid || participant.phoneNumber || participant.id || participant.lid || '';
}

export function isParticipantAdmin(participant) {
  if (!participant || typeof participant !== 'object') return false;
  return (
    participant.admin === 'admin' ||
    participant.admin === 'superadmin' ||
    participant.isAdmin === true ||
    participant.isSuperAdmin === true
  );
}

export function sameUser(a, b) {
  const na = normalizeJid(a);
  const nb = normalizeJid(b);
  if (!na || !nb) return false;
  // JID telepon hanya cocok dengan JID telepon; LID hanya cocok dengan LID.
  // Jangan bandingkan angka saja, karena LID dan nomor telepon bisa salah dianggap sama.
  return na === nb;
}

/**
 * Ubah daftar ID menjadi satu anggota grup yang terdaftar.
 * mentionJid dipakai untuk @mention dan kunci warning/AFK (utamakan nomor telepon),
 * actionJid dipakai untuk groupParticipantsUpdate (utamakan id peserta, bisa LID).
 */
export function resolveMember(participants = [], ids = []) {
  const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
  const participant = findParticipant(participants, list);
  if (!participant) return null;
  const candidates = participantCandidates(participant);
  const mentionJid = participant.jid || participant.phoneNumber || participant.id || participant.lid || candidates[0] || null;
  const actionJid = participant.id || participant.lid || participant.jid || participant.phoneNumber || candidates[0] || null;
  const key = userPart(mentionJid) || userPart(actionJid);
  return {
    participant,
    candidates,
    mentionJid,
    actionJid,
    key,
    isAdmin: isParticipantAdmin(participant)
  };
}

export function sameMember(a, b) {
  if (!a || !b) return false;
  if (a.participant && b.participant) return a.participant === b.participant;
  if (a.actionJid && b.actionJid && sameUser(a.actionJid, b.actionJid)) return true;
  return (a.candidates || []).some((x) => (b.candidates || []).some((y) => sameUser(x, y)));
}

/** Kumpulkan semua ID milik bot (nomor telepon dan LID, termasuk dari creds). */
export function collectBotIds(sock) {
  const ids = [
    sock?.user?.id,
    sock?.user?.lid,
    sock?.authState?.creds?.me?.id,
    sock?.authState?.creds?.me?.lid,
    sock?.creds?.me?.id,
    sock?.creds?.me?.lid
  ].filter(Boolean);
  return [...new Set(ids.map(normalizeJid).filter(Boolean))];
}

export function isBotIdentity(sock, ids = []) {
  const botIds = collectBotIds(sock);
  return (Array.isArray(ids) ? ids : [ids]).filter(Boolean).some((id) => botIds.some((botId) => sameUser(botId, id)));
}

export function findParticipant(participants = [], ids = []) {
  const wanted = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
  for (const participant of participants || []) {
    const candidates = participantCandidates(participant);
    if (candidates.some((candidate) => wanted.some((id) => sameUser(candidate, id)))) {
      return participant;
    }
  }
  return null;
}

export function isGroupAdmin(participants = [], ids = []) {
  const participant = findParticipant(participants, ids);
  return isParticipantAdmin(participant);
}

export function isBotGroupAdmin(participants = [], botIds = []) {
  return botIds.some((id) => {
    const botId = normalizeJid(id);
    if (!botId) return false;
    const member = resolveMember(participants, [botId]);
    return Boolean(member?.isAdmin);
  });
}

// ---------- Warning ----------
function warnKey(userJid) {
  const key = userPart(userJid);
  if (!key) return String(userJid || '');
  // Kunci warning selalu nomor pengguna (bukan digit LID) bila tersedia.
  return key;
}

export function addWarn(jid, userJid, reason = '') {
  const settings = getGroupSettings(jid);
  const key = warnKey(userJid);
  const current = settings.warns[key] || { count: 0, reasons: [] };
  const next = {
    count: current.count + 1,
    reasons: [...(current.reasons || []), String(reason || 'Tanpa alasan').slice(0, 200)].slice(-5),
    at: Date.now()
  };
  const warns = { ...settings.warns, [key]: next };
  updateGroupSettings(jid, { warns });
  return { count: next.count, max: settings.maxWarn, kick: next.count >= settings.maxWarn };
}

export function resetWarn(jid, userJid) {
  const settings = getGroupSettings(jid);
  const key = warnKey(userJid);
  if (!settings.warns[key]) return false;
  const warns = { ...settings.warns };
  delete warns[key];
  updateGroupSettings(jid, { warns });
  return true;
}

export function listWarns(jid) {
  return Object.entries(getGroupSettings(jid).warns || {})
    .map(([user, info]) => ({ user, count: Number(info?.count || 0), reasons: info?.reasons || [] }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);
}

export function warnCount(jid, userJid) {
  const settings = getGroupSettings(jid);
  const key = warnKey(userJid);
  return Number(settings.warns[key]?.count || 0);
}

// ---------- Filter ----------
export function containsLink(text = '') {
  const value = String(text || '');
  return /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/|[a-z0-9-]+\.(com|net|org|id|me|xyz|link|site|online|shop|store)(\/|\b))/i.test(
    value
  );
}

export function containsToxic(text = '', words = DEFAULT_TOXIC_WORDS) {
  const value = String(text || '').toLowerCase();
  return words.some((word) => {
    const clean = String(word || '').trim().toLowerCase();
    if (!clean) return false;
    return new RegExp(`(^|[^a-z0-9])${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(value);
  });
}

// ---------- Slowmode (state di memori) ----------
const slowmodeLast = new Map();

export function checkSlowmode({ jid, userId, isCommand = false, isAdmin = false }) {
  if (isAdmin) return null;
  const settings = getGroupSettings(jid);
  const sm = settings.slowmode;
  if (!sm?.enabled) return null;
  const mode = sm.mode === 'onlycommand' ? 'onlycommand' : 'all';
  if (mode === 'onlycommand' && !isCommand) return null;

  const delay = Math.max(1, Number(sm.delay) || 30);
  const key = `${jid}:${normalizeJid(userId) || userPart(userId)}`;
  const now = Date.now();
  const last = slowmodeLast.get(key) || 0;
  const elapsed = (now - last) / 1000;
  if (last && elapsed < delay) {
    return { remaining: Math.ceil(delay - elapsed), mode };
  }
  slowmodeLast.set(key, now);
  if (slowmodeLast.size > 5000) {
    for (const [entryKey, at] of slowmodeLast.entries()) {
      if (now - at > 10 * 60 * 1000) slowmodeLast.delete(entryKey);
    }
  }
  return null;
}

// ---------- AFK ----------
export function setAfk(jid, userJid, reason = '') {
  const settings = getGroupSettings(jid);
  const key = digitsOf(userJid) || userPart(userJid);
  const afk = {
    ...settings.afk,
    [key]: { reason: String(reason || 'Tidak ada alasan').slice(0, 150), at: Date.now() }
  };
  updateGroupSettings(jid, { afk });
}

export function getAfk(jid, userJid) {
  const settings = getGroupSettings(jid);
  const key = digitsOf(userJid) || userPart(userJid);
  return settings.afk?.[key] || null;
}

export function clearAfk(jid, userJid) {
  const settings = getGroupSettings(jid);
  const key = digitsOf(userJid) || userPart(userJid);
  if (!settings.afk?.[key]) return null;
  const afk = { ...settings.afk };
  const previous = afk[key];
  delete afk[key];
  updateGroupSettings(jid, { afk });
  return previous;
}

export function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Prefix perintah grup. Perintah grup menerima salah satu prefix ini,
 * ditambah prefix bot (config.bot.prefix) dan '/'.
 */
export const GROUP_PREFIXES = ['.', '*', '?', '!', '$', '#'];

export function groupCommandPrefixes(prefix = config.bot.prefix || '!') {
  return [...new Set([prefix || '!', '/', ...GROUP_PREFIXES].filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );
}

export function hasGroupCommandPrefix(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return false;
  return groupCommandPrefixes().some((prefix) => raw.startsWith(prefix));
}

/**
 * Uraikan perintah grup memakai prefix bot, '/', atau prefix grup . * ? ! $ #.
 * Mengembalikan { cmd, rest, args } atau null bila teks bukan perintah.
 */
export function parseGroupCommand(text, prefix = config.bot.prefix || '!') {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const alternatives = groupCommandPrefixes(prefix).map(escapeRegex).join('|');
  const pattern = new RegExp(`^(?:${alternatives})([a-z0-9]+)(?:\\s+([\\s\\S]*))?$`, 'i');
  const match = raw.match(pattern);
  if (!match) return null;
  const rest = (match[2] || '').trim();
  return {
    cmd: match[1].toLowerCase(),
    rest,
    args: rest ? rest.split(/\s+/).filter(Boolean) : []
  };
}

// ---------- Catatan grup ----------
export const MAX_GROUP_NOTES = 50;

/** Nama catatan hanya boleh huruf kecil, angka, _ dan -, maksimal 20 karakter. */
export function noteNameOf(name = '') {
  const clean = String(name || '').trim().toLowerCase();
  return /^[a-z0-9_-]{1,20}$/.test(clean) ? clean : '';
}

export function addGroupNote(jid, name, content) {
  const key = noteNameOf(name);
  const text = String(content || '').trim().slice(0, 1000);
  if (!key || !text) return { ok: false, reason: 'invalid' };
  const notes = { ...getGroupSettings(jid).notes };
  if (!(key in notes) && Object.keys(notes).length >= MAX_GROUP_NOTES) {
    return { ok: false, reason: 'limit' };
  }
  notes[key] = text;
  updateGroupSettings(jid, { notes });
  return { ok: true, key };
}

export function deleteGroupNote(jid, name) {
  const key = noteNameOf(name);
  if (!key) return false;
  const notes = { ...getGroupSettings(jid).notes };
  if (!(key in notes)) return false;
  delete notes[key];
  updateGroupSettings(jid, { notes });
  return true;
}

export function getGroupNote(jid, name) {
  const key = noteNameOf(name);
  if (!key) return null;
  return getGroupSettings(jid).notes[key] || null;
}

export function listGroupNotes(jid) {
  return Object.entries(getGroupSettings(jid).notes)
    .map(([name, text]) => ({ name, text: String(text || '') }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- Mute member ----------
function muteKey(userJid = '') {
  return digitsOf(userJid) || userPart(userJid);
}

export function setGroupMute(jid, userJid, until, by = '') {
  const key = muteKey(userJid);
  if (!key) return null;
  const now = Date.now();
  const settings = getGroupSettings(jid);
  const mutes = {};
  for (const [entryKey, entry] of Object.entries(settings.mutes)) {
    if (Number(entry?.until) > now) mutes[entryKey] = entry;
  }
  const entry = { until: Number(until), by: String(by || '') };
  mutes[key] = entry;
  updateGroupSettings(jid, { mutes });
  return entry;
}

export function getGroupMute(jid, userJid, now = Date.now()) {
  const key = muteKey(userJid);
  if (!key) return null;
  const settings = getGroupSettings(jid);
  const entry = settings.mutes[key];
  if (!entry) return null;
  if (Number(entry.until) <= now) {
    const mutes = { ...settings.mutes };
    delete mutes[key];
    updateGroupSettings(jid, { mutes });
    return null;
  }
  return { user: key, until: Number(entry.until), by: entry.by || '' };
}

export function removeGroupMute(jid, userJid) {
  const key = muteKey(userJid);
  if (!key) return false;
  const settings = getGroupSettings(jid);
  if (!settings.mutes[key]) return false;
  const mutes = { ...settings.mutes };
  delete mutes[key];
  updateGroupSettings(jid, { mutes });
  return true;
}

export function listGroupMutes(jid, now = Date.now()) {
  const settings = getGroupSettings(jid);
  const active = [];
  const kept = {};
  for (const [key, entry] of Object.entries(settings.mutes)) {
    if (Number(entry?.until) > now) {
      kept[key] = entry;
      active.push({ user: key, until: Number(entry.until), by: entry.by || '' });
    }
  }
  if (Object.keys(kept).length !== Object.keys(settings.mutes).length) {
    updateGroupSettings(jid, { mutes: kept });
  }
  return active.sort((a, b) => a.until - b.until);
}

// ---------- Durasi & tanggal ----------
/** Uraikan durasi singkat: 30s, 10m, 2h (jam), 1d (hari). Mengembalikan milidetik atau null. */
export function parseDurationMs(value = '') {
  const match = String(value || '')
    .trim()
    .toLowerCase()
    .match(/^(\d{1,6})\s*(s|m|menit|h|jam|j|d|hari)?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2] || 's';
  const multipliers = {
    s: 1000,
    m: 60_000,
    menit: 60_000,
    h: 3_600_000,
    jam: 3_600_000,
    j: 3_600_000,
    d: 86_400_000,
    hari: 86_400_000
  };
  return amount * (multipliers[unit] || 1000);
}

/** Tanggal hari ini di zona WIB dalam format YYYY-MM-DD. */
export function wibDateKey(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(now));
}

// ---------- Cache pesan grup (antidelete/antiedit) ----------
const recentGroupMessages = new Map();

export function rememberGroupMessage(jid, id, entry = {}) {
  if (!jid || !id) return;
  const now = Date.now();
  recentGroupMessages.set(`${jid}:${id}`, { ...entry, at: now });
  if (recentGroupMessages.size > 1000) {
    for (const [key, value] of recentGroupMessages) {
      if (now - value.at > 30 * 60 * 1000) recentGroupMessages.delete(key);
    }
    while (recentGroupMessages.size > 1000) {
      recentGroupMessages.delete(recentGroupMessages.keys().next().value);
    }
  }
}

export function findGroupMessage(jid, id) {
  if (!jid || !id) return null;
  return recentGroupMessages.get(`${jid}:${id}`) || null;
}

export function clearGroupCache() {
  slowmodeLast.clear();
  recentGroupMessages.clear();
}
