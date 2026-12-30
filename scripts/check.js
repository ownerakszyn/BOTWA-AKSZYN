// Cek sintaks semua file JS (config, src, plugins, scripts).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function collect(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'data') continue;
      collect(full, out);
    } else if (entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

const files = [path.join(root, 'config.js'), ...collect(path.join(root, 'src')), ...collect(path.join(root, 'scripts'))];
let failed = 0;

for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    failed += 1;
    console.error(`✗ ${path.relative(root, file)}`);
    console.error(String(error.stderr || error.message));
  }
}

console.log(`${files.length - failed}/${files.length} file lolos cek sintaks.`);
process.exit(failed ? 1 : 0);
