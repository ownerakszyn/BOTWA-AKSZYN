/**
 * Logika keamanan grup (akszyn): antivirtex, antiraid, captcha, filterkata,
 * whitelistlink, trusted, aktivitas member, jadwal buka/tutup berulang.
 * Semua setelan per grup disimpan lewat groupStore (database JSON).
 */
import db from '../db.js';
import { currentScope } from './scope.js';
import {
  collectBotIds,
  digitsOf,
  getGroupSettings,
  isBotGroupAdmin,
  isParticipantAdmin,
  participantJid,
  resolveMember,
  updateGroupSettings,
  userPart,
  wibDateKey
} from './groupStore.js';

export const VIRTEX_LIMITS = { maxChars: 4000, maxLines: 80, maxMentions: 20 };
export const CAPTCHA_ATTEMPTS = 3;
export const ACTIVITY_RETENTION_DAYS = 30;
export const KICK_INACTIVE_MIN_DAYS = 3;
export const KICK_INACTIVE_MAX_DAYS = 90;
export const MAX_FILTER_WORDS = 100;
export const MAX_WHITELIST_DOMAINS = 100;
export const MAX_TRUSTED = 100;

export function memberKey(jid = '') {
  return digitsOf(jid) || userPart(jid);
}

export function isTrusted(settings, ids = []) {
  const list = Array.isArray(settings?.trusted) ? settings.trusted : [];
  if (!list.length) return false;
  const keys = ids.filter(Boolean).map(memberKey).filter(Boolean);
  return keys.some((key) => list.includes(key));
}

// ---------- Antivirtex ----------
export function isVirtexMessage({ text = '', mentionedCount = 0 } = {}) {
  const value = String(text || '');
  if (value.length > VIRTEX_LIMITS.maxChars) return true;
  if ((value.match(/\n/g) || []).length > VIRTEX_LIMITS.maxLines) return true;
  if (Number(mentionedCount) > VIRTEX_LIMITS.maxMentions) return true;
  if (/(.)\1{200,}/.test(value)) return true;
  return false;
}

// ---------- Antiraid (jendela join di memori) ----------
const joinWindows = new Map();

export function trackJoin(jid, count = 1, windowSec = 60, now = Date.now()) {
  const windowMs = Math.max(10, Math.min(600, Number(windowSec) || 60)) * 1000;
  const recent = (joinWindows.get(jid) || []).filter((at) => now - at < windowMs);
  for (let i = 0; i < Math.max(0, Number(count) || 0); i += 1) recent.push(now);
  joinWindows.set(jid, recent);
  if (joinWindows.size > 2000) {
    for (const [key, times] of joinWindows.entries()) {
      if (!times.length || now - times[times.length - 1] > 10 * 60 * 1000) joinWindows.delete(key);
    }
  }
  return recent.length;
}

export function resetJoinWindows() {
  joinWindows.clear();
}

// ---------- Captcha ----------
function makeChallenge() {
  const a = 1 + Math.floor(Math.random() * 9);
  const b = 1 + Math.floor(Math.random() * 9);
  if (Math.random() < 0.5) {
    return { question: `${a} + ${b} = ?`, answer: String(a + b) };
  }
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return { question: `${high} - ${low} = ?`, answer: String(high - low) };
}

export function createCaptcha(jid, { mentionJid, actionJid, timeoutSec = 120, now = Date.now() } = {}) {
  const key = memberKey(mentionJid) || memberKey(actionJid);
  if (!key) return null;
  const settings = getGroupSettings(jid);
  const { question, answer } = makeChallenge();
  const sec = Math.min(600, Math.max(60, Number(timeoutSec) || 120));
  const pending = { ...settings.captchaPending };
  pending[key] = {
    mentionJid: mentionJid || actionJid,
    actionJid: actionJid || mentionJid,
    question,
    answer,
    attempts: 0,
    createdAt: now,
    expiresAt: now + sec * 1000
  };
  updateGroupSettings(jid, { captchaPending: pending });
  return { key, question, answer, timeoutSec: sec };
}

export function verifyCaptchaAnswer(jid, key, raw, now = Date.now()) {
  const settings = getGroupSettings(jid);
  const pending = settings.captchaPending?.[key];
  if (!pending) return { status: 'notfound' };
  const all = { ...settings.captchaPending };

  if (Number(pending.expiresAt) <= now) {
    delete all[key];
    updateGroupSettings(jid, { captchaPending: all });
    return { status: 'expired', pending };
  }

  const answer = String(raw ?? '').trim().replace(/[^\d-]/g, '');
  if (answer && answer === String(pending.answer)) {
    delete all[key];
    updateGroupSettings(jid, { captchaPending: all });
    return { status: 'ok', pending };
  }

  const attempts = Number(pending.attempts || 0) + 1;
  if (attempts >= CAPTCHA_ATTEMPTS) {
    delete all[key];
    updateGroupSettings(jid, { captchaPending: all });
    return { status: 'failed', attempts, pending };
  }
  all[key] = { ...pending, attempts };
  updateGroupSettings(jid, { captchaPending: all });
  return { status: 'wrong', attempts, pending, remaining: CAPTCHA_ATTEMPTS - attempts };
}

export async function sweepExpiredCaptchas(sock, { now = Date.now(), logger } = {}) {
  const groups = db.listGroups() || {};
  let handled = 0;
  for (const [jid, record] of Object.entries(groups)) {
    const pending = record?.captchaPending;
    if (!pending || typeof pending !== 'object') continue;
    const expiredKeys = Object.entries(pending)
      .filter(([, entry]) => Number(entry?.expiresAt) <= now)
      .map(([key]) => key);
    if (!expiredKeys.length) continue;

    const settings = getGroupSettings(jid);
    let botAdmin = false;
    if (sock) {
      try {
        const meta = await sock.groupMetadata(jid);
        botAdmin = isBotGroupAdmin(meta?.participants || [], collectBotIds(sock));
      } catch {
        botAdmin = false;
      }
    }
    const next = { ...settings.captchaPending };
    for (const key of expiredKeys) {
      const entry = next[key];
      delete next[key];
      if (!entry) continue;
      handled += 1;
      const mention = entry.mentionJid || entry.actionJid;
      if (!sock) continue;
      if (botAdmin && entry.actionJid) {
        try {
          await sock.groupParticipantsUpdate(jid, [entry.actionJid], 'remove');
          await sock
            .sendMessage(jid, {
              text: `⏱️ @${userPart(mention)} tidak menyelesaikan captcha dan dikeluarkan.`,
              mentions: [mention]
            })
            .catch(() => null);
        } catch (error) {
          logger?.warn?.({ error: error.message, jid }, 'akszyn: gagal kick captcha kedaluwarsa');
        }
      } else {
        await sock
          .sendMessage(jid, {
            text: `⏱️ Waktu captcha @${userPart(mention)} habis. Bot bukan admin, jadi tidak bisa kick.`,
            mentions: [mention]
          })
          .catch(() => null);
      }
    }
    updateGroupSettings(jid, { captchaPending: next });
  }
  return handled;
}

// ---------- Aktivitas member ----------
function lastDateKeys(days, now = Date.now()) {
  const keys = [];
  const total = Math.max(1, Math.min(90, Number(days) || 7));
  for (let i = 0; i < total; i += 1) keys.push(wibDateKey(now - i * 86_400_000));
  return keys;
}

export function recordActivity(jid, key, { now = Date.now() } = {}) {
  if (!key) return;
  const settings = getGroupSettings(jid);
  const date = wibDateKey(now);
  const activity = { ...settings.activity };
  const day = { ...(activity[date] || {}) };
  day[key] = Number(day[key] || 0) + 1;
  activity[date] = day;
  const cutoff = wibDateKey(now - ACTIVITY_RETENTION_DAYS * 86_400_000);
  for (const dateKey of Object.keys(activity)) {
    if (dateKey < cutoff) delete activity[dateKey];
  }
  updateGroupSettings(jid, { activity });
}

export function activitySummary(jid, days = 7, now = Date.now()) {
  const settings = getGroupSettings(jid);
  const dateKeys = lastDateKeys(days, now);
  const perUser = {};
  let total = 0;
  for (const date of dateKeys) {
    for (const [key, count] of Object.entries(settings.activity?.[date] || {})) {
      const value = Number(count) || 0;
      if (value <= 0) continue;
      perUser[key] = (perUser[key] || 0) + value;
      total += value;
    }
  }
  const top = Object.entries(perUser)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count);
  return { total, activeUsers: top.length, perUser, top, dateKeys };
}

export function inactiveMembers(jid, participants = [], days = 7, now = Date.now()) {
  const settings = getGroupSettings(jid);
  const summary = activitySummary(jid, days, now);
  const result = [];
  for (const participant of participants || []) {
    if (isParticipantAdmin(participant)) continue;
    const raw = participantJid(participant);
    if (!raw) continue;
    const member = resolveMember([participant], [raw]);
    const mentionJid = member?.mentionJid || raw;
    const actionJid = member?.actionJid || raw;
    const key = memberKey(mentionJid);
    if (!key || summary.perUser[key]) continue;
    if (isTrusted(settings, [mentionJid, actionJid, raw])) continue;
    result.push({ key, mentionJid, actionJid });
  }
  return result;
}

// ---------- Whitelist link ----------
const LINK_REGEX =
  /(?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|id|me|xyz|link|site|online|shop|store)\b(?:\/[^\s<>"']*)?/gi;

export function normalizeDomain(value = '') {
  let raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  raw = raw.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '');
  raw = raw.split(/[/:?#]/)[0];
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(raw)) return '';
  return raw.slice(0, 100);
}

export function extractLinkHosts(text = '') {
  const matches = String(text || '').match(LINK_REGEX) || [];
  const hosts = [];
  for (const match of matches) {
    const host = normalizeDomain(match);
    if (host) hosts.push(host);
  }
  return hosts;
}

export function findDisallowedLink(text = '', domains = []) {
  const allow = (Array.isArray(domains) ? domains : []).map(normalizeDomain).filter(Boolean);
  const matches = String(text || '').match(LINK_REGEX) || [];
  for (const match of matches) {
    const host = normalizeDomain(match);
    if (!host) continue;
    const allowed = allow.some((domain) => host === domain || host.endsWith(`.${domain}`));
    if (!allowed) return { host, raw: match };
  }
  return null;
}

// ---------- Jadwal buka/tutup berulang (WIB) ----------
const DAY_MS = 86_400_000;
const scheduleTimers = new Map();
let sockProvider = () => null;

export function setSecuritySockProvider(provider) {
  sockProvider = typeof provider === 'function' ? provider : () => null;
}

export function normalizeClock(value = '') {
  const match = String(value || '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return '';
  return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
}

export function nextScheduleTime(schedule, now = Date.now()) {
  if (!schedule?.enabled) return null;
  const occurrences = [];
  for (const [action, field] of [['open', 'openAt'], ['close', 'closeAt']]) {
    const value = normalizeClock(schedule[field]);
    if (!value) continue;
    const [hour, minute] = value.split(':').map(Number);
    const base = new Date(now);
    // WIB = UTC+7, jadi jam WIB dikurangi 7 untuk UTC.
    let at = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour - 7, minute, 0, 0);
    if (at <= now) at += DAY_MS;
    occurrences.push({ action, at });
  }
  occurrences.sort((a, b) => a.at - b.at);
  return occurrences[0] || null;
}

function clearScheduleTimer(jid) {
  const timer = scheduleTimers.get(jid);
  if (timer) clearTimeout(timer);
  scheduleTimers.delete(jid);
}

async function applyScheduleAction(jid, action) {
  const sock = currentScope()?.getSock?.() || sockProvider();
  if (!sock || typeof sock.groupSettingUpdate !== 'function') return false;
  try {
    await sock.groupSettingUpdate(jid, action === 'open' ? 'not_announcement' : 'announcement');
    await sock
      .sendMessage(jid, {
        text: action === 'open' ? '🔓 Grup dibuka otomatis (jadwalgc).' : '🔒 Grup ditutup otomatis (jadwalgc).'
      })
      .catch(() => null);
    return true;
  } catch (error) {
    console.warn(`[jadwalgc] Gagal ubah pengaturan grup ${jid}: ${error.message}`);
    return false;
  }
}

export function rescheduleGroupSchedule(jid) {
  clearScheduleTimer(jid);
  const settings = getGroupSettings(jid);
  if (!settings.gcSchedule?.enabled) return null;
  const next = nextScheduleTime(settings.gcSchedule, Date.now());
  if (!next) return null;
  const delay = Math.max(0, Math.min(next.at - Date.now(), DAY_MS));
  const timer = setTimeout(async () => {
    scheduleTimers.delete(jid);
    await applyScheduleAction(jid, next.action);
    rescheduleGroupSchedule(jid);
  }, delay);
  timer.unref?.();
  scheduleTimers.set(jid, timer);
  return next;
}

export function clearGroupSchedule(jid) {
  clearScheduleTimer(jid);
}

export function restoreGroupSchedules() {
  const groups = db.listGroups() || {};
  for (const jid of Object.keys(groups)) rescheduleGroupSchedule(jid);
}

export function pendingScheduleCount() {
  return scheduleTimers.size;
}
