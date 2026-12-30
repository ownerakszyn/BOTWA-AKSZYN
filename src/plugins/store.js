import config from '../../config.js';
import { formatRupiah, footerText, sendLongText, sendTextWithButtons, truncate, userJidOf } from '../helpers.js';
import { getSession, setSession, updateSession, clearSession } from '../state.js';
import { toUserMessage } from '../errors.js';
import {
  estimateTotal,
  formatTransaction,
  isNeutralCheck,
  isOrderTerminal,
  purchaseCheckReason,
  refreshDetail
} from '../order.js';
import {
  applyFieldValue,
  findNextFieldStep,
  getFormRequirements,
  parseFieldInput
} from '../services/catalogForm.js';
import { releaseLock, submitOrder } from '../services/orderService.js';
import { offerResellerTopup, orderKey, sessionTtl } from '../services/paymentService.js';
import { cancelManualOrder } from '../services/manualOrderService.js';
import {
  CATEGORY_KEYS,
  categoryLabel,
  findGame,
  getItemCategory,
  getItemInfo,
  groupByCategory,
  groupCatalog,
  resolveCategoryKey
} from '../services/catalogGroups.js';
import { unwrapData, isNotFoundError } from '../sekalipay.js';
import db from '../db.js';

const ORDER_KEY = (jid) => orderKey(jid);
const VALIDATED_KEY = (jid, itemId) => `validated:${jid}:${itemId}`;
const CANCEL_TEXT = /^(batal|cancel|batalkan)$/i;
const MENU_TEXTS = new Set(['menu', 'start', 'mulai']);
const RETRY_CODES = new Set(['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR']);
const LOCK_CODES = new Set([
  'LOCK_EXPIRED',
  'LOCK_MISMATCH',
  'LOCK_ALREADY_USED',
  'LOCK_RELEASED',
  'LOCK_NOT_FOUND',
  'MAX_ACTIVE_LOCKS_REACHED',
  'INSUFFICIENT_STOCK',
  'MINIMUM_ORDER_NOT_MET'
]);
const CONFIG_ERROR_CODES = new Set([
  'INVALID_API_KEY',
  'MISSING_API_KEY',
  'INVALID_IP',
  'ACCOUNT_MUST_BE_RESELLER',
  'THE_ACCOUNT_HAS_BEEN_SUSPENDED'
]);
const INPUT_STEPS = new Set(['target', 'zone', 'provider_qty', 'quantity', 'opt_smm', 'comment_smm']);
const WAITING_STEPS = new Set([
  'confirm',
  'select_topup_channel',
  'customer_topup_channel',
  'topup_waiting',
  'manual_waiting_payment',
  'manual_waiting_approval',
  'paid_but_insufficient',
  'order_uncertain',
  'submitting'
]);

const isInputStep = (step) =>
  INPUT_STEPS.has(step) || (typeof step === 'string' && step.startsWith('field:'));

export default {
  name: 'store',
  description: 'Katalog produk/kategori, pencarian, favorit, form order dinamis, stock lock, dan hasil transaksi.',

  async onMessage(ctx, { text, message }) {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();
    const prefix = config.bot.prefix;
    const hasMedia = Boolean(message?.message?.imageMessage || message?.message?.documentMessage);

    // Pesan media (bukti pembayaran manual) ditangani plugin manualPayment.
    if (!trimmed && hasMedia) return false;

    if ([`${prefix}katalog`, '/katalog', 'katalog'].includes(lower)) {
      await showCategories(ctx);
      return true;
    }

    if ([`${prefix}favorit`, '/favorit', 'favorit'].includes(lower)) {
      await showFavorites(ctx);
      return true;
    }

    if (lower.startsWith(`${prefix}cari `) || lower.startsWith('/cari ') || lower.startsWith('cari ')) {
      const keyword = trimmed.slice(trimmed.indexOf(' ') + 1).trim();
      if (!keyword) {
        await ctx.sendText(`Contoh: ${prefix}cari pulsa`);
        return true;
      }
      await showProducts(ctx, { keyword });
      return true;
    }

    const key = ORDER_KEY(userJidOf(ctx));
    const order = getSession(key);
    if (!order) return false;

    const step = order.step;

    if (isInputStep(step)) {
      if (CANCEL_TEXT.test(lower)) {
        await cancelOrder(ctx);
        return true;
      }

      if (
        MENU_TEXTS.has(lower) ||
        lower === `${prefix}menu` ||
        lower === `${prefix}start` ||
        lower === '/menu' ||
        lower === '/start'
      ) {
        await releaseLock(ctx.api, order);
        clearSession(key);
        return false;
      }

      if (/^[.*?!$#/][a-zA-Z][a-zA-Z0-9_-]*(?:\s|$)/.test(trimmed) || trimmed.startsWith(prefix) || trimmed.startsWith('/')) {
        return false;
      }

      await handleInput(ctx, order, trimmed);
      return true;
    }

    if (WAITING_STEPS.has(step)) {
      if (CANCEL_TEXT.test(lower)) {
        await cancelOrder(ctx);
        return true;
      }

      if (step === 'confirm' && /^(jumlah|qty)\s+\d+$/i.test(trimmed)) {
        const quantity = Number(trimmed.split(/\s+/)[1]);
        await changeQuantity(ctx, order, quantity);
        return true;
      }
    }

    return false;
  },

  // Dipakai plugin lain (menu) untuk membuka katalog/favorit.
  async showCategories(ctx, page = 0) {
    return showCategories(ctx, page);
  },

  async showFavorites(ctx) {
    return showFavorites(ctx);
  },

  // Dipanggil saat user mengetik menu di tengah flow order: lepas lock & hapus state.
  async cancelForMenu(ctx) {
    const key = ORDER_KEY(userJidOf(ctx));
    const order = getSession(key);
    if (!order) return;
    await releaseLock(ctx.api, order);
    db.cancelPendingPurchasesForJid(userJidOf(ctx));
    if (order.step === 'manual_waiting_payment') {
      await cancelManualOrder(userJidOf(ctx), order.manualOrderId || order.refId);
    }
    clearSession(key);
  },

  // Dipakai plugin payment untuk membatalkan order.
  async cancelOrder(ctx) {
    return cancelOrder(ctx);
  },

  // Dipakai plugin payment untuk membuat order otomatis dengan saldo reseller.
  async processAutoOrder(ctx, order) {
    return processAutoOrder(ctx, order);
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;

    if (id.startsWith('buy:')) {
      await startBuy(ctx, id.slice('buy:'.length));
      return true;
    }

    if (id.startsWith('view:')) {
      await showProduct(ctx, id.slice('view:'.length));
      return true;
    }

    if (id.startsWith('fav:toggle:')) {
      await toggleFavorite(ctx, id.slice('fav:toggle:'.length));
      return true;
    }

    if (id.startsWith('catalog:categories:')) {
      await showCategories(ctx, Number(id.split(':')[2]) || 0);
      return true;
    }

    if (id.startsWith('catalog:group:')) {
      const parts = id.split(':');
      await showGroup(ctx, decodeURIComponent(parts[2] || ''), Number(parts[3]) || 0);
      return true;
    }

    if (id.startsWith('catalog:regions:')) {
      const parts = id.split(':');
      await showRegions(ctx, decodeURIComponent(parts[2] || ''), Number(parts[3]) || 0);
      return true;
    }

    if (id.startsWith('catalog:game:')) {
      const parts = id.split(':');
      await showGame(ctx, decodeURIComponent(parts[2] || ''), Number(parts[3]) || 0);
      return true;
    }

    if (id.startsWith('catalog:region:')) {
      const parts = id.split(':');
      await showProducts(ctx, {
        game: decodeURIComponent(parts[2] || ''),
        region: decodeURIComponent(parts[3] || ''),
        page: Number(parts[4]) || 0
      });
      return true;
    }

    if (id.startsWith('catalog:root:') || id.startsWith('catalog:catalog:')) {
      await showCategories(ctx);
      return true;
    }

    // Alias lama: daftar game/produk.
    if (id.startsWith('catalog:games:') || id.startsWith('catalog:cats:')) {
      await showGameList(ctx, Number(id.split(':')[2]) || 0);
      return true;
    }

    if (id.startsWith('catalog:svc:')) {
      const parts = id.split(':');
      await showProducts(ctx, {
        group: decodeURIComponent(parts[2] || ''),
        service: decodeURIComponent(parts[3] || ''),
        page: Number(parts[4]) || 0
      });
      return true;
    }

    if (id.startsWith('catalog:cat:')) {
      const parts = id.split(':');
      await showProducts(ctx, {
        category: decodeURIComponent(parts[2] || ''),
        page: Number(parts[3]) || 0
      });
      return true;
    }

    if (id.startsWith('catalog:search:')) {
      const parts = id.split(':');
      await showProducts(ctx, {
        keyword: decodeURIComponent(parts[2] || ''),
        page: Number(parts[3]) || 0
      });
      return true;
    }

    if (id === 'store:cancel') {
      await cancelOrder(ctx);
      return true;
    }

    if (id === 'store:qty') {
      await askQuantity(ctx);
      return true;
    }

    if (id === 'store:back') {
      const key = ORDER_KEY(userJidOf(ctx));
      const order = getSession(key);
      if (!order || order.submitting) return true;
      order.step = 'confirm';
      updateSession(key, { step: 'confirm' });
      await sendSummary(ctx, order);
      return true;
    }

    if (id === 'store:skip') {
      const key = ORDER_KEY(userJidOf(ctx));
      const order = getSession(key);
      if (!order || !order.step) return true;
      const next = findNextFieldStep(order.row, order);
      if (!next || !next.optional) {
        await ctx.sendText('Field ini wajib diisi dan tidak bisa dilewati.');
        return true;
      }
      await skipField(ctx, order, next);
      return true;
    }

    if (id === 'store:recheck' || id === 'store:retry') {
      const key = ORDER_KEY(userJidOf(ctx));
      const order = getSession(key);
      if (!order) {
        await ctx.sendText('Sesi order sudah berakhir. Ketik *menu* untuk mulai lagi.');
        return true;
      }
      if (order.submitting) {
        await ctx.sendText('Order sedang diproses, mohon tunggu...');
        return true;
      }
      const req = getFormRequirements(order.row);
      if (req.isPostpaid && !order.inquiryToken) {
        await continueOrder(ctx, order);
      } else {
        await sendSummary(ctx, order);
      }
      return true;
    }

    if (id === 'store:catalog') {
      await showCategories(ctx);
      return true;
    }

    return false;
  }
};

// ---------- Catalog ----------

function stockLabel(row) {
  if (row.stock === null || row.stock === undefined) return 'Stok tersedia';
  if (Number(row.stock) <= 0) return 'Stok habis';
  return `Stok ${row.stock}`;
}

function productRow(row, label) {
  const title = label && String(label).trim() ? label : row.displayName;
  return {
    id: `buy:${row.id}`,
    title: truncate(title, 24),
    description: truncate(`${formatRupiah(row.price)} • ${stockLabel(row)} • ${row.orderProcess}`, 72)
  };
}

const MAX_LIST_ROWS = 10;
// Kategori/game/region/layanan sengaja maksimal 7 baris per halaman agar
// Berikutnya, Sebelumnya, dan Kembali (maks 3 baris) selalu muat di 10 baris.
// CATALOG_PAGE_SIZE (maks 8) hanya mengatur daftar produk + navigasinya.
const CATALOG_PER_PAGE = 7;

// Baris navigasi list. Kembali selalu ada dan tidak pernah terpotong.
function navRows({ page, totalPages, nextId, prevId, backId, backTitle = '⬅️ Kembali', backDesc = 'Halaman sebelumnya' }) {
  const rows = [];
  if (page < totalPages - 1) {
    rows.push({ id: nextId(page + 1), title: '➡️ Berikutnya', description: `Halaman ${page + 2} dari ${totalPages}` });
  }
  if (page > 0) {
    rows.push({ id: prevId(page - 1), title: '⬅️ Sebelumnya', description: `Halaman ${page} dari ${totalPages}` });
  }
  if (backId) rows.push({ id: backId, title: backTitle, description: backDesc });
  return rows;
}

// Layar awal katalog: daftar kategori (Game, Pulsa, Data, E-Wallet, Voucher, SMM, Tagihan/PLN, Lainnya).
async function showCategories(ctx, page = 0) {
  try {
    const items = await ctx.api.items();
    if (!items.length) {
      await ctx.sendText('Katalog sedang kosong.');
      return;
    }

    const groups = groupByCategory(items);
    const totalPages = Math.max(1, Math.ceil(groups.length / CATALOG_PER_PAGE));
    const safePage = Math.min(Math.max(page, 0), totalPages - 1);
    const slice = groups.slice(safePage * CATALOG_PER_PAGE, safePage * CATALOG_PER_PAGE + CATALOG_PER_PAGE);

    const rows = slice.map((group) => ({
      id: `catalog:group:${group.key}:0`,
      title: truncate(group.label, 24),
      description: truncate(`${group.count} produk`, 72)
    }));
    rows.push(
      ...navRows({
        page: safePage,
        totalPages,
        nextId: (number) => `catalog:categories:${number}`,
        prevId: (number) => `catalog:categories:${number}`,
        backId: 'menu:home',
        backTitle: '🏠 Menu Utama',
        backDesc: 'Kembali ke menu'
      })
    );

    await ctx.sendList({
      title: '📂 Pilih Kategori',
      body: `Pilih kategori produk. Total ${groups.length} kategori, ${items.length} produk.`,
      footer: footerText(),
      buttonText: 'Pilih Kategori',
      sections: [{ title: 'Kategori', rows: rows.slice(0, MAX_LIST_ROWS) }]
    });
  } catch (error) {
    ctx.logger?.warn?.(
      { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Gagal memuat kategori'
    );
    await ctx.sendText(`Gagal memuat kategori: ${toUserMessage(error)}`);
  }
}

// Buka satu kategori baku. Game menampilkan game populer dulu; kategori lain menampilkan layanan/produk.
async function showGroup(ctx, groupKey, page = 0) {
  const key = CATEGORY_KEYS.includes(String(groupKey || '').toLowerCase())
    ? String(groupKey).toLowerCase()
    : resolveCategoryKey(groupKey);

  if (key === 'game') {
    await showGameList(ctx, page);
    return;
  }

  try {
    const items = await ctx.api.items();
    const groupItems = items.filter((row) => getItemCategory(row) === key);

    if (!groupItems.length) {
      await ctx.sendButtons({
        title: 'Kategori Kosong',
        body: `Belum ada produk di kategori *${categoryLabel(key)}*.`,
        buttons: [
          { id: 'catalog:categories:0', text: '📂 Kategori' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    const services = groupCatalog(groupItems);

    // Hanya satu layanan: langsung tampilkan produk/varian.
    if (services.length <= 1) {
      await showProducts(ctx, { group: key, service: services[0]?.name || '', page });
      return;
    }

    const totalPages = Math.max(1, Math.ceil(services.length / CATALOG_PER_PAGE));
    const safePage = Math.min(Math.max(page, 0), totalPages - 1);
    const slice = services.slice(safePage * CATALOG_PER_PAGE, safePage * CATALOG_PER_PAGE + CATALOG_PER_PAGE);

    const rows = slice.map((service) => {
      const regionCount = service.regions.size;
      const description = regionCount > 1
        ? `${service.items.length} produk • ${regionCount} region`
        : `${service.items.length} produk`;
      return {
        id: `catalog:svc:${key}:${encodeURIComponent(service.name)}:0`,
        title: truncate(service.name, 24),
        description: truncate(description, 72)
      };
    });
    rows.push(
      ...navRows({
        page: safePage,
        totalPages,
        nextId: (number) => `catalog:group:${key}:${number}`,
        prevId: (number) => `catalog:group:${key}:${number}`,
        backId: 'catalog:categories:0',
        backTitle: '⬅️ Kembali',
        backDesc: 'Pilih kategori lain'
      })
    );

    await ctx.sendList({
      title: `📂 ${categoryLabel(key)}`,
      body: `Pilih layanan di kategori *${categoryLabel(key)}*. Total ${services.length} layanan, ${groupItems.length} produk.`,
      footer: footerText(),
      buttonText: 'Pilih Layanan',
      sections: [{ title: categoryLabel(key), rows: rows.slice(0, MAX_LIST_ROWS) }]
    });
  } catch (error) {
    ctx.logger?.warn?.(
      { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Gagal memuat kategori'
    );
    await ctx.sendText(`Gagal memuat kategori: ${toUserMessage(error)}`);
  }
}

// Daftar game di kategori Game: game populer dari config dulu, lalu alfabetis.
async function showGameList(ctx, page = 0) {
  try {
    const items = await ctx.api.items();
    if (!items.length) {
      await ctx.sendText('Katalog sedang kosong.');
      return;
    }

    const gameItems = items.filter((row) => getItemCategory(row) === 'game');
    const games = groupCatalog(gameItems);
    if (!games.length) {
      await ctx.sendButtons({
        title: 'Belum Ada Game',
        body: 'Kategori Game belum punya produk.',
        buttons: [
          { id: 'catalog:categories:0', text: '📂 Kategori' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    const totalPages = Math.max(1, Math.ceil(games.length / CATALOG_PER_PAGE));
    const safePage = Math.min(Math.max(page, 0), totalPages - 1);
    const slice = games.slice(safePage * CATALOG_PER_PAGE, safePage * CATALOG_PER_PAGE + CATALOG_PER_PAGE);

    const rows = slice.map((game) => {
      const regionCount = game.regions.size;
      const description = regionCount > 1
        ? `${game.items.length} produk • ${regionCount} region`
        : `${game.items.length} produk`;
      return {
        id: `catalog:game:${encodeURIComponent(game.name)}:0`,
        title: truncate(game.name, 24),
        description: truncate(description, 72)
      };
    });
    rows.push(
      ...navRows({
        page: safePage,
        totalPages,
        nextId: (number) => `catalog:group:game:${number}`,
        prevId: (number) => `catalog:group:game:${number}`,
        backId: 'catalog:categories:0',
        backTitle: '⬅️ Kembali',
        backDesc: 'Pilih kategori lain'
      })
    );

    await ctx.sendList({
      title: '🎮 Pilih Game',
      body: `Pilih game. Total ${games.length} game, ${gameItems.length} produk.`,
      footer: footerText(),
      buttonText: 'Pilih Game',
      sections: [{ title: 'Game', rows: rows.slice(0, MAX_LIST_ROWS) }]
    });
  } catch (error) {
    ctx.logger?.warn?.(
      { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Gagal memuat katalog'
    );
    await ctx.sendText(`Gagal memuat katalog: ${toUserMessage(error)}`);
  }
}

// Buka satu game: tampilkan pilihan region dulu jika ada lebih dari satu region.
async function showGame(ctx, gameName, page = 0) {
  try {
    const items = await ctx.api.items();
    const game = findGame(items, gameName);

    if (!game) {
      await ctx.sendButtons({
        title: 'Game Tidak Ditemukan',
        body: 'Game atau produk tidak ditemukan. Pilih lagi dari katalog.',
        buttons: [
          { id: 'catalog:categories:0', text: '📂 Kategori' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    // Game yang punya data region selalu lewat pemilihan region dulu,
    // walaupun regionnya hanya satu. Game tanpa region langsung ke produk.
    if (game.regions.size > 0) {
      await showRegions(ctx, game.name, page);
      return;
    }

    await showProducts(ctx, { game: game.name, page });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Gagal membuka game');
    await ctx.sendText(`Gagal membuka katalog: ${toUserMessage(error)}`);
  }
}

async function showRegions(ctx, gameName, page = 0) {
  try {
    const items = await ctx.api.items();
    const game = findGame(items, gameName);
    if (!game) {
      await ctx.sendText('Game atau produk tidak ditemukan. Pilih lagi dari katalog.');
      return;
    }

    const entries = [...game.regions.values()]
      .sort((a, b) => {
        // Indonesia selalu di atas, sisanya alfabetis.
        if (a.name === 'Indonesia') return -1;
        if (b.name === 'Indonesia') return 1;
        return a.name.localeCompare(b.name);
      })
      .map((region) => ({
        id: `catalog:region:${encodeURIComponent(game.name)}:${encodeURIComponent(region.name)}:0`,
        title: truncate(region.name, 24),
        description: truncate(`${region.items.length} produk`, 72)
      }));

    const regionless = game.items.filter((entry) => !entry.info.region).length;
    if (regionless) {
      entries.push({
        id: `catalog:region:${encodeURIComponent(game.name)}:${encodeURIComponent('__none__')}:0`,
        title: '🌐 Tanpa Region',
        description: `${regionless} produk`
      });
    }

    if (!entries.length) {
      await showProducts(ctx, { game: game.name, page });
      return;
    }

    const totalPages = Math.max(1, Math.ceil(entries.length / CATALOG_PER_PAGE));
    const safePage = Math.min(Math.max(page, 0), totalPages - 1);
    const rows = entries.slice(safePage * CATALOG_PER_PAGE, safePage * CATALOG_PER_PAGE + CATALOG_PER_PAGE);
    rows.push(
      ...navRows({
        page: safePage,
        totalPages,
        nextId: (number) => `catalog:regions:${encodeURIComponent(game.name)}:${number}`,
        prevId: (number) => `catalog:regions:${encodeURIComponent(game.name)}:${number}`,
        backId: 'catalog:group:game:0',
        backTitle: '⬅️ Kembali',
        backDesc: 'Pilih game lain'
      })
    );

    await ctx.sendList({
      title: `🌍 Region ${truncate(game.name, 28)}`,
      body: `Pilih region untuk *${game.name}*. Produk yang tampil hanya dari region yang kamu pilih.`,
      footer: footerText(),
      buttonText: 'Pilih Region',
      sections: [{ title: 'Region', rows: rows.slice(0, MAX_LIST_ROWS) }]
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Gagal memuat region');
    await ctx.sendText(`Gagal memuat region: ${toUserMessage(error)}`);
  }
}

// Urutkan daftar produk dari harga termurah ke termahal. Produk SMM tidak diubah urutannya.
function sortEntriesByPrice(entries = []) {
  const priceOf = (row) => {
    const value = Number(row?.price);
    return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
  };
  const nonSmm = [];
  const smm = [];
  for (const entry of entries) {
    if (getItemCategory(entry.row) === 'smm') smm.push(entry);
    else nonSmm.push(entry);
  }
  nonSmm.sort((a, b) => priceOf(a.row) - priceOf(b.row) || String(a.label || '').localeCompare(String(b.label || '')));
  return [...nonSmm, ...smm];
}

async function showProducts(ctx, { category = '', keyword = '', game = '', region = '', group = '', service = '', page = 0 } = {}) {
  try {
    const items = await ctx.api.items();
    let entries;
    let heading;
    let pageId;
    let emptyText;
    let emptyButtons = [
      { id: 'menu:catalog', text: '🛒 Katalog' },
      { id: 'menu:home', text: '🏠 Menu' }
    ];

    if (service) {
      // Layanan dalam satu kategori (mis. Netflix di Voucher): cocokkan nama layanan
      // setelah region dilepas, agar varian lintas region tetap masuk kelompok yang benar.
      const wantedService = String(service).trim().toLowerCase();
      const wantedGroup = group ? resolveCategoryKey(group) : '';
      entries = items
        .filter((row) => {
          if (wantedGroup && getItemCategory(row) !== wantedGroup) return false;
          return getItemInfo(row).game.toLowerCase() === wantedService;
        })
        .map((row) => ({ row, label: row.displayName }));
      heading = `🛒 ${service}`;
      pageId = (number) =>
        `catalog:svc:${encodeURIComponent(group || wantedGroup)}:${encodeURIComponent(service)}:${number}`;
      emptyText = 'Layanan ini belum punya produk.';
    } else if (keyword) {
      const query = keyword.toLowerCase();
      entries = items
        .filter((row) =>
          `${row.displayName} ${row.productName} ${row.variantName} ${row.category} ${row.sku || ''}`.toLowerCase().includes(query)
        )
        .map((row) => ({ row, label: row.displayName }));
      heading = `🔍 Hasil: ${keyword}`;
      pageId = (number) => `catalog:search:${encodeURIComponent(keyword)}:${number}`;
      emptyText = `Produk tidak ditemukan untuk *${keyword}*. Coba kata lain.`;
    } else if (game) {
      const found = findGame(items, game);
      const gameName = found?.name || game;
      const regionKey = String(region || '').toLowerCase();

      // Jangan campur produk lintas region: game yang punya region harus lewat pilih region.
      if (!regionKey && found && found.regions.size > 0) {
        await showRegions(ctx, gameName, page);
        return;
      }

      const gameEntries = found ? found.items : [];
      const filtered = regionKey
        ? gameEntries.filter((entry) => {
            const itemRegion = String(entry.info.region || '').toLowerCase();
            return regionKey === '__none__' ? !itemRegion : itemRegion === regionKey;
          })
        : gameEntries;
      entries = filtered.map((entry) => ({
        row: entry.item,
        label: entry.info.variantLabel || entry.item.displayName
      }));
      const matchedRegion = regionKey && regionKey !== '__none__' ? found?.regions.get(regionKey) : null;
      const regionLabel =
        regionKey === '__none__' ? 'Tanpa Region' : matchedRegion?.name || (regionKey ? region : '');
      heading = regionLabel && regionKey !== '__none__'
        ? `🛒 ${gameName} — ${regionLabel}`
        : `🛒 ${gameName}`;
      pageId = (number) =>
        regionKey
          ? `catalog:region:${encodeURIComponent(gameName)}:${encodeURIComponent(region)}:${number}`
          : `catalog:game:${encodeURIComponent(gameName)}:${number}`;
      if (regionKey) {
        emptyText = `Produk *${gameName}* untuk region *${regionLabel || '-'}* belum tersedia.`;
        emptyButtons = [
          { id: `catalog:regions:${encodeURIComponent(gameName)}:0`, text: '🌍 Pilih Region' },
          { id: 'catalog:group:game:0', text: '🎮 Pilih Game' }
        ];
      } else {
        emptyText = `Produk *${gameName}* belum tersedia.`;
        emptyButtons = [
          { id: 'catalog:group:game:0', text: '🎮 Pilih Game' },
          { id: 'menu:catalog', text: '🛒 Katalog' }
        ];
      }
    } else {
      // Filter kategori bisa berupa nama kategori API, nama layanan/produk, atau kunci kategori baku.
      const wanted = String(category || '').trim().toLowerCase();
      const wantedKey = resolveCategoryKey(category);
      entries = items
        .filter((row) => {
          if (String(row.category || '').trim().toLowerCase() === wanted) return true;
          if (String(row.productName || '').trim().toLowerCase() === wanted) return true;
          return wantedKey !== 'lainnya' && getItemCategory(row) === wantedKey;
        })
        .map((row) => ({ row, label: row.displayName }));
      heading = `🛒 ${category}`;
      pageId = (number) => `catalog:cat:${encodeURIComponent(category)}:${number}`;
      emptyText = 'Kategori ini belum punya produk.';
    }

    entries = sortEntriesByPrice(entries);

    if (!entries.length) {
      await ctx.sendButtons({
        title: 'Produk Tidak Tersedia',
        body: emptyText,
        footer: footerText(),
        buttons: emptyButtons
      });
      return;
    }

    const pageSize = Math.min(
      8,
      Math.max(1, Number(config.catalog?.pageSize || config.sekalipay.pageSize) || 8)
    );
    const totalPages = Math.max(1, Math.ceil(entries.length / pageSize));
    const safePage = Math.min(Math.max(page, 0), totalPages - 1);
    const rows = entries
      .slice(safePage * pageSize, safePage * pageSize + pageSize)
      .map((entry) => productRow(entry.row, entry.label));

    if (safePage < totalPages - 1) {
      rows.push({
        id: pageId(safePage + 1),
        title: '➡️ Berikutnya',
        description: `Halaman ${safePage + 2} dari ${totalPages}`
      });
    }
    if (safePage > 0) {
      rows.push({
        id: pageId(safePage - 1),
        title: '⬅️ Sebelumnya',
        description: `Halaman ${safePage} dari ${totalPages}`
      });
    }

    await ctx.sendList({
      title: heading,
      body: `Halaman ${safePage + 1}/${totalPages} • ${entries.length} produk`,
      footer: footerText(),
      buttonText: 'Pilih Produk',
      sections: [{ title: truncate(heading, 24), rows: rows.slice(0, 10) }]
    });
  } catch (error) {
    ctx.logger?.warn?.(
      { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Gagal memuat produk'
    );
    await ctx.sendText(`Gagal memuat produk: ${toUserMessage(error)}`);
  }
}

async function showProduct(ctx, itemId) {
  try {
    const row = await findItem(ctx, itemId);
    if (!row) {
      await ctx.sendButtons({
        title: 'Produk Tidak Ditemukan',
        body: 'Produk tidak ditemukan atau katalog sudah berubah.',
        buttons: [
          { id: 'menu:catalog', text: '🛒 Katalog' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    const outOfStock = row.stock !== null && row.stock !== undefined && Number(row.stock) <= 0;
    const fav = db.isFavorite(userJidOf(ctx), row.id);
    const info = getItemInfo(row);
    const lines = [
      `*${row.displayName}*`,
      '',
      `Kategori: ${row.category}`
    ];
    if (getItemCategory(row) === 'game' && info.game) lines.push(`Game: ${info.game}`);
    if (info.region) lines.push(`Region: ${info.region}`);
    lines.push(
      `Harga: *${formatRupiah(row.price)}*`,
      `Stok: ${stockLabel(row)}`,
      `Proses: ${row.orderProcess}`
    );
    if (row.sku) lines.push(`SKU: ${row.sku}`);
    if (row.validation?.available) lines.push('🔍 Cek ID tersedia sebelum order');
    if (row.orderProcess === 'manual') lines.push('⏳ Produk manual: diproses admin setelah order');
    if (row.sellerNote) lines.push('', `ℹ️ ${row.sellerNote}`);
    if (outOfStock) lines.push('', '❌ Stok sedang habis.');

    const buttons = [];
    if (!outOfStock) buttons.push({ id: `buy:${row.id}`, text: '🛒 Beli' });
    if (row.validation?.available) buttons.push({ id: `validate:${row.id}`, text: '🔍 Check ID' });
    buttons.push({ id: `fav:toggle:${row.id}`, text: fav ? '💔 Hapus Favorit' : '⭐ Favorit' });
    if (!buttons.length || (outOfStock && buttons.length < 3)) buttons.push({ id: 'menu:home', text: '🏠 Menu' });

    await ctx.sendButtons({
      title: `📦 ${truncate(row.displayName, 40)}`,
      body: lines.join('\n').slice(0, 1024),
      footer: footerText(),
      buttons: buttons.slice(0, 3)
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Gagal buka produk');
    await ctx.sendText(`Gagal membuka produk: ${toUserMessage(error)}`);
  }
}

async function showFavorites(ctx) {
  try {
    const items = await ctx.api.items();
    const favorites = db.listFavorites(userJidOf(ctx));
    const list = favorites
      .map((id) => items.find((row) => String(row.id) === String(id)))
      .filter(Boolean);

    if (!list.length) {
      await ctx.sendButtons({
        title: '⭐ Favorit Saya',
        body: 'Belum ada produk favorit. Buka produk lalu tekan tombol ⭐ Favorit.',
        buttons: [
          { id: 'menu:catalog', text: '🛒 Katalog' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    await ctx.sendList({
      title: '⭐ Favorit Saya',
      body: 'Pilih produk favorit untuk membuka detail.',
      footer: footerText(),
      buttonText: 'Pilih Produk',
      sections: [{ title: 'Favorit', rows: list.slice(0, 10).map(productRow) }]
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code }, 'Gagal memuat favorit');
    await ctx.sendText(`Gagal memuat favorit: ${toUserMessage(error)}`);
  }
}

async function toggleFavorite(ctx, itemId) {
  try {
    const row = await findItem(ctx, itemId);
    const added = db.toggleFavorite(userJidOf(ctx), itemId);
    await ctx.sendButtons({
      title: added ? '⭐ Ditambahkan ke Favorit' : '💔 Dihapus dari Favorit',
      body: row ? row.displayName : 'Produk',
      buttons: [
        { id: `view:${itemId}`, text: '📦 Lihat Produk' },
        { id: 'menu:favorites', text: '⭐ Favorit' },
        { id: 'menu:home', text: '🏠 Menu' }
      ]
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code }, 'Gagal ubah favorit');
    await ctx.sendText(`Gagal mengubah favorit: ${toUserMessage(error)}`);
  }
}

// ---------- Order flow ----------

async function findItem(ctx, itemId) {
  const items = await ctx.api.items();
  return items.find((row) => String(row.id) === String(itemId)) || null;
}

async function startBuy(ctx, itemId) {
  try {
    const row = await findItem(ctx, itemId);
    if (!row) {
      await ctx.sendText('Produk/variant tidak ditemukan. Buka katalog lagi.');
      return;
    }

    if (row.stock !== null && row.stock !== undefined && Number(row.stock) <= 0) {
      await ctx.sendButtons({
        title: 'Stok Habis',
        body: `*${truncate(row.displayName, 60)}* sedang tidak tersedia.`,
        buttons: [
          { id: 'menu:catalog', text: '🛒 Katalog' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    const validated = getSession(VALIDATED_KEY(userJidOf(ctx), row.id));
    const matched = validated && String(validated.itemId) === String(row.id) ? validated : null;

    // Simpan pilihan game & region ikut sesi order supaya tidak tertukar saat checkout.
    const rowInfo = getItemInfo(row);
    const catalogSelection = {
      category: getItemCategory(row),
      game: rowInfo.game,
      region: rowInfo.region || null
    };

    const order = {
      row,
      catalog: catalogSelection,
      step: null,
      quantity: Math.max(1, Number(config.sekalipay.defaultQuantity) || 1),
      fields: {},
      skippedFields: {},
      target: '',
      targetSkipped: false,
      zoneId: '',
      providerQty: null,
      price: row.price,
      orderPrice: null,
      check: null,
      refId: null,
      orderRefId: null,
      lockToken: null,
      lockExpiresAt: null,
      validation: matched?.result || null,
      inquiry: null,
      inquiryToken: null,
      paymentMode: null,
      autoStrategy: null,
      topupRefId: null,
      topupCredit: 0,
      submitting: false
    };

    // Prefill dari hasil Check ID (hanya jika field yang relevan ada di form).
    if (matched) {
      const req = getFormRequirements(row);
      if (req.steps.some((step) => step.key === 'target') && matched.customerId) {
        applyFieldValue(order, 'target', String(matched.customerId));
      }
      if (req.steps.some((step) => step.key === 'zone_id') && matched.zoneId) {
        applyFieldValue(order, 'zone_id', String(matched.zoneId));
      }
    }

    // Bersihkan sisa lock dari order sebelumnya (jika ada).
    const previous = getSession(ORDER_KEY(userJidOf(ctx)));
    if (previous?.lockToken) await releaseLock(ctx.api, previous);

    setSession(ORDER_KEY(userJidOf(ctx)), order);
    await continueOrder(ctx, order);
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Gagal memilih produk');
    await ctx.sendText(`Gagal memilih produk: ${toUserMessage(error)}`);
  }
}

async function continueOrder(ctx, order) {
  const key = ORDER_KEY(userJidOf(ctx));
  const row = order.row;
  const next = findNextFieldStep(row, order);

  if (next) {
    order.step = next.stepKey;
    updateSession(key, { ...order, step: next.stepKey, submitting: false });
    await promptField(ctx, row, next, order, next.req);
    return;
  }

  const req = getFormRequirements(row);

  // Produk postpaid: inquiry dulu untuk mendapatkan inquiry_token.
  if (req.isPostpaid && !order.inquiryToken) {
    const ok = await fetchInquiry(ctx, order, req);
    if (!ok) return;
  }

  order.step = 'confirm';
  updateSession(key, { ...order, step: 'confirm', submitting: false });
  await sendSummary(ctx, order);
}

function fieldPromptBody(row, step, order, req) {
  const lines = [`Harga: *${formatRupiah(order.price)}*`, ''];
  const hints = [];

  if (step.kind === 'zone') {
    hints.push('Contoh: 9402');
  } else if (step.kind === 'provider_qty') {
    const range = [];
    if (step.min !== null) range.push(`min ${formatRupiah(step.min)}`);
    if (step.max !== null) range.push(`maks ${formatRupiah(step.max)}`);
    if (Number(step.step) > 1) range.push(`kelipatan ${step.step}`);
    if (range.length) hints.push(`(${range.join(', ')})`);
    hints.push('Contoh: 10000');
  } else if (step.kind === 'target') {
    if (req.isSmm) hints.push('Contoh: https://instagram.com/username');
    else if (req.openDenom) hints.push('Contoh: 08123456789');
    else hints.push('Contoh: 256632355');
  } else if (step.kind === 'opt_smm') {
    hints.push('Pisahkan dengan koma. Contoh: @username, #hashtag');
  } else if (step.kind === 'comment_smm') {
    hints.push('Contoh: komen bagus');
  }

  lines.push(`Kirim *${step.label}*.`);
  if (hints.length) lines.push(...hints);
  lines.push('');
  if (step.optional) lines.push('Ketik *skip* untuk melewati.');
  else lines.push('Ketik *batal* untuk membatalkan.');
  return lines.join('\n');
}

async function promptField(ctx, row, step, order, req) {
  await ctx.sendButtons({
    title: `📦 ${truncate(row.displayName, 40)}`,
    body: fieldPromptBody(row, step, order, req).slice(0, 1024),
    footer: footerText(),
    buttons: step.optional
      ? [
          { id: 'store:skip', text: '⏭️ Lewati' },
          { id: 'store:cancel', text: '❌ Batal' }
        ]
      : [{ id: 'store:cancel', text: '❌ Batal' }]
  });
}

async function skipField(ctx, order, step) {
  const key = ORDER_KEY(userJidOf(ctx));
  order.skippedFields = { ...(order.skippedFields || {}), [step.key]: true };
  updateSession(key, { skippedFields: order.skippedFields });
  await continueOrder(ctx, order);
}

async function handleInput(ctx, order, input) {
  const key = ORDER_KEY(userJidOf(ctx));

  if (order.step === 'quantity') {
    const value = String(input).trim();
    if (!/^\d+$/.test(value)) {
      await ctx.sendText(`Jumlah tidak valid. Kirim angka bulat 1 - ${config.store.maxQuantity}.`);
      return;
    }
    const quantity = Number(value);
    if (quantity < 1 || quantity > config.store.maxQuantity) {
      await ctx.sendText(`Jumlah harus 1 - ${config.store.maxQuantity}.`);
      return;
    }
    await changeQuantity(ctx, order, quantity);
    return;
  }

  const row = order.row;
  const next = findNextFieldStep(row, order);
  if (!next || next.stepKey !== order.step) {
    await continueOrder(ctx, order);
    return;
  }

  const value = String(input).trim();
  if (value.toLowerCase() === 'skip') {
    if (!next.optional) {
      await ctx.sendText(`${next.label} wajib diisi dan tidak bisa dilewati.`);
      return;
    }
    await skipField(ctx, order, next);
    return;
  }

  const check = parseFieldInput(row, next, value);
  if (!check.ok) {
    await ctx.sendText(
      `${check.message}\nKirim ${next.label} lagi${next.optional ? ', atau ketik *skip*' : ''}.`
    );
    return;
  }

  applyFieldValue(order, next.key, check.value);
  const patch = { fields: order.fields };
  if (next.key === 'target') patch.target = order.target;
  if (next.key === 'zone_id') patch.zoneId = order.zoneId;
  if (next.key === 'provider_qty') patch.providerQty = order.providerQty;
  updateSession(key, { ...order, ...patch });

  if (next.key === 'provider_qty' && config.store.usePurchaseCheck) await refreshDetail(ctx.api, order);
  await continueOrder(ctx, order);
}

async function changeQuantity(ctx, order, quantity) {
  const key = ORDER_KEY(userJidOf(ctx));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > config.store.maxQuantity) {
    await ctx.sendText(`Jumlah harus 1 - ${config.store.maxQuantity}.`);
    return;
  }
  order.quantity = quantity;
  updateSession(key, { quantity });
  if (config.store.usePurchaseCheck) await refreshDetail(ctx.api, order);
  order.step = 'confirm';
  updateSession(key, { step: 'confirm' });
  await sendSummary(ctx, order);
}

async function askQuantity(ctx) {
  const key = ORDER_KEY(userJidOf(ctx));
  const order = getSession(key);
  if (!order) {
    await ctx.sendText('Tidak ada order aktif. Ketik *menu* untuk mulai.');
    return;
  }
  if (order.submitting) {
    await ctx.sendText('Order sedang diproses, mohon tunggu...');
    return;
  }

  order.step = 'quantity';
  updateSession(key, { step: 'quantity' });
  await ctx.sendButtons({
    title: '✏️ Ubah Jumlah',
    body: [
      `Jumlah sekarang: *${order.quantity}*`,
      '',
      `Kirim jumlah baru (1 - ${config.store.maxQuantity}).`,
      'Ketik *batal* untuk membatalkan.'
    ].join('\n'),
    footer: footerText(),
    buttons: [
      { id: 'store:back', text: '⬅️ Kembali' },
      { id: 'store:cancel', text: '❌ Batal' }
    ]
  });
}

async function fetchInquiry(ctx, order, req) {
  const key = ORDER_KEY(userJidOf(ctx));
  const target = order.fields?.target ?? order.target;
  try {
    const response = await ctx.api.inquiry({ itemId: order.row.id, target });
    const data = unwrapData(response);
    const token = data.inquiry_token || data.token || data.inquiry?.token || null;
    const info = {
      name: data.customer_name || data.display_name || data.account_name || data.name || '-',
      period: data.period || data.periode || '-',
      total: data.total ?? data.amount ?? data.price ?? null,
      adminFee: data.admin_fee ?? data.fee ?? null,
      validUntil: data.expired_at || data.valid_until || data.expires_at || null
    };

    order.inquiry = info;
    order.inquiryToken = token;
    updateSession(key, { inquiry: info, inquiryToken: token }, config.store.orderExpireMs);

    if (!token) {
      order.step = 'confirm';
      updateSession(key, { step: 'confirm' });
      await ctx.sendButtons({
        title: 'Cek Tagihan Gagal',
        body: 'Token tagihan tidak ditemukan dari server. Tekan Cek Ulang untuk mencoba lagi.',
        footer: footerText(),
        buttons: [
          { id: 'store:recheck', text: '🔄 Cek Ulang' },
          { id: 'store:cancel', text: '❌ Batal' }
        ]
      });
      return false;
    }
    return true;
  } catch (error) {
    ctx.logger?.warn?.(
      { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Cek tagihan (inquiry) gagal'
    );
    const code = String(error?.code || '');
    if (code === 'POSTPAID_INQUIRY_EXPIRED' || code === 'REQUIRED_FIELD_MISSING' || code === 'NOT_FOUND') {
      order.fields = { ...(order.fields || {}) };
      delete order.fields.target;
      order.target = '';
      order.inquiry = null;
      order.inquiryToken = null;
      order.step = null;
      updateSession(key, {
        ...order,
        fields: order.fields,
        target: '',
        inquiry: null,
        inquiryToken: null,
        step: null
      });
      await ctx.sendText(`${toUserMessage(error)} Kirim ulang data pelanggan.`);
      await continueOrder(ctx, order);
      return false;
    }
    order.inquiry = null;
    order.inquiryToken = null;
    order.step = 'confirm';
    updateSession(key, { step: 'confirm', inquiry: null, inquiryToken: null });
    await ctx.sendButtons({
      title: 'Cek Tagihan Gagal',
      body: toUserMessage(error),
      footer: footerText(),
      buttons: [
        { id: 'store:recheck', text: '🔄 Cek Ulang' },
        { id: 'store:cancel', text: '❌ Batal' }
      ]
    });
    return false;
  }
}

async function sendSummary(ctx, order) {
  const key = ORDER_KEY(userJidOf(ctx));
  const row = order.row;
  const req = getFormRequirements(row);
  order.submitting = false;

  if (config.store.usePurchaseCheck) {
    await refreshDetail(ctx.api, order);
  }
  updateSession(key, { ...order, submitting: false, step: 'confirm' });

  const check = order.check;
  if (config.store.usePurchaseCheck && check && check.purchasable === false && !isNeutralCheck(check)) {
    await ctx.sendButtons({
      title: '⚠️ Belum Bisa Dibeli',
      body: `*${truncate(row.displayName, 60)}*\n\n${purchaseCheckReason(check)}\n\nKamu bisa cek ulang atau batalkan.`,
      footer: footerText(),
      buttons: [
        { id: 'store:recheck', text: '🔄 Cek Ulang' },
        { id: 'store:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  const total = estimateTotal(row, order);
  order.orderPrice = total;
  updateSession(key, { orderPrice: total });

  const fields = order.fields || {};
  const targetStep = req.steps.find((step) => step.key === 'target');
  const zoneStep = req.steps.find((step) => step.key === 'zone_id');
  const qtyStep = req.steps.find((step) => step.key === 'provider_qty');

  const lines = ['📦 *Konfirmasi Order*', '', `Produk: *${row.displayName}*`];

  const selection = order.catalog || getItemInfo(row);
  if (selection?.category === 'game' && selection.game) lines.push(`Game: *${selection.game}*`);
  if (selection?.region) lines.push(`Region: *${selection.region}*`);

  if (row.sku) lines.push(`SKU: ${row.sku}`);
  lines.push(`Qty: *${order.quantity}*`);
  lines.push(`Harga: ${formatRupiah(order.price)}${req.openDenom ? '' : ' / item'}`);
  if (req.openDenom && fields.provider_qty) {
    lines.push(`${qtyStep?.label || 'Nominal'}: *${formatRupiah(fields.provider_qty)}*`);
  }
  lines.push(`Total estimasi: *${formatRupiah(total)}*`);

  if (targetStep && fields.target !== undefined) {
    const value = Array.isArray(fields.target) ? fields.target.join(', ') : fields.target;
    lines.push(`${targetStep.label}: *${value}*`);
  }
  if (zoneStep && fields.zone_id) lines.push(`${zoneStep.label}: *${fields.zone_id}*`);
  if (Array.isArray(fields.opt_smm) && fields.opt_smm.length) {
    lines.push(`Opsi SMM: *${fields.opt_smm.join(', ')}*`);
  }
  if (fields.comment_smm) lines.push(`Komentar SMM: *${fields.comment_smm}*`);
  for (const [fieldKey, value] of Object.entries(fields)) {
    if (!fieldKey.startsWith('extra:')) continue;
    lines.push(`${fieldKey.slice(6)}: *${Array.isArray(value) ? value.join(', ') : value}*`);
  }

  if (order.validation?.name) {
    const region = order.validation.region;
    const regionSuffix =
      region && region !== '-' && !String(order.validation.name).includes(region) ? ` — ${region}` : '';
    lines.push(`Validasi ID: ${order.validation.name}${regionSuffix}`);
  }
  if (row.stock !== null && row.stock !== undefined) lines.push(`Stok: ${row.stock}`);
  if (req.isManual) lines.push('Proses: manual (admin memproses setelah order)');

  if (req.isPostpaid && order.inquiry) {
    lines.push('', '🧾 *Detail Tagihan*');
    lines.push(`Nama: ${order.inquiry.name}`);
    lines.push(`Periode: ${order.inquiry.period}`);
    if (order.inquiry.total !== null && order.inquiry.total !== undefined) {
      lines.push(`Total tagihan: ${formatRupiah(order.inquiry.total)}`);
    }
    if (order.inquiry.adminFee !== null && order.inquiry.adminFee !== undefined) {
      lines.push(`Biaya admin: ${formatRupiah(order.inquiry.adminFee)}`);
    }
    if (order.inquiry.validUntil) {
      const date = new Date(order.inquiry.validUntil);
      lines.push(`Berlaku: ${Number.isNaN(date.getTime()) ? order.inquiry.validUntil : date.toLocaleString('id-ID')}`);
    }
  }

  if (check?.purchasable === true) lines.push('✅ Produk bisa dibeli saat ini');
  else if (check?.purchasable === false && isNeutralCheck(check)) {
    lines.push('ℹ️ Cek ketersediaan belum bisa dilakukan sekarang.');
  }

  lines.push('', 'Pilih metode pembayaran: *Otomatis* atau *Manual*.');
  lines.push(`Ketik *jumlah <n>* untuk ubah qty (sekarang ${order.quantity}).`);

  const autoAllowed =
    config.payment.enabled && config.payment.allowAuto && config.payment.modes.includes('auto');
  const manualAllowed =
    config.payment.enabled && config.payment.allowManual && config.payment.modes.includes('manual');
  const buttons = [];
  if (autoAllowed) buttons.push({ id: 'pay:auto', text: '⚡ Otomatis' });
  if (manualAllowed) buttons.push({ id: 'pay:manual', text: '🧑‍💼 Manual' });
  buttons.push({ id: 'order:cancel', text: '❌ Batal' });

  await ctx.sendButtons({
    title: '💳 Pilih Pembayaran',
    body: lines.join('\n').slice(0, 1024),
    footer: footerText(),
    buttons: buttons.slice(0, 3)
  });
}

// Dipanggil plugin payment setelah user memilih metode Otomatis (saldo reseller).
async function processAutoOrder(ctx, order) {
  const key = ORDER_KEY(userJidOf(ctx));
  const fresh = getSession(key) || order;
  if (fresh.submitting) {
    await ctx.sendText('Order sedang diproses, mohon tunggu...');
    return;
  }

  fresh.submitting = true;
  fresh.step = 'submitting';
  updateSession(key, { ...fresh, submitting: true, step: 'submitting' }, sessionTtl());

  try {
    const { result, refId } = await submitOrder(ctx.api, fresh, {
      save: (patch) => updateSession(key, patch, sessionTtl())
    });
    fresh.refId = refId;
    await finalizeSuccess(ctx, key, fresh, result);
  } catch (error) {
    await handleOrderFailure(ctx, key, fresh, error);
  }
}

async function finalizeSuccess(ctx, key, order, result) {
  const data = unwrapData(result);
  const refId = data.ref_id || order.refId;
  const status = String(data.status || 'pending').toLowerCase();

  clearSession(key);

  db.addOrder({
    refId,
    jid: userJidOf(ctx),
    itemId: order.row.id,
    itemName: order.row.displayName,
    price: order.price,
    quantity: order.quantity,
    status,
    lastStatus: status,
    terminal: isOrderTerminal(result)
  });

  await sendTextWithButtons(ctx, formatTransaction(result), {
    footer: footerText(),
    buttons: [
      { id: `trx:detail:${refId}`, text: '🔎 Cek Status' },
      { id: `buy:${order.row.id}`, text: '🔁 Beli Lagi' },
      { id: 'menu:home', text: '🏠 Menu' }
    ]
  });
}

async function handleOrderFailure(ctx, key, order, error) {
  order.submitting = false;
  const code = String(error?.code || '');
  ctx.logger?.warn?.(
    { code, status: error?.status, apiMessage: error?.message, apiResponse: error?.data },
    'Order gagal'
  );

  const setState = (patch = {}) => updateSession(key, { ...patch, submitting: false });

  // 1. Timeout/jaringan: cek transaksi dengan ref yang sama; jangan buat ref baru.
  if (RETRY_CODES.has(code) && order.refId) {
    const existing = await tryFetchTransaction(ctx, order.refId);
    if (existing) {
      await finalizeSuccess(ctx, key, order, existing);
      return;
    }
    setState({ step: 'confirm' });
    await ctx.sendButtons({
      title: 'Status Belum Pasti',
      body: `Koneksi ke server terputus. Order dengan ref *${order.refId}* mungkin sudah dibuat.\n\nTekan *Cek Ulang* untuk memeriksa order yang sama, atau batalkan.`,
      footer: footerText(),
      buttons: [
        { id: 'store:recheck', text: '🔄 Cek Ulang' },
        { id: 'store:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  // 2. Ref sudah pernah dipakai: ambil transaksi lama atau buat ref baru.
  if (code === 'REF_ID_ALREADY_EXIST' && order.refId) {
    const existing = await tryFetchTransaction(ctx, order.refId);
    if (existing) {
      await finalizeSuccess(ctx, key, order, existing);
      return;
    }
    await releaseLock(ctx.api, order);
    order.refId = null;
    setState({ step: 'confirm', refId: null, lockToken: null });
    await ctx.sendText('Ref order sudah dipakai dan transaksi lama tidak ditemukan. Sistem akan membuat ref baru — pilih metode pembayaran lagi.');
    await sendSummary(ctx, order);
    return;
  }

  // 3. Lock bermasalah: transaksi belum dibuat, lepas lock & minta konfirmasi ulang.
  if (LOCK_CODES.has(code)) {
    order.lockToken = null;
    setState({ step: 'confirm', lockToken: null });
    await ctx.sendText(toUserMessage(error));
    await sendSummary(ctx, order);
    return;
  }

  // 4. Saldo kurang: tawarkan top up lalu lanjutkan order yang sama.
  if (code === 'BALANCE_IS_INSUFFICIENT') {
    await releaseLock(ctx.api, order);
    order.submitting = false;
    order.step = 'confirm';
    setState({ step: 'confirm', lockToken: null });
    await ctx.sendText('Saldo reseller tidak cukup untuk order ini. Pilih channel top up untuk melanjutkan order yang sama.');
    const offered = await offerResellerTopup(ctx, order);
    if (!offered) {
      await sendSummary(ctx, order);
    }
    return;
  }

  // 5. Field wajib kurang: kembali ke input yang relevan.
  if (code === 'REQUIRED_FIELD_MISSING') {
    await releaseLock(ctx.api, order);
    const field = String(error.field || error.data?.field || '').toLowerCase();
    const fields = { ...(order.fields || {}) };
    const patch = { fields, lockToken: null, step: null };

    if (field.includes('zone')) {
      delete fields.zone_id;
      order.zoneId = '';
      patch.zoneId = '';
    } else if (field.includes('provider') || field.includes('nominal') || field.includes('qty')) {
      delete fields.provider_qty;
      order.providerQty = null;
      patch.providerQty = null;
    } else {
      delete fields.target;
      order.target = '';
      patch.target = '';
    }

    setState(patch);
    await ctx.sendText(`${toUserMessage(error)} Isi datanya lagi.`);
    await continueOrder(ctx, order);
    return;
  }

  // 6. Error konfigurasi: hentikan flow.
  if (CONFIG_ERROR_CODES.has(code)) {
    await releaseLock(ctx.api, order);
    clearSession(key);
    await ctx.sendText(toUserMessage(error));
    return;
  }

  // 7. Penolakan pasti dari server (4xx): transaksi tidak dibuat.
  if (error?.status && error.status >= 400 && error.status < 500) {
    await releaseLock(ctx.api, order);
    clearSession(key);
    const buttons = [
      { id: `buy:${order.row.id}`, text: '🔁 Coba Lagi' },
      { id: 'menu:catalog', text: '🛒 Katalog' },
      { id: 'menu:home', text: '🏠 Menu' }
    ].slice(0, 3);
    await ctx.sendButtons({
      title: 'Order Gagal',
      body: toUserMessage(error),
      footer: footerText(),
      buttons
    });
    return;
  }

  // 8. Error lain yang belum pasti: lepas lock, biarkan coba lagi dengan ref sama.
  await releaseLock(ctx.api, order);
  setState({ lockToken: null, step: 'confirm' });
  await ctx.sendText(toUserMessage(error));
  await sendSummary(ctx, order);
}

async function cancelOrder(ctx) {
  const key = ORDER_KEY(userJidOf(ctx));
  const order = getSession(key);

  if (!order) {
    await ctx.sendText('Tidak ada order aktif. Ketik *menu* untuk mulai.');
    return;
  }
  if (order.submitting) {
    await ctx.sendText('Order sedang diproses dan tidak bisa dibatalkan sekarang.');
    return;
  }
  if (order.step === 'manual_waiting_approval') {
    await ctx.sendText('Order sedang menunggu konfirmasi owner/admin dan belum bisa dibatalkan.');
    return;
  }

  const wasTopupWaiting = order.step === 'topup_waiting';

  await releaseLock(ctx.api, order);
  // Record pembayaran pending TIDAK dihapus: ditandai cancel_requested dan tetap
  // dipolling untuk rekonsiliasi. Jika ternyata sudah dibayar, order diproses/dieskalasi.
  db.cancelPendingPurchasesForJid(userJidOf(ctx));
  if (order.step === 'manual_waiting_payment' || order.step === 'manual_waiting_approval') {
    await cancelManualOrder(userJidOf(ctx), order.manualOrderId || order.refId);
  }
  clearSession(key);

  await ctx.sendButtons({
    title: 'Order Dibatalkan',
    body: wasTopupWaiting
      ? 'Order dibatalkan. Tagihan pending tetap dipantau: jika ternyata sudah kamu bayar, order akan diproses atau admin akan dihubungi. Stok lock sudah dilepas.'
      : 'Order dibatalkan. Stok lock (jika ada) sudah dilepas.',
    footer: footerText(),
    buttons: [
      { id: 'menu:catalog', text: '🛒 Katalog' },
      { id: 'menu:home', text: '🏠 Menu' }
    ]
  });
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

export { ORDER_KEY };
