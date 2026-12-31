import ttdown, { tiktokViaTikdown, tiktokMusicCandidates } from "../../scraper/tiktok.js";
import fs from "fs";
import path from "path";
import axios from "../../compat/vendor/axios.js";
import ffmpeg from "../../compat/vendor/fluent-ffmpeg.js";
import ffmpegInstaller from "../../compat/vendor/ffmpeg-installer.js";
ffmpeg.setFfmpegPath(ffmpegInstaller.path);

const pluginConfig = {
  name: ["ttmp3"],
  alias: ["ttmusic", "tiktokmusic"],
  category: "download",
  description: "Download audio TikTok",
  usage: ".ttmp3 <url>",
  example: ".ttmp3 https://vt.tiktok.com/xxx",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};

function getTempDir() {
  const tmpDir = path.join(process.cwd(), "tmp");
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
  return tmpDir;
}

const UA_MOBILE = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const UA_DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// CDN musik beda-beda: ada yang minta Referer asalnya sendiri, ada yang tiktok.com, ada yang menolak keduanya.
function headerProfiles(url) {
  let origin = "";
  try { origin = new URL(url).origin + "/"; } catch {}
  return [
    { "User-Agent": UA_MOBILE, Accept: "*/*", ...(origin ? { Referer: origin } : {}) },
    { "User-Agent": UA_MOBILE, Accept: "*/*", Referer: "https://www.tiktok.com/" },
    { "User-Agent": UA_MOBILE, Accept: "*/*" },
    { "User-Agent": UA_DESKTOP, Accept: "*/*", Referer: "https://www.tiktok.com/" },
    { "User-Agent": "okhttp/4.12.0", Accept: "*/*" },
  ];
}

const hostOf = (u) => { try { return new URL(u).hostname; } catch { return "?"; } };

async function downloadBuffer(url, minBytes = 0) {
  const statuses = [];
  let lastErr;
  for (const headers of headerProfiles(url)) {
    try {
      const res = await axios.get(url, { responseType: "arraybuffer", timeout: 60000, maxRedirects: 10, headers });
      const type = String(res.headers?.["content-type"] || "");
      const buf = Buffer.from(res.data);
      if (/text\/html|application\/json/i.test(type)) throw new Error(`respons bukan media (${type})`);
      if (buf.length <= minBytes) throw new Error(`file terlalu kecil (${buf.length} B)`);
      return buf;
    } catch (e) {
      lastErr = e;
      statuses.push(e?.response?.status || e.code || "err");
    }
  }
  const err = new Error(`${lastErr?.message || "gagal"} [${hostOf(url)}: ${statuses.join(",")}]`);
  err.statuses = statuses;
  err.host = hostOf(url);
  throw err;
}

async function extractAudioFromVideo(videoUrl) {
  const tmpDir = getTempDir();
  const stamp = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const inputFile = path.join(tmpDir, `ttmp3_${stamp}.mp4`);
  const outputFile = path.join(tmpDir, `ttmp3_${stamp}.mp3`);

  const buf = await downloadBuffer(videoUrl);
  fs.writeFileSync(inputFile, buf);

  await new Promise((resolve, reject) => {
    ffmpeg(inputFile)
      .noVideo()
      .audioCodec("libmp3lame")
      .format("mp3")
      .on("end", resolve)
      .on("error", reject)
      .save(outputFile);
  });

  if (!fs.existsSync(outputFile) || fs.statSync(outputFile).size <= 0) {
    throw new Error("Gagal mengekstrak audio TikTok");
  }

  return {
    buffer: fs.readFileSync(outputFile),
    files: [inputFile, outputFile],
  };
}

async function handler(m, { sock }) {
  const url = m.text?.trim();
  let cleanupFiles = [];

  const cleanupTempFiles = () => {
    for (const file of cleanupFiles) {
      if (!file) continue;
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch {}
    }
    cleanupFiles = [];
  };

  if (!url) {
    return m.reply(`📌 Contoh: *${m.prefix}ttmp3 https://vt.tiktok.com/...*`);
  }

  if (!url.match(/tiktok\.com|vt\.tiktok/i)) {
    return m.reply("❌ URL tidak valid. Gunakan link TikTok.");
  }

  m.react("🕕");

  try {
    const result = await ttdown(url);

    const audioDownload = result.music ? { url: result.music } : null;
    const videoUrl = result.hd || result.no_watermark;
    const videoDownload = videoUrl ? { url: videoUrl } : null;

    let audioBuffer;
    const failures = [];
    const tried = new Set();

    const tryMusic = async (label, link) => {
      if (!link || tried.has(link)) return false;
      tried.add(link);
      try {
        audioBuffer = await downloadBuffer(link, 2048);
        console.log(`[ttmp3] musik OK via ${label} (${hostOf(link)})`);
        return true;
      } catch (e) {
        failures.push(`${label}: ${e.message}`);
        console.error(`[ttmp3] musik gagal via ${label}:`, e.message);
        return false;
      }
    };

    const tryVideo = async (label, link) => {
      if (!link) return false;
      try {
        const extracted = await extractAudioFromVideo(link);
        cleanupFiles = extracted.files;
        audioBuffer = extracted.buffer;
        console.log(`[ttmp3] audio diekstrak dari video via ${label}`);
        return true;
      } catch (e) {
        failures.push(`video ${label}: ${e.message}`);
        return false;
      }
    };

    // 1) link musik dari sumber utama
    let ok = await tryMusic(result.source || "utama", result.music);

    // 2) video sumber utama (bukan slide)
    if (!ok) ok = await tryVideo(result.source || "utama", videoDownload?.url);

    // 3) link musik dari sumber lain (tikwm, tikdown, siputzx, tikvclip, aweme) - CDN-nya beda-beda
    if (!ok) {
      let cands = [];
      try { cands = await tiktokMusicCandidates(url); } catch (e) { console.error("[ttmp3] kandidat musik gagal:", e.message); }
      for (const c of cands) {
        if (await tryMusic(c.source, c.url)) { ok = true; break; }
      }
    }

    // 4) video dari tikdown
    if (!ok) {
      let alt = null;
      try { alt = await tiktokViaTikdown(url); } catch {}
      ok = await tryVideo("tikdown", alt?.hd || alt?.no_watermark);
    }

    if (!ok) {
      const slide = result.type === "photo" ? " Ini postingan foto slide, jadi tidak ada video untuk diambil audionya." : "";
      throw new Error(`Musik tidak bisa diunduh dari semua sumber.${slide}\n${failures.slice(-4).join("\n")}`);
    }

    await sock.sendMessage(
      m.chat,
      {
        audio: audioBuffer,
        mimetype: "audio/mpeg",
        fileName: `TikTok_Audio_${Date.now()}.mp3`,
        ptt: false,
      },
      { quoted: m },
    );

    m.react("✅");
    cleanupTempFiles();
  } catch (err) {
    cleanupTempFiles();
    console.error("[ttmp3] Error:", err);
    m.react("❌");
    m.reply(`❌ Gagal mengunduh audio\n\n> ${err.message}`);
  }
}

export { pluginConfig as config, handler };