import axios from "../compat/vendor/axios.js";
import { ytSearchFirstYt } from "./ytplay.js";
import { ytV2 } from "./ytv2.js";
import crypto from "crypto";

/**
 * ytdl2 - downloader YouTube tanpa yt-dlp / ffmpeg / cookies.
 * Gabungan handler REST downloader (ytmp3pc -> nevercap [video] -> savetube) dan handler pencarian ytplay.
 *
 * Input boleh link, ID 11 karakter, ATAU judul / kata kunci (dicari dulu langsung ke halaman hasil
 * YouTube, hasil pertama yang bukan live dipakai). Kalau pemanggil sudah punya link (mis. plugin yang
 * menampilkan kartu info dulu), kirim link-nya saja supaya tidak mencari dua kali.
 *
 * Urutan sumber:
 *   mp3 : youtubev2 -> ytmp3pc -> savetube
 *   mp4 : youtubev2 -> ytmp3pc -> nevercap.ai -> savetube
 *
 * Hasil (status true):
 *   { status, source, title, author, videoId, url, thumbnail, duration(detik), format, requested,
 *     quality, size, cached, download, headers, query }
 *   - `download` selalu LINK web (bukan file lokal). Sebagian sumber (ytmp3pc) mewajibkan header
 *     Referer/Origin, header itu ada di `headers`. Pakai readResultBuffer(result) untuk mengambil
 *     buffer, header dikirim otomatis.
 * Hasil gagal: { status: false, mess }
 *
 * Env (opsional): YTDL2_SOURCE (paksa satu sumber: youtubev2 | ytmp3pc | nevercap | savetube)
 */

const ID_RE = /(?:[?&]v=|youtu\.be\/|shorts\/|embed\/|live\/|\/v\/)([A-Za-z0-9_-]{11})/;
const VALID_FORMATS = ["mp3", "mp4", "144", "240", "360", "480", "720", "1080"];
const UA = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36";
const PC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const WAIT_MS = 90_000; // total waktu tunggu semua sumber
const REQ_MS = 15_000; // batas satu request
const PC_BUDGET_MS = 35_000;
const V2_BUDGET_MS = 45_000;
const NEVERCAP_BUDGET_MS = 30_000;
const SEARCH_MS = 23_000;

const PC_SITE = "https://ytmp3pc.com";
const PC_INFO = "/hP2pPvYldCo";
const PC_CONV_ORIGIN = "https://nodex2.ytzyar.cc";
const PC_MUSIC = "https://ytzyar.cc";
const PC_BUCKET = "https://bucketx2.ytzyar.cc";
const AES_KEY_HEX = "C5D58EF67A7584E4A29F6C35BBC4EB12";

class DlError extends Error {
  constructor(message, status = 500, debug) {
    super(message);
    this.status = status;
    this.debug = debug;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractVideoId(input) {
  const s = String(input || "").trim();
  const m = s.match(ID_RE);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{11}$/.test(s) ? s : null;
}

function normalizeFormat(f) {
  const s = String(f || "mp3").trim().toLowerCase().replace(/p$/, "");
  return s || "mp3";
}

function checkAbort(signal) {
  if (signal?.aborted) throw new DlError("Dibatalkan", 499);
}

// ---------------------------------------------------------------------------
// Pencarian judul: youtube.com ada di modul terpisah (ytplay.js)
// ---------------------------------------------------------------------------
// Cadangan: modul pencarian bawaan bot.
async function searchFirstSafe(query) {
  const { ytSearch } = await import("./ytsearch-safe.js");
  const { videos } = await ytSearch(query);
  const v = (videos || []).find((x) => x.duration?.seconds > 0) || null;
  if (!v) return null;
  return {
    videoId: v.videoId,
    title: v.title,
    author: v.author?.name || undefined,
    duration: v.duration?.seconds || undefined,
    thumbnail: v.thumbnail || undefined,
  };
}

async function searchFirst(query, signal) {
  try {
    const hit = await ytSearchFirstYt(query, { signal });
    if (hit) return hit;
    console.error("[ytdl2] pencarian utama kosong, pakai ytsearch-safe");
    return await searchFirstSafe(query);
  } catch (e) {
    if (signal?.aborted) throw e;
    console.error(`[ytdl2] pencarian utama gagal (${e.message}), pakai ytsearch-safe`);
    return await searchFirstSafe(query);
  }
}

// ---------------------------------------------------------------------------
// Sumber 1: ytmp3pc
// ---------------------------------------------------------------------------
function pcToken(videoId) {
  const a = String(videoId).toLowerCase();
  let d = 0;
  for (let o = 0; o < a.length; o++) {
    d += a.charCodeAt(o);
    d += d << 10;
    d ^= d >>> 6;
  }
  d += d << 3;
  d ^= d >>> 11;
  d += d << 15;
  return d >>> 0;
}

const pcHeaders = (extra) => Object.assign({ Referer: `${PC_CONV_ORIGIN}/`, Origin: PC_CONV_ORIGIN }, extra || {});

async function pcJson(url, deadline, trace, step, signal, opts) {
  checkAbort(signal);
  const left = deadline - Date.now();
  if (left < 1500) throw new DlError("Waktu habis, coba lagi", 408, { step, trace });
  try {
    const r = await axios({
      url,
      method: (opts && opts.method) || "GET",
      data: opts && opts.body,
      headers: Object.assign({ "User-Agent": PC_UA }, opts && opts.headers),
      timeout: Math.min(REQ_MS, left),
      validateStatus: () => true,
      maxRedirects: 5,
      signal,
    });
    trace.push({ step, status: r.status });
    let j = r.data;
    if (typeof j === "string") {
      try { j = JSON.parse(j); } catch (_) { j = null; }
    }
    return { status: r.status, json: j && typeof j === "object" ? j : null, raw: typeof r.data === "string" ? r.data.slice(0, 160) : "" };
  } catch (e) {
    if (signal?.aborted) throw new DlError("Dibatalkan", 499);
    trace.push({ step, status: null, code: e.code, message: e.message });
    throw new DlError(
      e.code === "ECONNABORTED" ? "ytmp3pc tidak merespons" : "Gagal menghubungi ytmp3pc",
      e.code === "ECONNABORTED" ? 408 : 500,
      { step, trace },
    );
  }
}

async function ytdlYtmp3pc(videoId, format, quality, deadline, signal) {
  const trace = [];
  const kind = format === "mp3" ? "mp3" : "mp4";
  const tok = pcToken(videoId);

  const infoP = pcJson(`${PC_SITE}${PC_INFO}?v=${encodeURIComponent(videoId)}`, deadline, [], "info", signal, { headers: { Referer: `${PC_SITE}/` } })
    .then((r) => r.json)
    .catch(() => null);

  const availUrl = kind === "mp4"
    ? `${PC_BUCKET}/video/available-video?v=${encodeURIComponent(videoId)}&token=${tok}`
    : `${PC_MUSIC}/music/available-music?v=${encodeURIComponent(videoId)}&token=${tok}`;
  const av = await pcJson(availUrl, deadline, trace, "available", signal, { headers: pcHeaders({ "Content-Type": "application/json" }) });
  if (!av.json || !av.json.success) {
    const msg = (av.json && av.json.message) || av.raw;
    if (av.status === 404 || /Invalid JSON/i.test(msg || "")) {
      throw new DlError("ytmp3pc: video tidak didukung converter (restricted / region-block)", 500, { step: "available", trace, msg });
    }
    throw new DlError(`ytmp3pc: daftar kualitas gagal (HTTP ${av.status})`, 500, { step: "available", trace, msg });
  }
  const list = ((av.json.data && av.json.data.detail) || []).filter((d) => d && d.quality != null);
  if (!list.length) throw new DlError(`ytmp3pc: tidak ada kualitas ${kind} untuk video ini`, 500, { step: "available", trace });

  let pick;
  if (kind === "mp3") {
    const want = String(quality || "128");
    pick = list.find((d) => String(d.quality) === want) || list.find((d) => String(d.quality) === "128") || list[0];
  } else {
    const want = /^\d+$/.test(format) ? Number(format) : 720;
    pick = list
      .slice()
      .sort((a, b) => Math.abs(Number(a.quality) - want) - Math.abs(Number(b.quality) - want) || Number(b.quality) - Number(a.quality))[0];
  }
  const qStr = String(pick.quality);

  const base = kind === "mp4" ? "/video" : "/music";
  const pp = await pcJson(`${PC_BUCKET}${base}/pre-progress`, deadline, trace, "pre-progress", signal, {
    method: "POST",
    headers: pcHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ video_id: videoId, quality: qStr, sig: String(tok) }),
  });
  if (!pp.json) throw new DlError(`ytmp3pc: pre-progress gagal (HTTP ${pp.status})`, 500, { step: "pre-progress", trace, body: pp.raw });

  let dl = pp.json.download_url;
  const jobId = pp.json.data && pp.json.data.job_id;
  if (!dl && jobId) {
    while (Date.now() < deadline - 1500) {
      const pg = await pcJson(`${PC_BUCKET}${base}/progress?job_id=${encodeURIComponent(jobId)}&token=${tok}`, deadline, trace, "progress", signal, { headers: pcHeaders() });
      const j = pg.json;
      if (!j) throw new DlError(`ytmp3pc: progress gagal (HTTP ${pg.status})`, 500, { step: "progress", trace, body: pg.raw });
      if (j.download_url) {
        dl = j.download_url;
        break;
      }
      if (j.success === false || j.status === "error" || j.status === "failed" || (j.data && j.data.status === "failed")) {
        throw new DlError("ytmp3pc: konversi gagal di server (" + (j.message || "job failed") + ")", 500, { step: "progress", trace, j });
      }
      await sleep(1000);
    }
    if (!dl) throw new DlError("Konversi belum selesai, coba lagi sebentar", 408, { step: "progress", trace });
  }
  if (!dl) throw new DlError("ytmp3pc: download_url tidak ditemukan", 500, { step: "pre-progress", trace, pp: pp.json });

  const info = await infoP;
  const dec = (v) => String(v == null ? "" : v).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
  return {
    status: true,
    source: "ytmp3pc",
    title: (info && info.title && dec(info.title)) || null,
    videoId,
    author: (info && info.author && dec(info.author)) || undefined,
    thumbnail: (info && info.thumbnail) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration: (info && info.duration) || undefined,
    format: kind,
    requested: format,
    quality: kind === "mp3" ? `${qStr} kbps` : pick.quality_label || `${qStr}p`,
    size: pick.size || undefined,
    cached: !!pp.json.cached,
    download: dl,
    headers: pcHeaders(),
  };
}

// ---------------------------------------------------------------------------
// Sumber 2: nevercap.ai (video saja)
// ---------------------------------------------------------------------------
async function ytdlNevercap(videoId, format, deadline, signal) {
  const trace = [];
  const headers = { "content-type": "application/json", "user-agent": "Mozilla/5.0" };
  const post = async (step, url, body) => {
    checkAbort(signal);
    const left = deadline - Date.now();
    if (left < 1500) throw new DlError("Waktu habis, coba lagi", 408, { step, trace });
    try {
      const r = await axios.post(url, body, { headers, timeout: Math.min(REQ_MS, left), signal });
      trace.push({ step, status: r.status });
      return r.data;
    } catch (e) {
      if (signal?.aborted) throw new DlError("Dibatalkan", 499);
      const st = e.response && e.response.status;
      trace.push({ step, status: st || null, code: e.code, message: e.message });
      throw new DlError(
        st ? `nevercap membalas HTTP ${st}` : e.code === "ECONNABORTED" ? "nevercap tidak merespons" : "Gagal menghubungi nevercap",
        e.code === "ECONNABORTED" ? 408 : 500,
        { step, trace },
      );
    }
  };

  const start = await post("start", "https://nevercap.ai/wapi/fileServer/file/file/uploadUrlOpen", {
    url: `https://www.youtube.com/watch?v=${videoId}`,
    parentId: -1,
  });
  const id = start && start.data && start.data.id;
  if (!start || !start.success || !id) throw new DlError("nevercap gagal membuat tugas download", 500, { step: "start", trace, start });

  let meta = null;
  while (Date.now() < deadline - 1500) {
    const check = await post("status", "https://nevercap.ai/wapi/fileServer/file/file/uploadUrlStatusOpen", { id });
    meta = check && check.data && check.data.fileMetaInfo;
    if (meta && meta.fileUrl) break;
    meta = null;
    await sleep(2000);
  }
  if (!meta) throw new DlError("File dari nevercap belum siap, coba lagi sebentar", 408, { step: "status", trace });

  return {
    status: true,
    source: "nevercap.ai",
    title: meta.fileName || null,
    videoId,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    format: "mp4",
    requested: format,
    size: meta.fileSize || null,
    type: meta.fileType || null,
    download: meta.fileUrl,
  };
}

// ---------------------------------------------------------------------------
// Sumber 0: youtubev2 (savetube JH a.k.a Dhika lewat API Cloud)
// ---------------------------------------------------------------------------
async function ytdlYoutubeV2(videoId, format, signal) {
  const r = await ytV2(`https://www.youtube.com/watch?v=${videoId}`, format, { signal });
  return {
    status: true,
    source: "youtubev2",
    title: r.title,
    videoId,
    thumbnail: r.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration: r.duration,
    format,
    quality: r.quality,
    download: r.download,
  };
}

// ---------------------------------------------------------------------------
// Sumber 3: savetube (cadangan)
// ---------------------------------------------------------------------------
function decrypt(enc) {
  try {
    const src = Buffer.from(enc, "base64");
    const d = crypto.createDecipheriv("aes-128-cbc", Buffer.from(AES_KEY_HEX, "hex"), src.subarray(0, 16));
    return JSON.parse(Buffer.concat([d.update(src.subarray(16)), d.final()]).toString());
  } catch (_) {
    throw new DlError("Gagal membaca data dari SaveTube (format berubah atau kunci enkripsi diganti)");
  }
}

async function stCall(method, url, deadline, signal, body) {
  checkAbort(signal);
  const left = deadline - Date.now();
  if (left < 1500) throw new DlError("Waktu habis, coba lagi", 408);
  try {
    return (
      await axios({
        method,
        url,
        data: body,
        timeout: Math.min(REQ_MS, left),
        headers: { "content-type": "application/json", origin: "https://yt.savetube.me", "user-agent": UA },
        signal,
      })
    ).data;
  } catch (e) {
    if (signal?.aborted) throw new DlError("Dibatalkan", 499);
    const st = e.response && e.response.status;
    if (st === 429) throw new DlError("SaveTube membatasi request (429), coba beberapa saat lagi", 429);
    if (st) {
      throw new DlError(`SaveTube membalas HTTP ${st}`, 500, {
        step: url,
        upstreamStatus: st,
        body: String(typeof e.response.data === "string" ? e.response.data : JSON.stringify(e.response.data)).slice(0, 300),
      });
    }
    throw new DlError(
      e.code === "ECONNABORTED" ? "SaveTube tidak merespons, coba lagi" : "Gagal menghubungi SaveTube",
      e.code === "ECONNABORTED" ? 408 : 500,
      { step: url, code: e.code, message: e.message },
    );
  }
}

function pickDownloadUrl(p) {
  const c = [
    p && p.downloadUrl, p && p.download_url, p && p.data && p.data.downloadUrl, p && p.data && p.data.download_url,
    p && p.data && p.data.url, p && p.url, p && p.result && p.result.downloadUrl, p && p.result && p.result.url,
  ];
  return c.find((v) => typeof v === "string" && v.length > 0) || null;
}

async function ytdlSaveTube(videoId, format, deadline, signal) {
  let cdn, info, lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const c = await stCall("get", "https://media.savetube.vip/api/random-cdn", deadline, signal);
      if (!c || !c.cdn) throw new DlError("Tidak bisa mendapatkan server CDN dari SaveTube");
      cdn = c.cdn;
      const r = await stCall("post", `https://${cdn}/v2/info`, deadline, signal, { url: `https://www.youtube.com/watch?v=${videoId}` });
      if (!r || !r.data) throw new DlError("Respons info video tidak sesuai");
      info = decrypt(r.data);
      break;
    } catch (e) {
      lastErr = e;
      if (e.status === 429 || e.status === 408 || e.status === 499 || attempt === 1) throw e;
      await sleep(600);
    }
  }
  if (!info) throw lastErr || new DlError("Gagal mengambil info video");

  const key = info.key || (info.data && info.data.key) || (info.result && info.result.key);
  if (!key) throw new DlError("Field 'key' tidak ditemukan pada info video");

  const d = await stCall("post", `https://${cdn}/download`, deadline, signal, {
    id: videoId,
    downloadType: format === "mp3" ? "audio" : "video",
    quality: format === "mp3" ? "128" : format,
    key,
  });
  const download = pickDownloadUrl(d);
  if (!download) throw new DlError("URL download tidak ditemukan. Resolusi ini mungkin tidak tersedia untuk video tersebut, coba resolusi lain.");

  return {
    status: true,
    source: "savetube",
    title: info.title,
    videoId,
    thumbnail: info.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration: info.duration,
    format,
    download,
  };
}

// ---------------------------------------------------------------------------
// Fungsi utama
// ---------------------------------------------------------------------------
// Lengkapi hasil dengan data dari pencarian kalau sumber tidak memberikannya.
function finalize(res, videoId, format, found, query) {
  const isAudio = format === "mp3";
  return {
    ...res,
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    query: query || undefined,
    title: res.title || found?.title || undefined,
    author: res.author || found?.author || undefined,
    duration: res.duration || found?.duration || undefined,
    thumbnail: res.thumbnail && !/i\.ytimg\.com\/vi\//.test(res.thumbnail) ? res.thumbnail : found?.thumbnail || res.thumbnail,
    format: res.format || (isAudio ? "mp3" : "mp4"),
    requested: res.requested || format,
  };
}

/**
 * @param {string} input   link YouTube, ID 11 karakter, atau judul / kata kunci
 * @param {string} format  mp3 | mp4 | 144 | 240 | 360 | 480 | 720 | 1080   (mp4 = 720)
 * @param {{signal?: AbortSignal, quality?: string|number, source?: string, noHeaders?: boolean, waitMs?: number}} opts
 *   quality   : bitrate mp3 untuk ytmp3pc (128/192/256/320), default 128
 *   source    : paksa satu sumber (ytmp3pc | nevercap | savetube), untuk debugging
 *   noHeaders : hanya pakai sumber yang link-nya bisa dibuka tanpa header khusus (untuk pemutar
 *               browser / proxy stream). Melewati ytmp3pc karena link-nya butuh Referer + Origin.
 *   waitMs    : total waktu tunggu semua sumber (default 90 detik)
 */
async function ytdl2(input, format = "mp3", opts = {}) {
  const signal = opts?.signal;
  try {
    const raw = String(input || "").trim();
    let videoId = extractVideoId(raw);
    let found = null;
    if (!videoId) {
      if (!raw || /^https?:\/\//i.test(raw)) {
        return { status: false, mess: "Format URL tidak dikenali atau bukan link YouTube yang valid" };
      }
      if (raw.length > 200) return { status: false, mess: "Judul terlalu panjang (maksimal 200 karakter)" };
      try {
        found = await searchFirst(raw, signal);
      } catch (e) {
        return { status: false, mess: `Pencarian YouTube gagal: ${e.message}` };
      }
      if (!found) return { status: false, mess: `Video untuk "${raw}" tidak ditemukan` };
      videoId = found.videoId;
    }

    format = normalizeFormat(format);
    if (!VALID_FORMATS.includes(format)) {
      return { status: false, mess: `Format tidak dikenali. Pilihan: ${VALID_FORMATS.join(", ")}` };
    }

    const isAudio = format === "mp3";
    const stFormat = isAudio ? "mp3" : /^\d+$/.test(format) ? format : "720";
    const total = Number(opts?.waitMs) > 0 ? Number(opts.waitMs) : WAIT_MS;
    const start = Date.now();

    let sources = isAudio
      ? [
          ["youtubev2", V2_BUDGET_MS, () => ytdlYoutubeV2(videoId, "mp3", signal)],
          ["ytmp3pc", PC_BUDGET_MS, (d) => ytdlYtmp3pc(videoId, "mp3", opts?.quality, d, signal)],
          ["savetube", total, (d) => ytdlSaveTube(videoId, "mp3", d, signal)],
        ]
      : [
          ["youtubev2", V2_BUDGET_MS, () => ytdlYoutubeV2(videoId, stFormat, signal)],
          ["ytmp3pc", PC_BUDGET_MS, (d) => ytdlYtmp3pc(videoId, stFormat, null, d, signal)],
          ["nevercap.ai", NEVERCAP_BUDGET_MS, (d) => ytdlNevercap(videoId, format, d, signal)],
          ["savetube", total, (d) => ytdlSaveTube(videoId, stFormat, d, signal)],
        ];

    const only = String(opts?.source || process.env.YTDL2_SOURCE || "").trim().toLowerCase();
    if (only) {
      sources = sources.filter(([n]) => n.toLowerCase().startsWith(only));
      if (!sources.length) return { status: false, mess: `source tidak dikenali: ${only}` };
    } else if (opts?.noHeaders) {
      sources = sources.filter(([n]) => n !== "ytmp3pc");
    }

    const tried = [];
    for (const [name, budget, run] of sources) {
      if (signal?.aborted) return { status: false, mess: "Dibatalkan" };
      const deadline = Math.min(start + total, Date.now() + budget);
      if (deadline - Date.now() < 2500) {
        tried.push(`${name}: dilewati, waktu habis`);
        continue;
      }
      try {
        const result = await run(deadline);
        if (!result?.download) throw new DlError("link download kosong");
        const out = finalize(result, videoId, format, found, raw);
        if (name === "savetube" && sources.length > 1) out.source = "savetube (cadangan)";
        return out;
      } catch (e) {
        if (e.status === 499) return { status: false, mess: "Dibatalkan" };
        tried.push(`${name}: ${e.message}`);
        console.error(`[ytdl2] ${name} gagal: ${e.message}`, e.debug ? JSON.stringify(e.debug) : "");
        if (e.status === 400) break;
      }
    }
    return { status: false, mess: tried.join(" | ") || "Semua sumber gagal" };
  } catch (err) {
    return { status: false, mess: err.message };
  }
}

/**
 * Ambil buffer dari hasil ytdl2. Header yang disyaratkan sumber (mis. ytmp3pc) dikirim otomatis.
 * @param {object} r        hasil ytdl2 (status true)
 * @param {{minBytes?: number, maxBytes?: number, timeout?: number}} o
 */
async function readResultBuffer(r, { minBytes = 0, maxBytes = 100 * 1024 * 1024, timeout = 90_000 } = {}) {
  if (!r?.download) throw new Error("hasil ytdl2 tidak punya link download");
  const res = await axios.get(r.download, {
    responseType: "arraybuffer",
    timeout,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    headers: { "User-Agent": "Mozilla/5.0", ...(r.headers || {}) },
  });
  const ct = String(res.headers["content-type"] || "").toLowerCase();
  if (/text\/|json|html/.test(ct)) throw new Error(`bukan file media (${ct})`);
  const buf = Buffer.from(res.data);
  if (buf.length < minBytes) throw new Error(`file terlalu kecil (${buf.length} byte)`);
  return buf;
}

const BUFFER_SOURCES_AUDIO = ["youtubev2", "ytmp3pc", "savetube"];
const BUFFER_SOURCES_VIDEO = ["youtubev2", "ytmp3pc", "nevercap", "savetube"];

/**
 * Cara "playch": tiap sumber dicoba TERPISAH dan hasilnya langsung di-download + divalidasi
 * (bukan HTML/JSON, ukuran minimal). Kalau satu sumber memberi link yang ternyata bukan media,
 * lanjut ke sumber berikutnya, tidak berhenti di sumber pertama.
 * Mengembalikan hasil ytdl2 + `buffer`; melempar error berisi alasan tiap sumber kalau semua gagal.
 * @param {string} input   link / ID / judul
 * @param {string} format  mp3 | 144..1080 | mp4
 * @param {{signal?: AbortSignal, quality?: string|number, minBytes?: number, maxBytes?: number, timeout?: number}} opts
 */
async function ytdl2Buffer(input, format = "mp3", opts = {}) {
  const { signal, quality, minBytes, maxBytes, timeout } = opts;
  const sources = normalizeFormat(format) === "mp3" ? BUFFER_SOURCES_AUDIO : BUFFER_SOURCES_VIDEO;
  let target = input;
  const errors = [];
  for (const source of sources) {
    if (signal?.aborted) throw new Error("Dibatalkan");
    const r = await ytdl2(target, format, { signal, quality, source });
    if (!r?.status || !r.download) {
      errors.push(`${source}: ${r?.mess || "gagal"}`);
      continue;
    }
    if (r.url) target = r.url; // jangan cari judul berulang untuk sumber berikutnya
    try {
      const buffer = await readResultBuffer(r, { minBytes, maxBytes, timeout });
      return { ...r, buffer };
    } catch (e) {
      errors.push(`${source}: ${e.message}`);
      console.error(`[ytdl2] ${source}: link ditolak (${e.message})`);
    }
  }
  throw new Error(errors.join(" | ") || "Semua sumber gagal");
}

export { ytdl2, ytdl2Buffer, extractVideoId, readResultBuffer, searchFirst as ytSearchFirst };
export default ytdl2;
