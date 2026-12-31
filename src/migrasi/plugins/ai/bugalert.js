import axios from "../../compat/vendor/axios.js";
import te from "../../compat/lib/error.js";

const pluginConfig = {
  name: "bugalert",
  alias: ["bugalert", "alertbug"],
  category: "ai",
  description: "Plugin untuk mengirimkan pemberitahuan bug",
  usage: ".bugalert <pesan>",
  example: ".bugalert Ada error di fitur x",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 0,
  isEnabled: true,
};

async function handler(m, { sock }) {
  const input = (m.args?.length ? m.args.join(" ") : m.fullArgs?.trim() || m.text?.trim() || "").trim();
  if (!input) return m.reply("Contoh: " + m.prefix + "bugalert <pesan>");
  await m.react("⏳");
  try {
    await sock.sendMessage(m.chat, { text: `🚨 *Laporan Bug Diterima*:\n${input}` }, { quoted: m });
    await m.react("✅");
  } catch (err) {
    console.error("[BUGALERT ERROR]", err);
    await m.react("❌");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
