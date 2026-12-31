const EXP_PER_LEVEL = 10000;
const MAX_LEVEL = 900001;

export function calculateLevel(exp) {
  return Math.min(Math.floor(Number(exp || 0) / EXP_PER_LEVEL) + 1, MAX_LEVEL);
}
export function expForLevel(level) {
  return (Number(level || 1) - 1) * EXP_PER_LEVEL;
}
export function getRole(level) {
  const value = Number(level || 1);
  if (value >= 100) return '🐉 Mythic';
  if (value >= 80) return '⚔️ Legend';
  if (value >= 60) return '💜 Epic';
  if (value >= 40) return '💪 Grandmaster';
  if (value >= 20) return '🎖️ Master';
  if (value >= 10) return '⭐ Elite';
  return '🛡️ Warrior';
}

export function getUserStatusLabel({ isOwner = false, isVip = false, isPremium = false } = {}) {
  if (isOwner) return { label: 'Owner', emoji: '👑' };
  if (isVip) return { label: 'VIP', emoji: '💎' };
  if (isPremium) return { label: 'Premium', emoji: '🌟' };
  return { label: 'Member', emoji: '✦' };
}

export async function checkAndNotifyLevelUp(sock, m, db, user, oldExp, newExp, userName = null) {
  const oldLevel = calculateLevel(oldExp);
  const newLevel = calculateLevel(newExp);
  if (newLevel <= oldLevel) return { leveledUp: false, notified: false, oldLevel, newLevel: oldLevel };
  const role = getRole(newLevel);
  const name = userName || m?.pushName || 'User';
  const text = `🎉 Selamat *${name}*! Level kamu naik ke *${newLevel}* (${role}).`;
  try {
    if (m?.reply) await m.reply(text, { mentions: m.sender ? [m.sender] : undefined });
    else if (sock?.sendMessage && m?.chat) await sock.sendMessage(m.chat, { text });
  } catch {}
  return { leveledUp: true, notified: true, oldLevel, newLevel };
}

export async function addExpWithLevelCheck(sock, m, db, user, expAmount) {
  if (!user) return { leveledUp: false, notified: false, oldLevel: 1, newLevel: 1 };
  const oldExp = Number(user.exp || 0);
  const newExp = db?.updateExp ? db.updateExp(m.sender, expAmount) : oldExp + Number(expAmount || 0);
  if (user && typeof user === 'object') {
    user.exp = newExp;
    if (db?.setUser && m?.sender) db.setUser(m.sender, { exp: newExp, rpg: user.rpg || {} });
  }
  return checkAndNotifyLevelUp(sock, m, db, user, oldExp, newExp, m?.pushName || null);
}

export { EXP_PER_LEVEL, MAX_LEVEL };
export default { calculateLevel, expForLevel, getRole, getUserStatusLabel, checkAndNotifyLevelUp, addExpWithLevelCheck, MAX_LEVEL };
