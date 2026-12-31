import te from "../../compat/lib/error.js";
import BotBuilder from "../../compat/lib/builder.js";
import { scrapeWikiId } from "../../scraper/wikipedia.js";

const { AIRich } = BotBuilder;

const pluginConfig = {
  name: "wikipedia",
  alias: ["wiki", "wk"],
  category: "search",
  description: "Cari dan tampilkan ringkasan artikel dari Wikipedia Bahasa Indonesia",
  usage: "wiki <kata kunci>",
  example: "wiki Bot Bot",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 1,
  isEnabled: true
};

async function handler(m, { sock }) {
  const query = Array.isArray(m.args) && m.args.length > 0
    ? m.args.join(" ").trim()
    : String(m.text || "").trim();

  if (!query) {
    return m.reply(`Masukkan kata kunci pencarian.\nContoh: *${m.prefix || "."}${pluginConfig.example}*`);
  }

  try {
    await m.react("🔍");
    const result = await scrapeWikiId(query);
    const lines = [
      `*${result.title}*`,
      "",
      result.extract || "Ringkasan tidak tersedia.",
      "",
      `Sumber: ${result.url}`
    ];
    const rich = new AIRich().addText(lines.join("\n"));
    if (result.thumbnail) {
      rich.addImage(result.thumbnail, result.title);
    }
    await rich.send(sock, m.chat, { quoted: m });
    await m.react("✅");
  } catch (err) {
    await m.react("❌");
    return m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };