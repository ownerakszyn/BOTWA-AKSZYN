import moment from "../../compat/vendor/moment-timezone.js";

const pluginConfig = {
  name: "clearcrm",
  alias: ["cleancrm", "bersihcrm", "crmclean", "crmstatus"],
  category: "owner",
  description: "Cek dan bersihkan penyimpanan pesan CRM (crmstore)",
  usage: ".clearcrm [status | old <jam> | all]",
  example: ".clearcrm | .clearcrm old 3 | .clearcrm all",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 3,
  energi: 0,
  isEnabled: true,
};

const fmtBytes = (n) => {
  n = Number(n) || 0;
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
};

const fmtTime = (ts) => (ts ? moment.unix(ts).tz("Asia/Makassar").format("DD/MM HH:mm:ss") : "-");

function statusText(store) {
  const s = store.summary();
  const pct = s.maxBytes ? ((s.memBytes / s.maxBytes) * 100).toFixed(1) : "0";
  return (
    `🗂️ *ᴄʀᴍsᴛᴏʀᴇ*\n\n` +
    `> Pesan : *${s.messages}*\n` +
    `> Node  : *${s.nodes}*\n` +
    `> Ukuran: *${fmtBytes(s.memBytes)}* / ${fmtBytes(s.maxBytes)} (${pct}%)\n` +
    `> File DB: *${fmtBytes(s.dbBytes)}*\n` +
    `> Tertua : ${fmtTime(s.oldest)}\n` +
    `> Terbaru: ${fmtTime(s.newest)}\n` +
    `> Simpan : ${s.retentionHours} jam (otomatis)`
  );
}

async function handler(m, { text }) {
  const store = global.crmstore;

  if (!store?.summary || !store?.purge) {
    return m.reply("❌ crmstore belum aktif atau versinya belum mendukung .clearcrm (pasang bot-crmstore.js terbaru).");
  }

  const args = String(text || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const sub = args[0] || "status";

  if (sub === "status" || sub === "cek") {
    return m.reply(
      statusText(store) +
        `\n\n*Perintah:*\n` +
        `> \`${m.prefix}clearcrm old <jam>\` hapus pesan lebih tua dari N jam\n` +
        `> \`${m.prefix}clearcrm all\` hapus semuanya`,
    );
  }

  if (sub === "old" || sub === "lama") {
    const hours = args[1] === undefined ? 6 : Number(args[1]);

    if (!Number.isFinite(hours) || hours < 0) {
      return m.reply(`❌ Jumlah jam tidak valid.\n\nContoh: \`${m.prefix}clearcrm old 3\``);
    }

    const before = store.summary();
    const removed = store.pruneOlderThan(hours);
    try { store.flush(); } catch {}
    const after = store.summary();

    return m.reply(
      `✅ *ʙᴇʀsɪʜ*\n\n` +
        `> Dihapus: *${removed}* pesan (lebih tua dari ${hours} jam)\n` +
        `> Sisa   : *${after.messages}* pesan\n` +
        `> Ukuran : ${fmtBytes(before.memBytes)} → *${fmtBytes(after.memBytes)}*`,
    );
  }

  if (sub === "all" || sub === "semua" || sub === "purge") {
    const before = store.summary();
    const ok = store.purge("manual");

    if (!ok) return m.reply("❌ Gagal mengosongkan crmstore.");

    return m.reply(
      `✅ *ʙᴇʀsɪʜ*\n\n` +
        `> Semua dihapus: *${before.messages}* pesan, *${before.nodes}* node\n` +
        `> Ukuran: ${fmtBytes(before.memBytes)} → *0 B*\n\n` +
        `_Pesan sebelumnya tidak bisa lagi dibaca lewat .crm / .rvo._`,
    );
  }

  return m.reply(
    `❌ Perintah tidak dikenal.\n\n` +
      `> \`${m.prefix}clearcrm\` lihat status\n` +
      `> \`${m.prefix}clearcrm old <jam>\` hapus yang lebih tua dari N jam\n` +
      `> \`${m.prefix}clearcrm all\` hapus semuanya`,
  );
}

export { pluginConfig as config, handler };
