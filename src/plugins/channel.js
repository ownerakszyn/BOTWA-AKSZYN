import config from '../../config.js';
import db from '../db.js';
import { footerText, formatDateTimeLoose, truncate } from '../helpers.js';
import { groupCommandPrefixes } from '../services/groupStore.js';

/**
 * Alat saluran WhatsApp (akszyn).
 * chinfo (semua), setch, chfollow, chunfollow, chmute, chunmute, chcreate,
 * chname, chdesc (khusus owner). Memakai API newsletter resmi Baileys.
 */

const OWNER_COMMANDS = new Set([
  'setch',
  'chfollow',
  'chunfollow',
  'chmute',
  'chunmute',
  'chcreate',
  'chname',
  'chdesc'
]);
const ALL_COMMANDS = new Set(['chinfo', ...OWNER_COMMANDS]);
const SETTING_KEY = 'channel.current';

function parseCommand(text) {
  const trimmed = String(text || '').trim();
  const prefixes = groupCommandPrefixes();
  const used = prefixes.find((item) => trimmed.startsWith(item));
  if (!used) return null;
  const rest = trimmed.slice(used.length).trim();
  if (!rest) return null;
  const [head, ...others] = rest.split(/\s+/);
  const cmd = head.toLowerCase();
  const body = others.join(' ').trim();
  return { cmd, body, args: others, prefix: used };
}

/** Uraikan link saluran atau JID newsletter menjadi referensi metadata. */
export function parseChannelRef(input = '') {
  const value = String(input || '').trim();
  let match = value.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
  if (match) return { type: 'invite', key: match[1] };
  match = value.match(/^(\d{8,25})@newsletter$/i);
  if (match) return { type: 'jid', key: `${match[1]}@newsletter` };
  return null;
}

const textOf = (value) => (value && typeof value === 'object' ? value.text ?? '' : value ?? '');

export function normalizeNewsletter(md = {}) {
  const thread = md.thread_metadata || {};
  const viewer = md.viewer_metadata || {};
  return {
    id: String(md.id || ''),
    name: String(textOf(md.name) || textOf(thread.name) || '-') || '-',
    description: String(textOf(md.description) || textOf(thread.description) || ''),
    invite: String(md.invite || thread.invite || ''),
    subscribers: Number(md.subscribers ?? thread.subscribers_count ?? 0) || 0,
    verified: /verified/i.test(String(md.verification || thread.verification || '')),
    createdAt: Number(md.creation_time ?? thread.creation_time ?? 0) || 0,
    role: String(viewer.role || viewer.view_role || '').toUpperCase()
  };
}

function channelLink(invite = '') {
  return invite ? `https://whatsapp.com/channel/${invite}` : '';
}

function hasApi(sock, ...names) {
  return names.every((name) => typeof sock?.[name] === 'function');
}

function friendlyError(error) {
  const message = String(error?.message || error || 'kesalahan tidak diketahui');
  if (/not-authorized|forbidden|\b40[13]\b|unauthorized/i.test(message)) {
    return 'Akun bot tidak punya izin di saluran ini. Bot harus admin atau pemilik saluran.';
  }
  if (/\b404\b|not-found|item-not-found/i.test(message)) {
    return 'Saluran tidak ditemukan. Periksa link atau ID-nya.';
  }
  if (/time(d)? ?out/i.test(message)) {
    return 'WhatsApp tidak merespons (timeout). Coba lagi sebentar lagi.';
  }
  return truncate(message, 200);
}

async function fetchChannel(sock, ref) {
  if (!hasApi(sock, 'newsletterMetadata')) {
    throw new Error('Versi Baileys di bot ini belum punya fitur saluran.');
  }
  const raw = await sock.newsletterMetadata(ref.type, ref.key);
  if (!raw || !raw.id) return null;
  return normalizeNewsletter(raw);
}

function getSavedChannel() {
  const saved = db.getSetting(SETTING_KEY);
  return saved && saved.id ? saved : null;
}

function saveChannel(channel) {
  if (!channel) {
    db.setSetting(SETTING_KEY, null);
    return;
  }
  db.setSetting(SETTING_KEY, { id: channel.id, name: channel.name, role: channel.role || '' });
}

/** Ambil target dari argumen; jika kosong pakai saluran tersimpan. */
async function resolveTarget(sock, arg) {
  const raw = String(arg || '').trim();
  const first = raw.split(/\s+/)[0] || '';
  const ref = parseChannelRef(first);
  if (ref) {
    const md = await fetchChannel(sock, ref);
    if (!md) throw new Error('Saluran tidak ditemukan. Periksa link atau ID-nya.');
    return { channel: md, rest: raw.slice(first.length).trim() };
  }
  const saved = getSavedChannel();
  if (!saved) return { channel: null, rest: raw };
  const md = await fetchChannel(sock, { type: 'jid', key: saved.id });
  if (!md) throw new Error('Saluran tersimpan tidak ditemukan.');
  return { channel: { ...md, ...(md.role ? {} : { role: saved.role || '' }) }, rest: raw };
}

function infoText(md) {
  const created = md.createdAt
    ? formatDateTimeLoose(new Date(md.createdAt * 1000).toISOString())
    : '-';
  return [
    '📢 *INFO SALURAN*',
    '',
    `Nama: *${truncate(md.name, 80)}*${md.verified ? ' ✅' : ''}`,
    `Pengikut: ${md.subscribers.toLocaleString('id-ID')}`,
    `Dibuat: ${created}`,
    md.role ? `Peran bot: ${md.role.toLowerCase()}` : null,
    md.invite ? `Link: ${channelLink(md.invite)}` : null,
    `ID: ${md.id}`,
    md.description ? `\n📝 ${truncate(md.description, 400)}` : null,
    '',
    `Simpan sebagai tujuan: *${config.bot.prefix}setch <link saluran>*`,
    footerText()
  ]
    .filter(Boolean)
    .join('\n');
}

export default {
  name: 'channel',
  description: 'Alat saluran WhatsApp: chinfo, setch, chfollow, chunfollow, chmute, chunmute, chcreate, chname, chdesc.',

  async onMessage(ctx, { text }) {
    if (!config.features.channel) return false;
    const parsed = parseCommand(text);
    if (!parsed || !ALL_COMMANDS.has(parsed.cmd)) return false;
    const { cmd, body } = parsed;
    const prefix = config.bot.prefix || '!';

    if (OWNER_COMMANDS.has(cmd) && !ctx.isOwner) {
      await ctx.sendText('❌ Perintah saluran ini khusus owner bot.');
      return true;
    }

    const sock = ctx.sock;

    if (cmd === 'chinfo') {
      const arg = body || getSavedChannel()?.id || '';
      if (!arg) {
        await ctx.sendText(`📢 *INFO SALURAN*\n\nGunakan: *${prefix}chinfo <link saluran>*\nContoh: *${prefix}chinfo https://whatsapp.com/channel/0029VaXXXX*`);
        return true;
      }
      const ref = parseChannelRef(arg);
      if (!ref) {
        await ctx.sendText('Link saluran tidak valid. Contoh: https://whatsapp.com/channel/0029VaXXXX');
        return true;
      }
      try {
        const md = await fetchChannel(sock, ref);
        if (!md) {
          await ctx.sendText('❌ Saluran tidak ditemukan. Periksa link atau ID-nya.');
          return true;
        }
        await ctx.sendText(infoText(md));
      } catch (error) {
        await ctx.sendText(`❌ ${friendlyError(error)}`);
      }
      return true;
    }

    if (cmd === 'setch') {
      if (!body || /^(off|hapus|reset)$/i.test(body)) {
        saveChannel(null);
        await ctx.sendText('✅ Saluran tujuan dihapus.');
        return true;
      }
      const ref = parseChannelRef(body);
      if (!ref) {
        await ctx.sendText(`Gunakan: *${prefix}setch <link saluran>* atau *${prefix}setch off*`);
        return true;
      }
      try {
        const md = await fetchChannel(sock, ref);
        if (!md) {
          await ctx.sendText('❌ Saluran tidak ditemukan. Periksa link atau ID-nya.');
          return true;
        }
        saveChannel(md);
        const warn =
          md.role && !['OWNER', 'ADMIN'].includes(md.role)
            ? '\n⚠️ Bot bukan admin/pemilik saluran. Jadikan admin agar bisa mengubah saluran.'
            : '';
        await ctx.sendText(
          `✅ Saluran tujuan: *${truncate(md.name, 80)}*\nPengikut: ${md.subscribers.toLocaleString('id-ID')}` +
            `${md.role ? `\nPeran bot: ${md.role.toLowerCase()}` : ''}${warn}`
        );
      } catch (error) {
        await ctx.sendText(`❌ ${friendlyError(error)}`);
      }
      return true;
    }

    if (cmd === 'chcreate') {
      const name = String(body || '').trim().replace(/\s+/g, ' ');
      if (!name || name.length > 60) {
        await ctx.sendText(`Gunakan: *${prefix}chcreate <nama saluran>* (1-60 karakter)`);
        return true;
      }
      if (!hasApi(sock, 'newsletterCreate')) {
        await ctx.sendText('❌ Versi Baileys di bot ini belum mendukung membuat saluran.');
        return true;
      }
      try {
        const created = await sock.newsletterCreate(name);
        const md = normalizeNewsletter(created || {});
        if (md.id) saveChannel(md);
        await ctx.sendText(
          `✅ Saluran dibuat: *${truncate(md.name || name, 80)}*\nID: ${md.id || '-'}` +
            `${md.invite ? `\nLink: ${channelLink(md.invite)}` : ''}\n\nSaluran disimpan sebagai tujuan default.`
        );
      } catch (error) {
        await ctx.sendText(`❌ Gagal membuat saluran: ${friendlyError(error)}`);
      }
      return true;
    }

    // Perintah lain butuh target saluran (argumen atau saluran tersimpan).
    let target;
    try {
      target = await resolveTarget(sock, body);
    } catch (error) {
      await ctx.sendText(`❌ ${friendlyError(error)}`);
      return true;
    }
    const md = target.channel;
    if (!md?.id) {
      await ctx.sendText(
        `Belum ada saluran tujuan. Atur dengan *${prefix}setch <link saluran>* atau tulis link saluran di awal perintah.`
      );
      return true;
    }

    try {
      if (cmd === 'chfollow' || cmd === 'chunfollow' || cmd === 'chmute' || cmd === 'chunmute') {
        const fnName = {
          chfollow: 'newsletterFollow',
          chunfollow: 'newsletterUnfollow',
          chmute: 'newsletterMute',
          chunmute: 'newsletterUnmute'
        }[cmd];
        if (!hasApi(sock, fnName)) {
          await ctx.sendText('❌ Versi Baileys di bot ini belum mendukung fitur saluran ini.');
          return true;
        }
        await sock[fnName](md.id);
        const done = {
          chfollow: `✅ Sekarang mengikuti saluran *${truncate(md.name, 80)}*.`,
          chunfollow: `✅ Berhenti mengikuti saluran *${truncate(md.name, 80)}*.`,
          chmute: `🔇 Saluran *${truncate(md.name, 80)}* dibisukan.`,
          chunmute: `🔔 Saluran *${truncate(md.name, 80)}* tidak lagi dibisukan.`
        }[cmd];
        await ctx.sendText(done);
        return true;
      }

      if (cmd === 'chname') {
        const newName = target.rest.trim().replace(/\s+/g, ' ');
        if (!newName || newName.length > 100) {
          await ctx.sendText(`Gunakan: *${prefix}chname [link] <nama baru>* (1-100 karakter)`);
          return true;
        }
        if (!hasApi(sock, 'newsletterUpdateName')) {
          await ctx.sendText('❌ Versi Baileys di bot ini belum mendukung ganti nama saluran.');
          return true;
        }
        await sock.newsletterUpdateName(md.id, newName);
        const saved = getSavedChannel();
        if (saved?.id === md.id) saveChannel({ ...saved, ...md, name: newName });
        await ctx.sendText(`✅ Nama saluran diubah menjadi *${truncate(newName, 100)}*.`);
        return true;
      }

      if (cmd === 'chdesc') {
        const description = target.rest.trim();
        if (!description || description.length > 500) {
          await ctx.sendText(`Gunakan: *${prefix}chdesc [link] <deskripsi>* (1-500 karakter)`);
          return true;
        }
        if (!hasApi(sock, 'newsletterUpdateDescription')) {
          await ctx.sendText('❌ Versi Baileys di bot ini belum mendukung ganti deskripsi saluran.');
          return true;
        }
        await sock.newsletterUpdateDescription(md.id, description);
        await ctx.sendText(`✅ Deskripsi saluran *${truncate(md.name, 80)}* diperbarui.`);
        return true;
      }
    } catch (error) {
      await ctx.sendText(`❌ ${friendlyError(error)}`);
    }
    return true;
  }
};
