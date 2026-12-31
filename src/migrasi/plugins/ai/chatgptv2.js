import te from "../../compat/lib/error.js";
import { f } from "../../compat/lib/http.js";

const pluginConfig = {
  name: "chatgptv2",
  alias: ["gptv2", "chatgpt2", "gpt2"],
  category: "ai",
  description: "Chat dengan ChatGPT v2",
  usage: ".chatgptv2 <pertanyaan>",
  example: ".chatgptv2 hai, apa kabar?",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 1,
  isEnabled: true,
};

const API = "https://api.bot.invalid/ai/chatgptv2";

// Jawaban bisa berupa string atau objek, ambil teks pertama yang masuk akal
function findText(o, depth = 0) {
  if (depth > 4 || o == null) return null;
  if (typeof o === "string") return o.trim() || null;
  if (Array.isArray(o)) {
    for (const v of o) {
      const t = findText(v, depth + 1);
      if (t) return t;
    }
    return null;
  }
  if (typeof o === "object") {
    for (const k of ["result", "response", "answer", "text", "message", "reply", "content", "data"]) {
      if (k in o) {
        const t = findText(o[k], depth + 1);
        if (t) return t;
      }
    }
  }
  return null;
}

async function handler(m) {
  const text = (m.text || m.fullArgs || m.quoted?.text || "").trim();

  if (!text) {
    return m.reply(
      `🤖 *ᴄʜᴀᴛɢᴘᴛ ᴠ2*\n\n> Contoh:\n\`${m.prefix}${m.command} hai, apa kabar?\``,
    );
  }

  await m.react("🕕");

  try {
    const data = await f(`${API}?action=chat&text=${encodeURIComponent(text)}`);
    const answer = findText(data?.result ?? data);

    if (!data || data.status === false || !answer) {
      await m.react("❌");
      return m.reply("❌ AI tidak memberi jawaban. Coba lagi nanti.");
    }

    await m.reply(answer);
    await m.react("✅");
  } catch (err) {
    console.error("[ChatGPTv2] Error:", err.message);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };
