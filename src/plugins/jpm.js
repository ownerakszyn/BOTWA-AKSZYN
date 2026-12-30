import config from '../../config.js';
import { downloadMediaMessage } from 'baileys';
import { footerText, truncate } from '../helpers.js';
import { digitsOf, groupCommandPrefixes, participantJid, resolveMember, userPart } from '../services/groupStore.js';

/**
 * JPM (Jualan Per Mood) / broadcast ke semua grup (akszyn).
 * Khusus owner. Ada jeda antar grup, batas jumlah grup, dan bisa dihentikan.
 */

const COMMANDS = new Set(['jpm', 'jpmtag', 'jpmstop', 'jpmlist']);
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'documentMessage', 'audioMessage', 'stickerMessage'];
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

let activeJob = null;

function parseCommand(text) {
  const trimmed = String(text || '').trim();
  const prefixes = groupCommandPrefixes();
  const used = prefixes.find((item) => trimmed.startsWith(item));
  if (!used) return null;
  const rest = trimmed.slice(used.length).trim();
  if (!rest) return null;
  const [head, ...others] = rest.split(/\s+/);
  return { cmd: head.toLowerCase(), body: others.join(' ').trim(), prefix: used };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function jpmConfig() {
  const source = config.broadcast?.jpm || {};
  const delayMs = Math.max(0, Math.min(Number(source.delayMs) || 4000, 60_000));
  const maxGroups = Math.max(1, Math.min(Number(source.maxGroups) || 200, 1000));
  const maxTagMembers = Math.max(1, Math.min(Number(source.maxTagMembers) || 1000, 2000));
  return { delayMs, maxGroups, maxTagMembers };
}

/** Daftar grup yang diikuti bot, urut dan hanya JID grup. */
export async function listBotGroups(sock) {
  if (typeof sock?.groupFetchAllParticipating !== 'function') return [];
  const raw = await sock.groupFetchAllParticipating();
  return Object.values(raw || {})
    .filter((group) => typeof group?.id === 'string' && group.id.endsWith('@g.us'))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Ambil media dari pesan yang di-reply (gambar/video/dokumen/audio/stiker). */
async function buildQuotedMedia(ctx, caption) {
  const quoted = ctx.quoted;
  if (!quoted?.message) return null;
  const key = MEDIA_KEYS.find((name) => quoted.message[name]);
  if (!key) return null;
  const node = quoted.message[key];
  const size = Number(node?.fileLength || 0);
  if (size > MAX_MEDIA_BYTES) throw new Error('Media terlalu besar (maks 16 MB).');

  const buffer = await downloadMediaMessage(
    {
      key: {
        remoteJid: ctx.jid,
        id: quoted.key?.id,
        participant: quoted.key?.participant,
        fromMe: false
      },
      message: quoted.message
    },
    'buffer',
    {},
    { logger: ctx.logger, reuploadRequest: ctx.sock?.updateMediaMessage }
  );
  if (!buffer || !buffer.length) throw new Error('Media gagal diunduh.');

  const kind = key.replace('Message', '');
  if (kind === 'image') return { image: buffer, caption, mimetype: node.mimetype || undefined };
  if (kind === 'video') {
    return { video: buffer, caption, mimetype: node.mimetype || undefined, gifPlayback: Boolean(node.gifPlayback) };
  }
  if (kind === 'audio') return { audio: buffer, mimetype: node.mimetype || 'audio/mp4', ptt: Boolean(node.ptt) };
  if (kind === 'document') {
    return {
      document: buffer,
      mimetype: node.mimetype || 'application/octet-stream',
      fileName: truncate(node.fileName || 'file', 80),
      caption
    };
  }
  return { sticker: buffer };
}

/** Susun mention semua member grup untuk JPM tag. */
async function groupMentions(ctx, jid, maxMembers) {
  if (typeof ctx.sock?.groupMetadata !== 'function') return { mentions: [], labels: [] };
  try {
    const meta = await ctx.sock.groupMetadata(jid);
    const participants = Array.isArray(meta?.participants) ? meta.participants : [];
    const jids = [];
    for (const participant of participants.slice(0, maxMembers)) {
      const resolved = resolveMember([participant], [participantJid(participant)]);
      const target = resolved?.mentionJid || participantJid(participant);
      if (target) jids.push(target);
    }
    const unique = [...new Map(jids.map((item) => [userPart(item) || item, item])).values()];
    return { mentions: unique, labels: unique.map((item) => `@${digitsOf(item) || userPart(item)}`) };
  } catch {
    return { mentions: [], labels: [] };
  }
}

export default {
  name: 'jpm',
  description: 'Broadcast owner ke semua grup (JPM): jpm, jpmtag, jpmstop, jpmlist.',

  async onMessage(ctx, { text }) {
    if (!config.features.jpm) return false;
    const parsed = parseCommand(text);
    if (!parsed || !COMMANDS.has(parsed.cmd)) return false;
    const { cmd, body, prefix } = parsed;

    if (!ctx.isOwner) {
      await ctx.sendText('❌ Perintah JPM khusus owner bot.');
      return true;
    }

    if (cmd === 'jpmstop') {
      if (!activeJob) {
        await ctx.sendText('ℹ️ Tidak ada JPM yang sedang berjalan.');
        return true;
      }
      activeJob.cancelled = true;
      await ctx.sendText('⏹️ JPM akan dihentikan setelah pesan yang sedang dikirim selesai.');
      return true;
    }

    if (cmd === 'jpmlist') {
      let groups = [];
      try {
        groups = await listBotGroups(ctx.sock);
      } catch (error) {
        await ctx.sendText(`❌ Gagal mengambil daftar grup: ${truncate(error.message, 160)}`);
        return true;
      }
      const { delayMs, maxGroups } = jpmConfig();
      const lines = groups.slice(0, 30).map((group, index) => `${index + 1}. ${group.id}`);
      await ctx.sendText(
        `📋 *Grup Bot (${groups.length})*\n\n${lines.join('\n') || '-'}` +
          `${groups.length > 30 ? '\n…' : ''}\n\n` +
          `Target maksimal: ${Math.min(groups.length, maxGroups)} grup\nJeda: ${delayMs} ms\n\n` +
          `Kirim: *${prefix}jpm <teks>* (atau reply media) atau *${prefix}jpmtag <teks>*`
      );
      return true;
    }

    // jpm / jpmtag
    if (activeJob) {
      await ctx.sendText('⚠️ JPM lain masih berjalan. Tunggu selesai atau ketik *jpmstop*.');
      return true;
    }

    let media = null;
    if (ctx.quoted?.message) {
      try {
        media = await buildQuotedMedia(ctx, body);
      } catch (error) {
        await ctx.sendText(`❌ ${truncate(error.message, 160)}`);
        return true;
      }
    }

    if (!body && !media) {
      await ctx.sendText(
        `Gunakan: *${prefix}jpm <teks>* atau reply foto/video/dokumen/audio dengan *${prefix}jpm <caption>*.\n` +
          `Versi tag semua member: *${prefix}jpmtag <teks>*\n` +
          `Lihat grup: *${prefix}jpmlist* • Hentikan: *${prefix}jpmstop*`
      );
      return true;
    }

    let groups = [];
    try {
      groups = await listBotGroups(ctx.sock);
    } catch (error) {
      await ctx.sendText(`❌ Gagal mengambil daftar grup: ${truncate(error.message, 160)}`);
      return true;
    }
    if (!groups.length) {
      await ctx.sendText('❌ Bot tidak tergabung di grup mana pun.');
      return true;
    }

    const { delayMs, maxGroups, maxTagMembers } = jpmConfig();
    const targets = groups.slice(0, maxGroups);
    const isTag = cmd === 'jpmtag';
    const baseText = truncate(body || '', 3000);
    const job = { cancelled: false, sent: 0, failed: 0, total: targets.length };
    activeJob = job;

    await ctx.sendText(
      `*▢ PROSES ${isTag ? 'JPM TAG' : 'JPM'}*\n` +
        `• Total grup : ${targets.length}\n` +
        `• Tipe : ${media ? 'Media + Teks' : 'Teks'}\n` +
        `• Jeda : ${delayMs} ms\n` +
        `• Status : jalan (ketik *${prefix}jpmstop* untuk berhenti)`
    );

    try {
      for (let index = 0; index < targets.length; index += 1) {
        if (job.cancelled) break;
        const group = targets[index];
        let payload;
        if (isTag) {
          const { mentions, labels } = await groupMentions(ctx, group.id, maxTagMembers);
          const tagged = `${baseText}${baseText ? '\n\n' : ''}${labels.join(' ')}`.trim();
          payload = media ? { ...media, caption: tagged, mentions } : { text: tagged, mentions };
        } else {
          payload = media ? { ...media } : { text: baseText };
        }
        try {
          await ctx.sock.sendMessage(group.id, payload);
          job.sent += 1;
        } catch (error) {
          job.failed += 1;
          ctx.logger?.warn?.({ jid: group.id, error: error.message }, 'akszyn: JPM gagal kirim');
        }
        if (index < targets.length - 1 && delayMs > 0 && !job.cancelled) await sleep(delayMs);
      }
    } finally {
      activeJob = null;
    }

    await ctx.sendText(
      `*▢ ${isTag ? 'JPM TAG' : 'JPM'} ${job.cancelled ? 'DIHENTIKAN' : 'SELESAI'}*\n` +
        `• Berhasil : ${job.sent} grup\n` +
        `• Gagal : ${job.failed} grup\n` +
        `• Target : ${job.total} grup\n\n${footerText()}`
    );
    return true;
  }
};
