import axios from "../compat/vendor/axios.js";
import { createHmac } from "crypto";
import { ytSearchFirstYt } from "./ytplay.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const WEB = "https://open.spotify.com";
const PARTNER = "https://api-partner.spotify.com/pathfinder/v2/query";
const CLIENTTOKEN = "https://clienttoken.spotify.com/v1/clienttoken";
const SECRETS =
  "https://code.thetadev.de/ThetaDev/spotify-secrets/raw/branch/main/secrets/secretDict.json";
const SEARCH_HASH =
  "eef7cc54888d91bdd6802623477873caa3948ae173a0c34fd86827b267e94c03";
const SD_BASE = "https://spotidown.app";
const YT_API = "https://api.bot.invalid/downloader/youtubev2";

const f = (url, opts = {}) =>
  fetch(url, { ...opts, signal: AbortSignal.timeout(25000) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* --- TOTP (token anonim web player) --- */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32enc(buf) {
  let bits = 0, val = 0, out = "";
  for (const b of buf) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32dec(s) {
  let bits = 0, val = 0;
  const out = [];
  for (const c of String(s).replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(c);
    if (i < 0) continue;
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totp(secret, t = Date.now()) {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac("sha1", b32dec(secret)).update(c).digest();
  const o = h[19] & 15;
  const n =
    ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, "0");
}

/* --- Sesi Spotify (cache 8 menit) --- */
let session = null;

async function webVersion() {
  try {
    const html = await (await f(WEB, { headers: { "user-agent": UA } })).text();
    const m =
      html.match(/web-player\.[a-f0-9]+\.js/) ||
      html.match(/spotify-app-version"?[:=]"([\d.]+\.[a-f0-9]+)"/);
    const v = m && (m[1] || m[0].match(/\d[\d.]*\.[a-f0-9]+/)?.[0]);
    if (v) return v;
  } catch {}
  return "1.3.5.70.g62be614201d8";
}

async function getSession() {
  if (session && Date.now() - session.at < 8 * 60000) return session;
  const clientVersion = await webVersion();
  const dict = await (await f(SECRETS, { headers: { "user-agent": UA } })).json();
  const ver = Math.max(...Object.keys(dict).map(Number));
  const bytes = dict[String(ver)];
  const hex = Buffer.from(
    bytes.map((b, i) => b ^ ((i % 33) + 9)).join(""),
    "utf8",
  ).toString("hex");
  const code = totp(b32enc(Buffer.from(hex, "hex")));
  const tUrl = `${WEB}/api/token?reason=init&productType=web-player&totp=${code}&totpServer=${code}&totpVer=${ver}`;
  const tJson = await (
    await f(tUrl, { headers: { "user-agent": UA, accept: "*/*" } })
  ).json();
  if (!tJson.accessToken) throw new Error("Spotify tidak memberi token anonim");

  const ctJson = await (
    await f(CLIENTTOKEN, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": UA,
      },
      body: JSON.stringify({
        client_data: {
          client_version: clientVersion,
          client_id: tJson.clientId,
          js_sdk_data: {
            device_brand: "unknown",
            device_model: "unknown",
            os: "windows",
            os_version: "NT 10.0",
          },
        },
      }),
    })
  ).json();
  if (!ctJson?.granted_token?.token)
    throw new Error("Gagal mendapat client-token Spotify");

  session = {
    at: Date.now(),
    accessToken: tJson.accessToken,
    clientToken: ctJson.granted_token.token,
    clientVersion,
  };
  return session;
}

async function pathfinder(op, hash, variables, tries = 3) {
  let last = "";
  for (let i = 0; i < tries; i++) {
    try {
      const s = await getSession();
      const r = await f(PARTNER, {
        method: "POST",
        headers: {
          authorization: `Bearer ${s.accessToken}`,
          "client-token": s.clientToken,
          "app-platform": "WebPlayer",
          "spotify-app-version": s.clientVersion,
          "content-type": "application/json;charset=UTF-8",
          accept: "application/json",
          "accept-language": "en",
          origin: WEB,
          referer: WEB + "/",
          "user-agent": UA,
        },
        body: JSON.stringify({
          operationName: op,
          variables,
          extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
        }),
      });
      const txt = await r.text();
      if (r.status === 200 && txt.trim().startsWith("{")) {
        const j = JSON.parse(txt);
        if (j.errors?.length)
          throw new Error(j.errors[0].message || "query ditolak Spotify");
        return j.data;
      }
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = e.message;
    }
    session = null;
    await sleep(600 * (i + 1));
  }
  throw new Error(`pencarian Spotify gagal (${last})`);
}

/** Cari lagu di Spotify -> metadata (atau null). */
export async function searchTrack(term) {
  const data = await pathfinder("searchDesktop", SEARCH_HASH, {
    searchTerm: term,
    offset: 0,
    limit: 5,
    numberOfTopResults: 5,
    includeAudiobooks: true,
    includeArtistHasConcertsField: false,
    includePreReleases: true,
    includeAlbumPreReleases: false,
    includeAuthors: false,
    includeEpisodeContentRatingsV2: true,
    isPrefix: null,
    sectionFilters: ["GENERIC"],
  });
  const items = data?.searchV2?.tracksV2?.items || [];
  for (const it of items) {
    const t = it?.data || it?.item?.data || it?.item || it;
    if (!t?.uri) continue;
    const id = String(t.uri).split(":").pop();
    const artists = (t.artists?.items || [])
      .map((a) => a?.profile?.name)
      .filter(Boolean)
      .join(", ");
    const covers = (t.albumOfTrack?.coverArt?.sources || []).filter((c) => c?.url);
    const cover =
      covers.sort((a, b) => (b.height || 0) - (a.height || 0))[0]?.url || null;
    const ms = t.duration?.totalMilliseconds || 0;
    const sec = Math.round(ms / 1000);
    return {
      id,
      url: `${WEB}/track/${id}`,
      title: t.name || "",
      artist: artists,
      album: t.albumOfTrack?.name || null,
      duration: ms
        ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`
        : null,
      cover,
    };
  }
  return null;
}

/* --- spotidown.app --- */
class Jar {
  constructor() {
    this.m = new Map();
  }
  absorb(res) {
    for (const c of res.headers.getSetCookie?.() || []) {
      const kv = c.split(";")[0];
      const i = kv.indexOf("=");
      if (i > 0) this.m.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
    }
  }
  str() {
    return [...this.m].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  async fetch(url, opts = {}) {
    const headers = { ...opts.headers };
    const ck = this.str();
    if (ck) headers.cookie = ck;
    const res = await f(url, { ...opts, headers });
    this.absorb(res);
    return res;
  }
}

function sdForms(html) {
  const out = [];
  const formRe = /<form[^>]*name=["']submitspurl["'][^>]*>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = formRe.exec(html)) !== null) {
    const body = m[1];
    const data = body.match(/<input[^>]*name=["']data["'][^>]*value=["']([^"']*)["']/i)?.[1];
    if (!data) continue;
    out.push({
      data,
      base: body.match(/<input[^>]*name=["']base["'][^>]*value=["']([^"']*)["']/i)?.[1] || "",
      token: body.match(/<input[^>]*name=["']token["'][^>]*value=["']([^"']*)["']/i)?.[1] || "",
    });
  }
  return out;
}

function sdLinks(html) {
  let mp3 = null, cover = null;
  const aRe = /<a[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = aRe.exec(html)) !== null) {
    const href = m[1];
    const text = m[2].replace(/<[^>]+>/g, " ").trim().toLowerCase();
    if (!href) continue;
    if (text.includes("download mp3") || text.includes("download audio")) mp3 = href;
    if (text.includes("download cover")) cover = href;
  }
  return { mp3, cover };
}

async function spotidown(spotifyUrl) {
  const jar = new Jar();
  await (await jar.fetch(`${SD_BASE}/en3`, { headers: { "user-agent": UA } })).text();

  const common = {
    "user-agent": UA,
    "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
    origin: SD_BASE,
    referer: `${SD_BASE}/en3`,
    "x-requested-with": "XMLHttpRequest",
  };

  const r1 = await jar.fetch(`${SD_BASE}/action`, {
    method: "POST",
    headers: common,
    body: new URLSearchParams({ url: spotifyUrl, "g-recaptcha-response": "" }).toString(),
  });
  const j1 = await r1.json();
  if (j1?.error) throw new Error(j1.message || "spotidown: request error");
  const form = sdForms(j1?.data || "")[0];
  if (!form) throw new Error("spotidown: lagu tidak ditemukan");

  const r2 = await jar.fetch(`${SD_BASE}/action/track`, {
    method: "POST",
    headers: common,
    body: new URLSearchParams(form).toString(),
  });
  const j2 = await r2.json();
  if (j2?.error) throw new Error(j2.message || "spotidown: download error");
  const links = sdLinks(j2?.data || "");
  if (!links.mp3) throw new Error("spotidown: link mp3 tidak ditemukan");
  return links;
}

/* --- fallback: spotyloader.com --- */
async function spotyloader(spotifyUrl) {
  const { data } = await axios.post(
    "https://spotyloader.com/api/spotify/track",
    { url: spotifyUrl },
    {
      timeout: 25000,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": UA,
        Referer: "https://spotyloader.com/",
        Origin: "https://spotyloader.com",
      },
    },
  );
  if (!data?.downloadLink) throw new Error("spotyloader: tidak ada link");
  return {
    mp3: data.downloadLink,
    title: data.post?.name || null,
    artist: data.post?.artist || null,
  };
}

/* --- fallback terakhir: YouTube --- */
async function youtubeFallback(keyword) {
  const v = await ytSearchFirstYt(keyword);
  if (!v?.url) throw new Error("youtube: video tidak ditemukan");
  for (let i = 0; i < 4; i++) {
    const r = await axios.get(YT_API, {
      params: { url: v.url },
      timeout: 75000,
      validateStatus: () => true,
    });
    const res = r.data?.result;
    if (!r.data?.status || !res) throw new Error(r.data?.error || "youtube: API gagal");
    if (res.pending) {
      await sleep(4000);
      continue;
    }
    const p = res.audio?.downloadUrl || res.proxyUrl || res.mp3Url;
    if (!p) throw new Error("youtube: tidak ada link audio");
    return {
      download: /^https?:\/\//i.test(p) ? p : `https://api.bot.invalid${p}`,
      title: res.title || v.title,
      channel: v.channel,
      duration: v.length,
      thumbnail: v.thumb,
    };
  }
  throw new Error("youtube: konversi belum selesai");
}

/**
 * Unduh lagu Spotify. `query` = link track Spotify atau judul/artis.
 * Urutan: spotidown -> spotyloader -> YouTube.
 * @returns {{source,title,artist,album,duration,thumbnail,spotify_url,download_url}}
 */
export async function spotifyDL(query) {
  query = String(query || "").trim();
  if (!query) throw new Error("query kosong");

  const direct = query.match(
    /open\.spotify\.com\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})/,
  );

  let track = null;
  if (direct) {
    track = {
      id: direct[1],
      url: `${WEB}/track/${direct[1]}`,
      title: null, artist: null, album: null, duration: null, cover: null,
    };
  } else {
    try { track = await searchTrack(query); } catch {}
  }

  if (track) {
    try {
      const l = await spotidown(track.url);
      return {
        source: "spotidown",
        title: track.title,
        artist: track.artist,
        album: track.album,
        duration: track.duration,
        thumbnail: track.cover || l.cover || null,
        spotify_url: track.url,
        download_url: l.mp3,
      };
    } catch {}

    try {
      const l = await spotyloader(track.url);
      return {
        source: "spotyloader",
        title: track.title || l.title,
        artist: track.artist || l.artist,
        album: track.album,
        duration: track.duration,
        thumbnail: track.cover,
        spotify_url: track.url,
        download_url: l.mp3,
      };
    } catch {}
  }

  const keyword = track?.title ? `${track.artist} ${track.title}` : query;
  const p = await youtubeFallback(keyword);
  return {
    source: "youtube",
    title: track?.title || p.title,
    artist: track?.artist || p.channel || null,
    album: track?.album || null,
    duration: track?.duration || p.duration || null,
    thumbnail: track?.cover || p.thumbnail || null,
    spotify_url: track?.url || null,
    download_url: p.download,
  };
}

export default spotifyDL;
