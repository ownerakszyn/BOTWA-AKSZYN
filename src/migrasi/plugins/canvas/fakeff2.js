import te from "../../compat/lib/error.js";
import axios from "../../compat/vendor/axios.js";

const pluginConfig = {
  name: "fakeff2",
  alias: [],
  category: "canvas",
  description: "Bikin gambar banner Fake FF (Solo 2)",
  usage: ".fakeff2 <teks>|[lobby 1-30]",
  example: ".fakeff2 Bot|2",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 2,
  isEnabled: true,
};

const API_URL = "https://api.theresav.eu/api/maker/fake/ff";
const MAX_LOBBY = 30;

// Ambil gambar dari respons API: bisa langsung file gambar, atau JSON berisi url / base64
async function toImageBuffer(res) {
  const type = String(res.headers["content-type"] || "");
  if (type.startsWith("image/")) return Buffer.from(res.data);

  const json = JSON.parse(Buffer.from(res.data).toString("utf8"));
  const val =
    json.result?.url || json.result?.image || json.result ||
    json.data?.url || json.data?.image || json.data ||
    json.url || json.image;
  if (typeof val !== "string") throw new Error(json.message || json.error || "Respons API tidak berisi gambar");

  if (val.startsWith("data:")) return Buffer.from(val.split(",")[1], "base64");
  if (/^https?:\/\//i.test(val)) {
    return Buffer.from((await axios.get(val, { responseType: "arraybuffer", timeout: 30000 })).data);
  }
  return Buffer.from(val, "base64");
}

async function handler(m, { sock }) {
  const input = m.text?.trim();
  if (!input) {
    return m.reply(`⚠️ Harap masukkan teksnya!\nContoh: \`${m.prefix}${m.command} Bot|2\``);
  }

  const [rawText, lobbyRaw] = input.split("|");
  const text = (rawText || "").trim();
  if (!text) {
    return m.reply(`⚠️ Harap masukkan teksnya!`);
  }

  // lobby: angka 1-30, kosong / rand = acak
  let lobby = Math.floor(Math.random() * MAX_LOBBY) + 1;
  const pick = (lobbyRaw || "").trim().toLowerCase();
  if (pick && pick !== "rand" && pick !== "random") {
    const n = parseInt(pick, 10);
    if (isNaN(n) || n < 1 || n > MAX_LOBBY) {
      return m.reply(`⚠️ Lobby harus angka 1-${MAX_LOBBY} atau \`rand\`.`);
    }
    lobby = n;
  }

  await m.react("🕕");

  try {
    const res = await axios.get(API_URL, {
      params: { username: text, lobby },
      responseType: "arraybuffer",
      timeout: 30000,
    });
    const buffer = await toImageBuffer(res);

    await sock.sendMessage(m.chat, { image: buffer, caption: "🎮 *Fake FF 2*" }, { quoted: m });
    await m.react("✅");
  } catch (err) {
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };