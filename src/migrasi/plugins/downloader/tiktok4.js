import axios from "../../compat/vendor/axios.js";
import crypto from "crypto";
import { generateWAMessage, generateWAMessageFromContent, jidNormalizedUser } from "../../compat/vendor/baileys.js";

const pluginConfig = {
  name: "tiktok4",
  alias: ["tt4", "tiktok4", "vt4"],
  category: "downloader",
  description: "Mengunduh Video, Audio, atau Foto Slide (carousel) dari TikTok via API Cloud",
  usage: ".tiktok4 <url_tiktok>",
  example: ".tiktok4 https://vt.tiktok.com/ZSbFpJ7mT/",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 1,
  isEnabled: true,
};

const API_URL = "https://api.bot.invalid/downloader/tiktok";
const ALBUM_CHUNK = 10; // maksimal foto per album WhatsApp
const IMG_EXT = /\.(jpe?g|png|webp|heic|avif)(\?|$)/i;
const VID_EXT = /\.(mp4|mov|webm)(\?|$)/i;
const TT_LINK = /https?:\/\/(?:[\w-]+\.)*(?:tiktok\.com|tt\.site)\/[^\s]+/i;
const PHOTO_TYPE = /image|photo|slide|carousel/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Ambil URL string dari berbagai bentuk item (string / object)
function pickUrl(item) {
  if (!item) return null;
  if (typeof item === "string") return item;
  if (Array.isArray(item)) return pickUrl(item[0]);
  return (
    item.url ||
    item.display_url ||
    item.image_url ||
    item.imageUrl ||
    item.download_url ||
    item.src ||
    item.link ||
    pickUrl(item.url_list) ||
    pickUrl(item.urlList) ||
    pickUrl(item.imageURL) ||
    pickUrl(item.display_image) ||
    null
  );
}

// Kumpulkan semua foto slide dari berbagai kemungkinan struktur respon
function extractImages(result, photoType) {
  const candidates = [
    result.images,
    // API cloud: untuk post foto, `download` berisi daftar foto yang sama
    photoType ? result.download : null,
    result.photos,
    result.pictures,
    result.slides,
    result.slide,
    result.slideshow,
    result.image_post?.images,
    result.imagePost?.images,
    result.image_data?.no_watermark_image_list,
    result.media?.images,
    result.media?.photos,
  ];

  // media berupa array campuran -> ambil yang bertipe foto saja
  if (Array.isArray(result.media)) {
    candidates.push(
      result.media.filter((x) => {
        const t = typeof x === "object" ? String(x.type || "").toLowerCase() : "";
        const u = pickUrl(x) || "";
        return t === "image" || t === "photo" || (!t && IMG_EXT.test(u));
      })
    );
  }

  for (const c of candidates) {
    if (!c) continue;
    const arr = Array.isArray(c) ? c : [c];
    const urls = arr
      .map(pickUrl)
      .filter((u) => typeof u === "string" && /^https?:\/\//i.test(u) && !VID_EXT.test(u));
    if (urls.length) return [...new Set(urls)];
  }
  return [];
}

function extractVideo(result) {
  const list = [
    result.no_watermark,
    result.video,
    result.play,
    result.nowm,
    result.nwm,
    result.hd,
    result.download_url,
    result.video_data?.nwm,
    result.video_data?.wm,
    typeof result.media === "string" ? result.media : null,
    Array.isArray(result.media) ? pickUrl(result.media.find((x) => VID_EXT.test(pickUrl(x) || "")) || result.media[0]) : null,
    result.url,
    result.with_watermark,
  ];
  for (const v of list) {
    const u = pickUrl(v);
    if (typeof u === "string" && /^https?:\/\//i.test(u) && !IMG_EXT.test(u)) return u;
  }
  return null;
}

function extractMusic(result) {
  const u =
    pickUrl(result.music) ||
    pickUrl(result.audio) ||
    pickUrl(result.music_info?.play) ||
    pickUrl(result.music_info?.url) ||
    pickUrl(result.play_audio);
  return u && /^https?:\/\//i.test(u) ? u : null;
}

async function downloadBuffer(url) {
  const { data } = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 30000,
    headers: { "User-Agent": "Mozilla/5.0", Referer: "https://www.tiktok.com/" },
  });
  return Buffer.from(data);
}

// Kirim foto slide sebagai ALBUM (carousel WhatsApp), per 10 foto.
// Pakai cara yang sama dengan plugin tiktokfoto / auto-download bot ini (paket "bot"): pesan pembuka albumMessage,
// lalu tiap foto di-relay dengan messageAssociation ke pembuka. Foto diunduh dulu jadi buffer supaya album tidak setengah jadi.
// Kalau album gagal -> kirim satu-satu.
async function sendSlides(conn, m, images, caption) {
  let sent = 0;

  for (let start = 0; start < images.length; start += ALBUM_CHUNK) {
    const chunk = images.slice(start, start + ALBUM_CHUNK);
    const label = (i) => (start + i === 0 ? caption : i === 0 ? `🖼️ *Slide ${start + 1}-${start + chunk.length}/${images.length}*` : undefined);

    const buffers = await Promise.all(chunk.map((u) => downloadBuffer(u).catch(() => null)));
    const items = [];
    buffers.forEach((buf, i) => {
      if (buf && buf.length > 1000) items.push({ image: buf, caption: label(i), idx: i });
    });
    if (!items.length) continue;

    let delivered = 0;
    // Album WhatsApp butuh minimal 2 media; 1 foto dikirim biasa
    if (items.length >= 2) {
      try {
        const opener = await generateWAMessageFromContent(
          m.chat,
          {
            messageContextInfo: { messageSecret: crypto.randomBytes(32) },
            albumMessage: { expectedImageCount: items.length, expectedVideoCount: 0 },
          },
          { userJid: jidNormalizedUser(conn.user.id), quoted: m, upload: conn.waUploadToServer }
        );
        await conn.relayMessage(opener.key.remoteJid, opener.message, { messageId: opener.key.id });

        for (const it of items) {
          const msg = await generateWAMessage(
            opener.key.remoteJid,
            { image: it.image, ...(it.caption ? { caption: it.caption } : {}) },
            { upload: conn.waUploadToServer }
          );
          msg.message.messageContextInfo = {
            messageSecret: crypto.randomBytes(32),
            messageAssociation: { associationType: 1, parentMessageKey: opener.key },
          };
          await conn.relayMessage(msg.key.remoteJid, msg.message, { messageId: msg.key.id });
          delivered++;
          await sleep(300);
        }
      } catch (e) {
        console.error("[TikTok4] Gagal kirim album:", e);
      }
    }
    sent += delivered;

    // Cadangan: kirim satu-satu foto yang belum terkirim lewat album
    for (const it of items.slice(delivered)) {
      try {
        await conn.sendMessage(m.chat, { image: it.image, caption: it.caption || `🖼️ *Slide ${start + it.idx + 1}/${images.length}*` }, { quoted: m });
        sent++;
      } catch (e) {
        console.error(`[TikTok4] Gagal kirim slide ${start + it.idx + 1}:`, e.message);
      }
      await sleep(700);
    }
    if (start + ALBUM_CHUNK < images.length) await sleep(1000);
  }
  return sent;
}

async function handler(m, ctx) {
  const { sock, args, prefix, command } = ctx;
  const conn = sock || m.conn;

  // 1. Validasi Input URL (ambil link dari teks / reply)
  const raw = (args || []).join(" ") || (m.quoted && (m.quoted.text || m.quoted.caption)) || "";
  const url = ((raw.match(TT_LINK) || [])[0] || "").replace(/[)\]}>.,!?;:]+$/, "");

  if (!url) {
    return m.reply(
      `❌ *URL TikTok tidak ditemukan!*\n\n` +
        `> *Penggunaan:* \`${prefix + command} <link_tiktok>\`\n` +
        `> *Contoh:* \`${prefix + command} https://vt.tiktok.com/ZSbFpJ7mT/\``
    );
  }

  await m.react("⏳");

  try {
    // 2. Request ke API Cloud (server bisa mencoba beberapa sumber, jadi timeout dibuat longgar)
    let res;
    try {
      ({ data: res } = await axios.get(API_URL, { params: { url }, timeout: 60000 }));
    } catch (e) {
      const apiErr = e.response?.data?.error;
      throw new Error(apiErr || e.message);
    }

    if (!res) {
      await m.react("❌");
      return m.reply("⚠️ API tidak mengembalikan respon.");
    }
    if (res.status === false) {
      await m.react("❌");
      return m.reply(`⚠️ ${res.error || "API gagal mengambil data TikTok."}`);
    }

    const result = res.data || res.result || res;

    const title = String(result.title || result.desc || result.caption || result.description || "TikTok Downloader").slice(0, 300);
    const authorRaw = result.author?.nickname || result.author?.username || result.author || result.nickname || "TikTok User";
    const author = typeof authorRaw === "object" ? authorRaw.name || "TikTok User" : authorRaw;
    const username = result.username || result.author?.unique_id || "";
    const authorText = username ? `${author} (@${username})` : author;

    // 3. Tentukan tipe konten dulu: video ya video, foto/slide ya foto
    const type = String(result.type || result.media_type || result.mediaType || "").toLowerCase();
    const photoType = PHOTO_TYPE.test(type);
    const allImages = extractImages(result, photoType);
    const videoUrl = extractVideo(result);

    let isPhoto;
    if (photoType) isPhoto = allImages.length > 0;
    else if (/video/.test(type)) isPhoto = false;
    else if (allImages.length && videoUrl) isPhoto = allImages.length > 1; // 1 gambar + video = cover, bukan slide
    else isPhoto = allImages.length > 0;

    const images = isPhoto ? allImages : [];

    // 4. FOTO SLIDE / CAROUSEL -> album
    if (images.length > 0) {
      const caption =
        `📸 *TikTok Photo Slide*\n\n` +
        `> 👤 *Author:* ${authorText}\n` +
        `> 📝 *Title:* ${title}\n` +
        `> 🖼️ *Jumlah:* ${images.length} foto`;

      const sent = await sendSlides(conn, m, images, caption);

      // Audio / musik slide
      const musicUrl = extractMusic(result);
      if (musicUrl && sent > 0) {
        try {
          await conn.sendMessage(m.chat, { audio: { url: musicUrl }, mimetype: "audio/mpeg", ptt: false }, { quoted: m });
        } catch (e) {
          console.error("[TikTok4] Gagal kirim audio:", e.message);
        }
      }

      if (sent === 0) {
        await m.react("❌");
        return m.reply("❌ Gagal mengirim semua foto, coba lagi nanti.");
      }
      if (sent < images.length) await m.reply(`⚠️ ${images.length - sent} dari ${images.length} foto gagal dikirim.`);

      await m.react("✅");
      return;
    }

    // 5. VIDEO
    if (videoUrl) {
      const captionText =
        `🎵 *TIKTOK DOWNLOADER*\n\n` +
        `👤 *Author:* ${authorText}\n` +
        `📝 *Title:* ${title}\n\n` +
        `> _Powered by api.bot.invalid_`;

      try {
        await conn.sendMessage(m.chat, { video: { url: videoUrl }, caption: captionText }, { quoted: m });
      } catch {
        await conn.sendMessage(m.chat, { video: await downloadBuffer(videoUrl), mimetype: "video/mp4", caption: captionText }, { quoted: m });
      }
      await m.react("✅");
      return;
    }

    // Debug: tampilkan key respon biar gampang cek struktur API
    console.log("[TikTok4] Struktur respon tidak dikenal, keys:", Object.keys(result));
    await m.react("❌");
    return m.reply("❌ Struktur respon API berubah atau media tidak ditemukan.");
  } catch (err) {
    console.error("[TikTok4 API Error]", err);
    await m.react("❌");
    return m.reply(`⚠️ *Terjadi kesalahan sistem:*\n> ${err.message || err}`);
  }
}

export { pluginConfig as config, handler };