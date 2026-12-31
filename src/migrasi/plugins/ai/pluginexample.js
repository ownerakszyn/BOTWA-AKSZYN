// Contoh plugin: ngobrol sama Bot AI (petakilan, ngeselin, agak gila) yang bisa kirim foto.
// Template plugin: export `config` + `handler`, seperti plugin lain di folder ini.
import { sendBot } from "../../compat/lib/gemini-confirm.js";
import te from "../../compat/lib/error.js";

const pluginConfig = {
  name: "pluginexample",
  alias: ["botchat", "botgila"],
  category: "ai",
  description: "Contoh plugin: ngobrol dengan Bot AI yang petakilan dan bisa kirim foto",
  usage: ".pluginexample <pesan>",
  example: ".pluginexample kirim foto kucing dong",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 2,
  isEnabled: true,
};

async function handler(m, { sock }) {
  const text = m.args.join(" ");
  if (!text) {
    return m.reply(
      `🤪 *Bot AI*\n\n` +
        `*PENGGUNAAN:*\n> *${m.prefix}pluginexample <pesan>*\n\n` +
        `*CONTOH:*\n> *${m.prefix}pluginexample kirim foto kucing dong*`,
    );
  }

  await m.react("🕕");
  try {
    await sendBot(
      sock,
      m.chat,
      { event: "ngobrol", user: m.pushName || "kak", pesan_user: text },
      `Bot lagi error nih, coba lagi ya 😵‍💫`,
      { quoted: m, extra: "Jawab pesan_user dengan gaya Bot. Kalau user minta foto, sertakan tag [FOTO: ...]." },
    );
    await m.react("✅");
  } catch (e) {
    console.error(e);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };