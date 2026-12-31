import instagramDownloader from "./ig.js";
import scrapePinterest from "./pindl.js";
import mediaDownloader from "./mediadl.js";
import { ytdownloaderVideo, ytdownloaderAudio } from "./ytdownloader.js";
import { ytdl2, readResultBuffer } from "./ytdl2.js";
import axios from "../compat/vendor/axios.js";
import * as cheerio from "../compat/vendor/cheerio.js";
import { dec } from "../compat/lib/secret.js";

const PLATFORM_DETECT = [
  { key: "instagram", patterns: ["instagram.com"] },
  { key: "youtube", patterns: ["youtube.com", "youtu.be"] },
  { key: "tiktok", patterns: ["tiktok.com", "vt.tiktok.com"] },
  { key: "facebook", patterns: ["facebook.com", "fb.watch", "fb.com"] },
  { key: "pinterest", patterns: ["pinterest.com", "pin.it"] },
  { key: "capcut", patterns: ["capcut.com"] },
  { key: "twitter", patterns: ["twitter.com", "x.com"] },
  { key: "threads", patterns: ["threads.net"] },
  { key: "reddit", patterns: ["reddit.com"] },
];

function detectPlatform(url) {
  const lower = (url || "").toLowerCase();
  for (const p of PLATFORM_DETECT) {
    if (p.patterns.some((pat) => lower.includes(pat))) return p.key;
  }
  return null;
}

async function handleInstagram(url) {
  const result = await instagramDownloader(url);
  const media = (result.media || []).map((item) => ({
    type: item.type === "video" || item.type === "mp4" ? "video" : "image",
    url: item.url,
  }));
  return {
    platform: "instagram",
    title: result.title || result.username || "Instagram",
    thumbnail: result.thumbnail || null,
    media,
  };
}

// Audio: ytdownloader dulu, cadangan ytdl2 mp3 (buffer kalau butuh header Referer/Origin)
async function youtubeAudio(url) {
  try {
    const r = await ytdownloaderAudio(url, { maxBytes: 20 * 1024 * 1024 });
    return { type: "audio", url: null, buffer: r.buffer, quality: "mp3" };
  } catch (_) {
    const r = await ytdl2(url, "mp3");
    if (!r?.status || !r.download) throw new Error(r?.mess || "audio gagal");
    if (r.headers && Object.keys(r.headers).length) {
      return { type: "audio", url: r.download, buffer: await readResultBuffer(r, { maxBytes: 20 * 1024 * 1024 }), quality: "mp3" };
    }
    return { type: "audio", url: r.download, quality: "mp3" };
  }
}

// Sumber 1: ytdownloader.tech (scraper JH a.k.a Dhika). Video 480p + audio, keduanya buffer.
async function youtubeViaYtdl2(url) {
  const [v, a] = await Promise.allSettled([
    ytdownloaderVideo(url, 480, { maxBytes: 40 * 1024 * 1024 }),
    youtubeAudio(url),
  ]);
  const media = [];
  if (v.status === "fulfilled") media.push({ type: "video", url: null, buffer: v.value.buffer, quality: "mp4" });
  if (a.status === "fulfilled") media.push(a.value);
  if (!media.length) throw new Error(v.reason?.message || a.reason?.message || "ytdownloader gagal");
  const vid = v.status === "fulfilled" ? v.value.videoId : null;
  return {
    platform: "youtube",
    title: v.status === "fulfilled" ? v.value.title : "YouTube",
    thumbnail: vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : null,
    media,
  };
}

// Sumber 2 (cadangan): mediadl.js
async function youtubeViaMediadl(url) {
  const data = await mediaDownloader(url);
  const downloads = data.downloads || [];

  const height = (d) => {
    const m = `${d.quality} ${d.label}`.match(/(\d{3,4})\s*p?/);
    return m ? Number(m[1]) : 0;
  };
  // Utamakan 720p (ukuran masih wajar untuk WhatsApp), lalu turun, baru yang lebih tinggi
  const videoRank = (d) => {
    const h = height(d);
    if (h === 720) return 0;
    if (h > 0 && h < 720) return 1000 - h;
    if (h > 720) return 2000 + h;
    return 3000;
  };

  const bestVideo = downloads
    .filter((d) => d.type === "video" || d.type === "unknown")
    .sort((a, b) => videoRank(a) - videoRank(b))[0];
  const bestAudio = downloads.find((d) => d.type === "audio");

  const media = [];
  if (bestVideo?.url) media.push({ type: "video", url: bestVideo.url, quality: "mp4" });
  if (bestAudio?.url) media.push({ type: "audio", url: bestAudio.url, quality: "mp3" });

  if (!media.length) throw new Error("Gagal mengunduh konten YouTube");

  return {
    platform: "youtube",
    title: data.title || "YouTube",
    thumbnail: data.thumbnail || null,
    media,
  };
}

async function handleYoutube(url) {
  try {
    return await youtubeViaYtdl2(url);
  } catch (e1) {
    try {
      return await youtubeViaMediadl(url);
    } catch (e2) {
      throw new Error(`ytdownloader: ${e1.message} | mediadl: ${e2.message}`);
    }
  }
}

async function handleTiktok(url) {
  const domain = "https://www.tikwm.com/api/";
  const res = (
    await axios.post(
      domain,
      {},
      {
        headers: {
          Accept: "application/json, text/javascript, */*; q=0.01",
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Origin: "https://www.tikwm.com",
          Referer: "https://www.tikwm.com/",
          "User-Agent":
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36",
          "X-Requested-With": "XMLHttpRequest",
        },
        params: { url, count: 12, cursor: 0, web: 1, hd: 1 },
      },
    )
  ).data.data;

  const media = [];
  if (res?.duration === 0) {
    (res.images || []).forEach((v) => media.push({ type: "image", url: v }));
  } else {
    if (res?.hdplay)
      media.push({
        type: "video",
        url: "https://www.tikwm.com" + res.hdplay,
        quality: "HD",
      });
    if (res?.play)
      media.push({
        type: "video",
        url: "https://www.tikwm.com" + res.play,
        quality: "NoWM",
      });
  }

  return {
    platform: "tiktok",
    title: res?.title || "TikTok",
    thumbnail: res?.cover ? "https://www.tikwm.com" + res.cover : null,
    author: res?.author?.nickname || null,
    media,
  };
}

async function handleFacebook(url) {
  const { fbdown } = await import("../compat/vendor/btch-downloader.js");
  const data = await fbdown(url);
  if (!data?.status) throw new Error("Facebook API returned no data");
  const videoUrl = data.HD || data.Normal_video;
  if (!videoUrl) throw new Error("No video URL");
  return {
    platform: "facebook",
    title: data.title || "Facebook",
    thumbnail: data.thumbnail || null,
    media: [{ type: "video", url: videoUrl, quality: data.HD ? "HD" : "SD" }],
  };
}

async function handlePinterest(url) {
  const result = await scrapePinterest(url);
  if (!result?.media?.length) throw new Error("No media found");
  return {
    platform: "pinterest",
    title: result.title || "Pinterest",
    thumbnail: null,
    media: result.media.map((m) => ({
      type: m.type === "video" ? "video" : "image",
      url: m.url,
      quality: m.quality || null,
    })),
  };
}

async function handleCapcut(url) {
  const { capcut } = await import("../compat/vendor/btch-downloader.js");
  const data = await capcut(url);
  if (!data?.status || !data?.originalVideoUrl)
    throw new Error("No CapCut video");
  return {
    platform: "capcut",
    title: data.title || "CapCut",
    thumbnail: data.thumbnail || null,
    media: [{ type: "video", url: data.originalVideoUrl }],
  };
}

const SAVEFBS_HEADERS = {
  accept: "*/*",
  "content-type": "application/json",
  referer: "https://savefbs.com/all-in-one-video-downloader/",
  "user-agent":
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36",
};

async function handleSavefbs(url) {
  const BASE_URL = "https://savefbs.com/api/v1/aio";
  const infoRes = await fetch(`${BASE_URL}/html`, {
    method: "POST",
    headers: SAVEFBS_HEADERS,
    body: JSON.stringify({
      vid: url,
      prefix: "savefbs.com",
      ex: "",
      format: "",
    }),
  });
  const html = await infoRes.text();
  const $ = cheerio.load(html);

  const title = $("h3.text-sm").text().trim();
  const thumb = $("img.aio-thumbnail").attr("src");
  const token = $(".aio-format-btn").first().attr("data-loader-id");

  const formats = [];
  $(".aio-format-btn").each((_, el) => {
    const onclick = $(el).attr("onclick");
    const match = onclick?.match(/'([^']+)'/);
    if (match) formats.push(match[1]);
  });

  if (!token || !formats.length) throw new Error("Savefbs returned no data");

  const VIDEO_PRIORITY = ["1080", "720", "480", "360"];
  const AUDIO_FORMATS = ["mp3", "wav"];
  const bestVideo = VIDEO_PRIORITY.find((f) => formats.includes(f));
  const format =
    bestVideo || formats.find((f) => !AUDIO_FORMATS.includes(f)) || formats[0];

  const dlRes = await fetch(`${BASE_URL}/download`, {
    method: "POST",
    headers: SAVEFBS_HEADERS,
    body: JSON.stringify({ token, format }),
  });
  const dlData = await dlRes.json();
  const downloadUrl = dlData?.url || dlData?.download || dlData?.data?.url;
  if (!downloadUrl) throw new Error("Savefbs no download URL");

  const isAudio = AUDIO_FORMATS.includes(format);
  return {
    platform: "savefbs",
    title: title || "Downloaded",
    thumbnail: thumb || null,
    media: [
      { type: isAudio ? "audio" : "video", url: downloadUrl, quality: format },
    ],
  };
}

const THERESAV_API = "https://api.theresav.eu/api/download/aio";

const THERESAV_APIKEY_ENC = "PQIROwgAbCQ/AgYR";
const THERESAV_APIKEY = dec(THERESAV_APIKEY_ENC);

async function handleTheresav(url) {
  const endpoint = `${THERESAV_API}?url=${encodeURIComponent(url)}`;
  const res = await fetch(endpoint, {
    headers: { "x-apikey": THERESAV_APIKEY },
  });
  if (!res.ok) throw new Error(`Theresav HTTP ${res.status}`);

  const json = await res.json();
  if (!json?.status || !json?.result) throw new Error("Theresav API gagal");

  const result = json.result;
  const medias = Array.isArray(result.medias) ? result.medias : [];
  if (!medias.length) throw new Error("Theresav: media kosong");

  const media = medias
    .filter((m) => m?.url)
    .map((m) => ({
      type: m.type === "audio" ? "audio" : m.type === "image" ? "image" : "video",
      url: m.url,
      quality: m.quality || null,
    }));

  if (!media.length) throw new Error("Theresav: media kosong");

  return {
    platform: result.platform || platform_fallback_label(url),
    title: result.title || "Downloaded",
    thumbnail: result.thumbnail || null,
    media,
  };
}

function platform_fallback_label(url) {
  return detectPlatform(url) || "theresav";
}

const PLATFORM_HANDLERS = {
  instagram: handleInstagram,
  youtube: handleYoutube,
  tiktok: handleTiktok,
  facebook: handleFacebook,
  pinterest: handlePinterest,
  capcut: handleCapcut,
  twitter: handleSavefbs,
  threads: handleSavefbs,
  reddit: handleSavefbs,
};

async function aiodl(url) {
  const platform = detectPlatform(url);
  if (!platform) throw new Error("Platform tidak dikenali");

  const handler = PLATFORM_HANDLERS[platform];
  if (!handler) throw new Error(`Handler untuk ${platform} tidak tersedia`);

  try {
    return await handler(url);
  } catch (err) {
    
    if (
      platform !== "twitter" &&
      platform !== "threads" &&
      platform !== "reddit"
    ) {
      try {
        return await handleSavefbs(url);
      } catch {}
    }

    try {
      return await handleTheresav(url);
    } catch {}

    throw err;
  }
}

export { aiodl, detectPlatform };