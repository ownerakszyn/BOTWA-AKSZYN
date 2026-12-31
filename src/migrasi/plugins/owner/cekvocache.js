import { getVoCacheStats, hasVoCache } from "../../compat/lib/vocache.js";

const pluginConfig = {
  name: "cekvocache",
  alias: ["vocache", "cekvo"],
  category: "owner",
  description: "Cek status cache view once (VO)",
  usage: ".cekvocache (reply pesan VO untuk cek pesan itu)",
  example: ".cekvocache",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 3,
  energi: 0,
  isEnabled: true,
};

const mb = (n) => (n / 1024 / 1024).toFixed(2) + " MB";
const ago = (t) => {
  if (!t) return "-";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s} dtk lalu`;
  if (s < 3600) return `${Math.floor(s / 60)} mnt lalu`;
  return `${Math.floor(s / 3600)} jam ${Math.floor((s % 3600) / 60)} mnt lalu`;
};
const left = (t) => {
  const s = Math.max(0, Math.round((t - Date.now()) / 1000));
  return `${Math.floor(s / 3600)} jam ${Math.floor((s % 3600) / 60)} mnt`;
};

async function handler(m, { sock }) {
  const quotedId = m.quoted?.id || m.quoted?.key?.id;

  if (quotedId) {
    const c = hasVoCache(quotedId);
    if (!c) {
      return m.reply(
        "❌ *VO tidak ada di cache*\n\n> Pesan ini tidak tersimpan (bukan view once, masuk sebelum bot ready, terlalu besar, sudah kedaluwarsa, atau gagal diunduh).",
      );
    }
    return m.reply(
      `✅ *VO ada di cache*\n\n` +
        `> Tipe: ${c.mediaType || "?"}${c.ptt ? " (vn)" : ""}\n` +
        `> Ukuran: ${mb(c.size)}\n` +
        `> Disimpan: ${ago(c.savedAt)}\n` +
        `> Hangus dalam: ${left(c.expiresAt)}`,
    );
  }

  const s = getVoCacheStats();
  const types = Object.entries(s.byType).map(([k, v]) => `${k}: ${v}`).join(", ") || "-";
  const bound = sock?.__voCacheBound ? "aktif ✅" : "tidak aktif ❌";
  return m.reply(
    `📦 *ᴠᴏ ᴄᴀᴄʜᴇ*\n\n` +
      `> Status: ${bound}\n` +
      `> Jumlah file: ${s.count}\n` +
      `> Tipe: ${types}\n` +
      `> Total: ${mb(s.size)} / ${mb(s.maxTotal)}\n` +
      `> Tertua: ${ago(s.oldest)}\n` +
      `> Terbaru: ${ago(s.newest)}\n` +
      `> TTL: ${s.ttlMs / 3600000} jam · maks/file ${mb(s.maxFile)}\n\n` +
      `_Reply pesan VO lalu ketik .cekvocache untuk cek pesan tertentu._`,
  );
}

export { pluginConfig as config, handler };
