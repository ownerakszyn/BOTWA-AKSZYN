import axios from "../compat/vendor/axios.js";

/*
  - HARGAI WOY JANGAN DIHAPUS!
  - Skrep by *JH a.k.a DHIKA - FIONY BOT*
  - Credits to all Fiony's Bot Admin.
  Alur: POST /api/resolve -> POST /api/prepare -> GET /api/prepare?job= (poll sampai "ready") -> link unduh.
  Hanya SATU kualitas yang disiapkan (sesuai permintaan).
*/

const ASAL = "https://ytdownloader.tech";
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36",
  Accept: "*/*",
  "Accept-Language": "id-ID,id;q=0.9",
  "Sec-Ch-Ua": '"Chromium";v="147", "Not.A/Brand";v="8"',
  "Sec-Ch-Ua-Mobile": "?1",
  "Sec-Ch-Ua-Platform": '"Android"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
  Origin: ASAL,
  Referer: ASAL + "/",
};
const ID_RE = /(?:[?&]v=|youtu\.be\/|shorts\/|embed\/|live\/|\/v\/)([A-Za-z0-9_-]{11})/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractId(input) {
  const s = String(input || "").trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  return ID_RE.exec(s)?.[1] || null;
}

async function call(method, path, body, timeout) {
  try {
    return await axios.request({
      method,
      url: ASAL + path,
      data: body,
      timeout,
      validateStatus: () => true,
      headers: { ...HEADERS, ...(body ? { "Content-Type": "application/json" } : {}) },
    });
  } catch (e) {
    throw new Error(`ytdownloader tidak merespons (${e.message})`);
  }
}

const linkOf = (v) => (v && (v.url || (v.saveUrl ? ASAL + v.saveUrl : null))) || null;

async function resolve(videoId) {
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(i === 1 ? 2500 : 5000);
    const r = await call("post", "/api/resolve", { url: `https://www.youtube.com/watch?v=${videoId}` }, 25000);
    if (r.status === 200 && r.data?.videoId) return r.data;
    if (r.status !== 503) {
      throw new Error(String(r.data?.error || `Resolve ditolak (HTTP ${r.status})`).slice(0, 150));
    }
  }
  throw new Error("ytdownloader sedang sibuk (503)");
}

// persis yang diminta -> terbesar di bawahnya -> terendah
function pickFormat(meta, height) {
  const vids = (meta.video || [])
    .filter((v) => v?.height && v.formatId)
    .sort((a, b) => b.height - a.height);
  if (!vids.length) return null;
  return vids.find((v) => v.height === height) || vids.find((v) => v.height < height) || vids[vids.length - 1];
}

async function prepare(meta, f, maxPoll = 40, media = "video") {
  const views = meta.prepared?.views || {};
  const v = media === "audio" ? views.audio || views["audio:" + (f.bitrate || f.abr || "")] : views["video:" + f.height];
  if (v?.job && linkOf(v)) return linkOf(v);

  const st = await call("post", "/api/prepare", { videoId: meta.videoId, formatId: f.formatId, media }, 30000);
  if (!st.data?.job) throw new Error(String(st.data?.error || "ytdownloader tidak memberi job").slice(0, 150));

  let d = st.data.status === "ready" ? st.data : null;
  for (let i = 0; !d && i < maxPoll; i++) {
    await sleep(3000);
    const p = await call("get", "/api/prepare?job=" + encodeURIComponent(st.data.job), null, 20000);
    if (p.status === 429) continue;
    if (p.status === 404) break;
    if (p.data?.status === "failed" || p.data?.status === "error") {
      throw new Error(String(p.data?.error || "ytdownloader gagal menyiapkan video").slice(0, 150));
    }
    if (p.data?.status === "ready") d = p.data;
  }
  const link = d && linkOf(d);
  if (!link) throw new Error("ytdownloader belum selesai menyiapkan video");
  return link;
}

/**
 * Ambil video MP4 sebagai buffer.
 * @returns {{buffer:Buffer,title:string,height:number,videoId:string,available:number[]}}
 */
async function ytdownloaderVideo(url, quality = 480, { maxBytes = 60 * 1024 * 1024, maxSeconds = 1200 } = {}) {
  const videoId = extractId(url);
  if (!videoId) throw new Error("Link YouTube tidak valid");

  const meta = await resolve(videoId);
  if (meta.durationSeconds > maxSeconds) {
    throw new Error(`Video terlalu panjang (maks ${Math.round(maxSeconds / 60)} menit)`);
  }
  const f = pickFormat(meta, Number(quality));
  if (!f) throw new Error("Tidak ada format video tersedia");
  if (f.sizeBytes && f.sizeBytes > maxBytes) {
    throw new Error(`Ukuran ${(f.sizeBytes / 1048576).toFixed(1)} MB melebihi batas ${Math.round(maxBytes / 1048576)} MB, pilih resolusi lebih rendah`);
  }

  const link = await prepare(meta, f);
  const res = await axios
    .get(link, {
      responseType: "arraybuffer",
      timeout: 120000,
      maxRedirects: 5,
      maxContentLength: maxBytes,
      maxBodyLength: maxBytes,
      headers: { ...HEADERS, "Sec-Fetch-Dest": "video", "Sec-Fetch-Mode": "navigate" },
    })
    .catch((e) => {
      throw new Error("Gagal mengunduh file" + (e.response ? ` (HTTP ${e.response.status})` : `: ${e.message}`));
    });

  if (/text\/html|json/i.test(String(res.headers["content-type"] || ""))) {
    throw new Error("Link kedaluwarsa (server membalas halaman, bukan video)");
  }
  const buffer = Buffer.from(res.data);
  if (buffer.length < 100_000) throw new Error("File video terlalu kecil/rusak");

  return {
    buffer,
    title: meta.title || "YouTube",
    height: f.height,
    videoId,
    available: [...new Set((meta.video || []).map((v) => v.height).filter(Boolean))].sort((a, b) => a - b),
  };
}

/**
 * Ambil audio (MP3/M4A) sebagai buffer. Format audio terbaik dari ytdownloader dipilih otomatis.
 * @returns {{buffer:Buffer,title:string,videoId:string,ext:string}}
 */
async function ytdownloaderAudio(url, { maxBytes = 20 * 1024 * 1024, maxSeconds = 1200 } = {}) {
  const videoId = extractId(url);
  if (!videoId) throw new Error("Link YouTube tidak valid");

  const meta = await resolve(videoId);
  if (meta.durationSeconds > maxSeconds) {
    throw new Error(`Video terlalu panjang (maks ${Math.round(maxSeconds / 60)} menit)`);
  }
  const list = (Array.isArray(meta.audio) ? meta.audio : meta.audio ? [meta.audio] : [])
    .filter((a) => a?.formatId)
    .sort((a, b) => (b.bitrate || b.abr || 0) - (a.bitrate || a.abr || 0));
  const f = list[0];
  if (!f) throw new Error("Tidak ada format audio tersedia");

  const link = await prepare(meta, f, 40, "audio");
  const res = await axios
    .get(link, {
      responseType: "arraybuffer",
      timeout: 120000,
      maxRedirects: 5,
      maxContentLength: maxBytes,
      maxBodyLength: maxBytes,
      headers: { ...HEADERS, "Sec-Fetch-Dest": "audio", "Sec-Fetch-Mode": "navigate" },
    })
    .catch((e) => {
      throw new Error("Gagal mengunduh audio" + (e.response ? ` (HTTP ${e.response.status})` : `: ${e.message}`));
    });
  if (/text\/html|json/i.test(String(res.headers["content-type"] || ""))) {
    throw new Error("Link kedaluwarsa (server membalas halaman, bukan audio)");
  }
  const buffer = Buffer.from(res.data);
  if (buffer.length < 10_000) throw new Error("File audio terlalu kecil/rusak");
  return { buffer, title: meta.title || "YouTube", videoId, ext: f.ext || "mp3" };
}

export { ytdownloaderVideo, ytdownloaderAudio, extractId };
export default ytdownloaderVideo;
