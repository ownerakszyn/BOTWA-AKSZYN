import { tiktokScrape } from "../../scraper/tiktok.js";

const UA =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36";

// Semua bentuk link: tiktok.com (www/vm/vt/m, /t/xxx) dan tt.site
const TT_URL_REGEX = /https?:\/\/(?:[\w-]+\.)?(?:tiktok\.com|tt\.site)\/[^\s]+/i;

function extractTikTokUrl(input) {
  const match = String(input || "").match(TT_URL_REGEX);
  return match ? match[0].replace(/[)\]}>.,!?]+$/, "") : null;
}

function formatNumber(n = 0) {
  return Number(parseInt(n) || 0)
    .toLocaleString()
    .replace(/,/g, ".");
}

function formatDate(n, locale = "en") {
  return new Date(n).toLocaleDateString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
}

/*
============================
  SUMBER DATA
============================
Scraper: src/scraper/tiktok.js (tikwm -> siputzx -> tikvclip -> aweme -> halaman TikTok).
Hasilnya dipetakan ke bentuk yang dipakai handler di bawah:
{ title, region, taken_at, duration, durations, data:[{type,url}],
  music_info:{title,author,url}, stats:{...}, author:{nickname,fullname} }
*/
function toLegacy(r) {
  const isPhoto = r.type === "photo";
  const data = isPhoto
    ? r.images.map((u) => ({ type: "photo", url: u }))
    : [
        r.hd && { type: "nowatermark_hd", url: r.hd },
        r.no_watermark && { type: "nowatermark", url: r.no_watermark },
        r.with_watermark && { type: "watermark", url: r.with_watermark },
      ].filter(Boolean);
  const dur = isPhoto ? 0 : r.duration || 0;
  return {
    title: r.title,
    region: r.region || "-",
    taken_at: r.created_at ? formatDate(new Date(r.created_at).getTime()) : "-",
    durations: dur,
    duration: dur + " Seconds",
    data,
    music_info: {
      title: r.music_info?.title || "-",
      author: r.music_info?.author || "-",
      url: r.music || null,
    },
    stats: {
      views: formatNumber(r.stats.play),
      likes: formatNumber(r.stats.like),
      comment: formatNumber(r.stats.comment),
      share: formatNumber(r.stats.share),
      download: formatNumber(r.stats.download),
    },
    author: { fullname: r.username || "-", nickname: r.author || "-" },
  };
}

async function getTikTok(url) {
  try {
    return toLegacy(await tiktokScrape(url));
  } catch (e) {
    console.error("[tt] scraper gagal:", e.message);
    return null;
  }
}

/*
============================
  PILIH & UNDUH KUALITAS TERBAIK
============================
Urutan tipe saja tidak menjamin kualitas (sumber HD kadang kosong atau
justru lebih kecil), jadi tiap kandidat dicek ukuran aslinya lewat HEAD
dan yang terbesar (bitrate tertinggi) dipakai. Video lalu diunduh utuh
sebagai buffer supaya dikirim apa adanya, tanpa re-encode.
*/
const MAX_VIDEO_BYTES = 90 * 1024 * 1024;
const DL_HEADERS = { "User-Agent": UA, Referer: "https://www.tiktok.com/" };

async function probeSize(url) {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      headers: DL_HEADERS,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return 0;
    return Number(res.headers.get("content-length")) || 1;
  } catch {
    return 0;
  }
}

async function pickBestVideo(items) {
  const cands = items.filter((e) => e.type !== "watermark");
  if (cands.length <= 1) return cands[0] || items[0];
  const sized = await Promise.all(
    cands.map(async (e) => ({ e, size: await probeSize(e.url) })),
  );
  const alive = sized.filter((x) => x.size > 0);
  if (!alive.length) return cands[0];
  // Ukuran sama / tidak diketahui -> utamakan HD
  alive.sort(
    (a, b) =>
      b.size - a.size ||
      (b.e.type === "nowatermark_hd") - (a.e.type === "nowatermark_hd"),
  );
  return alive[0].e;
}

async function downloadVideo(url) {
  const res = await fetch(url, {
    headers: DL_HEADERS,
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length")) || 0;
  if (len > MAX_VIDEO_BYTES) throw new Error("File terlalu besar");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1024 || buf.length > MAX_VIDEO_BYTES) {
    throw new Error("Ukuran video tidak valid");
  }
  return buf;
}

/*
============================
  KIRIM VIDEO (bar musik + tombol)
============================
*/
async function sendDocument(sock, m, media, caption, fileName) {
  return sock.sendMessage(
    m.chat,
    {
      document: media,
      mimetype: "video/mp4",
      fileName,
      caption,
    },
    { quoted: m },
  );
}

async function sendVideo(sock, m, media, caption, music, musicButton, docButton) {
  const buttons = docButton ? [musicButton, docButton] : [musicButton];
  try {
    return await sock.sendMessage(
      m.chat,
      {
        video: media,
        mimetype: "video/mp4",
        caption,
        interactiveButtons: buttons,
        streamingSidecar: Buffer.from("Omw4hLediba3yg==", "base64"),
        annotations: [
          {
            polygonVertices: [
              { x: 0, y: 0 },
              { x: 1000, y: 0 },
              { x: 1000, y: 1000 },
              { x: 0, y: 1000 },
            ],
            shouldSkipConfirmation: true,
            embeddedContent: {
              embeddedMusic: {
                musicContentMediaId: "1409620227516822",
                songId: "244215252974958",
                author: music.author,
                title: music.title,
                artistAttribution:
                  "https://whatsapp.com/channel/000000000000000000",
                countryBlocklist: "",
                isExplicit: false,
              },
            },
            embeddedAction: true,
          },
        ],
      },
      { quoted: m },
    );
  } catch (e) {
    console.error("[tt] gagal kirim dengan bar musik, fallback sendButton:", e.message);
    return sock.sendButton(m.chat, media.url || media, caption, m, {
      type: "video",
      buttons,
    });
  }
}

const pluginConfig = {
  name: ["tiktok", "tt", "ttmp4", "ttdoc"],
  alias: ["tiktokdl", "ttdown"],
  category: "download",
  description: "Download video/slide TikTok tanpa watermark (kualitas asli, .ttdoc = kirim sebagai dokumen)",
  usage: ".tiktok <url>",
  example: ".tiktok https://vt.tiktok.com/xxx",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};

async function handler(m, { sock }) {
  const prefix = m.prefix;
  const command = m?.command;
  const input = m.text?.trim() || m.quoted?.text || "";

  if (!input) {
    m.react("❌");
    return m.reply(
      `📌 Contoh: *${prefix + command} https://vt.tiktok.com/...*`,
    );
  }

  const url = extractTikTokUrl(input);
  if (!url) {
    m.react("❌");
    return m.reply(`❌ Link TikTok tidak valid.`);
  }

  m.react("🕕");
  try {
    const result = await getTikTok(url);

    if (!result) {
      m.react("❌");
      return m.reply(
        "Gagal mengambil data. Coba lagi nanti, atau bisa coba " +
          prefix +
          "tt2",
      );
    }

    const musicButton = {
      name: "quick_reply",
      buttonParamsJson: JSON.stringify({
        display_text: "🎵 Ambil Music",
        id: `${prefix}ttmp3 ${url}`,
      }),
    };

    const isPhoto = result.data[0]?.type === "photo";

    if (!isPhoto) {
      const videoItem = await pickBestVideo(result.data);

      const caption =
        `🎵 *𝗧 𝗜 𝗞 𝗧 𝗢 𝗞  -  𝗗 𝗢 𝗪 𝗡 𝗟 𝗢 𝗔 𝗗 𝗘 𝗥*\n\n` +
        `- Author: *${result.author.nickname}* (${result.author.fullname})\n` +
        `- Caption: ${result.title || "-"}\n` +
        `- Music: ${result.music_info.title} - ${result.music_info.author}\n` +
        `- Duration: ${result.duration}\n` +
        `- Uploaded: ${result.taken_at}\n` +
        `- Region: ${result.region}\n\n` +
        `*Statistik Video:*\n` +
        `- Views: *${result.stats.views}*\n` +
        `- Likes: *${result.stats.likes}*\n` +
        `- Comments: *${result.stats.comment}*\n` +
        `- Shares: *${result.stats.share}*\n` +
        `- Downloads: *${result.stats.download}*`;

      // Unduh utuh agar dikirim apa adanya; kalau gagal, biarkan WhatsApp tarik dari URL
      let media = { url: videoItem.url };
      try {
        media = await downloadVideo(videoItem.url);
      } catch (e) {
        console.error("[tt] unduh buffer gagal, pakai URL:", e.message);
      }

      if (command === "ttdoc") {
        await sendDocument(
          sock,
          m,
          Buffer.isBuffer(media) ? media : { url: videoItem.url },
          caption,
          `tiktok_${Date.now()}.mp4`,
        );
      } else {
        const docButton = {
          name: "quick_reply",
          buttonParamsJson: JSON.stringify({
            display_text: "📁 Kirim Kualitas Asli (Dokumen)",
            id: `${prefix}ttdoc ${url}`,
          }),
        };
        await sendVideo(sock, m, media, caption, result.music_info, musicButton, docButton);
      }
    } else {
      const caption =
        `📸 *𝗧 𝗜 𝗞 𝗧 𝗢 𝗞  -  𝗗 𝗢 𝗪 𝗡 𝗟 𝗢 𝗔 𝗗 𝗘 𝗥*\n\n` +
        `- Author: *${result.author.nickname}* (${result.author.fullname})\n` +
        `- Caption: ${result.title || "-"}\n` +
        `- Music: ${result.music_info.title} - ${result.music_info.author}\n` +
        `- Uploaded: ${result.taken_at}\n` +
        `- Region: ${result.region}\n\n` +
        `*Statistik Konten:*\n` +
        `- Views: *${result.stats.views}*\n` +
        `- Likes: *${result.stats.likes}*\n` +
        `- Comments: *${result.stats.comment}*\n` +
        `- Shares: *${result.stats.share}*\n` +
        `- Downloads: *${result.stats.download}*`;

      const slides = result.data.map((zan, idx) => ({
        image: { url: zan.url },
        caption: idx === 0 ? caption : "",
      }));

      await sock.sendMessage(
        m.chat,
        { albumMessage: slides },
        { quoted: m },
      );

      await sock.sendButton(
        m.chat,
        null,
        `📸 Slide berhasil dikirim!\nTekan tombol di bawah untuk ambil music.`,
        m,
        { buttons: [musicButton] },
      );
    }
    m.react("✅");
  } catch (e) {
    console.error("[tt] gagal:", e);
    m.react("❌");
    m.reply("Coba lagi nanti, atau bisa coba " + prefix + "tt2");
  }
}

export { pluginConfig as config, handler };