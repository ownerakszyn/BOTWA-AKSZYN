// YouTube Downloader V2 (savetube).
// HARGAI WOY JANGAN DIHAPUS! Skrep by JH a.k.a DHIKA - FIONY BOT. Credits to all Fiony's Bot Admin.
// Jalan langsung di bot (port dari lib/jhdl.js); kalau gagal, cadangannya API Cloud /downloader/youtubev2.
import axios from "../compat/vendor/axios.js";
import crypto from "crypto";

const API = "https://api.bot.invalid/downloader/youtubev2";
const YT_RE = /(^|\/\/|\.)(youtube\.com|youtu\.be)\//i;
const ST_KEY = "C5D58EF67A7584E4A29F6C35BBC4EB12";
const ST_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36",
  "Accept-Language": "id-ID,id;q=0.9",
  "Sec-Ch-Ua": '"Chromium";v="147", "Not.A/Brand";v="8"',
  "Sec-Ch-Ua-Mobile": "?1",
  "Sec-Ch-Ua-Platform": '"Android"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "cross-site",
  Origin: "https://ytshortdown.com",
  Referer: "https://ytshortdown.com/",
};

function stDecrypt(b64) {
  const raw = Buffer.from(String(b64).replace(/\s/g, ""), "base64");
  if (raw.length < 17) throw new Error("data enkripsi kepotong");
  const d = crypto.createDecipheriv("aes-128-cbc", Buffer.from(ST_KEY, "hex"), raw.subarray(0, 16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(16)), d.final()]).toString("utf8"));
}

async function viaLocal(url, format, signal) {
  if (!YT_RE.test(url)) throw new Error("bukan link YouTube");
  const cdnRes = await axios.get("https://media.savetube.vip/api/random-cdn", {
    headers: { ...ST_HEADERS, Accept: "*/*" }, timeout: 30000, signal, validateStatus: () => true,
  });
  const cdn = cdnRes.data?.cdn;
  if (!cdn) throw new Error("gagal dapat CDN savetube");

  const post = (p, body, timeout) =>
    axios.post(`https://${cdn}${p}`, body, {
      headers: { ...ST_HEADERS, Accept: "application/json, text/plain, */*", "Content-Type": "application/json" },
      timeout, signal, validateStatus: () => true,
    });

  const info = await post("/v2/info", { url }, 60000);
  if (!info.data?.status || !info.data?.data) throw new Error(info.data?.message || "info video tidak terbaca");
  const meta = stDecrypt(info.data.data);
  if (!meta?.key) throw new Error("key video tidak ketemu");

  const isAudio = format === "mp3";
  let downloadType = "audio";
  let quality = String(meta.audio_formats?.[0]?.quality || 128);
  if (!isAudio) {
    downloadType = "video";
    const vids = [...new Map((meta.video_formats || []).map((v) => [v.height, v])).values()].sort((a, b) => b.height - a.height);
    if (!vids.length) throw new Error("format video kosong");
    const want = String(format).replace(/p$/, "");
    const pick = vids.find((v) => String(v.height) === want || String(v.quality) === want)
      || vids.find((v) => v.height === meta.default_selected) || vids[0];
    quality = String(pick.height);
  }

  const res = await post("/download", { downloadType, quality, key: meta.key }, 120000);
  const download = res.data?.data?.downloadUrl;
  if (!res.data?.status || !download) throw new Error(res.data?.message || `gagal siapkan link ${downloadType} ${quality}`);
  return { download, title: meta.title, thumbnail: meta.thumbnail, duration: meta.duration, format: isAudio ? "mp3" : "mp4", quality };
}

async function viaApi(url, format, signal) {
  const isAudio = format === "mp3";
  const params = { url };
  if (!isAudio) params.quality = String(format);
  const { data } = await axios.get(API, { params, timeout: 60000, signal }).catch((e) => {
    throw new Error(e.response?.data?.error || e.response?.data?.message || e.message);
  });
  if (!data?.status) throw new Error(data?.error || data?.message || "gagal");
  const r = data.result || {};
  const pick = isAudio ? r.audio : r.video;
  if (!pick?.downloadUrl) throw new Error(`link ${isAudio ? "audio" : "video"} kosong`);
  return { download: pick.downloadUrl, title: r.title, thumbnail: r.thumbnail, duration: r.duration, format: isAudio ? "mp3" : "mp4", quality: pick.quality };
}

/**
 * @param {string} videoUrl  link YouTube
 * @param {string} format    "mp3" -> audio, angka ("360"/"480"/"720") -> video
 */
export async function ytV2(videoUrl, format = "mp3", { signal } = {}) {
  const errs = [];
  for (const [name, fn] of [["savetube", viaLocal], ["api-cloud", viaApi]]) {
    try {
      return await fn(videoUrl, format, signal);
    } catch (e) {
      if (signal?.aborted) throw new Error("Dibatalkan");
      errs.push(`${name}: ${e.message}`);
    }
  }
  throw new Error(`youtubev2: ${errs.join(" | ")}`);
}

export default ytV2;
