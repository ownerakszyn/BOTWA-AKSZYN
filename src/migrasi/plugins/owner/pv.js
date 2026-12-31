import { generateMessageIDV2 } from "../../compat/vendor/baileys.js";
import te from "../../compat/lib/error.js";
import sPR from "../../compat/spr.js";

const pluginConfig = {
  name: "pv",
  alias: ["privatemsg", "sbpr", "whisper"],
  category: "owner",
  description: "Kirim pesan/media privat di grup lewat sBPR v2 (hanya target yang bisa membaca, tanpa placeholder)",
  usage: ".pv [@user ...] <teks>  atau reply pesan lalu .pv [@user ...] [caption]",
  example: ".pv @user ini rahasia\n(reply foto) .pv @user caption baru",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 3,
  energi: 0,
  isEnabled: true,
};

const COPYABLE = new Set([
  "imageMessage", "videoMessage", "audioMessage", "stickerMessage",
  "documentMessage", "contactMessage", "locationMessage",
]);
const CAPTION_TYPES = new Set(["imageMessage", "videoMessage", "documentMessage"]);

const HELP =
  `*PV - Pesan Privat (sBPR v2)*\n\n` +
  `Hanya target yang bisa membaca. Member lain tidak melihat apa pun.\n` +
  `Target: yang di-mention. Kalau tidak ada mention, hanya kamu sendiri.\n\n` +
  `.pv <teks>  (hanya kamu)\n` +
  `.pv @user1 @user2 <teks>\n` +
  `Reply pesan lalu .pv [@user] [caption]\n` +
  `  Mendukung teks, gambar, video, audio, stiker, dokumen, kontak, lokasi.`;

// Ubah pesan yang di-reply jadi pesan baru yang bersih (tanpa quote/forward chain).
function buildFromQuoted(quoted, caption) {
  const type = quoted?.type;
  const msg = quoted?.message;
  if (!type || !msg) return null;

  if (type === "conversation" || type === "extendedTextMessage") {
    const text = caption || quoted.body || "";
    return text ? { extendedTextMessage: { text } } : null;
  }

  if (!COPYABLE.has(type) || !msg[type]) return null;
  const content = { ...msg[type] };
  delete content.contextInfo;
  if ("viewOnce" in content) content.viewOnce = false;
  if (caption && CAPTION_TYPES.has(type)) content.caption = caption;
  return { [type]: content };
}

async function handler(m, { sock }) {
  const conn = sock || m.conn;

  try {
    const raw = String(m.text || "").trim();
    const hasQuoted = !!m.quoted?.message;

    if ((!raw && !hasQuoted) || raw.toLowerCase() === "help") return m.reply(HELP);

    // teks tanpa token mention (@628xxx) di awal
    const text = raw.replace(/^(?:@\d+\s*)+/, "").trim();

    let message;
    if (hasQuoted) {
      message = buildFromQuoted(m.quoted, text);
      if (!message) return m.reply("Tipe pesan yang di-reply belum didukung.");
    } else {
      if (!text) return m.reply("Pesan kosong. Contoh: .pv @user ini rahasia");
      message = { extendedTextMessage: { text } };
    }

    const mentions = (m.mentionedJid || []).filter((j) => typeof j === "string" && !j.includes("@g.us"));
    const targets = [...new Set(mentions.length ? mentions : [m.sender])];

    m.react("🕕");

    if (!m.isGroup) {
      // chat pribadi sudah privat
      await conn.relayMessage(m.chat, message, { messageId: generateMessageIDV2(conn.user?.id) });
    } else {
      await sPR(conn, m.chat, message, {
        mode: "include",
        target: targets,
        useCachedGroupMetadata: true,
      });
    }

    return m.react("✅");
  } catch (err) {
    console.error("[PV] Error:", err);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };