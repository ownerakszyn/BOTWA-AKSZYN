import axios from "../../compat/vendor/axios.js";
import te from "../../compat/lib/error.js";
import { uploadImage } from "../../compat/lib/uploader.js";

const API_URL = "https://api.bot.invalid/maker/auvalys-poster";
const MAX_SONGS = 10;
const MAX_SONG_LEN = 60;
const REQUEST_TIMEOUT = 90000;

const URL_RE = /https?:\/\/[^\s]+/i;

// m.quoted milik bot ini tidak punya .msg/.mimetype, jadi cek lewat isImage/type
const isImageMsg = (t) =>
  !!t &&
  (t.isImage === true ||
    t.type === "imageMessage" ||
    String((t.msg || t).mimetype || "").startsWith("image/"));
const pickImageSource = (m) => (isImageMsg(m) ? m : isImageMsg(m.quoted) ? m.quoted : null);

const pluginConfig = {
  name: "posterlagu",
  alias: ["auvalys", "auvalys-poster", "songposter"],
  category: "canvas",
  description: "Buat poster daftar lagu dari foto dan judul lagu",
  usage: ".posterlagu <lagu1>|<lagu2>|... (kirim/reply foto)",
  example: ".posterlagu Kangendewa|Panasea|Laut Kidul",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 2,
  isEnabled: true,
};

function usage(prefix, command) {
  return (
    `*ᴘᴏsᴛᴇʀ ʟᴀɢᴜ*\n\n` +
    `> Buat poster daftar lagu dari foto\n\n` +
    `\`${prefix}${command} <lagu1>|<lagu2>|<lagu3>\`\n\n` +
    `> Kirim foto dengan caption, atau reply foto\n` +
    `> Bisa juga pakai link gambar langsung di pesan\n` +
    `> Pisahkan tiap lagu dengan tanda *|* (maks ${MAX_SONGS} lagu)\n\n` +
    `Contoh: \`${prefix}${command} Kangendewa|Panasea|Laut Kidul\``
  );
}

function parseInput(m) {
  let text = String(m.text || m.args?.join(" ") || "").trim();

  let urlFromText = null;
  const urlMatch = text.match(URL_RE);
  if (urlMatch) {
    urlFromText = urlMatch[0];
    text = text.replace(urlMatch[0], " ");
  }

  const songs = text
    .split("|")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, MAX_SONGS);

  return { songs, urlFromText };
}

async function resolveImageUrl(m, urlFromText) {
  const q = pickImageSource(m);
  if (q) {
    const media = await q.download();
    if (!media) throw new Error("Gagal mengunduh gambar");
    const url = await uploadImage(media);
    if (!url) throw new Error("Gagal mengunggah gambar");
    return url;
  }
  return urlFromText;
}

async function handler(m, { sock }) {
  const { songs, urlFromText } = parseInput(m);

  const hasImage = !!pickImageSource(m);
  if (!songs.length || (!hasImage && !urlFromText)) {
    return m.reply(usage(m.prefix, m.command));
  }
  if (songs.some((s) => [...s].length > MAX_SONG_LEN)) {
    return m.reply(`> Tiap judul lagu maksimal ${MAX_SONG_LEN} karakter.`);
  }

  m.react("🕕");

  try {
    const imageUrl = await resolveImageUrl(m, urlFromText);
    if (!imageUrl) throw new Error("URL gambar kosong");

    const res = await axios.get(API_URL, {
      params: { songs: songs.join("|"), imageUrl },
      responseType: "arraybuffer",
      timeout: REQUEST_TIMEOUT,
      validateStatus: () => true,
    });

    const type = String(res.headers?.["content-type"] || "");
    const raw = Buffer.from(res.data);
    let buf = raw;
    let isImage = res.status === 200 && type.startsWith("image/");

    // Endpoint ini membalas JSON { result: { url, size, songs } }, jadi unduh gambarnya
    if (res.status === 200 && type.includes("json")) {
      try {
        const body = JSON.parse(raw.toString("utf8"));
        const outUrl = body?.result?.url;
        if (body?.status !== false && outUrl) {
          const img = await axios.get(outUrl, {
            responseType: "arraybuffer",
            timeout: REQUEST_TIMEOUT,
          });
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
      console.error("[PosterLagu] Respons tidak valid:", res.status, type, reason);
      return m.reply(te(m.prefix, m.command, m.pushName));
    }

    m.react("✅");
    await sock.sendMessage(
      m.chat,
      { image: buf, caption: `*Poster Lagu* • ${songs.length} lagu` },
      { quoted: m },
    );
  } catch (error) {
    console.error("[PosterLagu] Error:", error.message);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
