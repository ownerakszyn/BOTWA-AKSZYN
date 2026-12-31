export function makeListHandler(name = 'list') {
  return async function listHandler(m) {
    if (m?.reply) await m.reply(`Fitur ${name} belum tersedia di bot ini.`);
  };
}
export default { makeListHandler };
