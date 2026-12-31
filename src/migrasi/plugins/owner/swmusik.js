import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { execFile } from "child_process";
import { generateWAMessage } from "../../compat/vendor/baileys.js";
import ytsearch from "../../scraper/ytsearch.js";
import { getMp3 } from "../../scraper/ytmp3.js";

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pluginConfig = {
  name: "swmusik",
  alias: ["statusmusik", "swmusic"],
  category: "owner",
  description: "Upload status WhatsApp berupa video dengan atribusi musik",
  usage: ".swmusik [judul lagu | url audio]",
  example: ".swmusik date a live",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 30,
  energi: 0,
  isEnabled: true,
};

// ===== Pengaturan =====
const SONG_ID = "712910459726731";
const DEFAULT_TITLE = "Date a Live";
const DEFAULT_ARTIST = "sweet ARMS";
// Dipakai hanya kalau .swmusik dikirim tanpa argumen. URL fbcdn ini kedaluwarsa (parameter oe)
// sekitar 23 Nov 2026; pakai .swmusik <judul lagu> supaya lagu diambil dari scraper.
const AUDIO_URL =
  "https://video.xx.fbcdn.net/o1/v/t2/f2/m69/AQOKY_XyUcoGk3a32ciK6pZJQw-3FZ877gvmr6qd6xdFeQQCoVQGIoFdWxgavMs97EhGmzw4c48sEb_3crzA2OGu.mp4?strext=1&_nc_cat=111&_nc_sid=ef5aa3&_nc_ht=video.xx.fbcdn.net&_nc_ohc=u9YaNcPYR1cQ7kNvwG9BLwl&efg=eyJ2ZW5jb2RlX3RhZyI6Inhwdl9wcm9ncmVzc2l2ZS5WSV9VU0VDQVNFX1BST0RVQ1RfVFlQRS4uQzMuMC5wcm9ncmVzc2l2ZV9hdWRpb19hYWNwXzQ4X2ZyYWdfMl9hdWRpbyIsInhwdl9hc3NldF9pZCI6MTEwODk4MTE0MDQxMTEyNCwiYXNzZXRfYWdlX2RheXMiOjE2MjAsInZpX3VzZWNhc2VfaWQiOjEwNTY4LCJkdXJhdGlvbl9zIjoyNzcsInVybGdlbl9zb3VyY2UiOiJ3d3cifQ%3D%3D&ccb=17-1&_nc_ss=7d289&_nc_zt=28&oh=00_AQQYmfI3rQwQdPUoGYWnxntwFXGQ-KL8NzkqT6OVOHi5xQ&oe=6B04985B";
const COVER_PATH = path.join(process.cwd(), "assets", "images", "bot-allmenu.jpg");
// Kosong = status dikirim ke nomor bot dan pengirim perintah. Isi JID untuk audiens tetap.
const STATUS_AUDIENCE = [];
const TARGET = "status@broadcast";

const findTag = (node, tag) => {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findTag(child, tag);
      if (hit) return hit;
    }
    return null;
  }
  if (node.tag === tag) return node;
  return findTag(node.content, tag);
};


const cleanTitle = (t) =>
  String(t || "")
    .replace(/[\(\[][^\)\]]*(official|lyric|lirik|video|mv|audio|hd|4k)[^\)\]]*[\)\]]/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
const cleanArtist = (a) => String(a || "").replace(/\s*-\s*topic$/i, "").replace(/VEVO$/i, "").trim();

const fetchBuffer = async (url, headers = {}) => {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", ...headers } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};

// Ambil lagu dari scraper (YouTube search + mp3). Mengembalikan { audio, title, artist, cover|null }
async function songFromScraper(query) {
  const { videos } = await ytsearch(query);
  const candidates = (videos || []).filter((v) => v.duration?.timestamp && v.duration.timestamp !== "LIVE").slice(0, 3);
  if (!candidates.length) throw new Error("lagu tidak ditemukan");
  let lastErr = null;
  for (const v of candidates) {
    try {
      const r = await getMp3(v.videoId);
      const audio = await fetchBuffer(r.download, r.headers || {});
      let cover = null;
      try { cover = await fetchBuffer(r.thumbnail || v.thumbnail); } catch {}
      return { audio, title: cleanTitle(r.title || v.title) || v.title, artist: cleanArtist(v.author?.name) || DEFAULT_ARTIST, cover };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error("gagal mengambil audio: " + (lastErr?.message || lastErr));
}

async function handler(m, { sock, args }) {
  let tmp = null;
  try {
    if (!fs.existsSync(COVER_PATH)) return m.reply("❌ File cover tidak ditemukan: assets/images/bot-allmenu.jpg");
    await m.react("⏳");

    const input = (args || []).join(" ").trim();
    let audio, TITLE = DEFAULT_TITLE, ARTIST = DEFAULT_ARTIST, scraperCover = null;
    if (!input || /^https?:\/\//i.test(input)) {
      const audioUrl = input || AUDIO_URL;
      try {
        audio = await fetchBuffer(audioUrl);
      } catch (e) {
        return m.reply(`❌ Gagal mengunduh audio (${e.message}). URL mungkin sudah kedaluwarsa, coba: .swmusik <judul lagu>`);
      }
    } else {
      try {
        ({ audio, title: TITLE, artist: ARTIST, cover: scraperCover } = await songFromScraper(input));
      } catch (e) {
        return m.reply("❌ " + e.message);
      }
    }

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "swmusik-"));
    const coverSrc = path.join(tmp, "cover.jpg");
    const artOut = path.join(tmp, "art.jpg");
    const audioFile = path.join(tmp, "a.bin");
    const videoOut = path.join(tmp, "clip.mp4");
    if (scraperCover) fs.writeFileSync(coverSrc, scraperCover);
    else fs.copyFileSync(COVER_PATH, coverSrc);
    fs.writeFileSync(audioFile, audio);

    // artwork 480x480
    await run("ffmpeg", ["-y", "-i", coverSrc, "-vf", "scale=480:480:force_original_aspect_ratio=increase,crop=480:480", "-frames:v", "1", "-q:v", "3", artOut]);
    const plain = fs.readFileSync(artOut);

    const probe = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", audioFile]);
    const seconds = Math.min(25, Math.max(1, Math.floor(parseFloat(probe.stdout.trim()) || 25)));

    // video status 720x1280
    await run("ffmpeg", ["-y", "-loop", "1", "-i", coverSrc, "-i", audioFile, "-filter_complex", "[0:v]scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,fps=25,format=yuv420p[v]", "-map", "[v]", "-map", "1:a", "-t", String(seconds), "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-c:a", "aac", "-b:a", "96k", "-ar", "44100", "-movflags", "+faststart", videoOut]);
    const video = fs.readFileSync(videoOut);

    // enkripsi artwork
    const mediaKey = crypto.randomBytes(32);
    const expanded = Buffer.from(crypto.hkdfSync("sha256", mediaKey, Buffer.alloc(32), Buffer.from("WhatsApp Music Artwork Keys"), 112));
    const iv = expanded.subarray(0, 16);
    const cipherKey = expanded.subarray(16, 48);
    const macKey = expanded.subarray(48, 80);
    const cipher = crypto.createCipheriv("aes-256-cbc", cipherKey, iv);
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    const mac = crypto.createHmac("sha256", macKey).update(iv).update(enc).digest().subarray(0, 10);
    const ciphertext = Buffer.concat([enc, mac]);
    const artToken = crypto.createHash("sha256").update(ciphertext).digest().toString("base64");
    const shaPlain = crypto.createHash("sha256").update(plain).digest();
    const shaEnc = crypto.createHash("sha256").update(ciphertext).digest();

    // upload artwork
    let art = null;
    let lastStatus = 0;
    for (let i = 0; i < 8 && !art; i++) {
      const mcRes = await sock.query({ tag: "iq", attrs: { type: "set", xmlns: "w:m", to: "s.whatsapp.net" }, content: [{ tag: "media_conn", attrs: {} }] });
      const mc = findTag(mcRes, "media_conn");
      const hosts = (mc?.content || []).filter((n) => n?.tag === "host").map((n) => n.attrs.hostname);
      const host = hosts[i % hosts.length] || hosts[0];
      if (!host) break;
      const url = "https://" + host + "/newsletter/newsletter-music-artwork/" + artToken + "?auth=" + encodeURIComponent(mc.attrs.auth) + "&token=" + artToken;
      const up = await fetch(url, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: ciphertext });
      const text = await up.text();
      lastStatus = up.status;
      if (up.status === 200) {
        let d = null;
        try { d = JSON.parse(text); } catch {}
        if (d?.direct_path) { art = d; break; }
      }
      await sleep(1500);
    }
    if (!art) return m.reply(`❌ Upload artwork gagal (status ${lastStatus}).`);

    const botJid = sock.user?.id?.split(":")[0] + "@s.whatsapp.net";
    const audience = STATUS_AUDIENCE.length ? STATUS_AUDIENCE : [...new Set([botJid, m.sender])];

    const messageId = "3EB0" + crypto.randomBytes(9).toString("hex").toUpperCase();
    const msg = await generateWAMessage(TARGET, { video, caption: "" }, { upload: sock.waUploadToServer, userJid: sock.user?.id, messageId });
    const node = msg.message.videoMessage;

    node.contextInfo = {
      statusSourceType: 1,
      statusAttributions: [{ type: 3, music: { authorName: ARTIST, songId: SONG_ID, title: TITLE, author: ARTIST, artistAttribution: "", isExplicit: false } }],
    };
    node.annotations = [{
      embeddedContent: {
        embeddedMusic: {
          songId: SONG_ID,
          author: ARTIST,
          title: TITLE,
          artistAttribution: "",
          isExplicit: false,
          musicSongStartTimeInMs: 0,
          derivedContentStartTimeInMs: 0,
          overlapDurationInMs: seconds * 1000,
          artworkDirectPath: art.direct_path,
          artworkUrl: art.url,
          artworkSha256: shaPlain,
          artworkEncSha256: shaEnc,
          artworkMediaKey: mediaKey,
        },
      },
      embeddedAction: true,
    }];

    await sock.relayMessage(TARGET, msg.message, { messageId, statusJidList: audience });
    await m.react("✅");
    return m.reply(`✅ Status musik terkirim\n\n🎵 ${TITLE} - ${ARTIST}\n⏱️ ${seconds} detik\n👥 Audiens: ${audience.length} kontak`);
  } catch (e) {
    await m.react("❌");
    return m.reply("❌ Gagal mengirim status musik: " + (e?.message || e));
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export { pluginConfig as config, handler };