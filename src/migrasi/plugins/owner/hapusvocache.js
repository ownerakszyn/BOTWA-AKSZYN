import { deleteVoCache, clearVoCache } from "../../compat/lib/vocache.js";

const pluginConfig = {
  name: "hapusvocache",
  alias: ["delvocache", "clearvocache", "hapusvo"],
  category: "owner",
  description: "Hapus cache view once (VO)",
  usage: ".hapusvocache (reply pesan VO) atau .hapusvocache all",
  example: ".hapusvocache all",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 3,
  energi: 0,
  isEnabled: true,
};

const mb = (n) => (n / 1024 / 1024).toFixed(2) + " MB";

async function handler(m) {
  const arg = (m.args?.[0] || "").toLowerCase();
  const quotedId = m.quoted?.id || m.quoted?.key?.id;

  if (arg === "all" || arg === "semua") {
    const r = clearVoCache();
    return m.reply(`🗑️ *ᴠᴏ ᴄᴀᴄʜᴇ ᴅɪʜᴀᴘᴜs*\n\n> File: ${r.count}\n> Ruang dibebaskan: ${mb(r.size)}`);
  }

  if (quotedId) {
    return deleteVoCache(quotedId)
      ? m.reply("🗑️ Cache VO pesan ini sudah dihapus.")
      : m.reply("❌ Pesan ini tidak ada di cache VO.");
  }

  return m.reply(
    "⚠️ Reply pesan VO untuk hapus satu, atau ketik `.hapusvocache all` untuk hapus semua.",
  );
}

export { pluginConfig as config, handler };
