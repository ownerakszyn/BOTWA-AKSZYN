import axios from "../../compat/vendor/axios.js";
import config from "../../adapters/config.js";
import te from "../../compat/lib/error.js";

const pluginConfig = {
  name: "musicseed",
  alias: ["seedmusic", "buatlagu", "aimusic"],
  category: "ai",
  description: "Membuat lagu dengan AI dari prompt (API Cloud musicseed, 1-3 menit)",
  usage: ".musicseed <prompt> [--inst] [--male|--female]",
  example: ".musicseed lagu santai di hari sabtu\n.musicseed lofi hujan malam --inst",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 60,
  energi: 3,
  isEnabled: true,
};

const API_URL = "https://api.bot.invalid/ai/musicseed";
const POLL_MS = 8000;
const MAX_WAIT_MS = 6 * 60 * 1000;
const MAX_AUDIO_BYTES = 40 * 1024 * 1024;
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|aac|opus)(\?|$)/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Pisahkan prompt dan opsi (--inst, --male, --female, --vocal=xxx)
function parseInput(raw) {
  let instrumental = false;
  let vocal = "random";
  const words = [];
  for (const w of String(raw || "").split(/\s+/).filter(Boolean)) {
    const l = w.toLowerCase();
    if (l === "--inst" || l === "--instrumental") instrumental = true;
    else if (l === "--male" || l === "--cowok") vocal = "male";
    else if (l === "--female" || l === "--cewek") vocal = "female";
    else if (l.startsWith("--vocal=")) vocal = l.slice(8) || "random";
    else words.push(w);
  }
  return { prompt: words.join(" ").trim(), instrumental, vocal };
}

// Kumpulkan semua string URL dari respon (bentuk respon status "done" bisa beda-beda)
function collectUrls(obj, key = "", out = []) {
  if (typeof obj === "string") {
    if (/^https?:\/\//i.test(obj)) out.push({ key: key.toLowerCase(), url: obj });
  } else if (Array.isArray(obj)) {
    obj.forEach((v) => collectUrls(v, key, out));
  } else if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) collectUrls(v, k, out);
  }
  return out;
}

function pickAudio(result) {
  const urls = collectUrls(result);
  return (
    urls.find((u) => AUDIO_EXT.test(u.url))?.url ||
    urls.find((u) => /audio|song|music|mp3|stream/.test(u.key))?.url ||
    null
  );
}

function pickCover(result) {
  const urls = collectUrls(result);
  return urls.find((u) => /cover|image|thumb|img/.test(u.key))?.url || null;
}

async function callApi(params) {
  const { data } = await axios.get(API_URL, {
    params,
    timeout: 60000,
    validateStatus: () => true,
  });
  return data;
}

async function handler(m, { sock }) {
  const { prompt, instrumental, vocal } = parseInput(m.text || m.args?.join(" "));
  if (!prompt) {
    return m.reply(
      `Masukkan deskripsi lagu yang ingin dibuat.\n\n` +
        `Contoh:\n${m.prefix || "."}${m.command} lagu santai di hari sabtu\n` +
        `${m.prefix || "."}${m.command} lofi hujan malam --inst\n\n` +
        `Opsi: --inst (tanpa vokal), --male, --female`,
    );
  }

  m.react("🕕");
  try {
    // 1) buat task
    const created = await callApi({
      prompt,
      instrumental: instrumental ? 1 : 0,
      vocal,
    });
    if (!created?.status || !created?.result?.task_id) {
      m.react("❌");
      return m.reply(`Gagal membuat lagu: ${created?.message || created?.error || "respon API tidak valid"}`);
    }
    const taskId = created.result.task_id;

    await m.reply(
      `Lagu sedang dibuat, estimasi 1-3 menit. Mohon tunggu.\n\n` +
        `> Prompt: ${prompt}\n> Vokal: ${instrumental ? "instrumental" : vocal}`,
    );

    // 2) polling status
    const started = Date.now();
    let result = null;
    while (Date.now() - started < MAX_WAIT_MS) {
      await sleep(POLL_MS);
      let st;
      try {
        st = await callApi({ action: "status", id: taskId });
      } catch {
        continue; // gangguan jaringan sesaat, coba lagi
      }
      const r = st?.result;
      const state = String(r?.state || "").toLowerCase();
      if (st?.status === false && !r) {
        m.react("❌");
        return m.reply(`Gagal cek status: ${st?.message || st?.error || "respon API tidak valid"}`);
      }
      if (["failed", "error", "fail"].includes(state)) {
        m.react("❌");
        return m.reply(`Pembuatan lagu gagal: ${r?.message || r?.error || "tidak ada keterangan dari API"}`);
      }
      if (state === "done" || state === "success" || state === "completed") {
        result = r;
        break;
      }
    }

    if (!result) {
      m.react("❌");
      return m.reply(`Waktu tunggu habis. Task ID: ${taskId}\nCoba lagi beberapa saat.`);
    }

    // 3) kirim hasil
    const audioUrl = pickAudio(result);
    if (!audioUrl) {
      m.react("❌");
      return m.reply(
        `Lagu selesai, tapi link audio tidak ditemukan di respon API.\n\n` +
          "```" + JSON.stringify(result, null, 2).slice(0, 1500) + "```",
      );
    }

    const title = result.title || result.name || prompt;
    const caption = `*${title}*\n> Prompt: ${prompt}`;

    const cover = pickCover(result);
    if (cover) {
      try {
        await sock.sendMessage(m.chat, { image: { url: cover }, caption }, { quoted: m });
      } catch {}
    } else {
      await m.reply(caption);
    }

    try {
      const res = await axios.get(audioUrl, {
        responseType: "arraybuffer",
        timeout: 120000,
        maxContentLength: MAX_AUDIO_BYTES,
      });
      const buffer = Buffer.from(res.data);
      if (!buffer.length) throw new Error("File audio kosong");
      await sock.sendMessage(
        m.chat,
        {
          audio: buffer,
          mimetype: "audio/mpeg",
          fileName: `${String(title).replace(/[\\/:*?"<>|]/g, " ").slice(0, 80)}.mp3`,
        },
        { quoted: m },
      );
    } catch {
      await m.reply(`Gagal mengirim file audio. Link langsung:\n${audioUrl}`);
    }
    m.react("✅");
  } catch (e) {
    m.react("❌");
    return m.reply(te(m.prefix, m.command, m.pushName, e));
  }
}

export { pluginConfig as config, handler };