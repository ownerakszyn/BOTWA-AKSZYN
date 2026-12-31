import { sharp as _sharp } from "../../compat/lib/lazy.js";
import axios from "../../compat/vendor/axios.js";
import config from "../../adapters/config.js";
import te from "../../compat/lib/error.js";
import { f } from "../../compat/lib/http.js";
import { addExifToWebp } from "../../compat/lib/exif.js";

const API_URL = "https://api.bot.invalid/maker/pinterest-sticker";
const CLOUD_HOST = "api.bot.invalid";
const FALLBACK_URL = "https://api.siputzx.my.id/api/s/pinterest";

const MIN_STICKERS = 30;
const MAX_STICKERS = 30;
const EXTRA = 4;
const DOWNLOAD_BATCH = 5;
const DOWNLOAD_TIMEOUT = 25000;
const REQUEST_TIMEOUT = 90000;
const MAX_STICKER_BYTES = 900 * 1024;
const SEND_DELAY = 500;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pluginConfig = {
  name: "pinpack",
  alias: ["ppack", "pinsticker", "pinsearchpack"],
  category: "sticker",
  description: "Cari minimal 10 gambar Pinterest lalu jadikan sticker pack",
  usage: ".pinpack <query> [jumlah]",
  example: ".pinpack kucing lucu 15",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 20,
  energi: 3,
  isEnabled: true,
};


function parseInput(text) {
  const tokens = String(text || "").trim().split(/\s+/).filter(Boolean);
  let count = MIN_STICKERS;
  if (tokens.length > 1 && /^\d{1,2}$/.test(tokens[tokens.length - 1])) {
    count = Number(tokens.pop());
  }
  count = Math.min(Math.max(count, MIN_STICKERS), MAX_STICKERS);
  return { query: tokens.join(" "), count };
}

function isWebp(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length > 12 &&
    buf.slice(0, 4).toString() === "RIFF" &&
    buf.slice(8, 12).toString() === "WEBP"
  );
}

async function fetchFromCloud(query, count) {
  const res = await axios.get(API_URL, {
    params: { query, count, format: "json", fit: "contain" },
    timeout: REQUEST_TIMEOUT,
    validateStatus: () => true,
  });
  const data = res.data;
  if (res.status !== 200 || !data || data.status !== true) {
    const err = new Error((data && (data.error || data.message)) || `HTTP ${res.status}`);
    err.httpStatus = res.status;
    throw err;
  }
  return (data.result?.stickers || []).filter((s) => s?.url);
}

async function fetchFromFallback(query) {
  const data = await f(`${FALLBACK_URL}?query=${encodeURIComponent(query)}`);
  return (data?.data || [])
    .filter((x) => x?.image_url)
    .map((x) => ({ id: x.image_url, url: x.image_url, external: true }));
}

async function downloadBuffer(url) {
  const get = (u) =>
    axios.get(u, {
      responseType: "arraybuffer",
      timeout: DOWNLOAD_TIMEOUT,
      validateStatus: () => true,
      headers: { "User-Agent": "Mozilla/5.0" },
    });

  const res = await get(url);

  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {}
  if (res.status !== 200) return null;
  const buf = Buffer.from(res.data);
  return buf.length > 100 ? buf : null;
}

async function toWebpSticker(buf) {
  if (isWebp(buf) && buf.length <= MAX_STICKER_BYTES) return buf;
  try {
    const sharp = await _sharp;
    for (const quality of [80, 60, 40]) {
      const out = await sharp(buf)
        .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality })
        .toBuffer();
      if (out.length <= MAX_STICKER_BYTES) return out;
    }
  } catch {}
  return null;
}

async function fillStickers(items, out, seen, target) {
  const fresh = items.filter((it) => {
    const key = it.id || it.pin || it.url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  for (let i = 0; i < fresh.length && out.length < target; i += DOWNLOAD_BATCH) {
    const batch = fresh.slice(i, i + DOWNLOAD_BATCH);
    const done = await Promise.all(
      batch.map(async (it) => {
        try {
          const raw = await downloadBuffer(it.url);
          return raw ? await toWebpSticker(raw) : null;
        } catch {
          return null;
        }
      }),
    );
    for (const buf of done) {
      if (buf && out.length < target) out.push(buf);
    }
  }
}

async function sendOneByOne(sock, m, buffers, packname, author) {
  let sent = 0;
  for (const buf of buffers) {
    try {
      let exifBuf = buf;
      try {
        exifBuf = await addExifToWebp(buf, { packname, author, emojis: ["❤"] });
      } catch {}
      await sock.sendMessage(
        m.chat,
        { sticker: exifBuf, contextInfo: { isForwarded: true, forwardingScore: 1 } },
        { quoted: m },
      );
      sent++;
      await sleep(SEND_DELAY);
    } catch {
      continue;
    }
  }
  return sent;
}

async function handler(m, { sock }) {
  const { query, count } = parseInput(m.args?.join(" ") || m.text);

  if (!query) {
    return m.reply(
      `── . 𝗣𝗜𝗡 𝗣𝗔𝗖𝗞 . ── 𝜗ৎ\n\n` +
        `Cari gambar Pinterest → jadikan sticker pack!\n\n` +
        `〔 Cara Pakai 〕---⬣\n` +
        `│   ${m.prefix}pinpack <query>\n` +
        `│   ${m.prefix}pinpack <query> <jumlah>\n` +
        `⬣\n\n` +
        `> Minimal ${MIN_STICKERS}, maksimal ${MAX_STICKERS} sticker (default ${MIN_STICKERS})\n\n` +
        `*${m.prefix}pinpack kucing lucu*\n` +
        `*${m.prefix}pinpack aesthetic 15*\n\n` +
        `.•`,
    );
  }

  await m.react("🕕");

  try {
    const out = [];
    const seen = new Set();

    try {
      const items = await fetchFromCloud(query, Math.min(count + EXTRA, MAX_STICKERS));
      await m.reply(
        `── . ──\n\n> Ditemukan *${items.length}* gambar untuk *${query}*\n> Mengonversi ke sticker pack... .•`,
      );
      await fillStickers(items, out, seen, count);

      if (out.length < MIN_STICKERS) {
        const more = await fetchFromCloud(query, MAX_STICKERS);
        await fillStickers(more, out, seen, count);
      }
    } catch (err) {
      if (err.httpStatus === 401 || err.httpStatus === 403) {
        await m.react("✘");
        return m.reply(`── . ──\n\n> Cloud API menolak request (akses ditolak). .•`);
      }
      if (err.httpStatus === 429) {
        await m.react("✘");
        return m.reply(`── . ──\n\n> Cloud API sedang kena batas. Coba lagi nanti. .•`);
      }
      console.error("[PinPack] Cloud API gagal:", err.message);
    }

    if (out.length < MIN_STICKERS) {
      try {
        const extra = await fetchFromFallback(query);
        await fillStickers(extra, out, seen, count);
      } catch (err) {
        console.error("[PinPack] Fallback gagal:", err.message);
      }
    }

    if (out.length < MIN_STICKERS) {
      await m.react("✘");
      return m.reply(
        `── . ──\n\n> Hanya dapat *${out.length}* sticker untuk *${query}*, kurang dari minimal ${MIN_STICKERS}.\n> Coba kata kunci lain. .•`,
      );
    }

    const packname = `Pinterest: ${query}`.slice(0, 60);
    const author = config.bot?.developer || config.sticker?.author || "Bot";

    try {
      await sock.sendStickerPack(m.chat, out, m, {
        name: packname,
        packname,
        publisher: author,
        author,
        description: `Sticker pack dari Pinterest: ${query}`,
        emojis: ["❤"],
      });
      await m.react("✓");
    } catch (packErr) {
      console.error("[PinPack] Pack gagal:", packErr.message);
      await m.reply(`── . ──\n\n> Pack gagal, mengirim satu per satu... .•`);

      const sent = await sendOneByOne(sock, m, out, packname, author);
      if (sent > 0) {
        await m.react("✓");
        await m.reply(`── . ──\n\n> Berhasil kirim *${sent}* sticker dari *${packname}* .•`);
      } else {
        await m.react("✘");
        await m.reply(`── . ──\n\n> Gagal mengirim sticker .•`);
      }
    }
  } catch (error) {
    console.error("[PinPack] Error:", error.message);
    await m.react("✘");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };