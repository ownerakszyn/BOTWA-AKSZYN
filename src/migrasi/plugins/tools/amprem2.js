import axios from "../../compat/vendor/axios.js";

const API_BASE_URL = process.env.AMPREM2_API_BASE_URL || "https://api.bot.invalid/tools/ampremv3";

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function apiGet(params) {
  const response = await axios.get(API_BASE_URL, {
    params,
    timeout: 45_000,
    validateStatus: () => true,
  });
  const data = response.data || {};
  if (response.status < 200 || response.status >= 300 || data.status === false) {
    throw new Error(data.error || data.message || data.result?.message || `API mengembalikan HTTP ${response.status}`);
  }
  return data;
}

const pluginConfig = {
  name: "amprem2",
  alias: ["alightpremium2", "am-prem2"],
  category: "tools",
  description: "Aktivasi premium (Alight Motion) sekali langkah lewat Cloud API ampremv3",
  usage: ".amprem2 <email>",
  example: ".amprem2 user@example.com",
  isOwner: false,
  isPremium: true,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 0,
  isEnabled: true,
};

async function handler(m) {
  const email = m.text?.trim();

  if (!email) {
    return m.reply(
      `✨ *ALIGHT MOTION PREMIUM (v3)*\n\n` +
        `Format:\n> ${m.prefix}amprem2 <email>\n\n` +
        `Contoh:\n> ${m.prefix}amprem2 user@example.com\n\n` +
        `(Satu langkah saja, tidak perlu link verifikasi.)`,
    );
  }

  if (!validEmail(email)) return m.reply("❌ Format email tidak valid.");

  await m.react("⏳");
  try {
    const data = await apiGet({ action: "send", email });
    const result = data.result || {};

    await m.react("✅");
    return m.reply(
      `✅ *AMPREM2 BERHASIL*\n\n` +
        `📧 Email       : *${email}*\n` +
        `📦 Plan        : *${result.planName || "-"}*\n` +
        `📌 Status      : *${result.membershipStatus || "-"}*\n` +
        `📅 Berlaku s/d : *${result.validUntil || "-"}*\n` +
        `💬 Pesan       : ${result.message || "-"}\n` +
        (data.creator ? `\n_via ${data.creator}_` : ""),
    );
  } catch (error) {
    await m.react("❌");
    return m.reply(`❌ *AMPREM2 GAGAL*\n\n> ${error.message || "Terjadi kesalahan pada API."}`);
  }
}

export { pluginConfig as config, handler };