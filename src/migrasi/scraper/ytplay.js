/**
 * ytplay.js — scraper pencarian youtube.com KHUSUS untuk plugin play.
 * Tidak ada urusan download. (Download ada di ytdl2.js.)
 *
 * Export:
 *   ytSearch(query, opts)                 -> { videos: [...] }  pengganti langsung ytsearch-safe untuk plugin play (youtube.com saja)
 *   ytSearchYt(query, { limit, signal })  -> { videos: [...] }  sama, tapi boleh kosong (tidak melempar error)
 *   ytSearchFirstYt(query, opts)          -> video pertama yang bukan live, atau null
 *   ytplay(query)                         -> { query, id, title, channel, length, views, published, thumb, url, embed, others }
 *   default (req, res)                    -> handler REST (GET ?q=...), sama seperti versi awal
 */

const YT = 'https://www.youtube.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DEADLINE_MS = 23000;

async function http(url, opts, ms, outerSignal) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  const onAbort = () => ctrl.abort();
  if (outerSignal) {
    if (outerSignal.aborted) ctrl.abort();
    else outerSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    return { status: r.status, text: await r.text() };
  } finally {
    clearTimeout(t);
    outerSignal?.removeEventListener?.('abort', onAbort);
  }
}

function scanJson(text, start) {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

const runs = (o) => (o?.runs || []).map((r) => r.text).join('');

function walk(node, out, ref) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const v of node) walk(v, out, ref); return; }
  const v = node.videoRenderer;
  if (v?.videoId) {
    out.push({
      id: v.videoId,
      url: `https://www.youtube.com/watch?v=${v.videoId}`,
      title: runs(v.title) || null,
      length: v.lengthText?.simpleText || null,
      views: v.viewCountText?.simpleText || null,
      channel: runs(v.ownerText) || null,
      published: v.publishedTimeText?.simpleText || null,
      thumb: v.thumbnail?.thumbnails?.at?.(-1)?.url || null
    });
  }
  const lk = node.lockupViewModel;
  if (lk?.contentId && /^[\w-]{11}$/.test(lk.contentId) && String(lk.contentType || '').includes('VIDEO')) {
    const md = lk.metadata?.lockupMetadataViewModel;
    const rows = md?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const parts = rows.flatMap((r) => (r.metadataParts || []).map((x) => x?.text?.content).filter(Boolean));
    const badge = JSON.stringify(lk.contentImage || {}).match(/"text":"((?:\d+:)+\d{2})"/);
    out.push({
      id: lk.contentId,
      url: `https://www.youtube.com/watch?v=${lk.contentId}`,
      title: md?.title?.content || null,
      length: badge ? badge[1] : null,
      views: parts.find((x) => /view/i.test(x)) || null,
      channel: parts[0] && !/view|ago/i.test(parts[0]) ? parts[0] : null,
      published: parts.find((x) => /ago/i.test(x)) || null,
      thumb: lk.contentImage?.thumbnailViewModel?.image?.sources?.at?.(-1)?.url || null
    });
  }
  if (!ref.token) {
    const t = node.continuationCommand?.token || node.continuationEndpoint?.continuationCommand?.token;
    if (t) ref.token = t;
  }
  for (const val of Object.values(node)) walk(val, out, ref);
}

// "1,234,567 views" / "1.2M views" -> angka (0 kalau tidak ada)
function parseViews(text) {
  const m = String(text || '').replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return 0;
  const mul = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1;
  return Math.round(parseFloat(m[1]) * mul) || 0;
}

// "3:04" / "1:02:03" -> detik (0 kalau LIVE / kosong)
function lenToSec(str) {
  if (!str || typeof str !== 'string') return 0;
  const p = str.split(':').map((n) => parseInt(n, 10));
  if (p.some(Number.isNaN)) return 0;
  return p.reduce((a, n) => a * 60 + n, 0);
}

/** Parse HTML halaman hasil pencarian -> array mentah (urutan asli YouTube). */
function parseResultsHtml(html) {
  const text = String(html || '');
  const at = text.indexOf('var ytInitialData');
  const brace = at < 0 ? -1 : text.indexOf('{', at);
  if (brace < 0) throw new Error('ytInitialData tidak ditemukan');
  const raw = scanJson(text, brace);
  if (!raw) throw new Error('ytInitialData tidak lengkap');
  const results = [];
  walk(JSON.parse(raw), results, {});
  return results;
}

async function fetchResults(q, { signal } = {}) {
  q = String(q || '').trim();
  if (!q) throw new Error('Parameter q wajib diisi');
  if (q.length > 200) throw new Error('Kata kunci terlalu panjang');
  const page = await http(`${YT}/results?search_query=${encodeURIComponent(q)}&hl=en&gl=US`, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html,application/xhtml+xml' }
  }, DEADLINE_MS, signal);
  if (page.status !== 200) throw new Error('halaman search HTTP ' + page.status);
  return parseResultsHtml(page.text);
}

/** Bentuk daftar video untuk plugin play (live / tanpa durasi dilewati, duplikat dibuang). */
async function ytSearchYt(query, { limit, signal } = {}) {
  const results = await fetchResults(query, { signal });
  const seen = new Set();
  const videos = [];
  for (const x of results) {
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    const seconds = lenToSec(x.length);
    if (seconds <= 0) continue;
    videos.push({
      videoId: x.id,
      title: x.title || '',
      url: x.url,
      thumbnail: x.thumb || `https://i.ytimg.com/vi/${x.id}/hqdefault.jpg`,
      author: { name: x.channel || '-' },
      duration: { seconds, timestamp: x.length },
      timestamp: x.length,
      seconds,
      views: parseViews(x.views),
      viewsText: x.views,
      ago: x.published || ''
    });
  }
  return { videos: limit > 0 ? videos.slice(0, limit) : videos };
}

/**
 * Pengganti langsung `ytSearch` untuk plugin play. Hanya memakai scraper youtube.com ini
 * (tanpa ytsearch-safe). Kalau tidak ada hasil, dilempar error yang jelas.
 */
async function ytSearch(query, opts) {
  const r = await ytSearchYt(query, opts);
  if (!r.videos.length) throw new Error('YouTube tidak mengembalikan hasil pencarian');
  return r;
}

async function ytSearchFirstYt(query, opts) {
  const { videos } = await ytSearchYt(query, opts);
  const v = videos[0];
  if (!v) return null;
  return {
    videoId: v.videoId,
    title: v.title,
    author: v.author?.name,
    duration: v.duration.seconds || undefined,
    thumbnail: v.thumbnail
  };
}

/** Versi lengkap seperti handler REST: hasil teratas + 5 lainnya. */
async function ytplay(query, opts) {
  const results = await fetchResults(query, opts);
  const top = results[0];
  if (!top) return null;
  return {
    query: String(query).trim(),
    id: top.id,
    title: top.title,
    channel: top.channel,
    length: top.length,
    views: top.views,
    published: top.published,
    thumb: top.thumb,
    url: top.url,
    embed: `https://www.youtube.com/embed/${top.id}`,
    others: results.slice(1, 6).map((v) => ({ id: v.id, title: v.title, channel: v.channel, length: v.length, url: v.url }))
  };
}

/** Handler REST (GET ?q=...) — sama seperti versi awal. */
export default async function handler(req, res) {
  const q = String(req.query.q || '').trim();
  if (!q) return res.status(400).json({ status: false, error: 'Parameter q wajib diisi' });
  if (q.length > 200) return res.status(400).json({ status: false, error: 'Kata kunci terlalu panjang' });
  try {
    const result = await ytplay(q);
    if (!result) return res.status(404).json({ status: false, error: 'Video tidak ditemukan' });
    res.json({ status: true, creator: 'Bot', result });
  } catch (err) {
    console.error('[ytplay]', err && err.message);
    res.status(502).json({
      status: false,
      error: err && err.name === 'AbortError' ? 'YouTube tidak merespons (timeout)' : 'Gagal mengambil data, coba lagi nanti'
    });
  }
}

export { ytplay, ytSearch, ytSearchYt, ytSearchFirstYt, parseResultsHtml };
