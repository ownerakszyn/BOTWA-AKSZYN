/**
 * Registry plugin hasil migrasi (format plugin sumber).
 * Satu perintah hanya didaftarkan sekali. Plugin yang gagal dimuat dicatat dan
 * dilewati agar boot bot tidak berhenti.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import config from '../../config.js';
import { FEATURE_GROUPS } from '../plugins/menu.js';
import { COMMAND_CATALOG } from '../services/commandCatalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const registry = new Map();
const loaded = [];
const failed = [];
const skipped = [];
let loadPromise = null;

// Kategori migrasi dipetakan ke grup menu bot ini. Tidak membuat baris menu
// baru agar menu utama tetap ringkas.
const GROUP_BY_CATEGORY = {
  tools: 'tools',
  utility: 'tools',
  other: 'tools',
  info: 'tools',
  information: 'tools',
  download: 'media',
  downloader: 'media',
  search: 'media',
  stalker: 'media',
  berita: 'media',
  ai: 'media',
  anime: 'media',
  canvas: 'media',
  maker: 'media',
  sticker: 'media',
  media: 'media',
  image: 'media',
  convert: 'media',
  converter: 'media',
  ephoto: 'media',
  tts: 'media',
  musik: 'media',
  fun: 'fun',
  cek: 'fun',
  game: 'fun',
  games: 'fun',
  rpg: 'fun',
  economy: 'fun',
  clan: 'fun',
  entertainment: 'fun',
  random: 'fun',
  cecan: 'fun',
  islamic: 'fun',
  religi: 'fun',
  user: 'fun',
  main: 'tools',
  group: 'group',
  store: 'owner',
  owner: 'owner',
  panel: 'owner',
  vps: 'owner',
  pushkontak: 'owner',
  jpm: 'jpm'
};

function normalize(module) {
  const pluginConfig = module.config || module.pluginConfig || module.default?.config || module.default || {};
  const handler = module.handler || module.default?.handler || (typeof module.default === 'function' ? module.default : null);
  const answerHandler = module.answerHandler || module.default?.answerHandler || null;
  if (!pluginConfig || !pluginConfig.name || typeof handler !== 'function') return null;
  return { config: pluginConfig, handler, answerHandler };
}

function registerGroup(category, entry) {
  const key = GROUP_BY_CATEGORY[category] || 'tools';
  const group = FEATURE_GROUPS.find((item) => item.key === key);
  if (!group) return;
  const command = {
    cmd: entry.config.name,
    desc: entry.config.description || `Perintah ${entry.config.name}`
  };
  if (entry.config.isOwner) command.ownerOnly = true;
  if (group.commands.some((item) => item.cmd === command.cmd)) return;
  if (COMMAND_CATALOG.some((item) => item.cmd === command.cmd)) return;
  group.commands.push(command);
  COMMAND_CATALOG.push(command);
}

export async function loadMigrasiPlugins() {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'plugin-manifest.json'), 'utf8'));
    } catch (error) {
      console.warn(`Manifest plugin migrasi tidak terbaca: ${error.message}`);
      return { loaded, failed };
    }
    const nsfwEnabled = process.env.MIGRASI_NSFW === 'true';
    for (const entry of manifest.plugins || []) {
      if (entry.disabled) {
        skipped.push({ file: entry.file, reason: entry.reason || 'dinonaktifkan' });
        continue;
      }
      if (entry.nsfw && !nsfwEnabled) {
        skipped.push({ file: entry.file, reason: 'NSFW nonaktif default' });
        continue;
      }
      try {
        const module = await import(pathToFileURL(path.join(__dirname, entry.file)).href);
        const plugin = normalize(module);
        if (!plugin) {
          failed.push({ file: entry.file, reason: 'format export tidak dikenali' });
          continue;
        }
        // Manifest menyimpan alias final (alias yang bentrok sudah dibuang).
        const aliasList = Array.isArray(entry.alias) ? entry.alias : plugin.config.alias;
        const commands = [plugin.config.name, ...(Array.isArray(aliasList) ? aliasList : [])]
          .map((name) => String(name || '').toLowerCase())
          .filter(Boolean);
        const clash = commands.find((name) => registry.has(name));
        if (clash) {
          failed.push({ file: entry.file, reason: `perintah ganda: ${clash}` });
          continue;
        }
        if (entry.ownerOnly || entry.nsfw) plugin.config.isOwner = true;
        for (const name of commands) registry.set(name, plugin);
        loaded.push(plugin);
        if (!entry.nsfw) registerGroup(entry.category, { config: plugin.config });
      } catch (error) {
        failed.push({ file: entry.file, reason: error.message });
      }
    }
    if (failed.length) console.warn(`Plugin migrasi dilewati: ${failed.length}.`);
    return { loaded, failed };
  })();
  return loadPromise;
}

export function getMigrasiPlugin(command) {
  return registry.get(String(command || '').toLowerCase()) || null;
}

export function getMigrasiPlugins() {
  return loaded;
}

export function getMigrasiFailures() {
  return failed;
}

export function getMigrasiSkipped() {
  return skipped;
}

export function resetMigrasiLoader() {
  registry.clear();
  loaded.length = 0;
  failed.length = 0;
  skipped.length = 0;
  loadPromise = null;
}

export { config };
