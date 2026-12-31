const groupCache = new Map();

let socketGetter = () => null;
function setSocketGetter(fn) {
  socketGetter = typeof fn === 'function' ? fn : () => null;
}
const getSocket = () => socketGetter();
function getConnectionState() {
  const sock = getSocket();
  if (!sock) return 'closed';
  return sock.user ? 'open' : 'connecting';
}
function getUptime() {
  return Math.floor(process.uptime());
}
function closeConnection() {
  return false;
}
function getCachedGroupMetadata(jid) {
  return groupCache.get(jid) || null;
}

export { getSocket, getConnectionState, getUptime, closeConnection, groupCache, getCachedGroupMetadata, setSocketGetter };
export default { getSocket, getConnectionState, getUptime, closeConnection, groupCache, getCachedGroupMetadata };
