import te from "../../compat/lib/error.js";
import { f } from "../../compat/lib/http.js";

const pluginConfig = {
  name: "amfind",
  alias: ["amlink", "findpreset", "cariam", "amsearch"],
  category: "tools",
  description: "Cari link preset Alight Motion dari link TikTok (video + preset)",
  usage: ".amfind <link tiktok>",
  example: ".amfind https://vt.tiktok.com/ZSbCPUQFA/",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 15,
  energi: 1,
  isEnabled: true,
};

const API = "https://api.bot.invalid/tools/amfind2";

const SOURCE = {
  comment: "komentar",
  caption: "caption",
  bio: "bio",
  description: "deskripsi",
};

function cut(text, max) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 3).trimEnd() + "..." : t;
}

async function handler(m, { sock }) {
  const url = (m.text || m.quoted?.text || "")
    .trim()
    .split(/\s+/)
    .find((v) => /^https?:\/\//i.test(v));

  if (!url) {
    return m.reply(
      `🎞️ *ᴀʟɪɢʜᴛ ᴍᴏᴛɪᴏɴ ᴘʀᴇsᴇᴛ ꜰɪɴᴅᴇʀ*\n\n` +
        `> Kirim link TikTok video edit AM\n\n` +
        `\`${m.prefix}${m.command} https://vt.tiktok.com/ZSbCPUQFA/\``,
    );
  }

  if (!/tiktok\.com/i.test(url)) {
    return m.reply("❌ Link harus berasal dari TikTok (tiktok.com / vt.tiktok.com).");
  }

  await m.react("🕕");

  try {
    const res = await f(`${API}?url=${encodeURIComponent(url)}`);
    const d = res?.result;

    if (!res?.status || !d?.video) {
      await m.react("❌");
      return m.reply(
        "❌ Preset tidak ditemukan untuk link tersebut.\n\n> Pastikan video punya link preset di komentar/caption.",
      );
    }

    const v = d.video;
    const a = d.author || {};
    const presets = Array.isArray(d.presets) ? d.presets.filter((p) => p?.url) : [];
    const videoLink = v.url || url;

    let caption = `🎞️ *ᴀʟɪɢʜᴛ ᴍᴏᴛɪᴏɴ ᴘʀᴇsᴇᴛ*\n\n`;
    if (a.uniqueId) caption += `👤 *Kreator:* @${a.uniqueId}\n`;
    if (v.description) caption += `📝 *Caption:* ${cut(v.description, 150)}\n`;
    if (v.comments != null) caption += `💬 ${v.comments} komentar`;
    if (d.scanned) caption += ` (scan ${d.scanned.comments || 0} komentar + ${d.scanned.replies || 0} balasan)`;
    caption += `\n`;

    caption += `\n🔗 *Video TikTok:*\n${videoLink}\n`;

    if (presets.length) {
      caption += `\n📦 *Preset ditemukan (${presets.length}):*\n`;
      presets.forEach((p, i) => {
        const src = SOURCE[p.source] || p.source;
        caption += `\n${i + 1}. *${p.title || "Preset"}*`;
        if (p.type) caption += ` [${p.type}]`;
        caption += `\n${p.url}\n`;
        const info = [];
        if (src) info.push(`dari ${src}`);
        if (p.detail) info.push(p.detail);
        if (p.byAuthor) info.push("oleh kreator");
        if (p.pinned) info.push("📌 pinned");
        if (info.length) caption += `> ${info.join(" • ")}\n`;
      });
    } else {
      caption += `\n⚠️ Video ditemukan, tapi link preset tidak ada.`;
    }

    await m.react("✅");

    // Thumbnail preset pertama (kalau ada), fallback ke teks
    const thumb = presets.find((p) => p.thumb)?.thumb;
    let sent = false;

    if (thumb) {
      try {
        await sock.sendMedia(m.chat, thumb, null, m, { caption, type: "image" });
        sent = true;
      } catch (e) {
        console.error("[AMFind] gagal kirim thumbnail:", e.message);
      }
    }

    if (!sent) await m.reply(caption);
  } catch (err) {
    console.error("[AMFind] Error:", err.message);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };