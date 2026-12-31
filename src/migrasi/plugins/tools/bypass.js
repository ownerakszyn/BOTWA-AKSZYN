import te from "../../compat/lib/error.js";
import { f } from "../../compat/lib/http.js";

const pluginConfig = {
  name: "bypass",
  alias: ["bypasslink", "bypassurl"],
  category: "tools",
  description: "Lewati link shortener / adlink dan ambil link tujuan aslinya",
  usage: ".bypass <url>",
  example: ".bypass https://linkvertise.com/xxxx",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 15,
  energi: 1,
  isEnabled: true,
};

const API = "https://api.bot.invalid/bypass/bypass";
const isUrl = (s) => typeof s === "string" && /^https?:\/\/\S+$/i.test(s.trim());

// Respon API bisa berupa string atau objek, cari link tujuan secara fleksibel
function findResult(o, depth = 0) {
  if (depth > 4 || o == null) return null;
  if (typeof o === "string") return isUrl(o) ? o.trim() : null;
  if (Array.isArray(o)) {
    for (const v of o) {
      const r = findResult(v, depth + 1);
      if (r) return r;
    }
    return null;
  }
  if (typeof o === "object") {
    for (const k of ["result", "bypassed", "destination", "url", "link", "data"]) {
      if (k in o) {
        const r = findResult(o[k], depth + 1);
        if (r) return r;
      }
    }
  }
  return null;
}

async function handler(m) {
  const url = (m.text || m.fullArgs || m.quoted?.text || "").trim().split(/\s+/)[0];

  if (!isUrl(url)) {
    return m.reply(
      `🔓 *ʙʏᴘᴀss ʟɪɴᴋ*\n\n> Contoh:\n\`${m.prefix}${m.command} https://linkvertise.com/xxxx\``,
    );
  }

  await m.react("🕕");

  try {
    const data = await f(`${API}?url=${encodeURIComponent(url)}`);
    const dest = findResult(data?.result ?? data);

    if (!data || data.status === false || !dest) {
      await m.react("❌");
      return m.reply("❌ Gagal bypass link. Link tidak didukung atau server sedang bermasalah.");
    }

    await m.reply(`🔓 *ʙʏᴘᴀss ʙᴇʀʜᴀsɪʟ*\n\n🔗 *Asal:* ${url}\n✅ *Tujuan:* ${dest}`);
    await m.react("✅");
  } catch (err) {
    console.error("[Bypass] Error:", err.message);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
