/**
 * Antiban: antrean kirim per chat dengan jeda acak dan batas laju keluar.
 *
 * Batas:
 * - perMinute: total pesan keluar bot per menit (semua chat).
 * - perUserPerMinute: batas untuk chat pribadi (penerima user).
 * - perChatPerMinute: batas untuk chat grup.
 *
 * Saat batas tercapai, pesan TIDAK dibuang. Pesan menunggu di antrean sampai
 * jendela 1 menit punya slot lagi. Pesan kritis (order/pembayaran) dikirim
 * langsung lewat opsi `immediate` tanpa menunggu antrean atau batas.
 */
import config from '../../config.js';

const WINDOW_MS = 60_000;
const SLOT_MARGIN_MS = 5;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function toLimit(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback;
}

export function createAntibanQueue({
  getOptions = () => config.antiban,
  now = () => Date.now(),
  sleep = defaultSleep,
  random = Math.random
} = {}) {
  const chatChains = new Map();
  const globalSent = [];
  const chatSent = new Map();

  function prune(times, current) {
    while (times.length && current - times[0] >= WINDOW_MS) times.shift();
  }

  function timesFor(jid) {
    let times = chatSent.get(jid);
    if (!times) {
      times = [];
      chatSent.set(jid, times);
    }
    return times;
  }

  function limitFor(jid, options) {
    return jid.endsWith('@g.us')
      ? toLimit(options.perChatPerMinute, 10)
      : toLimit(options.perUserPerMinute, 10);
  }

  // Tunggu sampai ada slot, lalu catat slot secara sinkron agar chat paralel
  // tidak bisa melewati batas global yang sama.
  async function waitAndReserve(jid, options, times) {
    const globalLimit = toLimit(options.perMinute, 20);
    const localLimit = limitFor(jid, options);

    while (true) {
      const current = now();
      prune(globalSent, current);
      prune(times, current);

      let wait = 0;
      if (globalLimit > 0 && globalSent.length >= globalLimit) {
        wait = Math.max(wait, WINDOW_MS - (current - globalSent[0]) + SLOT_MARGIN_MS);
      }
      if (localLimit > 0 && times.length >= localLimit) {
        wait = Math.max(wait, WINDOW_MS - (current - times[0]) + SLOT_MARGIN_MS);
      }
      if (!wait) {
        globalSent.push(current);
        times.push(current);
        return;
      }
      await sleep(wait);
    }
  }

  async function run(jid, fn) {
    const options = getOptions() || {};
    if (!options.enabled) return fn();

    const times = timesFor(jid);
    prune(times, now());

    // Jeda acak hanya antar pesan berikutnya di chat yang sama.
    if (times.length) {
      const minDelay = Math.max(0, Number(options.minDelayMs) || 0);
      const maxDelay = Math.max(minDelay, Number(options.maxDelayMs) || minDelay);
      const target = minDelay + Math.floor(random() * (maxDelay - minDelay + 1));
      const elapsed = now() - times[times.length - 1];
      if (elapsed < target) await sleep(target - elapsed);
    }

    await waitAndReserve(jid, options, times);
    return fn();
  }

  /**
   * Tambahkan pengiriman ke antrean chat. Pengiriman ke chat yang sama berjalan
   * berurutan, chat berbeda paralel. `immediate: true` melewati antrean dan batas.
   */
  function enqueue(jid, fn, { immediate = false } = {}) {
    if (immediate) return Promise.resolve().then(fn);

    const key = String(jid || '');
    const previous = chatChains.get(key) || Promise.resolve();
    const result = previous.then(() => run(key, fn));
    const tail = result.catch(() => {});
    chatChains.set(key, tail);
    void tail.finally(() => {
      if (chatChains.get(key) === tail) chatChains.delete(key);
    });
    return result;
  }

  return { enqueue };
}
