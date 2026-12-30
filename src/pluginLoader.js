import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import config from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function loadPlugins(ctx) {
  const pluginsDir = path.join(__dirname, 'plugins');
  const files = (await fs.readdir(pluginsDir)).filter((file) => file.endsWith('.js'));
  const plugins = [];

  for (const file of files.sort()) {
    const moduleUrl = pathToFileURL(path.join(pluginsDir, file)).href;
    const module = await import(moduleUrl);
    const plugin = module.default;

    if (!plugin || !plugin.name) {
      console.warn(`Plugin ${file} dilewati: tidak ada export default dengan name.`);
      continue;
    }

    if (config.features[plugin.name] === false || plugin.enabled === false) {
      console.info(`Plugin ${plugin.name} nonaktif.`);
      continue;
    }

    if (typeof plugin.init === 'function') {
      await plugin.init(ctx);
    }

    plugins.push(plugin);
    console.info(`Plugin aktif: ${plugin.name}`);
  }

  return plugins;
}
