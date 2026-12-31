/**
 * Port plugin sumber v2.4.8 ke format bot ini.
 *
 * - Menyalin semua plugin, helper, scraper, dan data statis JSON yang boleh diport.
 * - Menulis ulang import ke lapisan compat/vendor.
 * - Membersihkan branding sumber, nomor sumber, dan tampilan kotak sumber.
 * - Menyusun manifest dengan status aktif/nonaktif/NSFW dan alasan.
 * - Perintah bot lama selalu menang saat terjadi bentrok nama/alias.
 *
 * Skrip ini alat pengembangan; sumber hasil unzip ada di data/\x69chigo-src (gitignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';

const root = process.cwd();
const srcRoot = path.resolve(root, process.argv[2] || 'data/\x69chigo-src');
const pluginsSrc = path.join(srcRoot, 'plugins');
const scraperSrc = path.join(srcRoot, 'src/scraper');
const dataSrc = path.join(srcRoot, 'src/data');
const outRoot = path.join(root, 'src/migrasi');
const pluginsOut = path.join(outRoot, 'plugins');
const scraperOut = path.join(outRoot, 'scraper');
const dataOut = path.join(outRoot, 'data');
const compatLibOut = path.join(outRoot, 'compat/lib');
const compatVendorOut = path.join(outRoot, 'compat/vendor');

const builtins = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`), 'v8']);

// ---------------------------------------------------------------------------
// util nama & branding
// ---------------------------------------------------------------------------
function caseReplace(word, upper, title, lower) {
  const text = String(word);
  if (/^[A-Z0-9_]+$/.test(text)) return upper;
  if (/^[A-Z]/.test(text) && !/^[A-Z][a-z]/.test(text)) return title;
  if (/^[A-Z]/.test(text)) return title;
  return lower;
}

function scrubBrand(value) {
  let text = String(value);
  text = text
    .replace(/cdn-\x69chigo\.web\.id/gi, 'cdn.bot.invalid')
    .replace(/\x69chigostore\.my\.id/gi, 'store.bot.invalid')
    .replace(/api-cloud\.my\.id/gi, 'api.bot.invalid')
    .replace(/www\.\x69chigo[^\s'"`]*/gi, 'bot.invalid')
    .replace(/https?:\/\/[^\s'"`]*\x69chigo[^\s'"`]*/gi, 'https://bot.invalid')
    .replace(/6281549501054/g, '0000000000')
    .replace(/62883886796864/g, '0000000000')
    .replace(/6281234567890/g, '0000000000')
    .replace(/081524385851/g, '0000000000')
    .replace(/\x4bazehaya/gi, (m) => caseReplace(m, 'DEVELOPER', 'Developer', 'developer'))
    .replace(/\x4bazeey/gi, (m) => caseReplace(m, 'OWNER', 'Owner', 'owner'))
    .replace(/\x4burosaki/gi, (m) => caseReplace(m, 'BOT', 'Bot', 'bot'))
    .replace(/Synox\x49chigo/gi, (m) => caseReplace(m, 'SYNOXBOT', 'SynoxBot', 'synoxbot'))
    .replace(/\x69chigo/gi, (m) => caseReplace(m, 'BOT', 'Bot', 'bot'))
    .replace(/\x6baze/gi, (m) => caseReplace(m, 'BOT', 'Bot', 'bot'))
    .replace(/\x6caso/gi, (m) => caseReplace(m, 'ADMIN', 'Admin', 'admin'))
    .replace(/Ourin/gi, (m) => caseReplace(m, 'UPSTREAM', 'Upstream', 'upstream'));

  // Buang kotak/dekorasi khas tampilan sumber; ganti dengan pemisah netral.
  text = text
    .replace(/╭─「\s*✦\s*/g, '')
    .replace(/╭─「\s*/g, '')
    .replace(/╭─/g, '')
    .replace(/╰┈+/g, '')
    .replace(/╰─+/g, '')
    .replace(/┈+/g, '')
    .replace(/─{3,}/g, '---')
    .replace(/\s*」/g, '')
    .replace(/^[ \t]*│[ \t]?/gm, '• ')
    .replace(/^[ \t]*├[ \t]?/gm, '• ')
    .replace(/✦/g, '')
    .replace(/☘︎\s*݁˖/g, '•')
    .replace(/݁˖/g, '');

  // URL channel/website sumber tanpa brand tapi jelas milik sumber.
  text = text.replace(/whatsapp\.com\/channel\/[0-9A-Za-z]+/g, 'whatsapp.com/channel/000000000000000000');
  return text;
}

function scrubFileName(name) {
  let base = name.replace(/\.js$/i, '');
  base = base
    .replace(/\x4bazehaya/gi, 'dev')
    .replace(/\x4bazeey/gi, 'owner')
    .replace(/\x4burosaki/gi, 'bot')
    .replace(/Synox\x49chigo/gi, 'synoxbot')
    .replace(/\x69chigo/gi, 'bot')
    .replace(/\x6baze/gi, 'bot')
    .replace(/\x6caso/gi, 'admin')
    .replace(/ourin/gi, 'upstream');
  base = base.replace(/bot-?bot+/g, 'bot').replace(/^botbot/i, 'bot');
  const ext = /\.cjs$/i.test(name) ? '.cjs' : '.js';
  if (ext === '.cjs') base = base.replace(/\.cjs$/i, '');
  return `${base || 'file'}${ext}`;
}

function mapLibName(file) {
  let name = path.basename(file, '.js');
  name = name.replace(/^\x69chigo-/i, '');
  name = scrubFileName(name).replace(/\.js$/, '');
  return `${name}.js`;
}

function mapVendorName(pkg) {
  const known = {
    '\x69chigo': 'baileys.js',
    '@ffmpeg-installer/ffmpeg': 'ffmpeg-installer.js',
    '@everapi/numlookupapi-js': 'numlookupapi.js',
    '@napi-rs/canvas': 'canvas.js'
  };
  if (known[pkg]) return known[pkg];
  const clean = pkg
    .replace(/^@/, '')
    .replace(/\//g, '-')
    .replace(/^\x69chigo-/i, '')
    .replace(/\x4bazehaya/gi, 'dev')
    .replace(/\x6baze/gi, 'bot')
    .replace(/\x69chigo/gi, 'bot')
    .replace(/[^a-zA-Z0-9._-]/g, '-');
  return `${clean}.js`;
}

// ---------------------------------------------------------------------------
// kumpulkan file sumber & peta target
// ---------------------------------------------------------------------------
function walk(dir, ext = '.js') {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, ext));
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

const pluginSourceFiles = walk(pluginsSrc, '.js');
const scraperSourceFiles = walk(scraperSrc, '.js');
const dataSourceFiles = walk(dataSrc, '.json');

const virtualToTargetRel = new Map(); // 'src/plugins/...' -> 'plugins/...' (relatif ke outRoot)
const usedTargets = new Set();
const renameNotes = [];

function uniqueTarget(preferredRel) {
  if (!usedTargets.has(preferredRel)) {
    usedTargets.add(preferredRel);
    return preferredRel;
  }
  const dir = path.posix.dirname(preferredRel);
  const ext = path.posix.extname(preferredRel);
  const base = path.posix.basename(preferredRel, ext);
  let index = 2;
  while (usedTargets.has(`${dir}/${base}-${index}${ext}`)) index += 1;
  const chosen = `${dir}/${base}-${index}${ext}`;
  usedTargets.add(chosen);
  return chosen;
}

for (const full of pluginSourceFiles) {
  const relSource = path.relative(srcRoot, full).split(path.sep).join('/'); // plugins/cat/file.js
  const virtual = relSource;
  const dir = path.posix.dirname(relSource);
  const file = path.posix.basename(relSource);
  const clean = scrubFileName(file);
  if (clean !== file) renameNotes.push(`${relSource} -> ${dir}/${clean}`);
  const targetRel = uniqueTarget(`${dir}/${clean}`);
  virtualToTargetRel.set(virtual, targetRel);
}
for (const full of scraperSourceFiles) {
  const relSource = path.relative(path.join(srcRoot, 'src'), full).split(path.sep).join('/'); // scraper/file.js
  const virtual = `src/${relSource}`;
  const dir = path.posix.dirname(relSource);
  const file = path.posix.basename(relSource);
  const clean = scrubFileName(file);
  if (clean !== file) renameNotes.push(`src/${relSource} -> src/${dir}/${clean}`);
  const targetRel = uniqueTarget(`${dir}/${clean}`);
  virtualToTargetRel.set(virtual, targetRel);
}

function targetAbs(targetRel) {
  return path.join(outRoot, targetRel);
}
function relativeImport(fromTargetAbs, toAbs) {
  let rel = path.relative(path.dirname(fromTargetAbs), toAbs).split(path.sep).join('/');
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

const unresolved = new Set();

function resolveSpecifier(fromVirtual, spec, fromTargetAbs) {
  if (!spec || spec.includes('${') || spec.includes('\n') || spec.includes(' ') || spec.startsWith('http')) return null;
  if (spec.startsWith('node:')) return null;
  if (spec.startsWith('.')) {
    const cleanSpec = spec.split('?')[0];
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromVirtual), cleanSpec));
    if (resolved === 'config.js') return relativeImport(fromTargetAbs, path.join(outRoot, 'adapters/config.js'));
    if (virtualToTargetRel.has(resolved)) return relativeImport(fromTargetAbs, targetAbs(virtualToTargetRel.get(resolved)));
    if (resolved.startsWith('src/lib/') || resolved.includes('/src/lib/')) {
      const baseName = resolved.split('/').pop();
      const libFile = /\.cjs$/i.test(baseName) ? scrubFileName(baseName) : mapLibName(baseName);
      return relativeImport(fromTargetAbs, path.join(compatLibOut, libFile));
    }
    if (resolved.startsWith('src/scraper/')) {
      const libFile = path.basename(resolved);
      const mappedRel = `scraper/${scrubFileName(libFile)}`;
      if (virtualToTargetRel.has(resolved)) return relativeImport(fromTargetAbs, targetAbs(virtualToTargetRel.get(resolved)));
      return relativeImport(fromTargetAbs, targetAbs(mappedRel));
    }
    if (resolved.startsWith('src/spr/')) return relativeImport(fromTargetAbs, path.join(outRoot, 'compat/spr.js'));
    if (resolved === 'src/connection.js') return relativeImport(fromTargetAbs, path.join(outRoot, 'compat/connection.js'));
    if (resolved.startsWith('src/data/')) return relativeImport(fromTargetAbs, path.join(dataOut, path.basename(resolved)));
    if (resolved.startsWith('case/')) return relativeImport(fromTargetAbs, path.join(outRoot, 'compat/case.js'));
    unresolved.add(`${fromVirtual} -> ${spec} (${resolved})`);
    return null;
  }
  if (builtins.has(spec)) return null;
  if (spec.startsWith('@/')) return null;
  const vendorFile = mapVendorName(spec);
  const vendorAbs = path.join(compatVendorOut, vendorFile);
  if (!fs.existsSync(vendorAbs)) {
    // Buat stub darurat; generator stub seharusnya sudah membuat yang utama.
    fs.writeFileSync(
      vendorAbs,
      `import { unavailable } from '../lib/_stub.js';\nexport default unavailable(${JSON.stringify(spec)});\nexport * from 'baileys';\n`
    );
  }
  return relativeImport(fromTargetAbs, vendorAbs);
}

function rewriteImports(code, fromVirtual, fromTargetAbs) {
  return code.replace(
    /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"])([^'"\n]+)\2/g,
    (whole, prefix, quote, spec) => {
      const mapped = resolveSpecifier(fromVirtual, spec, fromTargetAbs);
      if (!mapped) return whole;
      return `${prefix}${quote}${mapped}${quote}`;
    }
  );
}

// ---------------------------------------------------------------------------
// info konfigurasi plugin
// ---------------------------------------------------------------------------
function unescapeString(value) {
  return String(value)
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function extractString(code, key) {
  const re = new RegExp(`${key}\\s*:\\s*(['"\`])((?:\\\\.|(?!\\1)[\\s\\S])*?)\\1`);
  const match = re.exec(code);
  return match ? unescapeString(match[2]) : '';
}

function extractArray(code, key) {
  const re = new RegExp(`${key}\\s*:\\s*\\[([\\s\\S]*?)\\]`);
  const match = re.exec(code);
  if (!match) return [];
  const items = [];
  const itemRe = /(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
  let m;
  while ((m = itemRe.exec(match[1]))) items.push(unescapeString(m[2]));
  return items;
}

function extractBool(code, key) {
  const match = new RegExp(`${key}\\s*:\\s*(true|false)`).exec(code);
  return match ? match[1] === 'true' : null;
}

function extractNumber(code, key) {
  const match = new RegExp(`${key}\\s*:\\s*(\\d+(?:\\.\\d+)?)`).exec(code);
  return match ? Number(match[1]) : null;
}

function extractConfig(code) {
  // Batasi pencarian ke blok konfigurasi plugin agar nama file/helper di dalam
  // fungsi (mis. "image.jpg") tidak terbaca sebagai nama perintah.
  let scope = code;
  const blockMatch =
    /(?:export\s+)?const\s+(?:pluginConfig|config)\s*=\s*\{([\s\S]*?)\n\s*\}/.exec(code) ||
    /(?:export\s+)?const\s+(?:pluginConfig|config)\s*=\s*Object\.assign\(([\s\S]*?)\);/.exec(code);
  if (blockMatch) scope = blockMatch[1];
  let name = extractString(scope, 'name');
  let fromGame = false;
  if (!name) {
    const gameMatch = /games\.register\(\s*['"]([^'"]+)['"]/.exec(code) || /games\.createPlugin\(\s*['"]([^'"]+)['"]/.exec(code);
    if (gameMatch) {
      name = gameMatch[1];
      fromGame = true;
    }
  }
  const aliasMatch = /alias\s*:\s*\[([\s\S]*?)\]/.exec(scope);
  const alias = aliasMatch ? [...aliasMatch[1].matchAll(/(['"`])([^'"`]+)\1/g)].map((m) => m[2]) : [];
  let description = extractString(scope, 'description');
  if (fromGame && !description) {
    const descMatch = new RegExp(`games\\.register\\(\\s*['"]${name.replace(/[.*+?^${}()|[\]\\\\]/g, '\\\\$&')}['"]\\s*,\\s*\\{([\\s\\S]*?)\\}\\s*\\)`).exec(code);
    if (descMatch) description = extractString(descMatch[1], 'description');
  }
  const hasConfigExport = /export\s+(?:default|const\s+config\s*=|const\s+pluginConfig\s*=)|\bexport\s+\{[^}]*\b(?:config|pluginConfig)\b/.test(code);
  const hasHandler = /export\s+(?:default\s+)?(?:async\s+)?function\s+handler|\bhandler\b\s*[=,}]|\bhandler\s*\(/.test(code);
  return {
    name: name || '',
    alias,
    description: description || '',
    usage: extractString(scope, 'usage'),
    example: extractString(scope, 'example'),
    cooldown: extractNumber(scope, 'cooldown'),
    isOwner: extractBool(scope, 'isOwner') === true,
    isGroup: extractBool(scope, 'isGroup') === true,
    isPrivate: extractBool(scope, 'isPrivate') === true,
    isPremium: extractBool(scope, 'isPremium') === true,
    isEnabled: extractBool(scope, 'isEnabled'),
    hasConfigExport,
    hasHandler,
    fromGame
  };
}

function rewritePrefixExamples(code, cfg) {
  const names = [cfg.name, ...cfg.alias].filter(Boolean).map((item) => String(item).toLowerCase());
  if (!names.length) return code;
  const sorted = [...new Set(names)].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(^|[\\s(\\[])[.!](${sorted.map((item) => item.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')).join('|')})(?![A-Za-z0-9_-])`, 'g');
  return code.replace(/(['"`])((?:\\\\.|(?!\\1)[\\s\\S])*?)\\1/g, (whole, quote, inner) => {
    const replaced = inner.replace(pattern, (match, before, cmd) => {
      const prefixText = quote === '`' ? '${m.prefix}' : '!';
      return `${before}${prefixText}${cmd}`;
    });
    return `${quote}${replaced}${quote}`;
  });
}

// ---------------------------------------------------------------------------
// aturan nonaktif / skip / NSFW
// ---------------------------------------------------------------------------
const SKIPPED_CATEGORIES = {
  bug: 'alat abuse/eksploit yang melanggar kebijakan platform'
};

const DISABLED_SOURCE_FILES = {
  'main/menu.js': 'menu sumber tidak dipakai; menu bot ini sudah ada',
  'main/menu2.js': 'menu sumber tidak dipakai; menu bot ini sudah ada',
  'main/allmenu.js': 'tampilan semua menu sumber tidak dipakai di bot ini',
  'main/menucat.js': 'tampilan menu kategori sumber tidak dipakai di bot ini',
  'main/menucat2.js': 'tampilan menu kategori sumber tidak dipakai di bot ini',
  'main/guide.js': 'panduan tampilan sumber tidak dipakai; pakai menu bot ini',
  'main/rules.js': 'aturan milik bot sumber tidak cocok',
  'main/portal.js': 'portal milik bot sumber',
  'main/owner.js': 'identitas owner sumber; owner bot ini sudah ada',
  'main/owner2.js': 'identitas owner sumber; owner bot ini sudah ada',
  'main/owner3.js': 'identitas owner sumber; owner bot ini sudah ada',
  'main/ownerprofile.js': 'identitas owner sumber; owner bot ini sudah ada',
  'main/script.js': 'tautan skrip sumber',
  'main/sc.js': 'daftar perintah sumber; perintah bot ini sudah ada',
  'main/sc2.js': 'daftar perintah sumber; perintah bot ini sudah ada',
  'main/contact2.js': 'kontak sumber',
  'main/tqto.js': 'kredit sumber; lihat CREDITS.md',
  'main/benefitowner.js': 'info benefit sumber',
  'main/benefitpremium.js': 'info benefit sumber',
  'main/community.js': 'komunitas sumber',
  'main/totalfitur.js': 'daftar fitur sumber; menu bot ini sudah ada',
  'main/totalfitur2.js': 'daftar fitur sumber; menu bot ini sudah ada',
  'main/search.js': 'pencarian fitur berbasis menu sumber',
  'main/carifitur.js': 'pencarian fitur berbasis menu sumber',
  'main/jadibot.js': 'jadibot bot ini sudah ada di !jadibot',
  'main/stopjadibot.js': 'jadibot bot ini sudah ada di !jadibot',
  'main/gacha.js': 'gacha bergaya menu sumber; tampilan menu bot ini dipakai',
  'main/rss.js': 'menu RSS sumber',
  'main/system.js': 'info sistem sumber',
  'main/dashboard.js': 'dashboard sumber',
  'main/carousel.js': 'carousel menu sumber'
};

function isNsfwSource(sourceKey, cfg) {
  const hay = `${sourceKey} ${cfg.name} ${cfg.description}`.toLowerCase();
  if (['anime/mywaifu.js', 'ai/ainsfw.js', 'canvas/fake-xnxx.js', 'ai/nsfw.js', 'cecan/nsfw.js'].includes(sourceKey)) return true;
  return /\b(nsfw|18\+|bokep|porn|xnxx|xxx|hentai|nude|telanjang)\b/.test(hay);
}

const EXPLICIT_DISABLED_PATHS = {
  'jpm/jpm.js': 'bot ini sudah punya fitur !jpm',
  'pushkontak/pushkontak.js': 'rawan spam; gunakan fitur jpm bot ini',
  'owner/exec.js': 'pemilik sudah punya perintah terminal bot ini? tetap dibatasi owner',
  'owner/eval.js': 'dibatasi owner; tetap tersedia hanya untuk owner',
  'group/botmode.js': 'file helper, bukan perintah'
};
// exec/eval sengaja tidak dinonaktifkan; entri di atas hanya catatan.

// ---------------------------------------------------------------------------
// port file
// ---------------------------------------------------------------------------
fs.rmSync(pluginsOut, { recursive: true, force: true });
fs.rmSync(scraperOut, { recursive: true, force: true });
fs.rmSync(dataOut, { recursive: true, force: true });
fs.mkdirSync(pluginsOut, { recursive: true });
fs.mkdirSync(scraperOut, { recursive: true });
fs.mkdirSync(dataOut, { recursive: true });

// modul CJS pendamping (disalin dengan pembersihan branding)
if (fs.existsSync(path.join(srcRoot, 'src/lib'))) {
  for (const name of fs.readdirSync(path.join(srcRoot, 'src/lib')).filter((item) => item.endsWith('.cjs'))) {
    let cjs = fs.readFileSync(path.join(srcRoot, 'src/lib', name), 'utf8');
    cjs = scrubBrand(cjs).replace(/require\(\s*['"]axios['"]\s*\)/g, "require('./axios-cjs.cjs')");
    fs.mkdirSync(compatLibOut, { recursive: true });
    fs.writeFileSync(path.join(compatLibOut, scrubFileName(name)), cjs);
  }
}

// data statis
const copiedData = [];
for (const full of dataSourceFiles) {
  const base = path.basename(full);
  if (/autoanime_winbu_(sent|state)/i.test(base)) continue;
  fs.copyFileSync(full, path.join(dataOut, base));
  copiedData.push(base);
}

// scraper
let scraperCount = 0;
for (const full of scraperSourceFiles) {
  const relSource = path.relative(path.join(srcRoot, 'src'), full).split(path.sep).join('/');
  const virtual = `src/${relSource}`;
  const targetRel = virtualToTargetRel.get(virtual);
  const target = targetAbs(targetRel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let code = fs.readFileSync(full, 'utf8');
  const fromVirtual = virtual;
  code = rewriteImports(code, fromVirtual, target);
  code = scrubBrand(code);
  fs.writeFileSync(target, code);
  scraperCount += 1;
}

// override manual untuk file sumber yang rusak/terpotong
const overridesDir = path.join(root, 'scripts/overrides');
if (fs.existsSync(overridesDir)) {
  for (const rel of walk(overridesDir, '.js')) {
    const target = path.join(outRoot, path.relative(overridesDir, rel));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(rel, target);
  }
}

// builtin commands
const builtinFile = path.join(root, 'data/builtin-commands.txt');
const builtin = new Set(
  fs.existsSync(builtinFile)
    ? fs
        .readFileSync(builtinFile, 'utf8')
        .split(/\s+/)
        .map((line) => line.trim().toLowerCase())
        .filter(Boolean)
    : []
);
const RESERVED_ALIAS = new Set(['menu', 'help', 'start', 'allmenu', 'jadibot', 'migrasi']);
const claimed = new Set([...builtin, ...RESERVED_ALIAS]);

const manifestPlugins = [];
const skipped = [];
const summary = { categories: {}, copiedPlugins: 0, active: 0, disabled: 0, nsfw: 0, noNameFiles: [] };

for (const full of pluginSourceFiles) {
  const relSource = path.relative(pluginsSrc, full).split(path.sep).join('/'); // cat/file.js
  const category = relSource.includes('/') ? relSource.split('/')[0] : 'other';
  const sourceKey = relSource;
  const virtual = `plugins/${relSource}`;
  const targetRel = virtualToTargetRel.get(virtual);
  const target = targetAbs(targetRel);

  if (SKIPPED_CATEGORIES[category]) {
    skipped.push({ source: sourceKey, reason: SKIPPED_CATEGORIES[category] });
    continue;
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  let code = fs.readFileSync(full, 'utf8');
  code = rewriteImports(code, virtual, target);
  code = scrubBrand(code);
  let cfg = extractConfig(code);
  code = rewritePrefixExamples(code, cfg);
  // Tulis dulu; manifest final ditentukan di bawah.
  fs.writeFileSync(target, code);
  summary.copiedPlugins += 1;
  summary.categories[category] = (summary.categories[category] || 0) + 1;

  const isHelper = !cfg.name || (!cfg.hasHandler && !cfg.fromGame && !cfg.hasConfigExport);
  if (isHelper) {
    if (!cfg.name) summary.noNameFiles.push(sourceKey);
    continue;
  }

  const entry = {
    file: targetRel,
    category,
    name: cfg.name.toLowerCase(),
    alias: cfg.alias.map((item) => item.toLowerCase()).filter((item) => item && item !== cfg.name.toLowerCase()),
    description: cfg.description,
    ownerOnly: cfg.isOwner || isNsfwSource(sourceKey, cfg),
    nsfw: isNsfwSource(sourceKey, cfg),
    disabled: false,
    reason: ''
  };

  if (cfg.isEnabled === false) {
    entry.disabled = true;
    entry.reason = 'dimatikan di sumber';
  } else if (DISABLED_SOURCE_FILES[sourceKey]) {
    entry.disabled = true;
    entry.reason = DISABLED_SOURCE_FILES[sourceKey];
  } else if (category === 'store') {
    entry.disabled = true;
    entry.reason = 'bot ini sudah punya toko sendiri';
  } else if (category === 'jpm') {
    entry.disabled = true;
    entry.reason = 'bot ini sudah punya fitur jpm';
  } else if (EXPLICIT_DISABLED_PATHS[sourceKey] && !/^owner\/(exec|eval)\.js$/.test(sourceKey) && !sourceKey.endsWith('botmode.js')) {
    entry.disabled = true;
    entry.reason = EXPLICIT_DISABLED_PATHS[sourceKey];
  } else if (entry.nsfw) {
    entry.nsfw = true;
    entry.reason = 'NSFW; aktif hanya dengan MIGRASI_NSFW=true';
  }

  if (!entry.disabled) {
    const primary = entry.name;
    if (claimed.has(primary)) {
      entry.alias = [];
      entry.disabled = true;
      entry.reason = builtin.has(primary) ? 'bentrok dengan perintah bot ini' : 'duplikat perintah';
    } else {
      // Alias yang bentrok dibuang; alias unik ikut didaftarkan.
      const finalAlias = [];
      for (const alias of entry.alias) {
        if (claimed.has(alias)) continue;
        claimed.add(alias);
        finalAlias.push(alias);
      }
      entry.alias = finalAlias;
      claimed.add(primary);
    }
  } else {
    // Alias plugin nonaktif tidak mengklaim apa pun.
    entry.alias = [];
  }

  if (entry.nsfw) summary.nsfw += 1;
  if (entry.disabled) summary.disabled += 1;
  else summary.active += 1;
  manifestPlugins.push(entry);
}

// Tulis manifest
const manifest = {
  generatedAt: new Date().toISOString(),
  source: 'arsip sumber v2.4.8 (lokal, tidak disertakan)',
  note: 'Perintah bot lama selalu menang. Entri disabled tidak dimuat. NSFW hanya dimuat bila MIGRASI_NSFW=true.',
  summary: {
    totalEntries: manifestPlugins.length,
    active: summary.active,
    disabled: summary.disabled,
    nsfw: summary.nsfw,
    copiedPlugins: summary.copiedPlugins,
    scraperCount,
    dataFiles: copiedData.length,
    skipped: skipped.length,
    categories: summary.categories
  },
  plugins: manifestPlugins,
  skipped
};
fs.writeFileSync(path.join(outRoot, 'plugin-manifest.json'), JSON.stringify(manifest, null, 2));

// Data bantu UI panduan migrasi (dibaca MIGRASI.md manual / tooling).
fs.writeFileSync(
  path.join(root, 'data/port-summary.json'),
  JSON.stringify(
    {
      summary: manifest.summary,
      skipped,
      noNameFiles: summary.noNameFiles,
      unresolved: [...unresolved],
      renameCount: renameNotes.length,
      renames: renameNotes,
      disabledReasons: manifestPlugins
        .filter((item) => item.disabled)
        .reduce((acc, item) => {
          acc[item.reason] = (acc[item.reason] || 0) + 1;
          return acc;
        }, {})
    },
    null,
    2
  )
);

console.log(
  `Port selesai: ${manifestPlugins.length} entri manifest (${summary.active} aktif, ${summary.disabled} nonaktif, ${summary.nsfw} NSFW), ${scraperCount} scraper, ${copiedData.length} data JSON, ${skipped.length} dilewati.`
);
if (unresolved.size) console.log(`Import relatif belum terpetakan (${unresolved.size}):\n${[...unresolved].slice(0, 30).join('\n')}`);
