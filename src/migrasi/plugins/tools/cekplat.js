import te from "../../compat/lib/error.js";
import { f } from "../../compat/lib/http.js";

const pluginConfig = {
  name: "cekplat",
  alias: ["plat", "cekplatnomor", "platnomor"],
  category: "tools",
  description: "Cek informasi plat nomor kendaraan (wilayah & info umum)",
  usage: ".cekplat <plat>",
  example: ".cekplat DD 1234 AB",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};

const API = "https://api.bot.invalid/tools/cekplat";

// Data identitas pribadi pemilik kendaraan sengaja tidak ditampilkan
const PRIVATE_KEY = /(pemilik|owner|nik|alamat|address|telp|phone|hp|nama_?pemilik|email|ktp|no_?rangka|no_?mesin|rangka|mesin)/i;

const label = (k) =>
  String(k).replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^\w/, (c) => c.toUpperCase());

function flatten(o, out = [], prefix = "", depth = 0) {
  if (o == null || depth > 3) return out;
  if (Array.isArray(o)) {
    o.forEach((v, i) => flatten(v, out, o.length > 1 ? `${prefix} ${i + 1}`.trim() : prefix, depth + 1));
  } else if (typeof o === "object") {
    for (const [k, v] of Object.entries(o)) {
      if (PRIVATE_KEY.test(k)) continue;
      if (v && typeof v === "object") flatten(v, out, label(k), depth + 1);
      else if (v !== "" && v != null) out.push([prefix ? `${prefix} ${label(k)}` : label(k), String(v)]);
    }
  } else if (String(o).trim()) {
    out.push([prefix || "Info", String(o)]);
  }
  return out;
}

async function handler(m) {
  const plat = (m.text || m.fullArgs || "").trim().toUpperCase().replace(/\s+/g, " ");

  if (!plat) {
    return m.reply(
      `🚗 *ᴄᴇᴋ ᴘʟᴀᴛ ɴᴏᴍᴏʀ*\n\n> Contoh:\n\`${m.prefix}${m.command} DD 1234 AB\``,
    );
  }

  if (!/^[A-Z]{1,2}\s?\d{1,4}\s?[A-Z]{0,3}$/.test(plat)) {
    return m.reply("❌ Format plat tidak valid. Contoh: DD 1234 AB");
  }

  await m.react("🕕");

  try {
    const data = await f(`${API}?plat=${encodeURIComponent(plat)}`);
    const rows = flatten(data?.result ?? data?.data ?? null);

    if (!data || data.status === false || !rows.length) {
      await m.react("❌");
      return m.reply(`❌ Data untuk plat *${plat}* tidak ditemukan.`);
    }

    const text =
      `🚗 *ᴄᴇᴋ ᴘʟᴀᴛ ɴᴏᴍᴏʀ*\n\n🔖 Plat: *${plat}*\n\n` +
      rows.slice(0, 25).map(([k, v]) => `• ${k}: *${v}*`).join("\n");
    await m.reply(text);
    await m.react("✅");
  } catch (err) {
    console.error("[CekPlat] Error:", err.message);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
