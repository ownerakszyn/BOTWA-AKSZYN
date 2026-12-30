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
      await ctx.sendText(groupMenuText());
      return true;
    }

    if (id === 'menu:ownerhelp') {
      await ctx.sendText(ownerMenuText());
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

// Samarkan nomor owner di menu (mis. 6281••••890) kecuali config.menu.showOwnerNumber=true.
export function maskOwnerNumber(number = '') {
  const text = String(number || '');
  if (!config.menu.showOwnerNumber && text.length > 7) {
    return `${text.slice(0, 4)}••••${text.slice(-3)}`;
  }
  return text;
}

/**
 * Susun section menu utama dari config.menu.sections. Baris Admin ditambah untuk owner.
 * Total baris selalu <= 10 agar list tidak terpotong.
 */
export function buildMenuSections({ owner = false, isGroup = false } = {}) {
  const maxRows = 10;
  const sections = (config.menu.sections || []).map((section) => ({
    title: truncate(section.title || 'Menu', 24),
    rows: (section.rows || [])
      .filter((row) => row && row.id && row.title && (!row.ownerOnly || owner))
      .map((row) => ({
        id: row.id,
        title: truncate(row.title, 24),
        description: truncate(row.description || '', 72)
      }))
  }));

  // Menu fitur grup, channel, JPM, dan owner tools tampil di chat pribadi maupun grup.
  const groupRow = {
    id: 'menu:grouphelp',
    title: 'Menu Grup & Fitur',
    description: 'Perintah grup, channel, JPM, owner tools'
  };
  const bantuanSection = sections.find((section) => /bantuan/i.test(section.title));
  if (bantuanSection) bantuanSection.rows.push(groupRow);
  else sections.push({ title: 'Grup & Fitur', rows: [groupRow] });

  if (owner) {
    const adminRow = { id: 'admin:open', title: 'Admin', description: 'Panel owner: saldo, statistik, locks' };
    const target = sections.find((section) => /bantuan/i.test(section.title)) || sections[sections.length - 1];
    if (target) {
      if (!target.rows.some((row) => row.id === 'menu:ownerhelp')) {
        target.rows.push({ id: 'menu:ownerhelp', title: 'Fitur Owner', description: 'Channel, JPM, mode, bio, plugin' });
      }
      target.rows.push(adminRow);
    } else {
      sections.push({ title: 'Bantuan', rows: [{ id: 'menu:ownerhelp', title: 'Fitur Owner', description: 'Channel, JPM, mode, bio, plugin' }, adminRow] });
    }
  }

  let total = 0;
  const limited = [];
  for (const section of sections) {
    if (total >= maxRows) break;
    const rows = section.rows.slice(0, maxRows - total);
    if (!rows.length) continue;
    limited.push({ title: section.title, rows });
    total += rows.length;
  }
  return limited;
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
export function buildMenuText({ owner = false, isGroup = false, groupName = '', pushName = '', senderNumber = '' } = {}) {
  const prefix = config.bot.prefix;
  const ownerNumber = config.owner.numbers[0];
  const featureCount = Object.values(config.features).filter(Boolean).length;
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
    '┃',
    '┃ *╭─ 乂 U S E R  I N F O*',
    `┃ └ ◦ Nama : ${name}`,
    `┃ └ ◦ Status Owner : ${owner ? '✅' : '❌'}`,
    `┃ └ ◦ Nomor : ${number}`,
    `┃ └ ◦ Chat : ${isGroup ? `👥 Grup${groupName ? ` — ${truncate(groupName, 20)}` : ''}` : '👤 Privat'}`,
    '┃',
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
