import axios from "../../compat/vendor/axios.js";
import config from "../../adapters/config.js";
import te from "../../compat/lib/error.js";

const API_URL = "https://api.bot.invalid/tools/qr";
const FALLBACK_URL = "https://api.qrserver.com/v1/create-qr-code/";
const MAX_TEXT = 1000;
const REQUEST_TIMEOUT = 30000;

const pluginConfig = {
  name: "qr",
  alias: ["qrcode", "qrcustom"],
  category: "tools",
  description: "Generate QR code dari teks/url",
  usage: ".qr <url/teks>",
  example: ".qr https://wa.me/628xxx",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};


function isImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  const hex = buf.slice(0, 4).toString("hex");
  return (
    hex === "89504e47" ||
    hex.startsWith("ffd8") ||
    hex === "47494638" ||
    (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP")
  );
}

function pickFromJson(body) {
  const r = body?.result ?? body?.data ?? body;
  if (typeof r === "string") return r;
  if (!r || typeof r !== "object") return null;
  return r.url || r.image || r.qr || r.base64 || r.data || null;
}

async function toBuffer(value) {
  if (typeof value !== "string") return null;
  if (value.startsWith("data:")) {
    return Buffer.from(value.split(",")[1] || "", "base64");
  }
  if (/^https?:\/\//i.test(value)) {
    const res = await axios.get(value, {
      responseType: "arraybuffer",
      timeout: REQUEST_TIMEOUT,
      validateStatus: () => true,
    });
    return res.status === 200 ? Buffer.from(res.data) : null;
  }
  return Buffer.from(value, "base64");
}

async function makeFromCloud(text) {
  const res = await axios.get(API_URL, {
    params: { type: "make", text },
    responseType: "arraybuffer",
    timeout: REQUEST_TIMEOUT,
    validateStatus: () => true,
  });

  const raw = Buffer.from(res.data);
  if (res.status === 401 || res.status === 403 || res.status === 429) {
    const err = new Error(`HTTP ${res.status}`);
    err.httpStatus = res.status;
    throw err;
  }
  if (res.status !== 200) return null;
  if (isImage(raw)) return raw;

  try {
    const body = JSON.parse(raw.toString("utf8"));
    if (body?.status === false) return null;
    const buf = await toBuffer(pickFromJson(body));
    return isImage(buf) ? buf : null;
  } catch {
    return null;
  }
}

async function makeFromFallback(text) {
  const res = await axios.get(FALLBACK_URL, {
    params: { size: "512x512", data: text },
    responseType: "arraybuffer",
    timeout: REQUEST_TIMEOUT,
    validateStatus: () => true,
  });
  if (res.status !== 200) return null;
  const buf = Buffer.from(res.data);
  return isImage(buf) ? buf : null;
}

async function handler(m, { sock }) {
  const data = (m.text?.trim() || m.quoted?.text || m.quoted?.body || "").trim().slice(0, MAX_TEXT);

  if (!data) {
    return m.reply(
      `⚠️ *ᴄᴀʀᴀ ᴘᴀᴋᴀɪ*\n\n` +
        `> \`${m.prefix}qr <url/text>\`\n` +
        `> Bisa juga reply pesan teks\n\n` +
        `*Contoh:*\n` +
        `> \`${m.prefix}qr https://wa.me/628xxx\``,
    );
  }

  await m.react("🕐");

  try {
    let buffer = null;

    try {
      buffer = await makeFromCloud(data);
    } catch (err) {
      console.error("[QR] Cloud API gagal:", err.message);
    }

    if (!buffer) buffer = await makeFromFallback(data);

    if (!buffer) {
      await m.react("✘");
      return m.reply(te(m.prefix, m.command, m.pushName));
    }

    await sock.sendMessage(
      m.chat,
      {
        image: buffer,
        caption: `📱 *QR Code*\n> ${data.length > 60 ? data.substring(0, 60) + "..." : data}`,
      },
      { quoted: m },
    );

    await m.react("✅");
  } catch (err) {
    console.error("[QR] Error:", err.message);
    await m.react("☢");
    return m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };