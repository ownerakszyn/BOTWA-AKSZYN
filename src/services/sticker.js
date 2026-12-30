/**
 * Konversi sticker ringan memakai FFmpeg sistem (gambar/video -> WebP, WebP -> PNG/MP4).
 * Watermark ditulis sebagai chunk EXIF WebP (TIFF minimal) tanpa dependency tambahan.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { isFfmpegAvailable, runFfmpeg, withTempDir } from './ffmpeg.js';

export const MAX_STICKER_BYTES = 1024 * 1024;
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 10;
export const MAX_VIDEO_OUTPUT_BYTES = 10 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Map([
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif']
]);

const VIDEO_EXTENSIONS = new Map([
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
  ['video/quicktime', '.mov'],
  ['video/3gpp', '.3gp']
]);

const STICKER_FILTER =
  'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000';

export function imageExtension(mimetype = '') {
  return IMAGE_EXTENSIONS.get(String(mimetype || '').toLowerCase().split(';')[0].trim()) || '';
}

export function videoExtension(mimetype = '') {
  return VIDEO_EXTENSIONS.get(String(mimetype || '').toLowerCase().split(';')[0].trim()) || '';
}

export function isWebp(buffer) {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.length > 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

async function ensureFfmpeg() {
  if (!(await isFfmpegAvailable())) {
    throw new Error('FFmpeg tidak tersedia. Pasang dengan: pkg install ffmpeg');
  }
}

function validateBuffer(buffer, maxBytes = MAX_MEDIA_BYTES) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Media kosong atau gagal diunduh.');
  if (buffer.length > maxBytes) {
    throw new Error(`Media terlalu besar (maks ${Math.round(maxBytes / (1024 * 1024))} MB).`);
  }
}

async function convertToSticker(input, ext, { isVideo = false } = {}) {
  validateBuffer(input);
  await ensureFfmpeg();
  return withTempDir(async (dir) => {
    const inFile = path.join(dir, `in${ext}`);
    const outFile = path.join(dir, 'out.webp');
    await fs.writeFile(inFile, input);
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      inFile,
      '-t',
      String(MAX_VIDEO_SECONDS),
      ...(isVideo ? ['-r', '15'] : []),
      '-an',
      '-vf',
      STICKER_FILTER,
      '-c:v',
      'libwebp',
      '-preset',
      isVideo ? 'default' : 'picture',
      '-loop',
      '0',
      '-q:v',
      '60',
      outFile
    ];
    await runFfmpeg(args);
    const output = await fs.readFile(outFile);
    if (!isWebp(output)) throw new Error('Hasil konversi bukan WebP yang valid.');
    if (output.length > MAX_STICKER_BYTES) {
      throw new Error('Sticker melebihi batas WhatsApp 1 MB. Pakai media lebih kecil atau durasi lebih pendek.');
    }
    return output;
  });
}

export async function imageToSticker(buffer, mimetype) {
  const ext = imageExtension(mimetype);
  if (!ext) throw new Error('Format gambar tidak didukung. Gunakan JPG, PNG, WEBP, atau GIF.');
  return convertToSticker(buffer, ext, { isVideo: false });
}

export async function videoToSticker(buffer, mimetype) {
  const ext = videoExtension(mimetype);
  if (!ext) throw new Error('Format video tidak didukung. Gunakan MP4, WEBM, MOV, atau 3GP.');
  return convertToSticker(buffer, ext, { isVideo: true });
}

export async function webpToImage(buffer) {
  validateBuffer(buffer);
  if (!isWebp(buffer)) throw new Error('Media bukan sticker WebP.');
  await ensureFfmpeg();
  return withTempDir(async (dir) => {
    const inFile = path.join(dir, 'in.webp');
    const outFile = path.join(dir, 'out.png');
    await fs.writeFile(inFile, buffer);
    await runFfmpeg(['-y', '-hide_banner', '-loglevel', 'error', '-i', inFile, '-frames:v', '1', outFile]);
    return fs.readFile(outFile);
  });
}

export async function webpToVideo(buffer) {
  validateBuffer(buffer);
  if (!isWebp(buffer)) throw new Error('Media bukan sticker WebP.');
  await ensureFfmpeg();
  return withTempDir(async (dir) => {
    const inFile = path.join(dir, 'in.webp');
    const outFile = path.join(dir, 'out.mp4');
    await fs.writeFile(inFile, buffer);
    await runFfmpeg([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      inFile,
      '-an',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-movflags',
      '+faststart',
      outFile
    ]);
    const output = await fs.readFile(outFile);
    if (output.length > MAX_VIDEO_OUTPUT_BYTES) throw new Error('Video hasil terlalu besar (maks 10 MB).');
    return output;
  });
}

// ---------- Watermark EXIF WebP (TIFF minimal: ImageDescription + Artist) ----------
export function buildStickerExif(packname = 'akszyn-Md', author = 'Akszayn') {
  const pack = String(packname || 'akszyn-Md').slice(0, 40);
  const artist = String(author || 'Akszayn').slice(0, 40);
  const entries = [
    { tag: 0x010e, value: Buffer.from(`${pack}\0`, 'utf8') },
    { tag: 0x013b, value: Buffer.from(`${artist}\0`, 'utf8') }
  ];
  const headerSize = 8;
  const ifdSize = 2 + entries.length * 12 + 4;
  let offset = headerSize + ifdSize;
  const header = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]);
  const ifd = Buffer.alloc(ifdSize);
  ifd.writeUInt16LE(entries.length, 0);
  let cursor = 2;
  const values = [];
  for (const entry of entries) {
    ifd.writeUInt16LE(entry.tag, cursor);
    ifd.writeUInt16LE(2, cursor + 2);
    ifd.writeUInt32LE(entry.value.length, cursor + 4);
    ifd.writeUInt32LE(offset, cursor + 8);
    values.push(entry.value);
    offset += entry.value.length;
    cursor += 12;
  }
  ifd.writeUInt32LE(0, cursor);
  return Buffer.concat([header, ifd, ...values]);
}

export function addStickerExif(webp, { packname, author } = {}) {
  if (!isWebp(webp)) throw new Error('Sticker WebP tidak valid.');
  const exif = buildStickerExif(packname, author);
  const chunks = [];
  let pos = 12;
  while (pos + 8 <= webp.length) {
    const id = webp.subarray(pos, pos + 4).toString('ascii');
    const size = webp.readUInt32LE(pos + 4);
    const dataEnd = pos + 8 + size;
    if (dataEnd > webp.length) break;
    const padded = dataEnd + (size % 2);
    if (id !== 'EXIF') chunks.push(webp.subarray(pos, padded));
    pos = padded;
  }
  const exifChunk = Buffer.alloc(8 + exif.length + (exif.length % 2));
  exifChunk.write('EXIF', 0, 'ascii');
  exifChunk.writeUInt32LE(exif.length, 4);
  exif.copy(exifChunk, 8);
  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), ...chunks, exifChunk]);
  const out = Buffer.alloc(8 + body.length);
  out.write('RIFF', 0, 'ascii');
  out.writeUInt32LE(body.length, 4);
  body.copy(out, 8);
  return out;
}
