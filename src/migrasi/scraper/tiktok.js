// TikTok Downloader (video, foto slide, audio)
// Sumber berlapis (berurutan sampai ada hasil): 1) tikwm.com  2) siputzx  3) tikvclip.cn  4) API aweme TikTok  5) tikdown.com  6) scrape halaman TikTok.
// Foto slide: result.type = 'photo', result.images / result.download = daftar URL foto (urut slide).
const TIKWM = "https://www.tikwm.com";
const SIPUTZX = "https://api.siputzx.my.id/api/d/tiktok";
const API_BASE = "https://www.tikvclip.cn/v2/vcapi/tiktok";
const TIKDOWN = "https://tikdown.com";
const TIKDOWN_MAX_WAIT_S = 8; // cooldown tikdown yang masih mau ditunggu (detik)
const AWEME_API = "https://api-h2.tiktokv.com/aweme/v1/aweme/detail/";
const UA = "okhttp/4.12.0";
const UA_WEB = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const UA_MOBILE = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const UA_TT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36";
const TIMEOUT_MS = 20000;
const TOTAL_BUDGET_MS = 45000; // setelah lewat ini tidak mulai sumber baru

const TT_LINK_RE = /^https?:\/\/(?:[a-z0-9-]+\.)*(?:tiktok\.com|tt\.site)\/\S+/i;
const ALLOWED_HOST = /(^|\.)(tiktok\.com|tiktokv\.com|tt\.site)$/i;

const PAGE_HEADERS = {
  "sec-ch-ua-mobile": "?1",
  "sec-ch-ua-platform": '"Android"',
  "upgrade-insecure-requests": "1",
  "user-agent": UA_MOBILE,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
  "accept-language": "id-ID,id;q=0.9,en-US;q=0.7,en;q=0.6",
};

class TikTokError extends Error {
  constructor(message, status = 400, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const hostAllowed = (u) => { try { return ALLOWED_HOST.test(new URL(u).hostname); } catch { return false; } };
const isPhotoUrl = (u) => /\/photo\/\d/.test(String(u));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractId(url) {
  const m = String(url).match(/\/(?:video|photo)\/(\d{6,})/);
  if (m) return m[1];
  const q = String(url).match(/[?&](?:aweme_id|item_id|video_id)=(\d{6,})/);
  return q ? q[1] : null;
}

// Ambil link TikTok dari teks bebas, pastikan ada skema https://
function normalizeUrl(input) {
  const s = String(input || "").trim();
  const m = s.match(/(?<![\w.-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:tiktok\.com|tt\.site)\/[^\s"'<>]+/i);
  const u = (m ? m[0] : s).replace(/[)\]}>.,!?;:]+$/, "");
  return /^https?:\/\//i.test(u) ? u : "https://" + u;
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": UA, Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${new URL(url).hostname}`);
  return res.json();
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${new URL(url).hostname}`);
  return res.json();
}

// GET dengan redirect manual (hanya ke host TikTok) + cookie jar
async function requestFollow(url, headers, trace, maxHops = 8) {
  let current = url;
  const jar = new Map();
  for (let hop = 0; hop < maxHops; hop++) {
    const h = { ...headers };
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    let res;
    try {
      res = await fetch(current, { method: "GET", redirect: "manual", headers: h, signal: AbortSignal.timeout(15000) });
    } catch (e) {
      trace.push({ url: current, error: String(e?.message || e) });
      throw new TikTokError("Gagal menghubungi TikTok: " + (e?.message || e), 502);
    }
    for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
      const kv = c.split(";")[0];
      const i = kv.indexOf("=");
      if (i > 0) jar.set(kv.slice(0, i), kv.slice(i + 1));
    }
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      let next;
      try { next = new URL(loc, current).toString(); } catch { throw new TikTokError("Redirect dari TikTok tidak valid", 502); }
      if (!hostAllowed(next)) throw new TikTokError("Link mengalihkan ke situs di luar TikTok, ditolak", 400);
      current = next;
      continue;
    }
    return { text: await res.text(), status: res.status, url: current };
  }
  throw new TikTokError("Terlalu banyak redirect", 502);
}

// Link pendek (vm./vt./tiktok.com/t/...) -> link lengkap yang memuat id
async function resolveShort(url, trace) {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(current, { method: "GET", redirect: "manual", headers: { "user-agent": UA_MOBILE }, signal: AbortSignal.timeout(10000) });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = new URL(loc, current).toString();
      if (!hostAllowed(next)) return null;
      current = next;
      if (extractId(current)) break;
      continue;
    }
    break;
  }
  trace.push({ step: "resolve", url: current, id: extractId(current) });
  return extractId(current) ? current : null;
}

function pick(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return obj[k];
  }
  return null;
}

const firstUrl = (v) => {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return firstUrl(v[0]);
  if (Array.isArray(v.url_list)) return v.url_list[0] || null;
  if (Array.isArray(v.urlList)) return v.urlList[0] || null;
  return pick(v, ["url", "uri"]) || null;
};

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ---------- foto slide ----------
function bestImage(list) {
  const urls = list.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u));
  return urls.find((u) => /\.jpe?g(\?|$)/i.test(u)) || urls[0] || null;
}

function imageUrlOf(item) {
  if (!item) return null;
  if (typeof item === "string") return /^https?:\/\//i.test(item) ? item : null;
  const list = item.display_image?.url_list || item.imageURL?.urlList || item.imageUrl?.urlList
    || item.image_url?.url_list || item.url_list || item.urlList;
  if (Array.isArray(list)) return bestImage(list);
  const single = pick(item, ["url", "imageUrl", "image_url", "imageURL", "display_image", "src"]);
  return typeof single === "string" ? imageUrlOf(single) : firstUrl(single);
}

function extractSlides(raw) {
  const cands = [
    raw.images, raw.imagePost, raw.image_post, raw.image_post_info, raw.imagePostInfo,
    raw.slides, raw.slideImages, raw.image_list, raw.imageList, raw.photos,
  ];
  for (const c of cands) {
    const arr = Array.isArray(c) ? c : c && Array.isArray(c.images) ? c.images : null;
    if (!arr || !arr.length) continue;
    const urls = arr.map(imageUrlOf).filter(Boolean).filter((u, i, a) => a.indexOf(u) === i);
    if (urls.length) return urls;
  }
  return null;
}

function shape(raw, source) {
  if (!raw || typeof raw !== "object") return null;
  const video = raw.video || {};
  const music = pick(raw, ["music", "music_url", "musicUrl", "audio_url"]);
  return {
    source,
    raw,
    id: pick(raw, ["id", "aweme_id", "awemeId", "video_id"]),
    region: pick(raw, ["region", "region_code"]),
    title: pick(raw, ["title", "desc", "description"]),
    author: pick(raw, ["author", "nickname", "unique_id"]),
    cover: firstUrl(pick(raw, ["cover", "origin_cover", "dynamic_cover"]) || video.cover || video.origin_cover),
    play: firstUrl(pick(raw, ["play", "play_addr", "nwm_video_url", "noWatermarkUrl", "video_url"]) || video.play_addr),
    wmplay: firstUrl(pick(raw, ["wmplay", "wm_video_url", "watermarkUrl", "download_addr"]) || video.download_addr),
    hdplay: firstUrl(pick(raw, ["hdplay", "hd_video_url", "play_addr_h264"]) || video.play_addr_h264),
    music: typeof music === "string" ? music : firstUrl(music?.play_url || raw.music?.play_url),
    images: extractSlides(raw),
    type: pick(raw, ["type", "aweme_type"]),
  };
}

const hasMedia = (s) => !!(s && (s.play || s.images || s.music));

// ---------- sumber data ----------
const ttAbs = (u) => (!u ? null : /^https?:\/\//i.test(u) ? u : TIKWM + u);

async function fromTikwm(url, trace, attempt = 0) {
  const qs = new URLSearchParams({ url, count: "12", cursor: "0", web: "1", hd: "1" });
  const res = await fetch(`${TIKWM}/api/?${qs.toString()}`, {
    method: "POST",
    headers: {
      Accept: "application/json, text/javascript, */*; q=0.01",
      "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Origin: TIKWM, Referer: TIKWM + "/", "User-Agent": UA_TT, "X-Requested-With": "XMLHttpRequest",
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on tikwm`);
  const j = await res.json();
  trace.push({ step: "tikwm", code: j?.code, msg: j?.msg });
  // tikwm gratis dibatasi 1 request/detik -> coba sekali lagi
  if (j && j.code !== 0 && /limit/i.test(String(j.msg || "")) && attempt < 1) {
    await sleep(1200);
    return fromTikwm(url, trace, attempt + 1);
  }
  const d = j?.data;
  if (!d || typeof d !== "object") return null;
  const images = Array.isArray(d.images) && d.images.length ? d.images.map(ttAbs) : null;
  return shape({
    ...d,
    cover: ttAbs(d.cover || d.origin_cover),
    play: ttAbs(d.play), wmplay: ttAbs(d.wmplay), hdplay: ttAbs(d.hdplay),
    music: ttAbs(d.music) || ttAbs(d.music_info?.play),
    music_info: d.music_info ? { ...d.music_info, cover: ttAbs(d.music_info.cover) } : undefined,
    images,
  }, "tikwm");
}

async function fromSiputzx(url, trace) {
  const res = await fetch(`${SIPUTZX}?${new URLSearchParams({ url }).toString()}`, {
    headers: { "User-Agent": UA_TT, Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on siputzx`);
  const j = await res.json();
  const d = j?.data;
  trace.push({ step: "siputzx", ada: !!d });
  if (!d || typeof d !== "object") return null;
  const imgs = d.images || d.photo || d.images_url || [];
  const st = d.stats || {};
  const au = d.author || {};
  return shape({
    id: d.id,
    title: d.title || d.desc || "",
    region: d.region || null,
    duration: d.duration || 0,
    cover: d.cover || d.thumbnail || null,
    images: Array.isArray(imgs) && imgs.length ? imgs : null,
    play: d.video || d.no_watermark || d.play || null,
    music: d.music || d.audio || d.music_url || d.music_info?.url || null,
    music_info: d.music_info && typeof d.music_info === "object" ? d.music_info : undefined,
    play_count: st.playCount ?? d.play_count, digg_count: st.diggCount ?? d.digg_count ?? d.like_count,
    comment_count: st.commentCount ?? d.comment_count, share_count: st.shareCount ?? d.share_count,
    download_count: d.download_count,
    author: { id: au.id, unique_id: au.unique_id || au.uniqueId, nickname: au.nickname || au.name, avatar: au.avatar },
  }, "siputzx");
}

async function fromTikvclip(url, trace, state) {
  const primary = await postJson(API_BASE, { url });
  trace.push({ step: "tikvclip", code: primary?.code, msg: primary?.msg });
  if (primary && primary.code === 0 && primary.data) return shape(primary.data, "tikvclip");
  if (state) state.msg = primary?.msg;
  return null;
}

// ---------- tikdown.com (CSRF + cookie, bisa kena COOLDOWN / CAPTCHA) ----------
function tikdownUrls(node, path = "", out = [], seen = new Set()) {
  if (typeof node === "string") {
    if (/^https?:\/\//i.test(node) && !seen.has(node)) { seen.add(node); out.push({ path: path.toLowerCase(), url: node }); }
  } else if (Array.isArray(node)) {
    node.forEach((v, i) => tikdownUrls(v, `${path}.${i}`, out, seen));
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) tikdownUrls(v, `${path}.${k}`, out, seen);
  }
  return out;
}

async function fromTikdown(url, trace) {
  const page = await fetch(`${TIKDOWN}/id/`, {
    headers: { "User-Agent": UA_MOBILE, Accept: "text/html,application/xhtml+xml" },
    signal: AbortSignal.timeout(20000),
  });
  const jar = new Map();
  for (const c of page.headers.getSetCookie ? page.headers.getSetCookie() : []) {
    const kv = c.split(";")[0];
    const i = kv.indexOf("=");
    if (i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
  }
  let csrf = "";
  try { csrf = decodeURIComponent(jar.get("csrfToken") || ""); } catch {}
  if (!csrf) { trace.push({ step: "tikdown", error: "token CSRF tidak didapat" }); return null; }
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

  const extract = async () => {
    const res = await fetch(`${TIKDOWN}/api/extract.php`, {
      method: "POST",
      headers: {
        "User-Agent": UA_MOBILE, "Content-Type": "application/json", Accept: "application/json",
        "X-CSRF-Token": csrf, Cookie: cookie, Origin: TIKDOWN, Referer: `${TIKDOWN}/id/`,
      },
      body: JSON.stringify({ url: String(url) }),
      signal: AbortSignal.timeout(45000),
    });
    let data = null;
    try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };

  let r = await extract();
  const wait = r.data?.error === "COOLDOWN" ? Number(r.data.remainingSeconds) : NaN;
  if (wait > 0 && wait <= TIKDOWN_MAX_WAIT_S) {
    await sleep((wait + 1) * 1000);
    r = await extract();
  }
  const d = r.data;
  if (!d || typeof d !== "object") { trace.push({ step: "tikdown", error: `respons tidak terbaca (HTTP ${r.status})` }); return null; }
  if (d.ok !== true) { trace.push({ step: "tikdown", error: d.error || d.message || `HTTP ${r.status}` }); return null; }

  // Bentuk result tikdown tidak baku, jadi URL diklasifikasi dari nama field/ekstensi.
  const result = d.result && typeof d.result === "object" ? d.result : {};
  const urls = tikdownUrls(result);
  const isImg = (u) => /\.(jpe?g|png|webp|heic)(\?|$)/i.test(u.url) || /(image|photo|slide)/.test(u.path);
  const skipImg = (u) => /(cover|thumb|avatar|icon|profile)/.test(u.path);
  const audio = urls.find((u) => /\.(mp3|m4a|aac)(\?|$)/i.test(u.url) || /(audio|music|mp3|sound)/.test(u.path));
  const images = urls.filter((u) => u !== audio && isImg(u) && !skipImg(u)).map((u) => u.url);
  const videos = urls.filter((u) => u !== audio && !images.includes(u.url) && (/\.mp4(\?|$)/i.test(u.url) || /(video|mp4|nowm|no_watermark|hd|download)/.test(u.path)) && !skipImg(u));
  const isWm = (u) => /(wm|watermark)/.test(u.path.replace(/no[_-]?(wm|watermark)/g, ""));
  const clean = videos.find((u) => !isWm(u)) || videos[0];
  const wm = videos.find(isWm);
  const cover = urls.find((u) => /(cover|thumb)/.test(u.path));
  const authorRaw = pick(result, ["author", "nickname", "username", "unique_id"]);
  trace.push({ step: "tikdown", video: !!clean, images: images.length, audio: !!audio });

  return shape({
    id: pick(result, ["id", "aweme_id", "video_id"]),
    title: pick(result, ["title", "desc", "description", "caption"]) || "",
    author: typeof authorRaw === "string" ? authorRaw : authorRaw?.nickname || authorRaw?.unique_id || "",
    cover: cover?.url || null,
    images: images.length ? images.filter((u, i, a) => a.indexOf(u) === i) : null,
    play: clean && !images.length ? clean.url : null,
    wmplay: wm && !images.length ? wm.url : null,
    music: audio?.url || null,
  }, "tikdown");
}

async function fromAweme(id, trace) {
  const qs = new URLSearchParams({ aid: "1180", aweme_id: id });
  const fb = await getJson(`${AWEME_API}?${qs.toString()}`, { "User-Agent": UA_WEB });
  const aweme = fb && (fb.aweme_detail || fb.aweme_list?.[0]);
  trace.push({ step: "aweme", ada: !!aweme });
  return aweme ? shape(aweme, "tiktokv") : null;
}

function extractItemStruct(html) {
  const apiMatch = html.match(/<script id="api-data"[^>]*>([\s\S]*?)<\/script>/);
  if (apiMatch) {
    try {
      const j = JSON.parse(apiMatch[1]);
      const s = j?.videoDetail?.itemInfo?.itemStruct || j?.itemInfo?.itemStruct;
      if (s) return s;
      if (j?.ItemModule) {
        const firstId = Object.keys(j.ItemModule)[0];
        if (firstId && j.ItemModule[firstId]) return j.ItemModule[firstId];
      }
    } catch {}
  }
  const uniMatch = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  if (uniMatch) {
    try {
      const scope = JSON.parse(uniMatch[1])?.__DEFAULT_SCOPE__ || {};
      for (const key of Object.keys(scope)) {
        const s = scope[key]?.itemInfo?.itemStruct;
        if (s) return s;
      }
    } catch {}
  }
  return null;
}

// Scrape halaman web TikTok (cadangan terakhir)
async function fromPage(url, trace) {
  const page = await requestFollow(url, PAGE_HEADERS, trace);
  trace.push({ step: "page", status: page.status, bytes: page.text.length });
  if (page.status >= 400) return null;
  const d = extractItemStruct(page.text);
  if (!d) return null;

  const author = d.author || {};
  const stats = d.stats || {};
  const music = d.music || {};
  const slides = (d.imagePost?.images || []).map((img) => bestImage(img?.imageURL?.urlList || [])).filter(Boolean);

  return shape({
    id: d.id,
    title: d.desc || "",
    region: d.locationCreated || null,
    duration: d.video?.duration || music.duration || 0,
    cover: d.video?.cover || d.video?.originCover || null,
    images: slides.length ? slides : null,
    play: slides.length ? null : d.video?.playAddr || null,
    wmplay: slides.length ? null : d.video?.downloadAddr || null,
    music: music.playUrl || null,
    play_count: stats.playCount, digg_count: stats.diggCount, comment_count: stats.commentCount,
    share_count: stats.shareCount, collect_count: stats.collectCount,
    author: {
      id: author.id, unique_id: author.uniqueId, nickname: author.nickname, sec_uid: author.secUid,
      avatar: author.avatarLarger || author.avatarMedium || author.avatarThumb, verified: author.verified,
    },
    music_info: {
      id: music.id, title: music.title, author: music.authorName,
      cover: music.coverLarge || music.coverMedium || music.coverThumb, duration: music.duration,
    },
  }, "tiktok-web");
}

async function parse(input, trace = []) {
  const url = normalizeUrl(input);
  if (!TT_LINK_RE.test(url) || !hostAllowed(url)) throw new TikTokError("Link TikTok tidak valid", 400, "INVALID_URL");
  trace.push({ step: "link", url });

  let id = extractId(url);
  let photoHint = isPhotoUrl(url);
  let resolved = null;
  if (!id) {
    try {
      resolved = await resolveShort(url, trace);
      if (resolved) { id = extractId(resolved); photoHint = photoHint || isPhotoUrl(resolved); }
    } catch (e) { trace.push({ step: "resolve", error: String(e?.message || e) }); }
  }

  const state = { msg: null };
  let partial = null; // hasil valid pertama (dipakai kalau link foto tapi tak ada sumber yang memberi foto)
  const accept = (s) => {
    if (!hasMedia(s)) return false;
    if (!partial) partial = s;
    return !photoHint || !!s.images; // link foto -> wajib ada foto, kalau tidak lanjut ke sumber berikutnya
  };

  const sources = [
    ["tikwm", () => fromTikwm(url, trace)],
    ["siputzx", () => fromSiputzx(url, trace)],
    ["tikvclip", () => fromTikvclip(url, trace, state)],
    ["aweme", () => (id ? fromAweme(id, trace) : null)],
    ["tikdown", () => fromTikdown(url, trace)],
    ["page", () => fromPage(resolved || url, trace)],
  ];

  const t0 = Date.now();

  // Sumber seperti siputzx/tikvclip hanya memberi video slideshow tanpa daftar foto; cek ke sumber yang tahu jenis post.
  const confirmType = async (s) => {
    if (s.images || photoHint || ["tikwm", "tiktokv", "tiktok-web"].includes(s.source)) return s;
    for (const [name, probe] of [
      ["aweme", () => (id ? fromAweme(id, trace) : null)],
      ["page", () => fromPage(resolved || url, trace)],
    ]) {
      if (Date.now() - t0 > TOTAL_BUDGET_MS) break;
      try {
        const p = await probe();
        if (p && p.images) { trace.push({ step: "verify", jadi: "photo", via: name }); return p; }
      } catch (e) { trace.push({ step: "verify-" + name, error: String(e?.message || e) }); }
    }
    return s;
  };

  for (const [name, run] of sources) {
    if (Date.now() - t0 > TOTAL_BUDGET_MS) { trace.push({ step: "budget", skip: name }); break; }
    try {
      const s = await run();
      if (accept(s)) return await confirmType(s);
    } catch (e) { trace.push({ step: name, error: String(e?.message || e) }); }
  }

  if (partial) return partial;
  throw new TikTokError(state.msg || "Gagal mengambil data TikTok. Link tidak valid, video private/dihapus, atau sumber sedang down.", 502, "PARSE_FAILED");
}

function buildResult(d) {
  const r = d.raw || {};
  const isImage = !!(d.images && d.images.length);
  const a = d.author && typeof d.author === "object" ? d.author : {};
  const authorName = typeof d.author === "string" ? d.author : a.nickname || a.unique_id || "";
  const mi = r.music_info && typeof r.music_info === "object" ? r.music_info : r.music && typeof r.music === "object" ? r.music : {};
  const st = r.statistics || {};
  const videos = isImage ? [] : [d.hdplay, d.play, d.wmplay].filter(Boolean).filter((u, i, arr) => arr.indexOf(u) === i);

  return {
    id: d.id ? String(d.id) : null,
    type: isImage ? "photo" : "video",
    title: d.title || "",
    region: d.region || null,
    duration: num(r.duration || r.video?.duration || mi.duration),
    cover: d.cover || (isImage ? d.images[0] : null),
    author: authorName,
    username: a.unique_id || a.uniqueId || "",
    no_watermark: isImage ? null : d.play || d.hdplay || null,
    with_watermark: isImage ? null : d.wmplay || null,
    hd: isImage ? null : d.hdplay || null,
    images: isImage ? d.images : [],
    image_count: isImage ? d.images.length : 0,
    download: isImage ? d.images : videos,
    music: d.music || null,
    created_at: r.create_time ? new Date(Number(r.create_time) * 1000).toISOString() : null,
    stats: {
      play: num(r.play_count ?? st.play_count),
      like: num(r.digg_count ?? st.digg_count),
      comment: num(r.comment_count ?? st.comment_count),
      share: num(r.share_count ?? st.share_count),
      collect: num(r.collect_count ?? st.collect_count),
      download: num(r.download_count),
    },
    music_info: {
      id: mi.id || mi.id_str || null,
      title: mi.title || "",
      author: mi.author || mi.authorName || "",
      thumbnail: firstUrl(mi.cover || mi.cover_large || mi.cover_medium || mi.cover_thumb),
      duration: num(mi.duration),
    },
    source: d.source,
  };
}

/** Ambil data TikTok. Melempar TikTokError bila gagal. */
async function tiktokScrape(input, trace = []) {
  const result = buildResult(await parse(input, trace));
  if (!result.download.length && !result.music) throw new TikTokError("Media TikTok tidak ditemukan", 404, "NO_MEDIA");
  return result;
}

/** Ambil data khusus lewat tikdown (dipakai sebagai cadangan, mis. saat link musik dari sumber utama gagal diunduh). */
async function tiktokViaTikdown(input, trace = []) {
  const url = normalizeUrl(input);
  if (!TT_LINK_RE.test(url) || !hostAllowed(url)) throw new TikTokError("Link TikTok tidak valid", 400, "INVALID_URL");
  const d = await fromTikdown(url, trace);
  return d ? buildResult(d) : null;
}

/** Kumpulkan link musik dari SEMUA sumber (tiap sumber biasanya CDN berbeda; satu yang 403 belum tentu yang lain). */
async function tiktokMusicCandidates(input, trace = []) {
  const url = normalizeUrl(input);
  if (!TT_LINK_RE.test(url) || !hostAllowed(url)) throw new TikTokError("Link TikTok tidak valid", 400, "INVALID_URL");
  let id = extractId(url);
  if (!id) {
    try { const r = await resolveShort(url, trace); if (r) id = extractId(r); } catch {}
  }
  const sources = [
    ["tikwm", () => fromTikwm(url, trace)],
    ["tikdown", () => fromTikdown(url, trace)],
    ["siputzx", () => fromSiputzx(url, trace)],
    ["tikvclip", () => fromTikvclip(url, trace)],
    ["aweme", () => (id ? fromAweme(id, trace) : null)],
  ];
  const t0 = Date.now();
  const out = [];
  for (const [name, run] of sources) {
    if (Date.now() - t0 > TOTAL_BUDGET_MS) break;
    try {
      const sh = await run();
      const m = sh?.music;
      if (typeof m === "string" && /^https?:\/\//i.test(m) && !out.some((x) => x.url === m)) out.push({ source: name, url: m });
    } catch (e) { trace.push({ step: "music-" + name, error: String(e?.message || e) }); }
  }
  return out;
}

export { tiktokScrape, tiktokViaTikdown, tiktokMusicCandidates, TikTokError };
export default tiktokScrape;
