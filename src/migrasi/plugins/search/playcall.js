import { ytSearch } from "../../scraper/ytplay.js";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { pathToFileURL } from "url";
import { isLid, isLidConverted, lidToJidSafe } from "../../compat/lib/lid.js";
import { getCachedGroupMetadata } from "../../compat/lib/group-cache.js";
import { getAudioBuffer } from "../../scraper/audiofetch.js";

const pluginConfig = {
  name: "playcall",
  alias: ["telepon", "call"],
  category: "search",
  description: "Putar musik dari YouTube lewat telpon",
  usage: ".playcall <query> | .playcall 628xxx | <query>",
  example: ".playcall komang",
  cooldown: 15,
  energi: 2,
  isEnabled: true,
};

// Ambil angka saja, buang domain (@...) dan suffix device (:99)
const onlyDigits = (v) => String(v || "").split("@")[0].split(":")[0].replace(/[^0-9]/g, "");

const run = promisify(execFile);

// Pakai ffmpeg dari @ffmpeg-installer (ada di package.json) kalau ffmpeg sistem tidak ada
let ffmpegBin = "ffmpeg";
try {
  const mod = await import("../../compat/vendor/ffmpeg-installer.js");
  ffmpegBin = (mod.default || mod).path || "ffmpeg";
  if (ffmpegBin !== "ffmpeg") {
    const dir = path.dirname(ffmpegBin);
    if (!String(process.env.PATH || "").split(path.delimiter).includes(dir)) {
      process.env.PATH = dir + path.delimiter + (process.env.PATH || "");
    }
    process.env.FFMPEG_PATH ||= ffmpegBin;
  }
} catch {}

// Konversi apa pun (webm/m4a/mp3) ke WAV PCM 16-bit mono 16 kHz supaya VoIP bisa decode.
// Durasi dihitung dari ukuran file: 16000 sampel/dtk * 2 byte = 32000 byte/dtk.
async function toCallWav(inputFile) {
  const wavFile = inputFile.replace(/\.[^.]+$/, "") + ".wav";
  await run(ffmpegBin, ["-y", "-threads", "1", "-i", inputFile, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wavFile]);
  const size = fs.statSync(wavFile).size;
  if (size < 4000) throw new Error("hasil konversi audio kosong");
  return { wavFile, durationMs: Math.ceil(((size - 44) / 32000) * 1000) + 1000 };
}

// ── Patch device 99 (akun bisnis hosted) ---
// VoIP mengambil daftar device tujuan lalu membuat sesi Signal untuk semuanya. Device 99
// punya JID dengan domain salah (":99@s.whatsapp.net"), sehingga seluruh panggilan gagal.
// Kita saring device itu supaya hanya device biasa (HP) yang dipanggil. Tanpa edit node_modules.
const is99 = (v) => {
  if (typeof v === "string") return /:99@/.test(v);
  if (v && typeof v === "object") return v.device === 99 || /:99@/.test(String(v.jid || v.id || ""));
  return false;
};

// VoIP memanggil sock.getUSyncDevices() lalu memakai semua jid hasilnya (termasuk device 99).
// Selama panggilan playcall sedang disiapkan, kita buang device 99 dari hasil itu.
// Filter hanya aktif saat flag __playcallActive menyala supaya pesan biasa tidak terganggu.
function patchSocket(s) {
  try {
    if (!s || typeof s.getUSyncDevices !== "function") {
      globalThis.__fix99status = "gagal: sock.getUSyncDevices tidak ada";
      return;
    }
    // simpan fungsi asli sekali, lalu selalu bungkus ulang dari yang asli (aman untuk hot reload)
    s.__origUSync ||= s.getUSyncDevices;
    const orig = s.__origUSync;
    s.getUSyncDevices = async function (...args) {
      const res = await orig.apply(this, args);
      if (!globalThis.__playcallActive || !Array.isArray(res)) return res;
      const dbg = (globalThis.__call99 ||= {});
      try { dbg.discovered = JSON.stringify(res.map((d) => d?.jid || d?.device)).slice(0, 400); } catch {}
      return res.filter((d) => !is99(d));
    };
    globalThis.__fix99status = "terpasang v3 (getUSyncDevices)";
  } catch (e) {
    globalThis.__fix99status = "gagal: " + e.message;
    console.error("[PlayCall] patch 99 gagal:", e.message);
  }
}

// Error khas akun bisnis hosted (device 99): target lain pun pasti gagal
const isHostedError = (msg) => /non-hosted device JID|device 99|:99@/i.test(String(msg || ""));

async function resolveCallTargets(m, sock) {
  const jid = String(m.sender || "");
  const digits = onlyDigits(jid);
  if (!isLid(jid) && !isLidConverted(jid)) return [digits];

  const lid = `${digits}@lid`;
  const out = [];
  const addPn = (v) => {
    const n = onlyDigits(v);
    if (n && n !== digits && !isLidConverted(`${n}@s.whatsapp.net`) && !out.includes(n)) out.push(n);
  };

  addPn(m.key?.participantAlt);
  addPn(m.key?.participantPn);
  addPn(m.key?.remoteJidAlt);
  try { addPn(lidToJidSafe(jid) || lidToJidSafe(lid)); } catch {}
  try { addPn(await sock.signalRepository?.lidMapping?.getPNForLID?.(lid)); } catch {}
  if (m.isGroup) {
    try {
      const meta = await getCachedGroupMetadata(sock, m.chat);
      const p = (meta?.participants || []).find(
        (x) => onlyDigits(x.id) === digits || onlyDigits(x.lid) === digits
      );
      if (p) addPn(p.phoneNumber || p.pn || p.jid);
    } catch {}
  }
  out.push(lid); // pilihan terakhir
  return out;
}

async function handler(m, { sock }) {
  let query = m.text?.trim();
  let manualTarget = null;
  const mm = query?.match(/^\+?(\d{8,15})\s*[|,]\s*(.+)$/s);
  if (mm) { manualTarget = mm[1]; query = mm[2].trim(); }
  if (!query) {
    return m.reply(`🎵 *ᴘʟᴀʏ ᴄᴀʟʟ*\n\n> Masukkan judul lagunya\n\`Contoh: ${m.prefix}playcall surat cinta untuk starla\``);
  }

  if (!global.voipClient) {
    return m.reply("Fitur panggilan suara tidak diaktifkan (Modul VoIP belum terpasang).");
  }

  await m.react("📞");
  let tmpFile = null;
  const removeTmp = () => {
    try { if (tmpFile && fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
    tmpFile = null;
  };

  try {
    const search = await ytSearch(query);
    if (!search.videos.length) throw new Error("Video tidak ditemukan");
    const video = search.videos[0];

    let lastAudioErr = "";
    try {
      const { buffer: buf } = await getAudioBuffer(video.url);
      const tmpDir = path.join(process.cwd(), "tmp");
      if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
      tmpFile = path.join(tmpDir, `call_${crypto.randomBytes(4).toString("hex")}.mp3`);
      fs.writeFileSync(tmpFile, buf);
    } catch (e) {
      console.error("[PlayCall] ambil audio gagal:", e.message);
      lastAudioErr = e.message;
    }
    if (!tmpFile) {
      throw new Error(
        "Gagal mengambil audio, coba lagi nanti" +
          (lastAudioErr ? `\n> Detail: ${lastAudioErr.slice(0, 300)}` : "")
      );
    }

    let durationMs = 300000;
    try {
      const raw = tmpFile;
      const { wavFile, durationMs: d } = await toCallWav(raw);
      try { fs.unlinkSync(raw); } catch {}
      tmpFile = wavFile;
      durationMs = d;
      try { global.gc?.(); } catch {} // lepas memori buffer/ffmpeg sebelum WebRTC jalan
    } catch (e) {
      console.error("[PlayCall] konversi ffmpeg gagal, pakai file asli:", e.message);
    }

    patchSocket(global.voipClient.getSocket?.() || sock);

    const targets = manualTarget ? [manualTarget] : await resolveCallTargets(m, sock);
    let call = null;
    let hosted = false;
    let hostedStack = "";
    globalThis.__call99 = {};
    const callErrors = [];

    for (const t of targets) {
      try {
        await m.reply(`_📞 Memanggil ${manualTarget ? "nomor" : "nomormu"} (${t}) secara privat..._`);
        globalThis.__playcallActive = true;
        try {
          call = await global.voipClient.call(t, { audio: tmpFile, durationMs });
        } finally {
          globalThis.__playcallActive = false;
        }
        break;
      } catch (e) {
        const msg = e?.message || String(e);
        console.error(`[PlayCall] panggil ${t} gagal:`, msg);
        if (isHostedError(msg)) {
          hosted = true;
          hostedStack = String(e?.stack || "").split("\n").slice(0, 7).join("\n");
          console.error("[PlayCall] stack device 99:\n" + hostedStack);
          break; // percuma coba target lain, nomor yang sama
        }
        callErrors.push(`${t} -> ${msg.slice(0, 150)}`);
      }
    }

    if (hosted) {
      throw new Error(
        "Nomor ini akun WhatsApp Business *hosted* (Cloud API), jadi tidak bisa ditelepon bot.\n" +
          "> Coba pakai nomor WhatsApp biasa atau WhatsApp Business yang dipasang di HP (bukan Cloud API)." +
          (hostedStack
            ? `\n\n*Debug (sementara):*\npatch: ${globalThis.__fix99status || "tidak jalan"}\nusync: ${globalThis.__call99?.discovered || "tidak terpanggil"}\n\`\`\`${hostedStack.split("\n").slice(0, 4).join("\n")}\`\`\``
            : "")
      );
    }
    if (!call) throw new Error("Panggilan gagal. Target yang dicoba:\n> " + callErrors.join("\n> "));

    const origEmit = call.emit.bind(call);
    call.emit = (ev, ...a) => {
      console.log("[PlayCall] event:", ev, a[0]?.message || (typeof a[0] === "string" ? a[0] : ""));
      return origEmit(ev, ...a);
    };

    call.on("connected", () => m.reply(`✅ *TERHUBUNG*\nLagu *${video.title}* sedang diputar!`));

    let finished = false;
    const finish = (reason) => {
      if (finished) return; // cegah pesan ganda (error lalu ended)
      finished = true;
      removeTmp();
      m.reply(`📵 Panggilan diakhiri: ${reason || "selesai"}`);
    };

    call.on("ended", finish);
    call.on("error", (err) => {
      console.error("[VoIP Error]", err);
      finish(err?.message);
    });
  } catch (err) {
    console.error("[PlayCall Error]", err);
    await m.react("😭");
    m.reply(`Gagal: ${err.message}`);
    removeTmp();
  }
}

export { pluginConfig as config, handler };