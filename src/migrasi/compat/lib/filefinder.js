import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();

function resolveSafePath(...parts) {
  const target = path.resolve(ROOT_DIR, ...parts);
  const relative = path.relative(ROOT_DIR, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Path di luar folder proyek tidak diizinkan');
  }
  return target;
}

function smartResolve(input) {
  try {
    const target = resolveSafePath(String(input || ''));
    return fs.existsSync(target) ? target : null;
  } catch {
    return null;
  }
}

function searchFileByName(name, dir = ROOT_DIR) {
  const needle = String(name || '').toLowerCase();
  const results = [];
  const queue = [dir];
  while (queue.length && results.length < 25) {
    const current = queue.shift();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (['node_modules', '.git', 'data', 'sessions'].includes(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.name.toLowerCase().includes(needle)) results.push(full);
    }
  }
  return results;
}

export { ROOT_DIR, resolveSafePath, smartResolve, searchFileByName };
