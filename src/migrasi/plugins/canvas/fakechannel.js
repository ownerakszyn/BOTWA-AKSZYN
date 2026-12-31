import axios from "../../compat/vendor/axios.js";
import te from "../../compat/lib/error.js";
import { uploadImage } from "../../compat/lib/uploader.js";

const API_URL = "https://api.bot.invalid/canvas/fakechannel";
const MAX_NAME = 40;
const MAX_DESC = 200;
const REQUEST_TIMEOUT = 60000;

const URL_RE = /https?:\/\/[^\s|]+/i;

const pluginConfig = {
  name: "fakechannel",
  alias: ["fakesaluran", "fchannel"],
  category: "canvas",
  description: "Buat tampilan info channel palsu dari foto profil",
  usage: ".fakechannel <nama>|<followers>|[deskripsi]|[tanggal dibuat]|[reached]|[clean] (kirim/reply foto)",
  example: ".fakechannel bot|18000|AHAHAH|20-8-2026|1000|900",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 8,
  energi: 2,
  isEnabled: true,
};

function usage(prefix, command) {
  return (
    `*ꜰᴀᴋᴇ ᴄʜᴀɴɴᴇʟ*\n\n` +
    `> Buat tampilan info channel dari foto profil\n\n` +
    `\`${prefix}${command} <nama>|<followers>|[deskripsi]|[dibuat]|[reached]|[clean]\`\n\n` +
    `> Kirim foto dengan caption, atau reply foto\n` +
    `> Bisa juga pakai link gambar di pesan\n` +
    `> Hanya *nama* dan *followers* yang wajib\n` +
    `> Angka boleh pakai singkatan: 18k, 1.5jt\n` +
    `> Format tanggal: hari-bulan-tahun (20-8-2026)\n` +
    `> Tanpa tanggal, dipakai tanggal hari ini\n\n` +
    `Contoh: \`${prefix}${command} bot|18000|AHAHAH|20-8-2026|1000|900\``
  );
}

// "18000", "18k", "1.5jt", "2rb" -> angka bulat. Tidak valid -> null.
function parseCount(raw) {
  const s = String(raw ?? "").trim().toLowerCase().replace(/,/g, ".");
  if (!s) return null;
  const mt = s.match(/^(\d+(?:\.\d+)?)\s*(k|rb|m|jt)?$/);
  if (!mt) {
    const plain = s.replace(/\./g, "");
    return /^\d+$/.test(plain) ? Number(plain) : null;
  }
  const mult = { k: 1e3, rb: 1e3, m: 1e6, jt: 1e6 }[mt[2]] || 1;
  return Math.round(Number(mt[1]) * mult);
}

function todayId() {
  const d = new Date();
  return `${d.getDate()}-${d.getMonth() + 1}-${d.getFullYear()}`;
}

function validDate(s) {
  const mt = String(s).trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (!mt) return null;
  const [, d, mo, y] = mt.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${d}-${mo}-${y}`;
}

async function resolveImageUrl(m, urlFromText) {
  const q = m.quoted ? m.quoted : m;
  const mime = (q.msg || q).mimetype || "";
  if (mime.startsWith("image/")) {
    const media = await q.download();
    if (!media) throw new Error("Gagal mengunduh gambar");
    const url = await uploadImage(media);
    if (!url) throw new Error("Gagal mengunggah gambar");
    return url;
  }
  return urlFromText;
}

async function handler(m, { sock }) {
  let input = String(m.text || m.args?.join(" ") || "").trim();

  let urlFromText = null;
  const urlMatch = input.match(URL_RE);
  if (urlMatch) {
    urlFromText = urlMatch[0];
    input = input.replace(urlMatch[0], " ");
  }

  const [rawName, rawFollowers, rawDesc, rawCreated, rawReached, rawClean] = input
    .split("|")
    .map((s) => s.replace(/\s+/g, " ").trim());

  const q = m.quoted ? m.quoted : m;
  const hasImage = ((q.msg || q).mimetype || "").startsWith("image/");
  if (!rawName || !rawFollowers || (!hasImage && !urlFromText)) {
    return m.reply(usage(m.prefix, m.command));
  }

  const followers = parseCount(rawFollowers);
  if (followers === null) return m.reply(`> Followers harus berupa angka, contoh: 18000 atau 18k.`);
  if ([...rawName].length > MAX_NAME) return m.reply(`> Nama maksimal ${MAX_NAME} karakter.`);
  if (rawDesc && [...rawDesc].length > MAX_DESC) return m.reply(`> Deskripsi maksimal ${MAX_DESC} karakter.`);

  let created = todayId();
  if (rawCreated) {
    created = validDate(rawCreated);
    if (!created) return m.reply(`> Format tanggal salah. Pakai hari-bulan-tahun, contoh: 20-8-2026.`);
  }

  const reached = rawReached ? parseCount(rawReached) : null;
  if (rawReached && reached === null) return m.reply(`> Reached harus berupa angka.`);
  const clean = rawClean ? parseCount(rawClean) : null;
  if (rawClean && clean === null) return m.reply(`> Clean harus berupa angka.`);

  m.react("🕕");

  try {
    const profile = await resolveImageUrl(m, urlFromText);
    if (!profile) throw new Error("URL gambar kosong");

    const params = { profile, name: rawName, followers, created };
    if (rawDesc) params.description = rawDesc;
    if (reached !== null) params.reached = reached;
    if (clean !== null) params.clean = clean;

    const res = await axios.get(API_URL, {
      params,
      responseType: "arraybuffer",
      timeout: REQUEST_TIMEOUT,
      validateStatus: () => true,
    });

    const type = String(res.headers?.["content-type"] || "");
    const raw = Buffer.from(res.data);
    let buf = raw;
    let isImage = res.status === 200 && type.startsWith("image/");

    // Jaga-jaga kalau API membalas JSON berisi url hasil
    if (res.status === 200 && type.includes("json")) {
      try {
        const body = JSON.parse(raw.toString("utf8"));
        const outUrl = body?.result?.url || body?.url;
        if (outUrl) {
          const img = await axios.get(outUrl, { responseType: "arraybuffer", timeout: REQUEST_TIMEOUT });
          buf = Buffer.from(img.data);
          isImage = String(img.headers?.["content-type"] || "").startsWith("image/");
        }
      } catch {}
    }

    if (!isImage || buf.length < 100) {
      let reason = "";
      try {
        const body = JSON.parse(raw.toString("utf8"));
        reason = body?.error || body?.message || "";
      } catch {}

      m.react("✘");
      if (res.status === 401 || res.status === 403) {
        return m.reply(`> Permintaan ditolak oleh Cloud API. Coba lagi nanti.`);
      }
      if (res.status === 429) {
        return m.reply(`> Cloud API sedang kena batas. Coba lagi nanti.`);
      }
      if (res.status === 400) {
        return m.reply(`> Input tidak valid${reason ? `: ${reason}` : "."}`);
      }
      console.error("[FakeChannel] Respons tidak valid:", res.status, type, reason);
      return m.reply(te(m.prefix, m.command, m.pushName));
    }

    m.react("✅");
    await sock.sendMessage(
      m.chat,
      { image: buf, caption: `*Fake Channel* • ${rawName}` },
      { quoted: m },
    );
  } catch (error) {
    console.error("[FakeChannel] Error:", error.message);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
