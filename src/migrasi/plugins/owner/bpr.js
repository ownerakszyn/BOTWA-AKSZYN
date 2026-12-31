import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { generateMessageIDV2, prepareWAMessageMedia } from "../../compat/vendor/baileys.js";
import te from "../../compat/lib/error.js";
import sPR from "../../compat/spr.js";

const pluginConfig = {
  name: "bpr",
  alias: ["batchrelay", "batchprivate"],
  category: "owner",
  description: "Kirim pesan private di dalam grup lewat sBPR v2 (hanya target yang bisa membaca)",
  usage: ".bpr help",
  example: ".bpr tag rahasia",
  isOwner: true,
  isPremium: false,
  isGroup: true,
  isPrivate: false,
  cooldown: 0,
  energi: 0,
  isEnabled: true,
};

const ENCRYPTION_TIMEOUT = 30000;
const DEFAULT_PLACEHOLDER = "pesan rahasia";
const USE_PLACEHOLDER = () => global.bprPlaceholder === true; // default mati: member lain tidak melihat apa pun
const SEND_DELAY = 350;
const SEND_CONCURRENCY = 1;
const IMAGE_CONCURRENCY = 4;
const IMAGE_FETCH_TIMEOUT = 15000;
const MAX_IMAGE_SIZE = 3 * 1024 * 1024;
const RANDOM_IMAGE_PATTERN = "https://picsum.photos/seed/{seed}/400/400";
const DB_DIR = "./library/database";

// =====================================================================
// HELPER DASAR
// =====================================================================

const normalizeJid = (jid = "") => jid ? jid.split(":")[0].split("@")[0] : "";
const extractPhoneNumber = (jid) => String(jid || "").split("@")[0].split(":")[0].replace(/[^0-9]/g, "");
const isValidJid = (jid) => typeof jid === "string" && (jid.includes("@s.whatsapp.net") || jid.includes("@lid") || jid.includes("@g.us"));
const isLidJid = (jid) => String(jid || "").includes("@lid");

function toPnJid(jid) {
  const phone = extractPhoneNumber(jid);
  return (phone && phone.length >= 8) ? phone + "@s.whatsapp.net" : null;
}

// =====================================================================
// DATABASE HELPERS
// =====================================================================

function safeReadJSON(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath));
  } catch {
    return fallback;
  }
}

function getWIBTime() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 7 * 60 * 60000);
}

function getUserMaxLimit(jid) {
  const rolesPath = path.join(DB_DIR, "roles_db.json");
  let roles = { partner: [], admin: [], ownerpanel: [], adminpanel: [] };
  if (fs.existsSync(rolesPath)) {
    try { roles = JSON.parse(fs.readFileSync(rolesPath)); } catch {}
  }
  const matchPhone = (list) => Array.isArray(list) && list.some(x => extractPhoneNumber(x) === extractPhoneNumber(jid));
  if (matchPhone(roles.partner) || matchPhone(roles.admin) || matchPhone(roles.ownerpanel) || matchPhone(roles.adminpanel)) {
    return 999999;
  }
  const config = safeReadJSON(path.join(DB_DIR, "limit_config.json"), { defaultLimit: 15, users: {} });
  let maxLimit = global.limitHarian || 15;
  for (const [k, v] of Object.entries(config.users || {})) {
    if (extractPhoneNumber(k) === extractPhoneNumber(jid)) { maxLimit = v; break; }
  }
  return maxLimit;
}

// =====================================================================
// USER DATA
// =====================================================================

function getRoleData(jid) {
  const targetPhone = extractPhoneNumber(jid);
  const ownerList = [global.owner + "@s.whatsapp.net", ...(global.owners || [])].filter(Boolean);
  const isOwner = ownerList.some(o => extractPhoneNumber(o) === targetPhone);

  const roles = safeReadJSON(path.join(DB_DIR, "roles_db.json"), { partner: [], admin: [], ownerpanel: [], adminpanel: [] });
  const resellers = safeReadJSON(path.join(DB_DIR, "reseller.json"), []);
  const premDB = safeReadJSON(path.join(DB_DIR, "premium.json"), []);
  const now = Date.now();

  const matchPhone = (list) => Array.isArray(list) && list.some(x => extractPhoneNumber(x) === targetPhone);

  const isPartner = matchPhone(roles.partner);
  const isAdmin = matchPhone(roles.admin);
  const isOwnerPanel = matchPhone(roles.ownerpanel);
  const isAdminPanel = matchPhone(roles.adminpanel);
  const isReseller = matchPhone(resellers);
  const premEntry = Array.isArray(premDB) ? premDB.find(u => extractPhoneNumber(u.jid) === targetPhone && u.expired > now) : null;

  let role = "member";
  if (isOwner) role = "owner";
  else if (isPartner) role = "partner";
  else if (isAdmin) role = "admin bot";
  else if (isOwnerPanel) role = "owner panel";
  else if (isAdminPanel) role = "admin panel";
  else if (isReseller) role = "reseller";
  else if (premEntry) role = "premium";

  return { role, isOwner, isPartner, isAdmin, isOwnerPanel, isAdminPanel, isReseller, premEntry };
}

function getLevelData(jid, m) {
  const levelDB = safeReadJSON(path.join(DB_DIR, "level.json"), {});
  if (!m.isGroup) return {};
  const groupData = levelDB[m.chat] || {};
  const targetPhone = extractPhoneNumber(jid);
  for (const [k, v] of Object.entries(groupData)) {
    if (extractPhoneNumber(k) === targetPhone) return v || {};
  }
  return {};
}

function findEntryByPhone(arr, jid) {
  if (!Array.isArray(arr)) return null;
  const phone = extractPhoneNumber(jid);
  return arr.find(u => extractPhoneNumber(u.jid || "") === phone) || null;
}

// =====================================================================
// ENGINE sBPR v2
// =====================================================================

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

function newMessageId(sock) {
  try {
    const userId = sock?.user?.id || sock?.authState?.creds?.me?.id;
    if (!userId) throw new Error("user id tidak ada");
    return generateMessageIDV2(userId);
  } catch {
    return crypto.randomBytes(16).toString("hex").toUpperCase();
  }
}

function uniqueJids(list = []) {
  return [...new Set((list || []).filter((j) => isValidJid(j) && !j.includes("@g.us")))];
}

async function resolveParticipantPn(sock, participant) {
  if (!participant) return null;
  if (participant.phoneNumber && !isLidJid(participant.phoneNumber)) {
    const pn = toPnJid(participant.phoneNumber);
    if (pn) return pn;
  }
  if (participant.id && !isLidJid(participant.id)) {
    const pn = toPnJid(participant.id);
    if (pn) return pn;
  }
  try {
    const pn = await sock.signalRepository?.lidMapping?.getPNForLID(participant.id);
    if (pn && !isLidJid(pn)) {
      const converted = toPnJid(pn);
      if (converted) return converted;
    }
  } catch {}
  return null;
}

// Kirim pesan yang hanya bisa didekripsi oleh `targets` (mode include di sPR).
// jobs = [{ targets: [jid...], message }]  -> satu pesan grup per job.
// Member lain tidak menerima sender key, jadi pesannya tidak tampil sama sekali.
// Kalau `placeholder` diisi, satu pesan biasa (terlihat semua orang) dikirim dulu.
async function sendHidden(sock, groupJid, jobs = [], opts = {}) {
  const { placeholder = null, mentions = [] } = opts;

  if (!String(groupJid || "").endsWith("@g.us")) throw new Error("JID grup tidak valid");
  const valid = jobs
    .map((j) => ({ targets: uniqueJids(j?.targets), message: j?.message }))
    .filter((j) => j.targets.length && j.message);
  if (!valid.length) throw new Error("tidak ada target valid");

  if (placeholder) {
    await sock.sendMessage(groupJid, { text: placeholder, mentions });
  }

  let sent = 0;
  let failed = 0;
  await mapLimit(valid, SEND_CONCURRENCY, async (job, i) => {
    try {
      await sPR(sock, groupJid, job.message, {
        messageId: newMessageId(sock),
        mode: "include",
        target: job.targets,
        useCachedGroupMetadata: true,
      });
      sent++;
    } catch (e) {
      failed++;
      console.warn("[bpr] sPR gagal untuk " + job.targets[0] + ": " + e.message);
    }
    if (i < valid.length - 1) await sleep(SEND_DELAY);
  });

  if (!sent) throw new Error("gagal kirim semua pesan");
  return { sent, failed };
}

// DM biasa (dipakai .bpr single)
async function sendPrivateMessage(sock, targetJid, message) {
  if (!isValidJid(targetJid)) throw new Error("JID tidak valid: " + targetJid);
  await sock.relayMessage(targetJid, message, { messageId: newMessageId(sock) });
}

// =====================================================================
// IMAGE HANDLING & INFO BUILDER
// =====================================================================

function getRandomImageUrl(seed) {
  const safeSeed = String(seed || Date.now()).replace(/[^0-9]/g, "") || String(Date.now());
  return RANDOM_IMAGE_PATTERN.replace("{seed}", safeSeed);
}

async function downloadImageBuffer(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_IMAGE_SIZE) return null;
    return buf;
  } catch {
    return null;
  }
}

async function prepareImageMessageBuilder(sock, imageBuffer, caption, mentions = []) {
  if (!sock?.waUploadToServer) return null;
  try {
    const media = await prepareWAMessageMedia({ image: imageBuffer }, { upload: sock.waUploadToServer });
    if (!media?.imageMessage) return null;
    const imageMessage = { ...media.imageMessage };
    if (caption) imageMessage.caption = caption;
    if (mentions.length) imageMessage.contextInfo = { ...(imageMessage.contextInfo || {}), mentionedJid: mentions };
    return imageMessage;
  } catch (e) {
    return null;
  }
}

async function buildUserInfoForJid(sock, m, jid) {
  const today = getWIBTime().toISOString().split("T")[0];
  const targetPhone = extractPhoneNumber(jid);
  const roleData = getRoleData(jid);
  const premEntry = roleData.premEntry;

  const userDB = safeReadJSON(path.join(DB_DIR, "user.json"), []);
  const isRegistered = !!findEntryByPhone(userDB, jid);
  const levelData = getLevelData(jid, m);
  const maxLimit = getUserMaxLimit(jid);
  const usageDB = safeReadJSON(path.join(DB_DIR, "limit_usage.json"), []);
  
  let usedLimit = 0;
  if (Array.isArray(usageDB)) {
    const found = usageDB.find(v => extractPhoneNumber(v.jid) === targetPhone && v.date === today);
    usedLimit = Number(found?.count || 0);
  }

  const unlimited = roleData.isOwner || roleData.isPartner || roleData.isAdmin || roleData.isOwnerPanel || roleData.isAdminPanel || !!premEntry;
  const level = Number(levelData.level || 0);
  const exp = Number(levelData.xp || 0);

  const displayPhone = targetPhone && targetPhone.length >= 8 ? "+" + targetPhone : "-";
  const nameTag = targetPhone && targetPhone.length >= 8 ? "@" + targetPhone : "-";

  const lines = [
    `Nomor   : ${displayPhone}`,
    `Nama    : ${nameTag}`,
    `Level   : ${level}`,
    `Exp     : ${exp}`,
    `Limit   : ${unlimited ? "unlimited" : `${usedLimit} /${maxLimit}`}`,
    `Role    : ${roleData.role}`,
    `Premium : ${premEntry ? "Ya" : "Tidak"}`,
    `Daftar  : ${isRegistered ? "Sudah" : "Belum"}`
  ];

  return { jid, caption: lines.join("\n"), phone: targetPhone };
}

async function buildUserImageMessage(sock, m, jid) {
  const info = await buildUserInfoForJid(sock, m, jid);
  let profileUrl = null;
  try {
    profileUrl = await sock.profilePictureUrl(jid, "image");
  } catch {}

  const finalUrl = profileUrl || getRandomImageUrl(info.phone);
  const imageBuffer = await downloadImageBuffer(finalUrl);
  if (!imageBuffer) return null;

  let caption = info.caption;
  if (!profileUrl) caption += "\n\nCatatan : Foto profil tidak tersedia, ini avatar random.";

  const mentionPn = info.phone && info.phone.length >= 8 ? info.phone + "@s.whatsapp.net" : null;
  const imageMessage = await prepareImageMessageBuilder(sock, imageBuffer, caption, mentionPn ? [mentionPn] : []);
  
  if (!imageMessage) return null;
  return { jid, message: { imageMessage }, usedFallback: !profileUrl };
}

// =====================================================================
// PARSING HELPERS
// =====================================================================

function getContextInfo(m) {
  return m?.message?.extendedTextMessage?.contextInfo || m?.msg?.contextInfo || m?.message?.imageMessage?.contextInfo || {};
}

function getReplyTarget(m) {
  const ctx = getContextInfo(m);
  const candidates = [ctx?.participant, m?.quoted?.sender, m?.quoted?.participant, m?.quoted?.key?.participant];
  for (const c of candidates) {
    if (c && typeof c === "string" && isValidJid(c) && !c.includes("@g.us") && c !== m?.sender) return c;
  }
  return null;
}

function normalizeTarget(input, mentions = []) {
  const str = String(input || "").trim();
  if (!str) return null;
  if (str.includes("@")) return extractPhoneNumber(str) ? extractPhoneNumber(str) + "@s.whatsapp.net" : null;
  const phone = str.replace(/[^0-9]/g, "");
  if (!phone) return null;
  for (const jid of mentions) {
    if (extractPhoneNumber(jid) === phone) return jid;
  }
  return phone + "@s.whatsapp.net";
}

function parseTwoColumn(text, mentions = []) {
  if (!text) return [];
  const entries = [];
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const comma = trimmed.indexOf(",");
    if (comma < 0) continue;
    const jid = normalizeTarget(trimmed.slice(0, comma), mentions);
    const message = trimmed.slice(comma + 1).trim();
    if (jid && message) entries.push({ target: jid, text: message });
  }
  return entries;
}

// Placeholder + tag. JID LID di-resolve ke nomor dulu supaya tag tidak berisi angka LID.
async function buildPlaceholderWithTags(sock, basePlaceholder, targetJids = []) {
  const mentions = new Set();
  for (const jid of uniqueJids(targetJids)) {
    let pn = null;
    if (isLidJid(jid)) {
      try {
        const r = await sock.signalRepository?.lidMapping?.getPNForLID(jid);
        if (r && !isLidJid(r)) pn = toPnJid(r);
      } catch {}
    } else {
      pn = toPnJid(jid);
    }
    mentions.add(pn || jid);
  }
  const list = [...mentions];
  if (!list.length) return { text: basePlaceholder, mentions: [] };
  const tags = list.map((j) => "@" + j.split("@")[0].split(":")[0]).join(" ");
  return { text: basePlaceholder + "\n\n" + tags, mentions: list };
}

function isSelfParticipant(sock, p) {
  const me = sock?.authState?.creds?.me || {};
  const mine = [me.id, me.lid, sock?.user?.id, sock?.user?.lid].map(extractPhoneNumber).filter(Boolean);
  const cand = [p.id, p.jid, p.lid, p.phoneNumber].map(extractPhoneNumber).filter(Boolean);
  return cand.some((c) => mine.includes(c));
}

// =====================================================================
// HANDLER
// =====================================================================

const HELP =
  `*BPR - Batch Private Relay (sBPR v2)*\n\n` +
  `Target melihat pesan asli, member lain tidak bisa membacanya.\n` +
  `Placeholder mati secara default (aktifkan: global.bprPlaceholder = true).\n\n` +
  `*Kirim ke target*\n` +
  `.bpr @user <msg>  (shortcut tag)\n` +
  `.bpr tag @user <msg>\n` +
  `.bpr reply <msg>  (reply target)\n` +
  `.bpr nomor <p1,p2> <msg>\n` +
  `.bpr two  (reply/isi 2 kolom: nomor, pesan)\n` +
  `.bpr all  (info profil ke semua member)\n` +
  `.bpr all <pesan>  (teks ke semua member + tag, pakai @user untuk posisi tag)\n\n` +
  `*Lainnya*\n` +
  `.bpr hide <msg>  (mention / reply target)\n` +
  `.bpr me <msg>  (hanya kamu yang bisa baca)\n\n` +
  `.bpr single <nomor> <msg>  (DM biasa)`;

async function handler(m, { sock }) {
  const conn = sock || m.conn;

  try {
    const raw = String(m.text || "").trim();
    const args = raw.split(/\s+/).filter(Boolean);
    const sub = args[0]?.toLowerCase();
    const rest = raw.replace(/^\S+\s*/, "");
    const restClean = rest.replace(/^(?:@\d+\s*)+/, "").trim();
    const mentions = m.mentionedJid || [];
    const replyTarget = getReplyTarget(m);
    const basePlaceholder = global.fakeMsgPlaceholder || DEFAULT_PLACEHOLDER;

    const finish = async (res) => {
      if (res?.failed) await m.reply(`Terkirim ${res.sent}, gagal ${res.failed}.`);
      return m.react("✅");
    };

    // kirim satu pesan yang sama ke banyak target (placeholder opsional)
    const sendShared = async (jids, message, withPlaceholder) => {
      const targets = uniqueJids(jids);
      let opts = {};
      if (withPlaceholder) {
        const p = await buildPlaceholderWithTags(conn, basePlaceholder, targets);
        opts = { placeholder: p.text, mentions: p.mentions };
      }
      return sendHidden(conn, m.chat, [{ targets, message }], opts);
    };

    if (!sub || sub === "help") return m.reply(HELP);

    // Shortcut: .bpr @user pesan  (sama dengan .bpr tag @user pesan)
    if (/^@\d+$/.test(args[0]) && mentions.length) {
      const msg = raw.replace(/^(?:@\d+\s*)+/, "").trim();
      if (!msg) return m.reply("Pesan kosong. Contoh: .bpr @user pesan");
      m.react("🕕");
      return finish(await sendShared(mentions, { extendedTextMessage: { text: msg } }, USE_PLACEHOLDER()));
    }

    // ---------- tag / reply / nomor ----------
    if (["tag", "secret", "rahasia"].includes(sub)) {
      if (!mentions.length) return m.reply("Mention target dulu. Contoh: .bpr tag @user pesan asli");
      if (!restClean) return m.reply("Pesan kosong.");
      m.react("🕕");
      return finish(await sendShared(mentions, { extendedTextMessage: { text: restClean } }, USE_PLACEHOLDER()));
    }

    if (sub === "reply") {
      if (!replyTarget) return m.reply("Reply pesan user dulu.");
      if (!rest) return m.reply("Pesan kosong.");
      m.react("🕕");
      return finish(await sendShared([replyTarget], { extendedTextMessage: { text: rest } }, USE_PLACEHOLDER()));
    }

    if (["nomor", "number", "unify", "unified"].includes(sub)) {
      const messageText = raw.replace(/^\S+\s+\S+\s*/, "").trim();
      if (!args[1] || !messageText) return m.reply("Contoh: .bpr nomor 628xxx,628yyy Halo");
      const jids = args[1].split(",").map((j) => normalizeTarget(j, mentions)).filter(Boolean);
      if (!jids.length) return m.reply("Nomor tidak valid.");
      m.react("🕕");
      return finish(await sendShared(jids, { extendedTextMessage: { text: messageText } }, USE_PLACEHOLDER()));
    }

    // ---------- hide / me (tanpa placeholder) ----------
    if (["hide", "only", "hening"].includes(sub)) {
      const targets = [...mentions, ...(replyTarget ? [replyTarget] : [])];
      if (!targets.length) return m.reply("Mention atau reply target dulu. Contoh: .bpr hide @user pesan");
      if (!restClean) return m.reply("Pesan kosong.");
      m.react("🕕");
      return finish(await sendShared(targets, { extendedTextMessage: { text: restClean } }, false));
    }

    if (["me", "self", "aku"].includes(sub)) {
      if (!rest) return m.reply("Pesan kosong. Contoh: .bpr me catatan pribadi");
      m.react("🕕");
      return finish(await sendShared([m.sender], { extendedTextMessage: { text: rest } }, false));
    }

    // ---------- two (2 kolom) ----------
    if (sub === "two") {
      const source = m.quoted?.text || m.quoted?.caption || m.quoted?.conversation || rest;
      if (!source) return m.reply("Reply format 2 kolom:\n628xxx, Halo A\n628yyy, Halo B");
      const mapping = parseTwoColumn(source, mentions);
      if (!mapping.length) return m.reply("Tidak ada target valid.");

      m.react("🕕");
      const jobs = mapping.map((x) => ({ targets: [x.target], message: { extendedTextMessage: { text: x.text } } }));
      let opts = {};
      if (USE_PLACEHOLDER()) {
        const p = await buildPlaceholderWithTags(conn, basePlaceholder, mapping.map((x) => x.target));
        opts = { placeholder: p.text, mentions: p.mentions };
      }
      return finish(await sendHidden(conn, m.chat, jobs, opts));
    }

    // ---------- single (DM biasa) ----------
    if (sub === "single") {
      const messageText = raw.replace(/^\S+\s+\S+\s*/, "").trim();
      const jid = normalizeTarget(args[1], mentions);
      if (!jid || !messageText) return m.reply("Contoh: .bpr single 628xxx Halo");
      m.react("🕕");
      await sendPrivateMessage(conn, jid, { extendedTextMessage: { text: messageText } });
      return m.react("✅");
    }

    // ---------- all ----------
    if (sub === "all") {
      m.react("🕕");
      const groupMeta = await conn.groupMetadata(m.chat);
      const targetsRaw = [];
      let noPn = 0;

      for (const p of groupMeta.participants || []) {
        if (isSelfParticipant(conn, p)) continue;
        // Kalau nomor tidak bisa di-resolve (umum di grup LID), tetap kirim lewat LID.
        const pn = await resolveParticipantPn(conn, p);
        const mentionJid = pn || p.id;
        const phone = extractPhoneNumber(mentionJid);
        if (!phone) continue;
        if (!pn) noPn++;
        targetsRaw.push({ participant: p, pnJid: mentionJid, phone, hasPn: !!pn });
      }
      if (!targetsRaw.length) return m.reply("Grup tidak punya member yang bisa dikirimi.");

      const allText = rest;
      let jobs;

      if (allText) {
        // Teks sama ke semua member, tiap member di-tag di pesannya sendiri.
        jobs = targetsRaw.map((t) => {
          const tag = "@" + t.phone;
          const body = /@user/i.test(allText) ? allText.replace(/@user/gi, tag) : tag + " " + allText;
          return {
            targets: [t.participant.id, t.pnJid],
            message: { extendedTextMessage: { text: body, contextInfo: { mentionedJid: [t.pnJid] } } },
          };
        });
      } else {
        const mWithMeta = { ...m, metadata: { participants: groupMeta.participants } };
        const built = await mapLimit(targetsRaw, IMAGE_CONCURRENCY, async (t) => {
          try {
            const r = await buildUserImageMessage(conn, mWithMeta, t.pnJid);
            return r?.message ? { targets: [t.participant.id, t.pnJid], message: r.message } : null;
          } catch {
            return null;
          }
        });
        jobs = built.filter(Boolean);
        if (!jobs.length) return m.reply("Tidak ada user info yang berhasil disiapkan.");
      }

      let opts = {};
      if (USE_PLACEHOLDER()) {
        const p = await buildPlaceholderWithTags(conn, basePlaceholder, targetsRaw.map((t) => t.pnJid));
        opts = { placeholder: p.text, mentions: p.mentions };
      }
      const res = await sendHidden(conn, m.chat, jobs, opts);
      await m.reply(
        `Selesai. Target: ${targetsRaw.length} member` +
        (noPn ? ` (${noPn} dikirim lewat LID karena nomor tidak ter-resolve)` : "") +
        `\nTerkirim: ${res.sent}` + (res.failed ? `, gagal: ${res.failed}` : "")
      );
      return m.react("✅");
    }

    return m.reply("Mode tidak dikenal: " + sub + "\n\nKetik .bpr help");
  } catch (err) {
    console.error("[BPR] Error:", err);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };