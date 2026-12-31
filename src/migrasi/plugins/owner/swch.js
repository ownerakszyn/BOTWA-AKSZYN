import { fileTypeFromBuffer } from "../../compat/vendor/file-type.js";
import te from "../../compat/lib/error.js";

const CHANNEL_JID = "120363409557700746@newsletter";

const pluginConfig = {
  name: "swch",
  alias: ["statuschannel", "swchannel", "channelstory", "toswch"],
  category: "owner",
  description: "Post Status Saluran WhatsApp (newsletter status)",
  usage: ".swch <teks> atau reply/kirim media",
  example: ".swch Halo semua!",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 0,
  isEnabled: true,
};

// Ambil konten dari pesan (quoted dulu, lalu pesan sendiri)
async function buildContent(m, text) {
  const src =
    m.quoted && (m.quoted.isImage || m.quoted.isVideo || m.quoted.isAudio ||
      m.quoted.mimetype?.startsWith("audio"))
      ? m.quoted
      : m.isImage || m.isVideo || m.isAudio || m.mimetype?.startsWith("audio")
        ? m
        : null;

  if (!src) {
    return text?.trim() ? { text } : null;
  }

  const buffer = await src.download();
  if (!buffer) throw new Error("Gagal mengambil media");
  const ft = await fileTypeFromBuffer(buffer);

  if (src.isImage) return { image: buffer, caption: text || "" };
  if (src.isVideo) return { video: buffer, caption: text || "" };
  return {
    audio: buffer,
    mimetype: ft?.mime || src.mimetype || "audio/mpeg",
    ptt: src.msg?.ptt || false,
  };
}

async function handler(m, { sock }) {
  const text = m.text || "";

  let content;
  try {
    content = await buildContent(m, text);
  } catch (e) {
    await m.reply(te(m.prefix, m.command, m.pushName));
    return;
  }

  if (!content) {
    await m.reply(
      `⚠️ *ᴄᴀʀᴀ ᴘᴀᴋᴀɪ*\n\n` +
        `> \`${m.prefix}swch teks\` - Post teks\n` +
        `> Reply gambar/video/audio + \`${m.prefix}swch\`\n` +
        `> Kirim gambar/video + caption \`${m.prefix}swch\``,
    );
    return;
  }

  await m.react("🕕");

  try {
    if (typeof sock.sendNewsletterStatus !== "function") {
      throw new Error("sendNewsletterStatus tidak tersedia di Baileys ini");
    }

    // Cek role akun bot di saluran (harus OWNER/ADMIN untuk bisa post status)
    let role = "?";
    try {
      const meta = await sock.newsletterMetadata("jid", CHANNEL_JID);
      role = meta?.viewer_metadata?.role || meta?.role || "?";
      console.log("[swch] role di saluran:", role);
    } catch (e) {
      console.error("[swch] gagal cek metadata:", e.message);
    }

    const sent = await sock.sendNewsletterStatus(CHANNEL_JID, content);
    const id = sent?.key?.id;
    const serverId = sent?.newsletterStatusServerId;
    console.log("[swch] terkirim", { id, serverId, ack: sent?.newsletterStatusAck?.node?.attrs });

    // Verifikasi: baca balik dari server lewat beberapa jalur
    const checkIn = async (label, fn) => {
      try {
        const res = await fn();
        const ok = res.statuses.some((x) => x.id === id);
        return `${label}: ${ok ? "ada ✅" : `tidak ada ❌ (${res.statuses.length} status)`}`;
      } catch (e) {
        return `${label}: gagal (${e.message.slice(0, 60)})`;
      }
    };
    const checks = [
      await checkIn("fetch", () => sock.getNewsletterStatuses(CHANNEL_JID, { count: 10 })),
      await checkIn("fetch admin", () =>
        sock.getNewsletterStatuses(CHANNEL_JID, { count: 10, viewRole: "admin" })),
      await checkIn("updates", () => sock.getNewsletterStatusUpdates(CHANNEL_JID, { count: 10 })),
    ];

    const ackAttrs = sent?.newsletterStatusAck?.node?.attrs || {};
    const ok = serverId !== undefined || checks.some((c) => c.includes("ada ✅"));

    await m.react(ok ? "✅" : "⚠️");
    await m.reply(
      `${ok ? "✅" : "⚠️"} *sᴛᴀᴛᴜs sᴀʟᴜʀᴀɴ ${ok ? "ᴛᴇʀᴋɪʀɪᴍ" : "ᴛɪᴅᴀᴋ ᴛᴇʀʙɪᴛ"}*\n\n` +
        `> Role bot: ${role}\n` +
        `> Tipe: ${Object.keys(content)[0]}\n` +
        `> Server ID: ${serverId ?? "-"}\n` +
        checks.map((c) => `> ${c}`).join("\n") +
        `\n> Ack: ${JSON.stringify(ackAttrs)}`,
    );
  } catch (e) {
    console.error("[swch] gagal newsletter status:", e.message, e.data || "");
    await m.react("❌");
    await m.reply(
      `❌ *ᴇʀʀᴏʀ*\n\n` + `> Gagal posting status saluran.\n` + `> _${e.message}_`,
    );
  }
}

export { pluginConfig as config, handler };