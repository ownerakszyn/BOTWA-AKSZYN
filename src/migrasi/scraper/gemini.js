// Gemini (teks + gambar) — scraper web Gemini via cookies, TANPA API key dan TANPA lib/gemini.mjs.
// Cookies: media/json/gemini-cookies.json (array [{name,value}], objek {nama:nilai}, atau string "a=b; c=d")
//          atau env GEMINI_COOKIES (isi sama). Wajib ada __Secure-1PSID (+ __Secure-1PSIDTS).
import fs from "node:fs";
import path from "node:path";
import { fetch as undiciFetch, Agent, FormData as UndiciFormData } from "../compat/vendor/undici.js";

// Google kadang mengirim header respons > 16KB (default Node) -> UND_ERR_HEADERS_OVERFLOW.
// Naikkan batas header khusus untuk request ke Google.
const googleAgent = new Agent({ maxHeaderSize: 256 * 1024, connectTimeout: 15000 });
const gfetch = (url, opts = {}) => undiciFetch(url, { ...opts, dispatcher: googleAgent });

const BASE = "https://gemini.google.com";
const GENERATE_URL = `${BASE}/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate`;
const UPLOAD_URL = "https://content-push.googleapis.com/upload";
const COOKIE_FILE = path.join(process.cwd(), "media", "json", "gemini-cookies.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const TOTAL_BUDGET_MS = 55000;
const CALL_TIMEOUT_MS = 28000;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const FALLBACK_MODELS = ["auto", "pro", "thinking"];
const TEXT_ONLY = "Jawab dengan teks saja (jangan membuat gambar).\n\n";

// id model di header x-goog-ext-525001261-jspb. "auto" = tanpa header (default akun).
// ID ini bisa berubah di sisi Google; kalau model tertentu gagal, ambil id terbaru dari request web Gemini.
const MODELS = {
  auto: { name: "Gemini Auto", id: null },
  pro: { name: "Gemini Pro", id: "4af6c7f5da75d65d" },
  thinking: { name: "Gemini Thinking", id: "71c2d248d3b102ff" },
};

const resolveModel = (key) => {
  const k = MODELS[key] ? key : "auto";
  return { key: k, ...MODELS[k] };
};

// ---------- cookies & auth ----------
function loadCookies() {
  let raw = process.env.GEMINI_COOKIES || "";
  if (!raw && fs.existsSync(COOKIE_FILE)) raw = fs.readFileSync(COOKIE_FILE, "utf8");
  raw = raw.trim();
  if (!raw) throw new Error("Cookies Gemini kosong. Isi media/json/gemini-cookies.json atau env GEMINI_COOKIES.");

  let pairs = [];
  try {
    const j = JSON.parse(raw);
    if (Array.isArray(j)) pairs = j.filter((c) => c?.name).map((c) => [c.name, c.value]);
    else if (j && typeof j === "object") pairs = Object.entries(j);
  } catch {
    pairs = raw.split(";").map((s) => s.trim()).filter(Boolean).map((s) => {
      const i = s.indexOf("=");
      return [s.slice(0, i), s.slice(i + 1)];
    });
  }
  if (!pairs.some(([n]) => n === "__Secure-1PSID")) throw new Error("Cookie __Secure-1PSID tidak ditemukan.");
  return pairs.map(([n, v]) => `${n}=${v}`).join("; ");
}

let authCache = null; // { cookie, at, bl, sid, ts }

async function getAuth(force = false) {
  if (!force && authCache && Date.now() - authCache.ts < 10 * 60 * 1000) return authCache;
  const cookie = loadCookies();
  const res = await gfetch(`${BASE}/app`, {
    headers: { Cookie: cookie, "User-Agent": UA },
    signal: AbortSignal.timeout(15000),
  });
  const html = await res.text();
  const at = html.match(/"SNlM0e":"(.*?)"/)?.[1];
  if (!at) throw new Error("Gagal ambil token Gemini (cookies kedaluwarsa / tidak valid).");
  authCache = {
    cookie,
    at,
    bl: html.match(/"cfb2h":"(.*?)"/)?.[1] || "",
    sid: html.match(/"FdrFJe":"(.*?)"/)?.[1] || "",
    ts: Date.now(),
  };
  return authCache;
}

// ---------- gambar ----------
function imageFilename(buf) {
  if (buf?.[0] === 0x89 && buf?.[1] === 0x50) return "image.png";
  if (buf?.[0] === 0x47 && buf?.[1] === 0x49) return "image.gif";
  if (buf?.length > 12 && buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "image.webp";
  return "image.jpg";
}

async function loadImage({ imageBuffer, imageUrl }) {
  if (imageBuffer) {
    const buf = Buffer.isBuffer(imageBuffer) ? imageBuffer : Buffer.from(imageBuffer);
    if (buf.length > MAX_IMAGE_BYTES) throw new Error("Ukuran gambar melebihi 15MB.");
    return buf;
  }
  if (imageUrl) {
    if (!/^https?:\/\//i.test(imageUrl)) throw new Error("imageUrl harus diawali http:// atau https://");
    const r = await fetch(imageUrl, { headers: { "User-Agent": UA, Accept: "image/*" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`Gagal unduh gambar (${r.status})`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_IMAGE_BYTES) throw new Error("Ukuran gambar melebihi 15MB.");
    return buf;
  }
  return null;
}

async function uploadImage(buf, filename) {
  const form = new UndiciFormData();
  form.append("file", new Blob([buf]), filename);
  const res = await gfetch(UPLOAD_URL, {
    method: "POST",
    headers: { "Push-ID": "feeds/mcudyrk2a4khkz", "User-Agent": UA },
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Upload gambar ke Gemini gagal (${res.status})`);
  return (await res.text()).trim();
}

// ---------- request & parse ----------
function parseReply(text) {
  let reply = "";
  for (const line of text.split("\n")) {
    if (!line.startsWith("[")) continue;
    let arr;
    try { arr = JSON.parse(line); } catch { continue; }
    for (const item of arr) {
      if (item?.[0] !== "wrb.fr" || !item[2]) continue;
      try {
        const body = JSON.parse(item[2]);
        const t = body?.[4]?.[0]?.[1]?.[0];
        if (typeof t === "string" && t.length >= reply.length) reply = t;
      } catch {}
    }
  }
  return reply.trim();
}

async function generate({ prompt, auth, modelId, imageRef }) {
  const files = imageRef ? [[[imageRef.path, 1], imageRef.filename]] : null;
  const inner = [[prompt, 0, null, files], null, ["", "", ""]];
  const body = new URLSearchParams({ "f.req": JSON.stringify([null, JSON.stringify(inner)]), at: auth.at });
  const qs = new URLSearchParams({ bl: auth.bl, "f.sid": auth.sid, hl: "en", _reqid: String(Math.floor(Math.random() * 900000) + 100000), rt: "c" });

  const headers = {
    "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
    Origin: BASE,
    Referer: `${BASE}/`,
    "X-Same-Domain": "1",
    "User-Agent": UA,
    Cookie: auth.cookie,
  };
  if (modelId) headers["x-goog-ext-525001261-jspb"] = `[1,null,null,null,"${modelId}",null,null,0,[4]]`;

  const res = await gfetch(`${GENERATE_URL}?${qs}`, { method: "POST", headers, body, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  return parseReply(await res.text());
}

// ---------- logika utama ----------
const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("Gemini tidak merespons (timeout)")), ms))]);

function buildMessage(message, history = []) {
  const parts = [];
  if (Array.isArray(history) && history.length > 0) {
    const historyText = history
      .slice(-10)
      .map((item) => {
        const role = item?.role === "assistant" ? "Assistant" : "User";
        const content = String(item?.content || "").trim();
        return content ? `${role}: ${content}` : "";
      })
      .filter(Boolean)
      .join("\n");
    if (historyText) parts.push(`Riwayat percakapan:\n${historyText}`);
  }
  parts.push(String(message || "").trim());
  return parts.filter(Boolean).join("\n\n").trim();
}

async function askGemini({ message, instruction, model, image }) {
  const prompt = (image ? "" : TEXT_ONLY) + (instruction ? `${instruction}\n\n` : "") + message;
  const first = resolveModel(model || "auto");
  const chain = [first, ...FALLBACK_MODELS.filter((k) => k !== first.key).map(resolveModel)];

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  let lastErr = new Error("Gemini tidak mengembalikan jawaban");
  let refreshed = false;
  let imageRef = null;

  for (const m of chain) {
    const left = deadline - Date.now();
    if (left < 8000) break;
    try {
      const auth = await getAuth(false);
      if (image && !imageRef) {
        const filename = imageFilename(image);
        imageRef = { path: await uploadImage(image, filename), filename };
      }
      const reply = await withTimeout(
        generate({ prompt, auth, modelId: m.id, imageRef }),
        Math.min(CALL_TIMEOUT_MS, left),
      );
      if (reply) return { text: reply, model: m.name };
      lastErr = new Error("Gemini tidak mengembalikan jawaban");
    } catch (e) {
      lastErr = e;
      if (!refreshed) {
        refreshed = true;
        try { await getAuth(true); } catch (_) {}
      }
    }
  }
  throw lastErr;
}

/**
 * gemini({ message, instruction?, history?, model?, imageBuffer?, imageUrl? })
 * Teks dan gambar lewat satu fungsi.
 */
async function gemini(input = {}) {
  const payload = typeof input === "string" ? { message: input } : input || {};
  const { message, instruction = "", history = [], model, imageBuffer = null, imageUrl = null } = payload;

  if (!message) throw new Error("Message is required.");

  const image = await loadImage({ imageBuffer, imageUrl });
  const { text, model: modelName } = await askGemini({
    message: buildMessage(message, history),
    instruction,
    model,
    image,
  });

  return { text, raw: text, model: modelName || "gemini", sessionId: null };
}

export { gemini as chat };
export default gemini;