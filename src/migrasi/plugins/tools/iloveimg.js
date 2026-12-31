import te from "../../compat/lib/error.js";
import { runImageApi, getMessageImage } from "../../compat/lib/imgapi.js";

const pluginConfig = {
  name: "iloveimg",
  alias: ["ilove", "iloveupscale"],
  category: "tools",
  description: "Upscale gambar 2x dengan iLoveIMG",
  usage: ".iloveimg (reply gambar)",
  example: ".iloveimg",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 30,
  energi: 2,
  isEnabled: true,
};

const ENDPOINT = "/tools/iloveimg";
const PARAMS = { scale: "2" };

async function handler(m, { sock }) {
  await m.react("⏳");

  try {
    const buffer = await getMessageImage(m);

    if (buffer === null) {
      await m.react("❌");
      return m.reply(
        `🖼️ *ɪʟᴏᴠᴇɪᴍɢ ᴜᴘsᴄᴀʟᴇ*\n\n> Kirim/reply gambar\n\n\`${m.prefix}${m.command}\``,
      );
    }
    if (!buffer) {
      await m.react("❌");
      return m.reply("❌ Gagal mengunduh gambar atau formatnya tidak valid (gunakan JPG/PNG).");
    }

    let result;
    try {
      result = await Promise.race([
        runImageApi(buffer, ENDPOINT, PARAMS),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 120_000)),
      ]);
    } catch (err) {
      console.error("[iloveimg] gagal:", err?.message || err);
      await m.react("❌");
      if (err?.message === "timeout") {
        return m.reply("⏱️ Request timeout. Server sedang lambat, coba lagi nanti.");
      }
      return m.reply(`❌ Gagal memproses gambar.\n\n*Detail:* ${err?.message || "Unknown error"}`);
    }

    await m.react("✅");
    await sock.sendMedia(m.chat, result, null, m, { type: "image" });
  } catch (error) {
    console.error("[iloveimg] Error umum:", error?.message || error);
    await m.react("☢");
    return m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
