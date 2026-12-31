import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../config.js';
import { scopedDataKey, currentScope } from './services/scope.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const filePath = path.resolve(ROOT, config.database.file);

const emptyData = () => ({
  users: {},
  orders: {},
  topups: {},
  manualOrders: {},
  pendingPurchases: {},
  webhookEvents: {},
  groups: {},
  settings: {},
  donors: {},
  rentals: {},
  jbInstances: {},
  jbOrders: {},
  jbStoreProducts: {},
  jbStoreOrders: {},
  jbTrials: {},
  creditMutations: {}
});

function load() {
  if (!fs.existsSync(filePath)) return emptyData();
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Isi database bukan objek JSON.');
    }
  } catch (error) {
    // File rusak disalin dulu lalu startup dihentikan agar data tidak tertimpa kosong.
    const corruptPath = `${filePath}.corrupt-${Date.now()}`;
    try {
      fs.copyFileSync(filePath, corruptPath);
    } catch {
      // Tetap hentikan start walau salinan gagal dibuat.
    }
    console.error(
      `Gagal membaca database (${filePath}): ${error.message}. Salinan file rusak: ${corruptPath}. Bot dihentikan agar data tidak tertimpa.`
    );
    throw Object.assign(new Error('Database rusak; perbaiki atau pulihkan dari backup.'), {
      code: 'DATABASE_CORRUPT',
      corruptPath
    });
  }
  return {
      users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
      orders: parsed.orders && typeof parsed.orders === 'object' ? parsed.orders : {},
      topups: parsed.topups && typeof parsed.topups === 'object' ? parsed.topups : {},
      manualOrders: parsed.manualOrders && typeof parsed.manualOrders === 'object' ? parsed.manualOrders : {},
      pendingPurchases:
        parsed.pendingPurchases && typeof parsed.pendingPurchases === 'object' ? parsed.pendingPurchases : {},
      webhookEvents:
        parsed.webhookEvents && typeof parsed.webhookEvents === 'object' ? parsed.webhookEvents : {},
      groups: parsed.groups && typeof parsed.groups === 'object' ? parsed.groups : {},
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
      donors: parsed.donors && typeof parsed.donors === 'object' ? parsed.donors : {},
      rentals: parsed.rentals && typeof parsed.rentals === 'object' ? parsed.rentals : {},
      jbInstances: parsed.jbInstances && typeof parsed.jbInstances === 'object' ? parsed.jbInstances : {},
      jbOrders: parsed.jbOrders && typeof parsed.jbOrders === 'object' ? parsed.jbOrders : {},
      jbStoreProducts:
        parsed.jbStoreProducts && typeof parsed.jbStoreProducts === 'object' ? parsed.jbStoreProducts : {},
      jbStoreOrders: parsed.jbStoreOrders && typeof parsed.jbStoreOrders === 'object' ? parsed.jbStoreOrders : {},
      jbTrials: parsed.jbTrials && typeof parsed.jbTrials === 'object' ? parsed.jbTrials : {},
      creditMutations:
        parsed.creditMutations && typeof parsed.creditMutations === 'object' ? parsed.creditMutations : {}
  };
}

let data = load();
let saveTimer = null;

export function flushDatabase() {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    // File DB berisi data pelanggan: tulis dengan permission ketat (0600).
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, filePath);
  } catch (error) {
    console.error(`Gagal menyimpan database: ${error.message}`);
  }
}

// Status pembayaran penting langsung ditulis sinkron agar tidak hilang saat crash.
const CRITICAL_STATUSES = new Set([
  'paid',
  'completed',
  'approved',
  'rejected',
  'failed',
  'expired',
  'canceled',
  'cancelled',
  'refunded',
  'refunded_manual',
  'paid_order_failed',
  'paid_but_insufficient'
]);

function persistIfCritical(patch) {
  if (patch && CRITICAL_STATUSES.has(String(patch.status || '').toLowerCase())) flushDatabase();
}

/** Kunci satu proses bot per folder database agar dua instance tidak saling menimpa. */
export function acquireProcessLock({ lockPath = path.join(path.dirname(filePath), 'bot.lock'), pid = process.pid } = {}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const writeLock = () => fs.writeFileSync(lockPath, String(pid), { flag: 'wx', mode: 0o600 });
  const alive = (ownerPid) => {
    if (!ownerPid) return false;
    try {
      process.kill(ownerPid, 0);
      return true;
    } catch (error) {
      return error.code === 'EPERM';
    }
  };
  // Proses lain bisa sudah membuat file lock tetapi belum selesai menulis PID.
  const readOwnerPid = () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const raw = String(fs.readFileSync(lockPath, 'utf8')).trim();
      if (raw) return Number(raw);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
    return 0;
  };
  try {
    writeLock();
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let ownerPid = 0;
    try {
      ownerPid = readOwnerPid();
    } catch (readError) {
      // Lock dilepas proses lain tepat saat dibaca.
      if (readError.code !== 'ENOENT') throw readError;
    }
    if (ownerPid && ownerPid !== pid && alive(ownerPid)) {
      throw Object.assign(new Error(`Bot lain sedang berjalan (PID ${ownerPid}). Hentikan dulu sebelum start ulang.`), {
        code: 'BOT_ALREADY_RUNNING',
        ownerPid
      });
    }
    // Lock basi dari proses yang sudah mati: hapus lalu pasang lagi.
    fs.rmSync(lockPath, { force: true });
    writeLock();
  }
  const lock = {
    lockPath,
    pid,
    release() {
      try {
        if (fs.existsSync(lockPath) && String(fs.readFileSync(lockPath, 'utf8')).trim() === String(pid)) {
          fs.rmSync(lockPath, { force: true });
        }
      } catch {
        // abaikan
      }
    }
  };
  return lock;
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushDatabase();
  }, 250);
  if (typeof saveTimer.unref === 'function') saveTimer.unref();
}

function ensureUser(jid) {
  if (!data.users[jid]) {
    data.users[jid] = {
      jid,
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
      optOut: false,
      favorites: []
    };
  }
  return data.users[jid];
}

const db = {
  // ---------- Users ----------
  touchUser(jid) {
    const isNew = !data.users[jid];
    const user = ensureUser(jid);
    user.lastSeenAt = Date.now();
    // Hanya user baru yang memicu simpan; pesan berikutnya tidak menulis DB tiap kali.
    if (isNew) scheduleSave();
    return user;
  },

  getUser(jid) {
    return data.users[jid] || null;
  },

  setOptOut(jid, value) {
    const user = ensureUser(jid);
    user.optOut = Boolean(value);
    scheduleSave();
    return user.optOut;
  },

  isOptedOut(jid) {
    return Boolean(data.users[jid]?.optOut);
  },

  listBroadcastUsers() {
    return Object.values(data.users).filter((user) => !user.optOut);
  },

  userCount() {
    return Object.keys(data.users).length;
  },

  // ---------- Favorites ----------
  toggleFavorite(jid, itemId) {
    const user = ensureUser(jid);
    const id = String(itemId);
    const index = user.favorites.indexOf(id);
    let added;
    if (index >= 0) {
      user.favorites.splice(index, 1);
      added = false;
    } else {
      user.favorites.unshift(id);
      user.favorites = user.favorites.slice(0, 30);
      added = true;
    }
    scheduleSave();
    return added;
  },

  isFavorite(jid, itemId) {
    return Boolean(data.users[jid]?.favorites?.includes(String(itemId)));
  },

  listFavorites(jid) {
    return data.users[jid]?.favorites || [];
  },

  // ---------- Orders ----------
  addOrder(record) {
    const existing = data.orders[record.refId];
    if (existing) {
      Object.assign(existing, record, { updatedAt: Date.now() });
      scheduleSave();
      return existing;
    }
    data.orders[record.refId] = {
      kind: 'order',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      terminal: false,
      lastStatus: null,
      ...record
    };
    scheduleSave();
    return data.orders[record.refId];
  },

  updateOrder(refId, patch) {
    const record = data.orders[refId];
    if (!record) return null;
    Object.assign(record, patch, { updatedAt: Date.now() });
    scheduleSave();
    persistIfCritical(patch);
    return record;
  },

  getOrder(refId) {
    return data.orders[refId] || null;
  },

  listUserOrders(jid) {
    return Object.values(data.orders)
      .filter((record) => record.jid === jid)
      .sort((a, b) => a.createdAt - b.createdAt);
  },

  listPendingOrders() {
    return Object.values(data.orders).filter((record) => !record.terminal);
  },

  // ---------- Top ups ----------
  addTopup(record) {
    const existing = data.topups[record.refId];
    if (existing) {
      Object.assign(existing, record, { updatedAt: Date.now() });
      scheduleSave();
      return existing;
    }
    data.topups[record.refId] = {
      kind: 'topup',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      terminal: false,
      lastStatus: null,
      ...record
    };
    scheduleSave();
    return data.topups[record.refId];
  },

  updateTopup(refId, patch) {
    const record = data.topups[refId];
    if (!record) return null;
    Object.assign(record, patch, { updatedAt: Date.now() });
    scheduleSave();
    persistIfCritical(patch);
    return record;
  },

  getTopup(refId) {
    return data.topups[refId] || null;
  },

  listPendingTopups() {
    return Object.values(data.topups).filter((record) => !record.terminal);
  },

  // ---------- Manual orders (pembayaran manual + approval owner) ----------
  addManualOrder(record) {
    const id = String(record.refId);
    const existing = data.manualOrders[id];
    if (existing) {
      Object.assign(existing, record, { updatedAt: Date.now() });
      scheduleSave();
      return existing;
    }
    data.manualOrders[id] = {
      kind: 'manual',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      status: 'waiting_payment',
      approvalStatus: 'pending',
      ...record
    };
    scheduleSave();
    return data.manualOrders[id];
  },

  updateManualOrder(refId, patch) {
    const record = data.manualOrders[String(refId)];
    if (!record) return null;
    Object.assign(record, patch, { updatedAt: Date.now() });
    scheduleSave();
    persistIfCritical(patch);
    return record;
  },

  getManualOrder(refId) {
    return data.manualOrders[String(refId)] || null;
  },

  listManualOrders() {
    return Object.values(data.manualOrders).sort((a, b) => a.createdAt - b.createdAt);
  },

  // ---------- Pending purchases (order menunggu top up / customer_topup dibayar) ----------
  addPendingPurchase(record) {
    const id = String(record.topupRefId);
    const existing = data.pendingPurchases[id];
    if (existing) {
      Object.assign(existing, record, { updatedAt: Date.now() });
      scheduleSave();
      return existing;
    }
    data.pendingPurchases[id] = {
      status: 'pending',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...record
    };
    scheduleSave();
    return data.pendingPurchases[id];
  },

  updatePendingPurchase(topupRefId, patch) {
    const record = data.pendingPurchases[String(topupRefId)];
    if (!record) return null;
    Object.assign(record, patch, { updatedAt: Date.now() });
    scheduleSave();
    persistIfCritical(patch);
    return record;
  },

  getPendingPurchase(topupRefId) {
    return data.pendingPurchases[String(topupRefId)] || null;
  },

  listPendingPurchases() {
    return Object.values(data.pendingPurchases);
  },

  deletePendingPurchase(topupRefId) {
    const id = String(topupRefId);
    if (!data.pendingPurchases[id]) return false;
    delete data.pendingPurchases[id];
    scheduleSave();
    flushDatabase();
    return true;
  },

  // Batalkan rekonsiliasi: record TIDAK dihapus agar tetap dipolling sampai status final.
  // Jika ternyata sudah dibayar, order tetap diproses atau dieskalasi ke owner.
  cancelPendingPurchasesForJid(jid) {
    const affected = [];
    for (const record of Object.values(data.pendingPurchases)) {
      if (record.jid === jid && record.status === 'pending') {
        record.status = 'cancel_requested';
        record.cancelRequestedAt = Date.now();
        record.updatedAt = Date.now();
        record.nextPollAt = Date.now();
        affected.push(record);
      }
    }
    if (affected.length) scheduleSave();
    return affected;
  },

  // ---------- Webhook idempotency ----------
  hasWebhookEvent(eventId) {
    return Boolean(data.webhookEvents[String(eventId)]);
  },

  unmarkWebhookEvent(eventId) {
    const id = String(eventId);
    if (!(id in data.webhookEvents)) return false;
    delete data.webhookEvents[id];
    scheduleSave();
    return true;
  },

  markWebhookEvent(eventId) {
    const id = String(eventId);
    data.webhookEvents[id] = Date.now();
    const keys = Object.keys(data.webhookEvents);
    if (keys.length > 1000) {
      keys
        .sort((a, b) => data.webhookEvents[a] - data.webhookEvents[b])
        .slice(0, keys.length - 1000)
        .forEach((key) => delete data.webhookEvents[key]);
    }
    scheduleSave();
    return true;
  },

  // ---------- Group settings (akszyn) ----------
  getGroup(jid) {
    return data.groups[scopedDataKey('group', jid)] || null;
  },

  setGroup(jid, patch = {}) {
    const id = scopedDataKey('group', jid);
    const existing = data.groups[id] || { createdAt: Date.now() };
    data.groups[id] = { ...existing, ...patch, updatedAt: Date.now() };
    scheduleSave();
    return data.groups[id];
  },

  deleteGroup(jid) {
    const id = scopedDataKey('group', jid);
    if (!data.groups[id]) return false;
    delete data.groups[id];
    scheduleSave();
    return true;
  },

  listGroups() {
    const scope = currentScope();
    if (!scope?.key) return data.groups;
    const prefix = `jb:${scope.key}:group:`;
    const result = {};
    for (const [key, value] of Object.entries(data.groups || {})) {
      if (key.startsWith(prefix)) result[key.slice(prefix.length)] = value;
    }
    return result;
  },

  // ---------- Donatur & sewa bot (akszyn) ----------
  listDonors() {
    return Object.entries(data.donors || {})
      .map(([id, record]) => ({ id, ...record }))
      .sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0));
  },

  addDonor(record) {
    const id = String(record.id);
    data.donors[id] = { ...(data.donors[id] || {}), ...record, id, updatedAt: Date.now() };
    scheduleSave();
    return data.donors[id];
  },

  removeDonor(id) {
    const key = String(id);
    if (!data.donors[key]) return false;
    delete data.donors[key];
    scheduleSave();
    return true;
  },

  listRentals() {
    return Object.values(data.rentals || {}).sort((a, b) => Number(a.expiresAt || 0) - Number(b.expiresAt || 0));
  },

  getRental(key) {
    return data.rentals[String(key)] || null;
  },

  setRental(key, record) {
    const id = String(key);
    data.rentals[id] = { ...(data.rentals[id] || {}), ...record, key: id, updatedAt: Date.now() };
    scheduleSave();
    return data.rentals[id];
  },

  removeRental(key) {
    const id = String(key);
    if (!data.rentals[id]) return false;
    delete data.rentals[id];
    scheduleSave();
    return true;
  },

  // ---------- Jadibot (tabel jb_instances, jb_orders, jb_store_products, jb_store_orders) ----------
  getJbInstance(key) {
    return data.jbInstances[String(key)] || null;
  },

  setJbInstance(key, patch = {}) {
    const id = String(key);
    data.jbInstances[id] = { ...(data.jbInstances[id] || {}), ...patch, key: id, updatedAt: Date.now() };
    scheduleSave();
    return data.jbInstances[id];
  },

  removeJbInstance(key) {
    const id = String(key);
    if (!data.jbInstances[id]) return false;
    delete data.jbInstances[id];
    scheduleSave();
    return true;
  },

  listJbInstances() {
    return Object.values(data.jbInstances || {});
  },

  findJbInstanceByNumber(number) {
    const digits = String(number || '').replace(/\D/g, '');
    if (!digits) return null;
    return (
      Object.values(data.jbInstances || {}).find(
        (record) => String(record.key) === digits || String(record.number || '') === digits
      ) || null
    );
  },

  addJbOrder(record) {
    const id = String(record.id);
    data.jbOrders[id] = {
      createdAt: Date.now(),
      updatedAt: Date.now(),
      status: 'PENDING',
      ...(data.jbOrders[id] || {}),
      ...record,
      id
    };
    scheduleSave();
    return data.jbOrders[id];
  },

  updateJbOrder(id, patch = {}) {
    const key = String(id);
    if (!data.jbOrders[key]) return null;
    Object.assign(data.jbOrders[key], patch, { updatedAt: Date.now() });
    scheduleSave();
    return data.jbOrders[key];
  },

  getJbOrder(id) {
    return data.jbOrders[String(id)] || null;
  },

  findJbOrderByRef(ref) {
    const target = String(ref || '');
    if (!target) return null;
    return (
      Object.values(data.jbOrders || {}).find(
        (order) => order.payment_ref === target || order.id === target
      ) || null
    );
  },

  listJbOrders() {
    return Object.values(data.jbOrders || {}).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  },

  getJbStoreProducts(number) {
    return data.jbStoreProducts[String(number)] || {};
  },

  setJbStoreProduct(number, id, record) {
    const owner = String(number);
    if (!data.jbStoreProducts[owner]) data.jbStoreProducts[owner] = {};
    data.jbStoreProducts[owner][String(id)] = { ...record, id: String(id), instance_number: owner };
    scheduleSave();
    return data.jbStoreProducts[owner][String(id)];
  },

  deleteJbStoreProduct(number, id) {
    const owner = String(number);
    const bucket = data.jbStoreProducts[owner];
    if (!bucket || !bucket[String(id)]) return false;
    delete bucket[String(id)];
    scheduleSave();
    return true;
  },

  addJbStoreOrder(record) {
    const id = String(record.id);
    data.jbStoreOrders[id] = { createdAt: Date.now(), ...record, id };
    scheduleSave();
    return data.jbStoreOrders[id];
  },

  getJbStoreOrder(id) {
    return data.jbStoreOrders[String(id)] || null;
  },

  updateJbStoreOrder(id, patch = {}) {
    const record = data.jbStoreOrders[String(id)];
    if (!record) return null;
    Object.assign(record, patch, { updatedAt: Date.now() });
    scheduleSave();
    return record;
  },

  listJbStoreOrders(number) {
    return Object.values(data.jbStoreOrders || {})
      .filter((order) => String(order.instance_number) === String(number))
      .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  },

  // Daftar nomor bot yang sudah pernah memakai trial (kebijakan trial per nomor).
  hasJbTrial(number) {
    const digits = String(number || '').replace(/\D/g, '');
    return Boolean(digits && data.jbTrials[digits]);
  },

  markJbTrial(number) {
    const digits = String(number || '').replace(/\D/g, '');
    if (!digits) return false;
    if (!data.jbTrials[digits]) {
      data.jbTrials[digits] = { at: Date.now() };
      scheduleSave();
    }
    return true;
  },

  // ---------- Setelan bot (akszyn) ----------
  getSetting(key) {
    return data.settings[scopedDataKey('setting', key)] ?? null;
  },

  setSetting(key, value) {
    const name = scopedDataKey('setting', key);
    if (value === null || value === undefined) delete data.settings[name];
    else data.settings[name] = value;
    scheduleSave();
    return value;
  },

  // ---------- Catatan mutasi manual (kredit/refund oleh owner) ----------
  addCreditMutation(record = {}) {
    const id = `CM-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    data.creditMutations[id] = { ...record, id, createdAt: Date.now() };
    scheduleSave();
    flushDatabase();
    return data.creditMutations[id];
  },

  listCreditMutations() {
    return Object.values(data.creditMutations || {}).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  },

  // ---------- Stats ----------
  statsToday(now = new Date()) {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const startMs = start.getTime();
    const orders = Object.values(data.orders).filter((record) => record.createdAt >= startMs);
    const topups = Object.values(data.topups).filter((record) => record.createdAt >= startMs);
    const byStatus = {};
    for (const order of orders) {
      const status = String(order.status || 'pending').toLowerCase();
      byStatus[status] = (byStatus[status] || 0) + 1;
    }
    return {
      orders: orders.length,
      ordersByStatus: byStatus,
      topups: topups.length,
      manualOrders: Object.values(data.manualOrders).filter((record) => record.createdAt >= startMs).length,
      users: Object.keys(data.users).length
    };
  }
};

export default db;
