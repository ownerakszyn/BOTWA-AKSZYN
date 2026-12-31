/**
 * Timer buka/tutup grup otomatis (akszyn).
 * Status timer disimpan di setelan grup agar dipulihkan setelah bot restart.
 */
import db from '../db.js';
import { currentScope } from './scope.js';
import { updateGroupSettings } from './groupStore.js';

export const MAX_GC_TIMER_MS = 7 * 86_400_000;
const RETRY_MAX = 30;
const RETRY_DELAY_MS = 10_000;

const timers = new Map();
let sockProvider = () => null;

export function setGcSockProvider(provider) {
  sockProvider = typeof provider === 'function' ? provider : () => null;
}

function clearTimer(jid) {
  const timer = timers.get(jid);
  if (timer) clearTimeout(timer);
  timers.delete(jid);
}

async function fireGcTimer(jid, action, attempt = 0) {
  // Timer dijadwalkan di dalam scope instance: pakai socket instance, bukan bot utama.
  const sock = currentScope()?.getSock?.() || sockProvider();
  if (!sock || typeof sock.groupSettingUpdate !== 'function') {
    if (attempt < RETRY_MAX) {
      const retry = setTimeout(() => {
        timers.delete(jid);
        void fireGcTimer(jid, action, attempt + 1);
      }, RETRY_DELAY_MS);
      retry.unref?.();
      timers.set(jid, retry);
    }
    return;
  }

  try {
    await sock.groupSettingUpdate(jid, action === 'open' ? 'not_announcement' : 'announcement');
    await sock
      .sendMessage(jid, {
        text:
          action === 'open'
            ? '🔓 Grup dibuka otomatis. Semua member bisa mengirim pesan.'
            : '🔒 Grup ditutup otomatis. Hanya admin yang bisa mengirim pesan.'
      })
      .catch(() => null);
  } catch (error) {
    console.warn(`[gcTimer] Gagal ubah pengaturan grup ${jid}: ${error.message}`);
  }
  updateGroupSettings(jid, { gcTimer: null });
}

function schedule(jid, action, at) {
  clearTimer(jid);
  const when = Number(at);
  if (!Number.isFinite(when)) return;
  const delay = Math.max(0, Math.min(when - Date.now(), MAX_GC_TIMER_MS));
  const timer = setTimeout(() => {
    timers.delete(jid);
    void fireGcTimer(jid, action);
  }, delay);
  timer.unref?.();
  timers.set(jid, timer);
}

/** Simpan timer baru ke setelan grup lalu jalankan. */
export function setGroupTimer(jid, action, at) {
  const next = action === 'open' ? 'open' : 'close';
  const when = Number(at);
  updateGroupSettings(jid, { gcTimer: { action: next, at: when } });
  schedule(jid, next, when);
}

/** Hapus timer grup (buka/tutup manual membatalkan jadwal otomatis). */
export function clearGroupTimer(jid) {
  clearTimer(jid);
  const current = db.getGroup(jid);
  if (current?.gcTimer) updateGroupSettings(jid, { gcTimer: null });
}

/** Pulihkan timer yang tersimpan setelah bot start. */
export function restoreGcTimers() {
  const groups = db.listGroups() || {};
  for (const [jid, record] of Object.entries(groups)) {
    const timer = record?.gcTimer;
    if (!timer || !timer.action || !Number.isFinite(Number(timer.at))) continue;
    const action = timer.action === 'open' ? 'open' : 'close';
    if (Number(timer.at) <= Date.now()) {
      void fireGcTimer(jid, action);
      continue;
    }
    schedule(jid, action, timer.at);
  }
}

export function pendingTimerCount() {
  return timers.size;
}
