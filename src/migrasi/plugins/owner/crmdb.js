const pluginConfig = {
  name: "crmdb",
  alias: ["hapuscrmdb", "delcrmdb", "crmdbstatus"],
  category: "owner",
  description: "Cek, kecilkan, dan hapus crmdb (otomatis berdasarkan batas ukuran)",
  usage: ".crmdb [status | hapus | limit <MB> | auto on/off]",
  example: ".crmdb | .crmdb limit 20 | .crmdb auto on | .crmdb hapus",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 3,
  energi: 0,
  isEnabled: true,
};

const fmt = (n) => {
  n = Number(n) || 0;
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
};

function status(store) {
  const cfg = store.getAutoCfg();
  const size = store.dbFileBytes();
  const pct = ((size / (cfg.maxMB * 1048576)) * 100).toFixed(0);
  return (
    `🗄️ *ᴄʀᴍᴅʙ*\n\n` +
    `> Ukuran file : *${fmt(size)}*\n` +
    `> Batas hapus : *${cfg.maxMB} MB* (${pct}%)\n` +
    `> Auto        : *${cfg.auto ? "ON" : "OFF"}* (cek tiap 5 menit)\n\n` +
    `*Perintah:*\n` +
    `> \`.crmdb limit <MB>\` atur batas ukuran\n` +
    `> \`.crmdb auto on/off\` nyalakan/matikan auto\n` +
    `> \`.crmdb hapus\` hapus sekarang (abaikan batas)`
  );
}

async function handler(m, { text }) {
  const store = global.crmstore;
  if (!store?.autoClean) {
    return m.reply("❌ crmstore belum mendukung .crmdb (pasang bot-crmstore.js & bot-sqlite-store.js terbaru).");
  }

  const args = String(text || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const sub = args[0] || "status";

  if (sub === "status" || sub === "cek") return m.reply(status(store));

  if (sub === "limit" || sub === "batas") {
    const mb = Number(args[1]);
    if (!Number.isFinite(mb) || mb < 1 || mb > 2000) {
      return m.reply(`❌ Masukkan angka 1-2000 (MB).\n\nContoh: \`${m.prefix}crmdb limit 20\``);
    }
    store.setAutoCfg({ maxMB: Math.round(mb) });
    return m.reply(`✅ crmdb otomatis dihapus kalau ukurannya lewat *${Math.round(mb)} MB*.`);
  }

  if (sub === "auto") {
    if (!["on", "off"].includes(args[1])) return m.reply(`❌ Pakai: \`${m.prefix}crmdb auto on\` atau \`off\``);
    store.setAutoCfg({ auto: args[1] === "on" });
    return m.reply(`✅ Auto-hapus crmdb: *${args[1].toUpperCase()}*`);
  }

  if (sub === "hapus" || sub === "clear" || sub === "all") {
    const r = store.autoClean(true);
    return m.reply(
      `✅ *ʙᴇʀsɪʜ*\n\n> Ukuran: ${fmt(r.before)} → *${fmt(r.after)}*\n\n` +
        `_Pesan lama tidak bisa dibaca lagi lewat .crm / .rvo._`,
    );
  }

  return m.reply(status(store));
}

export { pluginConfig as config, handler };
