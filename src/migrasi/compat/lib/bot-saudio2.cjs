'use strict';

/**
 * Audio sticker (sticker animasi + audio) untuk plugin saudio2
 *
 * Sumber input:
 *   1. Link TikTok            -> .saudio2 https://vt.tiktok.com/xxx -29s
 *      Banyak link (tanpa batas), pisah koma/spasi:
 *      .saudio2 link1, link2, link3 -pack
 *   2. Reply video            -> .saudio2 -5s
 *   3. Reply album / rich     -> tiap video di album jadi satu audio sticker
 *   4. Reply teks berisi link TikTok
 *   5. Ganti suara (-audio)   -> reply gambar/video + link TikTok -audio
 *   6. Reply audio + kirim gambar/video dengan caption perintah (hasil sama dgn no.5)
 *
 * Volume: -vol 2 (2x), -vol 150%, -vol 0.5 (rentang 0.1x - 10x), berlaku untuk semua mode.
 * Gaya: --crop (-c), --resize WxH (-r), --circle, --rounded.
 * Potong durasi: token `-<angka>s` (mis. -1s, -29s, -2.5s) memotong dari detik 0.
 *
 * KUALITAS: tidak ada kompresi bertahap seperti sebelumnya.
 *   - Gambar  : WebP LOSSLESS (tanpa kehilangan kualitas).
 *   - Video   : fps asli sumber (maks 30, tidak ada frame yang dibuang), kualitas WebP 90.
 *   - Audio   : Opus 128k (stereo dipertahankan), bukan 64k mono.
 *   - TikTok  : kualitas HD (hdplay) lebih dulu, bukan versi SD.
 *   Penurunan kualitas HANYA terjadi bila WebP melebihi batas TARGET_WEBP_BYTES
 *   (bawaan 0,9 MB, batas aman render sticker WhatsApp; ubah lewat env AUDIOSTICKER_MAX_WEBP_MB) supaya WhatsApp tidak menolak
 *   file terlalu besar. Kalau itu terjadi, hasil kirim membawa `compressed: true`.
 *
 * Payload audio-sticker (protobuf field 134 + field 26 bersarang) berasal dari kode ©iEnz.
 * Syarat: Node.js >= 16, ffmpeg (libwebp + libopus), ffprobe, axios, Baileys.
 * Opsional: yt-dlp (cadangan unduh TikTok).
 *
 * Penyesuaian untuk bot Bot (hanya ini yang berbeda dari versi asli):
 *   - setBaileys(mod): plugin ESM mendaftarkan modul 'bot' (require() tidak bisa memuat paket ESM).
 *   - loadItemBuffer: item bisa berupa { buffer } (dipakai untuk album foto dari collector bot).
 */

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const axios = require('./axios-cjs.cjs');

// ---------------------------------------------------------------------------
// Konstanta
// ---------------------------------------------------------------------------

const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const MAX_STICKER_SECONDS = 60;
const MIN_RESIZE = 16;
const MAX_RESIZE = 512;
const MIN_VOLUME = 0.1;
const MAX_VOLUME = 10;
const MIN_CUT_SECONDS = 0.5;
const MAX_FPS = 30;
const DEFAULT_FPS = 25;
// Batas ukuran WebP: kualitas baru diturunkan hanya kalau hasil melebihi ini.
const TARGET_WEBP_BYTES = Math.round(Math.max(0.1, Number(process.env.AUDIOSTICKER_MAX_WEBP_MB) || 0.9) * 1024 * 1024);
const FFMPEG_TIMEOUT_MS = 300000;
const ALBUM_SEND_DELAY_MS = 700;
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

const RAW_FIELDS = Symbol.for('sticker-audio.rawFields');
const PATCH_FLAG = Symbol.for('sticker-audio.encodePatched');

const BAILEYS_CANDIDATES = ['bot', '@whiskeysockets/baileys', 'baileys', '@adiwajshing/baileys'];
const TIKTOK_HOST_RE = /(^|\.)tiktok\.com$/i;

const HKDF_INFO = { audio: 'WhatsApp Audio Keys', sticker: 'WhatsApp Image Keys' };
const MEDIA_PATH = { audio: '/mms/audio', sticker: '/mms/image' };

// ---------------------------------------------------------------------------
// Utilitas umum
// ---------------------------------------------------------------------------

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Kesalahan input user (bukan bug): case menampilkan pesan + arahan ke panduan. */
class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
    this.isUsage = true;
  }
}
const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest();
const round2 = n => Math.round(n * 100) / 100;

function assertBuffer(buffer, label) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 64) throw new Error(`${label} kosong atau tidak valid`);
  if (buffer.length > MAX_MEDIA_BYTES) throw new Error(`${label} melebihi ${Math.round(MAX_MEDIA_BYTES / 1024 / 1024)}MB`);
}

function isSafeHttpUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || /\.(localhost|local|internal)$/.test(host)) return false;
    if (net.isIPv4(host)) {
      const [a, b] = host.split('.').map(Number);
      if (a === 0 || a === 10 || a === 127) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
    }
    if (net.isIPv6(host) && (host === '::1' || host === '::' || /^(fc|fd|fe80)/.test(host))) return false;
    return true;
  } catch {
    return false;
  }
}

function parseTikTokUrl(raw) {
  try {
    const url = new URL(String(raw).trim());
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (!TIKTOK_HOST_RE.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const clampSize = n => {
  const v = Math.min(MAX_RESIZE, Math.max(MIN_RESIZE, n));
  return v - (v % 2);
};

function parseVolumeValue(raw) {
  const match = /^(\d+(?:[.,]\d+)?)(x|%)?$/i.exec(String(raw || ''));
  if (!match) return null;
  const n = parseFloat(match[1].replace(',', '.'));
  return match[2] === '%' ? n / 100 : n;
}

/**
 * Pecah argumen command.
 * `-29s` => seconds. `-pack` => pack. `-audio` => audioMode. `-vol 2` => volume.
 * `--crop|-c`, `--circle`, `--rounded`, `--resize|-r WxH` => style.
 * `help` / `panduan` / `-h` => help. Semua URL => urls. Kata biasa => packName/author.
 */
function parseArgs(text) {
  const tokens = String(text || '').trim().split(/\s+|,(?=https?:\/\/)/).map(t => t.replace(/,+$/, '')).filter(Boolean);
  let seconds = null;
  let pack = false;
  let audioMode = false;
  let help = false;
  let volume = 1;
  const urls = [];
  const words = [];
  const style = { crop: false, circle: false, rounded: false, resize: null };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const cut = /^-(\d+(?:[.,]\d+)?)(?:s|sec|detik)$/i.exec(token);
    if (cut) {
      seconds = parseFloat(cut[1].replace(',', '.'));
      continue;
    }
    if (/^(help|panduan|bantuan|-h|--help)$/i.test(token)) { help = true; continue; }
    if (/^-pack$/i.test(token)) { pack = true; continue; }
    if (/^-audio$/i.test(token)) { audioMode = true; continue; }
    const volInline = /^-vol(?:ume)?[=:]?(\d.*)$/i.exec(token);
    if (volInline || /^-vol(?:ume)?$/i.test(token)) {
      const value = parseVolumeValue(volInline ? volInline[1] : tokens[i + 1]);
      if (value === null) throw new UsageError('Format volume salah. Contoh: -vol 2 (2x lebih keras), -vol 150%, -vol 0.5');
      if (value < MIN_VOLUME || value > MAX_VOLUME) throw new UsageError(`Volume harus antara ${MIN_VOLUME}x dan ${MAX_VOLUME}x`);
      volume = round2(value);
      if (!volInline) i += 1;
      continue;
    }
    if (/^(--crop|-c)$/i.test(token)) { style.crop = true; continue; }
    if (/^--circle$/i.test(token)) { style.circle = true; continue; }
    if (/^--rounded$/i.test(token)) { style.rounded = true; continue; }
    if (/^(--resize|-r)$/i.test(token)) {
      const size = /^(\d{1,4})x(\d{1,4})$/i.exec(tokens[i + 1] || '');
      if (!size) throw new UsageError('Format resize salah. Contoh: --resize 256x256');
      style.resize = { w: clampSize(parseInt(size[1], 10)), h: clampSize(parseInt(size[2], 10)) };
      i += 1;
      continue;
    }
    if (/^https?:\/\//i.test(token)) {
      if (!urls.includes(token)) urls.push(token);
      continue;
    }
    if (!token.startsWith('-')) words.push(token);
  }
  if (seconds !== null && !(seconds >= MIN_CUT_SECONDS)) {
    throw new UsageError(`Durasi potong minimal ${MIN_CUT_SECONDS} detik`);
  }
  return {
    url: urls[0] || null, urls, seconds, pack, audioMode, help, volume, style,
    packName: words[0] || null, author: words[1] || null
  };
}

// ---------------------------------------------------------------------------
// Baileys
// ---------------------------------------------------------------------------

// Modul yang didaftarkan plugin ESM (require() tidak bisa memuat paket ESM-only).
const registeredBaileys = [];

function setBaileys(mod) {
  if (mod && mod.proto && mod.proto.Message && !registeredBaileys.includes(mod)) registeredBaileys.push(mod);
}

function tryLoadBaileys() {
  const found = [];
  const seenProto = new Set();
  for (const mod of registeredBaileys) {
    if (mod && mod.proto && mod.proto.Message && !seenProto.has(mod.proto)) {
      seenProto.add(mod.proto);
      found.push(mod);
    }
  }
  for (const name of BAILEYS_CANDIDATES) {
    try {
      const mod = require(name);
      if (mod && mod.proto && mod.proto.Message && !seenProto.has(mod.proto)) {
        seenProto.add(mod.proto);
        found.push(mod);
      }
    } catch {
      // paket tidak terpasang; coba kandidat berikutnya
    }
  }
  return found;
}

function requireBaileys() {
  const instances = tryLoadBaileys();
  if (!instances.length) throw new Error('Paket Baileys tidak ditemukan (bot / baileys / @whiskeysockets/baileys)');
  return instances;
}

/** Idempoten: hanya bertindak pada pesan yang membawa RAW_FIELDS. */
function installRawFieldPatch(proto) {
  const Message = proto.Message;
  if (Message.encode && Message.encode[PATCH_FLAG]) return;
  const original = Message.encode;
  const patched = function encode(msg, writer) {
    const out = original.call(this, msg, writer);
    const raw = msg && msg[RAW_FIELDS];
    if (raw) {
      for (const [field, body] of raw) out.uint32(field * 8 + 2).bytes(body);
    }
    return out;
  };
  patched[PATCH_FLAG] = true;
  Message.encode = patched;
}

// ---------------------------------------------------------------------------
// Protobuf manual (varint + length-delimited)
// ---------------------------------------------------------------------------

function varint(n) {
  const out = [];
  while (n > 127) {
    out.push((n % 128) | 128);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return Buffer.from(out);
}

const ld = (field, body) => Buffer.concat([varint(field * 8 + 2), varint(body.length), body]);

const mediaDomainInfo = key => ld(74, Buffer.concat([Buffer.from([0x08, 0x01]), ld(2, key)]));

// ---------------------------------------------------------------------------
// Proses eksternal (ffmpeg / ffprobe / yt-dlp)
// ---------------------------------------------------------------------------

function run(cmd, args, { timeout = FFMPEG_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timeout`));
    }, timeout);
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (stdout.length > 1e6) stdout = stdout.slice(-1e6);
    });
    child.stderr.on('data', chunk => {
      stderr += chunk;
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    child.on('error', error => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT' ? new Error(`${cmd} tidak terpasang`) : error);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) return resolve(stdout);
      reject(new Error(`${cmd} gagal (kode ${code}): ${stderr.slice(-400).trim()}`));
    });
  });
}

function parseRate(value) {
  const m = /^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/.exec(String(value || ''));
  if (!m) return 0;
  const num = parseFloat(m[1]);
  const den = m[2] ? parseFloat(m[2]) : 1;
  const rate = den ? num / den : 0;
  return Number.isFinite(rate) && rate > 0 && rate < 1000 ? rate : 0;
}

async function probeMedia(file) {
  try {
    const out = await run('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration:stream=codec_type,channels,avg_frame_rate,r_frame_rate',
      '-of', 'json',
      file
    ], { timeout: 30000 });
    const info = JSON.parse(out);
    const duration = parseFloat(info.format && info.format.duration);
    const streams = Array.isArray(info.streams) ? info.streams : [];
    const video = streams.find(s => s.codec_type === 'video');
    const audio = streams.find(s => s.codec_type === 'audio');
    return {
      duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
      hasAudio: streams.some(s => s.codec_type === 'audio'),
      hasVideo: !!video,
      fps: video ? (parseRate(video.avg_frame_rate) || parseRate(video.r_frame_rate)) : 0,
      channels: audio && Number(audio.channels) > 0 ? Number(audio.channels) : 0
    };
  } catch (error) {
    if (/tidak terpasang/.test(error.message)) throw error;
    return { duration: 0, hasAudio: null, hasVideo: null, fps: 0, channels: 0 };
  }
}

/** limit = null berarti "ikuti video penuh" (tanpa -t). */
function planDuration(total, requested) {
  const cut = requested && (!total || requested < total);
  const wanted = cut ? requested : (total || MAX_STICKER_SECONDS);
  const clamped = wanted > MAX_STICKER_SECONDS;
  const duration = Math.min(wanted, MAX_STICKER_SECONDS);
  return {
    duration: round2(duration),
    limit: cut || clamped ? round2(duration) : null,
    requested: requested || null,
    totalDuration: round2(total || 0),
    clamped
  };
}

/** Topeng alpha (PNG sekali jadi) untuk --circle / --rounded; null bila tidak perlu. */
async function makeMask(dir, style, w, h) {
  if (!style.circle && !style.rounded) return null;
  const mask = path.join(dir, 'mask.png');
  let expr;
  if (style.circle) {
    expr = 'if(lte(pow(X-(W-1)/2,2)+pow(Y-(H-1)/2,2),pow(min(W,H)/2,2)),255,0)';
  } else {
    const r = Math.max(2, Math.round(Math.min(w, h) * 0.1));
    expr = `if(lte(pow(max(0,max(${r}-X,X-(W-1-${r}))),2)+pow(max(0,max(${r}-Y,Y-(H-1-${r}))),2),pow(${r},2)),255,0)`;
  }
  await run('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}`,
    '-frames:v', '1',
    '-vf', `format=gray,geq=lum='${expr}'`,
    mask
  ]);
  return mask;
}

/**
 * Tangga kualitas video. Anak tangga pertama = kualitas terbaik (fps asli, q90);
 * turun ke bawah HANYA kalau WebP melebihi TARGET_WEBP_BYTES.
 */
function buildLadder(srcFps) {
  const top = Math.min(MAX_FPS, Math.max(5, Math.round(srcFps || DEFAULT_FPS)));
  const raw = [
    { fps: top, quality: 90 },
    { fps: top, quality: 80 },
    { fps: Math.min(top, 24), quality: 70 },
    { fps: Math.min(top, 15), quality: 55 },
    { fps: Math.min(top, 12), quality: 40 },
    { fps: Math.min(top, 10), quality: 28 },
    { fps: Math.min(top, 8), quality: 20 }
  ];
  return raw.filter((step, i) => i === 0 || step.fps !== raw[i - 1].fps || step.quality !== raw[i - 1].quality);
}

/** Hasil: { buffer, level } (level 0 = kualitas terbaik, >0 = terpaksa diturunkan). */
async function encodeAnimatedWebp(input, dir, plan, style) {
  const output = path.join(dir, 'sticker.webp');
  const w = style.resize ? style.resize.w : 512;
  const h = style.resize ? style.resize.h : 512;
  const mask = await makeMask(dir, style, w, h);
  const ladder = buildLadder(plan.fps);
  let best = null;
  let level = 0;
  for (let i = 0; i < ladder.length; i += 1) {
    const step = ladder[i];
    const chain = [`fps=${step.fps}`];
    if (style.crop) chain.push("crop='min(iw,ih)':'min(iw,ih)'");
    chain.push(
      `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos`,
      'format=rgba',
      `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black@0`
    );

    const args = ['-v', 'error', '-y', '-i', input];
    if (mask) {
      args.push('-loop', '1', '-framerate', String(step.fps), '-t', String(round2(plan.duration + 1)), '-i', mask);
      args.push(
        '-filter_complex', `[0:v]${chain.join(',')}[v];[1:v]format=gray[m];[v][m]alphamerge[out]`,
        '-map', '[out]'
      );
    } else {
      args.push('-vf', chain.join(','));
    }
    const limit = mask ? plan.duration : plan.limit;
    if (limit) args.push('-t', String(limit));
    args.push(
      '-an', '-sn',
      '-c:v', 'libwebp',
      '-q:v', String(step.quality),
      '-compression_level', '6',
      '-loop', '0',
      '-preset', 'default',
      '-f', 'webp',
      output
    );
    await run('ffmpeg', args);
    best = await fs.promises.readFile(output);
    level = i;
    if (best.length <= TARGET_WEBP_BYTES) break;
  }
  return { buffer: best, level };
}

/** Gambar -> WebP statis LOSSLESS; turun ke lossy hanya kalau melebihi batas ukuran. */
async function encodeStaticWebp(input, dir, style) {
  const output = path.join(dir, 'sticker.webp');
  const w = style.resize ? style.resize.w : 512;
  const h = style.resize ? style.resize.h : 512;
  const mask = await makeMask(dir, style, w, h);
  const chain = [];
  if (style.crop) chain.push("crop='min(iw,ih)':'min(iw,ih)'");
  chain.push(
    `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos`,
    'format=rgba',
    `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black@0`
  );

  const steps = [{ lossless: true }, { quality: 95 }, { quality: 85 }, { quality: 70 }];
  let best = null;
  let level = 0;
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const args = ['-v', 'error', '-y', '-i', input];
    if (mask) {
      args.push(
        '-loop', '1', '-i', mask,
        '-filter_complex', `[0:v]${chain.join(',')}[v];[1:v]format=gray[m];[v][m]alphamerge[out]`,
        '-map', '[out]'
      );
    } else {
      args.push('-vf', chain.join(','));
    }
    args.push('-frames:v', '1', '-an', '-sn', '-c:v', 'libwebp');
    if (step.lossless) args.push('-lossless', '1', '-q:v', '100');
    else args.push('-q:v', String(step.quality));
    args.push('-compression_level', '6', '-f', 'webp', output);
    await run('ffmpeg', args);
    best = await fs.promises.readFile(output);
    level = i;
    if (best.length <= TARGET_WEBP_BYTES) break;
  }
  return { buffer: best, level };
}

/** Opus 128k (stereo dipertahankan), tanpa turun jadi mono 64k. */
async function encodeOpus(input, dir, limit, volume = 1, missingMessage = 'Video tidak punya audio', channels = 0) {
  const output = path.join(dir, 'audio.ogg');
  const ch = channels > 0 ? Math.min(channels, 2) : 2;
  const args = ['-v', 'error', '-y', '-i', input];
  if (limit) args.push('-t', String(limit));
  args.push('-vn', '-map', '0:a:0', '-map_metadata', '-1');
  if (volume > 1) args.push('-af', `volume=${volume},alimiter=limit=0.95`);
  else if (volume < 1) args.push('-af', `volume=${volume}`);
  args.push(
    '-c:a', 'libopus',
    '-application', 'audio',
    '-vbr', 'on',
    '-b:a', ch >= 2 ? '128k' : '96k',
    '-ar', '48000',
    '-ac', String(ch),
    '-f', 'ogg',
    output
  );
  try {
    await run('ffmpeg', args);
  } catch (error) {
    if (/matches no streams|does not contain any stream/i.test(error.message)) {
      throw new Error(missingMessage);
    }
    throw error;
  }
  return fs.promises.readFile(output);
}

function parseWebp(b) {
  if (
    b.length < 30 ||
    b.toString('ascii', 0, 4) !== 'RIFF' ||
    b.toString('ascii', 8, 12) !== 'WEBP'
  ) throw new Error('WebP tidak valid');

  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') {
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff, isAnimated: false };
  }
  if (chunk === 'VP8L') {
    return {
      width: 1 + (b[21] | ((b[22] & 0x3f) << 8)),
      height: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)),
      isAnimated: false
    };
  }
  if (chunk === 'VP8X') {
    return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3), isAnimated: (b[20] & 2) !== 0 };
  }
  throw new Error('Chunk WebP tidak didukung');
}

/**
 * Media (Buffer) -> { webp, opus, info, plan, replaced, visualKind, level }.
 * level: 0 = kualitas terbaik; >0 = terpaksa diturunkan karena melebihi TARGET_WEBP_BYTES.
 */
async function prepareMedia(mediaBuffer, seconds, style = {}, options = {}) {
  const { audioBuffer = null, visualKind = 'video', volume = 1 } = options;
  assertBuffer(mediaBuffer, visualKind === 'image' ? 'Gambar' : 'Video');
  const fullStyle = { crop: false, circle: false, rounded: false, resize: null, ...style };
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sticker-audio-'));
  try {
    const input = path.join(dir, 'input.bin');
    await fs.promises.writeFile(input, mediaBuffer);

    let plan;
    let visualPlan = null;
    let audioInput = input;
    let channels = 0;
    const replaced = !!audioBuffer;

    if (replaced) {
      assertBuffer(audioBuffer, 'Audio');
      audioInput = path.join(dir, 'audio-src.bin');
      await fs.promises.writeFile(audioInput, audioBuffer);
      const audioProbe = await probeMedia(audioInput);
      if (audioProbe.hasAudio === false) throw new Error('Sumber audio tidak punya suara');
      channels = audioProbe.channels;
      plan = planDuration(audioProbe.duration, seconds);
      if (visualKind === 'video') {
        const visualProbe = await probeMedia(input);
        if (visualProbe.hasVideo === false) throw new Error('Berkas tidak berisi video');
        visualPlan = visualProbe.duration > 0 && visualProbe.duration <= plan.duration
          ? { duration: round2(visualProbe.duration), limit: null, fps: visualProbe.fps }
          : { duration: plan.duration, limit: plan.duration, fps: visualProbe.fps };
      }
    } else {
      if (visualKind === 'image') {
        throw new UsageError('Gambar tidak punya suara. Tambahkan -audio <link tiktok>, atau reply audio sambil kirim gambar');
      }
      const probe = await probeMedia(input);
      if (probe.hasVideo === false) throw new Error('Berkas tidak berisi video');
      if (probe.hasAudio === false) throw new Error('Video tidak punya audio');
      channels = probe.channels;
      plan = planDuration(probe.duration, seconds);
      visualPlan = { ...plan, fps: probe.fps };
    }

    const [visual, opus] = await Promise.all([
      visualKind === 'image'
        ? encodeStaticWebp(input, dir, fullStyle)
        : encodeAnimatedWebp(input, dir, visualPlan, fullStyle),
      encodeOpus(audioInput, dir, plan.limit, volume, replaced ? 'Sumber audio tidak punya suara' : 'Video tidak punya audio', channels)
    ]);
    const webp = visual.buffer;
    if (!webp || webp.length < 100) throw new Error('Konversi sticker gagal');
    if (!opus || opus.length < 100) throw new Error('Konversi audio gagal');
    return { webp, opus, info: parseWebp(webp), plan, replaced, visualKind, level: visual.level };
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Unduh media
// ---------------------------------------------------------------------------

async function streamToBuffer(stream, limit = MAX_MEDIA_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error(`Media melebihi ${Math.round(limit / 1024 / 1024)}MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function downloadUrl(url, label = 'Media') {
  if (!isSafeHttpUrl(url)) throw new Error(`${label}: URL tidak valid`);
  const response = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 60000,
    maxContentLength: MAX_MEDIA_BYTES,
    maxBodyLength: MAX_MEDIA_BYTES,
    maxRedirects: 3,
    headers: { 'User-Agent': USER_AGENT },
    validateStatus: status => status >= 200 && status < 300
  });
  const buffer = Buffer.from(response.data);
  assertBuffer(buffer, label);
  return buffer;
}

async function downloadWhatsAppNode(alip, item) {
  const type = ['image', 'audio'].includes(item.kind) ? item.kind : 'video';
  const defaultMime = { image: 'image/jpeg', audio: 'audio/ogg', video: 'video/mp4' }[type];
  const attempts = [];
  for (const baileys of tryLoadBaileys()) {
    if (typeof baileys.downloadContentFromMessage !== 'function') continue;
    attempts.push(async () => streamToBuffer(await baileys.downloadContentFromMessage(item.node, type)));
  }
  if (typeof item.download === 'function') attempts.push(() => item.download());
  if (alip && typeof alip.downloadMediaMessage === 'function') {
    attempts.push(() => alip.downloadMediaMessage({ message: { [`${type}Message`]: item.node } }));
    attempts.push(() => alip.downloadMediaMessage({ msg: item.node, type, mime: item.node.mimetype || defaultMime }));
  }

  let lastError;
  for (const attempt of attempts) {
    try {
      const result = await attempt();
      const buffer = Buffer.isBuffer(result) ? result : Buffer.from(result);
      assertBuffer(buffer, 'Media WhatsApp');
      return buffer;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Gagal mengunduh media WhatsApp');
}

async function tikwmDownload(url) {
  const body = new URLSearchParams({ url, hd: '1' }).toString();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await axios.post('https://www.tikwm.com/api/', body, {
      timeout: 30000,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'User-Agent': USER_AGENT },
      validateStatus: status => status >= 200 && status < 300
    });
    const json = response.data || {};
    if (json.code === 0 && json.data) {
      // HD lebih dulu; versi SD (play) hanya cadangan.
      const links = [json.data.hdplay, json.data.play, json.data.wmplay].filter(Boolean);
      if (!links.length) throw new Error('Postingan TikTok ini tidak berisi video (foto/slideshow)');
      let lastError;
      for (const link of links) {
        try {
          return await downloadUrl(link.startsWith('/') ? `https://www.tikwm.com${link}` : link, 'Video TikTok');
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError;
    }
    if (attempt === 0 && /limit/i.test(String(json.msg))) {
      await sleep(1500);
      continue;
    }
    throw new Error(`tikwm: ${json.msg || 'respons tidak valid'}`);
  }
  throw new Error('tikwm: gagal');
}

async function ytdlpDownload(url) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sticker-audio-dl-'));
  try {
    await run('yt-dlp', [
      '--no-playlist',
      '--no-warnings',
      '--max-filesize', '50M',
      '-f', 'bestvideo*+bestaudio/best',
      '--merge-output-format', 'mp4',
      '-o', path.join(dir, 'video.%(ext)s'),
      '--',
      url
    ], { timeout: 120000 });
    const file = (await fs.promises.readdir(dir)).find(name => name.startsWith('video.'));
    if (!file) throw new Error('yt-dlp tidak menghasilkan berkas');
    const buffer = await fs.promises.readFile(path.join(dir, file));
    assertBuffer(buffer, 'Video TikTok');
    return buffer;
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Urutan: hook proyek (options.downloadTikTok) -> tikwm (HD) -> yt-dlp. */
async function downloadTikTokVideo(url, options = {}) {
  if (typeof options.downloadTikTok === 'function') {
    const result = await options.downloadTikTok(url);
    const buffer = Buffer.isBuffer(result) ? result : result && result.buffer;
    assertBuffer(buffer, 'Video TikTok');
    return buffer;
  }
  const errors = [];
  try {
    return await tikwmDownload(url);
  } catch (error) {
    errors.push(error.message);
  }
  try {
    return await ytdlpDownload(url);
  } catch (error) {
    errors.push(error.message);
  }
  throw new Error(`Gagal mengunduh TikTok (${errors.join(' | ')})`);
}

async function loadItemBuffer(alip, item, options) {
  if (Buffer.isBuffer(item.buffer)) return item.buffer;
  if (item.tiktokUrl) return downloadTikTokVideo(item.tiktokUrl, options);
  if (item.node) return downloadWhatsAppNode(alip, item);
  if (item.url) return downloadUrl(item.url, 'Media rich response');
  throw new Error('Item input tidak dikenali');
}

// ---------------------------------------------------------------------------
// Upload terenkripsi ke server media WhatsApp
// ---------------------------------------------------------------------------

async function getMediaConn(alip) {
  const iq = await alip.query({
    tag: 'iq',
    attrs: { id: `sa-${crypto.randomBytes(6).toString('hex')}`, to: 's.whatsapp.net', type: 'set', xmlns: 'w:m' },
    content: [{ tag: 'media_conn', attrs: {} }]
  });
  const node = iq && Array.isArray(iq.content) ? iq.content.find(item => item.tag === 'media_conn') : null;
  if (!node) throw new Error('Gagal mendapatkan media_conn');
  const auth = node.attrs && node.attrs.auth;
  const hosts = (node.content || []).filter(item => item.tag === 'host').map(item => item.attrs && item.attrs.hostname).filter(Boolean);
  if (!auth || !hosts.length) throw new Error('media_conn tidak berisi host upload');
  return { auth, hosts };
}

async function uploadEncrypted(mediaConn, plain, kind) {
  const mediaKey = crypto.randomBytes(32);
  const expanded = Buffer.from(crypto.hkdfSync('sha256', mediaKey, Buffer.alloc(32), HKDF_INFO[kind], 112));
  const iv = expanded.subarray(0, 16);
  const cipher = crypto.createCipheriv('aes-256-cbc', expanded.subarray(16, 48), iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const mac = crypto.createHmac('sha256', expanded.subarray(48, 80)).update(iv).update(encrypted).digest().subarray(0, 10);
  const file = Buffer.concat([encrypted, mac]);
  const fileEncSha256 = sha256(file);
  const token = encodeURIComponent(fileEncSha256.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''));

  let lastError;
  for (const host of mediaConn.hosts) {
    try {
      const response = await axios.post(
        `https://${host}${MEDIA_PATH[kind]}/${token}?auth=${encodeURIComponent(mediaConn.auth)}&token=${token}`,
        file,
        {
          timeout: 120000,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': file.length,
            Origin: 'https://web.whatsapp.com'
          },
          maxContentLength: MAX_MEDIA_BYTES * 2,
          maxBodyLength: MAX_MEDIA_BYTES * 2
        }
      );
      const json = response.data || {};
      const directPath = json.direct_path || json.directPath;
      if (!directPath) throw new Error(`upload ${kind} tidak mengembalikan directPath`);
      return {
        url: json.url || `https://mmg.whatsapp.net${directPath}`,
        directPath,
        mediaKey,
        fileEncSha256,
        fileSha256: sha256(plain),
        fileLength: plain.length,
        mediaKeyTimestamp: Math.floor(Date.now() / 1000)
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error(`Semua host upload ${kind} gagal`);
}

// ---------------------------------------------------------------------------
// Rakit + kirim audio sticker
// ---------------------------------------------------------------------------

function buildPayload(proto, a, s, opus, webp) {
  const audioBytes = Buffer.concat([
    Buffer.from(proto.Message.AudioMessage.encode(
      proto.Message.AudioMessage.create({
        url: a.url,
        mimetype: opus.mimetype,
        fileSha256: a.fileSha256,
        fileEncSha256: a.fileEncSha256,
        fileLength: a.fileLength,
        mediaKey: a.mediaKey,
        directPath: a.directPath,
        mediaKeyTimestamp: a.mediaKeyTimestamp
      })
    ).finish()),
    ld(17, mediaDomainInfo(a.mediaKey))
  ]);

  const stickerBase = Buffer.concat([
    Buffer.from(proto.Message.StickerMessage.encode(
      proto.Message.StickerMessage.create({
        url: s.url,
        fileSha256: s.fileSha256,
        fileEncSha256: s.fileEncSha256,
        mediaKey: s.mediaKey,
        mimetype: 'image/webp',
        height: webp.height,
        width: webp.width,
        directPath: s.directPath,
        fileLength: s.fileLength,
        mediaKeyTimestamp: s.mediaKeyTimestamp,
        isAnimated: webp.isAnimated,
        stickerSentTs: Date.now()
      })
    ).finish()),
    ld(17, Buffer.concat([mediaDomainInfo(s.mediaKey), ld(82, varint(13001))]))
  ]);

  const futureProofBody = ld(1, ld(26, Buffer.concat([stickerBase, ld(26, audioBytes)])));

  const payload = proto.Message.create({
    messageContextInfo: { messageSecret: crypto.randomBytes(32) }
  });
  payload[RAW_FIELDS] = [[134, futureProofBody]];
  return payload;
}

async function sendAudioSticker({ alip, chat, video, audio, visualKind, seconds, style, volume = 1, keepWebp, prepareSticker }) {
  const instances = requireBaileys();
  for (const baileys of instances) installRawFieldPatch(baileys.proto);
  const proto = instances[0].proto;

  const media = await prepareMedia(video, seconds, style, { audioBuffer: audio, visualKind, volume });
  const opus = { buf: media.opus, mimetype: 'audio/ogg; codecs=opus' };

  const mediaConn = await getMediaConn(alip);
  // prepareSticker (opsional, dari plugin): upload sticker pakai fungsi bawaan bot/Baileys; gagal -> upload manual.
  const uploadSticker = async () => {
    if (typeof prepareSticker === 'function') {
      try {
        const r = await prepareSticker(media.webp, media.info.isAnimated);
        if (r && r.url && r.directPath && r.mediaKey && r.fileEncSha256 && r.fileSha256) {
          return { ...r, fileLength: Number(r.fileLength) || media.webp.length, mediaKeyTimestamp: Number(r.mediaKeyTimestamp) || Math.floor(Date.now() / 1000) };
        }
      } catch {
        // jatuh ke upload manual
      }
    }
    return uploadEncrypted(mediaConn, media.webp, 'sticker');
  };
  const [a, s] = await Promise.all([
    uploadEncrypted(mediaConn, opus.buf, 'audio'),
    uploadSticker()
  ]);

  const payload = buildPayload(proto, a, s, opus, media.info);
  const result = await alip.relayMessage(chat, payload, {});

  return {
    messageId: typeof result === 'string' ? result : (result && ((result.key && result.key.id) || result.messageId)) || null,
    duration: media.plan.duration,
    requested: media.plan.requested,
    totalDuration: media.plan.totalDuration,
    clamped: media.plan.clamped,
    limit: media.plan.limit,
    volume,
    replacedAudio: media.replaced,
    visualKind: media.visualKind,
    // false = kualitas terbaik; true = terpaksa diturunkan karena melebihi TARGET_WEBP_BYTES
    compressed: media.level > 0,
    qualityLevel: media.level,
    webpBuffer: keepWebp ? media.webp : undefined,
    sticker: { ...media.info, mimetype: 'image/webp', size: media.webp.length },
    audio: { mimetype: opus.mimetype, size: opus.buf.length }
  };
}

/**
 * Proses item input (jumlah tidak dibatasi). Satu item gagal tidak menghentikan item lain.
 * Bentuk item: { kind:'video', tiktokUrl|node|url|download } atau { visual, audioSrc }.
 */
async function createAndSendAudioStickers({ alip, chat, inputs, items, seconds, volume, keepWebp, indexOffset = 0, audioCache = new Map(), downloadTikTok, prepareSticker }) {
  const total = inputs && Array.isArray(inputs.items) ? inputs.items.length : 0;
  const list = Array.isArray(items) ? items : (inputs && inputs.items) || [];
  if (!list.length) throw new Error('Tidak ada media untuk dijadikan audio sticker');
  const cut = seconds !== undefined ? seconds : inputs && inputs.seconds;
  const vol = volume !== undefined ? volume : (inputs && inputs.volume) || 1;
  const style = inputs && inputs.style;
  const loadOptions = { downloadTikTok };

  const sent = [];
  const failed = [];
  const webps = [];
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    try {
      let args;
      if (item.audioSrc) {
        const video = await loadItemBuffer(alip, item.visual, loadOptions);
        let audio = audioCache.get(item.audioSrc);
        if (!audio) {
          audio = await loadItemBuffer(alip, item.audioSrc, loadOptions);
          audioCache.set(item.audioSrc, audio);
        }
        args = { video, audio, visualKind: item.visual.kind === 'image' ? 'image' : 'video' };
      } else {
        args = { video: await loadItemBuffer(alip, item, loadOptions), visualKind: 'video' };
      }
      const { webpBuffer, ...summary } = await sendAudioSticker({ alip, chat, ...args, seconds: cut, style, volume: vol, keepWebp, prepareSticker });
      sent.push(summary);
      if (keepWebp) webps.push({ buffer: webpBuffer, kind: summary.sticker.isAnimated ? 'video' : 'image' });
    } catch (error) {
      if (total === 1) throw error;
      failed.push({ index: indexOffset + index + 1, error: error.message });
    }
    if (index < list.length - 1) await sleep(ALBUM_SEND_DELAY_MS);
  }
  return { sent, failed, webps };
}

// ---------------------------------------------------------------------------
// Kumpulkan input dari pesan
// ---------------------------------------------------------------------------

function unwrapMessage(value) {
  let current = value;
  const seen = new Set();
  for (let i = 0; i < 8 && current && typeof current === 'object' && !seen.has(current); i += 1) {
    seen.add(current);
    const inner =
      (current.viewOnceMessage && current.viewOnceMessage.message) ||
      (current.viewOnceMessageV2 && current.viewOnceMessageV2.message) ||
      (current.viewOnceMessageV2Extension && current.viewOnceMessageV2Extension.message) ||
      (current.ephemeralMessage && current.ephemeralMessage.message) ||
      (current.documentWithCaptionMessage && current.documentWithCaptionMessage.message) ||
      (current.editedMessage && current.editedMessage.message);
    if (!inner) break;
    current = inner;
  }
  return current;
}

function quotedPlainText(m) {
  const quoted = m && m.quoted;
  if (!quoted) return '';
  const msg = unwrapMessage(quoted.message) || {};
  return String(
    quoted.text || quoted.body || msg.conversation ||
    (msg.extendedTextMessage && msg.extendedTextMessage.text) ||
    (msg.imageMessage && msg.imageMessage.caption) ||
    (msg.videoMessage && msg.videoMessage.caption) || ''
  );
}

function findTikTokUrlsInText(text) {
  const urls = [];
  for (const candidate of String(text).match(/https?:\/\/[^\s<>"',]+/gi) || []) {
    const url = parseTikTokUrl(candidate);
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

function findMediaNode(message) {
  const root = unwrapMessage(message);
  if (!root) return null;
  if (root.videoMessage) return { kind: 'video', node: root.videoMessage };
  if (root.imageMessage) return { kind: 'image', node: root.imageMessage };
  return null;
}

function findAudioNode(message) {
  const root = unwrapMessage(message);
  return (root && root.audioMessage) || null;
}

function makeSource(kind, node, holder) {
  return {
    kind,
    node,
    download: holder && typeof holder.download === 'function' ? () => holder.download() : undefined
  };
}

/**
 * Tentukan sumber media (tidak mengunduh apa pun). Urutan keputusan:
 *   1. -audio  2. reply audio + media  3. link TikTok  4. album / video / teks berisi link.
 * Kesalahan input user dilempar sebagai UsageError (error.isUsage === true).
 */
async function collectAudioStickerInputs({ m, text, albumItems }) {
  const args = parseArgs(text);
  const base = {
    seconds: args.seconds, pack: args.pack, style: args.style, volume: args.volume,
    packName: args.packName, author: args.author, help: args.help, skipped: 0
  };
  if (args.help) return { ...base, mode: 'help', items: [] };

  const quoted = m && m.quoted;
  const quotedMedia = findMediaNode(quoted && quoted.message);
  const quotedAudioNode = findAudioNode(quoted && quoted.message);
  const directMedia = findMediaNode(m && m.message);
  const audioSource = quotedAudioNode ? makeSource('audio', quotedAudioNode, quoted) : null;
  const hasAlbum = Array.isArray(albumItems) && albumItems.length > 0;

  const tiktokItems = () => {
    const found = [];
    const bad = [];
    for (const raw of args.urls) {
      const tiktokUrl = parseTikTokUrl(raw);
      if (tiktokUrl) found.push({ kind: 'video', tiktokUrl });
      else bad.push(raw);
    }
    if (bad.length) throw new UsageError(`Link harus dari TikTok (tiktok.com, vt.tiktok.com, vm.tiktok.com). Ditolak: ${bad.join(', ')}`);
    return found;
  };

  const visuals = () => {
    if (hasAlbum) return albumItems.filter(item => item && (item.kind === 'video' || item.kind === 'image'));
    if (quotedMedia) return [makeSource(quotedMedia.kind, quotedMedia.node, quoted)];
    if (directMedia) return [makeSource(directMedia.kind, directMedia.node, m)];
    return [];
  };

  const pair = (visualList, audioList) => {
    const count = Math.max(visualList.length, audioList.length);
    return Array.from({ length: count }, (_, i) => ({
      kind: 'video',
      visual: visualList[i % visualList.length],
      audioSrc: audioList[i % audioList.length]
    }));
  };

  if (args.audioMode) {
    const visualList = visuals();
    if (!visualList.length) throw new UsageError('Mode -audio butuh gambar/video. Reply gambar/video, atau kirim gambar/video dengan caption perintah');
    const audioList = args.urls.length ? tiktokItems() : (audioSource ? [audioSource] : []);
    if (!audioList.length) throw new UsageError('Mode -audio butuh sumber suara. Tambahkan link TikTok, atau reply sebuah audio');
    return { ...base, mode: 'audio-replace', items: pair(visualList, audioList) };
  }

  if (audioSource && !args.urls.length) {
    const visualList = visuals();
    if (!visualList.length) throw new UsageError('Audio sudah di-reply, tapi gambar/video belum ada. Kirim gambar/video dengan caption perintah sambil reply audio');
    return { ...base, mode: 'audio-replace', items: pair(visualList, [audioSource]) };
  }

  if (args.urls.length) return { ...base, mode: 'tiktok', items: tiktokItems() };

  if (hasAlbum) {
    const videos = albumItems.filter(item => item && item.kind === 'video');
    if (!videos.length) throw new UsageError('Album tidak berisi video. Untuk gambar, pakai -audio <link tiktok> agar punya suara');
    return { ...base, mode: 'album', items: videos, skipped: albumItems.length - videos.length };
  }

  if (quotedMedia && quotedMedia.kind === 'video') {
    return { ...base, mode: 'video', items: [makeSource('video', quotedMedia.node, quoted)] };
  }
  if (directMedia && directMedia.kind === 'video') {
    return { ...base, mode: 'video', items: [makeSource('video', directMedia.node, m)] };
  }

  const linked = findTikTokUrlsInText(quotedPlainText(m));
  if (linked.length) return { ...base, mode: 'tiktok', items: linked.map(tiktokUrl => ({ kind: 'video', tiktokUrl })) };

  if ((quotedMedia && quotedMedia.kind === 'image') || (directMedia && directMedia.kind === 'image')) {
    throw new UsageError('Gambar tidak punya suara. Tambahkan -audio <link tiktok>, atau kirim gambar dengan caption perintah sambil reply audio');
  }

  return { ...base, mode: 'none', items: [] };
}

/** Teks panduan untuk user (format WhatsApp). */
function buildGuide(prefix = '.', command = 'saudio2') {
  const c = `${prefix}${command}`;
  return [
    '🔊 *AUDIO STICKER*',
    '_Sticker yang bisa bersuara. Ketuk sticker, suara langsung diputar._',
    '',
    '━━━━━━━━━━━━━━━━',
    '*1️⃣ DARI LINK TIKTOK*',
    `• \`${c} <link>\``,
    '  Video + suara penuh jadi sticker.',
    `• \`${c} <link> -10s\``,
    '  Ambil 10 detik pertama saja.',
    `• \`${c} <link1>, <link2>, <link3>\``,
    '  Banyak link sekaligus (tanpa batas).',
    '',
    '*2️⃣ DARI VIDEO*',
    `Reply video lalu ketik \`${c}\``,
    '_Videonya harus punya suara. Bisa ditambah -5s untuk memotong._',
    '',
    '*3️⃣ GANTI SUARA (-audio)*',
    `Reply gambar/video lalu ketik:`,
    `\`${c} <link tiktok> -audio\``,
    '• Gambar/video jadi tampilan sticker.',
    '• Suara asli video dibuang, diganti suara dari link TikTok.',
    '• Panjang sticker mengikuti panjang audio.',
    '',
    '*4️⃣ PAKAI AUDIO SENDIRI*',
    `Reply sebuah audio/VN, lalu kirim gambar atau video dengan caption \`${c}\``,
    '_Hasilnya sama seperti nomor 3, suaranya dari audio yang kamu reply._',
    '',
    '━━━━━━━━━━━━━━━━',
    '*🔉 VOLUME* (semua mode)',
    '• `-vol 2` → 2x lebih keras',
    '• `-vol 150%` → 1,5x',
    '• `-vol 0.5` → lebih pelan',
    `_Rentang ${MIN_VOLUME}x sampai ${MAX_VOLUME}x._`,
    '',
    '*✂️ POTONG DURASI*',
    '`-1s` `-4s` `-29s` `-2.5s` → ambil dari detik awal.',
    `_Tanpa ini = durasi penuh (maks ${MAX_STICKER_SECONDS} detik)._`,
    '',
    '*🎨 GAYA*',
    '• `--crop` → potong persegi tengah',
    '• `--circle` → bentuk lingkaran',
    '• `--rounded` → sudut melengkung',
    '• `--resize 256x256` → ukuran kanvas',
    '_Boleh digabung._',
    '',
    '*💎 KUALITAS*',
    '• Gambar: lossless, video: fps asli (maks 30), audio: Opus 128k.',
    `• Kualitas baru diturunkan hanya bila file melebihi ${(TARGET_WEBP_BYTES / 1024 / 1024).toFixed(1).replace('.', ',')} MB.`,
    '',
    '*📦 PACK*',
    '`-pack` → kirim juga sebagai sticker pack (tanpa suara).',
    `\`${c} <link> -pack NamaPack NamaAuthor\``,
    '',
    '━━━━━━━━━━━━━━━━',
    '*CONTOH*',
    `• \`${c} https://vt.tiktok.com/xxx -15s -vol 2\``,
    `• (reply foto) \`${c} https://vt.tiktok.com/xxx -audio --circle\``,
    `• (reply VN + kirim video) caption \`${c} -vol 3\``
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Export (CommonJS)
// ---------------------------------------------------------------------------

const stickerAudioExports = {
  setBaileys,
  parseArgs,
  collectAudioStickerInputs,
  createAndSendAudioStickers,
  sendAudioSticker,
  prepareMedia,
  buildGuide,
  UsageError,
  constants: { MAX_STICKER_SECONDS, MAX_MEDIA_BYTES, TARGET_WEBP_BYTES }
};

module.exports = stickerAudioExports;
module.exports.default = stickerAudioExports;
module.exports.StickerAudio = stickerAudioExports;