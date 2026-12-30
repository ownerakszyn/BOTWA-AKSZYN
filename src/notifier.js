import config from '../config.js';
import db from './db.js';
import { splitText } from './helpers.js';
import { formatTransaction, formatTopup, isOrderTerminal, isTopupTerminal } from './order.js';
import { unwrapData } from './sekalipay.js';

/**
 * Notifier: polling status transaksi pending (order manual, H2H, SMM, top up)
 * lalu mengirim update ke user lewat WhatsApp. Berjalan di background dan aman
 * jika socket sedang terputus.
 */
export function createNotifier({ api, logger, getSock }) {
  const maxAgeMs = Math.max(1, config.notifications.maxAgeHours) * 60 * 60 * 1000;
  let timer = null;
  let polling = false;

  async function sendToUser(sock, jid, text) {
    for (const chunk of splitText(text)) {
      await sock.sendMessage(jid, { text: chunk }, { antiban: false });
    }
  }

  async function pollOrders(sock, now) {
    for (const record of db.listPendingOrders()) {
      if (now - record.createdAt > maxAgeMs) {
        db.updateOrder(record.refId, { terminal: true, trackingExpired: true });
        continue;
      }

      let data;
      let response;
      try {
        response = await api.transaction(record.refId);
        data = unwrapData(response);
      } catch (error) {
        if (error.code === 'HTTP_404' || error.code === 'NOT_FOUND' || error.status === 404) continue;
        logger?.warn?.({ refId: record.refId, code: error.code }, 'Notifier: gagal cek order');
        continue;
      }

      const status = String(data.status || record.status || 'pending').toLowerCase();
      const terminal = isOrderTerminal(data);
      const changed = status !== (record.lastStatus || record.status || '').toLowerCase();
      const licenseChanged = hasNewLicense(record, data);

      if (!changed && !licenseChanged && !(terminal && !record.terminal)) {
        continue;
      }

      try {
        const text = formatTransaction(response, { title: '🔔 *Update Pesanan*' });
        await sendToUser(sock, record.jid, text);
        db.updateOrder(record.refId, {
          status,
          lastStatus: status,
          terminal,
          licenseHash: licenseHashOf(data),
          notifiedAt: Date.now(),
          notifyAttempts: 0
        });
      } catch (error) {
        const attempts = Number(record.notifyAttempts || 0) + 1;
        // Jangan timpa lastStatus/status: update yang gagal harus dikirim ulang di polling berikutnya.
        db.updateOrder(record.refId, { notifyAttempts: attempts });
        logger?.warn?.({ refId: record.refId, error: error.message, attempts }, 'Notifier: gagal kirim update order');
      }
    }
  }

  async function pollTopups(sock, now) {
    for (const record of db.listPendingTopups()) {
      // Top up untuk pembayaran order ditangani paymentService (polling + lanjut order).
      if (record.purpose === 'purchase') continue;
      if (now - record.createdAt > maxAgeMs) {
        db.updateTopup(record.refId, { terminal: true, trackingExpired: true });
        continue;
      }

      let data;
      let response;
      try {
        response = await api.transaction(record.refId);
        data = unwrapData(response);
      } catch (error) {
        if (error.code === 'HTTP_404' || error.code === 'NOT_FOUND' || error.status === 404) continue;
        logger?.warn?.({ refId: record.refId, code: error.code }, 'Notifier: gagal cek top up');
        continue;
      }

      const status = String(data.status || record.status || 'pending').toLowerCase();
      const terminal = isTopupTerminal(status);
      const changed = status !== (record.lastStatus || record.status || '').toLowerCase();

      if (!changed && !(terminal && !record.terminal)) continue;

      try {
        const text = formatTopup(response, { title: '🔔 *Update Top Up*' });
        await sendToUser(sock, record.jid, text);
        db.updateTopup(record.refId, {
          status,
          lastStatus: status,
          terminal,
          notifiedAt: Date.now(),
          notifyAttempts: 0
        });
      } catch (error) {
        const attempts = Number(record.notifyAttempts || 0) + 1;
        // Jangan timpa lastStatus/status: update yang gagal harus dikirim ulang di polling berikutnya.
        db.updateTopup(record.refId, { notifyAttempts: attempts });
        logger?.warn?.({ refId: record.refId, error: error.message, attempts }, 'Notifier: gagal kirim update top up');
      }
    }
  }

  async function poll() {
    if (polling || !config.notifications.enabled) return;
    const sock = getSock?.();
    if (!sock) return;

    polling = true;
    try {
      const now = Date.now();
      await pollOrders(sock, now);
      await pollTopups(sock, now);
    } catch (error) {
      logger?.warn?.({ error: error.message, code: error.code }, 'Notifier: polling error');
    } finally {
      polling = false;
    }
  }

  return {
    start() {
      if (timer || !config.notifications.enabled) return;
      timer = setInterval(() => {
        poll().catch(() => {});
      }, config.notifications.pollIntervalMs);
      if (typeof timer.unref === 'function') timer.unref();
      logger?.info?.({ intervalMs: config.notifications.pollIntervalMs }, 'Notifier aktif.');
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    poll
  };
}

function licenseHashOf(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  const payload = JSON.stringify(
    items.map((item) => [
      item.product_license || null,
      (item.licenses || []).map((license) => license.product_license),
      item.status || null
    ])
  );
  return String(payload.length + ':' + simpleHash(payload));
}

function hasNewLicense(record, data) {
  const hash = licenseHashOf(data);
  return Boolean(record.licenseHash) && record.licenseHash !== hash && hasLicenseData(data);
}

function hasLicenseData(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  return items.some((item) => item.product_license || (Array.isArray(item.licenses) && item.licenses.length));
}

function simpleHash(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return hash.toString(36);
}
