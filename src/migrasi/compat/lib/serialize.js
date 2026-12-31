export function decodeJid(jid = '') {
  const text = String(jid || '');
  if (!text) return '';
  const [user, server] = text.split('@');
  if (!server) return text;
  if (server === 'c.us' || server === 's.whatsapp.net') return `${user.split(':')[0]}@s.whatsapp.net`;
  return text;
}
export function serialize(sock, msg) {
  return msg;
}
export default { decodeJid, serialize };
