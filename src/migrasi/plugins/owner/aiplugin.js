// Bot AI bikin plugin: owner kasih deskripsi -> Gemini nulis kode (pakai plugins/ai/pluginexample.js sebagai template)
// -> divalidasi -> dikirim sebagai DRAFT -> owner konfirmasi dulu baru dipasang & di-hot-reload.
// Kode buatan AI tidak pernah langsung aktif tanpa persetujuan owner.
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { hotReloadPlugin } from "../../compat/lib/plugins.js";
import gemini from "../../scraper/gemini.js";
import { sendBot } from "../../compat/lib/gemini-confirm.js";
import te from "../../compat/lib/error.js";

const pluginConfig = {
  name: "aiplugin",
  alias: ["buatplugin", "genplugin", "botplugin"],
  category: "owner",
  description: "Bot AI membuat plugin baru dari deskripsi (draft dulu, owner yang menyetujui)",
  usage: ".aiplugin <deskripsi plugin> | .aiplugin ok | .aiplugin batal",
  example: ".aiplugin plugin cek cuaca kota pakai api open-meteo",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 15,
  energi: 0,
  isEnabled: true,
};

const ROOT = process.cwd();
const PLUGINS_DIR = path.join(ROOT, "plugins");
const DRAFT_DIR = path.join(ROOT, "data", "plugin-drafts");
const TEMPLATE_PATH = path.join(PLUGINS_DIR, "ai", "pluginexample.js");
const DRAFT_TTL_MS = 15 * 60 * 1000;
const drafts = new Map(); // sender -> { name, category, file, createdAt }

// Penjaga dasar (bukan sandbox!): tolak pola berbahaya, sisanya wajib direview owner.
const BLOCKED = [
  [/child_process|\bexecSync\b|\bspawn(Sync)?\s*\(|\bexec\s*\(/, "menjalankan perintah shell"],
  [/\beval\s*\(|new\s+Function\s*\(/, "eval / new Function"],
  [/process\.exit|process\.kill/, "mematikan proses bot"],
  [/process\.env/, "membaca environment/secret"],
  [/config\.js/, "mengimpor config.js (berisi key/secret)"],
  [/fs\.(promises\.)?(rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync|writeFile|writeFileSync|appendFile|appendFileSync|rename|renameSync)\b/, "menulis/menghapus file"],
  [/gemini-cookies|\/session|creds\.json/i, "menyentuh cookies/session"],
];

const FALLBACK_TEMPLATE = `import te from "../../compat/lib/error.js";
const pluginConfig = { name: "contoh", alias: [], category: "ai", description: "...", usage: ".contoh", example: ".contoh hai",
  isOwner: false, isPremium: false, isGroup: false, isPrivate: false, cooldown: 10, energi: 1, isEnabled: true };
async function handler(m, { sock }) {
  await m.react("🕕");
  try { await m.reply("halo"); await m.react("✅"); }
  catch (e) { console.error(e); await m.react("☢"); m.reply(te(m.prefix, m.command, m.pushName)); }
}
export { pluginConfig as config, handler };`;

const GEN_RULES = `
Kamu menulis SATU file plugin WhatsApp bot (ESM, Node 22) mengikuti TEMPLATE yang diberikan.
ATURAN WAJIB:
- Keluarkan KODE SAJA dalam satu blok \`\`\`js ... \`\`\`, tanpa penjelasan.
- Wajib: const pluginConfig = {...} (name huruf kecil/angka/strip, category, description, usage, example, isEnabled: true)
  dan async function handler(m, { sock }) lalu di akhir: export { pluginConfig as config, handler };
- Pakai m.args, m.reply(), m.react(), m.prefix, sock.sendMessage(m.chat, ..., { quoted: m }).
- Untuk request HTTP pakai axios atau fetch bawaan Node. Tanpa API key berbayar; kalau perlu key, pakai API publik tanpa key.
- Untuk balasan bergaya Bot AI (petakilan, bisa kirim foto) boleh pakai:
  import { sendBot } from "../../compat/lib/gemini-confirm.js";
- DILARANG: child_process, eval, new Function, process.env, process.exit, import config.js,
  menulis/menghapus file, menyentuh session/cookies.
- Tangani error dengan try/catch seperti di template.
`.trim();

const ensureDir = (d) => fs.mkdirSync(d, { recursive: true });

function extractCode(raw) {
  const text = String(raw || "");
  const blocks = [...text.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map((b) => b[1]);
  const code = blocks.length ? blocks.sort((a, b) => b.length - a.length)[0] : text;
  return code.trim();
}

function inspect(code) {
  const name = code.match(/name:\s*['"`]([^'"`]+)['"`]/)?.[1]?.toLowerCase().replace(/[^a-z0-9-]/g, "");
  const category = code.match(/category:\s*['"`]([^'"`]+)['"`]/)?.[1]?.toLowerCase().replace(/[^a-z0-9]/g, "");
  const problems = [];
  if (!name) problems.push("pluginConfig.name tidak ditemukan");
  if (!/export\s*\{[^}]*\bconfig\b[^}]*\bhandler\b|export\s*\{[^}]*\bhandler\b[^}]*\bconfig\b/.test(code)) {
    problems.push("export { pluginConfig as config, handler } tidak ditemukan");
  }
  if (!/function\s+handler\s*\(/.test(code) && !/handler\s*=/.test(code)) problems.push("fungsi handler tidak ditemukan");
  for (const [re, why] of BLOCKED) if (re.test(code)) problems.push(`diblokir: ${why}`);
  return { name, category, problems };
}

function syntaxCheck(code) {
  return new Promise((resolve) => {
    ensureDir(DRAFT_DIR);
    const tmp = path.join(DRAFT_DIR, `.check-${Date.now()}.mjs`);
    fs.writeFileSync(tmp, code);
    execFile(process.execPath, ["--check", tmp], { timeout: 10000 }, (err, _o, stderr) => {
      fs.rmSync(tmp, { force: true });
      resolve(err ? String(stderr || err.message).split("\n").slice(0, 4).join("\n") : null);
    });
  });
}

function loadTemplate() {
  try { return fs.readFileSync(TEMPLATE_PATH, "utf8"); } catch { return FALLBACK_TEMPLATE; }
}

async function generate(description, feedback = "") {
  const message =
    `TEMPLATE (pluginexample.js):\n\`\`\`js\n${loadTemplate()}\n\`\`\`\n\n` +
    `PERMINTAAN PLUGIN:\n${description}\n` +
    (feedback ? `\nPERBAIKI, kode sebelumnya bermasalah:\n${feedback}\n` : "");
  const res = await gemini({ message, instruction: GEN_RULES });
  return extractCode(res.text);
}

function cleanupDrafts() {
  const now = Date.now();
  for (const [k, d] of drafts) if (now - d.createdAt > DRAFT_TTL_MS) { fs.rmSync(d.file, { force: true }); drafts.delete(k); }
}

async function install(m, sock) {
  const d = drafts.get(m.sender);
  if (!d) return m.reply("Tidak ada draft aktif. Buat dulu: .aiplugin <deskripsi>");

  const category = fs.existsSync(path.join(PLUGINS_DIR, d.category)) ? d.category : "other";
  ensureDir(path.join(PLUGINS_DIR, category));
  let name = d.name;
  let target = path.join(PLUGINS_DIR, category, `${name}.js`);
  for (let i = 2; fs.existsSync(target); i++) { // jangan menimpa plugin lain
    name = `${d.name}${i}`;
    target = path.join(PLUGINS_DIR, category, `${name}.js`);
  }
  const code = fs.readFileSync(d.file, "utf8").replace(/(name:\s*['"`])[^'"`]+(['"`])/, `$1${name}$2`);
  fs.writeFileSync(target, code);
  fs.rmSync(d.file, { force: true });
  drafts.delete(m.sender);

  const result = await hotReloadPlugin(target).catch((e) => ({ success: false, error: e.message }));
  await sendBot(
    sock, m.chat,
    { event: "plugin_dipasang", nama: name, folder: category, perintah: `${m.prefix}${name}`, berhasil_dimuat: !!result.success, error: result.error || null },
    result.success
      ? `✅ Plugin *${name}* terpasang di plugins/${category}/. Coba: ${m.prefix}${name}`
      : `⚠️ File tersimpan di plugins/${category}/${name}.js tapi gagal dimuat: ${result.error}`,
    { quoted: m },
  );
}

async function handler(m, { sock }) {
  const arg = m.args.join(" ").trim();
  cleanupDrafts();

  if (!arg) {
    return m.reply(
      `🤪 *AI PLUGIN*\n\n> Bot AI bikin plugin dari deskripsi kamu\n\n` +
        `*${m.prefix}aiplugin <deskripsi>* — buat draft\n` +
        `*${m.prefix}aiplugin ok* — pasang draft\n` +
        `*${m.prefix}aiplugin batal* — buang draft\n\n` +
        `*CONTOH:*\n> ${m.prefix}aiplugin plugin cek cuaca kota pakai api open-meteo`,
    );
  }

  const cmd = arg.toLowerCase();
  if (["ok", "pasang", "setuju", "install"].includes(cmd)) return install(m, sock);
  if (["batal", "cancel", "hapus"].includes(cmd)) {
    const d = drafts.get(m.sender);
    if (d) { fs.rmSync(d.file, { force: true }); drafts.delete(m.sender); }
    return m.reply(d ? "🗑️ Draft dibuang." : "Tidak ada draft aktif.");
  }

  await m.react("🕕");
  try {
    let code = await generate(arg);
    let info = inspect(code);
    let syntaxErr = info.problems.length ? null : await syntaxCheck(code);

    // satu kali percobaan perbaikan otomatis
    if (info.problems.length || syntaxErr) {
      code = await generate(arg, [...info.problems, syntaxErr].filter(Boolean).join("\n"));
      info = inspect(code);
      syntaxErr = info.problems.length ? null : await syntaxCheck(code);
    }

    if (info.problems.length || syntaxErr) {
      await m.react("❌");
      return m.reply(`❌ *Draft gagal lolos validasi*\n\n${[...info.problems, syntaxErr].filter(Boolean).map((p) => `> ${p}`).join("\n")}\n\nCoba deskripsi yang lebih jelas.`);
    }

    ensureDir(DRAFT_DIR);
    const file = path.join(DRAFT_DIR, `${m.sender.split("@")[0]}-${info.name}.js`);
    fs.writeFileSync(file, code);
    drafts.set(m.sender, { name: info.name, category: info.category || "other", file, createdAt: Date.now() });

    await sock.sendMessage(
      m.chat,
      { document: Buffer.from(code), mimetype: "text/javascript", fileName: `${info.name}.js`, caption: `📦 Draft plugin *${info.name}* (${code.split("\n").length} baris)` },
      { quoted: m },
    );
    await sendBot(
      sock, m.chat,
      { event: "draft_plugin_siap", nama: info.name, folder: info.category || "other", instruksi: `suruh owner REVIEW kodenya dulu, lalu ketik ${m.prefix}aiplugin ok untuk pasang atau ${m.prefix}aiplugin batal untuk buang (berlaku 15 menit)` },
      `📦 Draft *${info.name}* siap. Review kodenya dulu ya.\n\nPasang: *${m.prefix}aiplugin ok*\nBuang: *${m.prefix}aiplugin batal*\n(berlaku 15 menit)`,
      { quoted: m },
    );
    await m.react("✅");
  } catch (e) {
    console.error(e);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };