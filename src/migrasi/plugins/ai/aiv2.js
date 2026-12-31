import gemini from "../../scraper/gemini.js";
import { saluranCtx } from "../../compat/lib/context.js";
import te from "../../compat/lib/error.js";
import { registerMemoryTrimmer } from "../../compat/lib/memory-monitor.js";
import { botContext, PLUGIN_STRUCTURE } from "../../compat/lib/ai-prompt.js";
import { createStepsCard, entry, webSource, extractUrls } from "../../compat/lib/airich-steps.js";

const pluginConfig = {
  name: "aiv2",
  alias: ["geminiai", "gv2"],
  category: "ai",
  description: "Chat Gemini (teks + gambar) dengan tampilan Rich Response: progress & steps",
  usage: ".aiv2 <pertanyaan> | .aiv2 model <auto|pro|thinking> | .aiv2 reset",
  example: ".aiv2 Jelaskan cara kerja blockchain",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 2,
  isEnabled: true,
};

const MODEL_LABEL = { auto: "Gemini Auto", pro: "Gemini Pro", thinking: "Gemini Thinking" };
const MAX_TURNS = 10; // pasangan tanya-jawab yang diingat per chat
const MAX_TEXT = 4000;
const MAX_CHATS = 100; // batas jumlah chat yang riwayatnya disimpan (yang paling lama dibuang)

// memori sederhana per chat + model pilihan per chat (hilang saat bot restart)
const histories = new Map();
const chatModels = new Map();

// dibersihkan otomatis oleh pemantau memori bot saat RSS melewati batas lunak
registerMemoryTrimmer("aiv2-history", () => histories.clear());

/* =========================================================
 * HELPERS
 * ========================================================= */

const trimText = (t) => (t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}…` : t);

function getHistory(chat) {
  let h = histories.get(chat);
  if (h) histories.delete(chat); // pindahkan ke posisi terbaru (LRU)
  else h = [];
  histories.set(chat, h);
  while (histories.size > MAX_CHATS) histories.delete(histories.keys().next().value);
  return h;
}

function pushHistory(chat, question, answer) {
  const h = getHistory(chat);
  h.push({ role: "user", content: question }, { role: "assistant", content: answer });
  while (h.length > MAX_TURNS * 2) h.shift();
}

async function getImageBuffer(m) {
  try {
    if (m.quoted && (m.quoted.isImage || m.quoted.type === "imageMessage")) return await m.quoted.download();
    if (m.isImage) return await m.download();
  } catch (e) {
    console.error("[AIV2] gagal unduh gambar:", e?.message || e);
  }
  return null;
}

/* =========================================================
 * HANDLER
 * ========================================================= */

async function handler(m, { sock }) {
  const conn = sock || m.conn;
  const input = m.args.join(" ").trim();
  const sub = (m.args[0] || "").toLowerCase();

  // .aiv2 reset
  if (["reset", "clear"].includes(sub)) {
    histories.delete(m.chat);
    chatModels.delete(m.chat);
    return m.reply("🧹 Riwayat percakapan AI di chat ini sudah direset.");
  }

  // .aiv2 model <auto|pro|thinking>
  if (sub === "model") {
    const pick = (m.args[1] || "").toLowerCase();
    if (!MODEL_LABEL[pick]) {
      const now = chatModels.get(m.chat) || "auto";
      return m.reply(
        `🤖 *Model Gemini*\n\n` +
          `> Aktif: *${MODEL_LABEL[now]}*\n\n` +
          `*PILIHAN:*\n` +
          `> *${m.prefix}aiv2 model auto*\n` +
          `> *${m.prefix}aiv2 model pro*\n` +
          `> *${m.prefix}aiv2 model thinking*`,
      );
    }
    chatModels.set(m.chat, pick);
    return m.reply(`✅ Model diganti ke *${MODEL_LABEL[pick]}*`);
  }

  const imageBuffer = await getImageBuffer(m);

  if (!input && !imageBuffer) {
    return m.reply(
      `✨ *AI V2 — Gemini*\n\n` +
        `Tanya apa saja, atau kirim/reply gambar untuk dianalisis. Jawaban tampil dengan progress & steps.\n\n` +
        `*PENGGUNAAN:*\n` +
        `> *${m.prefix}aiv2 <pertanyaan>*\n` +
        `> *${m.prefix}aiv2 <pertanyaan>* (reply gambar)\n` +
        `> *${m.prefix}aiv2 model <auto|pro|thinking>*\n` +
        `> *${m.prefix}aiv2 reset*\n\n` +
        `*CONTOH:*\n` +
        `> *${m.prefix}aiv2 Jelaskan cara kerja blockchain*`,
    );
  }

  const question = input || "Jelaskan gambar ini.";
  const modelKey = chatModels.get(m.chat) || "auto";
  const modelLabel = MODEL_LABEL[modelKey];

  await m.react("🕕");

  const card = await createStepsCard(conn, m.chat, {
    title: "Sedang berpikir…",
    steps: [entry("Memahami permintaan", imageBuffer ? "Membaca pertanyaan beserta gambar yang dilampirkan." : "Membaca dan menganalisis pertanyaan.")],
  });

  try {
    card.steps.push(entry(`Menghubungi ${modelLabel}`, "Mengirim pertanyaan dan riwayat percakapan."));
    await card.update({ title: "Menunggu jawaban…" });

    const result = await gemini({ message: question, instruction: `${botContext()}\n\n${PLUGIN_STRUCTURE}`, history: getHistory(m.chat), model: modelKey, imageBuffer });

    const answer = String(result?.text || "").trim();
    if (!answer) throw new Error("Gemini tidak mengembalikan jawaban");
    pushHistory(m.chat, question, answer);

    const urls = extractUrls(answer);
    card.steps.push(entry("Menyusun jawaban", `Jawaban dari ${result.model || modelLabel} diterima.`));
    if (urls.length) {
      card.steps.push(entry("Tautan dalam jawaban", `${urls.length} tautan ditemukan.`, { sources: urls.map((u) => webSource(u)) }));
    }

    await card.finish({ title: "Selesai berpikir", answer: trimText(answer) });
    // fallback teks biasa bila rich response tidak bisa dikirim/diedit
    if (!card.ok) await m.reply(trimText(answer), { contextInfo: saluranCtx() });

    await m.react("✅");
  } catch (e) {
    console.error("[AIV2_ERROR]", e);
    await m.react("☢");
    const msg = String(e?.message || e);
    if (card.ok) {
      card.steps.push(entry("Gagal", msg));
      await card.finish({ title: "Gagal", answer: `❌ *AI V2 gagal*\n\n> ${msg}` });
    } else {
      await m.reply(/cookie|token/i.test(msg) ? `❌ *AI V2 gagal*\n\n> ${msg}` : te(m.prefix, m.command, m.pushName));
    }
  }
}

export { pluginConfig as config, handler };