import { ytdownloaderVideo } from "../../scraper/ytdownloader.js";

const pluginConfig = {
  name: "ytmp4",
  alias: ["youtubemp4", "ytvideo"],
  category: "download",
  description: "Download video YouTube",
  usage: ".ytmp4 <url> [144|240|360|480|720|1080]",
  example: ".ytmp4 https://youtube.com/watch?v=xxx 480",
  cooldown: 20,
  energi: 2,
  isEnabled: true,
};

const RESOLUTIONS = ["144", "240", "360", "480", "720", "1080"];
const MAX_VIDEO_BYTES = 60 * 1024 * 1024;

async function handler(m, { sock }) {
  const args = (m.text || "").trim().split(/\s+/).filter(Boolean);
  const url = args[0];
  if (!url)
    return m.reply(`Contoh: ${m.prefix}ytmp4 https://youtube.com/watch?v=xxx 480`);
  if (!url.includes("youtube.com") && !url.includes("youtu.be"))
    return m.reply("URL harus YouTube");

  const reso = (args[1] || "").replace(/p$/i, "");
  const resolution = RESOLUTIONS.includes(reso) ? reso : "480";

  m.react("🕕");
  const t = Date.now();

  try {
    const r = await ytdownloaderVideo(url, resolution, { maxBytes: MAX_VIDEO_BYTES });
    await sock.sendMedia(
      m.chat,
      r.buffer,
      `🎬 *${r.title}*\n📺 ${r.height}p`,
      m,
      { type: "video", mimetype: "video/mp4", fileName: `${r.title}.mp4` },
    );
    console.log("[YTMP4] ytdownloader sukses", Date.now() - t, "ms", r.height + "p");
    m.react("✅");
  } catch (err) {
    console.error("[YTMP4] gagal:", err.message);
    m.react("❌");
    m.reply(`Gagal mengunduh video.\n\n• ${err.message}`);
  }
}

export { pluginConfig as config, handler };
