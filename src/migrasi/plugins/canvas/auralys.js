import axios from "../../compat/vendor/axios.js";
import te from "../../compat/lib/error.js";
import { uploadImage } from "../../compat/lib/uploader.js";

const API_URL = "https://api.bot.invalid/maker/auralys-v2";
const DEFAULT_VERSION = "orbit";
const DEFAULT_RATIO = "9:16";
const MAX_TRACKS = 4;
const REQUEST_TIMEOUT = 90000;

const SPOTIFY_TRACK_RE = /https?:\/\/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/[A-Za-z0-9]+(?:\?[^\s]*)?/gi;
const URL_RE = /https?:\/\/[^\s]+/gi;

// m.quoted milik bot ini tidak punya .msg/.mimetype, jadi cek lewat isImage/type
const isImageMsg = (t) =>
  !!t &&
  (t.isImage === true ||
    t.type === "imageMessage" ||
    String((t.msg || t).mimetype || "").startsWith("image/"));
const pickImageSource = (m) => (isImageMsg(m) ? m : isImageMsg(m.quoted) ? m.quoted : null);

const pluginConfig = {
  name: "auralys",
  alias: ["auralysv2", "auralys-v2", "spotifyposter"],
  category: "canvas",
  description: "Buat poster Auralys dari foto dan link lagu Spotify",
  usage: ".auralys <link spotify 1-4> [-v versi] [-r rasio] (kirim/reply foto)",
  example: ".auralys https://open.spotify.com/track/xxxx https://open.spotify.com/track/yyyy",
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
    `*ᴀᴜʀᴀʟʏs ᴠ2*\n\n` +
    `> Buat poster pemutar dari foto dan lagu Spotify\n\n` +
    `\`${prefix}${command} <link spotify 1-${MAX_TRACKS}>\`\n` +
    `\`${prefix}${command} <link spotify> -v orbit -r 9:16\`\n\n` +
    `> Kirim foto dengan caption, atau reply foto\n` +
    `> Bisa juga pakai link gambar langsung di pesan\n` +
    `> Link Spotify harus berupa *track* (maks ${MAX_TRACKS})\n` +
    `> *-v* versi tampilan (default ${DEFAULT_VERSION})\n` +
    `> *-r* rasio gambar (default ${DEFAULT_RATIO}, contoh 1:1)\n\n` +
    `Contoh: \`${prefix}${command} https://open.spotify.com/track/6VggIDYOnf9C8fJVcMpxAu\``
  );
}

function parseInput(m) {
  let text = String(m.text || m.args?.join(" ") || "").trim();

  let version = DEFAULT_VERSION;
  let ratio = DEFAULT_RATIO;

  const vMatch = text.match(/(?:^|\s)-v\s+([a-z0-9_-]+)/i);
  if (vMatch) {
    version = vMatch[1].toLowerCase();
    text = text.replace(vMatch[0], " ");
  }
  const rMatch = text.match(/(?:^|\s)-r\s+(\d{1,2}\s*[:x]\s*\d{1,2})/i);
  if (rMatch) {
    ratio = rMatch[1].replace(/\s+/g, "").replace("x", ":");
    text = text.replace(rMatch[0], " ");
  }

  const spotify = [...new Set(text.match(SPOTIFY_TRACK_RE) || [])].slice(0, MAX_TRACKS);
  const others = (text.replace(SPOTIFY_TRACK_RE, " ").match(URL_RE) || []).filter(
    (u) => !/open\.spotify\.com/i.test(u),
  );

  return { spotify, imageUrl: others[0] || null, version, ratio };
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
  const { spotify, imageUrl: urlFromText, version, ratio } = parseInput(m);

  const hasImage = !!pickImageSource(m);
  if (!spotify.length || (!hasImage && !urlFromText)) {
    return m.reply(usage(m.prefix, m.command));
  }

  m.react("🕕");

  try {
    const imageUrl = await resolveImageUrl(m, urlFromText);
    if (!imageUrl) throw new Error("URL gambar kosong");

    const params = { imageUrl, version, ratio };
    spotify.forEach((link, i) => {
      params[`spotify${i + 1}`] = link;
    });

    const res = await axios.get(API_URL, {
      params,
      responseType: "arraybuffer",
      timeout: REQUEST_TIMEOUT,
      validateStatus: () => true,
    });

    const type = String(res.headers?.["content-type"] || "");
    const raw = Buffer.from(res.data);
    let buf = raw;
    let isImage = res.status === 200 && type.startsWith("image/");

    // Kalau API membalas JSON berisi url hasil, unduh gambarnya
    if (res.status === 200 && type.includes("json")) {
      try {
        const body = JSON.parse(raw.toString("utf8"));
        const outUrl = body?.result?.url || body?.url;
        if (outUrl) {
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
      console.error("[Auralys] Respons tidak valid:", res.status, type, reason);
      return m.reply(te(m.prefix, m.command, m.pushName));
    }

    m.react("✅");
    await sock.sendMessage(
      m.chat,
      { image: buf, caption: `*Auralys ${version}* • ${ratio} • ${spotify.length} lagu` },
      { quoted: m },
    );
  } catch (error) {
    console.error("[Auralys] Error:", error.message);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
