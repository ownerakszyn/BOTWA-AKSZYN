// Helper terpusat untuk VamxAPI (https://vamxapi.my.id)
// Semua plugin yang memakai VamxAPI lewat sini.
// Format response: { status, code, creator, result }
import config from '../../config.js';

const BASE_URL = 'https://vamxapi.my.id';

function getKey() {
  const key = config.APIkey?.vamx || process.env.VAMX_API_KEY || '';
  if (!key) throw new Error('API key VamxAPI belum diisi (VAMX_API_KEY di .env / config.APIkey.vamx)');
  return key;
}

function unwrap(body) {
  if (!body || body.status === false) {
    throw new Error(body?.message || body?.error || 'VamxAPI mengembalikan error');
  }
  return body.result;
}

async function request(url, { method = 'GET', body, timeout = 60000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new Error(`VamxAPI membalas bukan JSON (HTTP ${res.status})`);
    }
    if (!res.ok && data?.status !== false) {
      throw new Error(data?.message || `VamxAPI HTTP ${res.status}`);
    }
    return unwrap(data);
  } finally {
    clearTimeout(timer);
  }
}

// GET endpoint VamxAPI, return `result`
async function vamxGet(path, params = {}, { timeout = 60000 } = {}) {
  const url = new URL(BASE_URL + path);
  const apikey = getKey();
  for (const [k, v] of Object.entries({ ...params, apikey })) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  return request(url.toString(), { timeout });
}

// POST endpoint VamxAPI (body JSON), return `result`
async function vamxPost(path, body = {}, { params = {}, timeout = 60000 } = {}) {
  const url = new URL(BASE_URL + path);
  const apikey = getKey();
  for (const [k, v] of Object.entries({ ...params, apikey })) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  return request(url.toString(), { method: 'POST', body, timeout });
}

// Download file biner dari URL hasil VamxAPI
async function vamxDownload(url, { timeout = 60000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Gagal download file (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

function formatSeconds(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return '0:00';
  const m = Math.floor(n / 60);
  const s = Math.floor(n % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Adapter untuk plugin tiktok lama
async function vamxTiktok(url) {
  const r = await vamxGet('/api/v1/download/tiktok', { url });
  const isImage = r?.type === 'image';
  return {
    status: true,
    result: {
      type: r?.type,
      title: r?.title,
      duration: r?.duration,
      author: r?.author,
      data: isImage ? (r?.images || []) : (r?.video || r?.downloads?.video),
      alternatives: {
        hd: r?.downloads?.hdVideo,
        selected: r?.downloads?.video || r?.video,
        sd: r?.downloads?.video || r?.video
      },
      music_info: { url: r?.downloads?.audio || r?.audio },
      images: r?.images || []
    }
  };
}

function pickYoutubeAudioUrl(r) {
  if (!r || typeof r !== 'object') return null;
  const medias = Array.isArray(r.medias) ? r.medias : [];
  const audios = Array.isArray(r.audios) ? r.audios : [];
  const videos = Array.isArray(r.videos) ? r.videos : [];

  const mediaAudio = medias.find((x) => x && x.type === 'audio' && (x.url || x.download_url));
  const audioItem = audios.find((x) => x && (x.url || x.download_url || x.link));
  const selectedIsMp3 = String(r.selected_resolution || r.quality || '').toLowerCase().includes('mp3');

  const candidates = [
    r.audio,
    r.mp3,
    r.downloads?.audio,
    r.downloads?.mp3,
    r.downloads?.m4a,
    mediaAudio?.url,
    mediaAudio?.download_url,
    audioItem?.url,
    audioItem?.download_url,
    audioItem?.link,
    selectedIsMp3 ? r.download_url : null,
    selectedIsMp3 ? r.url : null,
    videos.find((x) => String(x?.type || x?.extension || '').toLowerCase().includes('audio') || String(x?.quality || '').toLowerCase().includes('mp3'))?.url
  ];

  for (const c of candidates) {
    if (typeof c === 'string' && /^https?:\/\//i.test(c)) return c;
  }
  return null;
}

async function vamxYtAudio(url) {
  let lastErr = null;
  for (const params of [{ url, format: 'mp3' }, { url, format: 'm4a' }, { url }]) {
    try {
      const r = await vamxGet('/api/v1/download/youtube', params, { timeout: 90000 });
      const mp3 = pickYoutubeAudioUrl(r);
      if (mp3) {
        return {
          status: true,
          result: {
            mp3,
            title: r?.title || r?.metadata?.title || '',
            thumbnail: r?.thumbnail || r?.metadata?.thumbnail || '',
            duration: r?.duration || r?.metadata?.duration || 0,
            source_url: r?.metadata?.videoUrl || url
          }
        };
      }
      lastErr = new Error('Response YouTube tidak berisi URL audio');
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`VamxAPI YouTube audio gagal: ${lastErr?.message || 'URL audio tidak ditemukan'}`);
}

async function vamxYtPlay(query) {
  const s = await vamxGet('/api/v1/search/youtube', { q: query, limit: 1 });
  const item = s?.items?.[0];
  if (!item) throw new Error('Lagu tidak ditemukan');
  const dl = await vamxYtAudio(item.url);
  return {
    status: true,
    result: {
      title: item.title || dl.result.title,
      author: item.author?.name || item.channel || 'Unknown',
      duration_timestamp: item.duration || formatSeconds(dl.result.duration),
      views: item.views || 0,
      mp3: dl.result.mp3,
      thumbnail: item.thumbnail || dl.result.thumbnail,
      url: item.url
    }
  };
}

async function vamxLlmText(prompt) {
  const r = await vamxPost('/api/v1/ai/llama', { prompt });
  if (typeof r === 'string') return r.trim();
  const text = r?.message ?? r?.reply ?? r?.text ?? r?.answer ?? r?.response ?? r?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('VamxAPI llama: field jawaban tidak dikenali');
  }
  return text.trim();
}

async function vamxTtsCharacter(text, character) {
  const r = await vamxGet('/api/v1/ai/tts-character', { text, character }, { timeout: 60000 });
  if (r?.audio_base64) return Buffer.from(r.audio_base64, 'base64');
  if (r?.data_uri) return Buffer.from(r.data_uri.split(',')[1], 'base64');
  throw new Error('VamxAPI tts-character: audio kosong');
}

async function vamxNgl(link, message, count = 1) {
  const username = String(link).trim().replace(/\/+$/, '').split('/').pop().split('?')[0];
  return vamxPost('/api/v1/tools/ngl', { username, message, count, delay: 0 });
}

async function vamxUpload(buffer, filename = 'file.bin') {
  const r = await vamxPost('/api/v1/upload/catbox', { base64: Buffer.from(buffer).toString('base64'), filename }, { timeout: 120000 });
  const url = r?.url || r?.link || r?.file;
  if (typeof url !== 'string' || !url) throw new Error('VamxAPI upload: URL tidak ditemukan');
  return url;
}

export { BASE_URL, vamxGet, vamxPost, vamxDownload, vamxTiktok, vamxYtAudio, vamxYtPlay, vamxLlmText, vamxTtsCharacter, vamxNgl, vamxUpload };
export default { BASE_URL, vamxGet, vamxPost, vamxDownload, vamxTiktok, vamxYtAudio, vamxYtPlay, vamxLlmText, vamxTtsCharacter, vamxNgl, vamxUpload };
