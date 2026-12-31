import axios from "../../compat/vendor/axios.js";
import config from "../../adapters/config.js";
import te from "../../compat/lib/error.js";

const pluginConfig = {
  name: "scanslop",
  alias: ["slopscan", "cekslop"],
  category: "tools",
  description: "Scan sebuah URL dengan API Cloud (tools/scanslop)",
  usage: ".scanslop <url>",
  example: ".scanslop https://example.com",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};

const API_URL = "https://api.bot.invalid/tools/scanslop";
const URL_RE = /https?:\/\/[^\s]+/i;

// Ubah nilai apa pun dari respon API jadi teks yang enak dibaca di WhatsApp
function fmt(value, indent = 0) {
  const pad = "  ".repeat(indent);
  if (value === null || value === undefined) return `${pad}-`;
  if (typeof value !== "object") return `${pad}${value}`;
  if (Array.isArray(value)) {
    if (!value.length) return `${pad}-`;
    return value
      .map((v) =>
        v && typeof v === "object"
          ? `${pad}-\n${fmt(v, indent + 1)}`
          : `${pad}- ${v}`,
      )
      .join("\n");
  }
  return Object.entries(value)
    .map(([k, v]) =>
      v && typeof v === "object"
        ? `${pad}*${k}*:\n${fmt(v, indent + 1)}`
        : `${pad}*${k}*: ${v ?? "-"}`,
    )
    .join("\n");
}

async function handler(m, { sock }) {
  const input = m.text || m.quoted?.text || m.quoted?.body || "";
  const url = (input.match(URL_RE) || [])[0];
  if (!url) {
    return m.reply(
      `Kirim URL yang mau di-scan.\n\nContoh:\n${m.prefix || "."}${m.command} https://example.com`,
    );
  }

  m.react("🕕");
  try {
    const { data } = await axios.get(API_URL, {
      params: { url },
      timeout: 60000,
      validateStatus: () => true,
    });

    if (!data || data.status === false || data.success === false) {
      const msg = data?.message || data?.error || "API tidak mengembalikan hasil.";
      m.react("❌");
      return m.reply(`Scan gagal: ${msg}`);
    }

    const result = data.result ?? data.data ?? data;
    let text = `*SCAN SLOP*\nURL: ${url}\n\n${fmt(result)}`;
    if (text.length > 3500) text = text.slice(0, 3500) + "\n\n(hasil dipotong)";

    m.react("✅");
    return m.reply(text);
  } catch (e) {
    m.react("❌");
    return m.reply(te(m.prefix, m.command, m.pushName, e));
  }
}

export { pluginConfig as config, handler };