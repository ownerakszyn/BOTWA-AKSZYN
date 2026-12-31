/**
 * Manager instance jadibot: satu socket, listener, antrean, dan sesi per instance.
 * Error satu instance tidak pernah keluar ke proses bot utama.
 *
 * Kunci instance = nomor bot (nomor target yang ditautkan). Pemilik chat disimpan
 * di ownerJid, sehingga satu pemilik bisa menyiapkan lebih dari satu nomor bot.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db, { flushDatabase } from '../../db.js';
import { extractInteraction, footerText, formatRupiah, getText, sendButtons, sendList } from '../../helpers.js';
import { renderQrPng } from '../qrImage.js';
import { createSessionStore } from './sessionStore.js';
import { handleInstanceCommand } from './instanceHandler.js';
import { runInstanceGroupParticipants } from './instancePipeline.js';
import { findJbPlan, jbPlans, normalizeJbNumber, isValidJbNumber } from './payment.js';
import { createBaileysSocket } from './baileysFactory.js';
import { emptyGateway } from './gatewayVault.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DAY_MS = 86_400_000;
const RATE_WINDOW_MS = 10_000;
// Batas waktu nomor yang sudah tertaut menunggu pilihan Trial/paket.
const PENDING_CHOICE_TIMEOUT_MS = 15 * 60 * 1000;
const RATE_MAX = 15;

export function keyFromJid(jid = '') {
  return String(jid || '').replace(/@.*/, '').replace(/\D/g, '');
}

export function createJadibotManager({
  createSocket = createBaileysSocket,
  sessionStore,
  logger = null,
  getUserSock = () => null,
  now = () => Date.now(),
  logDir = null,
  reconnectDelayMs = 3000,
  renderQr = renderQrPng
} = {}) {
  const store =
    sessionStore ||
    createSessionStore({
      baseDir: config.jadibot.sessionDir,
      secret: config.jadibot.secret,
      graceDays: config.jadibot.archiveGraceDays
    });
  const logsRoot = logDir ? path.resolve(logDir) : path.resolve(ROOT, config.jadibot.logDir);
  const sockets = new Map(); // key (nomor bot) -> instance state
  const counters = { socketsCreated: 0, socketsClosed: 0 };

  function writeLog(number, level, message, meta) {
    try {
      fs.mkdirSync(logsRoot, { recursive: true });
      const line = JSON.stringify({ at: new Date(now()).toISOString(), level, message, ...(meta || {}) });
      fs.appendFileSync(path.join(logsRoot, `${String(number || 'unknown').replace(/\D/g, '') || 'unknown'}.log`), `${line}\n`);
    } catch {
      // Log tidak boleh membuat instance crash.
    }
    try {
      const fn = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'debug';
      logger?.[fn]?.({ number, ...(meta || {}) }, `jadibot: ${message}`);
    } catch {
      // Abaikan error logger.
    }
  }

  function instanceLogger(number) {
    const base = typeof logger === 'object' && logger ? logger : {};
    const wrap = (level) => (obj, msg) => {
      const text = typeof obj === 'string' ? obj : msg || obj?.msg || '';
      if (level === 'error' || level === 'warn') writeLog(number, level, text, typeof obj === 'object' ? { detail: obj } : undefined);
      try {
        base[level]?.(obj, msg);
      } catch {
        // Abaikan.
      }
    };
    return {
      level: 'warn',
      trace: () => {},
      debug: () => {},
      info: () => {},
      warn: wrap('warn'),
      error: wrap('error'),
      fatal: wrap('error'),
      child: () => instanceLogger(number)
    };
  }

  async function notifyUser(ownerJid, text, options = {}) {
    const jid = String(ownerJid || '').includes('@') ? String(ownerJid) : `${keyFromJid(ownerJid)}@s.whatsapp.net`;
    const mainSock = getUserSock?.();
    if (!mainSock || typeof mainSock.sendMessage !== 'function' || !keyFromJid(jid)) return false;
    try {
      await mainSock.sendMessage(jid, { text }, { antiban: false, ...options });
      return true;
    } catch (error) {
      writeLog(keyFromJid(jid), 'warn', 'gagal kirim notifikasi ke chat', { error: error?.message });
      return false;
    }
  }

  const activeStatus = (record, at = now()) =>
    Boolean(record && ['ACTIVE', 'TRIAL'].includes(record.status) && Number(record.expiresAt || 0) > at);

  function countOtherActive(exceptKey, at = now()) {
    return db.listJbInstances().filter((item) => item.key !== exceptKey && activeStatus(item, at)).length;
  }

  function clearTimers(inst) {
    if (!inst) return;
    for (const key of [
      'pairingTimer',
      'pairingRetryTimer',
      'qrRefreshTimer',
      'qrTimeoutTimer',
      'reconnectTimer',
      'choiceTimer'
    ]) {
      if (inst[key]) {
        clearTimeout(inst[key]);
        inst[key] = null;
      }
    }
  }

  function detachSocket(inst) {
    if (!inst) return;
    clearTimers(inst);
    inst.closing = true;
    try {
      Promise.resolve(inst.socket?.close?.()).catch(() => {});
    } catch {
      // Abaikan.
    }
    counters.socketsClosed += 1;
  }

  function sessionKeyFor(record) {
    return record?.number || record?.key;
  }

  function archiveQuietly(sessionKey) {
    try {
      if (typeof store.archive === 'function') store.archive(sessionKey);
    } catch (error) {
      writeLog(sessionKey, 'warn', 'gagal mengarsipkan sesi pairing', { error: error?.message });
    }
  }

  function deleteSessionQuietly(sessionKey) {
    try {
      if (typeof store.deleteSession === 'function') store.deleteSession(sessionKey);
    } catch {
      // Abaikan.
    }
  }

  async function abortPairing(inst, reason) {
    if (sockets.get(inst.key) === inst) sockets.delete(inst.key);
    detachSocket(inst);
    const at = now();
    const max = config.jadibot.maxPairingAttempts;
    db.setJbInstance(inst.key, { status: 'PENDING', cooldownUntil: at + config.jadibot.pairingCooldownMs });
    archiveQuietly(inst.sessionKey);
    writeLog(inst.number, 'warn', 'pairing gagal mencapai batas, masuk cooldown', { reason });
    await notifyUser(
      inst.ownerJid,
      `⛔ Pairing gagal ${max} kali. Coba lagi setelah ${Math.ceil(config.jadibot.pairingCooldownMs / 60000)} menit.`
    );
  }

  async function failPairing(inst, reason) {
    if (!inst || inst.closing || inst.ready) return;
    if (sockets.get(inst.key) !== inst) return;
    inst.pairing.failures += 1;
    const max = config.jadibot.maxPairingAttempts;
    if (inst.pairing.failures >= max) {
      await abortPairing(inst, reason);
      return;
    }
    if (inst.socketClosed) {
      // Socket lama sudah tertutup: buat koneksi baru dulu sebelum minta kode lagi.
      await reconnectPairing(inst, reason);
      return;
    }
    await requestPairing(inst, reason);
  }

  async function reconnectPairing(inst, reason = '') {
    if (!inst || inst.closing || inst.ready || sockets.get(inst.key) !== inst) return;
    clearTimers(inst);
    try {
      Promise.resolve(inst.socket?.close?.()).catch(() => {});
    } catch {
      // Abaikan.
    }
    // Sesi setengah jadi dari percobaan gagal bisa membuat WhatsApp menolak
    // penautan ulang; bersihkan folder sesi sebelum koneksi pairing baru.
    deleteSessionQuietly(inst.sessionKey);
    if (typeof store.ensureSessionDir === 'function') store.ensureSessionDir(inst.sessionKey);
    try {
      const replacement = await createSocket({
        number: inst.number,
        sessionDir: store.sessionDir(inst.sessionKey),
        logger: instanceLogger(inst.number)
      });
      counters.socketsCreated += 1;
      inst.socket = replacement;
      inst.socketClosed = false;
      inst.pairing.code = '';
      wireEvents(inst);
      writeLog(inst.number, 'warn', 'membuat ulang koneksi pairing', {
        reason,
        attempt: inst.pairing.failures + 1
      });
      inst.pairingTimer = setTimeout(() => {
        if (!inst.closing && !inst.ready) void failPairing(inst, 'Koneksi pairing tidak merespons. Mencoba lagi.');
      }, Math.max(Number(config.jadibot.pairingCodeTtlMs) || 0, 15000));
      inst.pairingTimer.unref?.();
    } catch (error) {
      writeLog(inst.number, 'error', 'gagal membuat ulang socket pairing', { error: error?.message });
      inst.socketClosed = true;
      if (inst.pairing.failures >= config.jadibot.maxPairingAttempts) {
        await abortPairing(inst, reason);
        return;
      }
      if (!inst.pairingRetryTimer) {
        inst.pairingRetryTimer = setTimeout(() => {
          inst.pairingRetryTimer = null;
          if (!inst.closing && !inst.ready) void failPairing(inst, 'Gagal menyambung ulang.');
        }, 1500);
        inst.pairingRetryTimer.unref?.();
      }
    }
  }

  async function requestPairing(inst, reason = '') {
    if (!inst || inst.closing || inst.ready) return;
    try {
      clearTimeout(inst.pairingTimer);
      inst.pairingTimer = null;
      const raw = await inst.socket.requestPairingCode(inst.pairingPhone);
      if (inst.closing || inst.ready) return;
      const code = String(raw || '').toUpperCase();
      const ttl = config.jadibot.pairingCodeTtlMs;
      inst.pairing.code = code;
      inst.pairing.expiresAt = now() + ttl;
      const formatted = code.match(/.{1,4}/g)?.join('-') || code;
      db.setJbInstance(inst.key, { number: inst.number, pairingStartedAt: inst.pairingStartedAt || now() });
      await notifyUser(
        inst.ownerJid,
        `${reason ? `${reason}\n\n` : ''}🔐 *Kode Pairing: ${formatted}*\n\n` +
          `Nomor bot: *${inst.number}*\n` +
          `1. Buka WhatsApp → Setelan → Perangkat Tertaut\n` +
          `2. Tautkan Perangkat → Tautkan dengan nomor telepon\n` +
          `3. Masukkan kode di atas (berlaku ${Math.round(ttl / 1000)} detik).\n\n` +
          `Percobaan ke-${inst.pairing.failures + 1} dari ${config.jadibot.maxPairingAttempts}.`
      );
      inst.pairingTimer = setTimeout(() => {
        if (!inst.closing && !inst.ready) void failPairing(inst, 'Kode pairing kedaluwarsa.');
      }, ttl);
      inst.pairingTimer.unref?.();
    } catch (error) {
      writeLog(inst.number, 'error', 'gagal minta kode pairing', {
        error: error?.message,
        detail: error?.data?.attrs || error?.data?.content || error?.data
      });
      // Koneksi biasanya sudah tertutup saat permintaan gagal: sambung ulang dulu.
      inst.socketClosed = true;
      await failPairing(inst, 'Gagal membuat kode pairing.');
    }
  }

  async function sendQr(inst, qr, { refresh = false } = {}) {
    try {
      const png = renderQr(qr, { width: 512 });
      const mainSock = getUserSock?.();
      const ownerJid = inst.ownerJid.includes('@') ? inst.ownerJid : `${inst.ownerJid}@s.whatsapp.net`;
      if (mainSock && typeof mainSock.sendMessage === 'function') {
        await mainSock.sendMessage(
          ownerJid,
          {
            image: png,
            caption:
              `${refresh ? '🔄 QR diperbarui' : '📱 Scan QR untuk Jadi Bot'}\n\n` +
              `Nomor bot: *${inst.number}*\n` +
              `Buka WhatsApp → Perangkat Tertaut → Tautkan Perangkat → Scan QR ini.\n` +
              `QR berlaku ${Math.round(config.jadibot.qrRefreshMs / 1000)} detik dan dibatalkan otomatis setelah ${Math.round(config.jadibot.qrTimeoutMs / 60000)} menit tanpa scan.`
          },
          { antiban: false }
        );
      }
      writeLog(inst.number, 'debug', refresh ? 'QR diperbarui' : 'QR dikirim');
    } catch (error) {
      writeLog(inst.number, 'error', 'gagal kirim QR', { error: error?.message });
    }
  }

  function handleQr(inst, qr) {
    if (inst.closing || inst.ready || !qr) return;
    const same = inst.qr.last === qr;
    inst.qr.last = qr;
    if (!inst.qr.startedAt) {
      inst.qr.startedAt = now();
      inst.qrTimeoutTimer = setTimeout(() => {
        if (inst.closing || inst.ready) return;
        detachSocket(inst);
        sockets.delete(inst.key);
        const record = db.getJbInstance(inst.key);
        if (record && !activeStatus(record)) deleteSessionQuietly(inst.sessionKey);
        writeLog(inst.number, 'warn', 'QR dibatalkan karena tidak scan dalam batas waktu');
        void notifyUser(inst.ownerJid, '⌛ QR kedaluwarsa karena tidak disambungkan dalam 3 menit. Tekan *QR Code* lagi.');
      }, config.jadibot.qrTimeoutMs);
      inst.qrTimeoutTimer.unref?.();
    }
    if (!same || !inst.qr.refreshTimerArmed) void sendQr(inst, qr);
    inst.qr.refreshTimerArmed = true;
    if (inst.qrRefreshTimer) clearTimeout(inst.qrRefreshTimer);
    inst.qrRefreshTimer = setTimeout(() => {
      if (inst.closing || inst.ready) return;
      inst.qr.refreshCount += 1;
      if (inst.qr.last) void sendQr(inst, inst.qr.last, { refresh: true });
      // Timer berikutnya dipasang ulang saat QR baru masuk dari WhatsApp.
    }, config.jadibot.qrRefreshMs);
    inst.qrRefreshTimer.unref?.();
  }

  function ownerHasTrial(ownerJid) {
    const ownerKey = keyFromJid(ownerJid);
    if (!ownerKey) return false;
    return db.listJbInstances().some((item) => keyFromJid(item.ownerJid) === ownerKey && item.trialUsed);
  }

  function trialPolicy() {
    const trialScope = config.jadibot.trialScope === 'owner' ? 'owner' : 'number';
    return { trialScope, trialHours: config.jadibot.trialHours };
  }

  function trialAlreadyUsedFor(ownerJid, record) {
    const { trialScope } = trialPolicy();
    return trialScope === 'owner'
      ? ownerHasTrial(ownerJid)
      : Boolean(record?.trialUsed) || db.hasJbTrial(record?.number || record?.key);
  }

  function trialEligibleFor(ownerJid, number) {
    const target = normalizeJbNumber(number);
    if (!target) return false;
    const record = db.getJbInstance(target) || db.findJbInstanceByNumber(target) || { number: target };
    return !trialAlreadyUsedFor(ownerJid, record);
  }

  function normalizePendingPlan(plan) {
    const raw = String(plan || '').trim().toLowerCase();
    if (!raw) return '';
    if (raw === 'trial') return 'trial';
    return findJbPlan(raw)?.id || '';
  }

  async function sendPendingPayment(inst, planId) {
    const plan = findJbPlan(planId);
    if (!plan) return false;
    const body =
      `Nomor bot *${inst.number}* sudah tertaut.\n` +
      `Paket: *${plan.nama}* • ${formatRupiah(plan.harga)}\n` +
      `Masa aktif: ${plan.hari} hari.\nPilih metode pembayaran:`;
    try {
      const mainSock = getUserSock?.();
      if (mainSock && typeof mainSock.sendMessage === 'function') {
        await sendButtons(
          mainSock,
          inst.ownerJid,
          {
            title: `💳 Paket ${plan.nama}`,
            body,
            footer: footerText(),
            buttons: [
              { id: `jb:buy:${plan.id}:auto:${inst.number}`, text: '💳 Bayar Otomatis' },
              { id: `jb:buy:${plan.id}:manual:${inst.number}`, text: '🏦 Transfer Manual' }
            ]
          },
          undefined,
          { antiban: false }
        );
        return true;
      }
      await notifyUser(
        inst.ownerJid,
        `💳 *Paket ${plan.nama}*\n\n${body}\nKetik *${config.jadibot.prefix}jadibot* untuk membayar.`
      );
      return true;
    } catch (error) {
      writeLog(inst.number, 'warn', 'gagal kirim detail pembayaran paket terpilih', { error: error?.message });
      return false;
    }
  }

  async function sendPlanPicker(inst, record, { trialEligible } = {}) {
    const { trialHours } = trialPolicy();
    const rows = [];
    if (trialEligible) {
      rows.push({
        id: `jb:pick:trial:${inst.number}`,
        title: 'Trial Gratis',
        description: `${trialHours} jam sekali per nomor bot`
      });
    }
    for (const plan of jbPlans().slice(0, 9 - rows.length)) {
      rows.push({
        id: `jb:pick:${plan.id}:${inst.number}`,
        title: plan.nama,
        description: `${formatRupiah(plan.harga)} • ${plan.hari} hari`
      });
    }
    const body =
      `Nomor bot *${inst.number}* sudah tertaut.\n` +
      (trialEligible
        ? `Pilih Trial gratis ${trialHours} jam atau paket berbayar. Bot baru aktif setelah kamu memilih.`
        : 'Trial sudah pernah dipakai. Pilih paket berbayar untuk mengaktifkan bot.');
    try {
      const mainSock = getUserSock?.();
      if (mainSock && typeof mainSock.sendMessage === 'function') {
        await sendList(
          mainSock,
          inst.ownerJid,
          {
            title: '🎁 Pilih Paket Jadibot',
            body,
            footer: footerText(),
            buttonText: 'Pilih Paket',
            sections: [{ title: 'Paket', rows }]
          },
          undefined,
          { antiban: false }
        );
      } else {
        await notifyUser(inst.ownerJid, `🎁 *Pilih Paket Jadibot*\n\n${body}\nKetik *${record?.prefix || config.jadibot.prefix}jadibot* untuk membuka menu.`);
      }
    } catch (error) {
      writeLog(inst.number, 'warn', 'gagal kirim pilihan paket', { error: error?.message });
    }
  }

  function armChoiceTimeout(inst) {
    if (inst.choiceTimer) clearTimeout(inst.choiceTimer);
    inst.choiceTimer = setTimeout(() => {
      inst.choiceTimer = null;
      if (inst.closing || sockets.get(inst.key) !== inst) return;
      const fresh = db.getJbInstance(inst.key);
      if (activeStatus(fresh, now())) return;
      detachSocket(inst);
      sockets.delete(inst.key);
      try {
        if (store.hasSession(inst.sessionKey)) store.archive(inst.sessionKey);
      } catch {
        // Abaikan.
      }
      writeLog(inst.number, 'warn', 'menunggu pilihan paket terlalu lama, sesi diarsipkan');
      void notifyUser(
        inst.ownerJid,
        `⌛ Nomor bot *${inst.number}* belum aktif karena paket belum dipilih. Sesi disimpan; pilih Trial atau paket lewat menu *jadibot* untuk mengaktifkan.`
      );
    }, PENDING_CHOICE_TIMEOUT_MS);
    inst.choiceTimer.unref?.();
  }

  async function resendChoicePrompt(number) {
    const key = normalizeJbNumber(number);
    const inst = sockets.get(key);
    const record = db.getJbInstance(key);
    if (!inst || !inst.ready || inst.closing || !record || activeStatus(record)) return false;
    const pending = normalizePendingPlan(record.pendingPlan);
    if (pending && findJbPlan(pending)) await sendPendingPayment(inst, pending);
    else await sendPlanPicker(inst, record, { trialEligible: !trialAlreadyUsedFor(inst.ownerJid, record) });
    return true;
  }

  async function handleOpen(inst) {
    if (inst.closing) return;
    clearTimers(inst);
    inst.ready = true;
    const at = now();
    let record = db.getJbInstance(inst.key);
    if (!record) record = db.setJbInstance(inst.key, { ownerJid: inst.ownerJid, number: inst.number });

    // Tidak langsung trial: ikuti paket yang dipilih sebelum pairing/QR, atau kirim pilihan.
    if (!activeStatus(record, at)) {
      const pendingPlan = String(record.pendingPlan || '').trim().toLowerCase();
      const pickerRecord = db.setJbInstance(inst.key, {
        number: inst.number,
        ownerJid: inst.ownerJid,
        warned1: record.warned1 || 0,
        warned3: record.warned3 || 0
      });
      if (pendingPlan === 'trial' && !trialAlreadyUsedFor(inst.ownerJid, record)) {
        writeLog(inst.number, 'info', 'tersambung, mengaktifkan trial yang sudah dipilih');
        const started = await startTrial({ ownerJid: inst.ownerJid, number: inst.number, now: at });
        if (started.ok) {
          const pending = inst.pendingMessages.splice(0);
          for (const message of pending) handleInstanceMessage(inst, message);
          return;
        }
        db.setJbInstance(inst.key, { pendingPlan: '' });
      } else if (pendingPlan && findJbPlan(pendingPlan)) {
        writeLog(inst.number, 'info', 'tersambung, menunggu pembayaran paket terpilih', { plan: pendingPlan });
        await sendPendingPayment(inst, pendingPlan);
        armChoiceTimeout(inst);
        return;
      } else if (pendingPlan) {
        db.setJbInstance(inst.key, { pendingPlan: '' });
      }
      const trialEligible = !trialAlreadyUsedFor(inst.ownerJid, pickerRecord);
      writeLog(inst.number, 'info', 'tersambung menunggu pilihan paket/trial');
      await sendPlanPicker(inst, pickerRecord, { trialEligible });
      armChoiceTimeout(inst);
      return;
    }

    const skipNotice = Boolean(inst.suppressOpenNotice);
    inst.suppressOpenNotice = false;
    if (!skipNotice) {
      const text =
        `✅ *Bot jadibot aktif!*\n\nNomor: *${inst.number}*\n` +
        `Paket aktif sampai ${new Date(Number(record.expiresAt)).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.\n` +
        `Ketik *${record.prefix || config.jadibot.prefix}menu* di nomor bot untuk mulai.`;
      await notifyUser(inst.ownerJid, text);
      try {
        await inst.socket.sendMessage(`${inst.number}@s.whatsapp.net`, { text });
      } catch (error) {
        writeLog(inst.number, 'warn', 'gagal kirim konfirmasi ke nomor instance', { error: error?.message });
      }
    }
    writeLog(inst.number, 'info', skipNotice ? 'instance tersambung ulang' : 'instance tersambung');

    // Proses pesan yang masuk sebelum sesi siap agar tidak hilang.
    const pending = inst.pendingMessages.splice(0);
    for (const message of pending) handleInstanceMessage(inst, message);
  }

  async function startTrial({ ownerJid = '', number = '', now: at = now() } = {}) {
    const target = normalizeJbNumber(number);
    if (!isValidJbNumber(target)) return { ok: false, error: 'Nomor bot tidak valid.' };
    const record = db.getJbInstance(target) || db.findJbInstanceByNumber(target);
    if (!record) return { ok: false, error: 'Instance tidak ditemukan. Mulai Pairing Code atau QR dulu.' };
    const ownerKey = keyFromJid(ownerJid);
    if (ownerKey && keyFromJid(record.ownerJid) && keyFromJid(record.ownerJid) !== ownerKey) {
      return { ok: false, error: 'Nomor bot ini milik akun lain.' };
    }
    if (activeStatus(record, at)) {
      return { ok: false, error: 'Bot masih aktif. Perpanjang paket lewat menu jadibot.' };
    }
    const owner = record.ownerJid || (ownerKey ? `${ownerKey}@s.whatsapp.net` : `${target}@s.whatsapp.net`);
    if (trialAlreadyUsedFor(owner, record)) {
      return { ok: false, error: 'Trial gratis sudah pernah dipakai. Pilih paket berbayar.' };
    }
    const { trialScope, trialHours } = trialPolicy();
    const trialMs = trialHours * 3_600_000;
    const updated = db.setJbInstance(record.key, {
      number: record.number || target,
      ownerJid: owner,
      ownerNumber: ownerKey || record.ownerNumber || keyFromJid(owner),
      status: 'TRIAL',
      plan: 'trial',
      pendingPlan: '',
      trialUsed: true,
      trialScope,
      trialStartedAt: at,
      expiresAt: at + trialMs,
      warned1: 0,
      warned3: 0,
      cooldownUntil: 0
    });
    db.markJbTrial(record.number || target);
    flushDatabase();
    let inst = sockets.get(updated.key);
    if (inst?.choiceTimer) {
      clearTimeout(inst.choiceTimer);
      inst.choiceTimer = null;
    }
    if (!inst) {
      const sessionKey = updated.number || updated.key;
      const hasSession =
        store.hasSession(sessionKey) ||
        store.hasArchive(sessionKey) ||
        store.hasSession(updated.key) ||
        store.hasArchive(updated.key);
      if (hasSession) {
        try {
          await createInstance({
            key: updated.key,
            ownerJid: owner,
            number: updated.number || target,
            mode: 'restore'
          });
          inst = sockets.get(updated.key);
        } catch (error) {
          writeLog(target, 'error', 'gagal menyalakan instance trial', { error: error?.message });
        }
      }
    }
    const text =
      `✅ *Trial gratis aktif!*\n\nNomor: *${updated.number || target}*\n` +
      `Trial ${trialHours} jam aktif sampai ${new Date(at + trialMs).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.\n` +
      `Ketik *${updated.prefix || config.jadibot.prefix}menu* di nomor bot untuk mulai.`;
    await notifyUser(owner, text);
    try {
      await inst?.socket?.sendMessage?.(`${updated.number || target}@s.whatsapp.net`, { text });
    } catch (error) {
      writeLog(target, 'warn', 'gagal kirim konfirmasi trial ke nomor instance', { error: error?.message });
    }
    writeLog(target, 'info', 'trial dimulai setelah dipilih user');
    return { ok: true, record: db.getJbInstance(updated.key) };
  }

  function scheduleReconnect(inst, delayMs = reconnectDelayMs) {
    if (inst.reconnectTimer || inst.closing || sockets.get(inst.key) !== inst) return;
    inst.reconnectTimer = setTimeout(() => {
      inst.reconnectTimer = null;
      if (inst.closing || sockets.get(inst.key) !== inst) return;
      void reconnectInstance(inst);
    }, delayMs);
    inst.reconnectTimer.unref?.();
  }

  function handleClose(inst, info = {}) {
    if (inst.closing) return;
    writeLog(inst.number, 'warn', 'koneksi instance ditutup', {
      statusCode: info.statusCode,
      detail: info.detail
    });
    if (!inst.ready) {
      if (inst.mode === 'pairing') {
        const registered = Boolean(inst.socket?.isRegistered?.());
        if (info.statusCode === 515 || registered) {
          // Pairing sukses atau WhatsApp minta restart: sambung ulang dengan sesi tersimpan.
          clearTimers(inst);
          inst.mode = 'restore';
          inst.socketClosed = true;
          writeLog(inst.number, 'info', 'pairing selesai, menyambung ulang dengan sesi tersimpan');
          scheduleReconnect(inst, Math.max(300, reconnectDelayMs));
          return;
        }
        inst.socketClosed = true;
        void failPairing(inst, 'Kode salah atau ditolak WhatsApp. Kode baru dikirim.');
      } else if (inst.mode === 'qr') {
        if (sockets.get(inst.key) === inst) sockets.delete(inst.key);
      } else if (inst.mode === 'restore' && !info.loggedOut) {
        inst.socketClosed = true;
        scheduleReconnect(inst);
      } else if (inst.mode === 'restore' && info.loggedOut) {
        detachSocket(inst);
        if (sockets.get(inst.key) === inst) sockets.delete(inst.key);
      }
      return;
    }
    // Putus setelah tersambung: sambung ulang tanpa membuat instance ganda.
    const record = db.getJbInstance(inst.key);
    if (info.loggedOut || !activeStatus(record)) {
      detachSocket(inst);
      sockets.delete(inst.key);
      return;
    }
    inst.ready = false;
    inst.socketClosed = true;
    scheduleReconnect(inst);
  }

  async function reconnectInstance(inst) {
    try {
      const replacement = await createSocket({
        number: inst.number,
        sessionDir: store.sessionDir(inst.sessionKey),
        logger: instanceLogger(inst.number)
      });
      counters.socketsCreated += 1;
      const previous = inst.socket;
      inst.socket = replacement;
      inst.socketClosed = false;
      inst.closing = false;
      inst.ready = false;
      inst.suppressOpenNotice = true;
      wireEvents(inst);
      try {
        Promise.resolve(previous?.close?.()).catch(() => {});
      } catch {
        // Abaikan.
      }
    } catch (error) {
      writeLog(inst.number, 'error', 'reconnect instance gagal', { error: error?.message });
      handleClose(inst, { statusCode: 0 });
    }
  }

  function wireEvents(inst) {
    inst.socket.on('qr', (qr) => {
      if (inst.mode === 'pairing') {
        if (!inst.pairing.code) void requestPairing(inst);
      } else {
        handleQr(inst, qr);
      }
    });
    inst.socket.on('open', () => void handleOpen(inst));
    inst.socket.on('close', (info) => handleClose(inst, info || {}));
    inst.socket.on('message', (message) => handleInstanceMessage(inst, message));
    inst.socket.on('group-participants', (event) => handleInstanceGroupParticipants(inst, event));
  }

  function handleInstanceGroupParticipants(inst, event) {
    try {
      if (!inst || !event || !inst.ready) return;
      const record = db.getJbInstance(inst.key);
      if (!activeStatus(record)) return;
      const currentSocket = inst.socket;
      runInstanceGroupParticipants({
        record,
        event,
        socket: currentSocket,
        logger: instanceLogger(inst.number)
      }).catch((error) =>
        writeLog(inst.number, 'error', 'gagal memproses update peserta grup', { error: error?.message })
      );
    } catch (error) {
      writeLog(inst?.number, 'error', 'error tak tertangkap update peserta grup', { error: error?.message });
    }
  }

  async function createInstance({ key, ownerJid, number, mode, pairingPhone = '', restoreSession = true }) {
    const sessionKey = number || key;
    if (restoreSession) {
      store.restore(sessionKey);
      if (sessionKey !== key) store.restore(key);
    }
    // Folder sesi selalu 0700 sebelum Baileys menulis kredensial.
    if (typeof store.ensureSessionDir === 'function') store.ensureSessionDir(sessionKey);
    const inst = {
      key,
      ownerJid,
      number,
      sessionKey,
      mode,
      pairingPhone,
      ready: false,
      closing: false,
      socketClosed: false,
      socket: null,
      chain: Promise.resolve(),
      pendingMessages: [],
      rate: [],
      suppressOpenNotice: mode === 'restore',
      pairing: { code: '', failures: 0, expiresAt: 0 },
      qr: { last: '', refreshCount: 0, startedAt: 0 },
      pairingStartedAt: now()
    };
    const socket = await createSocket({
      number,
      sessionDir: store.sessionDir(sessionKey),
      logger: instanceLogger(number)
    });
    counters.socketsCreated += 1;
    inst.socket = socket;
    sockets.set(key, inst);
    wireEvents(inst);
    return inst;
  }

  async function startPairing({ userJid, number: rawNumber, plan = '', now: at = now() } = {}) {
    const ownerKey = keyFromJid(userJid);
    const number = isValidJbNumber(rawNumber);
    if (!ownerKey) return { ok: false, error: 'Nomor pengirim tidak valid.' };
    if (!number) return { ok: false, error: 'Nomor tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi.' };
    // Kunci instance = nomor bot target, bukan nomor pemesan.
    const key = number;
    const existing = db.getJbInstance(key);
    const existingOwner = keyFromJid(existing?.ownerJid) || String(existing?.ownerNumber || '').replace(/\D/g, '');
    if (existingOwner && existingOwner !== ownerKey) {
      return { ok: false, error: 'Nomor bot ini milik akun lain.' };
    }
    if (Number(existing?.cooldownUntil || 0) > at) {
      return { ok: false, error: 'COOLDOWN', retryInMs: Number(existing.cooldownUntil) - at };
    }
    if (sockets.has(key)) return { ok: false, error: 'IN_PROGRESS' };
    if (countOtherActive(key, at) >= config.jadibot.maxInstances) {
      return { ok: false, error: 'Batas jumlah instance aktif tercapai. Coba lagi nanti.' };
    }
    const ownerJid = String(userJid || '').includes('@') ? String(userJid) : `${ownerKey}@s.whatsapp.net`;
    const pendingPlan = normalizePendingPlan(plan);
    if (!activeStatus(existing, at)) {
      // Pertahankan status lama (mis. EXPIRED/STOPPED_OWNER) agar tidak dianggap trial baru.
      db.setJbInstance(key, {
        ownerJid,
        ownerNumber: ownerKey,
        number,
        ...(pendingPlan ? { pendingPlan } : {}),
        ...(existing?.status ? {} : { status: 'PENDING' })
      });
    }
    let inst;
    try {
      inst = await createInstance({ key, ownerJid, number, mode: 'pairing', pairingPhone: number });
    } catch (error) {
      writeLog(number, 'error', 'gagal membuat socket pairing', { error: error?.message });
      return { ok: false, error: 'Gagal memulai pairing. Coba lagi.' };
    }
    writeLog(number, 'info', 'pairing dimulai');
    return { ok: true, status: 'PENDING' };
  }

  async function startQr({ userJid, number: rawNumber, plan = '', now: at = now() } = {}) {
    const ownerKey = keyFromJid(userJid);
    if (!ownerKey) return { ok: false, error: 'Nomor pengirim tidak valid.' };
    const number = isValidJbNumber(rawNumber);
    if (!number) return { ok: false, error: 'Nomor bot tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi.' };
    // Nomor target dari input user dipakai sebagai kunci instance dan folder sesi.
    const key = number;
    if (sockets.has(key)) return { ok: false, error: 'IN_PROGRESS' };
    if (countOtherActive(key, at) >= config.jadibot.maxInstances) {
      return { ok: false, error: 'Batas jumlah instance aktif tercapai. Coba lagi nanti.' };
    }
    const ownerJid = String(userJid || '').includes('@') ? String(userJid) : `${ownerKey}@s.whatsapp.net`;
    const existing = db.getJbInstance(key);
    const existingOwner = keyFromJid(existing?.ownerJid) || String(existing?.ownerNumber || '').replace(/\D/g, '');
    if (existingOwner && existingOwner !== ownerKey) {
      return { ok: false, error: 'Nomor bot ini milik akun lain.' };
    }
    const pendingPlan = normalizePendingPlan(plan);
    if (!activeStatus(existing, at)) {
      db.setJbInstance(key, {
        ownerJid,
        ownerNumber: ownerKey,
        number,
        ...(pendingPlan ? { pendingPlan } : {}),
        ...(existing?.status ? {} : { status: 'PENDING' })
      });
    }
    try {
      await createInstance({ key, ownerJid, number, mode: 'qr' });
    } catch (error) {
      writeLog(number, 'error', 'gagal membuat socket QR', { error: error?.message });
      return { ok: false, error: 'Gagal memulai QR. Coba lagi.' };
    }
    writeLog(number, 'info', 'QR dimulai');
    return { ok: true, status: 'PENDING', number };
  }

  async function activate({ ownerJid = '', number = '', days = 0, plan = '', orderId = '', now: at = now() } = {}) {
    const ownerKey = keyFromJid(ownerJid) || normalizeJbNumber(ownerJid);
    const target = normalizeJbNumber(number);
    if (!target) return { ok: false, error: 'Nomor bot tidak valid.' };
    // Cari record berdasarkan nomor bot target (kunci instance). Jangan menimpa
    // record nomor bot lain milik pemilik yang sama.
    const existing = db.getJbInstance(target) || db.findJbInstanceByNumber(target) || {};
    // Jangan pernah memindahkan pemilik nomor bot yang sudah tercatat.
    const existingOwner = keyFromJid(existing.ownerJid) || String(existing.ownerNumber || '').replace(/\D/g, '');
    if (existingOwner && ownerKey && existingOwner !== ownerKey) {
      return { ok: false, error: 'Nomor bot ini milik akun lain.' };
    }
    const base = Math.max(at, Number(existing.expiresAt || 0) > at ? Number(existing.expiresAt) : 0);
    const expiresAt = base + Math.max(0, Number(days) || 0) * DAY_MS;
    const finalOwnerJid =
      existing.ownerJid || ownerJid || (ownerKey ? `${ownerKey}@s.whatsapp.net` : `${target}@s.whatsapp.net`);
    const record = db.setJbInstance(target, {
      ...existing,
      key: target,
      ownerJid: finalOwnerJid,
      ownerNumber: ownerKey || existing.ownerNumber || keyFromJid(finalOwnerJid),
      number: target,
      status: 'ACTIVE',
      plan: plan || existing.plan || 'mingguan',
      pendingPlan: '',
      expiresAt,
      trialUsed: existing.trialUsed ?? true,
      warned1: 0,
      warned3: 0,
      cooldownUntil: 0,
      lastOrderId: orderId || existing.lastOrderId || ''
    });
    const current = sockets.get(record.key);
    if (current?.choiceTimer) {
      clearTimeout(current.choiceTimer);
      current.choiceTimer = null;
    }
    let connected = Boolean(current?.ready);
    if (!sockets.has(record.key)) {
      const hasSession =
        store.hasSession(target) || store.hasArchive(target) || store.hasSession(record.key) || store.hasArchive(record.key);
      if (hasSession) {
        try {
          await createInstance({
            key: record.key,
            ownerJid: record.ownerJid || `${target}@s.whatsapp.net`,
            number: target,
            mode: 'restore'
          });
          connected = true;
        } catch (error) {
          writeLog(target, 'error', 'gagal menyalakan instance setelah bayar', { error: error?.message });
        }
      }
    }
    flushDatabase();
    await notifyUser(
      record.ownerJid,
      `✅ Pembayaran berhasil. Bot *${target}* aktif sampai ${new Date(expiresAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.` +
        (connected ? '' : '\nSesi belum tertaut. Buka menu *jadibot* untuk menautkan nomor.')
    );
    return { ok: true, record };
  }

  // Nomor bot sudah tertaut bila socket siap atau folder sesi/arsipnya ada.
  function hasLinkedSession(keyOrNumber) {
    const digits = String(keyOrNumber || '').replace(/\D/g, '');
    if (!digits) return false;
    const record = db.getJbInstance(digits) || db.findJbInstanceByNumber(digits);
    const key = record?.key || digits;
    if (sockets.get(key)?.ready) return true;
    const sessionKey = record?.number || key;
    return (
      store.hasSession(sessionKey) ||
      store.hasArchive(sessionKey) ||
      store.hasSession(key) ||
      store.hasArchive(key)
    );
  }

  function purgeSessions(at = now()) {
    try {
      return store.purgeExpired(at);
    } catch {
      return 0;
    }
  }

  async function stopInstance(keyOrNumber, { removeSession = false, byOwner = true, reason = '', now: at = now(), silent = false } = {}) {
    const digits = String(keyOrNumber || '').replace(/\D/g, '');
    const record = db.getJbInstance(digits) || db.findJbInstanceByNumber(digits);
    if (!record) return { ok: false, error: 'Instance tidak ditemukan.' };
    const inst = sockets.get(record.key);
    if (inst) {
      detachSocket(inst);
      sockets.delete(record.key);
    }
    const sessionKey = sessionKeyFor(record);
    if (removeSession) store.deleteSession(sessionKey);
    else if (store.hasSession(sessionKey)) store.archive(sessionKey);
    if (sessionKey !== record.key) {
      if (removeSession) store.deleteSession(record.key);
      else if (store.hasSession(record.key)) store.archive(record.key);
    }
    db.setJbInstance(record.key, {
      status: 'STOPPED_OWNER',
      stoppedAt: at,
      stoppedBy: byOwner ? 'owner' : 'system',
      stopReason: reason || '',
      // Hapus key/secret gateway saat sesi dihapus permanen (F17).
      ...(removeSession ? { gateway: emptyGateway() } : {})
    });
    flushDatabase();
    writeLog(
      record.number || record.key,
      'info',
      removeSession ? 'instance dihentikan dan sesi dihapus' : 'instance dihentikan, sesi diarsipkan',
      { stoppedBy: byOwner ? 'owner' : 'system', stopReason: reason || '' }
    );
    if (!silent) {
      await notifyUser(
        record.ownerJid,
        `⛔ Bot jadibot *${record.number || record.key}* dihentikan owner. Paket, order, dan sesi tetap tersimpan.`
      );
    }
    return { ok: true, record: db.getJbInstance(record.key), hadSocket: Boolean(inst) };
  }

  // Daftar target stop: record aktif ATAU socket yang tersambung walau status DB belum final.
  function listStopTargets() {
    const seen = new Set();
    const targets = [];
    for (const record of db.listJbInstances()) {
      if (['ACTIVE', 'TRIAL'].includes(record.status) || sockets.has(record.key)) {
        targets.push(record);
        seen.add(record.key);
      }
    }
    for (const key of sockets.keys()) {
      if (!seen.has(key)) {
        targets.push(db.getJbInstance(key) || { key, number: key });
        seen.add(key);
      }
    }
    return targets;
  }

  async function stopAll({ removeSession = false, now: at = now(), reason = 'Stop semua oleh owner' } = {}) {
    const targets = listStopTargets();
    let stopped = 0;
    const failed = [];
    for (const record of targets) {
      try {
        const result = await stopInstance(record.key, { removeSession, now: at, byOwner: true, reason });
        if (result.ok) stopped += 1;
        else failed.push(record.key);
      } catch (error) {
        writeLog(record.number || record.key, 'error', 'gagal stop instance', { error: error?.message });
        failed.push(record.key);
      }
    }
    return {
      ok: true,
      total: targets.length,
      stopped,
      failed,
      numbers: targets.map((record) => record.number || record.key)
    };
  }

  async function expireInstance(keyOrNumber, at = now()) {
    const digits = String(keyOrNumber || '').replace(/\D/g, '');
    const record = db.getJbInstance(digits) || db.findJbInstanceByNumber(digits);
    if (!record) return { ok: false, error: 'Instance tidak ditemukan.' };
    const inst = sockets.get(record.key);
    if (inst) {
      detachSocket(inst);
      sockets.delete(record.key);
    }
    const sessionKey = sessionKeyFor(record);
    if (store.hasSession(sessionKey)) store.archive(sessionKey);
    db.setJbInstance(record.key, { status: 'EXPIRED', expiredAt: at });
    flushDatabase();
    writeLog(record.number || record.key, 'info', 'instance kedaluwarsa, socket ditutup dan sesi diarsipkan');
    return { ok: true, record: db.getJbInstance(record.key) };
  }

  async function restoreActive({ now: at = now() } = {}) {
    let started = 0;
    for (const record of db.listJbInstances()) {
      const number = record.number || record.key;
      if (!activeStatus(record, at)) {
        if (['ACTIVE', 'TRIAL'].includes(record.status)) {
          await expireInstance(record.key, at);
        }
        continue;
      }
      if (sockets.has(record.key)) continue;
      const sessionKey = sessionKeyFor(record);
      if (!store.hasSession(sessionKey) && !store.hasArchive(sessionKey) && !store.hasSession(record.key) && !store.hasArchive(record.key)) {
        continue;
      }
      try {
        await createInstance({
          key: record.key,
          ownerJid: record.ownerJid || `${record.key}@s.whatsapp.net`,
          number,
          mode: 'restore'
        });
        started += 1;
      } catch (error) {
        writeLog(number, 'error', 'gagal memulihkan instance aktif', { error: error?.message });
      }
    }
    return { started };
  }

  function handleInstanceMessage(inst, message) {
    try {
      if (!inst || !message) return;
      const fromMe = Boolean(message?.key?.fromMe);
      const jid = message?.key?.remoteJid;
      if (!jid || jid === 'status@broadcast' || String(jid).endsWith('@newsletter')) return;
      if (!inst.ready) {
        if (inst.pendingMessages.length < 20) inst.pendingMessages.push(message);
        return;
      }
      const record = db.getJbInstance(inst.key);
      if (!activeStatus(record)) return;
      const text = getText(message);
      // Tombol/list menu instance tidak berisi teks; tetap teruskan ke handler.
      const interaction = extractInteraction(message);
      const isMenuChoice = Boolean(
        interaction?.id?.startsWith('inst:') ||
        interaction?.id?.startsWith('menu:') ||
        interaction?.id?.startsWith('admin:') ||
        interaction?.id?.startsWith('jb:')
      );
      // Pesan media (gambar/video/stiker) tetap diteruskan agar plugin bisa memproses.
      const hasContent = Boolean(message?.message && Object.keys(message.message).length);
      if (!text && !isMenuChoice && !hasContent) return;
      // Pesan fromMe dari akun bot: teruskan ke handler dengan flag isOwnerDevice,
      // tetapi abaikan pesan yang bukan perintah agar balasan bot tidak memicu loop.
      if (fromMe && !isMenuChoice && !/^[.*?!$#/][a-z0-9]+/i.test(text.trim())) return;

      // Rate limit per instance.
      const at = now();
      inst.rate = inst.rate.filter((time) => at - time < RATE_WINDOW_MS);
      if (inst.rate.length >= RATE_MAX) return;
      inst.rate.push(at);

      const currentSocket = inst.socket;
      inst.chain = inst.chain
        .then(async () => {
          try {
            const fresh = db.getJbInstance(inst.key);
            if (!activeStatus(fresh)) return;
            const reply = async (payload) => {
              try {
                await currentSocket.sendMessage(jid, typeof payload === 'string' ? { text: payload } : payload);
              } catch (error) {
                writeLog(inst.number, 'error', 'gagal kirim balasan instance', { error: error?.message });
              }
            };
            await handleInstanceCommand({
              record: fresh,
              message,
              reply,
              // Menu instance dikirim seperti bot utama: kartu info + gambar + list.
              sendList: (payload) => sendList(currentSocket, jid, payload, message),
              now: now(),
              isOwnerDevice: fromMe,
              // Pipeline plugin bot utama dengan socket, prefix, dan owner instance.
              sock: currentSocket,
              logger: instanceLogger(inst.number)
            });
          } catch (error) {
            writeLog(inst.number, 'error', 'gagal memproses pesan instance', { error: error?.message });
          }
        })
        .catch(() => {});
    } catch (error) {
      writeLog(inst?.number, 'error', 'error tak tertangkap saat routing pesan instance', { error: error?.message });
    }
  }

  async function closeAll() {
    for (const key of Array.from(sockets.keys())) {
      const inst = sockets.get(key);
      if (!inst) continue;
      detachSocket(inst);
      sockets.delete(key);
    }
  }

  return {
    store,
    sockets,
    counters,
    writeLog,
    notifyUser,
    startPairing,
    startQr,
    startTrial,
    trialEligibleFor,
    resendChoicePrompt,
    activate,
    stopInstance,
    stopAll,
    listStopTargets,
    expireInstance,
    restoreActive,
    handleInstanceMessage,
    closeAll,
    purgeSessions,
    hasLinkedSession,
    getInstance: (key) => sockets.get(String(key || '').replace(/\D/g, '')) || null
  };
}
