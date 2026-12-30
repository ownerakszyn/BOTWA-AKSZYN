import config from '../../config.js';
import { fillTemplate, footerText, formatUptime, truncate, userJidOf } from '../helpers.js';
import db from '../db.js';
import { clearSession } from '../state.js';
import { groupCommandPrefixes } from '../services/groupStore.js';

const commandList = (names, { prefix, isGroup = false } = {}) => {
  const prefixes = groupCommandPrefixes(prefix);
  const list = [];
  for (const p of prefixes) {
    for (const name of names) list.push(`${p}${name}`);
  }
  if (isGroup) list.push(...names);
  return [...new Set(list)];
};

const MENU_COMMANDS = (prefix, isGroup = false) => [
  ...commandList(['menu', 'start'], { prefix, isGroup }),
  'menu',
  'start',
  'mulai'
];

const HELP_COMMANDS = (prefix, isGroup = false) => [
  ...commandList(['help', 'bantuan'], { prefix, isGroup }),
  'help',
  'bantuan'
];

export default {
  name: 'menu',
  description: 'Menu utama, bantuan, dan navigasi tombol.',

  async onMessage(ctx, { text }) {
    const command = text.trim().toLowerCase();
    const prefix = config.bot.prefix;

    if (MENU_COMMANDS(prefix, ctx.isGroup).includes(command)) {
      // Menu selalu menghentikan flow yang sedang menunggu input.
      clearSession(`validate:${userJidOf(ctx)}`);
      clearSession(`topup:${userJidOf(ctx)}`);
      await ctx.plugins.store?.cancelForMenu?.(ctx);
      db.setOptOut(userJidOf(ctx), false);
      await ctx.sendMenu();
      return true;
    }

    if (HELP_COMMANDS(prefix, ctx.isGroup).includes(command)) {
      await ctx.sendText(helpText());
      return true;
    }

    return false;
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;
    if (!id.startsWith('menu:')) return false;

    if (id.startsWith('menu:page:')) {
      await ctx.sendMenu(Number(id.split(':')[2]) || 0);
      return true;
    }

    if (id === 'menu:catalog') {
      await ctx.plugins.store?.showCategories?.(ctx);
      return true;
    }

    if (id === 'menu:balance') {
      await ctx.plugins.balance?.showBalance?.(ctx);
      return true;
    }

    if (id === 'menu:help') {
      await ctx.sendText(helpText());
      return true;
    }

    if (id === 'menu:grouphelp') {
      await sendFeatureList(ctx, 'group', 0);
      return true;
    }

    if (id === 'menu:ownerhelp') {
      await sendFeatureList(ctx, 'owner', 0);
      return true;
    }

    if (id.startsWith('menu:features:')) {
      const [, , key, page] = id.split(':');
      await sendFeatureList(ctx, key, Number(page) || 0);
      return true;
    }

    if (id.startsWith('menu:cmd:')) {
      const cmd = id.slice('menu:cmd:'.length);
      await ctx.sendButtons({
        title: `⌘ ${cmd}`.slice(0, 60),
        body: commandGuide(cmd).slice(0, 1024),
        footer: footerText(),
        buttons: [{ id: 'menu:home', text: '🏠 Menu' }]
      });
      return true;
    }

    if (id === 'menu:topup') {
      await ctx.plugins.topup?.showChannels?.(ctx);
      return true;
    }

    if (id === 'menu:favorites') {
      await ctx.plugins.store?.showFavorites?.(ctx);
      return true;
    }

    if (id === 'menu:history' || id === 'menu:trx') {
      await ctx.plugins.transactions?.showHistory?.(ctx);
      return true;
    }

    if (id === 'menu:search') {
      await ctx.sendText(`Ketik: *${config.bot.prefix}cari <kata>*\nContoh: ${config.bot.prefix}cari netflix`);
      return true;
    }

    if (id === 'menu:home' || id === 'menu:menu') {
      await ctx.sendMenu();
      return true;
    }

    await ctx.sendMenu();
    return true;
  }
};

// Daftar fitur dipakai menu bot utama DAN menu jadibot. Perubahan di sini
// otomatis diikuti menu jadibot.
export const FEATURE_GROUPS = [
  {
    key: 'tools',
    title: '🧰 Tools',
    description: 'Kalkulator, QR, todo, pomodoro, zakat',
    commands: [
      { cmd: 'calc', desc: 'Kalkulator: !calc 12*3' },
      { cmd: 'base64', desc: 'Encode/decode Base64: !base64 encode teks' },
      { cmd: 'terbilang', desc: 'Angka jadi kata: !terbilang 125000' },
      { cmd: 'konversi', desc: 'Konversi satuan: !konversi 1 km m' },
      { cmd: 'zakat', desc: 'Kalkulator zakat: !zakat maal 100000000' },
      { cmd: 'readmore', desc: 'Teks baca selengkapnya: !readmore judul | isi' },
      { cmd: 'qrcode', desc: 'Gambar QR: !qrcode teks' },
      { cmd: 'barcode', desc: 'Gambar Code128: !barcode teks' },
      { cmd: 'worldclock', desc: 'Jam dunia: !worldclock tokyo' },
      { cmd: 'pomodoro', desc: 'Timer fokus: !pomodoro 25 belajar' },
      { cmd: 'todo', desc: 'Daftar tugas: !todo add beli galon' }
    ]
  },
  {
    key: 'media',
    title: '🎨 Sticker & AI',
    description: 'Sticker, toimg, qc, play, tiktok, ai',
    commands: [
      { cmd: 'sticker', desc: 'Gambar/video jadi stiker (butuh ffmpeg)' },
      { cmd: 'swm', desc: 'Sticker dengan watermark: !swm pack | author' },
      { cmd: 'toimg', desc: 'Stiker jadi gambar' },
      { cmd: 'tovideo', desc: 'Stiker animasi jadi video' },
      { cmd: 'qc', desc: 'Quote sticker: !qc warna teks' },
      { cmd: 'play', desc: 'Audio YouTube: !play judul lagu' },
      { cmd: 'tiktok', desc: 'Video/foto TikTok: !tiktok link' },
      { cmd: 'ai', desc: 'Tanya AI: !ai pertanyaan' }
    ]
  },
  {
    key: 'fun',
    title: '🔮 Hiburan',
    description: 'Quotes, gombalan, kerang ajaib, kuis',
    commands: [
      { cmd: 'kerangajaib', desc: 'Tanya kerang ajaib: !kerangajaib <pertanyaan>' },
      { cmd: 'cekjodoh', desc: 'Cek kecocokan pasangan: !cekjodoh <nama1> <nama2>' },
      { cmd: 'cekhodam', desc: 'Cek hodam: !cekhodam <nama>' },
      { cmd: 'ramalan', desc: 'Ramalan harian: !ramalan' },
      { cmd: 'kapal', desc: 'Cek kapal: !kapal <nama>' },
      { cmd: 'ship', desc: 'Ship pasangan: !ship <nama1> <nama2>' },
      { cmd: 'quotes', desc: 'Kata bijak: !quotes' },
      { cmd: 'gombalan', desc: 'Gombalan: !gombalan' },
      { cmd: 'suit', desc: 'Main suit: !suit batu | kertas | gunting' },
      { cmd: 'tebaktebakan', desc: 'Tebak-tebakan: !tebaktebakan' },
      { cmd: 'kuis', desc: 'Kuis: !kuis' }
    ]
  },
  {
    key: 'donate',
    title: '❤️ Donasi & Sewa',
    description: 'Info donatur dan sewa bot untuk grup',
    commands: [
      { cmd: 'donatur', desc: 'Info donasi: !donatur' },
      { cmd: 'listdonatur', desc: 'Daftar donatur: !listdonatur' },
      { cmd: 'sewabot', desc: 'Info sewa bot untuk grup: !sewabot' }
    ]
  },
  {
    key: 'jadibot',
    title: '🤖 Jadi Bot',
    description: 'Pairing/QR, paket, add-on store',
    commands: [
      { cmd: 'jadibot', desc: 'Menu jadi bot: pairing/QR, paket, add-on store' },
      { cmd: 'jadibotkey', desc: 'Atur API key gateway bot jadibot' }
    ]
  },
  {
    key: 'group',
    title: '🧩 Menu Grup',
    description: 'Perintah grup, channel, JPM, owner tools',
    commands: [
      { cmd: 'kick', desc: 'Keluarkan member: !kick @user' },
      { cmd: 'add', desc: 'Tambah member: !add 628xxxx' },
      { cmd: 'promote', desc: 'Jadikan admin: !promote @user' },
      { cmd: 'demote', desc: 'Turunkan admin: !demote @user' },
      { cmd: 'tagall', desc: 'Tag semua member: !tagall pesan' },
      { cmd: 'hidetag', desc: 'Tag tersembunyi: !hidetag pesan' },
      { cmd: 'groupinfo', desc: 'Info grup: !groupinfo' },
      { cmd: 'listadmin', desc: 'Daftar admin grup: !listadmin' },
      { cmd: 'linkgc', desc: 'Link undangan grup: !linkgc' },
      { cmd: 'resetlinkgc', desc: 'Reset link grup: !resetlinkgc' },
      { cmd: 'open', desc: 'Buka grup: !open [durasi]' },
      { cmd: 'close', desc: 'Tutup grup: !close [durasi]' },
      { cmd: 'setnamegc', desc: 'Ganti nama grup: !setnamegc <nama>' },
      { cmd: 'setdeskgc', desc: 'Ganti deskripsi grup: !setdeskgc <teks>' },
      { cmd: 'setppgc', desc: 'Ganti foto grup (reply gambar)' },
      { cmd: 'getppgc', desc: 'Ambil foto grup: !getppgc' },
      { cmd: 'poll', desc: 'Buat poll: !poll tanya | opsi1 | opsi2' },
      { cmd: 'antilink', desc: 'Blokir link: !antilink on/off' },
      { cmd: 'antitoxic', desc: 'Blokir kata kasar: !antitoxic on/off' },
      { cmd: 'antisticker', desc: 'Blokir stiker: !antisticker on/off' },
      { cmd: 'antidocument', desc: 'Blokir dokumen: !antidocument on/off' },
      { cmd: 'antimedia', desc: 'Blokir media: !antimedia on/off' },
      { cmd: 'warn', desc: 'Beri peringatan: !warn @user [alasan]' },
      { cmd: 'listwarn', desc: 'Daftar peringatan: !listwarn' },
      { cmd: 'resetwarn', desc: 'Reset peringatan: !resetwarn @user' },
      { cmd: 'setmaxwarn', desc: 'Batas peringatan: !setmaxwarn <angka>' },
      { cmd: 'slowmode', desc: 'Mode lambat: !slowmode on 30 | off' },
      { cmd: 'afk', desc: 'Status AFK: !afk <alasan>' },
      { cmd: 'antivirtex', desc: 'Proteksi pesan besar: !antivirtex on/off' },
      { cmd: 'antiraid', desc: 'Proteksi join massal: !antiraid on/off' },
      { cmd: 'captcha', desc: 'Verifikasi member baru: !captcha on/off' },
      { cmd: 'filterkata', desc: 'Blokir kata: !filterkata add <kata>' },
      { cmd: 'whitelistlink', desc: 'Domain diizinkan: !whitelistlink add <domain>' },
      { cmd: 'trusted', desc: 'Member tepercaya: !trusted add @user' },
      { cmd: 'listinaktif', desc: 'Member pasif: !listinaktif [hari]' },
      { cmd: 'kickinaktif', desc: 'Keluarkan member pasif: !kickinaktif <hari> confirm' },
      { cmd: 'temagc', desc: 'Tema grup: !temagc set <teks>' },
      { cmd: 'jadwalgc', desc: 'Jadwal buka/tutup: !jadwalgc set open 08:00' },
      { cmd: 'rekapgrup', desc: 'Rekap aktivitas grup: !rekapgrup [hari]' },
      { cmd: 'welcome', desc: 'Sambutan member: !welcome on/off/set <teks>' },
      { cmd: 'goodbye', desc: 'Pesan keluar member: !goodbye on/off/set <teks>' },
      { cmd: 'setrulesgrup', desc: 'Atur aturan grup: !setrulesgrup <teks>' },
      { cmd: 'rulesgrup', desc: 'Lihat aturan grup: !rulesgrup' },
      { cmd: 'resetrulesgrup', desc: 'Hapus aturan grup: !resetrulesgrup' },
      { cmd: 'addcmd', desc: 'Perintah buatan grup: !addcmd nama isi' },
      { cmd: 'delcmd', desc: 'Hapus perintah grup: !delcmd <nama>' },
      { cmd: 'listcmd', desc: 'Daftar perintah grup: !listcmd' },
      { cmd: 'addnote', desc: 'Tambah catatan grup: !addnote nama isi' },
      { cmd: 'note', desc: 'Lihat catatan grup: !note <nama>' },
      { cmd: 'delnote', desc: 'Hapus catatan grup: !delnote <nama>' },
      { cmd: 'listnote', desc: 'Daftar catatan grup: !listnote' },
      { cmd: 'mute', desc: 'Mute member: !mute @user [durasi]' },
      { cmd: 'unmute', desc: 'Lepas mute: !unmute @user' },
      { cmd: 'listmute', desc: 'Daftar member dimute: !listmute' },
      { cmd: 'antidelete', desc: 'Notifikasi pesan dihapus: !antidelete on/off' },
      { cmd: 'antiedit', desc: 'Notifikasi pesan diedit: !antiedit on/off' },
      { cmd: 'tagadmin', desc: 'Tag semua admin: !tagadmin pesan' },
      { cmd: 'ephemeral', desc: 'Pesan sementara: !ephemeral off|1d|7d|90d' },
      { cmd: 'pin', desc: 'Sematkan pesan (reply): !pin' },
      { cmd: 'unpin', desc: 'Lepas sematan (reply): !unpin' },
      { cmd: 'listreq', desc: 'Permintaan bergabung: !listreq' },
      { cmd: 'acc', desc: 'Terima permintaan: !acc <nomor|all>' },
      { cmd: 'tolakreq', desc: 'Tolak permintaan: !tolakreq <nomor|all>' },
      { cmd: 'giveaway', desc: 'Mulai giveaway: !giveaway hadiah | durasi | pemenang' },
      { cmd: 'ikut', desc: 'Ikut giveaway: !ikut' },
      { cmd: 'gapeserta', desc: 'Peserta giveaway: !gapeserta' },
      { cmd: 'gaend', desc: 'Akhiri giveaway: !gaend' },
      { cmd: 'gabatal', desc: 'Batalkan giveaway: !gabatal' },
      { cmd: 'absen', desc: 'Absen: !absen [keterangan]' },
      { cmd: 'listabsen', desc: 'Daftar absen: !listabsen' },
      { cmd: 'resetabsen', desc: 'Reset absen: !resetabsen' }
    ]
  },
  {
    key: 'channel',
    title: '📢 Channel',
    description: 'Info dan kelola saluran WhatsApp',
    commands: [
      { cmd: 'chinfo', desc: 'Info saluran: !chinfo <link>' },
      { cmd: 'setch', desc: 'Simpan saluran tujuan: !setch <link|off>', ownerOnly: true },
      { cmd: 'chfollow', desc: 'Ikuti saluran: !chfollow', ownerOnly: true },
      { cmd: 'chunfollow', desc: 'Berhenti ikuti saluran: !chunfollow', ownerOnly: true },
      { cmd: 'chmute', desc: 'Bisukan saluran: !chmute', ownerOnly: true },
      { cmd: 'chunmute', desc: 'Aktifkan saluran: !chunmute', ownerOnly: true },
      { cmd: 'chcreate', desc: 'Buat saluran: !chcreate <nama>', ownerOnly: true },
      { cmd: 'chname', desc: 'Ganti nama saluran: !chname <nama>', ownerOnly: true },
      { cmd: 'chdesc', desc: 'Ganti deskripsi saluran: !chdesc <teks>', ownerOnly: true }
    ]
  },
  {
    key: 'jpm',
    title: '📣 JPM',
    description: 'Broadcast ke semua grup',
    ownerOnly: true,
    commands: [
      { cmd: 'jpm', desc: 'Kirim ke semua grup: !jpm <teks>' },
      { cmd: 'jpmtag', desc: 'Kirim sambil tag member: !jpmtag <teks>' },
      { cmd: 'jpmlist', desc: 'Daftar grup dan jeda: !jpmlist' },
      { cmd: 'jpmstop', desc: 'Hentikan JPM: !jpmstop' }
    ]
  },
  {
    key: 'owner',
    title: '👑 Fitur Owner',
    description: 'Channel, JPM, mode, bio, plugin, sewa',
    ownerOnly: true,
    commands: [
      { cmd: 'mode', desc: 'Mode layanan bot: !mode public|self' },
      { cmd: 'setbio', desc: 'Ubah bio bot: !setbio <teks>' },
      { cmd: 'plugins', desc: 'Daftar plugin aktif: !plugins' },
      { cmd: 'topcmd', desc: 'Perintah paling sering dipakai: !topcmd [jumlah]' },
      { cmd: 'errorlog', desc: 'Log error bot: !errorlog [jumlah|clear]' },
      { cmd: 'carifitur', desc: 'Cari perintah: !carifitur <kata>' },
      { cmd: 'autobio', desc: 'Bio otomatis: !autobio [teks|off]' },
      { cmd: 'autoread', desc: 'Auto baca pesan: !autoread on|off' },
      { cmd: 'autotyping', desc: 'Auto mengetik: !autotyping on|off' },
      { cmd: 'anticall', desc: 'Tolak panggilan: !anticall on|off' },
      { cmd: 'backup', desc: 'Backup database: !backup' },
      { cmd: 'rekonsiliasi', desc: 'Rekonsiliasi dana: !rekonsiliasi' },
      { cmd: 'kredit', desc: 'Catat kredit manual: !kredit <jid> <jumlah>' },
      { cmd: 'refund', desc: 'Refund manual: !refund <ref> <nominal>' },
      { cmd: 'listsewa', desc: 'Daftar sewa bot: !listsewa' },
      { cmd: 'addsewa', desc: 'Tambah sewa: !addsewa <paket|durasi> [nama]' },
      { cmd: 'delsewa', desc: 'Hapus sewa: !delsewa [id_grup@g.us]' },
      { cmd: 'sewamode', desc: 'Mode sewa grup: !sewamode on|off' }
    ]
  },
  {
    key: 'admin',
    title: '🛠️ Admin',
    description: 'Panel owner: saldo, statistik, locks',
    ownerOnly: true,
    commands: [
      { cmd: 'admin', desc: 'Panel owner: !admin' },
      { cmd: 'saldo', desc: 'Cek saldo reseller: !saldo' },
      { cmd: 'mutasi', desc: 'Mutasi saldo: !mutasi' },
      { cmd: 'stats', desc: 'Statistik bot: !stats' },
      { cmd: 'locks', desc: 'Status lock: !locks' },
      { cmd: 'leaderboard', desc: 'Peringkat: !leaderboard' },
      { cmd: 'checkpayment', desc: 'Cek tagihan: !checkpayment <ref_id>' },
      { cmd: 'settings', desc: 'Pengaturan bot: !settings' },
      { cmd: 'broadcast', desc: 'Broadcast owner: !broadcast confirm <pesan>' },
      { cmd: 'ip', desc: 'IP publik untuk whitelist gateway: !ip' }
    ]
  }
];

const FEATURE_ROW_IDS = {
  group: 'menu:grouphelp',
  owner: 'menu:ownerhelp',
  admin: 'admin:open'
};

const menuRow = (row) => ({
  id: row.id,
  title: truncate(row.title, 24),
  description: truncate(row.description || '', 72)
});

function featureGroupRows({ owner = false } = {}) {
  return FEATURE_GROUPS.filter((group) => !group.ownerOnly || owner).map((group) => ({
    id: FEATURE_ROW_IDS[group.key] || `menu:features:${group.key}:0`,
    title: truncate(group.title, 24),
    description: truncate(group.description, 72)
  }));
}

/** Semua baris menu utama, berurutan. Dipakai menu utama dan menu jadibot. */
export function buildMenuItems({ owner = false } = {}) {
  const before = [];
  const bantuan = [];
  const seen = new Set();
  for (const section of config.menu.sections || []) {
    const sectionTitle = truncate(section.title || 'Menu', 24);
    const isBantuan = /bantuan/i.test(sectionTitle);
    for (const row of section.rows || []) {
      if (!row || !row.id || !row.title) continue;
      if (row.ownerOnly && !owner) continue;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const item = { section: sectionTitle, ...menuRow(row) };
      if (isBantuan) bantuan.push(item);
      else before.push(item);
    }
  }
  const items = [...before];
  for (const row of featureGroupRows({ owner })) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    items.push({ section: 'Fitur', ...row });
  }
  for (const item of bantuan) items.push(item);
  if (owner && !seen.has('admin:open')) {
    items.push({
      section: bantuan[0]?.section || 'Fitur',
      id: 'admin:open',
      title: 'Admin',
      description: 'Panel owner: saldo, statistik, locks'
    });
  }
  return items;
}

/** Bagi baris menjadi halaman list (maks 10 baris per halaman, termasuk navigasi). */
export function paginateMenuItems(items, page = 0, { perPage = 8, pageId, backId = '' } = {}) {
  const totalPages = Math.max(1, Math.ceil(items.length / perPage));
  const safePage = Math.min(Math.max(Number(page) || 0, 0), totalPages - 1);
  const slice = items.slice(safePage * perPage, safePage * perPage + perPage);
  const sections = [];
  for (const item of slice) {
    let section = sections.find((entry) => entry.title === item.section);
    if (!section) {
      section = { title: item.section, rows: [] };
      sections.push(section);
    }
    section.rows.push({ id: item.id, title: item.title, description: item.description });
  }
  const nav = [];
  if (safePage < totalPages - 1) {
    nav.push({ id: pageId(safePage + 1), title: '➡️ Berikutnya', description: `Halaman ${safePage + 2} dari ${totalPages}` });
  }
  if (safePage > 0) {
    nav.push({ id: pageId(safePage - 1), title: '⬅️ Sebelumnya', description: `Halaman ${safePage} dari ${totalPages}` });
  }
  if (backId) nav.push({ id: backId, title: '🏠 Menu Utama', description: 'Kembali ke menu' });
  if (nav.length) {
    if (!sections.length) sections.push({ title: 'Navigasi', rows: [] });
    sections[sections.length - 1].rows.push(...nav);
  }
  return { page: safePage, totalPages, sections };
}

export function menuPageCount({ owner = false } = {}) {
  return Math.max(1, Math.ceil(buildMenuItems({ owner }).length / 8));
}

/** Halaman menu utama: section + row, semua fitur ada di list (dipaginasi). */
export function buildMenuSections({ owner = false, isGroup = false, page = 0 } = {}) {
  return paginateMenuItems(buildMenuItems({ owner }), page, {
    perPage: 8,
    pageId: (n) => `menu:page:${n}`
  }).sections;
}

/** Daftar perintah satu grup fitur sebagai list (dipaginasi, maks 10 baris). */
export function buildFeatureListSections(groupKey, { owner = false, page = 0, pageId, cmdId, backId = 'menu:home' } = {}) {
  const group = FEATURE_GROUPS.find((entry) => entry.key === groupKey);
  if (!group) return { page: 0, totalPages: 1, sections: [], group: null };
  const commands = group.commands.filter((entry) => !entry.ownerOnly || owner);
  const items = commands.map((entry) => ({
    section: truncate(group.title, 24),
    id: cmdId ? cmdId(entry.cmd) : `menu:cmd:${entry.cmd}`,
    title: truncate(`⌘ ${entry.cmd}`, 24),
    description: truncate(entry.desc, 72)
  }));
  const result = paginateMenuItems(items, page, {
    perPage: 7,
    pageId: pageId || ((n) => `menu:features:${groupKey}:${n}`),
    backId
  });
  return { ...result, group };
}

/** Teks panduan singkat satu perintah fitur. */
export function commandGuide(cmd, { prefix = config.bot.prefix } = {}) {
  const name = String(cmd || '').toLowerCase();
  for (const group of FEATURE_GROUPS) {
    const found = group.commands.find((entry) => entry.cmd === name);
    if (found) {
      return [`⌘ *${prefix}${name}*`, '', truncate(found.desc, 200), '', `Ketik: *${prefix}${name}*`].join('\n');
    }
  }
  return [`⌘ *${prefix}${name}*`, '', `Ketik *${prefix}${name}* untuk memakai perintah ini.`].join('\n');
}

// Tampilkan satu grup fitur sebagai list interaktif di bot utama.
async function sendFeatureList(ctx, groupKey, page = 0) {
  const owner = Boolean(ctx.isOwner);
  const result = buildFeatureListSections(groupKey, { owner, page });
  if (!result.group) {
    await ctx.sendMenu();
    return;
  }
  const rows = result.sections.flatMap((section) => section.rows);
  await ctx.sendList({
    title: truncate(`${result.group.title} — ${config.bot.name}`, 60),
    body: `${result.group.title}\n${result.group.description}\n\nHalaman ${result.page + 1}/${result.totalPages}. Pilih fitur untuk lihat cara pakai.`,
    footer: footerText(),
    buttonText: 'Pilih Fitur',
    sections: [{ title: truncate(result.group.title, 24), rows }]
  });
}

// Samarkan nomor owner di menu (mis. 6281••••890) kecuali config.menu.showOwnerNumber=true.
export function maskOwnerNumber(number = '') {
  const text = String(number || '');
  if (!config.menu.showOwnerNumber && text.length > 7) {
    return `${text.slice(0, 4)}••••${text.slice(-3)}`;
  }
  return text;
}

export function helpText() {
  const p = config.bot.prefix;
  return [
    `*${config.bot.name} — Bantuan*`,
    '',
    'Gunakan tombol menu untuk navigasi. Kamu juga bisa mengetik:',
    `• ${p}menu — tampilkan menu`,
    `• ${p}katalog — lihat produk per kategori`,
    `• ${p}cari <kata> — cari produk`,
    `• ${p}favorit — produk favorit`,
    `• ${p}topup — isi saldo reseller`,
    `• ${p}riwayat — riwayat pesanan`,
    `• ${p}trx <ref_id> — cek status transaksi`,
    `• ${p}jadibot — jadi bot: pairing/QR, paket, add-on store`,
    `• ${p}rvo — buka media view once (reply pesannya)`,
    `• ${p}saldo — cek saldo reseller (admin)`,
    `• ${p}admin — panel admin: saldo, mutasi, statistik (owner)`,
    `• ${p}checkpayment <ref_id> — cek tagihan dan lanjutkan order (owner)`,
    `• ${p}stop — berhenti menerima broadcast`,
    `• ${p}owner — kontak owner`,
    '',
    '*Buyer Tools (semua user):*',
    `• ${p}calc <ekspresi> — kalkulator`,
    `• ${p}base64 encode|decode <teks> — encode/decode Base64`,
    `• ${p}terbilang <angka> — angka jadi kata`,
    `• ${p}konversi <nilai> <dari> <ke> — konversi satuan`,
    `• ${p}zakat maal|fitrah|penghasilan ... — kalkulator zakat`,
    `• ${p}readmore <judul> | <isi> — teks baca selengkapnya`,
    `• ${p}qrcode <teks> / ${p}barcode <teks> — gambar QR / Code128`,
    `• ${p}worldclock <kota> — jam dunia`,
    `• ${p}pomodoro <menit> [label] / ${p}pomodoro off — timer fokus`,
    `• ${p}todo add|list|done|del|clear ... — daftar tugas pribadi`,
    '',
    '*Sticker, Media & AI:*',
    `• ${p}sticker / ${p}swm <pack> | <author> — gambar/video jadi stiker (butuh ffmpeg)`,
    `• ${p}toimg / ${p}tovideo — stiker jadi gambar/video`,
    `• ${p}play <judul> — audio YouTube (VamxAPI)`,
    `• ${p}tiktok <link> — video/foto TikTok (VamxAPI)`,
    `• ${p}ai <pertanyaan> — tanya AI (VamxAPI)`,
    `• ${p}qc <warna> <teks> — quote sticker`,
    '',
    '*Hiburan:*',
    `• ${p}kerangajaib ${p}cekjodoh ${p}cekhodam ${p}ramalan ${p}kapal ${p}ship`,
    `• ${p}quotes ${p}gombalan ${p}suit ${p}tebaktebakan ${p}kuis`,
    '',
    '*Donasi & Sewa:*',
    `• ${p}donatur / ${p}listdonatur — info dan daftar donatur`,
    `• ${p}sewabot — info sewa bot untuk grup`,
    '',
    '_Semua perintah bisa memakai prefix . * ? ! $ # /_',
    '',
    '*Owner:*',
    `• ${p}mode [public|self] — mode layanan bot`,
    `• ${p}setbio <teks> — ubah bio bot`,
    `• ${p}plugins — daftar plugin aktif`,
    `• ${p}jpm <teks> / ${p}jpmtag <teks> / ${p}jpmstop / ${p}jpmlist — broadcast ke semua grup`,
    `• ${p}chinfo <link> — info saluran WhatsApp`,
    `• ${p}setch <link|off> / ${p}chfollow / ${p}chunfollow / ${p}chmute / ${p}chunmute`,
    `• ${p}chcreate <nama> / ${p}chname <nama> / ${p}chdesc <deskripsi> — kelola saluran WhatsApp`,
    '',
    '*Fitur Grup (admin grup):*',
    `• ${p}kick / ${p}add / ${p}promote / ${p}demote — kelola member`,
    `• ${p}tagall / ${p}hidetag — tag semua member`,
    `• ${p}groupinfo / ${p}listadmin / ${p}linkgc / ${p}resetlinkgc`,
    `• ${p}open [durasi] / ${p}close [durasi] — buka/tutup, otomatis balik setelah durasi`,
    `• ${p}setnamegc / ${p}setdeskgc / ${p}setppgc / ${p}getppgc`,
    `• ${p}poll <tanya> | opsi1 | opsi2 — buat poll`,
    `• ${p}antilink ${p}antitoxic ${p}antisticker ${p}antidocument ${p}antimedia on/off`,
    `• ${p}warn ${p}listwarn ${p}resetwarn ${p}setmaxwarn — sistem warning`,
    `• ${p}slowmode on 30 | onlycommand 30 | off`,
    `• ${p}afk <alasan> — status AFK`,
    `• ${p}antivirtex / ${p}antiraid on/off — proteksi pesan besar & join massal`,
    `• ${p}captcha on/off / ${p}captcha timeout <detik> — verifikasi member baru`,
    `• ${p}filterkata on/off / add|del|list <kata> — blokir kata terlarang`,
    `• ${p}whitelistlink on/off / add|del|list <domain> — batasi link`,
    `• ${p}trusted add|del|list @user — member tepercaya`,
    `• ${p}listinaktif [hari] / ${p}kickinaktif <hari> confirm — kelola member pasif`,
    `• ${p}temagc set <teks> / reset — tema/deskripsi grup`,
    `• ${p}jadwalgc set open|close HH:MM / off — jadwal buka/tutup harian`,
    `• ${p}rekapgrup [hari] — rekap aktivitas grup`,
    `• ${p}welcome / ${p}goodbye on/off/set <teks> — sambutan member`,
    `• ${p}setrulesgrup / ${p}rulesgrup / ${p}resetrulesgrup`,
    `• ${p}addcmd <nama> <isi> / ${p}delcmd <nama> / ${p}listcmd — perintah buatan grup`,
    `• ${p}addnote / ${p}note / ${p}delnote / ${p}listnote — catatan grup`,
    `• ${p}mute / ${p}unmute / ${p}listmute — mute member`,
    `• ${p}antidelete / ${p}antiedit on/off — notifikasi pesan dihapus/diedit`,
    `• ${p}tagadmin / ${p}ephemeral / ${p}pin / ${p}unpin`,
    `• ${p}listreq / ${p}acc / ${p}tolakreq — permintaan bergabung`,
    `• ${p}giveaway / ${p}ikut / ${p}gapeserta / ${p}gaend / ${p}gabatal`,
    `• ${p}absen / ${p}listabsen / ${p}resetabsen`,
    '',
    'Cara order: pilih produk, isi data sesuai form, lalu pilih pembayaran *Otomatis* atau *Manual*.',
    'Otomatis: bot membuat tagihan QRIS/e-wallet dulu. Setelah pembayaran terverifikasi, order diproses otomatis.',
    'Manual: transfer ke admin, kirim bukti, lalu owner menekan Approve atau Reject.',
    'Tekan tombol *Check ID* sebelum order untuk produk game/e-wallet yang mendukung cek ID.'
  ].join('\n');
}

// Daftar perintah grup untuk chat grup. Prefix grup: . * ? ! $ #
export function groupMenuText() {
  const p = '.';
  return [
    `*${config.bot.name} — Menu Grup*`,
    '',
    'Prefix grup: . * ? ! $ # (dan /)',
    'Contoh: *.kick @user*, *!tagall Halo*, *#antilink on*',
    '',
    '*Admin grup:*',
    `• ${p}kick / ${p}add / ${p}promote / ${p}demote — kelola member`,
    `• ${p}tagall / ${p}hidetag — tag semua member`,
    `• ${p}groupinfo / ${p}listadmin / ${p}linkgc / ${p}resetlinkgc`,
    `• ${p}open [durasi] / ${p}close [durasi] — otomatis balik setelah durasi`,
    `• ${p}setnamegc / ${p}setdeskgc / ${p}setppgc / ${p}getppgc`,
    `• ${p}poll <tanya> | opsi1 | opsi2 — buat poll`,
    '',
    '*Penjaga grup:*',
    `• ${p}antilink ${p}antitoxic ${p}antisticker ${p}antidocument ${p}antimedia on/off`,
    `• ${p}warn ${p}listwarn ${p}resetwarn ${p}setmaxwarn — sistem warning`,
    `• ${p}slowmode on 30 | onlycommand 30 | off`,
    `• ${p}afk <alasan> — status AFK`,
    `• ${p}antidelete ${p}antiedit on/off — notifikasi pesan dihapus/diedit`,
    `• ${p}mute @user [durasi] / ${p}unmute @user / ${p}listmute — mute member`,
    '',
    '*Keamanan grup (admin):*',
    `• ${p}antivirtex ${p}antiraid on/off — proteksi pesan besar & join massal`,
    `• ${p}captcha on/off / ${p}captcha timeout <detik> — verifikasi member baru`,
    `• ${p}filterkata on/off / add|del|list <kata> — blokir kata terlarang`,
    `• ${p}whitelistlink on/off / add|del|list <domain> — batasi link`,
    `• ${p}trusted add|del|list @user — member tepercaya`,
    `• ${p}listinaktif [hari] / ${p}kickinaktif <hari> confirm — kelola member pasif`,
    `• ${p}temagc set <teks> / reset — tema/deskripsi grup`,
    `• ${p}jadwalgc set open|close HH:MM / off — jadwal harian`,
    `• ${p}rekapgrup [hari] — rekap aktivitas grup`,
    '',
    '*Catatan, info & komunitas:*',
    `• ${p}addcmd <nama> <isi> / ${p}delcmd <nama> / ${p}listcmd — perintah buatan grup`,
    `• ${p}addnote <nama> <isi> / ${p}note <nama> / ${p}delnote <nama> / ${p}listnote`,
    `• ${p}tagadmin <pesan> — tag semua admin`,
    `• ${p}ephemeral off|1d|7d|90d — pesan sementara`,
    `• ${p}pin / ${p}unpin — reply pesan untuk sematkan/lepas`,
    `• ${p}listreq / ${p}acc <nomor|all> / ${p}tolakreq <nomor|all> — permintaan bergabung`,
    `• ${p}giveaway <hadiah> | <durasi> | [pemenang] / ${p}ikut / ${p}gapeserta / ${p}gaend / ${p}gabatal`,
    `• ${p}absen [keterangan] / ${p}listabsen / ${p}resetabsen`,
    '',
    '*Sticker, media & hiburan:*',
    `• ${p}sticker / ${p}swm / ${p}toimg / ${p}tovideo (butuh ffmpeg)`,
    `• ${p}play <judul> / ${p}tiktok <link> / ${p}ai <tanya>`,
    `• ${p}qc <warna> <teks> — quote sticker`,
    `• ${p}kerangajaib ${p}cekjodoh ${p}cekhodam ${p}ramalan ${p}kapal ${p}ship`,
    `• ${p}quotes ${p}gombalan ${p}suit ${p}tebaktebakan ${p}kuis`,
    `• ${p}donatur / ${p}listdonatur / ${p}sewabot`,
    '',
    '*Buyer tools (semua member):*',
    `• ${p}calc ${p}base64 ${p}terbilang ${p}konversi ${p}zakat`,
    `• ${p}qrcode ${p}barcode ${p}worldclock ${p}readmore`,
    `• ${p}pomodoro <menit> / ${p}pomodoro off — timer fokus`,
    `• ${p}todo add|list|done|del|clear — daftar tugas pribadi`,
    '',
    '*Sambutan member:*',
    `• ${p}welcome / ${p}goodbye on/off/set <teks> — sambutan member`,
    `• ${p}setrulesgrup / ${p}rulesgrup / ${p}resetrulesgrup`,
    '',
    '*Owner bot:*',
    `• ${p}mode [public|self] / ${p}setbio <teks> / ${p}plugins — alat owner`,
    `• ${p}chinfo <link> / ${p}setch <link|off> / ${p}chfollow / ${p}chcreate <nama> — channel`,
    `• ${p}jpm <teks> / ${p}jpmtag <teks> / ${p}jpmlist / ${p}jpmstop — broadcast grup`
  ].join('\n');
}

// Daftar perintah owner, channel, JPM, dan admin untuk tombol menu Fitur Owner.
export function ownerMenuText() {
  const p = config.bot.prefix;
  return [
    `*${config.bot.name} — Fitur Owner*`,
    '',
    '_Prefix yang didukung: . * ? ! $ # /_',
    '',
    '*Owner tools:*',
    `• ${p}mode [public|self] — mode layanan bot`,
    `• ${p}setbio <teks> — ubah bio bot`,
    `• ${p}plugins — daftar plugin aktif`,
    `• ${p}topcmd [jumlah] — perintah paling sering dipakai`,
    `• ${p}errorlog [jumlah|clear] — log error bot`,
    `• ${p}carifitur <kata> — cari perintah bot`,
    `• ${p}autobio [teks|off] — bio bot otomatis`,
    `• ${p}autoread / ${p}autotyping / ${p}anticall [on|off]`,
    `• ${p}backup — backup database ke folder backups/`,
    `• ${p}owner — kontak owner`,
    '',
    '*Donasi & Sewa Bot:*',
    `• ${p}donatur / ${p}listdonatur — info dan daftar donatur`,
    `• ${p}listsewa — daftar sewa bot`,
    `• ${p}addsewa <paket|durasi> [nama] — di grup, atau ${p}addsewa <id_grup@g.us> <paket|durasi>`,
    `• ${p}delsewa — hapus sewa di grup ini atau ${p}delsewa <id_grup@g.us>`,
    `• ${p}sewamode [on|off] — hanya layani grup yang menyewa`,
    '_Paket sewa: harian, mingguan, bulanan, 3bulan, permanen (lihat !sewabot)._',
    '',
    '*Channel WhatsApp:*',
    `• ${p}chinfo <link> — info saluran (semua user)`,
    `• ${p}setch <link|off> — simpan/hapus saluran tujuan`,
    `• ${p}chfollow / ${p}chunfollow — ikuti/berhenti ikuti saluran`,
    `• ${p}chmute / ${p}chunmute — bisukan/aktifkan saluran`,
    `• ${p}chcreate <nama> — buat saluran baru`,
    `• ${p}chname [link] <nama> — ganti nama saluran`,
    `• ${p}chdesc [link] <deskripsi> — ganti deskripsi saluran`,
    '',
    '*JPM (broadcast grup):*',
    `• ${p}jpm <teks> — kirim ke semua grup (bisa reply media)`,
    `• ${p}jpmtag <teks> — kirim sambil tag semua member`,
    `• ${p}jpmlist — lihat grup dan jeda`,
    `• ${p}jpmstop — hentikan JPM yang berjalan`,
    '',
    '*Admin:*',
    `• ${p}admin — panel owner`,
    `• ${p}saldo / ${p}mutasi / ${p}stats / ${p}locks / ${p}leaderboard`,
    `• ${p}checkpayment <ref_id> / ${p}settings / ${p}broadcast confirm <pesan>`,
    `• ${p}ip — IP publik untuk whitelist payment gateway`
  ].join('\n');
}

export function welcomeText() {
  return fillTemplate(config.bot.welcome, { name: config.bot.name });
}

// Teks menu utama bergaya kartu info seperti bot premium.
export function buildMenuText({
  owner = false,
  isGroup = false,
  groupName = '',
  pushName = '',
  senderNumber = '',
  prefix: prefixOverride = config.bot.prefix,
  page = 0,
  totalPages = 1,
  instance = null
} = {}) {
  const prefix = prefixOverride;
  const ownerNumber = config.owner.numbers[0];
  const featureCount = instance?.fitur ?? Object.values(config.features).filter(Boolean).length;
  const name = truncate(pushName || 'Pengguna', 30);
  const number = senderNumber || '-';
  const labels = config.catalog?.categoryOrder?.map((key) =>
    config.catalog?.categoryLabels?.[key] || key
  ) || [];
  const categoryInfo = truncate(labels.join(', '), 50);

  const lines = [
    `*╭─〔 🛍️ ${config.bot.name.toUpperCase()} 〕*`,
    '┃',
    '┃ *╭─ 乂 B O T  I N F O*',
    `┃ └ ◦ Nama : ${config.bot.name}`,
    `┃ └ ◦ Mode : 🔓 ${config.bot.mode}`,
    `┃ └ ◦ Uptime : ${formatUptime(process.uptime())}`,
    `┃ └ ◦ Fitur : ${featureCount}`,
    `┃ └ ◦ Prefix : ${prefix}`,
    `┃ └ ◦ Owner : ${ownerNumber ? maskOwnerNumber(ownerNumber) : '-'}`,
    ...(totalPages > 1 ? [`┃ └ ◦ Halaman : ${Math.min(page + 1, totalPages)}/${totalPages}`] : []),
    '┃',
    '┃ *╭─ 乂 U S E R  I N F O*',
    `┃ └ ◦ Nama : ${name}`,
    `┃ └ ◦ Status Owner : ${owner ? '✅' : '❌'}`,
    `┃ └ ◦ Nomor : ${number}`,
    `┃ └ ◦ Chat : ${isGroup ? `👥 Grup${groupName ? ` — ${truncate(groupName, 20)}` : ''}` : '👤 Privat'}`,
    '┃',
    ...(instance
      ? [
          '┃ *╭─ 乂 B O T  I N S T A N C E*',
          `┃ └ ◦ Nomor Bot : ${instance.number}`,
          `┃ └ ◦ Status : ${instance.status} • sisa ${instance.days} hari`,
          `┃ └ ◦ Store add-on : ${instance.active ? '✅ aktif' : '❌ nonaktif'}`,
          `┃ └ ◦ Masa aktif : ${instance.expiresAt} WIB`,
          '┃',
          '┃ *╭─ 乂 P E R I N T A H*',
          `┃ ◦ Perintah toko: ${prefix}store, ${prefix}checkout <id> [jumlah], ${prefix}stok`,
          `┃ ◦ Perintah pemilik: ${prefix}tambahproduk, ${prefix}editproduk, ${prefix}hapusproduk, ${prefix}setkategori, ${prefix}setgambar, ${prefix}daftarproduk, ${prefix}orderlist, ${prefix}orderdone, ${prefix}orderbatal, ${prefix}jadibotkey`,
          `┃ ◦ Perintah info: ${prefix}bantuan`,
          '┃'
        ]
      : []),
    '┃ *╭─ 乂 K A T E G O R I*',
    `┃ └ ◦ 🗂️ Kategori : ${categoryInfo || '-'}`,
    `┃ └ ◦ 🛒 Katalog — ketik ${prefix}katalog`,
    `┃ └ ◦ ⭐ Favorit — ketik ${prefix}favorit`,
    `┃ └ ◦ 💳 Top Up — ketik ${prefix}topup`,
    `┃ └ ◦ 📜 Riwayat — ketik ${prefix}riwayat`,
    '┃',
    '┃ *╭─ 乂 G R U P  M E N U*',
    '┃ ◦ Prefix : . * ? ! $ #',
    '┃ ◦ 🛡️ Admin — .kick .add .promote .open .close',
    '┃ ◦ 📢 Tag — .tagall .hidetag .tagadmin',
    '┃ ◦ ⚙️ Jaga — .antilink .slowmode .mute .antidelete',
    '┃ ◦ 🛡️ Keamanan — .antivirtex .antiraid .captcha .filterkata .trusted',
    '┃ ◦ 🎨 Media — .sticker .swm .play .tiktok .ai .suit .kuis',
    '┃ ◦ 👋 Sambut — .welcome .goodbye .rulesgrup',
    '┃ ◦ 📝 Lain — .note .giveaway .absen .addcmd .pin',
    '┃ ◦ 📢 Channel — .chinfo .setch .chfollow .chcreate',
    '┃ ◦ 📣 JPM — .jpm .jpmtag .jpmlist .jpmstop',
    '┃ ◦ ⚙️ Owner — .mode .setbio .plugins',
    '┃ ◦ 🛠️ Tools — .calc .base64 .terbilang .qrcode .todo .pomodoro',
    '┃ ◦ ℹ️ Info — .groupinfo .listadmin .linkgc',
    '┃',
    `*╰─〔 ${prefix}menu • ${config.bot.name} 〕*`
  ];

  return lines.join('\n');
}
