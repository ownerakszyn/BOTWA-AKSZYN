import config from '../../config.js';
import { formatRupiah, sendLongText, truncate, makeRefId, cleanDigits, userJidOf } from '../helpers.js';
import { getSession, setSession, updateSession, clearSession } from '../state.js';
import { formatTopup, isTopupTerminal } from '../order.js';
import { unwrapData, isNotFoundError } from '../sekalipay.js';
import { toUserMessage } from '../errors.js';
import { ownershipAllowed } from '../transactions-service.js';
import { fetchChannels as fetchChannelList, sendPaymentQr } from '../services/paymentService.js';
import db from '../db.js';

const keyFor = (jid) => `topup:${jid}`;
const RETRY_CODES = new Set(['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR']);
const CANCEL_TEXT = /^(batal|cancel|batalkan)$/i;
const MENU_TEXTS = new Set(['menu', 'start', 'mulai']);

export default {
  name: 'topup',
  description: 'Top up saldo reseller lewat channel pembayaran (QRIS/VA/e-wallet).',

  async onMessage(ctx, { text }) {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();
    const prefix = config.bot.prefix;

    // Perintah saldo ditangani plugin balance.js, bukan di sini.
    if ([`${prefix}topup`, '/topup', 'topup', `${prefix}isi`].includes(lower)) {
      await this.showChannels(ctx);
      return true;
    }

    const key = keyFor(userJidOf(ctx));
    const session = getSession(key);
    if (!session || session.step !== 'amount') return false;

    if (CANCEL_TEXT.test(lower)) {
      clearSession(key);
      await ctx.sendText('Top up dibatalkan.');
      return true;
    }

    if (MENU_TEXTS.has(lower) || lower === `${prefix}menu` || lower === `${prefix}start` || lower === '/menu' || lower === '/start') {
      clearSession(key);
      return false;
    }

    if (trimmed.startsWith(prefix) || trimmed.startsWith('/')) return false;

    if (!/^[\d.,\s]+$/.test(trimmed)) {
      await ctx.sendText('Nominal tidak valid. Kirim angka saja, contoh: 100000');
      return true;
    }

    const amount = Number(cleanDigits(trimmed));
    const min = Number(session.channel?.minimum || 0);
    const max = Number(session.channel?.maximum || 0);

    if (!Number.isFinite(amount) || amount <= 0) {
      await ctx.sendText('Nominal tidak valid. Kirim angka lebih dari 0, contoh: 100000');
      return true;
    }
    if (min && amount < min) {
      await ctx.sendText(`Nominal minimal ${formatRupiah(min)} untuk channel ini.`);
      return true;
    }
    if (max && amount > max) {
      await ctx.sendText(`Nominal maksimal ${formatRupiah(max)} untuk channel ini.`);
      return true;
    }

    updateSession(key, { amount });
    session.amount = amount;
    await createTopup(ctx, key, session);
    return true;
  },

  // Dipakai plugin menu untuk membuka daftar channel.
  async showChannels(ctx) {
    return showChannels(ctx);
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;

    if (id === 'menu:topup' || id === 'topup:channels') {
      await this.showChannels(ctx);
      return true;
    }

    if (id.startsWith('topup:channels:')) {
      await this.showChannels(ctx, Number(id.split(':')[2]) || 0);
      return true;
    }

    if (id === 'topup:cancel') {
      clearSession(keyFor(userJidOf(ctx)));
      await ctx.sendText('Top up dibatalkan.');
      return true;
    }

    if (id === 'topup:retry') {
      const key = keyFor(userJidOf(ctx));
      const session = getSession(key);
      if (!session) {
        await ctx.sendText('Sesi top up sudah berakhir. Ketik *topup* untuk mulai lagi.');
        return true;
      }
      await createTopup(ctx, key, session);
      return true;
    }

    if (id.startsWith('topup:create:') || id.startsWith('topup:channel:')) {
      const raw = id.startsWith('topup:create:')
        ? id.slice('topup:create:'.length)
        : id.slice('topup:channel:'.length);
      const code = decodeURIComponent(raw);
      await selectChannel(ctx, code);
      return true;
    }

    if (id.startsWith('topup:status:')) {
      await checkTopupStatus(ctx, id.slice('topup:status:'.length));
      return true;
    }

    return false;
  },

  async showChannels(ctx, page = 0) {
    try {
      const channels = await fetchChannels(ctx);
      if (!channels.length) {
        await ctx.sendText('Belum ada channel top up yang tersedia.');
        return;
      }

      // Maks. 10 baris: 7 channel + Berikutnya/Sebelumnya + Kembali.
      const perPage = 7;
      const totalPages = Math.max(1, Math.ceil(channels.length / perPage));
      const safePage = Math.min(Math.max(page, 0), totalPages - 1);
      const rows = channels
        .slice(safePage * perPage, safePage * perPage + perPage)
        .map((channel) => {
          const active = channel.status === 'on';
          const fee = [
            channel.feeFlat ? `+ ${formatRupiah(channel.feeFlat)}` : '',
            channel.feePercentage ? `${channel.feePercentage}%` : ''
          ]
            .filter(Boolean)
            .join(' ');
          return {
            // Channel nonaktif tetap tampil, tetapi tidak bisa dipilih (ditolak saat dipilih).
            id: `topup:create:${encodeURIComponent(channel.service)}`,
            title: truncate(`${active ? '' : '⛔ '}${channel.name || channel.service}`, 24),
            description: truncate(
              `Min ${formatRupiah(channel.minimum)} • Maks ${formatRupiah(channel.maximum)}${fee ? ` • biaya ${fee}` : ''}${
                active ? '' : ' • nonaktif'
              }`,
              72
            )
          };
        });

      if (safePage < totalPages - 1) {
        rows.push({
          id: `topup:channels:${safePage + 1}`,
          title: '➡️ Berikutnya',
          description: `Halaman ${safePage + 2} dari ${totalPages}`
        });
      }
      if (safePage > 0) {
        rows.push({
          id: `topup:channels:${safePage - 1}`,
          title: '⬅️ Sebelumnya',
          description: `Halaman ${safePage} dari ${totalPages}`
        });
      }
      rows.push({ id: 'menu:home', title: '🏠 Menu', description: 'Kembali ke menu utama' });

      await ctx.sendList({
        title: '💳 Top Up Saldo',
        body: 'Pilih metode pembayaran. Channel nonaktif ditandai ⛔ dan tidak bisa dipilih.',
        footer: config.bot.footer.replace('{name}', config.bot.name),
        buttonText: 'Pilih Channel',
        sections: [{ title: 'Metode pembayaran', rows: rows.slice(0, 10) }]
      });
    } catch (error) {
      ctx.logger?.warn?.(
        { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
        'Gagal ambil channel top up'
      );
      await ctx.sendText(`Gagal memuat channel top up: ${toUserMessage(error)}`);
    }
  }
};

// Normalisasi respons channel memakai fungsi yang sama dengan paymentService.js.
async function fetchChannels(ctx) {
  const list = await fetchChannelList(ctx.api);
  // Channel aktif di depan, nonaktif tetap ditampilkan.
  return [...list].sort((a, b) => (a.status === 'on' ? 0 : 1) - (b.status === 'on' ? 0 : 1));
}

async function selectChannel(ctx, service) {
  try {
    const channels = await fetchChannels(ctx);
    const channel = channels.find((entry) => String(entry.service) === String(service));

    // Channel nonaktif tetap tampil di daftar, tetapi tidak bisa dipilih.
    if (!channel || channel.status !== 'on') {
      await ctx.sendButtons({
        title: 'Channel Tidak Tersedia',
        body: channel
          ? 'Channel ini sedang nonaktif. Pilih channel lain.'
          : 'Channel tidak ditemukan. Pilih channel lain.',
        buttons: [
          { id: 'topup:channels', text: '🔄 Pilih Channel' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    setSession(keyFor(userJidOf(ctx)), {
      step: 'amount',
      code: String(channel.service),
      channel: {
        service: channel.service,
        name: channel.name || channel.service,
        type: channel.type || '-',
        minimum: channel.minimum,
        maximum: channel.maximum,
        feeFlat: channel.feeFlat,
        feePercentage: channel.feePercentage
      },
      refId: null
    });

    const feeLines = [];
    if (channel.feeFlat) feeLines.push(`Biaya tetap: ${formatRupiah(channel.feeFlat)}`);
    if (channel.feePercentage) feeLines.push(`Biaya persen: ${channel.feePercentage}%`);

    await ctx.sendButtons({
      title: `💳 ${truncate(channel.name || channel.service, 40)}`,
      body: [
        `Min: ${formatRupiah(channel.minimum)}`,
        `Maks: ${formatRupiah(channel.maximum)}`,
        ...feeLines,
        '',
        'Kirim nominal top up, contoh: *100000*',
        'Ketik *batal* untuk membatalkan.'
      ].join('\n'),
      footer: config.bot.footer.replace('{name}', config.bot.name),
      buttons: [
        { id: 'topup:channels', text: '🔄 Ganti Channel' },
        { id: 'topup:cancel', text: '❌ Batal' }
      ]
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code }, 'Gagal memilih channel');
    await ctx.sendText(`Gagal memuat channel: ${toUserMessage(error)}`);
  }
}

async function createTopup(ctx, key, session) {
  if (session.creating) {
    await ctx.sendText('Top up sedang diproses, mohon tunggu...');
    return;
  }

  updateSession(key, { creating: true });
  session.creating = true;

  if (!session.refId) {
    session.refId = makeRefId('TP');
    updateSession(key, { refId: session.refId });
  }

  try {
    const response = await ctx.api.topupBalance({
      refId: session.refId,
      code: session.code,
      amount: session.amount
    });
    clearSession(key);
    await showTopupResult(ctx, response, session.refId);
  } catch (error) {
    await handleTopupFailure(ctx, key, session, error);
  }
}

async function handleTopupFailure(ctx, key, session, error) {
  session.creating = false;
  const code = String(error?.code || '');
  ctx.logger?.warn?.({ code, status: error?.status }, 'Top up gagal');

  // Timeout / jaringan: tagihan mungkin sudah terbit dengan ref yang sama.
  if (RETRY_CODES.has(code)) {
    const existing = await tryFetchTransaction(ctx, session.refId);
    if (existing) {
      clearSession(key);
      await showTopupResult(ctx, existing, session.refId);
      return;
    }
    updateSession(key, { creating: false, step: 'retry' });
    await ctx.sendButtons({
      title: 'Status Belum Pasti',
      body: `Koneksi ke server terputus. Tagihan dengan ref *${session.refId}* mungkin sudah dibuat.\n\nTekan tombol di bawah untuk memeriksa tagihan yang sama, atau batalkan.`,
      buttons: [
        { id: 'topup:retry', text: '🔄 Cek & Kirim Ulang' },
        { id: 'topup:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  if (code === 'REF_ID_ALREADY_EXIST') {
    const existing = await tryFetchTransaction(ctx, session.refId);
    if (existing) {
      clearSession(key);
      await showTopupResult(ctx, existing, session.refId);
      return;
    }
    // Ref dipakai pihak lain: buat ref baru, pakai nominal yang sama.
    session.refId = null;
    updateSession(key, { creating: false, refId: null, step: 'amount' });
    await ctx.sendText('Ref top up sudah dipakai. Tekan tombol di bawah untuk membuat tagihan baru.');
    await ctx.sendButtons({
      title: 'Top Up Ulang',
      body: `Channel: ${session.channel?.name || session.code}\nNominal: ${formatRupiah(session.amount)}`,
      buttons: [
        { id: 'topup:retry', text: '🔄 Buat Tagihan' },
        { id: 'topup:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  if (code === 'CODE_NOT_FOUND_OR_INACTIVE' || code.startsWith('AMOUNT_MINIMUM_IS_') || code.startsWith('AMOUNT_MAXIMUM_IS_')) {
    clearSession(key);
    await ctx.sendText(toUserMessage(error));
    await ctx.sendButtons({
      title: 'Top Up',
      body: 'Pilih ulang channel dan nominal.',
      buttons: [
        { id: 'topup:channels', text: '🔄 Pilih Channel' },
        { id: 'menu:home', text: '🏠 Menu' }
      ]
    });
    return;
  }

  const definiteReject = error?.status && error.status >= 400 && error.status < 500;
  if (definiteReject) {
    session.refId = null;
    updateSession(key, { creating: false, refId: null, step: 'amount' });
    await ctx.sendButtons({
      title: 'Top Up Gagal',
      body: `${toUserMessage(error)}\n\nKirim nominal lain, atau pilih channel ulang.`,
      buttons: [
        { id: 'topup:channels', text: '🔄 Pilih Channel' },
        { id: 'topup:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  if (['INVALID_API_KEY', 'MISSING_API_KEY', 'INVALID_IP', 'ACCOUNT_MUST_BE_RESELLER', 'THE_ACCOUNT_HAS_BEEN_SUSPENDED'].includes(code)) {
    clearSession(key);
    await ctx.sendText(toUserMessage(error));
    return;
  }

  // Error tidak pasti lainnya: tetap pakai ref yang sama.
  updateSession(key, { creating: false, step: 'retry' });
  await ctx.sendButtons({
    title: 'Top Up Gagal',
    body: toUserMessage(error),
    buttons: [
      { id: 'topup:retry', text: '🔄 Coba Lagi' },
      { id: 'topup:cancel', text: '❌ Batal' }
    ]
  });
}

async function showTopupResult(ctx, response, fallbackRefId) {
  const data = unwrapData(response);
  const refId = data.ref_id || fallbackRefId;

  db.addTopup({
    refId,
    jid: userJidOf(ctx),
    code: data.payment_code || data.code || null,
    amount: data.amount ?? null,
    status: String(data.status || 'pending').toLowerCase(),
    lastStatus: String(data.status || 'pending').toLowerCase(),
    terminal: isTopupTerminal(data.status || 'pending')
  });

  // Satu pesan berisi QR, detail tagihan, tombol Buka Link / Cek Status / Menu.
  await sendPaymentQr(ctx, data, {
    body: formatTopup(response),
    buttons: [
      { id: `topup:status:${refId}`, text: '🔎 Cek Status' },
      { id: 'menu:home', text: '🏠 Menu' }
    ]
  });
}

async function checkTopupStatus(ctx, refId) {
  const record = db.getTopup(refId) || db.getOrder(refId);
  if (!ownershipAllowed(ctx, record)) {
    await ctx.sendText('Transaksi tidak ditemukan.');
    return;
  }

  try {
    const response = await ctx.api.transaction(refId);
    const data = unwrapData(response);
    const status = String(data.status || 'pending').toLowerCase();

    if (db.getTopup(refId)) {
      db.updateTopup(refId, { status, lastStatus: status, terminal: record?.terminal || isTopupTerminal(status) });
    }

    await sendLongText(ctx, formatTopup(response, { title: '🔎 *Status Top Up*' }));
    await ctx.sendButtons({
      title: 'Cek Status',
      body: `Ref: ${refId}`,
      buttons: [
        { id: `topup:status:${refId}`, text: '🔄 Refresh' },
        { id: 'menu:topup', text: '💳 Top Up' },
        { id: 'menu:home', text: '🏠 Menu' }
      ]
    });
  } catch (error) {
    ctx.logger?.warn?.({ refId, code: error.code }, 'Gagal cek status top up');
    if (isNotFoundError(error)) {
      await ctx.sendText('Tagihan belum ditemukan di server. Coba lagi beberapa saat lagi.');
      return;
    }
    await ctx.sendText(`Gagal cek status top up: ${toUserMessage(error)}`);
  }
}

async function tryFetchTransaction(ctx, refId) {
  if (!refId) return null;
  try {
    const response = await ctx.api.transaction(refId);
    const data = unwrapData(response);
    if (data && (data.ref_id || data.id || data.invoice || data.status)) return response;
    return null;
  } catch (error) {
    if (!isNotFoundError(error)) {
      ctx.logger?.debug?.({ refId, code: error.code }, 'Gagal cek transaksi saat recovery');
    }
    return null;
  }
}
