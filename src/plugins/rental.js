import config from '../../config.js';
import db from '../db.js';
import { formatRupiah, truncate } from '../helpers.js';
import { parseDurationMs, parseGroupCommand } from '../services/groupStore.js';
import {
  MAX_RENTAL_MS,
  MIN_RENTAL_MS,
  PERMANENT_RENTAL_MS,
  findRentalPlan,
  isAutoLeaveEnabled,
  isRentalActive,
  rentalPlans,
  setSewaMode,
  isSewaModeEnabled
} from '../services/rental.js';

/**
 * Donasi dan sewa bot (akszyn). Data terpisah di database (donors, rentals).
 * Tidak ada pembayaran otomatis; verifikasi manual oleh owner.
 */

const COMMANDS = new Set(['donatur', 'listdonatur', 'sewabot', 'listsewa', 'addsewa', 'delsewa', 'sewamode']);
const REMIND_BEFORE_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 5 * 60 * 1000;

let rentalSockProvider = () => null;
let rentalInterval = null;

export function setRentalSockProvider(provider) {
  rentalSockProvider = typeof provider === 'function' ? provider : () => null;
}

function formatDate(ts) {
  if (!ts) return '-';
  return new Date(Number(ts)).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function donorId(name = '') {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 30);
}

function parseAmount(value = '') {
  const clean = String(value || '').trim().toLowerCase().replace(/^rp\.?\s*/, '').replace(/[\s.]/g, '').replace(',', '.');
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

async function notify(sock, jid, text) {
  if (!sock || typeof sock.sendMessage !== 'function' || !jid) return;
  await sock.sendMessage(jid, { text }, { antiban: false }).catch(() => null);
}

async function notifyOwners(sock, text) {
  for (const number of config.owner.numbers || []) {
    await notify(sock, `${number}@s.whatsapp.net`, text);
  }
}

/** Cek pengingat sewa yang hampir habis atau sudah habis. Mengembalikan jumlah notifikasi. */
export async function checkRentalExpiry({ sock = rentalSockProvider(), now = Date.now(), logger } = {}) {
  if (!config.features.rental) return 0;
  let sent = 0;
  for (const rental of db.listRentals()) {
    const key = rental.key || rental.groupJid;
    if (!key) continue;
    const expiresAt = Number(rental.expiresAt || 0);
    if (!expiresAt) continue;
    const name = rental.name || key;

    if (expiresAt <= now) {
      if (!rental.expiredNotified) {
        const text = `⏰ Masa sewa bot untuk *${name}* sudah berakhir pada ${formatDate(expiresAt)} WIB. Hubungi owner untuk perpanjang.`;
        await notify(sock, key, text);
        await notifyOwners(sock, text);
        try {
          db.setRental(key, { expiredNotified: true, expiredAt: now });
        } catch (error) {
          logger?.warn?.({ error: error.message }, 'akszyn: gagal simpan status sewa habis');
        }
        sent += 1;
      }
      // Keluar otomatis dari grup setelah masa sewa habis (jika diaktifkan).
      if (isAutoLeaveEnabled() && !rental.leftAt && String(key).endsWith('@g.us')) {
        if (sock && typeof sock.groupLeave === 'function') {
          try {
            await sock.groupLeave(key);
            db.setRental(key, { leftAt: now });
            await notifyOwners(sock, `🚪 Bot keluar otomatis dari grup *${name}* karena sewa habis.`);
          } catch (error) {
            logger?.warn?.({ error: error.message, key }, 'akszyn: gagal keluar otomatis dari grup sewa habis');
          }
        }
      }
      continue;
    }

    const remaining = expiresAt - now;
    if (remaining <= REMIND_BEFORE_MS && !rental.remindedAt) {
      const text = `⏳ Masa sewa bot untuk *${name}* akan berakhir pada ${formatDate(expiresAt)} WIB. Hubungi owner untuk perpanjang.`;
      await notify(sock, key, text);
      await notifyOwners(sock, text);
      db.setRental(key, { remindedAt: now });
      sent += 1;
    }
  }
  return sent;
}

export function resetRentalState() {
  if (rentalInterval) clearInterval(rentalInterval);
  rentalInterval = null;
}

async function handlePrivateInfo(ctx, { cmd, args, rest, prefix }) {
  if (cmd === 'sewabot') {
    const ownerNumber = (config.owner.numbers || [])[0];
    const planLines = rentalPlans()
      .map((plan) => `• ${plan.nama} — ${formatRupiah(plan.harga)}`)
      .join('\n');
    const active = isRentalActive(ctx.jid);
    await ctx.sendText(
      `🤖 *Sewa Bot ${config.bot.name}*\n\n` +
        `Bot bisa disewa untuk grup kamu (fitur grup, keamanan, sticker, tools, hiburan).\n` +
        `Masa aktif disimpan per grup dan diingatkan otomatis sebelum habis.\n` +
        `Mode sewa: ${isSewaModeEnabled() ? '✅ ON (hanya grup yang menyewa dilayani)' : '❌ OFF'}\n` +
        (ctx.isGroup ? `Status grup ini: ${active ? '✅ sewa aktif' : '❌ belum ada sewa aktif'}\n` : '') +
        `\n*Paket Sewa:*\n${planLines || '-'}\n\n` +
        (ownerNumber
          ? `Hubungi owner: https://wa.me/${ownerNumber}\n`
          : 'Hubungi owner bot untuk info harga.\n') +
        `_Pembayaran dan verifikasi manual oleh owner; bot tidak memproses pembayaran otomatis._`
    );
    return true;
  }

  if (cmd === 'donatur') {
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'add' || sub === 'del') {
      if (!ctx.isOwner) {
        await ctx.sendText('❌ Perintah ini khusus owner bot.');
        return true;
      }
      const payload = rest.slice(args[0].length).trim();
      if (sub === 'add') {
        const parts = payload.split('|').map((item) => item.trim());
        const name = parts[0];
        const amount = parseAmount(parts[1]);
        if (!name || !amount) {
          await ctx.sendText(`Gunakan: *${prefix}donatur add <nama> | <jumlah> [| catatan]*\nContoh: ${prefix}donatur add Budi | 50000`);
          return true;
        }
        const id = donorId(name);
        if (!id) {
          await ctx.sendText('❌ Nama donatur tidak valid.');
          return true;
        }
        db.addDonor({ id, name: truncate(name, 40), amount, note: truncate(parts[2] || '', 80) });
        await ctx.sendText(`✅ Donatur *${truncate(name, 40)}* (${formatRupiah(amount)}) disimpan. ID: ${id}`);
        return true;
      }
      const id = donorId(payload);
      if (!id || !db.removeDonor(id)) {
        await ctx.sendText(`❌ Donatur tidak ditemukan. Cek *${prefix}listdonatur*.`);
        return true;
      }
      await ctx.sendText(`✅ Donatur ID *${id}* dihapus.`);
      return true;
    }
    const donors = db.listDonors();
    const total = donors.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    await ctx.sendText(
      `💝 *Donatur ${config.bot.name}*\n\n` +
        `Jumlah donatur: *${donors.length}*\nTotal donasi tercatat: *${formatRupiah(total)}*\n\n` +
        `Terima kasih untuk semua yang sudah mendukung bot ini.\n` +
        `_Owner bisa menambah donatur dengan ${prefix}donatur add <nama> | <jumlah>._`
    );
    return true;
  }

  if (cmd === 'listdonatur') {
    const donors = db.listDonors();
    if (!donors.length) {
      await ctx.sendText('💝 Belum ada donatur tercatat.');
      return true;
    }
    const lines = donors
      .slice(0, 20)
      .map((item, index) => `${index + 1}. *${item.name}* — ${formatRupiah(item.amount)}${item.note ? ` (${item.note})` : ''}`);
    await ctx.sendText(`💝 *Daftar Donatur (${donors.length})*\n\n${lines.join('\n')}`);
    return true;
  }

  return false;
}

export default {
  name: 'rental',
  description: 'Donasi dan sewa bot (akszyn): donatur, listdonatur, sewabot, listsewa, addsewa, delsewa, sewamode.',

  init(ctx = {}) {
    if (!config.features.rental) return;
    setRentalSockProvider(ctx.getSock);
    if (rentalInterval) return;
    rentalInterval = setInterval(() => {
      const sock = ctx.getSock?.();
      void checkRentalExpiry({ sock, logger: ctx.logger }).catch(() => {});
    }, CHECK_INTERVAL_MS);
    rentalInterval.unref?.();
  },

  async onMessage(ctx, { text }) {
    if (!config.features.rental) return false;
    const prefix = config.bot.prefix || '!';
    const parsed = parseGroupCommand(text, prefix);
    if (!parsed || !COMMANDS.has(parsed.cmd)) return false;
    const { cmd, args, rest } = parsed;

    if (cmd === 'sewabot' || cmd === 'donatur' || cmd === 'listdonatur') {
      return handlePrivateInfo(ctx, { cmd, args, rest, prefix });
    }

    // Owner-only: listsewa, addsewa, delsewa, sewamode.
    if (!ctx.isOwner) {
      await ctx.sendText('❌ Perintah ini khusus owner bot.');
      return true;
    }

    if (cmd === 'sewamode') {
      const sub = (args[0] || '').toLowerCase();
      if (sub !== 'on' && sub !== 'off') {
        await ctx.sendText(
          `⚙️ *Mode Sewa*: ${isSewaModeEnabled() ? '✅ ON' : '❌ OFF'}\n` +
            `Keluar otomatis saat habis: ${isAutoLeaveEnabled() ? '✅ ON' : '❌ OFF'} (atur lewat SEWA_AUTO_LEAVE di .env)\n\n` +
            `• *${prefix}sewamode on* — bot hanya melayani grup yang punya sewa aktif.\n` +
            `• *${prefix}sewamode off* — bot melayani semua grup.\n` +
            `_Owner tetap dilayani walau mode ON._`
        );
        return true;
      }
      const enabled = setSewaMode(sub === 'on');
      await ctx.sendText(
        enabled
          ? '✅ *Mode Sewa ON*. Bot hanya melayani grup yang punya sewa aktif. Owner tetap dilayani.'
          : '✅ *Mode Sewa OFF*. Bot melayani semua grup.'
      );
      return true;
    }

    if (cmd === 'listsewa') {
      const rentals = db.listRentals();
      if (!rentals.length) {
        await ctx.sendText('📋 Belum ada data sewa bot.');
        return true;
      }
      const now = Date.now();
      const lines = rentals.slice(0, 30).map((item, index) => {
        const left = Number(item.expiresAt || 0) - now;
        const status =
          left <= 0
            ? '❌ habis'
            : left <= REMIND_BEFORE_MS
              ? `⏳ sisa ${Math.ceil(left / 3_600_000)} jam`
              : `✅ sisa ${Math.ceil(left / 86_400_000)} hari`;
        return `${index + 1}. *${item.name || item.key}* — ${status}\n   ${formatDate(item.expiresAt)} WIB`;
      });
      await ctx.sendText(`📋 *Daftar Sewa (${rentals.length})*\n\n${lines.join('\n')}`);
      return true;
    }

    if (cmd === 'addsewa') {
      let target = '';
      let restArgs = args;
      if (args[0] && /@g\.us$/i.test(args[0])) {
        target = args[0].toLowerCase();
        restArgs = args.slice(1);
      } else if (ctx.isGroup) {
        target = ctx.jid;
      } else {
        await ctx.sendText(
          `Gunakan di grup: *${prefix}addsewa <durasi> [nama]*\n` +
            `Atau di chat pribadi: *${prefix}addsewa <id_grup@g.us> <durasi> [nama]*`
        );
        return true;
      }
      const plan = findRentalPlan(restArgs[0]);
      const duration = plan
        ? plan.hari === null
          ? PERMANENT_RENTAL_MS
          : plan.hari * 86_400_000
        : parseDurationMs(restArgs[0]);
      if (!duration || duration < MIN_RENTAL_MS || (!plan && duration > MAX_RENTAL_MS)) {
        const planIds = rentalPlans().map((item) => item.id).join(', ');
        await ctx.sendText(
          `Durasi tidak valid atau paket tidak dikenal. Contoh: *${prefix}addsewa bulanan Nama Grup* atau *${prefix}addsewa 30d Nama Grup* (maks 366 hari).\nPaket: ${planIds || '-'}`
        );
        return true;
      }
      const now = Date.now();
      const existing = db.getRental(target);
      const base = existing && Number(existing.expiresAt || 0) > now ? Number(existing.expiresAt) : now;
      const name = truncate(restArgs.slice(1).join(' ') || ctx.groupMetadata?.subject || existing?.name || target, 80);
      const record = {
        groupJid: target,
        name,
        expiresAt: base + duration,
        createdAt: existing?.createdAt || now,
        by: ctx.senderNumber || ctx.sender || '',
        plan: plan?.id || '',
        price: plan ? plan.harga : null,
        remindedAt: 0,
        expiredNotified: false,
        leftAt: 0
      };
      db.setRental(target, record);
      await ctx.sendText(
        `✅ Sewa *${name}* disimpan.\nGrup: ${target}\n` +
          (plan ? `Paket: *${plan.nama}* (${formatRupiah(plan.harga)})\n` : '') +
          `Aktif sampai: *${formatDate(record.expiresAt)} WIB*`
      );
      return true;
    }

    if (cmd === 'delsewa') {
      let target = '';
      if (args[0] && /@g\.us$/i.test(args[0])) target = args[0].toLowerCase();
      else if (ctx.isGroup) target = ctx.jid;
      if (!target) {
        await ctx.sendText(`Gunakan di grup: *${prefix}delsewa*, atau *${prefix}delsewa <id_grup@g.us>*`);
        return true;
      }
      if (!db.removeRental(target)) {
        await ctx.sendText(`❌ Data sewa untuk ${target} tidak ditemukan.`);
        return true;
      }
      await ctx.sendText(`✅ Data sewa untuk ${target} dihapus.`);
      return true;
    }

    return false;
  }
};
