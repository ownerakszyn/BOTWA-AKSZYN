import { createRequire } from "module";
import te from "../../compat/lib/error.js";

// Library asli bergaya CommonJS (.cjs), dimuat saat dipakai pertama kali saja
const require = createRequire(import.meta.url);
let _lib = null;
const lib = () => (_lib ??= require("../../scraper/mlbbstalk.cjs"));

const pluginConfig = {
  name: "mlbbstalk",
  alias: ["stalkmlbb", "mlbbcard", "mlbbprofile", "profilml"],
  category: "stalker",
  description: "Stalk akun Mobile Legends lengkap: profil, rank, statistik, hero, dan kartu poster skin",
  usage: ".mlbbstalk <roleId> <zoneId> [-card]",
  example: ".mlbbstalk 8961254 2201",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 15,
  energi: 3,
  isEnabled: true,
};

const num = (v) => (Number.isFinite(Number(v)) ? Number(v).toLocaleString("id-ID") : "-");
const val = (v, d = "-") => (v === undefined || v === null || v === "" ? d : v);

function buildCaption(data) {
  const p = data.profile || data.stats?.profile || {};
  const s = data.stats || {};
  const L = [];

  L.push(`🎮 *MOBILE LEGENDS STALK*`);
  L.push("");
  L.push(`👤 *Nickname:* ${val(p.name)}`);
  L.push(`🆔 *Role ID:* ${data.roleId} (${data.zoneId})`);
  L.push(`📈 *Level:* ${val(p.level)}`);
  if (p.signature) L.push(`💬 *Bio:* ${p.signature}`);
  if (p.squad?.name || p.squad?.tag) {
    L.push(`🛡️ *Squad:* ${[p.squad.tag && `[${p.squad.tag}]`, p.squad.name].filter(Boolean).join(" ")}`);
  }
  if (p.countryCode) L.push(`🌍 *Negara:* ${p.countryCode}`);
  L.push("");

  L.push(`🏆 *Rank:* ${val(p.rank?.fullName)}`);
  if (p.highestRank?.fullName) L.push(`⭐ *Rank Tertinggi:* ${p.highestRank.fullName}`);
  if (p.collection?.tier) {
    const t = p.collection.tier;
    L.push(`💎 *Collector:* ${[t.nameId || t.name, t.division].filter(Boolean).join(" ")} (Lv ${p.collection.level})`);
  }
  L.push("");

  L.push(`⚔️ *Statistik Karier*`);
  L.push(`• Total Match: ${num(s.totalMatches ?? p.totalMatches)}`);
  if (s.totalMatches !== undefined) {
    L.push(`• Menang/Kalah: ${num(s.wins)} / ${num(s.losses)} (${s.winRate}%)`);
    L.push(`• MVP: ${num(s.mvp)}`);
    if (s.avg?.kda) L.push(`• Rata-rata KDA: ${s.avg.kda}`);
    const k = s.kills || {};
    if (k.penta || k.quadra || k.triple) {
      L.push(`• Penta ${num(k.penta)} | Quadra ${num(k.quadra)} | Triple ${num(k.triple)}`);
    }
  }
  L.push(`• Hero: ${val(p.heroCount)}  |  Skin: ${val(p.skinCount)}`);
  L.push(`• Like: ${num(p.likes)}  |  Follower: ${num(p.followers)}`);

  if (Array.isArray(s.modeList) && s.modeList.length) {
    L.push("");
    L.push(`🎯 *Per Mode*`);
    for (const mo of s.modeList.slice(0, 5)) {
      L.push(`• ${mo.name}: ${num(mo.matches)} match, WR ${mo.winRate}%`);
    }
  }

  const heroes = (s.heroes || []).filter((h) => h.matches > 0).sort((a, b) => b.matches - a.matches).slice(0, 5);
  if (heroes.length) {
    L.push("");
    L.push(`🦸 *Top Hero*`);
    heroes.forEach((h, i) => {
      L.push(`${i + 1}. ${h.heroName || h.name || `Hero #${h.heroId}`} — ${num(h.matches)} match, WR ${h.winRate}%`);
    });
  }

  if (p.accountAge?.text || p.registeredAtWib) {
    L.push("");
    L.push(`📅 *Umur Akun:* ${val(p.accountAge?.text)}${p.registeredAtWib ? ` (sejak ${p.registeredAtWib})` : ""}`);
  }
  if (p.lastLoginAtWib) L.push(`🕒 *Login Terakhir:* ${p.lastLoginAtWib}`);

  return L.join("\n");
}

async function handler(m, { sock, text }) {
  const raw = String(text || "").trim();
  const noCard = /(^|\s)-(nocard|text)(\s|$)/i.test(raw);
  const target = raw.replace(/(^|\s)-(card|nocard|text)(?=\s|$)/gi, " ").trim();

  if (!target) {
    return m.reply(
      `🎮 *MLBB STALK*\n\n` +
      `Masukkan Role ID dan Zone ID.\n\n` +
      `Contoh:\n` +
      `• \`${m.prefix}${m.command} 8961254 2201\`\n` +
      `• \`${m.prefix}${m.command} 8961254 (2201)\`\n\n` +
      `Tambah \`-text\` untuk hasil teks saja (lebih cepat, tanpa kartu poster).`
    );
  }

  let ids;
  try {
    ids = lib().parseTarget(target);
  } catch {
    return m.reply(
      `❌ Format salah.\nGunakan: \`${m.prefix}${m.command} <roleId> <zoneId>\`\nContoh: \`${m.prefix}${m.command} 8961254 2201\``
    );
  }

  await m.react("🕕");

  try {
    const { stalk, stalkWithCard } = lib();
    const opts = { save: false, returnBuffer: true };
    const data = noCard
      ? await stalk(ids.roleId, ids.zoneId)
      : await stalkWithCard(ids.roleId, ids.zoneId, opts);

    if (!data?.found) {
      await m.react("❌");
      return m.reply(
        data?.message ||
          `Akun MLBB ${ids.roleId} (${ids.zoneId}) tidak ditemukan. Pastikan Role ID dan Zone ID benar.`
      );
    }

    const caption = buildCaption(data);
    const png = data.poster?.buffer;

    await m.react("✅");
    if (png && png.length) {
      return sock.sendMessage(m.chat, { image: png, caption }, { quoted: m });
    }
    const avatar = data.profile?.avatarUrl;
    if (avatar) {
      try {
        return await sock.sendMessage(m.chat, { image: { url: avatar }, caption }, { quoted: m });
      } catch {}
    }
    return m.reply(caption);
  } catch (error) {
    console.error("[MLBBStalk Error]", error);
    await m.react("☢");
    if (error?.code === "ACCOUNT_NOT_FOUND") return m.reply(error.message);
    return m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };