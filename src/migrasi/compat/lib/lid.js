const cache = new Map();

const isLid = (jid = '') => String(jid).endsWith('@lid');
const isLidConverted = (jid = '') => Boolean(cache.has(String(jid)));
const extractNumber = (jid = '') => String(jid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

function lidToJid(jid = '') {
  return cache.get(String(jid)) || String(jid);
}
function lidToJidSafe(jid = '') {
  try {
    return lidToJid(jid);
  } catch {
    return String(jid);
  }
}
function resolveLidFromParticipants() {
  return null;
}
function resolveAnyLidToJid(jid = '') {
  return lidToJidSafe(jid);
}
function convertLidArray(list = []) {
  return Array.isArray(list) ? list.map((jid) => lidToJidSafe(jid)) : [];
}
function decodeAndNormalize(jid = '') {
  return String(jid);
}
function resolveParticipant(participants = [], jid = '') {
  const number = extractNumber(jid);
  return (Array.isArray(participants) ? participants : []).find((p) => {
    const ids = [p?.id, p?.jid, p?.lid, p?.phoneNumber].filter(Boolean);
    return ids.some((id) => extractNumber(id) === number);
  }) || null;
}
function getParticipantJid(participants = [], jid = '') {
  const found = resolveParticipant(participants, jid);
  return found?.mentionJid || found?.jid || found?.id || String(jid);
}
function getParticipantJids(participants = []) {
  return (Array.isArray(participants) ? participants : []).map((p) => p?.mentionJid || p?.jid || p?.id).filter(Boolean);
}
function findParticipantByNumber(participants = [], number = '') {
  return getParticipantJid(participants, number);
}
function cacheParticipantLids(participants = []) {
  for (const p of Array.isArray(participants) ? participants : []) {
    if (p?.lid && p?.jid) cache.set(String(p.lid), String(p.jid));
  }
  return participants;
}
function getCachedJid(jid = '') {
  return cache.get(String(jid)) || null;
}
function normalizeToPhoneNumber(jid = '') {
  return extractNumber(jid);
}
function cacheLidJid(lid, jid) {
  if (lid && jid) cache.set(String(lid), String(jid));
  return jid;
}
function resolveFromSock(sock, jid = '') {
  return cache.get(String(jid)) || String(jid);
}
function getLidCacheSize() {
  return cache.size;
}
function savePersistentCache() {
  return true;
}

export {
  isLid,
  isLidConverted,
  lidToJid,
  lidToJidSafe,
  extractNumber,
  resolveLidFromParticipants,
  resolveAnyLidToJid,
  convertLidArray,
  decodeAndNormalize,
  resolveParticipant,
  getParticipantJid,
  getParticipantJids,
  findParticipantByNumber,
  cacheParticipantLids,
  getCachedJid,
  normalizeToPhoneNumber,
  cacheLidJid,
  resolveFromSock,
  getLidCacheSize,
  savePersistentCache
};
