import { spotifyDL } from "../../scraper/spotifydl.js";

const pluginConfig = {
  name: "spotifydl",
  alias: ["spdl", "spotify-dl", "spotdl"],
  category: "download",
  description: "Unduh lagu favoritmu langsung dari Spotify tanpa ribet!",
  usage: ".spdl <link atau judul lagu>",
  example: ".spdl https://open.spotify.com/track/... atau .spdl neffex grateful",
  cooldown: 15,
  energi: 1,
  isEnabled: true,
};

async function handler(m, { sock }) {
  const text = m.text?.trim();

  if (!text) {
    return m.reply(
      "❌ *Waduh, link atau judul lagunya mana nih!*\n\nMasukkan link track Spotify atau judul lagu ya.\n\nContoh: `.spdl https://open.spotify.com/track/3RY0NyQQXxuAiyk5eAS4fC`\nAtau: `.spdl neffex grateful`",
    );
  }

  await m.react("🕕");

  try {
    const r = await spotifyDL(text);
    const filename = `${r.artist || "Spotify"} - ${r.title || "Audio"}.mp3`
      .replace(/[\\/:*?"<>|]/g, "");

    await sock.sendMessage(
      m.chat,
      {
        audio: { url: r.download_url },
        mimetype: "audio/mpeg",
        fileName: filename,
        ptt: false,
      },
      { quoted: m },
    );

    await m.react("✅");
  } catch (error) {
    console.error("[Spotify DL Error]", error);
    await m.react("❌");
    m.reply(
      "⚠️ *Gagal mengambil lagu!*\n\nLagu tidak ditemukan atau semua server sedang bermasalah. Coba lagi nanti ya!",
    );
  }
}

export { pluginConfig as config, handler };
