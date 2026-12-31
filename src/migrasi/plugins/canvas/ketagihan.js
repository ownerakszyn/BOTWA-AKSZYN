import axios from "../../compat/vendor/axios.js";
import te from "../../compat/lib/error.js";

const API_URL = "https://api.bot.invalid/maker/ketagihan";
const MAX_TITLE = 60;
const MAX_DESC = 300;
const REQUEST_TIMEOUT = 60000;

const pluginConfig = {
  name: "ketagihan",
  alias: ["ketagihanmaker", "addicted"],
  category: "canvas",
  description: "Buat gambar Ketagihan dari judul dan deskripsi",
  usage: ".ketagihan <judul>|<deskripsi>",
  example: ".ketagihan LEMAN KETAGIHAN NYOLI|AH BABY, KATA LEMAN YANG LAGI NYOLI",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 8,
  energi: 2,
  isEnabled: true,
};

function usage(prefix, command) {
  return (
    `*ᴋᴇᴛᴀɢɪʜᴀɴ*\n\n` +
    `> Buat gambar dari judul dan deskripsi\n\n` +
    `\`${prefix}${command} <judul>|<deskripsi>\`\n\n` +
    `> Pisahkan judul dan deskripsi dengan tanda *|*\n` +
    `> Judul maks ${MAX_TITLE} karakter, deskripsi maks ${MAX_DESC} karakter\n\n` +
    `Contoh: \`${prefix}${command} LEMAN KETAGIHAN NYOLI|AH BABY, KATA LEMAN YANG LAGI NYOLI\``
  );
}

async function handler(m, { sock }) {
  const input = String(m.text || m.args?.join(" ") || "").trim();
  const [rawTitle, ...rest] = input.split("|");
  const title = (rawTitle || "").trim();
  const description = rest.join("|").trim();

  if (!title || !description) return m.reply(usage(m.prefix, m.command));
  if ([...title].length > MAX_TITLE) return m.reply(`> Judul maksimal ${MAX_TITLE} karakter.`);
  if ([...description].length > MAX_DESC) return m.reply(`> Deskripsi maksimal ${MAX_DESC} karakter.`);

  m.react("🕕");

  try {
    // Contoh curl memakai "Format" (huruf F besar), jadi dikirim dua-duanya
    // supaya aman kalau endpoint ini case-sensitive.
    const res = await axios.get(API_URL, {
      params: { title, description, Format: "png", format: "png" },
      responseType: "arraybuffer",
      timeout: REQUEST_TIMEOUT,
      validateStatus: () => true,
    });

    const type = String(res.headers?.["content-type"] || "");
    const buf = Buffer.from(res.data);

    if (res.status !== 200 || !type.startsWith("image/") || buf.length < 100) {
      let reason = "";
      try {
        const body = JSON.parse(buf.toString("utf8"));
        reason = body?.error || body?.message || "";
      } catch {}

      m.react("✘");
      if (res.status === 401 || res.status === 403) {
        return m.reply(`> Permintaan ditolak oleh Cloud API. Coba lagi nanti.`);
      }
      if (res.status === 429) {
        return m.reply(`> Cloud API sedang kena batas. Coba lagi nanti.`);
      }
      if (res.status === 400) {
        return m.reply(`> Input tidak valid${reason ? `: ${reason}` : "."}`);
      }
      console.error("[Ketagihan] Respons tidak valid:", res.status, type, reason);
      return m.reply(te(m.prefix, m.command, m.pushName));
    }

    m.react("✅");
    await sock.sendMessage(m.chat, { image: buf, caption: `*${title}*` }, { quoted: m });
  } catch (error) {
    console.error("[Ketagihan] Error:", error.message);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
