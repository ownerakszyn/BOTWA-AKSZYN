import te from "../../compat/lib/error.js";
import axios from "../../compat/vendor/axios.js";

const pluginConfig = {
  name: "fakeff",
  alias: [],
  category: "canvas",
  description: "Bikin gambar banner Fake FF (Solo)",
  usage: ".fakeff <teks>|[template 1-20]",
  example: ".fakeff Bot|2",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 2,
  isEnabled: true,
};

const API_URL = "https://api.bot.invalid/maker/fakeff";
const MAX_TEMPLATE = 20;
const MAX_NAME = 20;

async function handler(m, { sock }) {
  const input = m.text?.trim();
  if (!input) {
    return m.reply(`⚠️ Harap masukkan teksnya!\nContoh: \`${m.prefix}${m.command} Bot|2\``);
  }

  const [rawText, tplRaw] = input.split("|");
  const text = (rawText || "").trim();
  if (!text) {
    return m.reply(`⚠️ Harap masukkan teksnya!`);
  }
  if ([...text].length > MAX_NAME) {
    return m.reply(`⚠️ Nama maksimal ${MAX_NAME} karakter.`);
  }

  // template: angka 1-20, atau kosong / rand = acak
  let template = "random";
  const pick = (tplRaw || "").trim().toLowerCase();
  if (pick && pick !== "rand" && pick !== "random") {
    const n = parseInt(pick, 10);
    if (isNaN(n) || n < 1 || n > MAX_TEMPLATE) {
      return m.reply(`⚠️ Template harus angka 1-${MAX_TEMPLATE} atau \`rand\`.`);
    }
    template = String(n);
  }

  await m.react("🕕");

  try {
    // format=png -> API langsung membalas file gambar (tanpa base64 JSON)
    const res = await axios.get(API_URL, {
      params: { name: text, template, format: "png" },
      headers: { "User-Agent": "Mozilla/5.0 (compatible; RaidenBot/1.0)" },
      responseType: "arraybuffer",
      timeout: 60000,
      validateStatus: () => true,
    });

    const type = String(res.headers["content-type"] || "");
    if (res.status !== 200 || !type.startsWith("image/")) {
      let msg = `HTTP ${res.status}`;
      try { msg = JSON.parse(Buffer.from(res.data).toString("utf8")).error || msg; } catch {}
      throw new Error(msg);
    }

    await sock.sendMessage(m.chat, { image: Buffer.from(res.data), caption: "🎮 *Fake FF*" }, { quoted: m });
    await m.react("✅");
  } catch (err) {
    console.error("[fakeff]", err.message);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };