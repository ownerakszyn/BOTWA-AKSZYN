import config from '../../adapters/config.js';

export default function te(prefix, command, pushName) {
  const template =
    config.errorTemplate ||
    '⚠️ Perintah {prefix}{command} gagal dijalankan. Coba lagi nanti, {pushName}.';
  return template
    .replace(/\{prefix\}/g, prefix || config.bot.prefix || '!')
    .replace(/\{command\}/g, command || '?')
    .replace(/\{pushName\}/g, pushName || 'User');
}
