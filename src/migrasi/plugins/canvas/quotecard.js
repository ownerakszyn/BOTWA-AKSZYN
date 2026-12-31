import axios from "../../compat/vendor/axios.js";
import config from "../../adapters/config.js";
import te from "../../compat/lib/error.js";

const API_URL = "https://api.bot.invalid/canvas/quotecard";
const TEMPLATE_PARAM = "template";
const TEMPLATE_COUNT = 5;
const MAX_TEXT = 500;
const REQUEST_TIMEOUT = 60000;

const pluginConfig = {
  name: "quotecard",
  alias: ["qcard", "kartuquote", "quotecanvas"],
  category: "canvas",
  description: "Buat kartu quote jadi foto dengan 5 pilihan template",
  usage: ".quotecard [1-5] <teks> [-b]",
  example: ".quotecard 3 Hidup itu singkat, jangan lupa bahagia",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 8,
  energi: 1,
  isEnabled: true,
};


function parseInput(m) {
  const tokens = String(m.args?.join(" ") || m.text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let bold = 0;
  const boldIdx = tokens.findIndex((t) => t === "-b" || t === "--bold");
  if (boldIdx !== -1) {
    bold = 1;
    tokens.splice(boldIdx, 1);
  }

  let template = null;
  if (tokens.length > 1 && /^[1-9]$/.test(tokens[0])) {
    const n = Number(tokens[0]);
    if (n >= 1 && n <= TEMPLATE_COUNT) {
      template = n;
      tokens.shift();
    }
  }

  let text = tokens.join(" ");
  if (!text) {
    text = String(m.quoted?.text || m.quoted?.body || m.quoted?.caption || "").trim();
  }

  if (template === null) template = Math.floor(Math.random() * TEMPLATE_COUNT) + 1;

  return { text: text.slice(0, MAX_TEXT), template, bold };
}

function usage(prefix, command) {
  return (
    `*ǫᴜᴏᴛᴇ ᴄᴀʀᴅ*\n\n` +
    `> Ubah teks jadi kartu quote berupa foto\n\n` +
    `\`${prefix}${command} <teks>\`\n` +
    `\`${prefix}${command} <1-${TEMPLATE_COUNT}> <teks>\`\n` +
    `\`${prefix}${command} <1-${TEMPLATE_COUNT}> <teks> -b\`\n\n` +
    `> Template 1 sampai ${TEMPLATE_COUNT}, tanpa angka dipilih acak\n` +
    `> Tambah *-b* untuk teks tebal\n` +
    `> Bisa juga reply pesan teks\n\n` +
    `Contoh: \`${prefix}${command} 3 Hidup itu singkat\``
  );
}

async function handler(m, { sock }) {
  const { text, template, bold } = parseInput(m);
  if (!text) return m.reply(usage(m.prefix, m.command));

  m.react("🕕");

  try {
    const res = await axios.get(API_URL, {
      params: { text, bold, json: 0, [TEMPLATE_PARAM]: template },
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
        return m.reply(`> Cloud API menolak request (akses ditolak).`);
      }
      if (res.status === 429) {
        return m.reply(`> Cloud API sedang kena batas. Coba lagi nanti.`);
      }
      if (res.status === 400) {
        return m.reply(`> Input tidak valid${reason ? `: ${reason}` : "."}`);
      }
      console.error("[QuoteCard] Respons tidak valid:", res.status, type, reason);
      return m.reply(te(m.prefix, m.command, m.pushName));
    }

    m.react("✅");
    await sock.sendMedia(m.chat, buf, `Template ${template}`, m, { type: "image" });
  } catch (error) {
    console.error("[QuoteCard] Error:", error.message);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };