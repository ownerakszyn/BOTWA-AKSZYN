import migrasiStore from '../../adapters/store.js';

const DEFAULTS = {
  users: {},
  groups: {},
  settings: {},
  stats: {},
  sewa: { enabled: false, groups: {} },
  premium: [],
  owner: [],
  partner: []
};

const cleanJid = (jid) => String(jid || '').replace(/@.+/g, '');
const validUserJid = (jid) => {
  const clean = cleanJid(jid);
  return clean && clean.length <= 15 && !clean.startsWith('120') ? clean : null;
};

class Database {
  constructor() {
    const saved = migrasiStore.get('db', null);
    this.data = {
      ...structuredClone(DEFAULTS),
      ...(saved && typeof saved === 'object' ? saved : {})
    };
    for (const key of Object.keys(DEFAULTS)) {
      if (this.data[key] === undefined || this.data[key] === null) {
        this.data[key] = structuredClone(DEFAULTS[key]);
      }
    }
    for (const key of ['users', 'groups', 'settings', 'stats']) {
      if (typeof this.data[key] !== 'object' || Array.isArray(this.data[key])) this.data[key] = {};
    }
    for (const key of ['premium', 'owner', 'partner']) {
      if (!Array.isArray(this.data[key])) this.data[key] = [];
    }
    this.ready = true;
  }

  _persist() {
    migrasiStore.set('db', this.data);
  }

  async save() {
    this._persist();
    return true;
  }

  write() {
    this._persist();
    return true;
  }

  json() {
    return this.data;
  }

  markDirty() {}

  getUser(jid) {
    const clean = validUserJid(jid);
    if (!clean) return null;
    return this.data.users[clean] || null;
  }

  setUser(jid, patch = {}) {
    const clean = validUserJid(jid);
    if (!clean) return null;
    const existing = this.data.users[clean] || {};
    const merged = {
      ...existing,
      ...(patch && typeof patch === 'object' ? patch : {}),
      jid: clean,
      number: clean,
      name: patch?.name || existing.name || 'Unknown',
      energi: patch?.energi ?? existing.energi ?? 25,
      isPremium: patch?.isPremium ?? existing.isPremium ?? false,
      isVip: patch?.isVip ?? existing.isVip ?? false,
      isBanned: patch?.isBanned ?? existing.isBanned ?? false,
      exp: patch?.exp ?? existing.exp ?? 0,
      level: patch?.level ?? existing.level ?? 1,
      koin: patch?.koin ?? existing.koin ?? 0,
      saldo: patch?.saldo ?? existing.saldo ?? 0,
      limit: patch?.limit ?? existing.limit ?? 25,
      rpg: { ...(existing.rpg || {}), ...(patch?.rpg || {}) },
      inventory: { ...(existing.inventory || {}), ...(patch?.inventory || {}) },
      cooldowns: patch?.cooldowns ?? existing.cooldowns ?? {},
      lastSeen: new Date().toISOString()
    };
    this.data.users[clean] = merged;
    this._persist();
    return merged;
  }

  deleteUser(jid) {
    const clean = validUserJid(jid);
    if (!clean || !this.data.users[clean]) return false;
    delete this.data.users[clean];
    this._persist();
    return true;
  }

  getAllUsers() {
    return this.data.users || {};
  }

  getUserCount() {
    return Object.keys(this.data.users || {}).length;
  }

  getTopUsers(field = 'exp', limit = 10) {
    return Object.values(this.data.users || {})
      .sort((a, b) => Number(b?.[field] || 0) - Number(a?.[field] || 0))
      .slice(0, limit);
  }

  updateEnergi(jid, amount) {
    const user = this.getUser(jid) || this.setUser(jid);
    if (!user) return 0;
    if (user.energi === -1) return -1;
    user.energi = Math.max(0, (Number(user.energi) || 0) + Number(amount || 0));
    this.data.users[cleanJid(jid)] = user;
    this._persist();
    return user.energi;
  }

  updateKoin(jid, amount) {
    const user = this.getUser(jid) || this.setUser(jid);
    if (!user) return 0;
    if (user.koin === -1) return -1;
    user.koin = Math.max(0, Math.min(9000000000000, (Number(user.koin) || 0) + Number(amount || 0)));
    this.data.users[cleanJid(jid)] = user;
    this._persist();
    return user.koin;
  }

  updateSaldo(jid, amount) {
    const user = this.getUser(jid) || this.setUser(jid);
    if (!user) return 0;
    user.saldo = Math.max(0, (Number(user.saldo) || 0) + Number(amount || 0));
    this.data.users[cleanJid(jid)] = user;
    this._persist();
    return user.saldo;
  }

  updateExp(jid, amount) {
    const user = this.getUser(jid) || this.setUser(jid);
    if (!user) return 0;
    if (user.exp === -1) return -1;
    user.exp = Math.max(0, Math.min(9000000000, (Number(user.exp) || 0) + Number(amount || 0)));
    user.level = Math.min(900001, Math.floor(user.exp / 10000) + 1);
    this.data.users[cleanJid(jid)] = user;
    this._persist();
    return user.exp;
  }

  isVipActive(jid) {
    const user = this.getUser(jid);
    if (!user) return false;
    if (!user.isVip) return false;
    if (!user.vipUntil) return true;
    return new Date(user.vipUntil).getTime() > Date.now();
  }

  checkCooldown(jid, command, seconds = 0) {
    const user = this.getUser(jid);
    if (!user || !command) return 0;
    const last = Number(user.cooldowns?.[command] || 0);
    const remaining = last + Number(seconds) * 1000 - Date.now();
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
  }

  setCooldown(jid, command, seconds = 0) {
    const user = this.getUser(jid) || this.setUser(jid);
    if (!user || !command) return user;
    user.cooldowns = { ...(user.cooldowns || {}), [command]: Date.now() + (seconds ? 0 : 0) };
    this.data.users[cleanJid(jid)] = user;
    this._persist();
    return user;
  }

  getGroup(jid) {
    if (!jid) return null;
    return this.data.groups[jid] || null;
  }

  setGroup(jid, patch = {}) {
    if (!jid) return null;
    const existing = this.data.groups[jid] || {};
    const merged = {
      ...existing,
      ...(patch && typeof patch === 'object' ? patch : {}),
      jid,
      warnings: patch?.warnings ?? existing.warnings ?? []
    };
    this.data.groups[jid] = merged;
    this._persist();
    return merged;
  }

  getAllGroups() {
    return this.data.groups || {};
  }

  setting(key, value = undefined) {
    if (key === undefined) return undefined;
    if (value !== undefined) {
      this.data.settings[key] = value;
      this._persist();
    }
    return this.data.settings[key];
  }

  getSettings() {
    return this.data.settings || {};
  }

  incrementStat(key, increment = 1) {
    if (!key) return 0;
    this.data.stats[key] = Number(this.data.stats[key] || 0) + Number(increment || 0);
    this._persist();
    return this.data.stats[key];
  }

  getStats(key) {
    if (key) return this.data.stats[key] || 0;
    return this.data.stats || {};
  }

  resetAllEnergi(defaultEnergi = 25, premiumEnergi = -1) {
    let count = 0;
    for (const user of Object.values(this.data.users)) {
      user.energi = user.isPremium ? premiumEnergi : defaultEnergi;
      user.energiResetAt = Date.now();
      count += 1;
    }
    this._persist();
    return count;
  }

  resetToDefaults() {
    this.data = structuredClone(DEFAULTS);
    this._persist();
    return true;
  }

  backup() {
    return this.json();
  }

  get users() { return this.data.users; }
  get groups() { return this.data.groups; }
  get settings() { return this.data.settings; }
  get stats() { return this.data.stats; }
  get sewa() { return this.data.sewa; }
  get premium() { return this.data.premium; }
  get owner() { return this.data.owner; }
  get partner() { return this.data.partner; }
}

let dbInstance = null;

function getDatabase() {
  if (!dbInstance) dbInstance = new Database();
  return dbInstance;
}

async function initDatabase() {
  return getDatabase();
}

export { Database, initDatabase, getDatabase };
export default getDatabase;
