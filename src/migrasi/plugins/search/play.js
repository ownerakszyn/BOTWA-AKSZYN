import axios from "../../compat/vendor/axios.js";
import { generateWAMessageFromContent } from "../../compat/vendor/baileys.js";
import config from "../../adapters/config.js";
import { ytSearch } from "../../scraper/ytplay.js";
import { getAudioBuffer } from "../../scraper/audiofetch.js";

const pluginConfig = {
  name: "play",
  alias: ["playaudio", "vplay"],
  category: "search",
  description: "Putar musik dari YouTube dengan tampilan klasik interaktif",
  usage: ".play <query>",
  example: ".play komang",
  cooldown: 15,
  energi: 1,
  isEnabled: true,
};

const BASE = "https://api.bot.invalid/downloader";
const API_TIMEOUT = 45_000;
const MAX_SECONDS = 15 * 60;
const VIDEO_RESOLUTION = "480";
const AUDIO_MIME = { mp3: "audio/mpeg", m4a: "audio/mp4" };

function toSeconds(str) {
  if (!str) return 0;
  return String(str)
    .split(":")
    .map(Number)
    .reduce((acc, n) => acc * 60 + (n || 0), 0);
}

async function apiGet(path, params) {
  const { data } = await axios.get(`${BASE}/${path}`, {
    params,
    timeout: API_TIMEOUT,
  });
  return data;
}

async function searchViaApi(query) {
  const data = await apiGet("ytplayv2", { q: query });
  const r = data?.result;
  if (!data?.status || !r?.id) return null;
  return {
    id: r.id,
    url: r.url || `https://www.youtube.com/watch?v=${r.id}`,
    title: r.title,
    length: r.length,
    channel: r.channel,
    views: r.views,
  };
}

async function searchViaScraper(query) {
  const search = await ytSearch(query);
  const v = search?.videos?.[0];
  if (!v) return null;
  return {
    id: v.videoId,
    url: v.url,
    title: v.title,
    length: v.duration?.timestamp,
    channel: v.author?.name,
    views: v.views,
  };
}

async function searchSong(query) {
  let video = null;
  try {
    video = await searchViaApi(query);
  } catch (err) {
    console.error("[Play ytplayv2 Error]", err.message);
  }
  if (!video) video = await searchViaScraper(query);
  if (!video) throw new Error("Lagu tidak ditemukan di YouTube.");
  return video;
}

async function getThumb(video) {
  const urls = [
    `https://wsrv.nl/?url=${encodeURIComponent(`https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`)}&w=300&output=jpeg&q=60`,
    `https://i.ytimg.com/vi/${video.id}/default.jpg`,
  ];
  for (const u of urls) {
    try {
      const r = await axios.get(u, { responseType: "arraybuffer", timeout: 15000 });
      return Buffer.from(r.data);
    } catch {}
  }
  return Buffer.from(
    "ffd8ffe000104a46494600010101004800480000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffdb0043010909090c0b0c180d0d1832211c213232323232323232323232323232323232323232323232323232323232323232323232323232323232323232323232323232ffc00011080001000103011100021101031101ffc4001500010100000000000000000000000000000008ffc40014100100000000000000000000000000000000ffc4001501010100000000000000000000000000000009ffc40014110100000000000000000000000000000000ffda000c03010002110311003f00f0fc00fffd9",
    "hex"
  );
}

async function handler(m, { sock }) {
  const query = m.text?.trim();
  if (!query) return m.reply(`🎵 *PLIKASI PLAY*\n\n> Contoh:\n\`${m.prefix}play komang\``);

  await m.react("⏳");

  let uiSent = false;

  try {
    const video = await searchSong(query);

    const seconds = toSeconds(video.length);
    if (seconds > MAX_SECONDS) {
      await m.react("⚠️");
      return m.reply("Durasi lagu terlalu panjang (maks 15 menit), coba cari yang lain ya.");
    }

    const prefix = m.prefix || ".";
    const durasi = video.length || "-";

    let footerText = `❍ *DETAIL MUSIK*\n`;
    footerText += `├ 🎵 Judul   : ${video.title || "-"}\n`;
    footerText += `├ ⏱️ Durasi  : ${durasi}\n`;
    footerText += `├ 🎙️ Channel : ${video.channel || "-"}\n`;
    footerText += `├ 👁️ Views   : ${video.views || "-"}\n`;
    footerText += `├ 🔗 Link    : ${video.url}\n`;
    footerText += `├ ⚙️ Sumber  : API Cloud (ytplayv2)\n`;
    footerText += `❍ Audio sedang dikirim, tunggu sebentar ya...\n`;
    footerText += `📥 Tekan tombol di bawah untuk ambil versi video`;

    const imgBuffer = await getThumb(video);

    const content = {
      buttonsMessage: {
        buttons: [
          {
            buttonId: `${prefix}ytmp4 ${video.url} ${VIDEO_RESOLUTION}`,
            buttonText: { displayText: "AMBIL VIDEO" },
            type: 1,
          },
        ],
        locationMessage: {
          degreesLatitude: 0,
          degreesLongitude: 0,
          jpegThumbnail: imgBuffer,
          name: `— 「 You tube play —`,
          address: ` durasi  ${durasi}`,
        },
        contentText: `Judul: ${video.title}`,
        footerText,
        headerType: 6,
        contextInfo: {
          mentionedJid: [m.sender],
          externalAdReply: null,
        },
      },
    };

    const msg = generateWAMessageFromContent(m.chat, content, {
      userJid: sock.user.id || sock.user.jid,
      quoted: m,
    });

    await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
    uiSent = true;

    let result;
    try {
      result = await getAudioBuffer(video.url);
    } catch (apiErr) {
      console.error("[Play API Error]", apiErr);
      await m.react("⏰");
      return m.reply(
        "⏰ Server lagi lemot atau gagal saat ambil audio.\n" +
          "Kartu di atas tetap bisa dipakai buat ambil versi video, atau coba `.play` lagi beberapa saat lagi."
      );
    }

    try {
      await sock.sendMessage(
        m.chat,
        {
          audio: result.buffer,
          mimetype: AUDIO_MIME[result.format] || "audio/mpeg",
          ptt: false,
          fileName: `${result.title || video.title}.${result.format === "m4a" ? "m4a" : "mp3"}`,
        },
        { quoted: m }
      );
    } catch (audioErr) {
      console.error("[Play Audio Send Error]", audioErr);
      await m.react("❌");
      return m.reply("⚠️ Kartu berhasil dikirim, tapi bot gagal mengirim audionya. Coba lagi ya.");
    }

    await m.react("✅");
  } catch (err) {
    console.error("[Play Error]", err);
    await m.react("😭");
    const pesan =
      err?.message === "Lagu tidak ditemukan di YouTube."
        ? err.message
        : uiSent
          ? "ada kendala setelah kartu terkirim."
          : "fitur pemutar musik sedang mengalami kendala.";
    m.reply(`Mohon maaf Kak, ${pesan}`);
  }
}

export { pluginConfig as config, handler };