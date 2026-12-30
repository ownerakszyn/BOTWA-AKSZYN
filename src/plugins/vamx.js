import config from '../../config.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import { vamxDownload, vamxLlmText, vamxTiktok, vamxYtPlay } from '../lib/vamx.js';

/**
 * Integrasi VamxAPI: play (YouTube audio), tiktok (video/foto), ai (LLM).
 * Semua request memakai helper di src/lib/vamx.js. API key tidak pernah ditampilkan.
 */

const COMMANDS = new Set(['play', 'tiktok', 'ai']);
const COOLDOWN_MS = 5000;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
const cooldown = new Map();

function parseCommand(text) {
  const trimmed = String(text || '').trim();
  const prefixes = groupCommandPrefixes(config.bot.prefix || '!');
  const used = prefixes.find((item) => trimmed.startsWith(item));
  if (!used) return null;
  const rest = trimmed.slice(used.length).trim();
  if (!rest) return null;
  const head = rest.split(/\s+/)[0].toLowerCase();
  const body = rest.slice(head.length).trim();
  return { cmd: head, body };
}

export function resetVamxCooldown() {
  cooldown.clear();
}

function isTikTokUrl(value = '') {
  try {
    const url = new URL(String(value).trim());
    const host = url.hostname.toLowerCase();
    return ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com', 'm.tiktok.com'].includes(host);
  } catch {
    return false;
  }
}

async function runPlay(ctx, query) {
  const text = String(query || '').trim();
  if (text.length < 2 || text.length > 120) {
    await ctx.sendText(`🎵 Gunakan: *${config.bot.prefix}play <judul lagu>*`);
    return;
  }
  const data = await vamxYtPlay(text);
  const result = data?.result || {};
  if (!result.mp3) throw new Error('URL audio tidak ditemukan.');
  await ctx.sendText(
    `🎵 *${result.title || text}*\n` +
      `👤 ${result.author || 'Unknown'}\n` +
      `⏱️ ${result.duration_timestamp || '-'}`
  );
  const buffer = await vamxDownload(result.mp3, { timeout: 90000 });
  if (buffer.length > MAX_AUDIO_BYTES) throw new Error('Ukuran audio terlalu besar (maks 20 MB).');
  await ctx.sock.sendMessage(
    ctx.jid,
    { audio: buffer, mimetype: 'audio/mpeg', fileName: `${(result.title || 'audio').slice(0, 60)}.mp3` },
    { quoted: ctx.message }
  );
}

async function runTiktok(ctx, url) {
  const target = String(url || '').trim();
  if (!isTikTokUrl(target)) {
    await ctx.sendText(`🎬 Gunakan link TikTok yang valid.\nContoh: ${config.bot.prefix}tiktok https://www.tiktok.com/@user/video/123`);
    return;
  }
  const response = await vamxTiktok(target);
  const result = response?.result || {};
  const caption = `🎬 *${result.title || 'TikTok'}*\n👤 ${result.author || 'Unknown'}`;
  const images = Array.isArray(result.images) ? result.images : [];

  if (result.type === 'image' || (images.length && !result.data)) {
    const picked = images.slice(0, 5);
    if (!picked.length) throw new Error('Tidak ada foto pada postingan.');
    await ctx.sendText(caption);
    for (const imageUrl of picked) {
      const buffer = await vamxDownload(imageUrl);
      if (buffer.length > MAX_VIDEO_BYTES) throw new Error('Ukuran gambar terlalu besar.');
      await ctx.sendImage(buffer, '');
    }
    return;
  }

  const videoUrl =
    (typeof result.data === 'string' && result.data) ||
    result.alternatives?.selected ||
    result.alternatives?.sd ||
    result.alternatives?.hd;
  if (!videoUrl) throw new Error('URL video tidak ditemukan.');
  const buffer = await vamxDownload(videoUrl, { timeout: 120000 });
  if (buffer.length > MAX_VIDEO_BYTES) throw new Error('Ukuran video terlalu besar (maks 30 MB).');
  await ctx.sock.sendMessage(
    ctx.jid,
    { video: buffer, mimetype: 'video/mp4', caption },
    { quoted: ctx.message }
  );
}

async function runAi(ctx, prompt) {
  const text = String(prompt || '').trim();
  if (text.length < 2 || text.length > 1000) {
    await ctx.sendText(`🤖 Gunakan: *${config.bot.prefix}ai <pertanyaan>* (maks 1000 karakter)`);
    return;
  }
  const answer = await vamxLlmText(text);
  await ctx.sendText(String(answer || '').slice(0, 3500));
}

export default {
  name: 'vamx',
  description: 'Fitur VamxAPI: play, tiktok, ai.',

  async onMessage(ctx, { text }) {
    if (!config.features.vamx) return false;
    const parsed = parseCommand(text);
    if (!parsed || !COMMANDS.has(parsed.cmd)) return false;
    const { cmd, body } = parsed;
    const key = `${ctx.jid}:${cmd}`;
    const now = Date.now();
    const last = cooldown.get(key) || 0;
    if (now - last < COOLDOWN_MS) {
      await ctx.sendText('⏳ Tunggu sebentar sebelum memakai perintah ini lagi.');
      return true;
    }
    cooldown.set(key, now);
    if (cooldown.size > 2000) {
      for (const [entryKey, at] of cooldown.entries()) {
        if (now - at > 5 * 60_000) cooldown.delete(entryKey);
      }
    }
    try {
      if (cmd === 'play') await runPlay(ctx, body);
      else if (cmd === 'tiktok') await runTiktok(ctx, body);
      else if (cmd === 'ai') await runAi(ctx, body);
    } catch (error) {
      await ctx.sendText(`❌ ${error.message}`);
    }
    return true;
  }
};
