/**
 * Smoke test tanpa WhatsApp dan tanpa jaringan.
 * Menjalankan plugin asli terhadap server SekaliPay tiruan (global fetch di-mock).
 *
 * Jalankan: npm run smoke
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';

process.env.PAYMENT_API_KEY = 'test_key_smoke';
process.env.PAYMENT_BASE_URL = 'https://sekalipay.test/api';
process.env.DATABASE_FILE = 'data/smoke-db.json';
process.env.OWNER_NUMBERS = '6281234567890';
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.PAYMENT_POLL_INTERVAL_MS = '30000';

// Mulai dari state kosong agar hasil sama saat smoke dijalankan berulang.
for (const leftover of ['data/smoke-db.json', 'data/smoke-jadibot', 'data/smoke-backups']) {
  fs.rmSync(leftover, { recursive: true, force: true });
}

const { default: config } = await import('../config.js');
const { SekaliPayClient, normalizeCatalog } = await import('../src/sekalipay.js');
const { loadPlugins } = await import('../src/pluginLoader.js');
const { sendButtons, sendList, isOwner, extractInteraction, getSenderNumber } = await import('../src/helpers.js');
const { toUserMessage } = await import('../src/errors.js');
const { getSession } = await import('../src/state.js');
const { createNotifier } = await import('../src/notifier.js');
const dbModule = await import('../src/db.js');
const db = dbModule.default;
const { pollPendingPayments, sendPaymentQr, normalizeChannelList, orderKey } = await import('../src/services/paymentService.js');
const {
  resolveCategoryKey,
  getItemCategory,
  groupCatalog,
  popularRank
} = await import('../src/services/catalogGroups.js');
const { SekaliPayBalanceGateway, handleWebhook } = await import('../src/services/paymentGateway.js');
const { buildMenuSections, buildMenuText, groupMenuText, ownerMenuText, maskOwnerNumber, menuPageCount, buildMenuItems, buildFeatureListSections, commandGuide } = await import('../src/plugins/menu.js');
const { buildOwnerCard } = await import('../src/plugins/owner.js');
const { getQuotedMedia } = await import('../src/plugins/rvo.js');
const { rememberViewOnce, getViewOnce, findViewOnce, clearViewOnceCache, isViewOnceContent } = await import('../src/services/viewOnceStore.js');
const groupStore = await import('../src/services/groupStore.js');
const groupTimer = await import('../src/services/groupTimer.js');
const botSettings = await import('../src/services/botSettings.js');
const toolsLib = await import('../src/lib/reusableTools.js');
const { recordCommand, getTopCommands, resetCommandStats } = await import('../src/services/commandStats.js');
const { logError, listErrors, clearErrors } = await import('../src/services/errorLog.js');
const groupSecurity = await import('../src/services/groupSecurity.js');
const stickerLib = await import('../src/services/sticker.js');
const entertainmentLib = await import('../src/lib/entertainment.js');
const entertainmentModule = await import('../src/plugins/entertainment.js');
const vamxModule = await import('../src/plugins/vamx.js');
const rentalModule = await import('../src/plugins/rental.js');
const rentalService = await import('../src/services/rental.js');
const { createAntibanQueue } = await import('../src/services/antiban.js');
const backupLib = await import('../src/services/backup.js');
const botSettingsModule = await import('../src/services/botSettings.js');
const { renderQrPng } = await import('../src/services/qrImage.js');

// ---------- Mock SekaliPay server ----------
const mock = {
  requests: [],
  locks: new Map(),
  created: new Map(),
  topups: new Map(),
  lockSeq: 0,
  trxSeq: 0,
  loseNextOrderResponse: false,
  failNextOrderNoRecord: false,
  loseNextTopupResponse: false,
  insufficientNextTopup: false,
  noQrLink: false,
  balance: 250000,
  orderRefsAttempted: []
};

const variants = [
  {
    id: 3342, sku: 'GA-OPEN', name: '12 Bulan', price: 6000, stock: 50, order_process: 'h2h',
    provider_meta: { open_denom: true, min_qty: 10000, max_qty: 100000, step_qty: 1000, qty_label: 'Nominal' },
    required_fields: [
      { key: 'note', label: 'User ID', required: true },
      { key: 'provider_qty', label: 'Nominal', required: true, min: 10000, max: 100000, step: 1000 }
    ],
    validation: {
      available: true,
      endpoint: '/api/v1/item/validate',
      requires_zone_id: true,
      fields: [
        { key: 'customer_id', label: 'User ID', required: true },
        { key: 'zone_id', label: 'Server ID', required: true }
      ]
    },
    seller_note: 'Masukkan User ID dan Server ID dengan benar.'
  },
  {
    id: 1001, sku: 'NFLX-1M', name: '1 Bulan', price: 45000, stock: null, order_process: 'auto',
    required_fields: [], validation: { available: false }, seller_note: 'Jangan ganti password.'
  },
  {
    id: 1725, sku: 'IG-FOL', name: '100 Followers', price: 5000, stock: null, order_process: 'smm',
    required_fields: [{ key: 'note', label: 'Link Target', required: true }], validation: { available: false }
  },
  {
    id: 900, sku: 'MAN-1', name: 'Manual Top Up', price: 10000, stock: 10, order_process: 'manual',
    required_fields: [], validation: { available: false }
  },
  {
    id: 1500, sku: 'PLN-TOKEN', name: 'Token PLN', price: 20000, stock: null, order_process: 'postpaid',
    required_fields: [{ key: 'note', label: 'Nomor Meter / ID Pelanggan', required: true }],
    validation: { available: false }
  },
  {
    id: 1800, sku: 'SMM-PRO', name: 'Premium SMM', price: 7000, stock: null, order_process: 'smm',
    required_fields: [
      { key: 'link', label: 'Link Post', required: true },
      { key: 'opt_smm', label: 'Opsi Tambahan', required: false },
      { key: 'comment_smm', label: 'Komentar', required: true }
    ],
    validation: { available: false }
  },
  {
    id: 2001, sku: 'ML-ID', name: '86 Diamonds', price: 20000, stock: 10, order_process: 'auto',
    required_fields: [{ key: 'note', label: 'User ID', required: true }], validation: { available: false }
  },
  {
    id: 2002, sku: 'ML-MY', name: '86 Diamonds', price: 21000, stock: 10, order_process: 'auto',
    required_fields: [{ key: 'note', label: 'User ID', required: true }], validation: { available: false }
  },
  {
    id: 2003, sku: 'FF-70', name: '70 Diamonds', price: 10000, stock: 10, order_process: 'auto',
    required_fields: [{ key: 'note', label: 'User ID', required: true }], validation: { available: false }
  }
];

const processOf = (id) => variants.find((variant) => variant.id === Number(id))?.order_process || 'auto';
const baseOf = (id) => variants.find((variant) => variant.id === Number(id)) || {};

const catalogPayload = {
  message: 'OK',
  data: [
    {
      id: 1,
      name: 'Aplikasi Premium',
      products: [
        { id: 10, name: 'Gemini Advanced', variants: variants.filter((v) => [3342, 1001].includes(v.id)) },
        { id: 11, name: 'Instagram SMM', variants: variants.filter((v) => [1725, 1800].includes(v.id)) }
      ]
    },
    {
      id: 2,
      name: 'Layanan Manual',
      products: [
        { id: 20, name: 'Manual Top Up', variants: variants.filter((v) => [900, 1500].includes(v.id)) }
      ]
    },
    {
      id: 3,
      name: 'Game',
      products: [
        { id: 30, name: 'Mobile Legends (Indonesia)', variants: variants.filter((v) => [2001].includes(v.id)) },
        { id: 31, name: 'Mobile Legends (Malaysia)', variants: variants.filter((v) => [2002].includes(v.id)) },
        { id: 32, name: 'Free Fire', variants: variants.filter((v) => [2003].includes(v.id)) }
      ]
    }
  ],
  meta: { total_items: 9 },
  server_time: '2026-12-27T10:00:00+07:00'
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  const method = (options.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/api/, '');
  const body = options.body ? JSON.parse(options.body) : undefined;
  const apiKey = options.headers?.['X-APIKEY'] || options.headers?.['x-apikey'] || '';
  mock.requests.push({ method, path, query: Object.fromEntries(url.searchParams), body, apiKey });
  // Simulasi key gateway salah (F17): key berawalan 'bad' ditolak gateway.
  if (apiKey.startsWith('bad')) return json(401, { message: 'INVALID_API_KEY', error: 'invalid key' });

  if (method === 'GET' && path === '/v1/balance') return json(200, { message: 'OK', data: { balance: mock.balance } });

  if (method === 'GET' && path === '/v1/balance/channels') {
    return json(200, {
      message: 'OK',
      data: [
        { service: 'QRIS_CUSTOM', name: 'QRIS Custom', type: 'qris', minimum: 10000, maximum: 5000000, fee_flat: 0, fee_percentage: 0.7, status: 'on' },
        { service: 'VA_BCA', name: 'VA BCA', type: 'va', minimum: 20000, maximum: 10000000, fee_flat: 4000, fee_percentage: 0, status: 'off' }
      ]
    });
  }

  if (method === 'GET' && (path === '/v1/item' || path === '/v1/item/')) return json(200, catalogPayload);

  if (method === 'GET' && path === '/v1/item/lock') {
    const active = [...mock.locks.values()].filter((lock) => !lock.released && !lock.used);
    return json(200, { success: true, data: active });
  }

  if (method === 'GET' && path.startsWith('/v1/item/')) {
    const id = Number(path.split('/').pop());
    const base = baseOf(id);
    if (!base.id) return json(404, { message: 'ITEM_NOT_FOUND' });
    const providerQty = url.searchParams.get('provider_qty');
    const quantity = Number(url.searchParams.get('quantity') || 1);
    // Open denom: price = biaya produk (nominal provider_qty ditambahkan bot).
    const price = providerQty ? base.price : base.price * quantity;
    return json(200, { message: 'OK', data: { ...base, price, purchase_check: { purchasable: true, code: null, message: null } } });
  }

  if (method === 'POST' && path === '/v1/item/validate') {
    if (body.customer_id === '000') return json(404, { message: 'NOT_FOUND' });
    if (body.item_id === 3342 && !body.zone_id) return json(422, { message: 'ZONE_ID_REQUIRED' });
    return json(200, {
      message: 'OK',
      data: { display_name: 'Aqaa. (Malaysia)', account_name: 'Aqaa.', region: 'Malaysia', region_code: 'MY', cached: false }
    });
  }

  if (method === 'POST' && path === '/v1/item/lock') {
    const token = `LCK-${++mock.lockSeq}`;
    const lock = { lock_token: token, item_id: body.item_id, quantity: body.quantity, released: false, used: false };
    mock.locks.set(token, lock);
    return json(201, { success: true, data: { ...lock, locked_at: new Date().toISOString(), expires_at: new Date(Date.now() + 600000).toISOString() } });
  }

  if (method === 'DELETE' && path.startsWith('/v1/item/lock/')) {
    const token = path.split('/').pop();
    const lock = mock.locks.get(token);
    if (!lock) return json(404, { message: 'LOCK_NOT_FOUND' });
    lock.released = true;
    return json(200, { success: true, message: 'OK' });
  }

  if (method === 'POST' && path === '/v1/trx/inquiry') {
    if (!body.target) return json(422, { message: 'REQUIRED_FIELD_MISSING' });
    return json(200, {
      message: 'OK',
      data: {
        customer_name: 'Budi Santoso',
        period: 'Desember 2026',
        total: 135000,
        admin_fee: 2500,
        inquiry_token: 'INQ-TOKEN-1',
        expired_at: new Date(Date.now() + 600000).toISOString()
      }
    });
  }

  if (method === 'POST' && path === '/v1/trx') {
    const cart = body.carts?.[0] || {
      item_id: body.item_id,
      quantity: body.quantity,
      note: body.note,
      zone_id: body.zone_id,
      provider_qty: body.provider_qty
    };
    if (body.ref_id) mock.orderRefsAttempted.push(body.ref_id);
    if (mock.failNextOrderNoRecord) {
      mock.failNextOrderNoRecord = false;
      throw new Error('socket hang up');
    }
    if (mock.created.has(body.ref_id)) {
      return json(422, { message: 'REF_ID_ALREADY_EXIST', errors: { ref_id: ['REF_ID_ALREADY_EXIST'] } });
    }
    if (body.lock_token) {
      const lock = mock.locks.get(body.lock_token);
      if (!lock || lock.released || lock.used) return json(422, { message: 'LOCK_RELEASED' });
      if (lock.item_id !== Number(cart.item_id) || lock.quantity !== Number(cart.quantity)) {
        return json(422, { message: 'LOCK_MISMATCH' });
      }
      lock.used = true;
    }
    const base = baseOf(cart.item_id);
    const process = base.order_process || 'auto';
    const providerQty = cart.provider_qty ?? (() => {
      try {
        return JSON.parse(cart.note || '{}').provider_qty;
      } catch {
        return undefined;
      }
    })();
    const unitPrice = providerQty ? Math.round(Number(providerQty) / 2) : base.price || 0;
    const status = process === 'manual' ? 'pending' : 'completed';
    const data = {
      id: ++mock.trxSeq,
      ref_id: body.ref_id,
      invoice: `INV${mock.trxSeq}`,
      status,
      amount: unitPrice * Number(cart.quantity),
      items: [
        {
          variant_id: Number(cart.item_id),
          variant_name: base.name,
          product_name: base.id === 3342 ? 'Gemini Advanced' : base.name,
          order_process: process,
          product_license: process === 'auto' ? 'user@mail.com|secret' : null,
          seller_note: base.seller_note || null,
          price: unitPrice,
          qty: Number(cart.quantity),
          note: cart.note || null,
          status: process === 'manual' ? 'pending' : 'sent'
        }
      ]
    };
    if (process === 'h2h') {
      data.h2h_results = [
        {
          variant_id: Number(cart.item_id),
          sn: 'SN-ABC123',
          dispatch_status: 'completed',
          total_units: 1,
          delivered_units: 1,
          failed_units: 0,
          units: [{ sn: 'SN-ABC123', dispatch_status: 'completed' }]
        }
      ];
    }
    const response = { message: 'OK', data };
    mock.created.set(body.ref_id, response);
    if (mock.loseNextOrderResponse) {
      mock.loseNextOrderResponse = false;
      throw new Error('socket hang up');
    }
    return json(200, response);
  }

  if (method === 'GET' && path.startsWith('/v1/trx/')) {
    const refId = decodeURIComponent(path.slice('/v1/trx/'.length));
    const found = mock.created.get(refId) || mock.topups.get(refId);
    if (!found) return json(404, { message: 'NOT_FOUND' });
    return json(200, found);
  }

  if (method === 'POST' && path === '/v1/balance') {
    if (mock.topups.has(body.ref_id)) return json(400, { message: 'REF_ID_ALREADY_EXIST' });
    let price = body.amount;
    if (mock.insufficientNextTopup) {
      mock.insufficientNextTopup = false;
      price = Math.max(1, body.amount - 10000);
    }
    const response = {
      message: 'OK',
      data: {
        invoice: `TOPUP${mock.topups.size + 1}`,
        ref_id: body.ref_id,
        amount: body.amount + (mock.insufficientNextTopup ? 0 : 1000),
        price,
        fees: 1000,
        payment_code: body.code,
        status: 'pending',
        payment_link: 'https://pay.test/invoice/1',
        qr_link: mock.noQrLink ? null : 'https://pay.test/qr/1.png',
        expired_at: new Date(Date.now() + 3600000).toISOString()
      }
    };
    mock.topups.set(body.ref_id, response);
    if (mock.loseNextTopupResponse) {
      mock.loseNextTopupResponse = false;
      throw new Error('socket hang up');
    }
    return json(200, response);
  }

  if (method === 'GET' && path === '/v1/balance/mutations') {
    return json(200, {
      message: 'OK',
      data: [
        {
          id: 1,
          type: 'topup',
          direction: 'credit',
          amount: 100000,
          balance_after: 250000,
          created_at: '2026-12-27T10:00:00+07:00'
        }
      ]
    });
  }

  if (method === 'GET' && path === '/v1/leaderboard') {
    return json(200, { message: 'OK', data: [{ name: 'Reseller 08123456789', total: 100 }] });
  }

  return json(404, { message: 'NOT_FOUND' });
};

// ---------- Harness ----------
const api = new SekaliPayClient();
const logs = [];
const recordLog = (level) => (...args) => {
  logs.push({ level, args });
  if (process.env.SMOKE_DEBUG) console.error(`[${level}]`, ...args);
};
const logger = { info: recordLog('info'), warn: recordLog('warn'), error: recordLog('error'), debug: recordLog('debug') };
const pluginList = await loadPlugins({ api, config, logger });
const plugins = Object.fromEntries(pluginList.map((plugin) => [plugin.name, plugin]));

const sent = [];
const sock = {
  sendMessage: async (to, payload) => {
    sent.push({ to, payload });
    return {};
  },
  relayMessage: async (to, payload, options = {}) => {
    sent.push({ to, payload: { rich: payload }, relayOptions: options });
    return {};
  },
  waUploadToServer: async () => ({
    mediaUrl: 'https://mmg.whatsapp.net/owner-card.mp4',
    directPath: '/v/t62/owner-card'
  }),
  profilePictureUrl: async () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==',
  readMessages: async () => {}
};

function makeCtx(jid, senderIds = [jid]) {
  return {
    sock,
    jid,
    message: { key: { remoteJid: jid } },
    api,
    config,
    logger,
    plugins,
    senderIds,
    senderNumber: getSenderNumber(jid),
    isOwner: isOwner(senderIds),
    sendText: async (text) => {
      sent.push({ to: jid, payload: { text } });
    },
    sendButtons: async (payload) => sendButtons(sock, jid, payload),
    sendList: async (payload) => sendList(sock, jid, payload),
    sendImage: async (image, caption) => {
      sent.push({ to: jid, payload: { image, caption } });
    },
    sendMenu: async () => {}
  };
}

async function sendText(ctx, text) {
  for (const plugin of pluginList) {
    if (typeof plugin.onMessage === 'function' && (await plugin.onMessage(ctx, { text, message: ctx.message }))) {
      return plugin.name;
    }
  }
  return null;
}

async function press(ctx, id) {
  for (const plugin of pluginList) {
    if (typeof plugin.onButton === 'function' && (await plugin.onButton(ctx, { type: 'interactive', id, text: '' }))) {
      return plugin.name;
    }
  }
  return null;
}

const last = () => sent[sent.length - 1];
const textsSince = (index) => sent.slice(index).map((entry) => JSON.stringify(entry.payload)).join('\n');
const payloadText = (entry) => String(entry.payload?.text || entry.payload?.interactive?.body?.text || entry.payload?.interactive?.body || '');
const allTextSince = (index) => sent.slice(index).map(payloadText).join('\n');
const lastBody = () => {
  const payload = last()?.payload || {};
  return String(payload.text || payload.interactive?.body || '');
};
const lastButtonIds = () =>
  (last()?.payload?.interactive?.nativeFlow?.buttons || []).map((button) => button.id);
const lastRows = () => {
  const buttons = last()?.payload?.interactive?.nativeFlow?.buttons || [];
  if (!buttons.length) return [];
  const select = buttons.find((button) => button.type === 'single_select');
  if (select) {
    return (select.sections || []).flatMap((section) =>
      section.rows.map((row) => ({ id: row.id, title: row.title, description: row.description }))
    );
  }
  return buttons.map((button) => ({ id: button.id, title: button.text, description: '' }));
};

// Alur otomatis: buat tagihan QRIS, tandai lunas, lalu polling sampai order dibuat.
async function payAutoWithQris(ctx) {
  await press(ctx, 'pay:auto');
  await press(ctx, 'payment:channel:QRIS_CUSTOM');
  const topupEntry = [...mock.topups.values()].pop();
  topupEntry.data.status = 'paid';
  await pollPendingPayments({ force: true, api, sock });
  return topupEntry;
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✗ ${name}\n    ${error.message}`);
  }
}

// ---------- Tests ----------
console.log('\n▶ Helpers & normalization');

await test('catalog normalization handles categories/products/variants', () => {
  const rows = normalizeCatalog(catalogPayload);
  assert.equal(rows.length, 9);
  const open = rows.find((row) => row.id === 3342);
  assert.equal(open.category, 'Aplikasi Premium');
  assert.equal(open.productName, 'Gemini Advanced');
  assert.equal(open.displayName, 'Gemini Advanced - 12 Bulan');
  assert.equal(open.providerMeta.openDenom, true);
  assert.equal(open.providerMeta.minQty, 10000);
  assert.equal(open.validation.available, true);
  assert.equal(open.validation.requiresZoneId, true);
  assert.equal(open.requiredFields[1].key, 'provider_qty');
  assert.equal(open.requiredFields[1].min, 10000);
  assert.equal(open.sellerNote, 'Masukkan User ID dan Server ID dengan benar.');
});

await test('catalog normalization handles flat rows and direct variants arrays', () => {
  const flat = normalizeCatalog({ data: [{ id: 77, name: 'Pulsa 10K', price: 10500, stock: 5, order_process: 'auto', category: 'Pulsa' }] });
  assert.equal(flat.length, 1);
  assert.equal(flat[0].id, 77);
  assert.equal(flat[0].displayName, 'Pulsa 10K');
  assert.equal(flat[0].orderProcess, 'auto');

  const direct = normalizeCatalog({
    data: [{ id: 5, name: 'Game', variants: [{ id: 51, name: 'V1', price: 1000, order_process: 'auto' }] }]
  });
  assert.equal(direct.length, 1);
  assert.equal(direct[0].variantId, 51);
  assert.equal(direct[0].productId, 5);
});

await test('sekali client retries GET catalog on 503 and does not retry POST', async () => {
  const originalFetch = globalThis.fetch;
  const cacheFile = `data/smoke-catalog-retry-${Date.now()}.json`;
  let getCalls = 0;
  let postCalls = 0;
  globalThis.fetch = async (input, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    if (method === 'POST') {
      postCalls += 1;
      return new Response('<html>503</html>', { status: 503 });
    }
    getCalls += 1;
    if (getCalls < 3) return new Response('<html>503</html>', { status: 503 });
    return json(200, catalogPayload);
  };
  const client = new SekaliPayClient({ cacheFile, retryDelayMs: 0 });
  try {
    const items = await client.items();
    assert.equal(getCalls, 3);
    assert.ok(items.length > 0);
    await assert.rejects(client.createOrder({ itemId: 3342 }), (error) => error.code === 'HTTP_5XX');
    assert.equal(postCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(cacheFile, { force: true });
  }
});

await test('sekali client retries catalog while SekaliPay is rebuilding and shows friendly message', async () => {
  const originalFetch = globalThis.fetch;
  const cacheFile = `data/smoke-catalog-rebuild-${Date.now()}.json`;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls < 3) {
      return json(503, { message: 'CATALOG_REBUILDING', error: 'The item catalog is being rebuilt. Retry shortly.' });
    }
    return json(200, catalogPayload);
  };
  const client = new SekaliPayClient({ cacheFile, retryDelayMs: 0 });
  try {
    const items = await client.items();
    assert.equal(calls, 3);
    assert.ok(items.length > 0);
    assert.match(toUserMessage({ code: 'CATALOG_REBUILDING', status: 503 }), /diperbarui/);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(cacheFile, { force: true });
  }
});

await test('sekali client uses last saved catalog when SekaliPay returns 503', async () => {
  const originalFetch = globalThis.fetch;
  const cacheFile = `data/smoke-catalog-stale-${Date.now()}.json`;
  const client = new SekaliPayClient({ cacheFile, retryDelayMs: 0 });
  try {
    // Ambil katalog sukses sekali agar tersimpan ke file cache.
    const first = await client.items({ force: true });
    assert.ok(first.length > 0);
    assert.ok(fs.existsSync(cacheFile));
    // SekaliPay membalas 503 untuk /v1/item tanpa garis miring; bot harus pakai '/v1/item/'.
    assert.equal(mock.requests.filter((r) => r.path === '/v1/item' || r.path === '/v1/item/').pop()?.path, '/v1/item/');

    // Server mati total: klien baru tetap bisa membuka katalog dari cache.
    globalThis.fetch = async () => new Response('<html>503 Service Temporarily Unavailable</html>', { status: 503 });
    const failing = new SekaliPayClient({ cacheFile, retryDelayMs: 0 });
    const items = await failing.items({ force: true });
    assert.equal(items.length, first.length);
    const u = makeCtx('14000001@s.whatsapp.net');
    u.api = failing;
    sent.length = 0;
    await plugins.store.showCategories(u);
    assert.ok(!sent.some((entry) => /Gagal memuat kategori/.test(entry.payload?.text || '')));
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(cacheFile, { force: true });
  }
});

await test('sendButtons caps quick replies to 3 and uses quick_reply type', async () => {
  sent.length = 0;
  await sendButtons(sock, '1@s.whatsapp.net', {
    title: 'T',
    body: 'B',
    buttons: [1, 2, 3, 4].map((n) => ({ id: `a:${n}`, text: `Tombol ${n}` }))
  });
  const buttons = last().payload.interactive.nativeFlow.buttons;
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].type, 'quick_reply');
  assert.equal(buttons[0].id, 'a:1');
});

await test('sendList caps total rows to 10 and truncates fields', async () => {
  sent.length = 0;
  const rows = Array.from({ length: 15 }, (_, index) => ({
    id: `row:${index}`,
    title: 'Judul yang sangat panjang sekali melebihi batas',
    description: 'Deskripsi '.repeat(20)
  }));
  await sendList(sock, '1@s.whatsapp.net', { title: 'List', body: 'Body', sections: [{ title: 'S', rows }] });
  const select = last().payload.interactive.nativeFlow.buttons[0];
  assert.equal(select.type, 'single_select');
  const total = select.sections.reduce((sum, section) => sum + section.rows.length, 0);
  assert.equal(total, 10);
  assert.equal(select.sections[0].rows[0].title.length, 24);
  assert.equal(select.sections[0].rows[0].description.length, 72);
});

await test('sendList with 2 rows falls back to buttons', async () => {
  sent.length = 0;
  await sendList(sock, '1@s.whatsapp.net', {
    title: 'List',
    body: 'Body',
    sections: [{ title: 'S', rows: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] }]
  });
  const buttons = last().payload.interactive.nativeFlow.buttons;
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].type, 'quick_reply');
});

await test('extractInteraction reads native flow paramsJson, list and button replies', () => {
  const flow = extractInteraction({
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: 'buy:10', display_text: 'Beli' }) }
      }
    }
  });
  assert.equal(flow.id, 'buy:10');
  assert.equal(flow.type, 'interactive');

  const list = extractInteraction({ message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'menu:catalog' } } } });
  assert.equal(list.id, 'menu:catalog');
  assert.equal(list.type, 'list');

  const button = extractInteraction({ message: { templateButtonReplyMessage: { selectedId: 'store:confirm' } } });
  assert.equal(button.id, 'store:confirm');
});

await test('isOwner works with LID jid plus phone alt id', () => {
  assert.equal(isOwner(['123456789012345@lid', '6281234567890@s.whatsapp.net']), true);
  assert.equal(isOwner(['999@s.whatsapp.net']), false);
});

await test('error mapping never exposes raw messages', () => {
  assert.match(toUserMessage({ code: 'BALANCE_IS_INSUFFICIENT' }), /Saldo reseller tidak mencukupi/);
  assert.match(toUserMessage({ code: 'AMOUNT_MINIMUM_IS_10000' }), /minimum/);
  assert.match(toUserMessage({ code: 'SOMETHING_WEIRD', message: 'stack trace here' }), /Terjadi kesalahan/);
  assert.doesNotMatch(toUserMessage({ code: 'SOMETHING_WEIRD', message: 'sk_live_secret' }), /sk_live_secret/);
});

console.log('\n▶ Store flow');

const userA = makeCtx('1111111@s.whatsapp.net');

await test('catalog opens category list first, not game list', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'menu:catalog'), 'menu');
  const rows = lastRows();
  const ids = rows.map((row) => row.id);
  assert.ok(ids.includes('catalog:group:game:0'));
  assert.ok(ids.includes('catalog:group:lainnya:0'));
  assert.ok(ids.includes('menu:home'));
  assert.ok(!ids.some((id) => id.startsWith('catalog:game:')));
  assert.ok(rows.every((row) => row.title.length <= 24));
  assert.ok(rows.every((row) => (row.description || '').length <= 72));
});

await test('Game category lists popular games first and skips popular games not in API', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:group:game:0'), 'store');
  const rows = lastRows();
  const ids = rows.map((row) => row.id);
  const gameIds = ids.filter((id) => id.startsWith('catalog:game:'));
  // popularGames: PUBG Mobile, Mobile Legends, Free Fire. PUBG tidak ada di API -> tidak tampil.
  assert.deepEqual(gameIds, ['catalog:game:Mobile%20Legends:0', 'catalog:game:Free%20Fire:0']);
  assert.ok(ids.includes('catalog:categories:0'));
  assert.ok(!JSON.stringify(rows).includes('PUBG'));
  assert.ok(!ids.some((id) => id.includes('Gemini')));
});

await test('non-game category groups services, then lists products', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:group:voucher:0'), 'store');
  const serviceIds = lastRows().map((row) => row.id);
  assert.ok(serviceIds.includes('catalog:svc:voucher:Gemini%20Advanced:0'));
  assert.ok(serviceIds.includes('catalog:svc:voucher:Instagram%20SMM:0'));
  assert.ok(serviceIds.includes('catalog:categories:0'));

  sent.length = 0;
  assert.equal(await press(userA, 'catalog:svc:voucher:Gemini%20Advanced:0'), 'store');
  const ids = lastRows().map((row) => row.id);
  assert.ok(ids.includes('buy:3342'));
  assert.ok(ids.includes('buy:1001'));
  assert.ok(!ids.includes('buy:1725'));
});

await test('service with region in product name groups and filters correctly', async () => {
  const added = {
    id: 960,
    name: 'Voucher',
    products: [
      {
        id: 9600,
        name: 'Netflix (Indonesia)',
        variants: [
          {
            id: 96001,
            sku: 'NFLX-ID',
            name: '1 Bulan',
            price: 50000,
            stock: 5,
            order_process: 'auto',
            required_fields: [],
            validation: { available: false }
          }
        ]
      },
      {
        id: 9601,
        name: 'Netflix (Malaysia)',
        variants: [
          {
            id: 96002,
            sku: 'NFLX-MY',
            name: '1 Bulan',
            price: 55000,
            stock: 5,
            order_process: 'auto',
            required_fields: [],
            validation: { available: false }
          }
        ]
      }
    ]
  };
  catalogPayload.data.push(added);
  api.cache.clear();
  try {
    sent.length = 0;
    assert.equal(await press(userA, 'catalog:group:voucher:0'), 'store');
    const serviceIds = lastRows().map((row) => row.id);
    assert.ok(serviceIds.includes('catalog:svc:voucher:Netflix:0'));
    assert.ok(!serviceIds.some((id) => id.includes('Netflix%20(')));

    sent.length = 0;
    assert.equal(await press(userA, 'catalog:svc:voucher:Netflix:0'), 'store');
    const ids = lastRows().map((row) => row.id);
    assert.ok(ids.includes('buy:96001'));
    assert.ok(ids.includes('buy:96002'));
    assert.ok(!ids.includes('buy:1001'));
    assert.ok(!ids.includes('buy:1725'));
  } finally {
    catalogPayload.data.pop();
    api.cache.clear();
  }
});

await test('game with multiple regions asks region first, then lists products', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:game:Mobile%20Legends:0'), 'store');
  const regionRows = lastRows();
  const regionIds = regionRows.map((row) => row.id);
  assert.ok(regionIds.includes('catalog:region:Mobile%20Legends:Indonesia:0'));
  assert.ok(regionIds.includes('catalog:region:Mobile%20Legends:Malaysia:0'));
  assert.ok(regionIds.includes('catalog:group:game:0'));

  sent.length = 0;
  assert.equal(await press(userA, 'catalog:region:Mobile%20Legends:Indonesia:0'), 'store');
  const rows = lastRows();
  assert.ok(rows.some((row) => row.id === 'buy:2001'));
  assert.ok(rows.some((row) => row.title === '86 Diamonds'));
  assert.ok(!rows.some((row) => row.id === 'buy:2002'));
});

await test('game without region goes straight to product list', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:game:Free%20Fire:0'), 'store');
  const rows = lastRows();
  assert.ok(rows.some((row) => row.id === 'buy:2003'));
  assert.ok(rows.some((row) => row.title === '70 Diamonds'));
});

await test('game with one region still asks region first, then lists only that region', async () => {
  const gameCategory = catalogPayload.data.find((category) => category.name === 'Game');
  const added = {
    id: 33,
    name: 'Apex Legends (Singapore)',
    variants: [
      {
        id: 2004,
        sku: 'APEX-SG',
        name: '60 Coins',
        price: 15000,
        stock: 5,
        order_process: 'auto',
        required_fields: [],
        validation: { available: false }
      }
    ]
  };
  gameCategory.products.push(added);
  api.cache.clear();
  try {
    sent.length = 0;
    assert.equal(await press(userA, 'catalog:game:Apex%20Legends:0'), 'store');
    const regionIds = lastRows().map((row) => row.id);
    assert.ok(regionIds.includes('catalog:region:Apex%20Legends:Singapura:0'));
    assert.ok(!regionIds.some((id) => id.startsWith('buy:')));

    sent.length = 0;
    assert.equal(await press(userA, 'catalog:region:Apex%20Legends:Singapura:0'), 'store');
    const ids = lastRows().map((row) => row.id);
    assert.ok(ids.includes('buy:2004'));
    assert.ok(!ids.includes('buy:2001'));
    assert.ok(!ids.includes('buy:2003'));
  } finally {
    gameCategory.products.pop();
    api.cache.clear();
  }
});

await test('region without products shows unavailable message and region back button', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:region:Mobile%20Legends:Singapura:0'), 'store');
  assert.match(lastBody(), /belum tersedia/i);
  assert.match(lastBody(), /Singapura/);
  const buttonIds = lastButtonIds();
  assert.ok(buttonIds.includes('catalog:regions:Mobile%20Legends:0'));
  assert.ok(buttonIds.includes('catalog:group:game:0'));
});

await test('order session stores selected game and region and shows them in summary', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'buy:2001'), 'store');
  const order = getSession(orderKey(userA.jid));
  assert.equal(order.catalog.category, 'game');
  assert.equal(order.catalog.game, 'Mobile Legends');
  assert.equal(order.catalog.region, 'Indonesia');

  sent.length = 0;
  await sendText(userA, '123456789');
  assert.match(lastBody(), /Game: \*Mobile Legends\*/);
  assert.match(lastBody(), /Region: \*Indonesia\*/);
  await press(userA, 'store:cancel');
});

await test('legacy category button still lists products', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:cat:Aplikasi%20Premium:0'), 'store');
  const rows = lastRows();
  const ids = rows.map((row) => row.id);
  assert.ok(ids.includes('buy:3342'));
  assert.ok(ids.includes('buy:1001'));
  assert.ok(ids.includes('buy:1725'));
});

await test('legacy catalog aliases still work', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:root:0'), 'store');
  assert.ok(lastRows().some((row) => row.id === 'catalog:group:game:0'));
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:games:0'), 'store');
  assert.ok(lastRows().some((row) => row.id === 'catalog:game:Mobile%20Legends:0'));
});

await test('category pagination keeps Kembali and stays within 10 rows', async () => {
  const extraNames = ['Pulsa', 'Paket Data', 'E-Wallet', 'Voucher', 'SMM', 'Tagihan/PLN'];
  const added = extraNames.map((name, index) => ({
    id: 950 + index,
    name,
    products: [
      {
        id: 9500 + index,
        name: `Produk ${name}`,
        variants: [
          {
            id: 95000 + index,
            sku: `SKU-${index}`,
            name: 'Varian',
            price: 1000,
            stock: 1,
            order_process: 'auto',
            required_fields: [],
            validation: { available: false }
          }
        ]
      }
    ]
  }));
  catalogPayload.data.push(...added);
  api.cache.clear();
  try {
    sent.length = 0;
    assert.equal(await press(userA, 'catalog:categories:0'), 'store');
    const rows = lastRows();
    assert.ok(rows.length <= 10);
    assert.ok(rows.some((row) => row.id === 'catalog:categories:1'));
    assert.ok(rows.some((row) => row.id === 'menu:home'));

    sent.length = 0;
    assert.equal(await press(userA, 'catalog:categories:1'), 'store');
    const page2 = lastRows();
    assert.ok(page2.length <= 10);
    assert.ok(page2.some((row) => row.id === 'catalog:categories:0'));
    assert.ok(page2.some((row) => row.id === 'menu:home'));
  } finally {
    catalogPayload.data.splice(catalogPayload.data.length - added.length);
    api.cache.clear();
  }
});

await test('search command finds product by keyword', async () => {
  sent.length = 0;
  assert.equal(await sendText(userA, '!cari gemini'), 'store');
  const rows = lastRows();
  assert.ok(rows.some((row) => row.id === 'buy:1001'));
  assert.ok(rows.some((row) => row.id === 'buy:3342'));
});

await test('product detail shows Beli + Favorit, and Check ID only when supported', async () => {
  sent.length = 0;
  await press(userA, 'view:1001');
  assert.deepEqual(lastButtonIds(), ['buy:1001', 'fav:toggle:1001']);

  sent.length = 0;
  await press(userA, 'view:3342');
  assert.deepEqual(lastButtonIds(), ['buy:3342', 'validate:3342', 'fav:toggle:3342']);
});

await test('favorite toggle saves and appears in favorites list', async () => {
  sent.length = 0;
  await press(userA, 'fav:toggle:1001');
  assert.ok(db.isFavorite(userA.jid, 1001));
  sent.length = 0;
  await press(userA, 'menu:favorites');
  const rows = lastRows();
  assert.ok(rows.some((row) => row.id === 'buy:1001'));
});

await test('auto order (unlimited stock): no lock, completes, saved to history', async () => {
  sent.length = 0;
  const start = mock.requests.length;
  await press(userA, 'buy:1001');
  assert.deepEqual(lastButtonIds(), ['pay:auto', 'pay:manual', 'order:cancel']);
  await payAutoWithQris(userA);
  assert.ok(sent.some((entry) => payloadText(entry).includes('user@mail.com|secret')));
  assert.ok(sent.some((entry) => payloadText(entry).includes('Jangan ganti password.')));

  const requests = mock.requests.slice(start);
  assert.ok(!requests.some((request) => request.path === '/v1/item/lock'));
  const create = requests.find((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(create.body.carts[0].item_id, 1001);
  assert.equal(create.body.carts[0].quantity, 1);
  assert.match(create.body.ref_id, /^WA-\d{8}-\d{6}-[A-Z0-9]{6}$/);
  assert.equal(create.body.lock_token, undefined);

  const orders = db.listUserOrders(userA.jid);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].terminal, true);
  assert.equal(orders[0].status, 'completed');
});

await test('ID validation flow validates with zone, saves result, prefills order', async () => {
  sent.length = 0;
  await press(userA, 'validate:3342');
  assert.match(lastBody(), /User ID/);

  sent.length = 0;
  await sendText(userA, '123456');
  assert.match(lastBody(), /Server ID/);

  sent.length = 0;
  await sendText(userA, '9402');
  assert.match(allTextSince(0), /Aqaa\./);
  assert.match(allTextSince(0), /Malaysia/);
  assert.deepEqual(lastButtonIds(), ['buy:3342', 'validate:3342', 'menu:home']);

  const validateRequest = mock.requests.filter((request) => request.path === '/v1/item/validate').pop();
  assert.equal(validateRequest.body.item_id, 3342);
  assert.equal(validateRequest.body.customer_id, '123456');
  assert.equal(validateRequest.body.zone_id, '9402');

  // Lanjut beli: target & zone sudah terisi, hanya nominal yang diminta.
  sent.length = 0;
  await press(userA, 'buy:3342');
  assert.match(lastBody(), /Nominal/);
  assert.match(lastBody(), /10000/);
});

await test('open denom order: validates nominal, refreshes price, locks stock, sends JSON note', async () => {
  const start = mock.requests.length;

  sent.length = 0;
  await sendText(userA, '500'); // di bawah minimum 10000
  assert.match(lastBody(), /minimal/i);

  sent.length = 0;
  await sendText(userA, '50.000');
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'pay:auto');
  const summaryText = JSON.stringify(last().payload);
  assert.match(summaryText, /Nominal: \*Rp[\s\u00a0]50\.000\*/);
  assert.match(summaryText, /Total estimasi: \*Rp[\s\u00a0]56\.000\*/);
  assert.match(summaryText, /User ID: \*123456\*/);
  assert.match(summaryText, /Server ID: \*9402\*/);
  assert.match(summaryText, /Aqaa\./);
  assert.ok(!summaryText.includes('Malaysia (MY)) (Malaysia'));

  sent.length = 0;
  await payAutoWithQris(userA);

  const requests = mock.requests.slice(start);
  const detail = requests.find((request) => request.method === 'GET' && request.path === '/v1/item/3342');
  assert.equal(detail.query.provider_qty, '50000');

  const invoice = requests.find((request) => request.method === 'POST' && request.path === '/v1/balance');
  assert.equal(invoice.body.amount, 56000, 'nominal top up = nominal 50.000 + biaya produk 6.000');
  assert.equal(invoice.body.amount - 50000, 6000, 'biaya produk masuk ke tagihan');

  const lock = requests.find((request) => request.method === 'POST' && request.path === '/v1/item/lock');
  assert.equal(lock.body.item_id, 3342);
  assert.equal(lock.body.quantity, 1);

  const create = requests.find((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(create.body.carts[0].item_id, 3342);
  assert.equal(create.body.carts[0].zone_id, '9402');
  assert.equal(create.body.carts[0].provider_qty, 50000);
  const note = JSON.parse(create.body.carts[0].note);
  assert.deepEqual(note, { target: '123456', provider_qty: 50000, zone_id: '9402' });
  assert.match(create.body.lock_token, /^LCK-/);

  const output = allTextSince(0);
  assert.match(output, /SN-ABC123/);
});

await test('SMM order sends JSON note with target, opt_smm, comment_smm', async () => {
  const smmUser = makeCtx('2222222@s.whatsapp.net');
  const start = mock.requests.length;

  sent.length = 0;
  await press(smmUser, 'buy:1725');
  assert.match(lastBody(), /Link Target|target SMM/i);
  await sendText(smmUser, 'https://instagram.com/p/abc');
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'pay:auto');
  await payAutoWithQris(smmUser);

  const create = mock.requests.slice(start).find((request) => request.method === 'POST' && request.path === '/v1/trx');
  const note = JSON.parse(create.body.carts[0].note);
  assert.equal(note.target, 'https://instagram.com/p/abc');
  assert.deepEqual(note.opt_smm, []);
  assert.equal(note.comment_smm, '');
});

await test('validation NOT_FOUND lets user retry the ID', async () => {
  const vUser = makeCtx('3333333@s.whatsapp.net');
  sent.length = 0;
  await press(vUser, 'validate:3342');
  await sendText(vUser, '000');
  assert.match(lastBody(), /Server ID/);
  sent.length = 0;
  await sendText(vUser, '9402');
  assert.match(allTextSince(0), /tidak ditemukan/i);
  assert.equal(getSession(`validate:${vUser.jid}`)?.step, 'customer_id');
  await sendText(vUser, '777');
  assert.match(lastBody(), /Server ID/);
  sent.length = 0;
  await sendText(vUser, '9402');
  assert.match(allTextSince(0), /Aqaa\./);
});

await test('purchase quantity can be changed and total updates', async () => {
  const qUser = makeCtx('4444444@s.whatsapp.net');
  sent.length = 0;
  await press(qUser, 'buy:1001');
  assert.match(JSON.stringify(last().payload), /45\.000/);
  await sendText(qUser, 'jumlah 3');
  assert.match(JSON.stringify(last().payload), /135\.000/);
  const order = getSession(`order:${qUser.jid}`);
  assert.equal(order.quantity, 3);
  assert.equal(order.step, 'confirm');
});

await test('qty change to invalid value is rejected', async () => {
  const qUser = makeCtx('4444444@s.whatsapp.net');
  sent.length = 0;
  await sendText(qUser, 'jumlah 0');
  assert.match(lastBody(), /1 - 1000/);
  assert.equal(getSession(`order:${qUser.jid}`)?.step, 'confirm');
  await sendText(qUser, 'batal');
  assert.equal(getSession(`order:${qUser.jid}`), null);
});

await test('lost response recovers via GET /v1/trx/{ref} without duplicate order', async () => {
  const tUser = makeCtx('5555555@s.whatsapp.net');
  const start = mock.requests.length;
  mock.loseNextOrderResponse = true;

  sent.length = 0;
  await press(tUser, 'buy:1001');
  await payAutoWithQris(tUser);

  const creates = mock.requests.slice(start).filter((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(creates.length, 1);
  const check = mock.requests.slice(start).find((request) => request.method === 'GET' && request.path === `/v1/trx/${creates[0].body.ref_id}`);
  assert.ok(check, 'harus cek transaksi dengan ref yang sama');
  assert.ok(allTextSince(0).includes('user@mail.com|secret'));
  assert.equal(db.listUserOrders(tUser.jid).length, 1);
  assert.equal(db.listUserOrders(tUser.jid)[0].terminal, true);
});

await test('timeout without record keeps ref and succeeds on retry with the same ref', async () => {
  const tUser = makeCtx('6666666@s.whatsapp.net');
  const start = mock.requests.length;
  mock.failNextOrderNoRecord = true;

  sent.length = 0;
  await press(tUser, 'buy:1001');
  await payAutoWithQris(tUser);
  assert.match(lastBody(), /belum pasti/i);
  assert.equal(getSession(`order:${tUser.jid}`).refId != null, true);

  await press(tUser, 'payment:resume');
  const creates = mock.requests.slice(start).filter((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(creates.length, 2);
  assert.equal(creates[0].body.ref_id, creates[1].body.ref_id);
  assert.equal(db.listUserOrders(tUser.jid).length, 1);
});

await test('cancel after uncertain order releases stock lock', async () => {
  const cUser = makeCtx('7777777@s.whatsapp.net');
  // siapkan validated cache + masuk ke step provider_qty
  await press(cUser, 'validate:3342');
  await sendText(cUser, '123456');
  await sendText(cUser, '9402');

  sent.length = 0;
  await press(cUser, 'buy:3342');
  await sendText(cUser, '50000');
  mock.failNextOrderNoRecord = true;
  await payAutoWithQris(cUser);

  const order = getSession(`order:${cUser.jid}`);
  assert.ok(order.lockToken, 'lock tersimpan di state');
  const lockToken = order.lockToken;
  assert.equal(mock.locks.get(lockToken).released, false);

  sent.length = 0;
  await press(cUser, 'store:cancel');
  assert.equal(mock.locks.get(lockToken).released, true);
  assert.equal(getSession(`order:${cUser.jid}`), null);
  assert.match(lastBody(), /dibatalkan/i);
});

await test('manual order is pending and notifier sends update with license', async () => {
  const mUser = makeCtx('8888888@s.whatsapp.net');
  sent.length = 0;
  await press(mUser, 'buy:900');
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'pay:auto');
  const start = mock.requests.length;
  await payAutoWithQris(mUser);

  const create = mock.requests.slice(start).find((request) => request.method === 'POST' && request.path === '/v1/trx');
  const refId = create.body.ref_id;
  const record = db.getOrder(refId);
  assert.equal(record.terminal, false);
  assert.equal(record.status, 'pending');

  const saved = mock.created.get(refId);
  saved.data.status = 'completed';
  saved.data.items[0].status = 'sent';
  saved.data.items[0].product_license = 'LIC-MANUAL-1';

  sent.length = 0;
  const notifier = createNotifier({ api, logger, getSock: () => sock });
  await notifier.poll();
  assert.ok(allTextSince(0).includes('Update Pesanan'), JSON.stringify(logs));
  assert.ok(allTextSince(0).includes('LIC-MANUAL-1'));
  assert.equal(db.getOrder(refId).terminal, true);
  assert.equal(db.getOrder(refId).notifiedAt != null, true);
});

console.log('\n▶ Top up, history, admin');

await test('topup channel list shows active and inactive channels', async () => {
  const tUser = makeCtx('9999999@s.whatsapp.net');
  sent.length = 0;
  assert.equal(await press(tUser, 'menu:topup'), 'menu');
  const rows = lastRows();
  assert.ok(rows.some((row) => /⛔ VA BCA/.test(row.title)));
  assert.ok(rows.some((row) => /QRIS Custom/.test(row.title)));
  assert.ok(rows.some((row) => row.id === 'menu:home'));
});

await test('inactive channel selection is rejected', async () => {
  const tUser = makeCtx('9999999@s.whatsapp.net');
  sent.length = 0;
  await press(tUser, 'topup:create:VA_BCA');
  assert.match(lastBody(), /nonaktif/i);
});

await test('topup validates amount range, creates payment, handles lost response with same ref', async () => {
  const tUser = makeCtx('9999999@s.whatsapp.net');
  const start = mock.requests.length;

  sent.length = 0;
  await press(tUser, 'topup:create:QRIS_CUSTOM');
  assert.match(lastBody(), /Min:/);

  sent.length = 0;
  await sendText(tUser, '5000');
  assert.match(lastBody(), /minimal/i);

  sent.length = 0;
  await sendText(tUser, 'abc');
  assert.match(lastBody(), /tidak valid/i);

  mock.loseNextTopupResponse = true;
  sent.length = 0;
  const topupCountBefore = mock.topups.size;
  await sendText(tUser, '50.000');
  assert.equal(mock.topups.size, topupCountBefore + 1);
  const refId = [...mock.topups.keys()].pop();
  // Respons hilang → recovery menampilkan tagihan yang sama.
  assert.match(textsSince(0), /pay\.test\/invoice\/1/);
  assert.equal(db.getTopup(refId).status, 'pending');

  const topupPosts = mock.requests.slice(start).filter((request) => request.path === '/v1/balance');
  assert.equal(topupPosts.length, 1);
  assert.equal(topupPosts[0].body.amount, 50000);
  assert.equal(topupPosts[0].body.code, 'QRIS_CUSTOM');

  // Notifier: topup paid → user dapat notifikasi.
  const saved = mock.topups.get(refId);
  saved.data.status = 'paid';
  sent.length = 0;
  const notifier = createNotifier({ api, logger, getSock: () => sock });
  await notifier.poll();
  assert.ok(allTextSince(0).includes('Update Top Up'), JSON.stringify(logs));
  assert.ok(allTextSince(0).includes('paid'));
  assert.equal(db.getTopup(refId).terminal, true);
});

await test('history and transaction detail respect ownership', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1212121@s.whatsapp.net');

  sent.length = 0;
  await sendText(userA, '!riwayat');
  const rows = lastRows();
  assert.ok(rows.length >= 1);
  assert.ok(rows[0].id.startsWith('trx:detail:'));

  const refId = db.listUserOrders(userA.jid)[0].refId;
  sent.length = 0;
  await press(userA, `trx:detail:${refId}`);
  assert.match(allTextSince(0), /Status Transaksi/);

  sent.length = 0;
  await press(other, `trx:detail:${refId}`);
  assert.match(lastBody(), /tidak ditemukan/i);

  sent.length = 0;
  await sendText(owner, `!trx ${refId}`);
  assert.match(allTextSince(0), /Status Transaksi/);

  // Riwayat kosong: payload harus objek tombol, bukan string JID.
  const empty = makeCtx('1717171@s.whatsapp.net');
  sent.length = 0;
  await sendText(empty, '!riwayat');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, empty.jid);
  assert.equal(typeof sent[0].payload, 'object');
  assert.match(textsSince(0), /Riwayat Order/);
  assert.match(lastBody(), /belum punya riwayat/i);
  assert.deepEqual(lastButtonIds().sort(), ['menu:catalog', 'menu:home']);
});

await test('balance is owner-only by default', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1313131@s.whatsapp.net');

  sent.length = 0;
  await sendText(other, '!saldo');
  assert.match(lastBody(), /hanya bisa dilihat admin/i);

  sent.length = 0;
  await press(other, 'menu:balance');
  assert.match(lastBody(), /hanya bisa dilihat admin/i);

  sent.length = 0;
  await sendText(owner, '!saldo');
  assert.match(allTextSince(0), /250\.000/);

  sent.length = 0;
  await sendText(other, '!settings');
  assert.equal(sent.length, 0, 'non-owner tidak boleh melihat settings');
});

await test('broadcast requires confirmation, skips opted-out users, and is owner-only', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1414141@s.whatsapp.net');

  sent.length = 0;
  await sendText(owner, '!broadcast halo semua');
  assert.match(lastBody(), /confirm/i);

  sent.length = 0;
  await sendText(other, '!broadcast confirm spam');
  assert.equal(sent.length, 0);

  sent.length = 0;
  await sendText(other, '!stop');
  assert.equal(db.isOptedOut(other.jid), true);

  const targetsBefore = db.listBroadcastUsers().map((user) => user.jid);
  assert.ok(!targetsBefore.includes(other.jid));

  // Percepat jeda broadcast untuk test.
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => originalSetTimeout(fn, 0);
  try {
    sent.length = 0;
    await sendText(owner, '!broadcast confirm Info promo');
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
  const broadcasts = sent.filter((entry) => String(entry.payload?.text || '').includes('Info promo'));
  assert.equal(broadcasts.length, targetsBefore.length);
  assert.ok(broadcasts.every((entry) => !entry.to.includes(other.jid)));
  assert.ok(broadcasts.every((entry) => String(entry.payload.text).includes('!stop')));
});

await test('owner admin commands: stats, locks, leaderboard, settings', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);

  sent.length = 0;
  await sendText(owner, '!stats');
  assert.match(lastBody(), /Laporan Hari Ini/);

  sent.length = 0;
  await sendText(owner, '!locks');
  assert.match(lastBody(), /Stok Lock/i);

  sent.length = 0;
  await sendText(owner, '!leaderboard');
  assert.match(lastBody(), /Top 10 Reseller/);
  assert.ok(!lastBody().includes('6281234567890'), 'nomor lengkap disensor');

  sent.length = 0;
  await sendText(owner, '!settings');
  assert.match(lastBody(), /Pengaturan Aktif/);
  assert.ok(!lastBody().includes('test_key_smoke'), 'API key tidak ditampilkan');
});

await test('owner panel: only owner can open, balance/mutations/stats work', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1818181@s.whatsapp.net');

  // Non-owner ditolak di perintah dan tombol.
  sent.length = 0;
  await sendText(other, '!admin');
  assert.match(lastBody(), /Hubungi admin/i);

  sent.length = 0;
  await sendText(other, '!mutasi');
  assert.equal(sent.length, 0);

  sent.length = 0;
  await press(other, 'admin:open');
  assert.match(lastBody(), /khusus owner\/admin/i);

  sent.length = 0;
  await press(other, 'admin:balance');
  assert.match(lastBody(), /khusus owner\/admin/i);

  // Owner melihat panel dan isinya.
  sent.length = 0;
  await sendText(owner, '!admin');
  assert.match(lastBody(), /Menu khusus owner\/admin/);
  assert.equal(last().payload.interactive.header.title, '🛠️ Panel Admin');
  const ids = lastRows().map((row) => row.id);
  assert.ok(ids.includes('admin:balance'));
  assert.ok(ids.includes('admin:mutations'));
  assert.ok(ids.includes('admin:stats'));

  sent.length = 0;
  await press(owner, 'admin:balance');
  assert.match(allTextSince(0), /250\.000/);

  sent.length = 0;
  await press(owner, 'admin:mutations');
  assert.match(allTextSince(0), /Mutasi Saldo Terakhir/);
  assert.match(allTextSince(0), /100\.000/);

  sent.length = 0;
  await sendText(owner, '!mutasi');
  assert.match(allTextSince(0), /Mutasi Saldo Terakhir/);

  sent.length = 0;
  await press(owner, 'admin:stats');
  assert.match(lastBody(), /Laporan Hari Ini/);
});

console.log('\n▶ Odd interactions');

await test('help command shows help text (not menu)', async () => {
  const u = makeCtx('1515151@s.whatsapp.net');
  sent.length = 0;
  assert.equal(await sendText(u, '!help'), 'menu');
  assert.match(lastBody(), /Bantuan/);
  assert.match(lastBody(), /topup/);
  // Alur otomatis: tagihan QRIS/e-wallet dulu, order setelah lunas.
  assert.match(lastBody(), /tagihan QRIS\/e-wallet/i);
  assert.match(lastBody(), /pembayaran terverifikasi/i);
  assert.doesNotMatch(lastBody(), /saldo reseller dipotong langsung/i);
  sent.length = 0;
  assert.equal(await sendText(u, '.help'), 'menu', 'prefix . harus diterima di chat pribadi');
  assert.match(lastBody(), /prefix \. \* \? ! \$ # \//);
  sent.length = 0;
  assert.equal(await sendText(u, '.menu'), 'menu', 'prefix . harus membuka menu');
});

await test('out of stock product disables Beli button', async () => {
  const u = makeCtx('1616161@s.whatsapp.net');
  const original = catalogPayload.data[1].products[0].variants[0].stock;
  catalogPayload.data[1].products[0].variants[0].stock = 0;
  const { SekaliPayClient: Client } = await import('../src/sekalipay.js');
  const freshApi = new Client();
  const ctx = { ...u, api: freshApi };
  sent.length = 0;
  await press(ctx, 'view:900');
  assert.ok(!lastButtonIds().includes('buy:900'));
  assert.match(lastBody(), /habis/i);
  catalogPayload.data[1].products[0].variants[0].stock = original;
});

await test('cancel clears lock and state; menu during input clears flow', async () => {
  const u = makeCtx('1717171@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1725');
  assert.equal(getSession(`order:${u.jid}`)?.step, 'target');
  await sendText(u, '!menu');
  assert.equal(getSession(`order:${u.jid}`), null);
});

console.log('\n▶ Payment flow (auto & manual)');

await test('dynamic form: field SMM tambahan, field opsional bisa skip, field wajib tidak', async () => {
  const u = makeCtx('2121212@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1800');
  assert.match(lastBody(), /Link Post/);
  assert.ok(!lastButtonIds().includes('store:skip'), 'field wajib tanpa tombol lewati');
  sent.length = 0;
  await sendText(u, 'skip');
  assert.match(lastBody(), /wajib diisi/i);
  await sendText(u, 'https://instagram.com/p/xyz');
  assert.match(lastBody(), /Opsi Tambahan/);
  assert.ok(lastButtonIds().includes('store:skip'), 'field opsional punya tombol lewati');
  await press(u, 'store:skip');
  assert.match(lastBody(), /Komentar/);
  sent.length = 0;
  await sendText(u, 'keren');
  assert.deepEqual(lastButtonIds(), ['pay:auto', 'pay:manual', 'order:cancel']);
  const start = mock.requests.length;
  await payAutoWithQris(u);
  const create = mock.requests.slice(start).find((r) => r.method === 'POST' && r.path === '/v1/trx');
  const note = JSON.parse(create.body.carts[0].note);
  assert.equal(note.target, 'https://instagram.com/p/xyz');
  assert.deepEqual(note.opt_smm, []);
  assert.equal(note.comment_smm, 'keren');
});

await test('customer_topup: invoice QRIS, poll paid, order dibuat otomatis', async () => {
  const originalStrategy = config.payment.auto.strategy;
  config.payment.auto.strategy = 'customer_topup';
  try {
    const u = makeCtx('3131313@s.whatsapp.net');
    sent.length = 0;
    const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    assert.ok(lastRows().some((row) => row.id === 'payment:channel:QRIS_CUSTOM'));
    sent.length = 0;
    await press(u, 'payment:channel:QRIS_CUSTOM');
    assert.equal(
      mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length,
      trxBefore,
      'order tidak dibuat sebelum pembayaran lunas'
    );
    const topupEntry = [...mock.topups.values()].pop();
    const refTopup = topupEntry.data.ref_id;
    assert.match(refTopup, /^TP-/);
    assert.ok(sent.some((entry) => entry.payload?.interactive?.header?.image), 'QR dikirim sebagai gambar');
    assert.equal(topupEntry.data.price, 45000, 'nominal masuk = harga order');
    assert.ok(topupEntry.data.amount > 45000, 'biaya channel ditambahkan SekaliPay di total tagihan');
    const payButtons = last().payload.interactive.nativeFlow.buttons;
    assert.ok(payButtons.some((b) => b.type === 'cta_url' && b.url === 'https://pay.test/invoice/1'), 'tombol buka link');
    assert.ok(payButtons.some((b) => b.id === 'order:cancel'), 'tombol batal');
    assert.ok(payButtons.some((b) => b.id === 'menu:help'), 'tombol bantuan');
    assert.equal(payButtons.length, 3, 'maksimal 3 tombol');
    assert.equal(sent.filter((entry) => entry.to === u.jid).length, 1, 'QR dan tombol dalam satu pesan');

    topupEntry.data.status = 'paid';
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    assert.equal(
      mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length,
      trxBefore + 1,
      'order dibuat setelah pembayaran lunas'
    );

    const create = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').pop();
    assert.equal(create.body.carts[0].item_id, 1001);
    assert.notEqual(create.body.ref_id, refTopup, 'ref order beda dari ref top up');
    assert.match(create.body.ref_id, /^WA-/);
    assert.ok(sent.some((entry) => payloadText(entry).includes('user@mail.com|secret')));
    const orders = db.listUserOrders(u.jid);
    assert.equal(orders.length, 1);
    assert.equal(db.getPendingPurchase(refTopup), null);
  } finally {
    config.payment.auto.strategy = originalStrategy;
  }
});

await test('QR dari payment_link dibuat sebagai PNG murni JS saat qr_link null', async () => {
  const u = makeCtx('3838383@s.whatsapp.net');
  sent.length = 0;
  await sendPaymentQr(u, {
    payment_link: 'https://pay.test/invoice/1',
    qr_link: null,
    amount: 46000
  });
  const image = sent.find((entry) => entry.to === u.jid && entry.payload?.interactive?.header?.image)
    ?.payload?.interactive?.header?.image;
  assert.ok(Buffer.isBuffer(image), 'QR dikirim sebagai buffer gambar di header pesan');
  assert.deepEqual([...image.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'file PNG valid');
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  assert.equal(width, height, 'QR persegi');
  assert.ok(width > 100 && width <= config.payment.qrImageWidth, 'ukuran QR masuk akal');
  assert.ok(image.length > 500, 'isi PNG tidak kosong');
});

await test('pembayaran otomatis tetap buat QR walau saldo cukup, lalu lanjutkan order', async () => {
  mock.balance = 1000;
  try {
    const u = makeCtx('3232323@s.whatsapp.net');
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    assert.ok(lastRows().some((row) => row.id === 'payment:channel:QRIS_CUSTOM'), 'opsi top up muncul');
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const topupEntry = [...mock.topups.values()].pop();
    assert.equal(topupEntry.data.price, 45000);
    topupEntry.data.status = 'paid';
    mock.balance += topupEntry.data.price;
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    const create = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').pop();
    assert.equal(create.body.carts[0].item_id, 1001);
    assert.ok(sent.some((entry) => payloadText(entry).includes('user@mail.com|secret')));
  } finally {
    mock.balance = 250000;
  }
});

await test('customer_topup: harga masuk kurang → paid_but_insufficient, tambah tagihan, lalu order', async () => {
  const originalStrategy = config.payment.auto.strategy;
  config.payment.auto.strategy = 'customer_topup';
  try {
    const u = makeCtx('3333333@s.whatsapp.net');
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    mock.insufficientNextTopup = true;
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const first = [...mock.topups.values()].pop();
    const ref1 = first.data.ref_id;
    assert.ok(first.data.price < 45000);
    first.data.status = 'paid';

    const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    assert.equal(
      mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length,
      trxBefore,
      'tidak buat order saat saldo masuk kurang'
    );
    assert.equal(db.getPendingPurchase(ref1).status, 'paid_but_insufficient');
    assert.match(lastBody(), /kurang/i);
    const userButtons = sent
      .filter((entry) => entry.to === u.jid)
      .flatMap((entry) => (entry.payload?.interactive?.nativeFlow?.buttons || []).map((button) => button.id));
    assert.ok(userButtons.includes('payment:addinvoice'));

    sent.length = 0;
    await press(u, 'payment:addinvoice');
    assert.ok(lastRows().some((row) => row.id === 'payment:channel:QRIS_CUSTOM'));
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const second = [...mock.topups.values()].pop();
    assert.notEqual(second.data.ref_id, ref1, 'tagihan tambahan memakai ref baru');
    second.data.status = 'paid';
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    const create = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').pop();
    assert.equal(create.body.carts[0].item_id, 1001);
    assert.equal(db.listUserOrders(u.jid).length, 1);
  } finally {
    config.payment.auto.strategy = originalStrategy;
    mock.insufficientNextTopup = false;
  }
});

await test('tagihan kedaluwarsa tidak membuat order', async () => {
  const originalStrategy = config.payment.auto.strategy;
  config.payment.auto.strategy = 'customer_topup';
  try {
    const u = makeCtx('3939393@s.whatsapp.net');
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const topupEntry = [...mock.topups.values()].pop();
    const ref = topupEntry.data.ref_id;
    db.updatePendingPurchase(ref, { expiresAt: Date.now() - 1000 });
    const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    assert.equal(mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length, trxBefore);
    assert.match(lastBody(), /kedaluwarsa/i);
    assert.equal(db.getPendingPurchase(ref), null);
  } finally {
    config.payment.auto.strategy = originalStrategy;
  }
});

await test('owner !checkpayment mengecek tagihan dan melanjutkan order saat lunas', async () => {
  const originalStrategy = config.payment.auto.strategy;
  config.payment.auto.strategy = 'customer_topup';
  try {
    const u = makeCtx('3838383@s.whatsapp.net');
    const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const topupEntry = [...mock.topups.values()].pop();
    const ref = topupEntry.data.ref_id;

    sent.length = 0;
    await sendText(owner, `!checkpayment ${ref}`);
    assert.match(allTextSince(0), /Status Pembayaran/i);

    topupEntry.data.status = 'paid';
    sent.length = 0;
    await sendText(owner, `!checkpayment ${ref}`);
    const create = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').pop();
    assert.equal(create.body.carts[0].item_id, 1001);
    assert.ok(sent.some((entry) => entry.to === u.jid && payloadText(entry).includes('user@mail.com|secret')));
    assert.match(allTextSince(0), /lunas/i);
  } finally {
    config.payment.auto.strategy = originalStrategy;
  }
});

await test('manual payment: bukti dikirim, owner dapat Approve/Reject, approve membuat order', async () => {
  const u = makeCtx('3434343@s.whatsapp.net');
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:manual');
  assert.match(lastBody(), /Pembayaran Manual/i);
  assert.equal(getSession(`order:${u.jid}`).step, 'manual_waiting_payment');
  const refId = getSession(`order:${u.jid}`).manualOrderId;
  assert.match(refId, /^WA-/);

  const proof = {
    key: { id: 'proof-1', remoteJid: u.jid, fromMe: false },
    message: { imageMessage: { caption: 'sudah transfer', mimetype: 'image/jpeg' } }
  };
  sent.length = 0;
  await sendText({ ...u, message: proof }, 'sudah transfer');
  assert.match(allTextSince(0), /Bukti pembayaran diterima/i);
  const record = db.getManualOrder(refId);
  assert.equal(record.status, 'waiting_approval');

  const ownerNotifs = sent.filter((entry) => entry.to === '6281234567890@s.whatsapp.net');
  assert.ok(ownerNotifs.length >= 1, 'owner mendapat notifikasi');
  const ownerButtons = ownerNotifs.flatMap((entry) =>
    (entry.payload?.interactive?.nativeFlow?.buttons || []).map((button) => button.id)
  );
  assert.ok(ownerButtons.includes(`admin:approve:${refId}`));
  assert.ok(ownerButtons.includes(`admin:reject:${refId}`));

  const start = mock.requests.length;
  sent.length = 0;
  await press(owner, `admin:approve:${refId}`);
  const create = mock.requests.slice(start).find((r) => r.method === 'POST' && r.path === '/v1/trx');
  assert.equal(create.body.ref_id, refId);
  assert.equal(db.getManualOrder(refId).status, 'approved');
  assert.ok(db.getOrder(refId), 'order tersimpan');
  assert.ok(sent.some((entry) => entry.to === u.jid && payloadText(entry).includes('user@mail.com|secret')));
  assert.equal(getSession(`order:${u.jid}`), null);
});

await test('manual payment: reject tidak memotong saldo dan user diberi tahu', async () => {
  const u = makeCtx('3535353@s.whatsapp.net');
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:manual');
  const refId = getSession(`order:${u.jid}`).manualOrderId;
  const proof = {
    key: { id: 'proof-2', remoteJid: u.jid, fromMe: false },
    message: { imageMessage: { caption: 'bukti', mimetype: 'image/jpeg' } }
  };
  await sendText({ ...u, message: proof }, 'bukti');
  const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
  sent.length = 0;
  await press(owner, `admin:reject:${refId}`);
  assert.equal(mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length, trxBefore);
  assert.equal(db.getManualOrder(refId).status, 'rejected');
  assert.equal(db.getOrder(refId), null);
  assert.ok(sent.some((entry) => entry.to === u.jid && /ditolak/i.test(payloadText(entry))));
  assert.equal(getSession(`order:${u.jid}`), null);
});

await test('manual payment: deductAfterApproval=false hanya mencatat approval', async () => {
  const original = config.payment.manual.deductAfterApproval;
  config.payment.manual.deductAfterApproval = false;
  try {
    const u = makeCtx('3636363@s.whatsapp.net');
    const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:manual');
    const refId = getSession(`order:${u.jid}`).manualOrderId;
    const proof = {
      key: { id: 'proof-3', remoteJid: u.jid, fromMe: false },
      message: { imageMessage: { caption: 'bukti', mimetype: 'image/jpeg' } }
    };
    await sendText({ ...u, message: proof }, 'bukti');
    const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
    sent.length = 0;
    await press(owner, `admin:approve:${refId}`);
    assert.equal(mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length, trxBefore);
    assert.equal(db.getManualOrder(refId).status, 'approved');
    assert.ok(sent.some((entry) => entry.to === u.jid && /dikonfirmasi/i.test(payloadText(entry))));
  } finally {
    config.payment.manual.deductAfterApproval = original;
  }
});

await test('manual payment: non-owner tidak bisa approve/reject', async () => {
  const u = makeCtx('3737374@s.whatsapp.net');
  const other = makeCtx('3737375@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:manual');
  const refId = getSession(`order:${u.jid}`).manualOrderId;
  sent.length = 0;
  await press(other, `admin:approve:${refId}`);
  assert.match(lastBody(), /khusus owner\/admin/i);
  assert.equal(db.getManualOrder(refId).status, 'waiting_payment');
});

await test('postpaid: inquiry lalu order memakai inquiry_token', async () => {
  const u = makeCtx('3737373@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1500');
  assert.match(lastBody(), /Nomor Meter/i);
  const inquiryStart = mock.requests.length;
  sent.length = 0;
  await sendText(u, '1234567890');
  const inquiryReq = mock.requests.slice(inquiryStart).find((r) => r.path === '/v1/trx/inquiry');
  assert.ok(inquiryReq, 'inquiry dipanggil');
  assert.equal(inquiryReq.body.item_id, 1500);
  assert.equal(inquiryReq.body.target, '1234567890');
  assert.match(lastBody(), /Detail Tagihan/);
  assert.match(lastBody(), /Budi Santoso/);
  assert.match(lastBody(), /Desember 2026/);
  assert.match(lastBody(), /135\.000/);

  const start = mock.requests.length;
  await payAutoWithQris(u);
  const create = mock.requests.slice(start).find((r) => r.method === 'POST' && r.path === '/v1/trx');
  assert.equal(create.body.carts[0].item_id, 1500);
  assert.equal(create.body.carts[0].inquiry_token, 'INQ-TOKEN-1');
});

// ---------- Katalog lanjutan, top up, menu ----------
console.log('\n▶ Katalog lanjutan, menu, top up');


await test('category aliases map case-insensitively; unknown goes to lainnya', () => {
  assert.equal(resolveCategoryKey('Top Up Game'), 'game');
  assert.equal(resolveCategoryKey('GAMES'), 'game');
  assert.equal(resolveCategoryKey('Dompet Digital'), 'ewallet');
  assert.equal(resolveCategoryKey('Paket Data'), 'data');
  assert.equal(resolveCategoryKey('LISTRIK'), 'tagihan');
  assert.equal(resolveCategoryKey('Sosial Media'), 'smm');
  assert.equal(resolveCategoryKey('Gift Card'), 'voucher');
  assert.equal(resolveCategoryKey('Pulsa Reguler'), 'pulsa');
  assert.equal(resolveCategoryKey('Sesuatu Aneh'), 'lainnya');
  const item = {
    id: 1,
    category: 'Umum',
    productName: 'Top Up Game Mobile Legends',
    variantName: '86 Diamonds',
    sku: 'ML-1'
  };
  assert.equal(getItemCategory(item), 'game');
});

await test('region is detected from prefix codes and product-level region field', async () => {
  const { extractRegion, getItemInfo } = await import('../src/services/catalogGroups.js');
  assert.equal(extractRegion('ID 86 Diamonds').region, 'Indonesia');
  assert.equal(extractRegion('86 Diamonds MY').region, 'Malaysia');
  assert.equal(extractRegion('Indonesia 86 Diamonds').region, 'Indonesia');
  assert.equal(extractRegion('86 Diamonds').region, null);

  const rows = normalizeCatalog({
    data: [
      {
        id: 7,
        name: 'Game',
        products: [
          {
            id: 70,
            name: 'Free Fire',
            region: 'Indonesia',
            variants: [
              { id: 700, name: '70 Diamonds', price: 10000, stock: 1, order_process: 'auto' }
            ]
          }
        ]
      }
    ]
  });
  assert.equal(getItemInfo(rows[0]).region, 'Indonesia');
});

await test('region is detected from raw region field aliases and game SKU', async () => {
  const { getItemInfo } = await import('../src/services/catalogGroups.js');
  const rows = normalizeCatalog({
    data: [
      {
        id: 8,
        name: 'Game',
        products: [
          {
            id: 80,
            name: 'Mobile Legends',
            country_code: 'MY',
            variants: [
              { id: 800, sku: 'ML-X', name: '86 Diamonds', price: 10000, stock: 1, order_process: 'auto' }
            ]
          },
          {
            id: 81,
            name: 'Apex Legends',
            variants: [
              { id: 801, sku: 'APEX-SG-60', name: '60 Coins', price: 10000, stock: 1, order_process: 'auto' }
            ]
          }
        ]
      }
    ]
  });
  assert.equal(getItemInfo(rows.find((row) => row.id === 800)).region, 'Malaysia');
  assert.equal(getItemInfo(rows.find((row) => row.id === 801)).region, 'Singapura');
});

await test('popular game ordering and duplicate names are merged', () => {
  const items = [
    { id: 1, category: 'Game', productName: 'Zeta Heroes', variantName: 'Pack', raw: {} },
    { id: 2, category: 'Game', productName: 'FREE  FIRE', variantName: '70', raw: {} },
    { id: 3, category: 'Game', productName: 'Free Fire', variantName: '140', raw: {} },
    { id: 4, category: 'Game', productName: 'Mobile Legends (Indonesia)', variantName: '86', raw: {} },
    { id: 5, category: 'Game', productName: 'Mobile Legends (Malaysia)', variantName: '86', raw: {} },
    { id: 6, category: 'Game', productName: 'Alpha Quest', variantName: '1', raw: {} }
  ];
  const games = groupCatalog(items);
  assert.deepEqual(
    games.map((game) => game.name),
    ['Mobile Legends', 'FREE FIRE', 'Alpha Quest', 'Zeta Heroes']
  );
  assert.equal(games[0].items.length, 2);
  assert.equal(games[1].items.length, 2);
  assert.ok(popularRank('PUBG Mobile') >= 0);
  assert.equal(popularRank('Alpha Quest'), -1);
});

await test('menu sections use premium layout and owner admin row', () => {
  const pageOne = buildMenuSections({ page: 0 });
  assert.deepEqual(pageOne.map((section) => section.title), ['Belanja', 'Pembayaran', 'Fitur']);
  const collect = (opts) => {
    const pages = menuPageCount({ owner: Boolean(opts.owner) });
    const all = [];
    for (let p = 0; p < pages; p += 1) {
      const sections = buildMenuSections({ ...opts, page: p });
      const rows = sections.flatMap((section) => section.rows);
      assert.ok(rows.length <= 10, 'baris menu maksimal 10 per halaman');
      all.push(...rows);
    }
    return all;
  };
  const normalRows = collect({});
  for (const id of ['menu:catalog', 'menu:favorites', 'menu:history', 'menu:topup', 'menu:help', 'menu:grouphelp', 'menu:features:tools:0', 'menu:features:media:0', 'menu:features:fun:0', 'menu:features:donate:0', 'menu:features:jadibot:0', 'menu:features:channel:0']) {
    assert.ok(normalRows.some((row) => row.id === id), `baris ${id} ada di list menu`);
  }
  assert.ok(!normalRows.some((row) => row.id === 'menu:balance'), 'Cek Saldo hanya untuk owner');
  assert.ok(normalRows.every((row) => row.title.length <= 24 && row.description.length <= 72));
  const ownerRows = collect({ owner: true });
  assert.ok(ownerRows.some((row) => row.id === 'menu:balance'));
  assert.ok(ownerRows.some((row) => row.id === 'admin:open'));
  assert.ok(ownerRows.some((row) => row.id === 'menu:ownerhelp'), 'Fitur Owner tampil di menu owner');
  assert.ok(ownerRows.some((row) => row.id === 'menu:features:jpm:0'), 'JPM tampil di menu owner');
  assert.ok(menuPageCount({ owner: true }) >= 2, 'menu owner berhalaman');
  assert.ok(!normalRows.some((row) => row.id === 'menu:ownerhelp'), 'Fitur Owner tidak tampil untuk non-owner');
  const ownerHelp = ownerMenuText();
  assert.match(ownerHelp, /chinfo/);
  assert.match(ownerHelp, /jpmtag/);
  assert.match(ownerHelp, /mode \[public\|self\]/);
  assert.match(ownerHelp, /Prefix yang didukung: \. \* \? ! \$ # \//);
  assert.match(maskOwnerNumber('6281234567890'), /^6281••••890$/);
  // Label nomor owner (Bot Info) dan status owner (User Info) harus berbeda.
  const normalText = buildMenuText({ owner: false, senderNumber: '628111' });
  const ownerText = buildMenuText({ owner: true, senderNumber: '628111' });
  assert.match(normalText, /◦ Owner : 6281••••890/);
  assert.match(normalText, /◦ Status Owner : ❌/);
  assert.match(ownerText, /◦ Status Owner : ✅/);
  assert.match(ownerText, /📢 Channel\n/);
  assert.match(ownerText, /\.chinfo/);
  assert.match(ownerText, /📣 JPM/);
  assert.match(ownerText, /\.jpm /);
  assert.match(ownerText, /👑 Fitur Owner/);
  assert.match(ownerText, /\.mode/);
  assert.match(ownerText, /© aksz[^\n]*AKSZYN STORE/);
  assert.equal((normalText.match(/◦ Owner :/g) || []).length, 1);
});

await test('group menu shows group section and accepts prefixes . * ? ! $ #', async () => {
  const rows = [];
  for (let p = 0; p < menuPageCount(); p += 1) {
    const sectionList = buildMenuSections({ isGroup: true, page: p });
    rows.push(...sectionList.flatMap((section) => section.rows));
  }
  assert.ok(rows.some((row) => row.id === 'menu:grouphelp'));
  assert.ok(rows.length > 10, 'semua fitur tersebar di beberapa halaman list');
  const text = buildMenuText({ isGroup: true, groupName: 'Grup Tes' });
  assert.match(text, /Chat : 👥 Grup/);
  assert.match(text, /G R U P  M E N U/);
  assert.match(text, /Prefix : \. \* \? ! \$ #/);
  assert.match(text, /Grup Tes/);
  const groupHelp = groupMenuText();
  assert.match(groupHelp, /\.kick/);
  assert.match(groupHelp, /\.tagall/);
  assert.match(groupHelp, /\.open/);
  assert.match(groupHelp, /\.close/);
  assert.match(groupHelp, /channel/i);
  assert.match(groupHelp, /\.jpm/);
  // Menu grup memuat semua fitur dari menu utama, termasuk yang owner-only.
  for (const cmd of ['calc', 'sticker', 'kuis', 'donatur', 'jadibotkey', 'admin', 'warn', 'addnote']) {
    assert.ok(groupHelp.includes(`.${cmd}`), `menu grup memuat .${cmd}`);
  }
  const privateText = buildMenuText({ isGroup: false });
  assert.match(privateText, /G R U P  M E N U/, 'menu fitur grup/channel/jpm tampil di chat pribadi');
  assert.match(privateText, /📢 Channel/);
  assert.match(privateText, /\.chinfo/);
  assert.match(privateText, /📣 JPM/);
  assert.match(privateText, /\.jpm /);
  assert.match(privateText, /👑 Fitur Owner/);
  assert.match(privateText, /\.mode/);
});

await test('channel response normalization supports all API shapes', () => {
  const raw = {
    service: 'QRIS',
    name: 'QRIS',
    status: 'on',
    minimum: 1000,
    maximum: 5000,
    fee_flat: 100,
    fee_percentage: 0.7
  };
  for (const shape of [
    [raw],
    { data: [raw] },
    { data: { data: [raw] } },
    { data: { channels: [raw] } },
    { channels: [raw] }
  ]) {
    const list = normalizeChannelList(shape);
    assert.equal(list.length, 1);
    assert.equal(list[0].service, 'QRIS');
    assert.equal(list[0].status, 'on');
    assert.equal(list[0].feeFlat, 100);
    assert.equal(list[0].feePercentage, 0.7);
  }
});

await test('topup does not handle isSaldo and saldo stays in balance plugin', async () => {
  const tUser = makeCtx('9999999@s.whatsapp.net');
  sent.length = 0;
  const handler = await sendText(tUser, 'isSaldo');
  assert.notEqual(handler, 'topup');
});

await test('payment gateway webhook verifies signature and is idempotent', async () => {
  const gateway = new SekaliPayBalanceGateway(api, { webhookSecret: 'rahasia' });
  const payload = JSON.stringify({ id: 'evt-1', ref_id: 'TP-TEST-1', status: 'paid', price: 45000 });
  const sig = crypto.createHmac('sha256', 'rahasia').update(payload).digest('hex');
  assert.equal(gateway.verifyWebhook(payload, sig), true);
  assert.equal(gateway.verifyWebhook(payload, `sha256=${sig}`), true);
  assert.equal(gateway.verifyWebhook(payload, 'deadbeef'), false);
  await assert.rejects(() => gateway.refund('TP-TEST-1'), /Refund tidak didukung/);

  const oldSecret = config.payment.webhook.secret;
  config.payment.webhook.secret = 'rahasia';
  try {
    const first = await handleWebhook({ payload, signature: sig, api, sock, logger });
    assert.equal(first.ok, true);
    const duplicate = await handleWebhook({ payload, signature: sig, api, sock, logger });
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.duplicate, true);
    const invalid = await handleWebhook({ payload, signature: 'bad', api, sock, logger });
    assert.equal(invalid.ok, false);
  } finally {
    config.payment.webhook.secret = oldSecret;
    db.deletePendingPurchase('TP-TEST-1');
  }
});

await test('cancel pending invoice keeps record and reconciles if paid later', async () => {
  const u = makeCtx('13131313@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:auto');
  await press(u, 'payment:channel:QRIS_CUSTOM');
  const entry = [...mock.topups.values()].pop();
  const refId = entry.data.ref_id;
  assert.ok(entry);
  assert.equal(db.getPendingPurchase(refId)?.status, 'pending');

  sent.length = 0;
  await press(u, 'order:cancel');
  const kept = db.getPendingPurchase(refId);
  assert.ok(kept, 'record pending harus tetap ada setelah cancel');
  assert.equal(kept.status, 'cancel_requested');

  // Invoice ternyata sudah dibayar setelah user membatalkan -> rekonsiliasi membuat order.
  entry.data.status = 'paid';
  const start = mock.requests.length;
  await pollPendingPayments({ force: true, api, sock });
  const orderReq = mock.requests
    .slice(start)
    .find((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.ok(orderReq, 'order harus dibuat setelah invoice cancel_requested ternyata lunas');
  assert.equal(db.getPendingPurchase(refId), null);
});

await test('view once store caches incoming view once messages only', () => {
  clearViewOnceCache();
  assert.equal(
    rememberViewOnce({
      key: { id: 'VO-1' },
      message: { imageMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/x', caption: 'a' } }
    }),
    true
  );
  assert.equal(getViewOnce('VO-1')?.message?.imageMessage?.url, 'https://mmg.whatsapp.net/x');
  assert.equal(
    rememberViewOnce({
      key: { id: 'VO-2' },
      message: { viewOnceMessageV2: { message: { videoMessage: { viewOnce: true } } } }
    }),
    true
  );
  assert.equal(getViewOnce('VO-2')?.message?.viewOnceMessageV2 ? true : false, true);
  assert.equal(rememberViewOnce({ key: { id: 'VO-3' }, message: { imageMessage: { caption: 'biasa' } } }), false);
  assert.equal(getViewOnce('VO-3'), null);
  clearViewOnceCache();
});

await test('view once store saves document view once and ignores quotes of view once', () => {
  clearViewOnceCache();
  assert.equal(
    rememberViewOnce({
      key: { id: 'VO-DOC' },
      message: {
        viewOnceMessageV2: {
          message: { documentMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/doc', fileName: 'rahasia.pdf' } }
        }
      }
    }),
    true
  );
  assert.equal(getViewOnce('VO-DOC')?.message?.viewOnceMessageV2 ? true : false, true);
  // Perintah !rvo yang mengutip view once bukan pesan view once.
  const quote = {
    extendedTextMessage: {
      text: '!rvo',
      contextInfo: {
        stanzaId: 'VO-DOC',
        quotedMessage: { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } }
      }
    },
    messageContextInfo: { deviceListMetadataVersion: 2 }
  };
  assert.equal(isViewOnceContent(quote), false);
  assert.equal(rememberViewOnce({ key: { id: 'VO-CMD' }, message: quote }), false);
  assert.equal(isViewOnceContent({ viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } }), true);
  clearViewOnceCache();
});

await test('rvo resends view once document as normal document', async () => {
  clearViewOnceCache();
  const buffer = Buffer.from('doc-media');
  const u = makeCtx('14282828@s.whatsapp.net');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-DOC' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VO-DOC-2',
          quotedMessage: {
            viewOnceMessageV2: {
              message: { documentMessage: { viewOnce: true, fileName: 'rahasia.pdf', mimetype: 'application/pdf' } }
            }
          }
        }
      }
    }
  };
  u.downloadMediaMessage = async () => buffer;
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.equal(last().payload.document, buffer);
  assert.equal(last().payload.fileName, 'rahasia.pdf');
  assert.match(last().payload.caption, /🔓 \*RVO Terbuka!\*/);
});

await test('rvo prefers cached original view once when quoted message has no url', async () => {
  clearViewOnceCache();
  rememberViewOnce({
    key: { id: 'VO-ORIG', remoteJid: '14262626@s.whatsapp.net' },
    message: {
      viewOnceMessageV2: {
        message: { imageMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/orig', caption: 'dari cache' } }
      }
    }
  });
  const u = makeCtx('14262626@s.whatsapp.net');
  const calls = [];
  const buffer = Buffer.from('cached-media');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-CACHE' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VO-ORIG',
          quotedMessage: { imageMessage: { viewOnce: true, caption: 'quoted tanpa url' } }
        }
      }
    }
  };
  u.downloadMediaMessage = async ({ message }) => {
    calls.push(message);
    return buffer;
  };
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.equal(calls[0]?.key?.id, 'VO-ORIG');
  assert.equal(calls[0]?.message?.viewOnceMessageV2 ? true : false, true);
  assert.equal(last().payload.image, buffer);
  assert.match(last().payload.caption, /🔓 \*RVO Terbuka!\*/);
  assert.match(last().payload.caption, /quoted tanpa url/);
  clearViewOnceCache();
});

await test('view once store prefetches buffer and finds entry by mediaKey', async () => {
  clearViewOnceCache();
  const buffer = Buffer.from('prefetched');
  let downloaded = 0;
  rememberViewOnce(
    {
      key: { id: 'VO-PREFETCH' },
      message: {
        imageMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/pre', mediaKey: 'MK-123' }
      }
    },
    {
      download: async () => {
        downloaded += 1;
        return buffer;
      }
    }
  );
  const byId = findViewOnce({ id: 'VO-PREFETCH' });
  assert.equal(await byId.pending, buffer);
  assert.equal(byId.buffer, buffer);
  assert.equal(downloaded, 1);
  const byKey = findViewOnce({ id: 'BEDA-ID', mediaKey: 'MK-123' });
  assert.equal(byKey?.buffer, buffer);

  // Buffer hasil prefetch dipakai langsung oleh !rvo tanpa download ulang.
  const u = makeCtx('14272727@s.whatsapp.net');
  let downloadCalls = 0;
  u.downloadMediaMessage = async () => {
    downloadCalls += 1;
    throw new Error('tidak boleh dipanggil');
  };
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-PREFETCH' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VO-PREFETCH',
          quotedMessage: { imageMessage: { viewOnce: true, mediaKey: 'MK-123', caption: 'prefetch' } }
        }
      }
    }
  };
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.equal(downloadCalls, 0);
  assert.equal(last().payload.image, buffer);
  clearViewOnceCache();
});

await test('rvo falls back to latest view once in the same chat when quoted id differs', async () => {
  clearViewOnceCache();
  const buffer = Buffer.from('same-chat');
  rememberViewOnce(
    {
      key: { id: 'ID-ASLI', remoteJid: '14303030@s.whatsapp.net' },
      message: { imageMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/a' } }
    },
    { download: async () => buffer }
  );
  const u = makeCtx('14303030@s.whatsapp.net');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-FALLBACK' },
    message: {
      extendedTextMessage: {
        text: 'rvo',
        contextInfo: {
          stanzaId: 'ID-KUTIPAN-BEDA',
          quotedMessage: { imageMessage: { viewOnce: true, caption: 'quoted kosong' } }
        }
      }
    }
  };
  sent.length = 0;
  assert.equal(await sendText(u, 'rvo'), 'rvo');
  assert.equal(last().payload.image, buffer);
  assert.match(last().payload.caption, /🔓 \*RVO Terbuka!\*/);
  assert.match(last().payload.caption, /quoted kosong/);
  clearViewOnceCache();
});

await test('rvo reads quoted view once media and ignores non-media quotes', () => {
  const makeQuoted = (quotedMessage) => ({
    key: { remoteJid: '12121212@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: { stanzaId: 'QUOTED-1', participant: '12121212@s.whatsapp.net', quotedMessage }
      }
    }
  });

  const direct = getQuotedMedia(
    makeQuoted({ imageMessage: { viewOnce: true, caption: 'foto', mimetype: 'image/jpeg' } })
  );
  assert.equal(direct.type, 'imageMessage');
  assert.equal(direct.stanzaId, 'QUOTED-1');
  assert.equal(direct.media.caption, 'foto');

  const wrapped = getQuotedMedia(
    makeQuoted({
      viewOnceMessageV2: {
        message: { videoMessage: { viewOnce: true, caption: 'video', mimetype: 'video/mp4' } }
      }
    })
  );
  assert.equal(wrapped.type, 'videoMessage');
  assert.equal(wrapped.wrappedViewOnce, true);

  assert.equal(getQuotedMedia(makeQuoted({ conversation: 'halo' })), null);
  assert.equal(getQuotedMedia({ message: { conversation: '!rvo' } }), null);
});

await test('rvo command asks user to reply and resends view once media', async () => {
  const u = makeCtx('14242424@s.whatsapp.net');
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.match(lastBody(), /Reply pesan \*view once\*/i);

  // Reply ke pesan view once: media dikirim ulang tanpa flag viewOnce.
  const buffer = Buffer.from('media-view-once');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-1' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VIEW-ONCE-1',
          quotedMessage: { imageMessage: { viewOnce: true, caption: 'ini fotonya', mimetype: 'image/png' } }
        }
      }
    }
  };
  u.downloadMediaMessage = async () => buffer;
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.equal(last().payload.image, buffer);
  assert.match(last().payload.caption, /🔓 \*RVO Terbuka!\*/);
  assert.match(last().payload.caption, /ini fotonya/);
  assert.equal(last().payload.viewOnce, undefined);
});

await test('rvo command sends helpful error when media download fails', async () => {
  const u = makeCtx('14252525@s.whatsapp.net');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-2' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VIEW-ONCE-2',
          quotedMessage: { audioMessage: { viewOnce: true, mimetype: 'audio/ogg; codecs=opus', ptt: true } }
        }
      }
    }
  };
  u.downloadMediaMessage = async () => {
    throw new Error('media expired');
  };
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.match(lastBody(), /Gagal membuka pesan view once/i);
  assert.match(lastBody(), /perangkat tertaut/i);
});

await test('rvo rejects quoted media that is not view once', async () => {
  const u = makeCtx('14262627@s.whatsapp.net');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-3' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'BIASA-1',
          quotedMessage: { imageMessage: { caption: 'foto biasa' } }
        }
      }
    }
  };
  let downloaded = 0;
  u.downloadMediaMessage = async () => {
    downloaded += 1;
    return Buffer.from('x');
  };
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.match(lastBody(), /bukan View Once/i);
  assert.equal(downloaded, 0);
});

// ---------- Summary ----------
dbModule.flushDatabase();
try {
  fs.rmSync(new URL('../data/smoke-db.json', import.meta.url));
} catch {
  // abaikan
}

await test('rvo client payload patch forces android user agent and drops webInfo', async () => {
  const { patchClientPayloadForViewOnce } = await import('../src/services/viewOnceStore.js');
  globalThis.__akszynRvoClientPatch = false;
  let captured = null;
  const fakeProto = {
    ClientPayload: {
      UserAgent: { Platform: { ANDROID: 0 } },
      encode(message) {
        captured = { ...message, userAgent: { ...message.userAgent } };
        return { finish: () => Buffer.from('ok') };
      }
    }
  };
  assert.equal(patchClientPayloadForViewOnce(fakeProto), true);
  const input = {
    userAgent: { platform: 14, osVersion: '0.1', device: 'Desktop' },
    webInfo: { webSubPlatform: 0 },
    pushName: 'tester'
  };
  fakeProto.ClientPayload.encode(input).finish();
  assert.equal(captured.userAgent.platform, 0);
  assert.equal(captured.userAgent.osVersion, '13');
  assert.equal('webInfo' in input, false);
  assert.equal(patchClientPayloadForViewOnce(fakeProto), true);
  assert.equal(patchClientPayloadForViewOnce(null), false);
  globalThis.__akszynRvoClientPatch = false;
});

// ---------- Fitur grup (akszyn) ----------
const GROUP_JID = '1203630000001@g.us';
const GROUP_ADMIN = '628900000001@s.whatsapp.net';
const GROUP_MEMBER = '628900000002@s.whatsapp.net';
const GROUP_BOT = '628900000003@s.whatsapp.net';
const groupCalls = [];

function makeGroupCtx({ sender = GROUP_MEMBER, admin = false, botAdmin = true, text = '' } = {}) {
  const ctx = makeCtx(GROUP_JID, [sender]);
  const participants = [
    { id: GROUP_ADMIN, jid: GROUP_ADMIN, admin: 'admin' },
    { id: GROUP_MEMBER, jid: GROUP_MEMBER, admin: admin && sender === GROUP_MEMBER ? 'admin' : null },
    { id: GROUP_BOT, jid: GROUP_BOT, admin: botAdmin ? 'admin' : null }
  ];
  if (!participants.some((item) => item.id === sender)) {
    participants.push({ id: sender, jid: sender, admin: admin ? 'admin' : null });
  }
  Object.assign(ctx, {
    isGroup: true,
    groupMetadata: {
      id: GROUP_JID,
      subject: 'Grup Tes',
      desc: 'Deskripsi grup',
      owner: GROUP_BOT,
      creation: 1700000000,
      participants
    },
    participants,
    sender,
    isAdmin: admin,
    botIsAdmin: botAdmin,
    mentionedJids: [],
    quoted: null,
    args: [],
    command: '',
    isCommand: true,
    text,
    restText: text,
    reply: async (body, options = {}) => {
      sent.push({ to: GROUP_JID, payload: { text: body, ...options } });
    },
    deleteMessage: async (target) => {
      sent.push({ to: GROUP_JID, payload: { delete: target.key } });
    }
  });
  return ctx;
}

await test('group store saves settings, warnings, toxic and link detection', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  assert.equal(groupStore.containsLink('ayo join https://contoh.com'), true);
  assert.equal(groupStore.containsLink('halo semua'), false);
  assert.equal(groupStore.containsToxic('dasar goblok', ['goblok']), true);
  assert.equal(groupStore.containsToxic('halo semua', ['goblok']), false);

  const first = groupStore.addWarn(GROUP_JID, GROUP_MEMBER, 'link');
  assert.equal(first.count, 1);
  assert.equal(first.kick, false);
  assert.equal(groupStore.warnCount(GROUP_JID, GROUP_MEMBER), 1);
  groupStore.addWarn(GROUP_JID, GROUP_MEMBER, 'toxic');
  const third = groupStore.addWarn(GROUP_JID, GROUP_MEMBER, 'media');
  assert.equal(third.count, 3);
  assert.equal(third.kick, true);
  assert.equal(groupStore.listWarns(GROUP_JID).length, 1);
  assert.equal(groupStore.resetWarn(GROUP_JID, GROUP_MEMBER), true);
  assert.equal(groupStore.listWarns(GROUP_JID).length, 0);

  groupStore.updateGroupSettings(GROUP_JID, { antilink: true, slowmode: { enabled: true, delay: 60, mode: 'all' } });
  const settings = groupStore.getGroupSettings(GROUP_JID);
  assert.equal(settings.antilink, true);
  assert.equal(settings.slowmode.delay, 60);
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
});

await test('groupGuard antilink deletes link, warns member, and admin can toggle it', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  assert.equal(await plugins.groupGuard.onMessage(adminCtx, { text: '!antilink on', message: adminCtx.message }), true);
  assert.match(lastBody(), /antilink.*diaktifkan/i);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).antilink, true);

  sent.length = 0;
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'GRP-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'join https://contoh.com' } }
  };
  const handled = await plugins.groupGuard.onMessage(memberCtx, { text: 'join https://contoh.com', message: memberCtx.message });
  assert.equal(handled, true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id === 'GRP-1'));
  assert.equal(groupStore.warnCount(GROUP_JID, GROUP_MEMBER), 1);
  assert.match(textsSince(0), /warning/i);

  // Admin tidak terkena filter.
  const adminMsgCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  adminMsgCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'GRP-2', participant: GROUP_ADMIN },
    message: { extendedTextMessage: { text: 'https://contoh.com' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(adminMsgCtx, { text: 'https://contoh.com', message: adminMsgCtx.message }), false);
  db.deleteGroup(GROUP_JID);
});

await test('groupGuard slowmode removes repeated messages from non-admin', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupGuard.onMessage(adminCtx, { text: '!slowmode on 60', message: adminCtx.message });
  assert.equal(groupStore.getGroupSettings(GROUP_JID).slowmode.enabled, true);

  const firstCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  firstCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'SLOW-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'halo pertama' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(firstCtx, { text: 'halo pertama', message: firstCtx.message }), false);

  sent.length = 0;
  const secondCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  secondCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'SLOW-2', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'halo kedua' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(secondCtx, { text: 'halo kedua', message: secondCtx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id === 'SLOW-2'));
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
});

await test('groupAdmin tagall mentions members and kick calls groupParticipantsUpdate', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  sent.length = 0;
  assert.equal(await plugins.groupAdmin.onMessage(adminCtx, { text: '!tagall Halo semua', message: adminCtx.message }), true);
  assert.match(lastBody(), /Halo semua/);
  assert.ok(Array.isArray(last().payload.mentions) && last().payload.mentions.length === 3);

  // Non-admin ditolak.
  sent.length = 0;
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  assert.equal(await plugins.groupAdmin.onMessage(memberCtx, { text: '!tagall Halo', message: memberCtx.message }), true);
  assert.match(lastBody(), /khusus admin grup/i);

  // Kick member oleh admin.
  const calls = [];
  const originalUpdate = sock.groupParticipantsUpdate;
  sock.groupParticipantsUpdate = async (jid, targets, action) => {
    calls.push({ jid, targets, action });
    return targets.map(() => ({ status: '200' }));
  };
  try {
    const kickCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    kickCtx.mentionedJids = [GROUP_MEMBER];
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(kickCtx, { text: '!kick @628900000002', message: kickCtx.message }), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, 'remove');
    assert.deepEqual(calls[0].targets, [GROUP_MEMBER]);
    assert.match(lastBody(), /dikeluarkan dari grup/i);
  } finally {
    sock.groupParticipantsUpdate = originalUpdate;
  }
  db.deleteGroup(GROUP_JID);
});

await test('groupWelcome saves template and greets new member on group-participants update', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupWelcome.onMessage(adminCtx, { text: '!welcome set Halo {name}, selamat datang di {group}', message: adminCtx.message });
  await plugins.groupWelcome.onMessage(adminCtx, { text: '!welcome on', message: adminCtx.message });
  assert.equal(groupStore.getGroupSettings(GROUP_JID).welcome.enabled, true);

  const newMember = '628900000009@s.whatsapp.net';
  sent.length = 0;
  await plugins.groupWelcome.onGroupParticipants({
    sock,
    logger,
    groupJid: GROUP_JID,
    action: 'add',
    participants: [{ id: newMember, jid: newMember }],
    groupMetadata: { subject: 'Grup Tes', desc: 'Deskripsi' }
  });
  assert.match(lastBody(), /Halo @628900000009, selamat datang di Grup Tes/);
  assert.deepEqual(last().payload.mentions, [newMember]);

  await plugins.groupWelcome.onMessage(adminCtx, { text: '!rulesgrup', message: adminCtx.message });
  await plugins.groupWelcome.onMessage(adminCtx, { text: '!setrulesgrup Dilarang spam', message: adminCtx.message });
  sent.length = 0;
  await plugins.groupWelcome.onMessage(adminCtx, { text: '!rulesgrup', message: adminCtx.message });
  assert.match(lastBody(), /Dilarang spam/);
  db.deleteGroup(GROUP_JID);
});

await test('group identity maps LID and phone JID to one member with correct mention and action JID', () => {
  const LID = '91784088678556@lid';
  const participants = [
    { id: LID, jid: GROUP_MEMBER, admin: null },
    { id: GROUP_ADMIN, jid: GROUP_ADMIN, admin: 'superadmin' },
    { id: GROUP_BOT, jid: GROUP_BOT, admin: 'admin' }
  ];
  // LID tidak boleh dianggap sama dengan nomor telepon atau grup.
  assert.equal(groupStore.sameUser(LID, GROUP_MEMBER), false);
  assert.equal(groupStore.sameUser(GROUP_MEMBER, '628900000002:9@s.whatsapp.net'), true);
  assert.equal(groupStore.sameUser(GROUP_JID, GROUP_ADMIN), false);
  assert.equal(groupStore.normalizeJid('628900000002:12@c.us'), GROUP_MEMBER);

  const member = groupStore.resolveMember(participants, [LID]);
  assert.equal(member.mentionJid, GROUP_MEMBER);
  assert.equal(member.actionJid, LID);
  const fromPhone = groupStore.resolveMember(participants, [GROUP_MEMBER]);
  assert.equal(fromPhone.mentionJid, GROUP_MEMBER);
  assert.equal(fromPhone.actionJid, LID);
  assert.equal(groupStore.sameMember(member, fromPhone), true);
});

await test('groupGuard stores warnings for LID senders under phone JID and skips bot own messages', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const LID = '91784088678557@lid';
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupGuard.onMessage(adminCtx, { text: '!antilink on', message: adminCtx.message });

  const lidCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  lidCtx.participants = [
    ...lidCtx.participants.filter((p) => p.id !== GROUP_MEMBER),
    { id: LID, jid: GROUP_MEMBER, admin: null }
  ];
  lidCtx.groupMetadata.participants = lidCtx.participants;
  lidCtx.sender = GROUP_MEMBER;
  lidCtx.senderActionJid = LID;
  lidCtx.senderIds = [LID, GROUP_MEMBER];
  lidCtx.senderMember = groupStore.resolveMember(lidCtx.participants, [LID]);
  lidCtx.senderIsBot = false;
  lidCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'LID-1', participant: LID },
    message: { extendedTextMessage: { text: 'join https://contoh.com' } }
  };
  sent.length = 0;
  assert.equal(await plugins.groupGuard.onMessage(lidCtx, { text: 'join https://contoh.com', message: lidCtx.message }), true);
  assert.equal(groupStore.warnCount(GROUP_JID, GROUP_MEMBER), 1);
  assert.equal(groupStore.warnCount(GROUP_JID, LID), 0);
  const warnReply = sent.find((entry) => /warning/i.test(entry.payload?.text || ''));
  assert.ok(warnReply);
  assert.deepEqual(warnReply.payload.mentions, [GROUP_MEMBER]);
  assert.match(warnReply.payload.text, /@628900000002/);

  // Pesan dari nomor bot sendiri tidak boleh dihukum.
  const botCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  botCtx.senderIsBot = true;
  botCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'LID-2', participant: LID },
    message: { extendedTextMessage: { text: 'https://contoh.com' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(botCtx, { text: 'https://contoh.com', message: botCtx.message }), false);
  assert.equal(groupStore.warnCount(GROUP_JID, GROUP_MEMBER), 1);
  db.deleteGroup(GROUP_JID);
});

await test('groupAdmin kick uses LID participant id and phone JID for mention, and refuses to kick bot', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const LID = '91784088678558@lid';
  const calls = [];
  const originalUpdate = sock.groupParticipantsUpdate;
  const originalUser = sock.user;
  sock.user = { id: `${GROUP_BOT.split('@')[0]}:5@s.whatsapp.net` };
  sock.groupParticipantsUpdate = async (jid, targets, action) => {
    calls.push({ jid, targets, action });
    return targets.map(() => ({ status: '200' }));
  };
  try {
    const kickCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    kickCtx.participants = [
      ...kickCtx.participants.filter((p) => p.id !== GROUP_MEMBER),
      { id: LID, jid: GROUP_MEMBER, admin: null }
    ];
    kickCtx.groupMetadata.participants = kickCtx.participants;
    kickCtx.mentionedJids = [LID];
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(kickCtx, { text: '!kick @91784088678558', message: kickCtx.message }), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, 'remove');
    assert.deepEqual(calls[0].targets, [LID]);
    assert.deepEqual(last().payload.mentions, [GROUP_MEMBER]);
    assert.match(lastBody(), /@628900000002/);

    // Tidak boleh kick bot sendiri walaupun disebut lewat JID telepon atau LID.
    calls.length = 0;
    const botLid = '99887766554433@lid';
    sock.user = { id: `${GROUP_BOT.split('@')[0]}:5@s.whatsapp.net`, lid: botLid };
    const botKickCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    botKickCtx.participants = botKickCtx.participants.map((p) =>
      p.id === GROUP_BOT ? { id: botLid, jid: GROUP_BOT, admin: 'admin' } : p
    );
    botKickCtx.groupMetadata.participants = botKickCtx.participants;
    botKickCtx.mentionedJids = [GROUP_BOT];
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(botKickCtx, { text: '!kick @628900000003', message: botKickCtx.message }), true);
    assert.equal(calls.length, 0);
    assert.match(lastBody(), /tidak bisa menargetkan bot/i);
  } finally {
    sock.groupParticipantsUpdate = originalUpdate;
    sock.user = originalUser;
  }
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
});

await test('group commands follow configured bot prefix and reply when group metadata is unavailable', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const originalPrefix = config.bot.prefix;
  try {
    config.bot.prefix = '.';
    const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(adminCtx, { text: '.tagall Halo', message: adminCtx.message }), true);
    assert.match(lastBody(), /Halo/);
    sent.length = 0;
    assert.equal(await plugins.groupGuard.onMessage(adminCtx, { text: '.antilink on', message: adminCtx.message }), true);
    assert.match(lastBody(), /on|diaktifkan/i);
    // Semua prefix grup . * ? ! $ # diterima.
    for (const p of ['.', '*', '?', '!', '$', '#']) {
      assert.equal(
        await plugins.groupGuard.onMessage(adminCtx, { text: `${p}antilink off`, message: adminCtx.message }),
        true,
        `prefix ${p} harus dikenali`
      );
    }
    assert.equal(await plugins.groupGuard.onMessage(adminCtx, { text: 'tanpa prefix antilink off', message: adminCtx.message }), false);

    // Metadata grup gagal diambil: perintah tetap dijawab dengan pesan jelas.
    const noMetaCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    noMetaCtx.groupMetadata = null;
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(noMetaCtx, { text: '.tagall Halo', message: noMetaCtx.message }), true);
    assert.match(lastBody(), /info grup belum bisa diambil/i);
  } finally {
    config.bot.prefix = originalPrefix;
  }
  db.deleteGroup(GROUP_JID);
});

await test('groupTools notes: admin adds, member reads, admin deletes', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });

  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: '!addnote aturan Dilarang spam', message: memberCtx.message }), true);
  assert.match(lastBody(), /khusus admin grup/i);

  assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!addnote aturan Dilarang spam', message: adminCtx.message }), true);
  assert.match(lastBody(), /disimpan/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!addnote !! isi', message: adminCtx.message });
  assert.match(lastBody(), /tidak valid/i);

  sent.length = 0;
  await plugins.groupTools.onMessage(memberCtx, { text: '!note aturan', message: memberCtx.message });
  assert.match(lastBody(), /Dilarang spam/);
  await plugins.groupTools.onMessage(adminCtx, { text: '!listnote', message: adminCtx.message });
  assert.match(lastBody(), /aturan/);
  await plugins.groupTools.onMessage(adminCtx, { text: '!delnote aturan', message: adminCtx.message });
  assert.match(lastBody(), /dihapus/i);
  await plugins.groupTools.onMessage(memberCtx, { text: '!note aturan', message: memberCtx.message });
  assert.match(lastBody(), /tidak ditemukan/i);
  db.deleteGroup(GROUP_JID);
});

await test('groupTools mute: muted member message deleted by groupGuard, unmute restores', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  adminCtx.mentionedJids = [GROUP_MEMBER];
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!mute @628900000002 10m', message: adminCtx.message }), true);
  assert.match(lastBody(), /dimute/i);
  assert.ok(groupStore.getGroupMute(GROUP_JID, GROUP_MEMBER));

  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'MUTE-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'halo semua' } }
  };
  sent.length = 0;
  assert.equal(await plugins.groupGuard.onMessage(memberCtx, { text: 'halo semua', message: memberCtx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id === 'MUTE-1'));

  const adminMsgCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  adminMsgCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'MUTE-2', participant: GROUP_ADMIN },
    message: { extendedTextMessage: { text: 'halo' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(adminMsgCtx, { text: 'halo', message: adminMsgCtx.message }), false);

  await plugins.groupTools.onMessage(adminCtx, { text: '!listmute', message: adminCtx.message });
  assert.match(lastBody(), /Daftar Mute/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!unmute @628900000002', message: adminCtx.message });
  assert.match(lastBody(), /tidak lagi dimute/i);
  assert.equal(groupStore.getGroupMute(GROUP_JID, GROUP_MEMBER), null);

  const selfCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  selfCtx.mentionedJids = [GROUP_ADMIN];
  sent.length = 0;
  await plugins.groupTools.onMessage(selfCtx, { text: '!mute @628900000001', message: selfCtx.message });
  assert.match(lastBody(), /tidak bisa menargetkan diri sendiri/i);
  db.deleteGroup(GROUP_JID);
});

await test('groupGuard antidelete and antiedit report original message', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupTools.onMessage(adminCtx, { text: '!antidelete on', message: adminCtx.message });
  await plugins.groupTools.onMessage(adminCtx, { text: '!antiedit on', message: adminCtx.message });
  assert.equal(groupStore.getGroupSettings(GROUP_JID).antidelete, true);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).antiedit, true);

  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'KEEP-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'rahasia grup' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(memberCtx, { text: 'rahasia grup', message: memberCtx.message }), false);

  sent.length = 0;
  const revokeCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  revokeCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'REVOKE-1', participant: GROUP_MEMBER },
    message: { protocolMessage: { type: 0, key: { id: 'KEEP-1' } } }
  };
  assert.equal(await plugins.groupGuard.onMessage(revokeCtx, { text: '', message: revokeCtx.message }), true);
  assert.match(lastBody(), /dihapus/i);
  assert.match(lastBody(), /rahasia grup/);
  assert.deepEqual(last().payload.mentions, [GROUP_MEMBER]);

  const editOriginal = makeGroupCtx({ sender: GROUP_MEMBER });
  editOriginal.message = {
    key: { remoteJid: GROUP_JID, id: 'EDIT-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'teks lama' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(editOriginal, { text: 'teks lama', message: editOriginal.message }), false);
  sent.length = 0;
  const editCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  editCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'EDIT-EVENT', participant: GROUP_MEMBER },
    message: {
      editedMessage: {
        message: { protocolMessage: { type: 14, key: { id: 'EDIT-1' }, editedMessage: { conversation: 'teks baru' } } }
      }
    }
  };
  assert.equal(await plugins.groupGuard.onMessage(editCtx, { text: '', message: editCtx.message }), true);
  assert.match(lastBody(), /diedit/i);
  assert.match(lastBody(), /teks lama/);
  assert.match(lastBody(), /teks baru/);
  db.deleteGroup(GROUP_JID);
});

await test('groupTools tagadmin, ephemeral, pin and unpin', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!tagadmin Rapat malam ini', message: adminCtx.message }), true);
  assert.match(lastBody(), /Rapat malam ini/);
  assert.ok(last().payload.mentions.includes(GROUP_ADMIN));
  assert.ok(!last().payload.mentions.includes(GROUP_MEMBER));

  const ephemeralCalls = [];
  const originalEphemeral = sock.groupToggleEphemeral;
  sock.groupToggleEphemeral = async (jid, seconds) => {
    ephemeralCalls.push({ jid, seconds });
  };
  try {
    await plugins.groupTools.onMessage(adminCtx, { text: '!ephemeral 7d', message: adminCtx.message });
    assert.deepEqual(ephemeralCalls, [{ jid: GROUP_JID, seconds: 604800 }]);
    await plugins.groupTools.onMessage(adminCtx, { text: '!ephemeral off', message: adminCtx.message });
    assert.equal(ephemeralCalls[1].seconds, 0);
    await plugins.groupTools.onMessage(adminCtx, { text: '!ephemeral 1x', message: adminCtx.message });
    assert.match(lastBody(), /off\|1d\|7d\|90d/);
  } finally {
    sock.groupToggleEphemeral = originalEphemeral;
  }

  sent.length = 0;
  const pinCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  pinCtx.quoted = { key: { id: 'PIN-MSG', participant: GROUP_MEMBER }, text: 'pesan penting' };
  assert.equal(await plugins.groupTools.onMessage(pinCtx, { text: '!pin', message: pinCtx.message }), true);
  const pinPayload = sent.find((entry) => entry.payload?.pin?.id === 'PIN-MSG');
  assert.ok(pinPayload);
  assert.equal(pinPayload.payload.type, 1);
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(pinCtx, { text: '!unpin', message: pinCtx.message }), true);
  const unpinPayload = sent.find((entry) => entry.payload?.pin?.id === 'PIN-MSG');
  assert.equal(unpinPayload.payload.type, 2);

  const noReplyCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  assert.equal(await plugins.groupTools.onMessage(noReplyCtx, { text: '!pin', message: noReplyCtx.message }), true);
  assert.match(lastBody(), /Reply pesan/i);

  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.quoted = { key: { id: 'X' }, text: '' };
  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: '!pin', message: memberCtx.message }), true);
  assert.match(lastBody(), /khusus admin grup/i);
  db.deleteGroup(GROUP_JID);
});

await test('groupTools join requests list, approve, reject', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const originalList = sock.groupRequestParticipantsList;
  const originalUpdate = sock.groupRequestParticipantsUpdate;
  const updates = [];
  sock.groupRequestParticipantsList = async () => [
    { jid: '628911111111@s.whatsapp.net' },
    { jid: '628922222222@s.whatsapp.net' }
  ];
  sock.groupRequestParticipantsUpdate = async (jid, targets, action) => {
    updates.push({ jid, targets, action });
    return targets.map(() => ({ status: '200' }));
  };
  try {
    sent.length = 0;
    assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!listreq', message: adminCtx.message }), true);
    assert.match(lastBody(), /Permintaan Bergabung \(2\)/);
    await plugins.groupTools.onMessage(adminCtx, { text: '!acc 08911111111', message: adminCtx.message });
    assert.match(lastBody(), /1 permintaan disetujui/);
    await plugins.groupTools.onMessage(adminCtx, { text: '!tolakreq 628922222222', message: adminCtx.message });
    assert.match(lastBody(), /1 permintaan ditolak/);
    assert.deepEqual(updates, [
      { jid: GROUP_JID, targets: ['628911111111@s.whatsapp.net'], action: 'approve' },
      { jid: GROUP_JID, targets: ['628922222222@s.whatsapp.net'], action: 'reject' }
    ]);
  } finally {
    sock.groupRequestParticipantsList = originalList;
    sock.groupRequestParticipantsUpdate = originalUpdate;
  }
  db.deleteGroup(GROUP_JID);
});

await test('groupTools giveaway start, join, auto finish, and cancel', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!giveaway Pulsa 10rb | 10m | 1', message: adminCtx.message }), true);
  assert.match(lastBody(), /GIVEAWAY DIMULAI/i);
  const active = groupStore.getGroupSettings(GROUP_JID).giveaway;
  assert.equal(active.prize, 'Pulsa 10rb');
  assert.equal(active.winners, 1);

  await plugins.groupTools.onMessage(memberCtx, { text: '!ikut', message: memberCtx.message });
  assert.match(lastBody(), /ikut giveaway/i);
  await plugins.groupTools.onMessage(memberCtx, { text: '!ikut', message: memberCtx.message });
  assert.match(lastBody(), /sudah ikut/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!gapeserta', message: adminCtx.message });
  assert.match(lastBody(), /\(1\)/);

  const expired = groupStore.getGroupSettings(GROUP_JID).giveaway;
  groupStore.updateGroupSettings(GROUP_JID, { giveaway: { ...expired, until: Date.now() - 1000 } });
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: 'halo', message: memberCtx.message }), false);
  assert.match(lastBody(), /GIVEAWAY SELESAI/i);
  assert.match(lastBody(), /@628900000002/);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).giveaway.done, true);

  sent.length = 0;
  await plugins.groupTools.onMessage(adminCtx, { text: '!giveaway Hadiah | 1m', message: adminCtx.message });
  await plugins.groupTools.onMessage(adminCtx, { text: '!gabatal', message: adminCtx.message });
  assert.match(lastBody(), /dibatalkan/i);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).giveaway.cancelled, true);
  db.deleteGroup(GROUP_JID);
});

await test('groupTools absen logs once per day and listabsen shows it', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: '!absen hadir', message: memberCtx.message }), true);
  assert.match(lastBody(), /tercatat hadir/i);
  await plugins.groupTools.onMessage(memberCtx, { text: '!absen lagi', message: memberCtx.message });
  assert.match(lastBody(), /sudah absen/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!listabsen', message: adminCtx.message });
  assert.match(lastBody(), /ABSEN/);
  assert.match(lastBody(), /@628900000002/);
  await plugins.groupTools.onMessage(memberCtx, { text: '!resetabsen', message: memberCtx.message });
  assert.match(lastBody(), /khusus admin grup/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!resetabsen', message: adminCtx.message });
  assert.match(lastBody(), /direset/i);
  assert.equal(Object.keys(groupStore.getGroupSettings(GROUP_JID).absen.users).length, 0);
  db.deleteGroup(GROUP_JID);
});

await test('owner command works with prefix . * ? ! $ # and shows random owner', async () => {
  const ctx = makeCtx('628900000009@s.whatsapp.net');
  for (const p of ['.', '*', '?', '!', '$', '#']) {
    sent.length = 0;
    assert.equal(await plugins.owner.onMessage(ctx, { text: `${p}owner`, message: ctx.message }), true);
    const rich = sent
      .map((entry) => entry.payload?.rich)
      .find((payload) => payload?.botForwardedMessage?.message?.richResponseMessage);
    assert.ok(rich, `prefix ${p} harus kirim kartu rich`);
    // Tanda bot AI wajib ada agar WhatsApp merender kartu rich, bukan pesan diteruskan kosong.
    const richEntry = sent.find((entry) => entry.payload?.rich === rich);
    const richMeta = rich.botForwardedMessage.message.richResponseMessage.contextInfo;
    assert.match(String(richMeta.forwardedAiBotMessageInfo?.botJid), /@bot$/);
    assert.ok(!rich.messageContextInfo?.botMetadata?.verificationMetadata, 'bukti verifikasi palsu tidak boleh dikirim');
    const nodeTags = (richEntry.relayOptions?.additionalNodes || []).map((node) => node.tag);
    assert.ok(!nodeTags.includes('biz'), 'kartu rich tidak boleh memakai node biz');
    const sections = rich.botForwardedMessage.message.richResponseMessage.unifiedResponse.data;
    const decoded = Buffer.from(sections, 'base64').toString('utf8');
    assert.doesNotMatch(decoded, /MBNixel/, 'typename harus nama asli WhatsApp');
    assert.match(decoded, /GenAICompactEntityPrimitive/);
    assert.match(decoded, /GenAIFooterActionPrimitive/);
    assert.match(decoded, /OPEN_URL/);
    assert.match(decoded, /INFORMASI OWNER|KONTAK OWNER|OWNER BOT/);
    assert.match(decoded, /Lead Developer/);
    assert.match(decoded, /Akszayn/);
    assert.match(decoded, /mmg\.whatsapp\.net\/owner-card\.mp4/);
    assert.match(decoded, /video\/mp4/);
    assert.match(decoded, /"duration":4/);
    // Link owner harus selalu ada di kartu (footer action, teks, dan compact entity).
    assert.match(decoded, /CHAT OWNER/);
    assert.match(decoded, /wa\.me\/\d+/);
    assert.match(decoded, /entity_url/);
    // Foto profil owner diunduh lalu diunggah ulang, bukan URL asli WA.
    assert.match(JSON.stringify(JSON.parse(decoded).sections[0]), /"image":\{"url":"https:\/\/mmg\.whatsapp\.net\/owner-card\.mp4"/);
    // Kartu kontak owner tampil di atas video (urutan section pertama) dan bisa digeser.
    assert.ok(decoded.indexOf('entity_url') < decoded.indexOf('video/mp4'), 'kontak owner harus di atas');
    const firstSection = JSON.parse(decoded).sections[0];
    // Layout HScroll memakai daftar primitives; Single memakai satu primitive.
    assert.ok(Array.isArray(firstSection.view_model.primitives), 'kontak owner harus layout HScroll');
    assert.match(JSON.stringify(firstSection), /entity_url/);
    assert.doesNotMatch(decoded, /ichigo/i);
  }
  // Nama "ichigo" tidak dipakai lagi.
  for (const p of ['', '!']) {
    const card = buildOwnerCard({ numbers: ['628111111111', '628222222222'], name: 'Akszayn', botName: 'AKSZYN STORE' });
    assert.ok(['628111111111', '628222222222'].includes(card.cleanNumber));
    assert.doesNotMatch(card.body, /ichigo/i);
    assert.match(card.body, /Akszayn/);
  }
  assert.equal(await plugins.owner.onMessage(ctx, { text: 'halo owner', message: ctx.message }), false);

  // Kartu gagal: kirim GIF biasa (gifPlayback) plus tombol/link owner.
  {
    const failCtx = makeCtx('628900000010@s.whatsapp.net');
    failCtx.sock = {
      ...sock,
      waUploadToServer: async () => {
        throw new Error('upload gagal');
      }
    };
    sent.length = 0;
    assert.equal(await plugins.owner.onMessage(failCtx, { text: '.owner', message: failCtx.message }), true);
    const gifMsg = sent.find((entry) => entry.payload?.gifPlayback === true);
    assert.ok(gifMsg, 'GIF bubble harus dikirim saat kartu gagal');
    assert.ok(Buffer.isBuffer(gifMsg.payload.video));
    assert.match(String(gifMsg.payload.caption), /wa\.me\/\d+/);
    assert.ok(
      sent.some((entry) => entry.payload?.interactive?.nativeFlow || entry.payload?.interactive),
      'tombol owner harus tetap dikirim'
    );
  }

  // Perintah owner lewat routing penuh tidak boleh dicegat plugin admin.
  for (const command of ['!owner', 'owner', '/owner']) {
    sent.length = 0;
    assert.equal(await sendText(ctx, command), 'owner', `${command} harus ke plugin owner`);
    const rich = sent
      .map((entry) => entry.payload?.rich)
      .find((payload) => payload?.botForwardedMessage?.message?.richResponseMessage);
    assert.ok(rich, `${command} harus kirim kartu rich`);
    assert.ok(!sent.some((entry) => entry.payload?.text), `${command} tidak boleh kirim teks biasa`);
  }

  // Semua suggestion di kartu owner harus perintah yang punya handler.
  {
    sent.length = 0;
    await plugins.owner.onMessage(ctx, { text: '.owner', message: ctx.message });
    const rich = sent
      .map((entry) => entry.payload?.rich)
      .find((payload) => payload?.botForwardedMessage?.message?.richResponseMessage);
    const sections = rich.botForwardedMessage.message.richResponseMessage.unifiedResponse.data;
    const decoded = Buffer.from(sections, 'base64').toString('utf8');
    const suggestions = [...decoded.matchAll(/"prompt_text":"([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(suggestions, ['menu', 'katalog', 'topup', 'riwayat']);
    for (const suggestion of suggestions) {
      const fresh = makeCtx('1818181@s.whatsapp.net');
      const handler = await sendText(fresh, suggestion);
      assert.ok(handler, `suggestion ${suggestion} harus punya handler`);
    }
  }
});


await test('menu interaktif menampilkan semua fitur di chat pribadi', async () => {
  sent.length = 0;
  const ctx = makeCtx('628900000011@s.whatsapp.net');
  const body = buildMenuText({ owner: true, isGroup: false, pushName: 'Akszayn', senderNumber: '628111' });
  const sections = buildMenuSections({ owner: true, isGroup: false, page: 0 });
  const lastPage = menuPageCount({ owner: true }) - 1;
  const lastSections = buildMenuSections({ owner: true, isGroup: false, page: lastPage });
  await sendList(
    sock,
    ctx.jid,
    { title: config.menu.title, body, footer: 'footer', buttonText: config.menu.buttonText || 'Buka Menu', sections },
    ctx.message
  );
  const msg = sent.find((entry) => entry.payload?.interactive);
  assert.ok(msg, 'menu list interaktif harus terkirim');
  const interactive = msg.payload.interactive;
  const select = interactive.nativeFlow.buttons.find((b) => b.type === 'single_select');
  assert.ok(select, 'menu harus memakai list single_select');
  const rows = [...select.sections, ...lastSections].flatMap((section) => section.rows);
  assert.ok(select.sections.flatMap((section) => section.rows).length <= 10, 'baris menu maksimal 10 per halaman');
  assert.ok(rows.some((row) => row.id === 'menu:grouphelp'), 'menu fitur grup/channel/jpm tampil di chat pribadi');
  assert.ok(rows.some((row) => row.id === 'menu:ownerhelp'), 'menu owner tools tampil untuk owner');
  // Teks menu lengkap (body) memuat semua fitur; body list WhatsApp dipotong 1024.
  const text = body || interactive.body || '';
  assert.match(text, /G R U P  M E N U/);
  assert.match(text, /Channel/);
  assert.match(text, /JPM/);
  assert.match(text, /Owner/);
  assert.match(interactive.body || '', /B O T  I N F O/);
  assert.ok(!sent.some((entry) => entry.payload?.rich), 'kartu rich tidak dipakai lagi');
});

await test('channel plugin: chinfo public, owner controls, saved channel', async () => {
  const calls = [];
  const addedKeys = [
    'newsletterMetadata',
    'newsletterFollow',
    'newsletterUnfollow',
    'newsletterMute',
    'newsletterUnmute',
    'newsletterUpdateName',
    'newsletterUpdateDescription',
    'newsletterCreate'
  ];
  sock.newsletterMetadata = async (type, key) => {
    calls.push(['metadata', type, key]);
    if (key === 'tidakada') return null;
    return {
      id: '1203639999999@newsletter',
      thread_metadata: {
        name: { text: 'Saluran Tes' },
        description: { text: 'Deskripsi saluran' },
        invite: key,
        subscribers_count: 1500,
        verification: 'verified',
        creation_time: 1700000000
      },
      viewer_metadata: { role: 'OWNER' }
    };
  };
  sock.newsletterFollow = async (jid) => calls.push(['follow', jid]);
  sock.newsletterUnfollow = async (jid) => calls.push(['unfollow', jid]);
  sock.newsletterMute = async (jid) => calls.push(['mute', jid]);
  sock.newsletterUnmute = async (jid) => calls.push(['unmute', jid]);
  sock.newsletterUpdateName = async (jid, name) => calls.push(['name', jid, name]);
  sock.newsletterUpdateDescription = async (jid, desc) => calls.push(['desc', jid, desc]);
  sock.newsletterCreate = async (name) => ({
    id: '1203638888888@newsletter',
    name,
    invite: 'ABC123',
    subscribers: 0,
    viewer_metadata: { role: 'OWNER' }
  });
  try {
    db.setSetting('channel.current', null);
    const userCtx = makeCtx('628900000020@s.whatsapp.net');
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    sent.length = 0;
    assert.equal(
      await plugins.channel.onMessage(userCtx, {
        text: '.chinfo https://whatsapp.com/channel/0029VaTest123',
        message: userCtx.message
      }),
      true
    );
    assert.match(lastBody(), /Saluran Tes/);
    assert.match(lastBody(), /1\.500/);

    sent.length = 0;
    await plugins.channel.onMessage(userCtx, {
      text: '!chfollow https://whatsapp.com/channel/0029VaTest123',
      message: userCtx.message
    });
    assert.match(lastBody(), /khusus owner/i);
    assert.equal(calls.filter((item) => item[0] === 'follow').length, 0);

    sent.length = 0;
    await plugins.channel.onMessage(ownerCtx, {
      text: '!setch https://whatsapp.com/channel/0029VaTest123',
      message: ownerCtx.message
    });
    assert.match(lastBody(), /Saluran tujuan/);
    assert.equal(db.getSetting('channel.current').id, '1203639999999@newsletter');

    for (const command of ['!chfollow', '!chunfollow', '!chmute', '!chunmute']) {
      assert.equal(
        await plugins.channel.onMessage(ownerCtx, { text: command, message: ownerCtx.message }),
        true
      );
    }
    for (const kind of ['follow', 'unfollow', 'mute', 'unmute']) {
      assert.deepEqual(
        calls.find((item) => item[0] === kind),
        [kind, '1203639999999@newsletter']
      );
    }

    await plugins.channel.onMessage(ownerCtx, { text: '!chname Saluran Baru', message: ownerCtx.message });
    assert.match(lastBody(), /Nama saluran diubah/);
    assert.deepEqual(calls.find((item) => item[0] === 'name'), [
      'name',
      '1203639999999@newsletter',
      'Saluran Baru'
    ]);
    await plugins.channel.onMessage(ownerCtx, { text: '!chdesc Deskripsi Baru', message: ownerCtx.message });
    assert.match(lastBody(), /Deskripsi saluran/);
    assert.deepEqual(calls.find((item) => item[0] === 'desc'), [
      'desc',
      '1203639999999@newsletter',
      'Deskripsi Baru'
    ]);

    await plugins.channel.onMessage(ownerCtx, { text: '!chcreate Saluran Kedua', message: ownerCtx.message });
    assert.match(lastBody(), /1203638888888@newsletter/);
    assert.equal(db.getSetting('channel.current').id, '1203638888888@newsletter');

    sent.length = 0;
    await plugins.channel.onMessage(ownerCtx, { text: '!setch off', message: ownerCtx.message });
    assert.equal(db.getSetting('channel.current'), null);
    assert.equal(await plugins.channel.onMessage(ownerCtx, { text: '!halo', message: ownerCtx.message }), false);
  } finally {
    for (const key of addedKeys) delete sock[key];
    db.setSetting('channel.current', null);
  }
});

await test('ownerTools: mode, setbio, plugins only for owner', async () => {
  const bioCalls = [];
  sock.updateProfileStatus = async (text) => bioCalls.push(text);
  try {
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    const userCtx = makeCtx('628900000030@s.whatsapp.net');
    sent.length = 0;
    await plugins.ownerTools.onMessage(ownerCtx, { text: '.mode', message: ownerCtx.message });
    assert.match(lastBody(), /Mode Bot/);

    await plugins.ownerTools.onMessage(userCtx, { text: '!mode self', message: userCtx.message });
    assert.match(lastBody(), /khusus owner/i);
    assert.equal(botSettings.getBotMode(), 'Publik');

    await plugins.ownerTools.onMessage(ownerCtx, { text: '!mode self', message: ownerCtx.message });
    assert.match(lastBody(), /Pribadi/);
    assert.equal(db.getSetting('bot.mode'), 'Pribadi');
    assert.equal(botSettings.isSelfMode(), true);
    assert.equal(config.bot.mode, 'Pribadi');

    await plugins.ownerTools.onMessage(ownerCtx, { text: '!mode public', message: ownerCtx.message });
    assert.match(lastBody(), /Publik/);
    assert.equal(db.getSetting('bot.mode'), 'Publik');
    assert.equal(botSettings.isSelfMode(), false);

    await plugins.ownerTools.onMessage(ownerCtx, { text: '!setbio Toko digital cepat', message: ownerCtx.message });
    assert.match(lastBody(), /Bio bot diperbarui/);
    assert.deepEqual(bioCalls, ['Toko digital cepat']);

    await plugins.ownerTools.onMessage(ownerCtx, { text: '.plugins', message: ownerCtx.message });
    assert.match(lastBody(), /Plugin \(/);
    assert.match(lastBody(), /groupTools/);
    assert.match(lastBody(), /jpm/);
    assert.equal(await plugins.ownerTools.onMessage(ownerCtx, { text: '!halo', message: ownerCtx.message }), false);

    // Parsing: prefix campuran, spasi ganda, dan body dipertahankan.
    sent.length = 0;
    assert.equal(await plugins.ownerTools.onMessage(ownerCtx, { text: '  /mode   public  ', message: ownerCtx.message }), true);
    assert.match(lastBody(), /Publik/);
    await plugins.ownerTools.onMessage(ownerCtx, { text: '!setbio  Toko   digital  ', message: ownerCtx.message });
    assert.deepEqual(bioCalls.at(-1), 'Toko digital');
    assert.equal(await plugins.ownerTools.onMessage(ownerCtx, { text: 'mode', message: ownerCtx.message }), false);
  } finally {
    delete sock.updateProfileStatus;
    botSettings.setBotMode('Publik');
    db.setSetting('bot.mode', null);
    config.bot.mode = 'Publik';
  }
});

await test('jpm plugin: owner broadcasts to groups with tag option and stop', async () => {
  const groupIds = ['1203630000101@g.us', '1203630000102@g.us'];
  sock.groupFetchAllParticipating = async () =>
    Object.fromEntries(groupIds.map((id) => [id, { id, subject: `Grup ${id}` }]));
  sock.groupMetadata = async (jid) => ({
    id: jid,
    participants: [
      { id: GROUP_ADMIN, admin: 'admin' },
      { id: GROUP_MEMBER, admin: null }
    ]
  });
  const previousDelay = config.broadcast.jpm.delayMs;
  config.broadcast.jpm.delayMs = 0;
  try {
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    sent.length = 0;
    assert.equal(
      await plugins.jpm.onMessage(ownerCtx, { text: '.jpm Promo hari ini', message: ownerCtx.message }),
      true
    );
    const textSends = sent.filter((entry) => groupIds.includes(entry.to) && entry.payload?.text === 'Promo hari ini');
    assert.equal(textSends.length, 2);
    assert.match(lastBody(), /SELESAI/);
    assert.match(lastBody(), /Berhasil : 2 grup/);

    sent.length = 0;
    await plugins.jpm.onMessage(ownerCtx, { text: '!jpmtag Halo semua', message: ownerCtx.message });
    const tagged = sent.filter((entry) => groupIds.includes(entry.to));
    assert.equal(tagged.length, 2);
    assert.ok(tagged[0].payload.mentions.includes(GROUP_MEMBER));
    assert.match(tagged[0].payload.text, /@628900000002/);
    assert.match(tagged[0].payload.text, /Halo semua/);

    sent.length = 0;
    await plugins.jpm.onMessage(ownerCtx, { text: '!jpmlist', message: ownerCtx.message });
    assert.match(lastBody(), /Grup Bot \(2\)/);

    sent.length = 0;
    const memberCtx = makeCtx('628900000040@s.whatsapp.net');
    await plugins.jpm.onMessage(memberCtx, { text: '!jpm spam', message: memberCtx.message });
    assert.match(lastBody(), /khusus owner/i);
    assert.equal(sent.filter((entry) => groupIds.includes(entry.to)).length, 0);

    sent.length = 0;
    await plugins.jpm.onMessage(ownerCtx, { text: '!jpmstop', message: ownerCtx.message });
    assert.match(lastBody(), /Tidak ada JPM/);
  } finally {
    delete sock.groupFetchAllParticipating;
    delete sock.groupMetadata;
    config.broadcast.jpm.delayMs = previousDelay;
  }
});

await test('groupTools custom commands: admin manage, member trigger replies', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });

  await plugins.groupTools.onMessage(memberCtx, { text: '!addcmd sapa Halo', message: memberCtx.message });
  assert.match(lastBody(), /khusus admin grup/i);

  await plugins.groupTools.onMessage(adminCtx, { text: '!addcmd sapa Halo dari bot', message: adminCtx.message });
  assert.match(lastBody(), /ditambahkan/);
  await plugins.groupTools.onMessage(adminCtx, { text: '!addcmd kick coba', message: adminCtx.message });
  assert.match(lastBody(), /bawaan/);
  await plugins.groupTools.onMessage(adminCtx, { text: '!addcmd nama! salah', message: adminCtx.message });
  assert.match(lastBody(), /Nama perintah/);
  await plugins.groupTools.onMessage(
    adminCtx,
    { text: `!addcmd sapa ${'a'.repeat(1001)}`, message: adminCtx.message }
  );
  assert.match(lastBody(), /terlalu panjang/);

  await plugins.groupTools.onMessage(memberCtx, { text: '!sapa', message: memberCtx.message });
  assert.match(lastBody(), /Halo dari bot/);
  await plugins.groupTools.onMessage(memberCtx, { text: '!listcmd', message: memberCtx.message });
  assert.match(lastBody(), /Perintah Buatan \(1\)/);
  assert.match(lastBody(), /sapa/);

  await plugins.groupTools.onMessage(adminCtx, { text: '!delcmd sapa', message: adminCtx.message });
  assert.match(lastBody(), /dihapus/);
  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: '!sapa', message: memberCtx.message }), false);
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
});

await test('groupAdmin open/close with duration schedules automatic toggle', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const calls = [];
  sock.groupSettingUpdate = async (jid, action) => calls.push([jid, action]);
  groupTimer.setGcSockProvider(() => sock);
  try {
    const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    sent.length = 0;
    await plugins.groupAdmin.onMessage(adminCtx, { text: '!close 1s', message: adminCtx.message });
    assert.match(lastBody(), /Grup ditutup/i);
    assert.deepEqual(calls[0], [GROUP_JID, 'announcement']);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcTimer.action, 'open');

    sent.length = 0;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.ok(calls.some((item) => item[1] === 'not_announcement'), 'grup harus dibuka otomatis');
    assert.match(textsSince(0), /dibuka otomatis/);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcTimer, null);

    await plugins.groupAdmin.onMessage(adminCtx, { text: '!open 99d', message: adminCtx.message });
    assert.match(lastBody(), /maksimal 7 hari/i);
    await plugins.groupAdmin.onMessage(adminCtx, { text: '!open salah', message: adminCtx.message });
    assert.match(lastBody(), /Durasi tidak valid/i);

    sent.length = 0;
    await plugins.groupAdmin.onMessage(adminCtx, { text: '!open 5m', message: adminCtx.message });
    assert.match(lastBody(), /Otomatis ditutup lagi/);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcTimer.action, 'close');
    await plugins.groupAdmin.onMessage(adminCtx, { text: '!open', message: adminCtx.message });
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcTimer, null);
  } finally {
    groupTimer.clearGroupTimer(GROUP_JID);
    groupTimer.setGcSockProvider(() => null);
    delete sock.groupSettingUpdate;
    db.deleteGroup(GROUP_JID);
    groupStore.clearGroupCache();
  }
});

console.log('\n▶ Buyer tools, command stats, error log');

await test('tools: calc, base64, terbilang, konversi, zakat, readmore, worldclock', async () => {
  const ctx = makeCtx('628900000091@s.whatsapp.net');
  const run = async (text) => {
    sent.length = 0;
    const handled = await plugins.tools.onMessage(ctx, { text, message: ctx.message });
    assert.equal(handled, true, `${text} harus ditangani plugin tools`);
    return lastBody();
  };
  assert.match(await run('!calc 2+3*4'), /14/);
  assert.match(await run('.calc (2+3)*4'), /20/);
  assert.match(await run('!calc process.exit()'), /Hanya angka/);
  assert.match(await run('!base64 encode halo dunia'), new RegExp(toolsLib.encodeBase64('halo dunia')));
  assert.match(await run(`!base64 decode ${toolsLib.encodeBase64('halo dunia')}`), /halo dunia/);
  assert.match(await run('!terbilang 125000'), /seratus dua puluh lima ribu/);
  assert.match(await run('!konversi 10 km m'), /10000 m/);
  assert.match(await run('!zakat maal 150000000'), /Zakat: Rp3\.750\.000/);
  assert.ok((await run('!readmore Judul | Isi panjang')).includes('\u200e'));
  assert.match(await run('!worldclock jakarta'), /Jakarta \(WIB\)/);
  assert.match(await run('!worldclock mars'), /Kota tidak dikenal/);
});

await test('tools: qrcode, barcode, todo, pomodoro', async () => {
  const jid = '628900000092@s.whatsapp.net';
  const ctx = makeCtx(jid);
  const run = async (text) => {
    sent.length = 0;
    const handled = await plugins.tools.onMessage(ctx, { text, message: ctx.message });
    assert.equal(handled, true, `${text} harus ditangani plugin tools`);
    return sent[sent.length - 1];
  };

  const qr = await run('!qrcode halo');
  assert.ok(Buffer.isBuffer(qr.payload.image), 'qrcode harus kirim gambar');
  assert.equal(qr.payload.image.subarray(0, 4).toString('hex'), '89504e47');

  const bar = await run('!barcode AKSZYN-123');
  assert.ok(Buffer.isBuffer(bar.payload.image), 'barcode harus kirim gambar');
  assert.equal(bar.payload.image.subarray(0, 4).toString('hex'), '89504e47');
  assert.match((await run('!barcode \u4e2d\u6587')).payload?.text || '', /ASCII/);

  assert.match((await run('!todo add Belajar')).payload.text, /ditambahkan/);
  assert.match((await run('!todo add Olahraga')).payload.text, /ditambahkan/);
  assert.match((await run('!todo list')).payload.text, /1\. Belajar/);
  assert.match((await run('!todo done 1')).payload.text, /Selesai/);
  assert.match((await run('!todo list')).payload.text, /1\. Olahraga/);
  assert.match((await run('!todo clear')).payload.text, /dikosongkan/);
  assert.match((await run('!todo list')).payload.text, /kosong/);

  assert.match((await run('!pomodoro 1 Fokus')).payload.text, /Pomodoro dimulai/);
  assert.match((await run('!pomodoro status')).payload.text, /sedang berjalan/);
  assert.match((await run('!pomodoro off')).payload.text, /dihentikan/);
  assert.match((await run('!pomodoro off')).payload.text, /Tidak ada/);
  assert.match((await run('!pomodoro 0')).payload.text, /Pomodoro/);
});

await test('command stats and owner topcmd/errorlog', async () => {
  resetCommandStats();
  recordCommand('calc');
  recordCommand('calc');
  recordCommand('menu');
  assert.equal(recordCommand(' '), null);
  const top = getTopCommands(1);
  assert.equal(top[0].name, 'calc');
  assert.equal(top[0].count, 2);

  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('628900000093@s.whatsapp.net');
  sent.length = 0;
  await plugins.ownerTools.onMessage(owner, { text: '!topcmd 1', message: owner.message });
  assert.match(lastBody(), /calc.*2x/);
  sent.length = 0;
  await plugins.ownerTools.onMessage(other, { text: '!topcmd', message: other.message });
  assert.match(lastBody(), /khusus owner/);

  clearErrors();
  logError({
    scope: 'test',
    plugin: 'demo',
    error: new Error('Authorization: Bearer abc123def dan sk_live_secret123 bocor\nbaris dua')
  });
  const entries = listErrors(5);
  assert.equal(entries.length, 1);
  assert.ok(!entries[0].message.includes('sk_live_secret123'), 'token harus disensor');
  assert.ok(!entries[0].message.includes('abc123def'), 'bearer harus disensor');
  assert.ok(!entries[0].message.includes('\n'), 'pesan error satu baris');
  assert.match(entries[0].message, /\[disensor\]/);

  sent.length = 0;
  await plugins.ownerTools.onMessage(owner, { text: '!errorlog', message: owner.message });
  assert.match(lastBody(), /Error Log/);
  assert.match(lastBody(), /demo/);
  sent.length = 0;
  await plugins.ownerTools.onMessage(other, { text: '!errorlog', message: other.message });
  assert.match(lastBody(), /khusus owner/);
  sent.length = 0;
  await plugins.ownerTools.onMessage(owner, { text: '!errorlog clear', message: owner.message });
  assert.match(lastBody(), /dikosongkan/);
  assert.equal(listErrors().length, 0);
  resetCommandStats();

  assert.match(ownerMenuText(), /topcmd/);
  assert.match(ownerMenuText(), /errorlog/);
  assert.match(groupMenuText(), /🧰 Tools/);
  assert.match(groupMenuText(), /\.calc/);
});

console.log('\n▶ Keamanan grup');

await test('groupSecurity: toggle commands, filterkata, whitelistlink, trusted', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  groupSecurity.resetJoinWindows();
  plugins.groupSecurity && (await import('../src/plugins/groupSecurity.js')).resetRaidAlerts();

  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const run = async (ctx, text) => {
    sent.length = 0;
    const handled = await plugins.groupSecurity.onMessage(ctx, { text, message: ctx.message });
    return { handled, body: lastBody() };
  };

  assert.equal((await run(adminCtx, '!antivirtex on')).body.includes('diaktifkan'), true);
  assert.equal((await run(adminCtx, '!antiraid set 3 30')).handled, true);
  assert.equal((await run(adminCtx, '!captcha on')).handled, true);
  assert.equal((await run(adminCtx, '!captcha timeout 90')).handled, true);
  assert.equal((await run(adminCtx, '!filterkata add judi')).handled, true);
  assert.equal((await run(adminCtx, '!whitelistlink add https://www.YouTube.com/watch')).handled, true);

  const memberCmd = makeGroupCtx({ sender: GROUP_MEMBER });
  assert.match((await run(memberCmd, '!filterkata off')).body, /khusus admin/i);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).filterKata.enabled, false);
  assert.equal((await run(adminCtx, '!filterkata on')).handled, true);
  assert.equal((await run(adminCtx, '!whitelistlink on')).handled, true);

  const settings = groupStore.getGroupSettings(GROUP_JID);
  assert.equal(settings.antivirtex, true);
  assert.deepEqual(settings.antiraid, { enabled: false, maxJoins: 3, windowSec: 30 });
  assert.equal(settings.captcha.enabled, true);
  assert.equal(settings.captcha.timeoutSec, 90);
  assert.deepEqual(settings.filterKata.words, ['judi']);
  assert.deepEqual(settings.whitelistLink.domains, ['youtube.com']);

  const trustCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  trustCtx.mentionedJids = [GROUP_MEMBER];
  assert.match((await run(trustCtx, '!trusted add @628900000002')).body, /trusted/i);
  assert.ok(groupStore.getGroupSettings(GROUP_JID).trusted.includes('628900000002'));
  assert.match((await run(adminCtx, '!trusted list')).body, /627?|@/);
});

await test('groupSecurity: antivirtex, filterkata, whitelistlink block only untrusted members', async () => {
  const makeMember = (text, id) => {
    const id2 = id || '628900000004@s.whatsapp.net';
    const ctx = makeGroupCtx({ sender: id2 });
    ctx.message = {
      key: { remoteJid: GROUP_JID, id: `SEC-${Math.random()}`, participant: id2 },
      message: { extendedTextMessage: { text } }
    };
    return { ctx, text };
  };

  // Member trusted (GROUP_MEMBER) tidak terkena filter.
  let item = makeMember('ayo main judi https://tokopedia.com/x', GROUP_MEMBER);
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), false);

  // Member biasa: filterkata.
  item = makeMember('ayo main judi');
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id), 'pesan filterkata dihapus');
  assert.match(textsSince(0), /filterkata/i);
  groupStore.resetWarn(GROUP_JID, '628900000004@s.whatsapp.net');

  // Link di luar whitelist.
  item = makeMember('beli di https://tokopedia.com/x');
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id), 'link asing dihapus');
  assert.match(textsSince(0), /whitelist|tidak diizinkan/i);
  groupStore.resetWarn(GROUP_JID, '628900000004@s.whatsapp.net');

  // Link yang diizinkan.
  item = makeMember('tonton https://youtube.com/watch?v=1');
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), false);

  // Antivirtex.
  item = makeMember('a'.repeat(4100));
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id), 'pesan besar dihapus');
  assert.match(textsSince(0), /antivirtex/i);
  groupStore.resetWarn(GROUP_JID, '628900000004@s.whatsapp.net');

  assert.equal(groupSecurity.findDisallowedLink('cek youtube.com/video', ['youtube.com']), null);
  assert.equal(groupSecurity.findDisallowedLink('cek https://contoh.com', ['youtube.com']).host, 'contoh.com');
  assert.equal(groupSecurity.normalizeDomain('https://www.Contoh.com/path?x=1'), 'contoh.com');
});

await test('groupSecurity: activity, listinaktif, rekapgrup, kickinaktif', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!antivirtex off', message: adminCtx.message });

  // Member aktif mengirim 2 pesan.
  for (let i = 0; i < 2; i += 1) {
    const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
    const text = `halo ${i}`;
    assert.equal(await plugins.groupSecurity.onMessage(memberCtx, { text, message: memberCtx.message }), false);
  }
  const activity = groupStore.getGroupSettings(GROUP_JID).activity;
  const today = Object.values(activity)[0];
  assert.equal(today['628900000002'], 2);

  // Member kedua tidak pernah bicara.
  const idleJid = '628900000005@s.whatsapp.net';
  const baseParticipants = adminCtx.participants;
  baseParticipants.push({ id: idleJid, jid: idleJid, admin: null });
  const adminCtx2 = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  adminCtx2.participants = baseParticipants;
  adminCtx2.groupMetadata.participants = baseParticipants;

  sent.length = 0;
  await plugins.groupSecurity.onMessage(adminCtx2, { text: '!listinaktif 7', message: adminCtx2.message });
  assert.match(lastBody(), /Member Tidak Aktif/);
  assert.match(lastBody(), /@628900000005/);

  sent.length = 0;
  await plugins.groupSecurity.onMessage(adminCtx2, { text: '!rekapgrup 7', message: adminCtx2.message });
  assert.match(lastBody(), /Rekap Grup 7 Hari/);
  assert.match(lastBody(), /Total pesan: \*2\*/);
  assert.match(lastBody(), /@628900000002/);

  const before = groupCalls.length;
  const originalUpdate = sock.groupParticipantsUpdate;
  sock.groupParticipantsUpdate = async (jid, ids, action) => {
    groupCalls.push([jid, ids, action]);
    return ids.map(() => ({ status: 200 }));
  };
  try {
    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx2, { text: '!kickinaktif 7', message: adminCtx2.message });
    assert.match(lastBody(), /Akan mengeluarkan \*1\*/);
    assert.equal(groupCalls.length, before, 'tanpa confirm tidak boleh kick');

    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx2, { text: '!kickinaktif 7 confirm', message: adminCtx2.message });
    assert.match(lastBody(), /1\* dari 1/);
    assert.ok(groupCalls.length > before, 'kick dipanggil setelah confirm');
    const call = groupCalls[groupCalls.length - 1];
    assert.equal(call[0], GROUP_JID);
    assert.deepEqual(call[1], [idleJid]);
    assert.equal(call[2], 'remove');
  } finally {
    sock.groupParticipantsUpdate = originalUpdate;
  }
});

await test('groupSecurity: captcha add, wrong answer, correct answer, expired sweep', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  groupSecurity.resetJoinWindows();
  const newJid = '628900000006@s.whatsapp.net';
  const botId = '628900000003@s.whatsapp.net';
  const calls = [];
  const testSock = {
    user: { id: botId },
    sendMessage: async (to, payload) => {
      sent.push({ to, payload });
      return {};
    },
    groupMetadata: async () => ({
      participants: [
        { id: GROUP_ADMIN, jid: GROUP_ADMIN, admin: 'admin' },
        { id: botId, jid: botId, admin: 'admin' },
        { id: newJid, jid: newJid, admin: null }
      ]
    }),
    groupParticipantsUpdate: async (jid, ids, action) => {
      calls.push([jid, ids, action]);
      return ids.map(() => ({ status: 200 }));
    }
  };

  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!captcha on', message: adminCtx.message });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!captcha timeout 60', message: adminCtx.message });

  sent.length = 0;
  await plugins.groupSecurity.onGroupParticipants({
    sock: testSock,
    logger,
    groupJid: GROUP_JID,
    action: 'add',
    participants: [{ id: newJid, jid: newJid, admin: null }],
    groupMetadata: { participants: [{ id: botId, jid: botId, admin: 'admin' }] }
  });
  assert.ok(sent.some((entry) => /selesaikan captcha/i.test(String(entry.payload?.text || ''))));
  let pending = groupStore.getGroupSettings(GROUP_JID).captchaPending['628900000006'];
  assert.ok(pending && pending.answer, 'captcha tersimpan');
  const answer = pending.answer;

  // Jawaban salah.
  const memberCtx = makeGroupCtx({ sender: newJid });
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(memberCtx, { text: '999', message: memberCtx.message }), true);
  assert.match(lastBody(), /Jawaban salah/);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).captchaPending['628900000006'].attempts, 1);

  // Jawaban benar.
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(memberCtx, { text: answer, message: memberCtx.message }), true);
  assert.match(lastBody(), /Captcha benar/);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).captchaPending['628900000006'], undefined);

  // Kedaluwarsa: sweep kick member.
  await plugins.groupSecurity.onGroupParticipants({
    sock: testSock,
    logger,
    groupJid: GROUP_JID,
    action: 'add',
    participants: [{ id: newJid, jid: newJid, admin: null }],
    groupMetadata: { participants: [{ id: botId, jid: botId, admin: 'admin' }] }
  });
  const removed = await groupSecurity.sweepExpiredCaptchas(testSock, { logger, now: Date.now() + 10 * 60_000 });
  assert.ok(removed >= 1);
  assert.ok(calls.some((call) => call[1].includes(newJid) && call[2] === 'remove'), 'captcha kedaluwarsa dikick');
  assert.equal(groupStore.getGroupSettings(GROUP_JID).captchaPending['628900000006'], undefined);
});

await test('groupSecurity: antiraid closes group on join wave', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  groupSecurity.resetJoinWindows();
  plugins.groupSecurity && (await import('../src/plugins/groupSecurity.js')).resetRaidAlerts();
  const botId = '628900000003@s.whatsapp.net';
  const actions = [];
  const testSock = {
    user: { id: botId },
    sendMessage: async (to, payload) => {
      sent.push({ to, payload });
      return {};
    },
    groupSettingUpdate: async (jid, action) => {
      actions.push([jid, action]);
    }
  };
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!antiraid set 2 60', message: adminCtx.message });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!antiraid on', message: adminCtx.message });

  const event = (id) => ({
    sock: testSock,
    logger,
    groupJid: GROUP_JID,
    action: 'add',
    participants: [{ id, jid: id, admin: null }],
    groupMetadata: { participants: [{ id: botId, jid: botId, admin: 'admin' }] }
  });
  sent.length = 0;
  await plugins.groupSecurity.onGroupParticipants(event('628900000007@s.whatsapp.net'));
  assert.equal(actions.length, 0);
  await plugins.groupSecurity.onGroupParticipants(event('628900000008@s.whatsapp.net'));
  assert.deepEqual(actions, [[GROUP_JID, 'announcement']]);
  assert.match(textsSince(0), /Antiraid aktif/);
});

await test('groupSecurity: temagc and jadwalgc', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  const descCalls = [];
  const originalUpdate = sock.groupUpdateDescription;
  sock.groupUpdateDescription = async (jid, text) => {
    descCalls.push([jid, text]);
  };
  try {
    const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx, { text: '!temagc set Belajar bareng setiap hari', message: adminCtx.message });
    assert.match(lastBody(), /diperbarui/i);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).theme.description, 'Belajar bareng setiap hari');
    assert.deepEqual(descCalls[0], [GROUP_JID, 'Belajar bareng setiap hari']);

    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx, { text: '!temagc reset', message: adminCtx.message });
    assert.match(lastBody(), /dikembalikan/i);
    assert.equal(descCalls[1][1], 'Deskripsi grup');

    // jadwalgc: set lalu off.
    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx, { text: '!jadwalgc set open 07:00', message: adminCtx.message });
    assert.match(lastBody(), /07:00 WIB/);
    const settings = groupStore.getGroupSettings(GROUP_JID);
    assert.equal(settings.gcSchedule.enabled, true);
    assert.equal(settings.gcSchedule.openAt, '07:00');
    assert.ok(groupSecurity.pendingScheduleCount() >= 1);

    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx, { text: '!jadwalgc off', message: adminCtx.message });
    assert.match(lastBody(), /dinonaktifkan/i);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcSchedule.enabled, false);

    // Waktu jadwal dihitung dalam WIB (UTC+7).
    const now = Date.UTC(2026, 0, 1, 1, 0, 0); // 08:00 WIB
    const next = groupSecurity.nextScheduleTime(
      { enabled: true, openAt: '07:00', closeAt: '' },
      now
    );
    assert.equal(next.action, 'open');
    assert.equal(next.at, Date.UTC(2026, 0, 2, 0, 0, 0));
    assert.equal(groupSecurity.normalizeClock('7:05'), '07:05');
    assert.equal(groupSecurity.normalizeClock('25:00'), '');
  } finally {
    sock.groupUpdateDescription = originalUpdate;
    db.deleteGroup(GROUP_JID);
    groupStore.clearGroupCache();
  }
});

console.log('\n▶ Sticker, Vamx, hiburan, owner tools, sewa');

function makeToolCtx(jid = '628900000100@s.whatsapp.net') {
  const ctx = makeCtx(jid);
  ctx.reply = async (text, options = {}) => {
    sent.push({ to: jid, payload: { text, ...options } });
  };
  return ctx;
}

await test('sticker: image -> webp, swm exif, toimg, tovideo, error jelas', async () => {
  const png = renderQrPng('sticker test', { width: 256 });
  const jid = '628900000101@s.whatsapp.net';
  const ctx = makeToolCtx(jid);
  ctx.downloadMedia = async () => png;
  ctx.message = {
    key: { remoteJid: jid, id: 'STK-1' },
    message: { imageMessage: { mimetype: 'image/png' } }
  };

  sent.length = 0;
  assert.equal(await plugins.sticker.onMessage(ctx, { text: '!sticker', message: ctx.message }), true);
  const stickerEntry = sent.find((entry) => Buffer.isBuffer(entry.payload?.sticker));
  assert.ok(stickerEntry, 'sticker WebP harus dikirim');
  const webp = stickerEntry.payload.sticker;
  assert.equal(stickerLib.isWebp(webp), true);
  assert.ok(webp.length < stickerLib.MAX_STICKER_BYTES);

  // swm dengan watermark.
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!swm Pack Ku | Author Ku', message: ctx.message });
  const swm = sent.find((entry) => Buffer.isBuffer(entry.payload?.sticker))?.payload.sticker;
  assert.ok(swm && swm.includes(Buffer.from('EXIF')));
  assert.ok(swm.includes(Buffer.from('Author Ku')));

  // toimg: sticker -> PNG.
  ctx.downloadMedia = async () => webp;
  ctx.message = { key: { remoteJid: jid, id: 'STK-2' }, message: { stickerMessage: { mimetype: 'image/webp' } } };
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!toimg', message: ctx.message });
  const img = sent.find((entry) => Buffer.isBuffer(entry.payload?.image))?.payload.image;
  assert.ok(img, 'gambar PNG harus dikirim');
  assert.equal(img.subarray(0, 4).toString('hex'), '89504e47');

  // tovideo: sticker -> MP4.
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!tovideo', message: ctx.message });
  const video = sent.find((entry) => Buffer.isBuffer(entry.payload?.video))?.payload.video;
  assert.ok(video, 'video MP4 harus dikirim');
  assert.equal(video.subarray(4, 8).toString('ascii'), 'ftyp');

  // Tanpa media dan format salah.
  ctx.message = { key: { remoteJid: jid, id: 'STK-3' }, message: { conversation: '!toimg' } };
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!toimg', message: ctx.message });
  assert.match(lastBody(), /Kirim media|Reply stiker/i);

  ctx.message = { key: { remoteJid: jid, id: 'STK-4' }, message: { imageMessage: { mimetype: 'text/plain' } } };
  ctx.downloadMedia = async () => Buffer.from('bukan gambar');
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!sticker', message: ctx.message });
  assert.match(lastBody(), /tidak didukung/i);
});

await test('vamx: ai, play, tiktok memakai helper VamxAPI dengan fetch tiruan', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = config.APIkey.vamx;
  config.APIkey.vamx = 'test_vamx_key';
  vamxModule.resetVamxCooldown();
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.hostname === 'vamxapi.my.id') {
      if (url.searchParams.get('apikey') !== 'test_vamx_key') {
        return json(401, { status: false, message: 'API key salah' });
      }
      if (url.pathname === '/api/v1/ai/llama') {
        return json(200, { status: true, result: { message: 'Halo dari AI' } });
      }
      if (url.pathname === '/api/v1/search/youtube') {
        return json(200, {
          status: true,
          result: { items: [{ title: 'Lagu Tes', url: 'https://youtu.be/x', author: { name: 'Penyanyi' }, duration: '3:00', thumbnail: '' }] }
        });
      }
      if (url.pathname === '/api/v1/download/youtube') {
        return json(200, { status: true, result: { audios: [{ url: 'https://cdn.test/a.mp3' }] } });
      }
      if (url.pathname === '/api/v1/download/tiktok') {
        return json(200, {
          status: true,
          result: { type: 'video', title: 'TikTok Tes', author: 'Kreator', downloads: { video: 'https://cdn.test/v.mp4' } }
        });
      }
      return json(200, { status: true, result: {} });
    }
    if (url.hostname === 'cdn.test') {
      return new Response(new Uint8Array([1, 2, 3, 4, 5, 6]), { status: 200 });
    }
    throw new Error(`URL tidak diharapkan: ${input}`);
  };

  try {
    const jid = '628900000102@s.whatsapp.net';
    const ctx = makeToolCtx(jid);

    sent.length = 0;
    assert.equal(await plugins.vamx.onMessage(ctx, { text: '!ai halo apa kabar', message: ctx.message }), true);
    assert.match(lastBody(), /Halo dari AI/);

    sent.length = 0;
    await plugins.vamx.onMessage(ctx, { text: '.play Lagu Tes', message: ctx.message });
    assert.ok(sent.some((entry) => Buffer.isBuffer(entry.payload?.audio)), 'audio harus dikirim');
    assert.match(textsSince(0), /Lagu Tes/);

    // Cooldown mencegah spam.
    sent.length = 0;
    await plugins.vamx.onMessage(ctx, { text: '.play Lagu Tes', message: ctx.message });
    assert.match(lastBody(), /Tunggu sebentar/);
    vamxModule.resetVamxCooldown();

    sent.length = 0;
    await plugins.vamx.onMessage(ctx, { text: '!tiktok https://contoh.com/x', message: ctx.message });
    assert.match(lastBody(), /link TikTok yang valid/i);
    vamxModule.resetVamxCooldown();

    sent.length = 0;
    await plugins.vamx.onMessage(ctx, { text: '!tiktok https://www.tiktok.com/@a/video/1', message: ctx.message });
    assert.ok(sent.some((entry) => Buffer.isBuffer(entry.payload?.video)), 'video TikTok harus dikirim');
    assert.match(textsSince(0), /TikTok Tes/);

    // API key tidak boleh muncul di pesan.
    vamxModule.resetVamxCooldown();
    config.APIkey.vamx = 'salah_key';
    sent.length = 0;
    await plugins.vamx.onMessage(ctx, { text: '!ai tes', message: ctx.message });
    assert.ok(!textsSince(0).includes('salah_key'));
  } finally {
    globalThis.fetch = originalFetch;
    config.APIkey.vamx = originalKey;
    vamxModule.resetVamxCooldown();
  }
});

await test('entertainment: semua perintah lokal berjalan dan kuis bisa dijawab', async () => {
  entertainmentModule.resetEntertainmentState();
  const jid = '628900000103@s.whatsapp.net';
  const ctx = makeToolCtx(jid);
  const run = async (text, jid2 = jid) => {
    const c = makeToolCtx(jid2);
    sent.length = 0;
    const handled = await plugins.entertainment.onMessage(c, { text, message: c.message });
    return { handled, body: lastBody() };
  };
  assert.equal((await run('!kerangajaib apa kabar')).handled, true);
  assert.match((await run('!cekjodoh Andi & Sinta')).body, /Cek Jodoh/);
  assert.match((await run('!cekhodam Budi')).body, /Hodam/);
  assert.match((await run('!ramalan karir')).body, /Ramalan karir/);
  assert.match((await run('!kapal Ani & Budi')).body, /Kapal\/Ship/);
  assert.match((await run('!quotes')).body, /./);
  assert.match((await run('!gombalan')).body, /./);
  const suit = await run('!suit batu');
  assert.match(suit.body, /Kamu: \*batu\*/);
  assert.match((await run('!suit salah', '628900000107@s.whatsapp.net')).body, /batu\|gunting\|kertas/);

  // Tebak-tebakan: jawaban benar.
  const jid2 = '628900000104@s.whatsapp.net';
  const quiz = await run('!tebak-tebakan', jid2);
  assert.match(quiz.body, /TEBAK-TEBAKAN/);
  const question = quiz.body.split('\n\n')[1];
  const item = entertainmentLib.TEBAK_LIST.find((entry) => entry.q === question);
  assert.ok(item, 'soal harus dari data lokal');
  const answer = await run(item.a, jid2);
  assert.match(answer.body, /Benar/);

  // Kuis: salah 2 kali membuka jawaban.
  const jid3 = '628900000105@s.whatsapp.net';
  await run('!kuis', jid3);
  assert.match((await run('salah', jid3)).body, /Salah/);
  assert.match((await run('salah lagi', jid3)).body, /Jawabannya/);
  assert.equal(entertainmentLib.shipPercent('Ani', 'Budi'), entertainmentLib.shipPercent('Budi', 'Ani'));
  entertainmentModule.resetEntertainmentState();
});

await test('owner tools: carifitur, autobio, autoread, autotyping, anticall, backup', async () => {
  const ownerCtx = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const otherCtx = makeCtx('628900000106@s.whatsapp.net');
  const run = async (ctx, text) => {
    sent.length = 0;
    const handled = await plugins.ownerTools.onMessage(ctx, { text, message: ctx.message });
    return { handled, body: lastBody() };
  };

  assert.match((await run(ownerCtx, '!carifitur sticker')).body, /sticker/);
  assert.match((await run(ownerCtx, '!carifitur zzzzz')).body, /Tidak ada fitur/);
  assert.match((await run(otherCtx, '!carifitur sticker')).body, /khusus owner/);

  assert.match((await run(ownerCtx, '!autoread off')).body, /dinonaktifkan/);
  assert.equal(botSettingsModule.getAutoRead(), false);
  assert.match((await run(ownerCtx, '!autoread on')).body, /diaktifkan/);
  assert.equal(botSettingsModule.getAutoRead(), true);

  assert.match((await run(ownerCtx, '!autotyping on')).body, /diaktifkan/);
  assert.equal(botSettingsModule.getAutoTyping(), true);
  await run(ownerCtx, '!autotyping off');
  assert.equal(botSettingsModule.getAutoTyping(), false);

  assert.match((await run(ownerCtx, '!anticall on')).body, /diaktifkan/);
  assert.equal(botSettingsModule.getAntiCall(), true);
  await run(ownerCtx, '!anticall off');
  assert.equal(botSettingsModule.getAntiCall(), false);

  const bioUpdates = [];
  const oldSock = ownerCtx.sock;
  ownerCtx.sock = { ...sock, updateProfileStatus: async (text) => bioUpdates.push(text) };
  try {
    assert.match((await run(ownerCtx, '!autobio Halo dari bot')).body, /Bio otomatis aktif/);
    assert.deepEqual(bioUpdates, ['Halo dari bot']);
    assert.equal(botSettingsModule.getAutoBio().enabled, true);
    assert.equal(botSettingsModule.getAutoBio().text, 'Halo dari bot');
    assert.match((await run(ownerCtx, '!autobio off')).body, /dinonaktifkan/);
    assert.equal(botSettingsModule.getAutoBio().enabled, false);
  } finally {
    ownerCtx.sock = oldSock;
  }

  const oldBackupDir = process.env.BACKUP_DIR;
  const backupDir = 'data/smoke-backups';
  process.env.BACKUP_DIR = backupDir;
  try {
    fs.rmSync(backupDir, { recursive: true, force: true });
    const res = await run(ownerCtx, '!backup');
    assert.match(res.body, /Backup berhasil/);
    const files = backupLib.listBackups();
    assert.equal(files.length, 1);
    assert.ok(fs.existsSync(files[0].name ? `${backupDir}/${files[0].name}` : ''));
  } finally {
    fs.rmSync(backupDir, { recursive: true, force: true });
    if (oldBackupDir === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = oldBackupDir;
  }
});

await test('rental: donatur, sewa, pengingat habis, owner-only', async () => {
  const ownerJid = '6281234567890@s.whatsapp.net';
  const groupJid = '1203630000099@g.us';
  const ownerCtx = makeGroupCtx({ sender: ownerJid, admin: true });
  ownerCtx.isOwner = true;
  ownerCtx.jid = groupJid;
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.jid = groupJid;
  memberCtx.isOwner = false;
  const run = async (ctx, text) => {
    sent.length = 0;
    const handled = await plugins.rental.onMessage(ctx, { text, message: ctx.message });
    return { handled, body: lastBody() };
  };

  // Donatur: owner add, publik list, owner del.
  assert.match((await run(ownerCtx, '!donatur add Budi | 50000')).body, /disimpan/);
  assert.ok(db.listDonors().some((item) => item.id === 'budi' && item.amount === 50000));
  assert.match((await run(memberCtx, '!listdonatur')).body, /Budi/);
  assert.match((await run(memberCtx, '!donatur')).body, /Jumlah donatur: \*1\*/);
  assert.match((await run(memberCtx, '!donatur add Joko | 1000')).body, /khusus owner/);
  assert.match((await run(ownerCtx, '!donatur del budi')).body, /dihapus/);
  assert.equal(db.listDonors().length, 0);
  assert.match((await run(memberCtx, '!sewabot')).body, /Sewa Bot/);

  // Sewa: tambah, list, hapus.
  assert.match((await run(ownerCtx, '!addsewa 30d Grup Tes')).body, /Sewa .* disimpan/);
  const rental = db.getRental(groupJid);
  assert.ok(rental && rental.expiresAt > Date.now());
  assert.equal(rental.name, 'Grup Tes');
  assert.match((await run(ownerCtx, '!listsewa')).body, /Grup Tes/);
  assert.match((await run(memberCtx, '!addsewa 30d')).body, /khusus owner/);
  assert.match((await run(ownerCtx, '!addsewa salah')).body, /Durasi tidak valid/);
  assert.match((await run(ownerCtx, '!delsewa')).body, /dihapus/);
  assert.equal(db.getRental(groupJid), null);

  // Pengingat: akan berakhir lalu sudah berakhir.
  const fakeSent = [];
  const fakeSock = {
    sendMessage: async (to, payload) => {
      fakeSent.push({ to, payload });
      return {};
    }
  };
  db.setRental(groupJid, {
    groupJid,
    name: 'Grup Tes',
    expiresAt: Date.now() + 2 * 3_600_000,
    remindedAt: 0,
    expiredNotified: false
  });
  const reminded = await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
  assert.equal(reminded, 1);
  assert.ok(fakeSent.some((entry) => /akan berakhir/.test(entry.payload.text)));
  assert.equal(await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() }), 0);

  fakeSent.length = 0;
  db.setRental(groupJid, { expiresAt: Date.now() - 1000, expiredNotified: false });
  const expired = await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
  assert.equal(expired, 1);
  assert.ok(fakeSent.some((entry) => /sudah berakhir/.test(entry.payload.text)));
  assert.equal(await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() }), 0);

  db.removeRental(groupJid);
  rentalModule.resetRentalState();
});

await test('antiban: antrean, jeda acak, batas global/user/chat, pesan tidak dibuang', async () => {
  let clock = 0;
  const sleeps = [];
  const sleep = async (ms) => {
    sleeps.push(ms);
    clock += ms;
  };
  const options = {
    enabled: true,
    minDelayMs: 1000,
    maxDelayMs: 2000,
    perMinute: 20,
    perUserPerMinute: 2,
    perChatPerMinute: 2
  };
  const queue = createAntibanQueue({ getOptions: () => options, now: () => clock, sleep, random: () => 0.5 });
  const user = '628999999001@s.whatsapp.net';
  const group = '1203630000200@g.us';
  const sent = [];

  // Pesan pertama langsung, pesan berikutnya di chat sama kena jeda acak.
  await queue.enqueue(user, async () => sent.push({ jid: user, at: clock }));
  await queue.enqueue(user, async () => sent.push({ jid: user, at: clock }));
  assert.equal(sent[0].at, 0);
  assert.equal(sent[1].at, 1500);
  assert.deepEqual(sleeps, [1500]);

  // Batas per user (2/menit): pesan ketiga menunggu, lalu tetap terkirim.
  await queue.enqueue(user, async () => sent.push({ jid: user, at: clock }));
  assert.equal(sent.length, 3);
  assert.ok(clock >= 60000);
  assert.ok(sleeps.some((ms) => ms >= 57000));

  // Chat grup punya antrean dan batas sendiri.
  await queue.enqueue(group, async () => sent.push({ jid: group, at: clock }));
  const groupFirst = sent[sent.length - 1].at;
  await queue.enqueue(group, async () => sent.push({ jid: group, at: clock }));
  assert.equal(sent[sent.length - 1].at, groupFirst + 1500);

  // Antrean berurutan untuk chat yang sama walau dipanggil bersamaan.
  const order = [];
  const first = queue.enqueue(group, async () => order.push('a'));
  const second = queue.enqueue(group, async () => order.push('b'));
  await Promise.all([first, second]);
  assert.deepEqual(order, ['a', 'b']);

  // Batas global: semua chat terkena.
  let globalClock = 0;
  const globalSleeps = [];
  const globalOptions = { ...options, minDelayMs: 0, maxDelayMs: 0, perMinute: 2, perUserPerMinute: 0, perChatPerMinute: 0 };
  const globalQueue = createAntibanQueue({
    getOptions: () => globalOptions,
    now: () => globalClock,
    sleep: async (ms) => {
      globalSleeps.push(ms);
      globalClock += ms;
    }
  });
  await globalQueue.enqueue('628999999002@s.whatsapp.net', async () => {});
  await globalQueue.enqueue('628999999003@s.whatsapp.net', async () => {});
  await globalQueue.enqueue('628999999004@s.whatsapp.net', async () => {});
  assert.ok(globalClock >= 60000);
  assert.ok(globalSleeps.some((ms) => ms >= 60000));

  // Pesan kritis (order/pembayaran) dikirim langsung walau batas penuh.
  const criticalAt = clock;
  let criticalSent = false;
  await queue.enqueue(user, async () => { criticalSent = true; }, { immediate: true });
  assert.equal(criticalSent, true);
  assert.equal(clock, criticalAt);

  // Saat antiban mati, pesan langsung dikirim tanpa jeda dan tanpa batas.
  globalOptions.enabled = false;
  const before = globalClock;
  const sleepCount = globalSleeps.length;
  await globalQueue.enqueue('628999999002@s.whatsapp.net', async () => {});
  assert.equal(globalClock, before);
  assert.equal(globalSleeps.length, sleepCount);
});

await test('sewa: paket, mode sewa, keluar otomatis', async () => {
  const ownerJid = '6281234567890@s.whatsapp.net';
  const groupJid = '1203630000201@g.us';
  const otherJid = '1203630000202@g.us';
  const ownerCtx = makeGroupCtx({ sender: ownerJid, admin: true });
  ownerCtx.isOwner = true;
  ownerCtx.jid = groupJid;
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.jid = groupJid;
  memberCtx.isOwner = false;
  const run = async (ctx, text) => {
    sent.length = 0;
    const handled = await plugins.rental.onMessage(ctx, { text, message: ctx.message });
    return { handled, body: lastBody() };
  };

  // Info paket.
  const info = await run(memberCtx, '!sewabot');
  assert.match(info.body, /Paket Sewa/);
  assert.match(info.body, /Permanen/);
  assert.match(info.body, /10\.000/);

  // Tambah sewa memakai nama paket.
  assert.match((await run(ownerCtx, '!addsewa bulanan Grup Paket')).body, /Paket: \*30 Hari\*/);
  const rental = db.getRental(groupJid);
  assert.equal(rental.plan, 'bulanan');
  assert.equal(rental.price, 10000);
  assert.ok(rental.expiresAt > Date.now() + 29 * 86_400_000);
  assert.equal(rentalService.isRentalActive(groupJid), true);
  assert.equal(rentalService.isRentalActive(otherJid), false);

  // Mode sewa: owner-only, bisa on/off.
  assert.match((await run(memberCtx, '!sewamode on')).body, /khusus owner/);
  assert.match((await run(ownerCtx, '!sewamode on')).body, /Mode Sewa ON/);
  assert.equal(rentalService.isSewaModeEnabled(), true);
  assert.match((await run(ownerCtx, '!sewamode')).body, /Mode Sewa\*: ✅ ON/);
  assert.match((await run(ownerCtx, '!sewamode off')).body, /Mode Sewa OFF/);
  assert.equal(rentalService.isSewaModeEnabled(), false);

  // Keluar otomatis saat sewa habis, hanya sekali.
  const originalAuto = config.rental.autoLeave;
  try {
    config.rental.autoLeave = true;
    const left = [];
    const fakeSock = {
      sendMessage: async () => ({}),
      groupLeave: async (jid) => left.push(jid)
    };
    db.setRental(groupJid, { expiresAt: Date.now() - 1000, expiredNotified: false, leftAt: 0 });
    await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
    assert.deepEqual(left, [groupJid]);
    assert.ok(db.getRental(groupJid).leftAt > 0);
    await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
    assert.deepEqual(left, [groupJid]);
  } finally {
    config.rental.autoLeave = originalAuto;
    db.removeRental(groupJid);
    rentalModule.resetRentalState();
  }
});

await test('fitur nonaktif: semua plugin baru tidak diproses', async () => {
  const flags = ['sticker', 'vamx', 'entertainment', 'rental', 'ownerTools', 'tools', 'groupSecurity'];
  const original = Object.fromEntries(flags.map((flag) => [flag, config.features[flag]]));
  const jid = '628900000108@s.whatsapp.net';
  let downloads = 0;
  let fetches = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches += 1;
    throw new Error('fetch tidak boleh dipanggil saat fitur nonaktif');
  };
  try {
    for (const flag of flags) config.features[flag] = false;

    const stickerCtx = makeToolCtx(jid);
    stickerCtx.downloadMedia = async () => {
      downloads += 1;
      return Buffer.from('x');
    };
    stickerCtx.message = {
      key: { remoteJid: jid, id: 'OFF-1' },
      message: { imageMessage: { mimetype: 'image/png' } }
    };
    const vamxCtx = makeToolCtx(jid);
    const entertainmentCtx = makeToolCtx(jid);
    const rentalCtx = makeToolCtx(jid);
    const ownerToolsCtx = makeCtx('6281234567890@s.whatsapp.net');
    ownerToolsCtx.reply = async (text) => sent.push({ to: ownerToolsCtx.jid, payload: { text } });
    const toolsCtx = makeToolCtx(jid);
    const groupSecurityCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });

    const cases = [
      ['sticker', stickerCtx, '!sticker'],
      ['sticker', stickerCtx, '!swm Pack | Author'],
      ['vamx', vamxCtx, '!ai halo'],
      ['vamx', vamxCtx, '!play Lagu'],
      ['vamx', vamxCtx, '!tiktok https://www.tiktok.com/@a/video/1'],
      ['entertainment', entertainmentCtx, '!quotes'],
      ['entertainment', entertainmentCtx, '!kerangajaib apa kabar'],
      ['entertainment', entertainmentCtx, '!kuis'],
      ['rental', rentalCtx, '!donatur'],
      ['rental', rentalCtx, '!sewabot'],
      ['rental', rentalCtx, '!listsewa'],
      ['rental', rentalCtx, '!sewamode on'],
      ['ownerTools', ownerToolsCtx, '!mode'],
      ['ownerTools', ownerToolsCtx, '!errorlog'],
      ['tools', toolsCtx, '!calc 1+1'],
      ['tools', toolsCtx, '!qrcode halo'],
      ['groupSecurity', groupSecurityCtx, '!antivirtex on'],
      ['groupSecurity', groupSecurityCtx, '!listinaktif'],
      ['groupSecurity', groupSecurityCtx, '!rekapgrup']
    ];
    for (const [name, ctx, text] of cases) {
      sent.length = 0;
      assert.equal(
        await plugins[name].onMessage(ctx, { text, message: ctx.message }),
        false,
        `${name} harus mengabaikan ${text} saat nonaktif`
      );
      assert.equal(sent.length, 0, `${name} tidak boleh membalas saat nonaktif`);
    }
    assert.equal(downloads, 0, 'media tidak boleh diunduh saat sticker nonaktif');
    assert.equal(fetches, 0, 'API Vamx tidak boleh dipanggil saat vamx nonaktif');

    // Rental nonaktif: pengingat tidak dikirim.
    db.setRental('1203630000100@g.us', { groupJid: '1203630000100@g.us', name: 'Nonaktif', expiresAt: Date.now() + 1000 });
    const disabledSent = [];
    const fakeSock = { sendMessage: async (to, payload) => disabledSent.push({ to, payload }) };
    const reminded = await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
    assert.equal(reminded, 0);
    assert.equal(disabledSent.length, 0);
    db.removeRental('1203630000100@g.us');
  } finally {
    globalThis.fetch = originalFetch;
    for (const flag of flags) config.features[flag] = original[flag];
  }
});

// ---------- Jadibot: skenario wajib 1-10 ----------
console.log('\n▶ Jadibot');
const { createJadibotManager } = await import('../src/services/jadibot/manager.js');
const jbPayment = await import('../src/services/jadibot/payment.js');
const jbStore = await import('../src/services/jadibot/store.js');
const jbRuntime = await import('../src/services/jadibot/runtime.js');
const { createSessionStore } = await import('../src/services/jadibot/sessionStore.js');
const { handleInstanceCommand } = await import('../src/services/jadibot/instanceHandler.js');
const jbPlugin = (await import('../src/plugins/jadibot.js')).default;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const JB_DIR = 'data/smoke-jadibot';
const JB_LOGS = `${JB_DIR}/logs`;
const JB_SESSIONS = `${JB_DIR}/sessions`;
fs.rmSync(JB_DIR, { recursive: true, force: true });
const jbStorePersist = createSessionStore({ baseDir: JB_SESSIONS, keyFile: `${JB_DIR}/jadibot.key`, secret: 'smoke-jb-secret', graceDays: 3 });
const jbMainSent = [];
const jbMainSock = {
  sendMessage: async (jid, content, options) => {
    jbMainSent.push({ jid, content, options });
    return {};
  }
};
const JB_TEST_GATEWAY_KEY = 'inst_live_SMOKEKEY1234';
// API key gateway wajib untuk order otomatis. Helper ini memasang gateway tes
// pada nomor bot target (record dibuat PENDING bila belum ada).
async function ensureJbGateway(number) {
  if (!db.getJbInstance(number)) {
    db.setJbInstance(number, { key: number, number, status: 'PENDING' });
  }
  const saved = await jbPayment.testAndSaveInstanceGateway({
    number,
    provider: 'sekalipay',
    baseUrl: 'https://gw-smoke.test/api',
    apiKey: JB_TEST_GATEWAY_KEY
  });
  if (!saved.ok) throw new Error(`gagal memasang gateway tes untuk ${number}: ${saved.error}`);
  return saved;
}

function makeFakeJbFactory() {
  const created = [];
  const factory = async ({ number, sessionDir }) => {
    const handlers = {};
    const sock = {
      number,
      sessionDir,
      sent: [],
      closed: false,
      pairingRequests: 0,
      pairingCode: 'ABCD1234',
      async sendMessage(jid, content, options) {
        sock.sent.push({ jid, content, options });
        return {};
      },
      async requestPairingCode() {
        sock.pairingRequests += 1;
        return sock.pairingCode;
      },
      async close() {
        sock.closed = true;
      },
      on(event, handler) {
        if (!handlers[event]) handlers[event] = [];
        handlers[event].push(handler);
      },
      emit(event, payload) {
        for (const handler of handlers[event] || []) handler(payload);
      }
    };
    created.push(sock);
    return sock;
  };
  return { factory, created };
}

function newJbManager({ now = () => Date.now(), store = jbStorePersist } = {}) {
  const fake = makeFakeJbFactory();
  const manager = createJadibotManager({
    createSocket: fake.factory,
    sessionStore: store,
    getUserSock: () => jbMainSock,
    logDir: JB_LOGS,
    reconnectDelayMs: 10,
    now
  });
  return { manager, fake };
}

async function pairAndOpen(manager, fake, number, { withFile = false, chooseTrial = true } = {}) {
  const ownerJid = `${number}@s.whatsapp.net`;
  const started = await manager.startPairing({ userJid: ownerJid, number });
  assert.equal(started.ok, true, `startPairing ${number}: ${started.error || ''}`);
  const sock = fake.created[fake.created.length - 1];
  sock.emit('qr', 'qr-pairing');
  await sleep(10);
  if (withFile) {
    fs.mkdirSync(jbStorePersist.sessionDir(number), { recursive: true });
    fs.writeFileSync(`${jbStorePersist.sessionDir(number)}/creds.json`, '{"encrypted":true}');
  }
  sock.emit('open');
  await sleep(10);
  if (chooseTrial) {
    const trial = await manager.startTrial({ ownerJid, number });
    assert.equal(trial.ok, true, `startTrial ${number}: ${trial.error || ''}`);
    await sleep(10);
  }
  return sock;
}

const JB_ORIGINAL = {
  pairingCodeTtlMs: config.jadibot.pairingCodeTtlMs,
  maxPairingAttempts: config.jadibot.maxPairingAttempts,
  pairingCooldownMs: config.jadibot.pairingCooldownMs,
  qrRefreshMs: config.jadibot.qrRefreshMs,
  qrTimeoutMs: config.jadibot.qrTimeoutMs
};
const jbOriginalRuntime = jbRuntime.getJadibotRuntime();

await test('jadibot 1: pairing code, refresh kedaluwarsa, 5x gagal cooldown, sukses kirim konfirmasi', async () => {
  config.jadibot.pairingCodeTtlMs = 25;
  config.jadibot.maxPairingAttempts = 5;
  config.jadibot.pairingCooldownMs = 500;
  const { manager, fake } = newJbManager();
  const ownerJid = '6287700000201@s.whatsapp.net';
  jbMainSent.length = 0;
  assert.equal((await manager.startPairing({ userJid: ownerJid, number: '6287700000201' })).ok, true);
  const sock = fake.created[0];
  sock.emit('qr', 'qr-1');
  await sleep(15);
  assert.ok(sock.pairingRequests >= 1, 'kode pairing diminta');
  assert.ok(jbMainSent.some((entry) => /Kode Pairing: ABCD-1234/.test(entry.content.text || '')), 'kode terkirim ke chat');
  // Kode kedaluwarsa di-refresh otomatis.
  await sleep(35);
  assert.ok(sock.pairingRequests >= 2, 'kode di-refresh setelah kedaluwarsa');
  // Tunggu sampai 5 kegagalan lalu cooldown.
  const deadline = Date.now() + 1200;
  while (Date.now() < deadline && Number(db.getJbInstance('6287700000201')?.cooldownUntil || 0) === 0) await sleep(20);
  const record = db.getJbInstance('6287700000201');
  assert.ok(Number(record.cooldownUntil || 0) > Date.now(), 'cooldown aktif setelah 5 kegagalan');
  assert.equal(manager.getInstance('6287700000201'), null, 'socket pairing gagal ditutup');
  assert.ok(jbMainSent.some((entry) => /Pairing gagal 5 kali/.test(entry.content.text || '')), 'notifikasi cooldown terkirim');
  const blocked = await manager.startPairing({ userJid: ownerJid, number: '6287700000201' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'COOLDOWN');

  // Jalur sukses: setelah tertaut tidak langsung trial; user memilih dulu.
  jbMainSent.length = 0;
  const okSock = await pairAndOpen(manager, fake, '6287700000202', { chooseTrial: false });
  const pending = db.getJbInstance('6287700000202');
  assert.equal(pending.status, 'PENDING', 'belum trial otomatis');
  assert.equal(Boolean(pending.trialUsed), false, 'trial belum dipakai');
  const picker = jbMainSent.find((entry) => JSON.stringify(entry.content).includes('Pilih Paket Jadibot'));
  assert.ok(picker, 'pilihan paket dikirim setelah tertaut');
  const pickerText = JSON.stringify(picker.content);
  assert.ok(pickerText.includes('jb:pick:trial:6287700000202'), 'opsi trial ada');
  assert.ok(pickerText.includes('jb:pick:mingguan:6287700000202'), 'opsi 1 minggu ada');
  assert.ok(pickerText.includes('jb:pick:duamingguan:6287700000202'), 'opsi 2 minggu ada');
  assert.ok(pickerText.includes('jb:pick:tigamingguan:6287700000202'), 'opsi 3 minggu ada');
  assert.ok(pickerText.includes('jb:pick:bulanan:6287700000202'), 'opsi 1 bulan ada');
  jbMainSent.length = 0;
  const trialStarted = await manager.startTrial({ ownerJid: '6287700000202@s.whatsapp.net', number: '6287700000202' });
  assert.equal(trialStarted.ok, true, trialStarted.error || '');
  assert.ok(jbMainSent.some((entry) => /Trial gratis aktif/.test(entry.content.text || '') && /Trial 24 jam aktif/.test(entry.content.text || '')), 'konfirmasi trial ke chat pemilik');
  assert.ok(okSock.sent.some((entry) => entry.jid === '6287700000202@s.whatsapp.net' && /Ketik \*\!menu\*/.test(entry.content.text || '')), 'konfirmasi ke nomor instance');
  await manager.closeAll();
});

await test('jadibot 2: QR terkirim sebagai gambar, refresh 60 detik, batal 3 menit bersihkan resource', async () => {
  config.jadibot.qrRefreshMs = 25;
  config.jadibot.qrTimeoutMs = 90;
  const { manager, fake } = newJbManager();
  jbMainSent.length = 0;
  assert.equal((await manager.startQr({ userJid: '6287700000203@s.whatsapp.net', number: '6287700000203' })).ok, true);
  const sock = fake.created[0];
  sock.emit('qr', 'qr-string-1');
  await sleep(15);
  const images = jbMainSent.filter((entry) => Buffer.isBuffer(entry.content.image));
  assert.ok(images.length >= 1, 'gambar QR terkirim');
  assert.ok(/Scan QR/.test(images[0].content.caption || ''), 'panduan scan ada');
  await sleep(30);
  assert.ok(jbMainSent.filter((entry) => Buffer.isBuffer(entry.content.image)).length >= 2, 'QR di-refresh setelah interval');

  jbMainSent.length = 0;
  assert.equal((await manager.startQr({ userJid: '6287700000204@s.whatsapp.net', number: '6287700000204' })).ok, true);
  const sock2 = fake.created[1];
  sock2.emit('qr', 'qr-string-2');
  await sleep(120);
  assert.equal(sock2.closed, true, 'socket ditutup setelah 3 menit tanpa scan');
  assert.equal(manager.getInstance('6287700000204'), null, 'resource instance dibersihkan');
  assert.equal(fs.existsSync(jbStorePersist.sessionDir('6287700000204')), false, 'folder sesi dibersihkan');
  assert.ok(jbMainSent.some((entry) => /QR kedaluwarsa/.test(entry.content.text || '')), 'notifikasi QR kedaluwarsa');
});

await test('jadibot 3: trial 24 jam dipilih manual sekali per nomor, expired tidak dapat trial kedua', async () => {
  config.jadibot.qrRefreshMs = 60000;
  config.jadibot.qrTimeoutMs = 180000;
  const { manager, fake } = newJbManager();
  const number = '6287700000205';
  await pairAndOpen(manager, fake, number, { chooseTrial: false });
  const pending = db.getJbInstance(number);
  assert.equal(pending.status, 'PENDING', 'tidak langsung trial saat tertaut');
  assert.equal(Boolean(pending.trialUsed), false);
  const trial = await manager.startTrial({ ownerJid: `${number}@s.whatsapp.net`, number });
  assert.equal(trial.ok, true, trial.error || '');
  const record = db.getJbInstance(number);
  assert.equal(record.status, 'TRIAL');
  assert.equal(record.trialUsed, true);
  const left = Number(record.expiresAt) - Date.now();
  assert.ok(left > 23 * 3_600_000 && left <= 24 * 3_600_000 + 1000, 'trial 24 jam');
  await manager.expireInstance(number);
  assert.equal(db.getJbInstance(number).status, 'EXPIRED');
  const expiredAt = db.getJbInstance(number).expiresAt;
  const createdBefore = fake.created.length;
  const started = await manager.startPairing({ userJid: `${number}@s.whatsapp.net`, number });
  assert.equal(started.ok, true);
  const sock = fake.created[createdBefore];
  sock.emit('qr', 'qr');
  await sleep(10);
  sock.emit('open');
  await sleep(10);
  assert.equal(db.getJbInstance(number).status, 'EXPIRED', 'status tidak kembali TRIAL');
  assert.equal(db.getJbInstance(number).expiresAt, expiredAt, 'masa aktif tidak bertambah');
  const secondTrial = await manager.startTrial({ ownerJid: `${number}@s.whatsapp.net`, number });
  assert.equal(secondTrial.ok, false, 'trial kedua ditolak');
  assert.match(secondTrial.error, /sudah pernah dipakai/);
  assert.equal(db.getJbInstance(number).status, 'EXPIRED', 'tidak ada trial kedua');
  await manager.closeAll();
});

await test('jadibot 4: webhook otomatis aktifkan paket, idempoten, nominal/order salah ditolak', async () => {
  const { manager } = newJbManager();
  const secret = 'smoke-jb-webhook-secret';
  const prevSecret = config.payment.webhook.secret;
  config.payment.webhook.secret = secret;
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const sendWebhook = async (body) => {
    const payload = JSON.stringify(body);
    return handleWebhook({ payload, signature: sign(payload), api, sock, logger });
  };
  try {
    const ownerJid = '6287700000206@s.whatsapp.net';
    await ensureJbGateway('6287700000206');
    const created = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000206', planId: 'mingguan', method: 'auto', api });
    assert.equal(created.ok, true, created.error || '');
    const order = created.order;
    assert.equal(order.status, 'PENDING');
    assert.ok(order.payment_ref);
    const paid = await sendWebhook({ id: 'evt-jb-1', data: { ref_id: order.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    assert.equal(paid.ok, true, JSON.stringify(paid));
    assert.equal(db.getJbOrder(order.id).status, 'PAID');
    const rec = db.getJbInstance('6287700000206');
    assert.equal(rec.status, 'ACTIVE');
    const firstExpiry = rec.expiresAt;
    assert.ok(firstExpiry > Date.now() + 6.9 * 86_400_000, 'paket 7 hari aktif');
    // Webhook ganda (event sama) tidak menambah masa aktif.
    const dup = await sendWebhook({ id: 'evt-jb-1', data: { ref_id: order.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    assert.equal(dup.duplicate, true);
    // Replay dengan event berbeda juga tidak menggandakan masa aktif.
    const replay = await sendWebhook({ id: 'evt-jb-2', data: { ref_id: order.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    assert.equal(replay.duplicate, true);
    assert.equal(db.getJbInstance('6287700000206').expiresAt, firstExpiry);

    // Nominal salah ditolak, order tetap PENDING.
    const second = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000206', planId: 'bulanan', method: 'auto', api });
    assert.equal(second.ok, true);
    const wrongAmount = await sendWebhook({ id: 'evt-jb-3', data: { ref_id: second.order.payment_ref, status: 'paid', price: 1000, amount: 1000 } });
    assert.equal(wrongAmount.ok, false);
    assert.equal(wrongAmount.error, 'AMOUNT_MISMATCH');
    assert.equal(db.getJbOrder(second.order.id).status, 'PENDING');
    assert.equal(db.getJbInstance('6287700000206').expiresAt, firstExpiry);
    // Order tidak dikenal ditolak.
    const unknown = await jbPayment.handleJadibotWebhook({ event: { refId: 'JB-TIDAK-ADA', status: 'paid', price: 15000, amount: 15000 }, api, manager });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error, 'ORDER_NOT_FOUND');
  } finally {
    config.payment.webhook.secret = prevSecret;
  }
});

await test('jadibot 5: pembayaran manual konfirmasi aktif, tolak batalkan dan kirim notifikasi', async () => {
  const { manager } = newJbManager();
  jbMainSent.length = 0;
  const ownerJid = '6287700000207@s.whatsapp.net';
  const created = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000207', planId: 'bulanan', method: 'manual', api });
  assert.equal(created.ok, true);
  const order = created.order;
  const beforeConfirm = await jbPayment.confirmManualOrder(order.id, { manager });
  assert.equal(beforeConfirm.ok, false, 'tanpa bukti tidak bisa dikonfirmasi');
  db.updateJbOrder(order.id, { bukti: 'image', proofPath: 'data/smoke-jadibot/proof-test-5.jpg', proofType: 'image' });
  const confirmed = await jbPayment.confirmManualOrder(order.id, { manager, by: 'owner' });
  assert.equal(confirmed.ok, true, confirmed.error || '');
  assert.equal(db.getJbOrder(order.id).status, 'PAID');
  assert.equal(db.getJbInstance('6287700000207').status, 'ACTIVE');
  assert.ok(db.getJbInstance('6287700000207').expiresAt > Date.now() + 29 * 86_400_000, 'paket 30 hari aktif');

  const rejectedOrder = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: '6287700000208@s.whatsapp.net', number: '6287700000208', planId: 'mingguan', method: 'manual', api })).order;
  db.updateJbOrder(rejectedOrder.id, { bukti: 'image', proofPath: 'data/smoke-jadibot/proof-test-5b.jpg', proofType: 'image' });
  jbMainSent.length = 0;
  const rejected = await jbPayment.rejectManualOrder(rejectedOrder.id, { manager, reason: 'Bukti buram' });
  assert.equal(rejected.ok, true);
  assert.equal(db.getJbOrder(rejectedOrder.id).status, 'REJECTED');
  assert.ok(jbMainSent.some((entry) => /ditolak/i.test(entry.content.text || '') && /Bukti buram/.test(entry.content.text || '')), 'notifikasi penolakan terkirim');
  assert.equal(db.getJbInstance('6287700000208'), null, 'instance tidak aktif karena ditolak');
});

await test('jadibot 6: peringatan H-3/H-1, expired tutup socket, perpanjangan menumpuk, sesi tenggang pulih', async () => {
  let fakeNow = Date.now();
  const { manager, fake } = newJbManager({ now: () => fakeNow });
  const number = '6287700000209';
  await pairAndOpen(manager, fake, number, { withFile: true });
  assert.equal(db.getJbInstance(number).status, 'TRIAL');
  // Perpanjang 7 hari saat trial masih aktif: menumpuk dari expiresAt lama.
  const trialExpiry = db.getJbInstance(number).expiresAt;
  await manager.activate({ ownerJid: `${number}@s.whatsapp.net`, number, days: 7, plan: 'mingguan' });
  const stacked = db.getJbInstance(number).expiresAt;
  assert.equal(stacked, trialExpiry + 7 * 86_400_000, 'masa aktif menumpuk');

  // Set sisa 2,5 hari -> peringatan H-3.
  db.setJbInstance(number, { expiresAt: fakeNow + 2.5 * 86_400_000, warned1: 0, warned3: 0 });
  jbMainSent.length = 0;
  await jbPayment.checkJadibotExpiry({ manager, now: fakeNow });
  assert.ok(jbMainSent.some((entry) => /akan habis dalam 3 hari/.test(entry.content.text || '')), 'peringatan H-3 terkirim');
  // Maju 1,6 hari -> sisa 0,9 hari -> peringatan H-1.
  jbMainSent.length = 0;
  fakeNow += Math.floor(1.6 * 86_400_000);
  await jbPayment.checkJadibotExpiry({ manager, now: fakeNow });
  assert.ok(jbMainSent.some((entry) => /akan habis dalam 1 hari/.test(entry.content.text || '')), 'peringatan H-1 terkirim');
  // Maju lewat expiresAt -> socket ditutup, status EXPIRED, sesi diarsipkan.
  const sock = manager.getInstance(number).socket;
  fakeNow = Number(db.getJbInstance(number).expiresAt) + 1000;
  jbMainSent.length = 0;
  await jbPayment.checkJadibotExpiry({ manager, now: fakeNow });
  assert.equal(sock.closed, true, 'socket ditutup saat expired');
  assert.equal(manager.getInstance(number), null, 'instance dilepas');
  assert.equal(db.getJbInstance(number).status, 'EXPIRED');
  assert.equal(jbStorePersist.hasSession(number), false, 'folder sesi tidak tersisa polos');
  assert.equal(jbStorePersist.hasArchive(number), true, 'sesi diarsipkan terenkripsi');
  assert.ok(jbMainSent.some((entry) => /Masa aktif bot/.test(entry.content.text || '') && /habis/.test(entry.content.text || '')), 'notifikasi expired');
  const archivedRaw = fs.readFileSync(jbStorePersist.archiveFile(number), 'utf8');
  assert.ok(!archivedRaw.includes('encrypted'), 'isi sesi terenkripsi, bukan teks polos');

  // Perpanjang setelah expired: dihitung dari sekarang, bukan dari masa lalu.
  await manager.activate({ ownerJid: `${number}@s.whatsapp.net`, number, days: 7, plan: 'mingguan', now: fakeNow });
  assert.equal(db.getJbInstance(number).expiresAt, fakeNow + 7 * 86_400_000);
  assert.equal(jbStorePersist.hasSession(number), true, 'sesi masa tenggang dipulihkan');
  await manager.closeAll();
});

await test('jadibot 7: add-on store (belum bayar ditolak, PAID jalan, expired nonaktif, data terisolasi)', async () => {
  const numberA = '6287700000210';
  const numberB = '6287700000211';
  const now = Date.now();
  db.setJbInstance(numberA, { ownerJid: `${numberA}@s.whatsapp.net`, number: numberA, status: 'ACTIVE', plan: 'bulanan', expiresAt: now + 30 * 86_400_000, trialUsed: true, storeActive: false });
  db.setJbInstance(numberB, { ownerJid: `${numberB}@s.whatsapp.net`, number: numberB, status: 'ACTIVE', plan: 'bulanan', expiresAt: now + 30 * 86_400_000, trialUsed: true, storeActive: true, storeExpiresAt: now + 30 * 86_400_000 });
  const makeReplyRecorder = () => {
    const replies = [];
    return { replies, reply: (payload) => replies.push(typeof payload === 'string' ? payload : payload.text || payload.caption || '') };
  };
  const sender = { key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false } };
  const recA = makeReplyRecorder();
  const msg = (text) => ({ key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false }, message: { conversation: text } });
  // Belum bayar: perintah toko ditolak, bot tetap menjawab menu.
  handleInstanceCommand({ record: db.getJbInstance(numberA), message: msg('!tambahproduk Kaos | 50000 | 5 | Baju'), reply: recA.reply });
  assert.ok(/belum aktif/.test(recA.replies.join('\n')), 'toko nonaktif menolak');
  assert.equal(jbStore.listProducts(numberA).length, 0);
  recA.replies.length = 0;
  handleInstanceCommand({ record: db.getJbInstance(numberA), message: msg('!menu'), reply: recA.reply });
  assert.ok(/Perintah/.test(recA.replies.join('\n')), 'bot tetap jalan walau store nonaktif');

  // Menu bot instance sama formatnya dengan bot utama: kartu info + tombol daftar.
  const menuLists = [];
  handleInstanceCommand({
    record: db.getJbInstance(numberA),
    message: msg('!menu'),
    reply: recA.reply,
    sendList: (payload) => menuLists.push(payload)
  });
  assert.equal(menuLists.length, 1, 'menu instance dikirim sebagai list seperti bot utama');
  assert.ok(/B O T  I N F O/.test(menuLists[0].body) && /B O T  I N S T A N C E/.test(menuLists[0].body), 'kartu menu instance');
  assert.equal(menuLists[0].title, '🛍️ MENU UTAMA', 'judul menu sama dengan bot utama');
  assert.ok(menuLists[0].sections?.[0]?.rows?.some((row) => row.id === 'inst:store'), 'baris katalog toko');
  // Tombol list instance diarahkan ke perintah bot instance.
  recA.replies.length = 0;
  handleInstanceCommand({
    record: db.getJbInstance(numberA),
    message: {
      key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'inst:store' }, title: 'Katalog Toko' } }
    },
    reply: recA.reply
  });
  assert.ok(/belum aktif/.test(recA.replies.join('\n')), 'tombol list instance menjalankan perintah toko');

  // Bayar add-on store manual lalu konfirmasi.
  const { manager } = newJbManager();
  const order = (await jbPayment.createJbOrder({ type: 'store', ownerJid: `${numberA}@s.whatsapp.net`, number: numberA, method: 'manual', api })).order;
  assert.equal(order.harga, jbPayment.jbStoreAddon().harga);
  db.updateJbOrder(order.id, { bukti: 'image', proofPath: 'data/smoke-jadibot/proof-test-7.jpg', proofType: 'image' });
  assert.equal((await jbPayment.confirmManualOrder(order.id, { manager })).ok, true);
  const activeA = db.getJbInstance(numberA);
  assert.equal(activeA.storeActive, true);
  assert.ok(activeA.storeExpiresAt > now + 29 * 86_400_000);

  // Perintah toko berjalan.
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg('!tambahproduk Kaos | 50000 | 5 | Baju |'), reply: recA.reply });
  handleInstanceCommand({ record: activeA, message: msg('!tambahproduk Topi | 25000 | 2 | Aksesoris'), reply: recA.reply });
  const productsA = jbStore.listProducts(numberA);
  assert.equal(productsA.length, 2);
  const kaos = productsA.find((item) => item.nama === 'Kaos');
  assert.equal(kaos.harga, 50000);
  assert.equal(kaos.stok, 5);
  assert.equal(kaos.kategori, 'Baju');
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg('!store'), reply: recA.reply });
  assert.ok(/Katalog Toko/.test(recA.replies.join('\n')) && /Kaos/.test(recA.replies.join('\n')));
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg(`!checkout ${kaos.id} 2`), reply: recA.reply });
  assert.ok(/Checkout berhasil/.test(recA.replies.join('\n')));
  assert.equal(jbStore.getProduct(numberA, kaos.id).stok, 3);
  assert.equal(db.listJbStoreOrders(numberA).length, 1);
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg(`!editproduk ${kaos.id} harga=55000 | stok=10`), reply: recA.reply });
  assert.equal(jbStore.getProduct(numberA, kaos.id).harga, 55000);
  assert.equal(jbStore.getProduct(numberA, kaos.id).stok, 10);
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg(`!setkategori ${kaos.id} Pakaian`), reply: recA.reply });
  assert.equal(jbStore.getProduct(numberA, kaos.id).kategori, 'Pakaian');
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg('!stok'), reply: recA.reply });
  assert.ok(/Total stok: \*12\*/.test(recA.replies.join('\n')));
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg(`!hapusproduk ${productsA.find((p) => p.nama === 'Topi').id}`), reply: recA.reply });
  assert.equal(jbStore.listProducts(numberA).length, 1);

  // Semua tombol menu bot instance menjalankan perintahnya.
  const clickList = async (id, record) => {
    recA.replies.length = 0;
    await handleInstanceCommand({
      record,
      message: {
        key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false },
        message: { listResponseMessage: { singleSelectReply: { selectedRowId: id }, title: id } }
      },
      reply: recA.reply
    });
    return recA.replies.join('\n');
  };
  const clickButton = async (id, record) => {
    recA.replies.length = 0;
    await handleInstanceCommand({
      record,
      message: {
        key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false },
        message: {
          interactiveResponseMessage: {
            nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }), displayText: id }
          }
        }
      },
      reply: recA.reply
    });
    return recA.replies.join('\n');
  };
  const freshA = db.getJbInstance(numberA);
  let clickOut = await clickList('inst:store', freshA);
  assert.ok(/Katalog Toko/.test(clickOut) && /Kaos/.test(clickOut), `tombol Katalog Toko: ${clickOut}`);
  clickOut = await clickButton('inst:stok', freshA);
  assert.ok(/Stok Toko/.test(clickOut), `tombol Stok: ${clickOut}`);
  clickOut = await clickList('inst:help', freshA);
  assert.ok(/Bantuan/.test(clickOut) && /Perintah toko/.test(clickOut), `tombol Bantuan: ${clickOut}`);
  clickOut = await clickList('inst:daftarproduk', freshA);
  assert.ok(/Daftar Produk/.test(clickOut), `tombol Daftar Produk: ${clickOut}`);
  clickOut = await clickList('inst:orderlist', freshA);
  assert.ok(/Order Toko/.test(clickOut), `tombol Order Toko: ${clickOut}`);
  clickOut = await clickList('inst:key', freshA);
  assert.ok(/API Key Payment Gateway/.test(clickOut), `tombol Gateway: ${clickOut}`);

  // Isolasi: produk instance A tidak terlihat oleh instance B.
  const recB = makeReplyRecorder();
  handleInstanceCommand({ record: db.getJbInstance(numberB), message: { key: { remoteJid: `${numberB}@s.whatsapp.net` }, message: { conversation: '!daftarproduk' } }, reply: recB.reply });
  assert.ok(!/Kaos/.test(recB.replies.join('\n')), 'data instance lain tidak terbongkar');
  assert.equal(jbStore.listProducts(numberB).length, 0);

  // Add-on expired: toko nonaktif, bot tetap jalan.
  db.setJbInstance(numberA, { storeExpiresAt: Date.now() - 1000 });
  jbMainSent.length = 0;
  await jbPayment.checkJadibotExpiry({ manager });
  assert.equal(db.getJbInstance(numberA).storeActive, false);
  recA.replies.length = 0;
  handleInstanceCommand({ record: db.getJbInstance(numberA), message: msg('!store'), reply: recA.reply });
  assert.ok(/belum aktif/.test(recA.replies.join('\n')));
  recA.replies.length = 0;
  handleInstanceCommand({ record: db.getJbInstance(numberA), message: msg('!menu'), reply: recA.reply });
  assert.ok(/Perintah/.test(recA.replies.join('\n')));
  assert.equal(db.getJbInstance(numberA).status, 'ACTIVE', 'bot jadibot tetap aktif');
});

await test('jadibot 8: perintah stop owner (non-owner ditolak, konfirmasi, target, data tetap, socket turun)', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    // Bersihkan status instance dari test sebelumnya agar hitungan target pasti.
    for (const record of db.listJbInstances()) db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
    const n1 = '6287700000212';
    const n2 = '6287700000213';
    await pairAndOpen(manager, fake, n1, { withFile: true });
    await pairAndOpen(manager, fake, n2, { withFile: true });
    const expiryBefore = db.getJbInstance(n1).expiresAt;
    assert.equal(manager.sockets.size, 2);
    const ownerJid = '6281234567890@s.whatsapp.net';
    const ownerCtx = makeCtx(ownerJid);
    const userCtx = makeCtx('6287700000299@s.whatsapp.net');

    sent.length = 0;
    const nonOwnerHandled = await jbPlugin.onMessage(userCtx, { text: '!stopjadibotall', message: userCtx.message });
    assert.equal(nonOwnerHandled, true);
    assert.ok(/khusus owner/i.test(lastBody()), 'non-owner ditolak');
    assert.equal(manager.sockets.size, 2, 'socket tidak berubah oleh non-owner');

    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: '!stopjadibotall', message: ownerCtx.message });
    assert.ok(/2\* instance aktif/.test(lastBody()), 'jumlah target ditampilkan');
    assert.equal(manager.sockets.size, 2, 'belum berhenti sebelum konfirmasi');
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: 'YA', message: ownerCtx.message });
    assert.ok(/Dihentikan: \*2\*/.test(lastBody()), `ringkasan stopall: ${lastBody()}`);
    assert.equal(manager.sockets.size, 0, 'semua socket ditutup');
    assert.equal(fake.created.filter((sock) => sock.closed).length >= 2, true);
    assert.equal(db.getJbInstance(n1).status, 'STOPPED_OWNER');
    assert.equal(db.getJbInstance(n2).status, 'STOPPED_OWNER');
    assert.equal(db.getJbInstance(n1).expiresAt, expiryBefore, 'masa aktif tersimpan');
    assert.equal(db.listJbInstances().filter((r) => r.number === n1 || r.number === n2).length, 2, 'data instance tetap ada');
    assert.ok(jbMainSent.some((entry) => /dihentikan owner/.test(entry.content.text || '')), 'notifikasi ke pemilik terkirim');

    // stopjadibotuser hanya target.
    const n3 = '6287700000214';
    const n4 = '6287700000215';
    await pairAndOpen(manager, fake, n3, { withFile: true });
    await pairAndOpen(manager, fake, n4, { withFile: true });
    assert.equal(manager.sockets.size, 2);
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: `!stopjadibotuser ${n3}`, message: ownerCtx.message });
    assert.ok(/Hentikan instance/.test(lastBody()) && /Sisa:/.test(lastBody()), 'rincian target tampil');
    assert.equal(manager.sockets.size, 2);
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: 'YA', message: ownerCtx.message });
    assert.ok(/dihentikan/.test(lastBody()));
    assert.equal(manager.sockets.size, 1, 'hanya target dihentikan');
    assert.equal(db.getJbInstance(n3).status, 'STOPPED_OWNER');
    assert.equal(db.getJbInstance(n4).status, 'TRIAL', 'instance lain tetap aktif');
    assert.ok(manager.getInstance(n4), 'socket instance lain tetap ada');
    await manager.closeAll();
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 9: isolasi instance (error satu instance tidak keluar, pesan tidak ke bot utama)', async () => {
  const { manager, fake } = newJbManager();
  const a = '6287700000216';
  const b = '6287700000217';
  await pairAndOpen(manager, fake, a, { withFile: true });
  await pairAndOpen(manager, fake, b, { withFile: true });
  const sockA = manager.getInstance(a).socket;
  const sockB = manager.getInstance(b).socket;
  const mainSentBefore = sent.length;
  // Pesan ke instance hanya diproses socket instance, bukan plugin bot utama.
  sockA.emit('message', { key: { remoteJid: '6287700000888@s.whatsapp.net', fromMe: false }, message: { conversation: '!menu' } });
  await sleep(15);
  const instanceText = (entry) =>
    entry.content.text || entry.content.caption || entry.content.interactive?.body || '';
  assert.ok(sockA.sent.some((entry) => entry.jid === '6287700000888@s.whatsapp.net' && /Perintah/.test(instanceText(entry))), 'instance A membalas sendiri');
  assert.equal(sent.length, mainSentBefore, 'handler bot utama tidak menerima pesan instance');
  assert.equal(jbMainSent.filter((entry) => /Perintah/.test(entry.content.text || '')).length, 0);

  // Error di satu instance tertangkap dan tercatat ke log, tidak keluar ke proses utama.
  sockA.sendMessage = async () => {
    throw new Error('boom-instance');
  };
  sockA.emit('message', { key: { remoteJid: '6287700000889@s.whatsapp.net', fromMe: false }, message: { conversation: '!menu' } });
  await sleep(15);
  const logFile = `${JB_LOGS}/${a}.log`;
  assert.ok(fs.existsSync(logFile), 'log instance dibuat');
  assert.ok(/boom-instance/.test(fs.readFileSync(logFile, 'utf8')), 'error tertulis di log instance');
  // Instance lain dan bot utama tetap berjalan.
  sockB.emit('message', { key: { remoteJid: '6287700000887@s.whatsapp.net', fromMe: false }, message: { conversation: '!menu' } });
  await sleep(15);
  assert.ok(sockB.sent.some((entry) => entry.jid === '6287700000887@s.whatsapp.net'), 'instance B tidak terpengaruh');
  assert.ok(manager.getInstance(b) && manager.getInstance(b).ready, 'instance B tetap siap');

  // Matikan satu instance: instance lain tidak ikut tertutup.
  await manager.stopInstance(a);
  assert.equal(manager.getInstance(a), null);
  assert.ok(manager.getInstance(b), 'instance B tetap ada');
  assert.equal(sockB.closed, false);
  await manager.closeAll();
});

await test('jadibot 10: edge koneksi (reconnect tanpa dobel, permintaan ganda, pesan sebelum siap, restore dari DB)', async () => {
  const { manager, fake } = newJbManager();
  const number = '6287700000218';
  const sock = await pairAndOpen(manager, fake, number);
  assert.equal(manager.sockets.size, 1);

  // Dua permintaan untuk nomor yang sama tidak membuat dua socket.
  db.setJbInstance(number, { status: 'STOPPED_OWNER' });
  await manager.closeAll();
  const first = await manager.startPairing({ userJid: `${number}@s.whatsapp.net`, number });
  const second = await manager.startPairing({ userJid: `${number}@s.whatsapp.net`, number });
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(second.error, 'IN_PROGRESS');
  assert.equal(manager.sockets.size, 1, 'hanya satu socket untuk satu nomor');
  db.setJbInstance(number, { status: 'TRIAL', expiresAt: Date.now() + 86_400_000 });
  const createdBeforeReconnect = fake.created.length;
  const connecting = manager.getInstance(number).socket;
  connecting.emit('qr', 'qr');
  await sleep(10);
  connecting.emit('open');
  await sleep(10);
  // Putus setelah tersambung -> reconnect tanpa instance ganda.
  connecting.emit('close', { statusCode: 428 });
  await sleep(40);
  assert.equal(fake.created.length, createdBeforeReconnect + 1, 'socket baru dibuat untuk reconnect');
  assert.equal(manager.sockets.size, 1, 'tidak ada instance ganda');
  const reconnected = manager.getInstance(number).socket;
  reconnected.emit('open');
  await sleep(10);
  assert.equal(manager.getInstance(number).ready, true, 'tersambung kembali');
  assert.equal(manager.sockets.size, 1);

  // Pesan masuk sebelum sesi siap tidak hilang dan tidak crash.
  await manager.closeAll();
  db.setJbInstance(number, { status: 'TRIAL', expiresAt: Date.now() + 86_400_000, trialUsed: true });
  assert.equal((await manager.startQr({ userJid: `${number}@s.whatsapp.net` })).ok, false, 'QR tanpa nomor target ditolak');
  await manager.startQr({ userJid: `${number}@s.whatsapp.net`, number });
  const earlySock = fake.created[fake.created.length - 1];
  earlySock.emit('message', { key: { remoteJid: '6287700000666@s.whatsapp.net', fromMe: false }, message: { conversation: '!menu' } });
  earlySock.emit('open');
  await sleep(15);
  assert.ok(earlySock.sent.some((entry) => entry.jid === '6287700000666@s.whatsapp.net' && /Perintah/.test(entry.content.text || entry.content.caption || entry.content.interactive?.body || '')), 'pesan sebelum siap diproses setelah open');
  await manager.closeAll();

  // Restart proses: hanya instance aktif yang disambungkan ulang dari database.
  const nActive = '6287700000219';
  const nExpired = '6287700000220';
  const nStopped = '6287700000221';
  for (const n of [nActive, nExpired, nStopped]) {
    fs.mkdirSync(jbStorePersist.sessionDir(n), { recursive: true });
    fs.writeFileSync(`${jbStorePersist.sessionDir(n)}/creds.json`, '{"encrypted":true}');
  }
  db.setJbInstance(nActive, { ownerJid: `${nActive}@s.whatsapp.net`, number: nActive, status: 'ACTIVE', plan: 'mingguan', trialUsed: true, expiresAt: Date.now() + 5 * 86_400_000 });
  db.setJbInstance(nExpired, { ownerJid: `${nExpired}@s.whatsapp.net`, number: nExpired, status: 'ACTIVE', plan: 'mingguan', trialUsed: true, expiresAt: Date.now() - 1000 });
  db.setJbInstance(nStopped, { ownerJid: `${nStopped}@s.whatsapp.net`, number: nStopped, status: 'STOPPED_OWNER', plan: 'mingguan', trialUsed: true, expiresAt: Date.now() + 5 * 86_400_000 });
  const restarted = newJbManager();
  // Matikan socket dari instance lain yang masih aktif di DB agar hitungan bersih.
  for (const record of db.listJbInstances()) {
    if (![nActive, nExpired, nStopped].includes(record.key) && ['ACTIVE', 'TRIAL'].includes(record.status)) {
      db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
    }
  }
  const restored = await restarted.manager.restoreActive();
  assert.equal(restored.started, 1, 'hanya satu instance aktif disambungkan');
  assert.ok(restarted.manager.getInstance(nActive));
  assert.equal(restarted.manager.getInstance(nExpired), null);
  assert.equal(restarted.manager.getInstance(nStopped), null);
  assert.equal(db.getJbInstance(nExpired).status, 'EXPIRED');
  restarted.fake.created[0].emit('qr', 'qr');
  await sleep(10);
  restarted.fake.created[0].emit('open');
  await sleep(10);
  assert.equal(restarted.manager.getInstance(nActive).ready, true);
  await restarted.manager.closeAll();
});

await test('jadibot 11: webhook asli tanpa price cek gateway, nominal kurang ditolak, polling memulihkan dan respons hilang', async () => {
  const { manager } = newJbManager();
  const secret = 'smoke-jb-webhook-secret-2';
  const prevSecret = config.payment.webhook.secret;
  config.payment.webhook.secret = secret;
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const sendWebhook = async (body) => {
    const payload = JSON.stringify(body);
    return handleWebhook({ payload, signature: sign(payload), api, sock, logger });
  };
  try {
    // 1) Webhook tanpa price, amount = harga + fee. Gateway mengonfirmasi paid + price = harga.
    const ownerJidA = '6287700000230@s.whatsapp.net';
    await ensureJbGateway('6287700000230');
    const orderA = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: ownerJidA, number: '6287700000230', planId: 'mingguan', method: 'auto', api })).order;
    const topupA = mock.topups.get(orderA.payment_ref);
    assert.ok(topupA, 'invoice dibuat di gateway');
    topupA.data.status = 'paid';
    const paidNoPrice = await sendWebhook({ id: 'evt-jb-real-1', data: { ref_id: orderA.payment_ref, status: 'paid', amount: 16000 } });
    assert.equal(paidNoPrice.ok, true, JSON.stringify(paidNoPrice));
    assert.equal(db.getJbOrder(orderA.id).status, 'PAID');
    assert.equal(db.getJbInstance('6287700000230').status, 'ACTIVE');

    // 2) Nominal kurang (tanpa price) ditolak dan event tidak dikunci.
    const ownerJidB = '6287700000231@s.whatsapp.net';
    await ensureJbGateway('6287700000231');
    const orderB = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: ownerJidB, number: '6287700000231', planId: 'mingguan', method: 'auto', api })).order;
    const topupB = mock.topups.get(orderB.payment_ref);
    topupB.data.status = 'paid';
    const lowAmount = await sendWebhook({ id: 'evt-jb-real-2', data: { ref_id: orderB.payment_ref, status: 'paid', amount: 1000 } });
    assert.equal(lowAmount.ok, false);
    assert.equal(lowAmount.error, 'AMOUNT_MISMATCH');
    assert.equal(db.getJbOrder(orderB.id).status, 'PENDING');
    // Event ID sama dengan nominal benar tetap bisa diproses (tidak dianggap duplikat).
    const retried = await sendWebhook({ id: 'evt-jb-real-2', data: { ref_id: orderB.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    assert.equal(retried.ok, true, JSON.stringify(retried));
    assert.equal(db.getJbOrder(orderB.id).status, 'PAID');

    // 3) Webhook tidak masuk: polling gateway mengaktifkan order otomatis.
    const ownerJidC = '6287700000232@s.whatsapp.net';
    await ensureJbGateway('6287700000232');
    const orderC = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: ownerJidC, number: '6287700000232', planId: 'bulanan', method: 'auto', api })).order;
    const topupC = mock.topups.get(orderC.payment_ref);
    assert.equal(topupC.data.status, 'pending');
    const notYet = await jbPayment.pollPendingJbOrders({ api, manager });
    assert.equal(db.getJbOrder(orderC.id).status, 'PENDING', 'belum dibayar tidak aktif');
    assert.ok(notYet.checked >= 1);
    topupC.data.status = 'paid';
    const polled = await jbPayment.pollPendingJbOrders({ api, manager });
    assert.ok(polled.paid >= 1, 'polling mengaktifkan order');
    assert.equal(db.getJbOrder(orderC.id).status, 'PAID');
    assert.equal(db.getJbInstance('6287700000232').status, 'ACTIVE');
    assert.ok(db.getJbInstance('6287700000232').expiresAt > Date.now() + 29 * 86_400_000);

    // 4) Respons invoice hilang: ref tetap sama dan tagihan dipulihkan dari gateway.
    mock.loseNextTopupResponse = true;
    const ownerJidD = '6287700000233@s.whatsapp.net';
    await ensureJbGateway('6287700000233');
    const createdD = await jbPayment.createJbOrder({ type: 'bot', ownerJid: ownerJidD, number: '6287700000233', planId: 'mingguan', method: 'auto', api });
    assert.equal(createdD.ok, true, `recover invoice: ${createdD.error || ''}`);
    assert.equal(createdD.invoice.recovered, true);
    assert.equal(createdD.order.payment_ref, createdD.order.id, 'ref deterministik sama dengan ID order');
    const topupD = mock.topups.get(createdD.order.payment_ref);
    assert.ok(topupD, 'tagihan yang sama ada di gateway');
    topupD.data.status = 'paid';
    const polledD = await jbPayment.pollPendingJbOrders({ api, manager });
    assert.ok(polledD.paid >= 1);
    assert.equal(db.getJbOrder(createdD.order.id).status, 'PAID');
  } finally {
    config.payment.webhook.secret = prevSecret;
  }
});

await test('jadibot 12: otorisasi toko (publik vs pemilik/fromMe), checkout terkunci, qty, order toko, prefix tak dikenal', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const bot = '6287700000301';
    const buyer = '6287700000400';
    const inst = await pairAndOpen(manager, fake, bot, { withFile: true });
    const active = db.setJbInstance(bot, {
      status: 'ACTIVE',
      plan: 'bulanan',
      trialUsed: true,
      expiresAt: Date.now() + 30 * 86_400_000,
      storeActive: true,
      storeExpiresAt: Date.now() + 30 * 86_400_000,
      ownerJid: `${bot}@s.whatsapp.net`
    });
    const sockRef = manager.getInstance(bot).socket;
    const send = async (text, { jid = buyer, fromMe = false } = {}) => {
      const live = manager.getInstance(bot);
      if (live) live.rate = [];
      sockRef.sent.length = 0;
      sockRef.emit('message', {
        key: { remoteJid: `${jid}@s.whatsapp.net`, fromMe },
        message: { conversation: text }
      });
      await sleep(25);
      return sockRef.sent.map((entry) => entry.content.text || '').join('\n');
    };

    // Pemilik dari HP bot (fromMe) menambah produk.
    let reply = await send('!tambahproduk Kaos | 50000 | 5 | Baju', { fromMe: true });
    assert.ok(/ditambahkan/.test(reply), `owner fromMe bisa tambah produk: ${reply}`);
    const product = jbStore.listProducts(bot).find((item) => item.nama === 'Kaos');
    assert.ok(product, 'produk tersimpan');

    // Pembeli ditolak pada perintah pemilik, DB tidak berubah.
    reply = await send(`!hapusproduk ${product.id}`);
    assert.ok(/khusus pemilik bot/.test(reply), `pembeli ditolak hapus: ${reply}`);
    assert.ok(jbStore.getProduct(bot, product.id), 'produk tidak terhapus oleh pembeli');
    reply = await send('!daftarproduk');
    assert.ok(/khusus pemilik bot/.test(reply), 'daftar produk khusus pemilik');

    // Pembeli tetap boleh memakai perintah publik.
    reply = await send('!store');
    assert.ok(/Katalog Toko/.test(reply) && /Kaos/.test(reply), 'pembeli bisa lihat katalog');
    // Tombol list dan tombol quick reply menu instance diteruskan manager ke handler.
    sockRef.sent.length = 0;
    sockRef.emit('message', {
      key: { remoteJid: `${buyer}@s.whatsapp.net`, fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'inst:store' }, title: 'Katalog Toko' } }
    });
    await sleep(25);
    const listReply = sockRef.sent.map((entry) => entry.content.text || entry.content.caption || '').join('\n');
    assert.ok(/Katalog Toko/.test(listReply) && /Kaos/.test(listReply), `tombol list diproses manager: ${listReply}`);
    sockRef.sent.length = 0;
    sockRef.emit('message', {
      key: { remoteJid: `${buyer}@s.whatsapp.net`, fromMe: false },
      message: {
        interactiveResponseMessage: {
          nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: 'inst:stok' }), displayText: 'Stok' }
        }
      }
    });
    await sleep(25);
    const buttonReply = sockRef.sent.map((entry) => entry.content.text || '').join('\n');
    assert.ok(/Stok Toko/.test(buttonReply), `tombol quick reply diproses manager: ${buttonReply}`);
    jbMainSent.length = 0;
    reply = await send(`!checkout ${product.id} 2`);
    assert.ok(/Checkout berhasil/.test(reply), `pembeli bisa checkout: ${reply}`);
    assert.equal(jbStore.getProduct(bot, product.id).stok, 3);
    const order = db.listJbStoreOrders(bot)[0];
    assert.equal(order.buyerNumber, buyer);
    assert.equal(order.buyerJid, `${buyer}@s.whatsapp.net`);
    assert.equal(order.status, 'PENDING');
    assert.ok(order.createdAt, 'createdAt tercatat');
    await sleep(10);
    assert.ok(jbMainSent.some((entry) => /Order toko baru/.test(entry.content.text || '') && entry.content.text.includes(order.id)), 'pemilik dapat notifikasi order');

    // Validasi qty dan lock stok.
    reply = await send(`!checkout ${product.id} 0`);
    assert.ok(/Jumlah harus angka 1 sampai 100/.test(reply), 'qty 0 ditolak');
    reply = await send(`!checkout ${product.id} 101`);
    assert.ok(/Jumlah harus angka 1 sampai 100/.test(reply), 'qty 101 ditolak');
    jbStore.editProduct(bot, product.id, {});
    db.setJbStoreProduct(bot, product.id, { ...jbStore.getProduct(bot, product.id), lockedUntil: Date.now() + 10_000 });
    reply = await send(`!checkout ${product.id} 1`);
    assert.ok(/sedang diproses/.test(reply), 'lock menolak checkout bersamaan');
    assert.equal(jbStore.getProduct(bot, product.id).stok, 3, 'stok tidak berkurang saat terkunci');
    db.setJbStoreProduct(bot, product.id, { ...jbStore.getProduct(bot, product.id), lockedUntil: 0 });
    assert.equal(jbStore.checkout(bot, product.id, { qty: 1.5 }).ok, false, 'qty pecahan ditolak');

    // Prefix dikenal tetapi command tidak ada: balas bantuan singkat.
    reply = await send('!perintahngawur');
    assert.ok(/Perintah tidak dikenal/.test(reply) && /Perintah tersedia/.test(reply), 'command tak dikenal dibalas bantuan');

    // Perintah order pemilik.
    reply = await send('!orderlist', { fromMe: true });
    assert.ok(reply.includes(order.id), 'orderlist menampilkan order');
    reply = await send(`!orderdone ${order.id}`, { fromMe: true });
    assert.ok(/ditandai DONE/.test(reply), 'orderdone berhasil');
    assert.equal(db.getJbStoreOrder(order.id).status, 'DONE');
    reply = await send(`!checkout ${product.id} 2`);
    const order2 = db.listJbStoreOrders(bot).find((item) => item.id !== order.id);
    assert.ok(order2, 'order kedua dibuat');
    reply = await send(`!orderbatal ${order2.id}`, { fromMe: true });
    assert.ok(/dibatalkan dan stok dikembalikan/.test(reply), 'orderbatal berhasil');
    assert.equal(db.getJbStoreOrder(order2.id).status, 'CANCELED');
    assert.equal(jbStore.getProduct(bot, product.id).stok, 3, 'stok kembali setelah batal');

    // fromMe yang bukan perintah tidak dibalas (mencegah loop balasan bot).
    reply = await send('halo ini balasan bot', { fromMe: true });
    assert.equal(reply, '', 'balasan bot non-perintah diabaikan');

    // Pemilik fromMe menghapus produk.
    reply = await send(`!hapusproduk ${product.id}`, { fromMe: true });
    assert.ok(/dihapus/.test(reply), 'owner fromMe bisa hapus');
    assert.equal(jbStore.getProduct(bot, product.id), null);
    assert.equal(active.number, bot);
    await manager.closeAll();
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 13: order paket terikat nomor bot target, aktivasi tidak menimpa nomor lain', async () => {
  const { manager } = newJbManager();
  const owner = '6287700000500';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const botA = '6287700000501';
  const botB = '6287700000502';
  const now = Date.now();
  db.setJbInstance(botA, {
    ownerJid,
    ownerNumber: owner,
    number: botA,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: now + 10 * 86_400_000
  });
  const expA = db.getJbInstance(botA).expiresAt;
  const orderA = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: botA, botNumber: botA, planId: 'mingguan', method: 'manual', api })).order;
  await ensureJbGateway(botB);
  const orderB = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: botB, botNumber: botB, planId: 'bulanan', method: 'auto', api })).order;
  assert.equal(orderA.number, botA, 'order A memakai nomor bot A');
  assert.equal(orderB.number, botB, 'order B memakai nomor bot B');
  assert.equal(orderA.ownerNumber, owner, 'nomor pemesan disimpan terpisah');
  assert.equal(orderB.ownerNumber, owner);
  assert.ok(!db.getJbInstance(owner), 'nomor pemesan tidak dipakai sebagai record instance');
  assert.ok(mock.topups.get(orderB.payment_ref), 'invoice order B dibuat');

  // Bayar hanya order B.
  const paid = await jbPayment.handleJadibotWebhook({ event: { refId: orderB.payment_ref, status: 'paid', price: 25000, amount: 26000 }, api, manager });
  assert.equal(paid.ok, true, JSON.stringify(paid));
  assert.equal(db.getJbOrder(orderB.id).status, 'PAID');
  assert.equal(db.getJbOrder(orderA.id).status, 'PENDING', 'order A tetap pending');
  const recB = db.getJbInstance(botB);
  assert.equal(recB.status, 'ACTIVE');
  assert.equal(recB.number, botB, 'nomor bot B tidak ditimpa');
  assert.equal(recB.ownerNumber, owner);
  assert.ok(recB.expiresAt > now + 29 * 86_400_000, 'masa aktif B bertambah');
  assert.equal(db.getJbInstance(botA).expiresAt, expA, 'masa aktif bot A tidak berubah');
  assert.ok(!db.findJbInstanceByNumber(owner), 'tidak ada record memakai nomor pemesan');

  // Aktivasi ulang nomor B tidak menimpa nomor dan tidak menyentuh A.
  const beforeB = db.getJbInstance(botB).expiresAt;
  await manager.activate({ ownerJid, number: botB, days: 1, plan: 'bulanan' });
  assert.equal(db.getJbInstance(botB).number, botB);
  assert.equal(db.getJbInstance(botB).expiresAt, beforeB + 86_400_000, 'perpanjangan menumpuk di B');
  assert.equal(db.getJbInstance(botA).expiresAt, expA, 'A tetap tidak berubah');
  await manager.closeAll();
});

await test('jadibot 14: alur beli minta nomor bot, bukti manual tersimpan dan terkirim ke owner', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const buyer = '6287700000600@s.whatsapp.net';
    const botNumber = '6287700000601';
    const ctx = makeCtx(buyer);
    sent.length = 0;
    await jbPlugin.onButton(ctx, { id: 'jb:buy:mingguan:manual' });
    assert.ok(/Kirim nomor bot/.test(lastBody()), 'alur beli meminta nomor bot dulu');
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botNumber, message: ctx.message });
    const order = db.listJbOrders().find((item) => item.ownerJid === buyer && item.number === botNumber);
    assert.ok(order, 'order dibuat dengan nomor bot target');
    assert.equal(order.ownerNumber, '6287700000600');
    assert.equal(order.method, 'manual');
    assert.ok(/Nomor bot: \*6287700000601\*/.test(lastBody()), 'rincian order menampilkan nomor bot');

    // Bukti gambar tanpa caption: diunduh, disimpan 0600, dikirim ke owner.
    const proofCtx = makeCtx(buyer);
    proofCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-1', fromMe: false },
      message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 2048, caption: '' } }
    };
    proofCtx.downloadMediaMessage = async () => Buffer.from('fake-proof-content');
    sent.length = 0;
    await jbPlugin.onMessage(proofCtx, { text: '', message: proofCtx.message });
    const saved = db.getJbOrder(order.id);
    assert.ok(saved.proofPath && fs.existsSync(saved.proofPath), 'file bukti tersimpan');
    assert.equal(saved.proofType, 'image');
    assert.equal(saved.bukti, 'image');
    assert.equal(fs.readFileSync(saved.proofPath, 'utf8'), 'fake-proof-content');
    assert.equal(fs.statSync(saved.proofPath).mode & 0o777, 0o600, 'permission bukti 0600');
    const ownerMsg = sent.find((entry) => entry.to === '6281234567890@s.whatsapp.net');
    assert.ok(ownerMsg, 'bukti diteruskan ke owner');
    assert.ok(Buffer.isBuffer(ownerMsg.payload.image), 'media gambar dikirim ke owner');
    assert.ok(ownerMsg.payload.caption.includes(order.id) && /jadibotconfirm/.test(ownerMsg.payload.caption), 'caption memuat id dan perintah konfirmasi');
    assert.ok(ownerMsg.payload.caption.includes(botNumber) && /mingguan/.test(ownerMsg.payload.caption), 'caption memuat nomor bot dan paket');

    // Batas tipe dan ukuran.
    const beforePath = saved.proofPath;
    const badTypeCtx = makeCtx(buyer);
    badTypeCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-2' },
      message: { imageMessage: { mimetype: 'image/gif', fileLength: 100 } }
    };
    badTypeCtx.downloadMediaMessage = async () => Buffer.from('x');
    sent.length = 0;
    await jbPlugin.onMessage(badTypeCtx, { text: '', message: badTypeCtx.message });
    assert.ok(/tidak didukung/.test(lastBody()), 'tipe bukti salah ditolak');
    const bigCtx = makeCtx(buyer);
    bigCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-3' },
      message: { imageMessage: { mimetype: 'image/png', fileLength: 6 * 1024 * 1024 } }
    };
    bigCtx.downloadMediaMessage = async () => Buffer.from('x');
    sent.length = 0;
    await jbPlugin.onMessage(bigCtx, { text: '', message: bigCtx.message });
    assert.ok(/terlalu besar/.test(lastBody()), 'bukti > 5 MB ditolak');
    assert.equal(db.getJbOrder(order.id).proofPath, beforePath, 'bukti lama tidak tertimpa');
    await manager.closeAll();
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 15: flush DB setelah PAID bertahan, order PENDING lewat 24 jam jadi EXPIRED', async () => {
  const { manager } = newJbManager();
  const ownerJid = '6287700000700@s.whatsapp.net';
  const bot = '6287700000701';
  await ensureJbGateway(bot);
  const created = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, planId: 'mingguan', method: 'auto', api });
  assert.equal(created.ok, true, created.error || '');
  const dbFile = process.env.DATABASE_FILE || 'data/smoke-db.json';
  let disk = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  assert.ok(disk.jbOrders[created.order.id], 'order baru langsung ditulis sinkron');

  const paid = await jbPayment.handleJadibotWebhook({ event: { refId: created.order.payment_ref, status: 'paid', price: 15000, amount: 16000 }, api, manager });
  assert.equal(paid.ok, true, JSON.stringify(paid));
  const expiresAt = db.getJbInstance(bot).expiresAt;
  disk = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  assert.equal(disk.jbOrders[created.order.id].status, 'PAID', 'status PAID tertulis ke disk');
  assert.equal(disk.jbInstances[bot].expiresAt, expiresAt, 'expiresAt tertulis ke disk');
  assert.equal(disk.jbInstances[bot].status, 'ACTIVE');

  // Order manual PENDING lewat 24 jam -> EXPIRED + notifikasi.
  const oldManual = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000702', planId: 'mingguan', method: 'manual', api })).order;
  db.updateJbOrder(oldManual.id, { createdAt: Date.now() - 25 * 3_600_000 });
  // Order otomatis PENDING lewat 24 jam -> EXPIRED dan tidak dipolling lagi.
  await ensureJbGateway('6287700000703');
  const oldAuto = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000703', planId: 'mingguan', method: 'auto', api })).order;
  db.updateJbOrder(oldAuto.id, { createdAt: Date.now() - 25 * 3_600_000 });
  jbMainSent.length = 0;
  const result = await jbPayment.checkJadibotExpiry({ manager });
  assert.ok(result.expiredOrders >= 2, 'order lama ditandai expired');
  assert.equal(db.getJbOrder(oldManual.id).status, 'EXPIRED');
  assert.equal(db.getJbOrder(oldAuto.id).status, 'EXPIRED');
  assert.ok(jbMainSent.some((entry) => /kedaluwarsa/.test(entry.content.text || '') && entry.content.text.includes(oldManual.id)), 'user manual diberi tahu');
  await manager.closeAll();
});

await test('jadibot 16: stopjadibotall menghitung target dari manager dan hanya menutup socket target', async () => {
  const a = newJbManager();
  const b = newJbManager();
  const x = '6287700000901';
  const y = '6287700000902';
  const z = '6287700000903';
  const w = '6287700000904';
  // Bersihkan status record lama agar hitungan target pasti.
  for (const record of db.listJbInstances()) {
    if (![x, y, z, w].includes(record.key)) db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
  }
  const sockX = await pairAndOpen(a.manager, a.fake, x, { withFile: true });
  const sockY = await pairAndOpen(a.manager, a.fake, y, { withFile: true });
  // Socket X masih tersambung walau status DB belum final.
  db.setJbInstance(x, { status: 'STOPPED_OWNER' });
  // Record Z aktif tanpa socket.
  db.setJbInstance(z, { ownerJid: `${z}@s.whatsapp.net`, number: z, status: 'ACTIVE', plan: 'bulanan', trialUsed: true, expiresAt: Date.now() + 5 * 86_400_000 });
  // Manager B punya socket sendiri yang tidak boleh ikut ditutup.
  const sockW = await pairAndOpen(b.manager, b.fake, w, { withFile: true });
  // Socket W milik manager lain; status DB-nya belum final sehingga bukan target manager A.
  db.setJbInstance(w, { status: 'STOPPED_OWNER' });
  const targets = a.manager.listStopTargets().map((item) => item.key).sort();
  assert.deepEqual(targets, [x, y, z].sort(), 'target dari manager termasuk socket non-final dan record aktif');
  const result = await a.manager.stopAll({ reason: 'uji stopall' });
  assert.equal(result.total, 3);
  assert.equal(result.stopped, 3);
  assert.equal(result.failed.length, 0);
  assert.deepEqual(result.numbers.slice().sort(), [x, y, z].sort());
  assert.equal(sockX.closed, true);
  assert.equal(sockY.closed, true);
  assert.equal(sockW.closed, false, 'socket manager lain tidak ikut ditutup');
  assert.ok(b.manager.getInstance(w), 'instance manager lain tetap ada');
  for (const n of [x, y, z]) {
    const rec = db.getJbInstance(n);
    assert.equal(rec.status, 'STOPPED_OWNER');
    assert.ok(rec.stoppedAt, 'stoppedAt tercatat');
    assert.equal(rec.stoppedBy, 'owner');
    assert.equal(rec.stopReason, 'uji stopall');
  }
  assert.equal(db.getJbInstance(w).status, 'STOPPED_OWNER', 'record instance lain tidak berubah');
  assert.equal(db.getJbInstance(w).stopReason || '', '', 'instance lain tidak ikut dihentikan');
  await a.manager.closeAll();
  await b.manager.closeAll();
});

await test('jadibot 17: alur QR meminta nomor target bot dan kebijakan trial per nomor/pemilik', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  const prevScope = config.jadibot.trialScope;
  try {
    const owner = '6287700000800';
    const ownerJid = `${owner}@s.whatsapp.net`;
    const bot = '6287700000801';
    const ctx = makeCtx(ownerJid);
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: 'jb:qr' });
    assert.ok(/Kirim nomor bot/.test(lastBody()), 'QR meminta nomor target dulu');
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: bot, message: ctx.message });
    // Daftar pilihan dikirim dulu sebelum QR/pairing dimulai.
    assert.equal(fake.created.length, 0, 'belum ada socket sebelum pilihan paket');
    assert.ok(JSON.stringify(sent).includes(`jb:go:qr:trial:${bot}`), 'opsi trial tampil sebelum QR');
    assert.ok(JSON.stringify(sent).includes(`jb:go:qr:mingguan:${bot}`), 'opsi 1 minggu tampil sebelum QR');
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:qr:mingguan:${bot}` });
    assert.ok(/QR untuk nomor/.test(lastBody()), 'QR dimulai setelah pilih paket');
    const sockQr = fake.created[fake.created.length - 1];
    assert.equal(sockQr.number, bot, 'socket memakai nomor target');
    assert.ok(sockQr.sessionDir.endsWith(bot), 'folder sesi memakai nomor target');
    const recQr = db.getJbInstance(bot);
    assert.equal(recQr.number, bot);
    assert.equal(recQr.ownerJid, ownerJid, 'pemilik tersimpan terpisah dari nomor bot');
    assert.equal(recQr.pendingPlan, 'mingguan', 'paket terpilih tersimpan');
    jbMainSent.length = 0;
    sockQr.emit('qr', 'qr-target');
    await sleep(15);
    const qrImage = jbMainSent.find((entry) => Buffer.isBuffer(entry.content.image));
    assert.ok(qrImage, 'QR terkirim');
    assert.ok(qrImage.content.caption.includes(`Nomor bot: *${bot}*`), 'caption QR menampilkan nomor target');
    await manager.closeAll();
    db.setJbInstance(bot, { status: 'STOPPED_OWNER' });

    // Nomor target tidak valid ditolak sebelum socket dibuat.
    await jbPlugin.onList(ctx, { id: 'jb:qr' });
    const before = fake.created.length;
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: '12345', message: ctx.message });
    assert.ok(/tidak valid/.test(lastBody()), 'nomor target tidak valid ditolak');
    assert.equal(fake.created.length, before, 'tidak ada socket dibuat');

    const openFor = async (ownerJidValue, botNumber) => {
      const started = await manager.startPairing({ userJid: ownerJidValue, number: botNumber });
      assert.equal(started.ok, true, started.error || '');
      const s = fake.created[fake.created.length - 1];
      s.emit('qr', 'q');
      await sleep(10);
      s.emit('open');
      await sleep(10);
      return s;
    };

    // Scope owner: satu pemilik hanya sekali trial (dipilih manual setelah tertaut).
    config.jadibot.trialScope = 'owner';
    const ownerA = '6287700000810@s.whatsapp.net';
    const ownerB = '6287700000820@s.whatsapp.net';
    fc1: {
      const firstSock = await openFor(ownerA, '6287700000811');
      assert.equal(db.getJbInstance('6287700000811').status, 'PENDING', 'tidak langsung trial');
      assert.equal(firstSock.closed, false, 'socket tetap siap memilih paket');
      assert.equal((await manager.startTrial({ ownerJid: ownerA, number: '6287700000811' })).ok, true);
      assert.equal(db.getJbInstance('6287700000811').status, 'TRIAL');
      assert.equal(db.getJbInstance('6287700000811').trialScope, 'owner');
      await openFor(ownerA, '6287700000812');
      const secondTrial = await manager.startTrial({ ownerJid: ownerA, number: '6287700000812' });
      assert.equal(secondTrial.ok, false, 'pemilik sama tidak dapat trial kedua');
      assert.match(secondTrial.error, /sudah pernah dipakai/);
      assert.notEqual(db.getJbInstance('6287700000812').status, 'TRIAL');
      await openFor(ownerB, '6287700000821');
      assert.equal((await manager.startTrial({ ownerJid: ownerB, number: '6287700000821' })).ok, true);
      assert.equal(db.getJbInstance('6287700000821').status, 'TRIAL', 'pemilik lain tetap dapat trial');
      await manager.closeAll();
    }

    // Scope number (default): nomor bot lain milik pemilik sama tetap dapat trial.
    config.jadibot.trialScope = 'number';
    await openFor(ownerA, '6287700000813');
    assert.equal((await manager.startTrial({ ownerJid: ownerA, number: '6287700000813' })).ok, true);
    assert.equal(db.getJbInstance('6287700000813').status, 'TRIAL', 'trial per nomor bot');
    assert.equal(db.getJbInstance('6287700000813').trialScope, 'number');

    // Tombol/list pilihan: pick trial mengaktifkan trial, pick paket menampilkan metode bayar dengan nomor bot.
    await openFor(ownerA, '6287700000814');
    const ctxPick = makeCtx(ownerA);
    sent.length = 0;
    await jbPlugin.onList(ctxPick, { id: 'jb:pick:trial:6287700000814' });
    assert.match(lastBody(), /Trial gratis untuk \*6287700000814\*/);
    assert.equal(db.getJbInstance('6287700000814').status, 'TRIAL');
    await openFor(ownerA, '6287700000815');
    sent.length = 0;
    await jbPlugin.onList(ctxPick, { id: 'jb:pick:mingguan:6287700000815' });
    assert.ok(/Harga: \*Rp\s?15\.000\*/.test(lastBody()), 'detail paket 1 minggu tampil');
    assert.ok(sent.some((m) => JSON.stringify(m).includes('jb:buy:mingguan:auto:6287700000815')), 'tombol bayar membawa nomor bot');
    assert.notEqual(db.getJbInstance('6287700000815').status, 'TRIAL', 'pilih paket tidak mengaktifkan trial');
    await manager.closeAll();
    for (const n of ['6287700000811', '6287700000812', '6287700000821', '6287700000813', '6287700000814', '6287700000815']) {
      db.setJbInstance(n, { status: 'STOPPED_OWNER' });
    }
  } finally {
    config.jadibot.trialScope = prevScope;
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 17b: daftar pilihan sebelum pairing, trial otomatis setelah tertaut, paket terpilih lanjut bayar', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const owner = '6287700000830';
    const ownerJid = `${owner}@s.whatsapp.net`;
    const ctx = makeCtx(ownerJid);
    const botTrial = '6287700000831';

    // Pairing Code: setelah nomor dikirim, daftar pilihan muncul dulu, belum ada socket.
    await jbPlugin.onList(ctx, { id: 'jb:pairing' });
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botTrial, message: ctx.message });
    assert.equal(fake.created.length, 0, 'pairing belum dimulai sebelum pilih paket');
    const rows = lastRows();
    assert.ok(rows.some((row) => row.id === `jb:go:pairing:trial:${botTrial}`), 'opsi trial tampil');
    assert.ok(rows.some((row) => row.id === `jb:go:pairing:bulanan:${botTrial}`), 'opsi 1 bulan tampil');
    assert.equal(db.getJbInstance(botTrial), null, 'record belum dibuat sebelum pilih paket');

    // Pilih Trial: pairing mulai, trial diaktifkan otomatis setelah nomor tertaut.
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:trial:${botTrial}` });
    assert.ok(/Menyiapkan kode pairing/.test(lastBody()), 'pairing dimulai setelah pilih trial');
    const sockTrial = fake.created[fake.created.length - 1];
    assert.equal(sockTrial.number, botTrial);
    assert.equal(db.getJbInstance(botTrial).pendingPlan, 'trial');
    jbMainSent.length = 0;
    sockTrial.emit('qr', 'qr-trial');
    await sleep(10);
    sockTrial.emit('open');
    await sleep(20);
    const recTrial = db.getJbInstance(botTrial);
    assert.equal(recTrial.status, 'TRIAL', 'trial aktif otomatis setelah memilih trial lalu tertaut');
    assert.equal(recTrial.trialUsed, true);
    assert.equal(recTrial.pendingPlan, '', 'pendingPlan dibersihkan');
    assert.ok(jbMainSent.some((entry) => /Trial gratis aktif/.test(entry.content.text || '')), 'konfirmasi trial terkirim');
    await manager.closeAll();
    db.setJbInstance(botTrial, { status: 'STOPPED_OWNER' });

    // Nomor yang trial-nya sudah dipakai tidak menampilkan opsi trial lagi.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibot pairing ${botTrial}`, message: ctx.message });
    const rowsUsed = lastRows();
    assert.ok(!rowsUsed.some((row) => row.id.includes(':trial:')), 'opsi trial disembunyikan bila sudah dipakai');
    assert.ok(rowsUsed.some((row) => row.id === `jb:go:pairing:mingguan:${botTrial}`), 'opsi paket tetap ada');

    // Pilih paket berbayar: pairing tetap jalan, setelah tertaut muncul tombol bayar dengan nomor bot.
    const botPaid = '6287700000832';
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibot pairing ${botPaid}`, message: ctx.message });
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:mingguan:${botPaid}` });
    const sockPaid = fake.created[fake.created.length - 1];
    assert.equal(sockPaid.number, botPaid);
    jbMainSent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:mingguan:${botPaid}` });
    assert.ok(/sedang|berjalan|Menyiapkan|IN_PROGRESS|Terlalu/.test(lastBody()) || lastBody().includes('❌'), 'permintaan ganda ditolak');
    sockPaid.emit('qr', 'qr-paid');
    await sleep(10);
    sockPaid.emit('open');
    await sleep(20);
    const recPaid = db.getJbInstance(botPaid);
    assert.equal(recPaid.status, 'PENDING', 'paket berbayar belum aktif sebelum bayar');
    const payMsg = jbMainSent.find((entry) => JSON.stringify(entry.content).includes(`jb:buy:mingguan:auto:${botPaid}`));
    assert.ok(payMsg, 'tombol bayar otomatis terkirim setelah tertaut');
    assert.ok(JSON.stringify(payMsg.content).includes(`jb:buy:mingguan:manual:${botPaid}`), 'tombol transfer manual terkirim');
    jbMainSent.length = 0;
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:mingguan:${botPaid}` });
    assert.ok(
      jbMainSent.some((entry) => JSON.stringify(entry.content).includes(`jb:buy:mingguan:auto:${botPaid}`)),
      'pilihan paket dikirim ulang saat bot tertaut menunggu pembayaran'
    );
    assert.ok(/menunggu pilihan paket/.test(lastBody()), 'pemberitahuan menunggu pilihan paket');
    await manager.closeAll();
    db.setJbInstance(botPaid, { status: 'STOPPED_OWNER' });
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 18: panel admin (token via form/header, tanpa query, CSRF, rate limit, bukti, stop dengan alasan)', async () => {
  const http = await import('node:http');
  const { createJadibotAdminHandler } = await import('../src/services/jadibot/adminPanel.js');
  const { manager } = newJbManager();
  const adminToken = 'smoke-admin-token-123';
  const proofDir = 'data/smoke-jadibot/proofs-admin';
  const cfg = { ...config, jadibot: { ...config.jadibot, adminToken, proofDir, adminHost: '127.0.0.1' } };
  const handler = createJadibotAdminHandler({ manager, config: cfg, logger });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const request = (method, path, { headers = {}, body = null } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', reject);
      if (body !== null) req.write(body);
      req.end();
    });
  try {
    // Siapkan instance aktif dan order manual dengan bukti gambar.
    for (const record of db.listJbInstances()) {
      if (record.key !== '6287700000950') db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
    }
    db.setJbInstance('6287700000950', {
      ownerJid: '6287700000950@s.whatsapp.net',
      number: '6287700000950',
      status: 'ACTIVE',
      plan: 'mingguan',
      trialUsed: true,
      expiresAt: Date.now() + 5 * 86_400_000
    });
    const order = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: '6287700000960@s.whatsapp.net', number: '6287700000961', planId: 'mingguan', method: 'manual', api })).order;
    fs.mkdirSync(proofDir, { recursive: true });
    const proofFile = `${proofDir}/${order.id}.jpg`;
    fs.writeFileSync(proofFile, Buffer.from('admin-proof-bytes'));
    db.updateJbOrder(order.id, { bukti: 'image', proofType: 'image', proofPath: proofFile, proofAt: Date.now() });

    let res = await request('GET', '/');
    assert.equal(res.status, 200);
    assert.ok(res.body.toString().includes('Token admin'), 'tanpa sesi menampilkan form login');
    res = await request('GET', `/?token=${adminToken}`);
    assert.equal(res.status, 401, 'token di query string ditolak');
    res = await request('POST', '/login', { body: 'token=salah', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.equal(res.status, 401);
    res = await request('POST', '/login', { body: `token=${adminToken}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.equal(res.status, 303, 'login berhasil redirect');
    const cookie = String(res.headers['set-cookie'] || '').split(';')[0];
    assert.ok(cookie.startsWith('jadibot_admin='), 'cookie sesi HttpOnly diset');
    assert.ok(/HttpOnly/i.test(String(res.headers['set-cookie'])), 'cookie HttpOnly');

    res = await request('GET', '/', { headers: { Cookie: cookie } });
    const page = res.body.toString();
    assert.equal(res.status, 200);
    assert.ok(page.includes(order.id) && page.includes(`/proof?id=${order.id}`), 'panel menampilkan order dan bukti');
    const csrf = (page.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    assert.ok(csrf, 'nonce CSRF ada di form');

    // Bukti hanya untuk pemegang sesi/token.
    res = await request('GET', `/proof?id=${order.id}`);
    assert.equal(res.status, 401, 'bukti tanpa token ditolak');
    res = await request('GET', `/proof?id=${order.id}`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.body.toString(), 'admin-proof-bytes');
    assert.equal(res.headers['content-type'], 'image/jpeg');
    const headerRes = await request('GET', `/proof?id=${order.id}`, { headers: { 'x-admin-token': adminToken } });
    assert.equal(headerRes.status, 200, 'header x-admin-token diterima');

    // CSRF wajib untuk aksi berbasis sesi.
    res = await request('POST', '/stop-all', { headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
    assert.equal(res.status, 403, 'aksi tanpa CSRF ditolak');
    res = await request('POST', '/stop-all', {
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `_csrf=${csrf}`
    });
    assert.equal(res.status, 303, 'aksi sukses redirect memuat ulang halaman');
    res = await request('GET', '/', { headers: { Cookie: cookie } });
    assert.ok(res.body.toString().includes('Stop semua:'), 'pesan hasil tampil di halaman');
    const stopped = db.getJbInstance('6287700000950');
    assert.equal(stopped.status, 'STOPPED_OWNER');
    assert.equal(stopped.stopReason, 'Stop semua dari panel admin');
    assert.ok(stopped.stoppedAt);

    // Rate limit percobaan auth gagal.
    let limited = false;
    for (let i = 0; i < 12; i += 1) {
      const attempt = await request('POST', '/login', { body: 'token=tebakan', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (attempt.status === 429) {
        limited = true;
        break;
      }
    }
    assert.equal(limited, true, 'percobaan login gagal dibatasi');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await manager.closeAll();
  }
});

await test('jadibot 19: F17 key gateway divalidasi, disimpan terenkripsi, masked, rate limit, perintah owner', async () => {
  const vault = await import('../src/services/jadibot/gatewayVault.js');
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const owner = '6287700001100';
    const ownerJid = `${owner}@s.whatsapp.net`;
    const bot = '6287700001101';
    db.setJbInstance(bot, {
      ownerJid,
      ownerNumber: owner,
      number: bot,
      status: 'ACTIVE',
      plan: 'bulanan',
      trialUsed: true,
      expiresAt: Date.now() + 30 * 86_400_000
    });
    const fullKey = 'sk_live_ABCDEFGH1234';
    const ctx = makeCtx(ownerJid);

    // Panduan tidak memuat key dan menyebut API key wajib.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: '!jadibotkey', message: ctx.message });
    assert.ok(/API Key Payment Gateway/.test(lastBody()) && /sekalipay/.test(lastBody()), 'panduan tampil');
    assert.ok(/rahasia/i.test(lastBody()));
    assert.ok(/wajib/i.test(lastBody()), 'panduan menyebut API key wajib');

    // Sebelum key diatur, status menampilkan pesan jelas.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: '!jadibotkey status', message: ctx.message });
    assert.ok(/Anda belum mengatur API key/.test(lastBody()), `status tanpa key: ${lastBody()}`);

    // Set key valid: tersimpan ciphertext, balasan hanya masked.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibotkey set sekalipay https://gw-user.test/api ${fullKey}`, message: ctx.message });
    const okReply = lastBody();
    assert.ok(/tersimpan/.test(okReply) && okReply.includes('sk_live_••••1234'), `balasan masked: ${okReply}`);
    assert.ok(!okReply.includes(fullKey), 'key penuh tidak pernah muncul di balasan');
    const rec = db.getJbInstance(bot);
    assert.equal(rec.gateway.enabled, true);
    assert.ok(rec.gateway.apiKeyCipher && rec.gateway.apiKeyCipher !== fullKey, 'key disimpan sebagai ciphertext');
    assert.ok(!JSON.stringify(rec.gateway).includes(fullKey), 'tidak ada plaintext di record');
    assert.equal(vault.decryptGatewayApiKey(rec.gateway), fullKey, 'ciphertext bisa didekripsi');
    const disk = JSON.parse(fs.readFileSync(process.env.DATABASE_FILE || 'data/smoke-db.json', 'utf8'));
    assert.ok(!JSON.stringify(disk.jbInstances[bot]).includes(fullKey), 'tidak ada plaintext di file DB');
    const balanceReq = mock.requests[mock.requests.length - 1];
    assert.equal(balanceReq.method, 'GET');
    assert.equal(balanceReq.path, '/v1/balance');
    assert.equal(balanceReq.apiKey, fullKey, 'uji koneksi memakai key user');

    // Status menampilkan masked + saldo, tanpa key penuh.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: '!jadibotkey status', message: ctx.message });
    const statusReply = lastBody();
    assert.ok(statusReply.includes('sk_live_••••1234') && /aktif/.test(statusReply) && /saldo/i.test(statusReply), `status: ${statusReply}`);
    assert.ok(!statusReply.includes(fullKey));

    // Key invalid ditolak, DB tidak berubah.
    const cipherBefore = rec.gateway.apiKeyCipher;
    const badKey = 'bad_key_INVALID9999';
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibotkey set sekalipay https://gw-user.test/api ${badKey}`, message: ctx.message });
    assert.ok(/gagal diuji/.test(lastBody()), `key invalid ditolak: ${lastBody()}`);
    assert.ok(!lastBody().includes(badKey), 'key invalid tidak di-echo');
    assert.ok(!/INVALID_API_KEY|invalid key/.test(lastBody()), 'body error gateway tidak bocor ke chat');
    assert.equal(db.getJbInstance(bot).gateway.apiKeyCipher, cipherBefore, 'DB tidak berubah saat key gagal');

    // Format key salah ditolak.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: '!jadibotkey set sekalipay https://gw-user.test/api abc', message: ctx.message });
    assert.ok(/Format API key tidak valid/.test(lastBody()));

    // Rate limit: total 5 percobaan, percobaan ke-6 ditolak.
    for (let i = 0; i < 2; i += 1) {
      await jbPlugin.onMessage(ctx, { text: `!jadibotkey set sekalipay https://gw-user.test/api ${badKey}`, message: ctx.message });
    }
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibotkey set sekalipay https://gw-user.test/api ${fullKey}`, message: ctx.message });
    assert.ok(/Terlalu banyak percobaan/.test(lastBody()), 'percobaan set key dibatasi');

    // Owner bisa on/off/reset key instance milik user lain, tanpa melihat key.
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: `!jadibotkey ${bot} off`, message: ownerCtx.message });
    assert.ok(/dinonaktifkan/.test(lastBody()));
    assert.equal(db.getJbInstance(bot).gateway.enabled, false);
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: `!jadibotkey ${bot} on`, message: ownerCtx.message });
    assert.ok(/diaktifkan/.test(lastBody()) && lastBody().includes('sk_live_••••1234'));
    assert.equal(db.getJbInstance(bot).gateway.enabled, true);
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: '!listjadibot', message: ownerCtx.message });
    assert.ok(/gateway: sendiri/.test(lastBody()), 'listjadibot menampilkan gateway sendiri');
    // Non-owner ditolak untuk perintah owner.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibotkey ${bot} off`, message: ctx.message });
    assert.ok(/khusus owner/.test(lastBody()));
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: `!jadibotkey ${bot} reset`, message: ownerCtx.message });
    assert.ok(/dihapus/.test(lastBody()));
    const reset = db.getJbInstance(bot).gateway;
    assert.equal(reset.apiKeyCipher, '');
    assert.equal(reset.masked, '');
    assert.equal(reset.enabled, false);
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 20: F17 invoice pakai client instance; tanpa/off/reset/rusak key ditolak "Anda belum mengatur API key"; paidVia dan komisi', async () => {
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  const prevCommission = config.jadibot.commissionPercent;
  const prevSecret = config.payment.webhook.secret;
  const owner = '6287700001200';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const bot = '6287700001201';
  const key20 = 'inst_live_KEY20ABCD';
  const secret20 = 'whsec-inst-20-secret';
  const globalSecret = 'global-secret-20';
  db.setJbInstance(bot, {
    ownerJid,
    ownerNumber: owner,
    number: bot,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: Date.now() + 30 * 86_400_000
  });
  try {
    // Tanpa API key: order otomatis ditolak dengan pesan jelas, tanpa order/tagihan.
    const topupsBefore = mock.topups.size;
    const noKey = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto', api });
    assert.equal(noKey.ok, false);
    assert.ok(/Anda belum mengatur API key/.test(noKey.error), `pesan tanpa key: ${noKey.error}`);
    assert.equal(mock.topups.size, topupsBefore, 'tidak ada tagihan dibuat tanpa API key');

    const saved = await jbPayment.testAndSaveInstanceGateway({
      number: bot,
      provider: 'sekalipay',
      baseUrl: 'https://gw20.test/api',
      apiKey: key20,
      webhookSecret: secret20
    });
    assert.equal(saved.ok, true, saved.error || '');
    assert.equal(saved.masked, 'inst_live_••••ABCD');

    // Invoice otomatis memakai client instance (baseUrl + key instance).
    const created = await jbPayment.createJbOrder({
      type: 'bot',
      ownerJid,
      number: bot,
      botNumber: bot,
      planId: 'mingguan',
      method: 'auto',
      api
    });
    assert.equal(created.ok, true, created.error || '');
    assert.equal(created.order.gatewayVia, 'instance');
    assert.equal(created.order.instance_number, bot, 'metadata order memuat instance_number');
    const instanceInvoiceReq = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/balance').pop();
    assert.equal(instanceInvoiceReq.apiKey, key20, 'invoice dibuat dengan key instance');

    // Bayar lewat webhook bersignature secret instance; komisi 10% dicatat.
    config.jadibot.commissionPercent = 10;
    config.payment.webhook.secret = globalSecret;
    const topup = mock.topups.get(created.order.payment_ref);
    topup.data.status = 'paid';
    const signWith = (secret, payload) => crypto.createHmac('sha256', secret).update(payload).digest('hex');
    const payload = JSON.stringify({ id: 'evt-gw-20', data: { ref_id: created.order.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    const paid = await handleWebhook({ payload, signature: signWith(secret20, payload), api });
    assert.equal(paid.ok, true, JSON.stringify(paid));
    const paidOrder = db.getJbOrder(created.order.id);
    assert.equal(paidOrder.status, 'PAID');
    assert.equal(paidOrder.paidVia, 'instance');
    assert.equal(paidOrder.commissionPercent, 10);
    assert.equal(paidOrder.commissionAmount, 1500);

    // Off: order otomatis ditolak; tidak kembali ke gateway bot utama.
    const ctx = makeCtx(ownerJid);
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: '!jadibotkey off', message: ctx.message });
    assert.ok(/dinonaktifkan/.test(lastBody()) && /API key/.test(lastBody()), 'balasan off menjelaskan order otomatis ditolak');
    const topupsBeforeOff = mock.topups.size;
    const createdOff = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto', api });
    assert.equal(createdOff.ok, false);
    assert.ok(/Anda belum mengatur API key/.test(createdOff.error), `off ditolak: ${createdOff.error}`);
    assert.equal(mock.topups.size, topupsBeforeOff, 'tidak ada tagihan saat gateway nonaktif');

    // Reset: ciphertext dihapus, order otomatis ditolak sampai key diatur lagi.
    await jbPlugin.onMessage(ctx, { text: '!jadibotkey reset', message: ctx.message });
    const resetRec = db.getJbInstance(bot).gateway;
    assert.equal(resetRec.apiKeyCipher, '');
    assert.equal(resetRec.webhookSecretCipher || '', '');
    const createdReset = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto', api });
    assert.equal(createdReset.ok, false);
    assert.ok(/Anda belum mengatur API key/.test(createdReset.error), `reset ditolak: ${createdReset.error}`);

    // Key rusak (ciphertext korup): error ramah, bukan crash dan bukan fallback owner.
    db.setJbInstance(bot, {
      gateway: {
        enabled: true,
        provider: 'sekalipay',
        baseUrl: 'https://gw20.test/api',
        apiKeyCipher: 'rusak-sekali',
        apiKeyIv: 'rusak',
        apiKeyTag: 'rusak',
        masked: 'rusak',
        updatedAt: Date.now()
      }
    });
    const createdBroken = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto', api });
    assert.equal(createdBroken.ok, false);
    assert.ok(/Anda belum mengatur API key/.test(createdBroken.error), `key rusak ditolak: ${createdBroken.error}`);
    assert.equal(mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/balance').pop().apiKey, key20, 'tidak ada tagihan baru lewat gateway owner');
  } finally {
    config.jadibot.commissionPercent = prevCommission;
    config.payment.webhook.secret = prevSecret;
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 21: F17 webhook secret instance diverifikasi; signature salah ditolak tanpa mengunci event', async () => {
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  const prevSecret = config.payment.webhook.secret;
  const owner = '6287700001300';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const bot = '6287700001301';
  const bot2 = '6287700001311';
  const key21 = 'inst_live_KEY21WXYZ';
  const instSecret = 'secret-inst-21-abcdef';
  const globalSecret = 'global-secret-21';
  config.payment.webhook.secret = globalSecret;
  for (const b of [bot, bot2]) {
    db.setJbInstance(b, {
      ownerJid,
      ownerNumber: owner,
      number: b,
      status: 'ACTIVE',
      plan: 'bulanan',
      trialUsed: true,
      expiresAt: Date.now() + 30 * 86_400_000
    });
  }
  try {
    const saved = await jbPayment.testAndSaveInstanceGateway({
      number: bot,
      provider: 'sekalipay',
      baseUrl: 'https://gw21.test/api',
      apiKey: key21,
      webhookSecret: instSecret
    });
    assert.equal(saved.ok, true, saved.error || '');
    const rawGateway = JSON.stringify(db.getJbInstance(bot).gateway);
    assert.ok(!rawGateway.includes(instSecret), 'webhook secret tidak tersimpan polos');

    const signWith = (secret, payload) => crypto.createHmac('sha256', secret).update(payload).digest('hex');
    // Signature secret instance diterima walau berbeda dari secret global.
    const order1 = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto', api })).order;
    mock.topups.get(order1.payment_ref).data.status = 'paid';
    const payload1 = JSON.stringify({ id: 'evt-wh-21', data: { ref_id: order1.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    const res1 = await handleWebhook({ payload: payload1, signature: signWith(instSecret, payload1), api });
    assert.equal(res1.ok, true, JSON.stringify(res1));
    assert.equal(db.getJbOrder(order1.id).status, 'PAID');
    assert.equal(db.getJbOrder(order1.id).paidVia, 'instance');

    // Signature salah (secret global) ditolak dan event tidak ditandai selesai.
    const order2 = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto', api })).order;
    mock.topups.get(order2.payment_ref).data.status = 'paid';
    const payload2 = JSON.stringify({ id: 'evt-wh-21-bad', data: { ref_id: order2.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    const res2 = await handleWebhook({ payload: payload2, signature: signWith(globalSecret, payload2), api });
    assert.equal(res2.ok, false);
    assert.equal(res2.error, 'INVALID_SIGNATURE');
    assert.equal(db.getJbOrder(order2.id).status, 'PENDING');
    assert.equal(db.hasWebhookEvent('evt-wh-21-bad'), false, 'event gagal tidak dikunci');
    // Retry dengan signature benar (event ID sama) tetap bisa diproses.
    const res2b = await handleWebhook({ payload: payload2, signature: signWith(instSecret, payload2), api });
    assert.equal(res2b.ok, true, JSON.stringify(res2b));
    assert.equal(db.getJbOrder(order2.id).status, 'PAID');
    // Panggilan langsung handleJadibotWebhook dengan signature salah juga ditolak.
    const directBad = await jbPayment.handleJadibotWebhook({
      event: { refId: order2.payment_ref, status: 'paid', price: 15000, amount: 16000 },
      api,
      manager,
      payload: payload2,
      signature: 'deadbeef'
    });
    assert.equal(directBad.ok, false);
    assert.equal(directBad.error, 'INVALID_SIGNATURE');

    // Instance dengan key aktif tanpa webhook secret memakai secret global owner.
    const saved2 = await jbPayment.testAndSaveInstanceGateway({
      number: bot2,
      provider: 'sekalipay',
      baseUrl: 'https://gw21.test/api',
      apiKey: 'inst_live_KEY21B222'
    });
    assert.equal(saved2.ok, true);
    const order3 = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot2, botNumber: bot2, planId: 'mingguan', method: 'auto', api })).order;
    assert.equal(order3.gatewayVia, 'instance');
    mock.topups.get(order3.payment_ref).data.status = 'paid';
    const payload3 = JSON.stringify({ id: 'evt-wh-21-global', data: { ref_id: order3.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    const res3 = await handleWebhook({ payload: payload3, signature: signWith(globalSecret, payload3), api });
    assert.equal(res3.ok, true, JSON.stringify(res3));
    assert.equal(db.getJbOrder(order3.id).status, 'PAID');
    assert.equal(db.getJbOrder(order3.id).paidVia, 'instance');
  } finally {
    config.payment.webhook.secret = prevSecret;
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 22: F17 panel admin gateway (masked, set manual, reset) dan stop hapus sesi menghapus key serta menolak order otomatis', async () => {
  const http = await import('node:http');
  const vault = await import('../src/services/jadibot/gatewayVault.js');
  const { createJadibotAdminHandler } = await import('../src/services/jadibot/adminPanel.js');
  const { manager } = newJbManager();
  const adminToken = 'smoke-admin-token-gw';
  const cfg = { ...config, jadibot: { ...config.jadibot, adminToken, adminHost: '127.0.0.1' } };
  const handler = createJadibotAdminHandler({ manager, config: cfg, logger });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const request = (method, path, { headers = {}, body = null } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', reject);
      if (body !== null) req.write(body);
      req.end();
    });
  const owner = '6287700001400';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const bot = '6287700001401';
  const fullKey = 'sk_live_PANELKEY9999';
  const webhookSecret = 'panel-webhook-secret-22';
  for (const record of db.listJbInstances()) {
    if (record.key !== bot) db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
  }
  db.setJbInstance(bot, {
    ownerJid,
    ownerNumber: owner,
    number: bot,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: Date.now() + 20 * 86_400_000
  });
  try {
    const saved = await jbPayment.testAndSaveInstanceGateway({
      number: bot,
      provider: 'sekalipay',
      baseUrl: 'https://gw22.test/api',
      apiKey: fullKey,
      webhookSecret
    });
    assert.equal(saved.ok, true, saved.error || '');

    const login = await request('POST', '/login', {
      body: `token=${adminToken}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
    const cookie = String(login.headers['set-cookie'] || '').split(';')[0];
    const formHeaders = { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' };
    let res = await request('GET', '/', { headers: { Cookie: cookie } });
    const page = res.body.toString();
    assert.ok(page.includes('sk_live_••••9999'), 'panel menampilkan key masked');
    assert.ok(page.includes('webhook secret: ada'));
    assert.ok(!page.includes(fullKey), 'panel tidak pernah memuat key penuh');
    assert.ok(!page.includes(db.getJbInstance(bot).gateway.apiKeyCipher), 'ciphertext tidak ditampilkan');
    assert.ok(!page.includes(webhookSecret), 'webhook secret tidak ditampilkan');
    assert.ok(!/lihat key/i.test(page), 'tidak ada tombol lihat key');
    const csrf = (page.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    assert.ok(csrf);

    // Reset lewat panel.
    res = await request('POST', '/gateway', {
      headers: formHeaders,
      body: `_csrf=${csrf}&number=${bot}&action=reset`
    });
    assert.equal(res.status, 303);
    res = await request('GET', '/', { headers: { Cookie: cookie } });
    assert.ok(/Key gateway .* dihapus/.test(res.body.toString()), 'pesan hasil reset tampil');
    assert.equal(db.getJbInstance(bot).gateway.apiKeyCipher, '');
    assert.equal(db.getJbInstance(bot).gateway.enabled, false);

    // Set manual lewat panel: tersimpan terenkripsi, balasan hanya masked.
    res = await request('POST', '/gateway', {
      headers: formHeaders,
      body:
        `_csrf=${csrf}&number=${bot}&action=set&provider=sekalipay&baseUrl=${encodeURIComponent('https://gw22.test/api')}` +
        `&apiKey=${encodeURIComponent(fullKey)}&webhookSecret=${encodeURIComponent(webhookSecret)}`
    });
    assert.equal(res.status, 303);
    res = await request('GET', '/', { headers: { Cookie: cookie } });
    const flashPage = res.body.toString();
    assert.ok(/Key gateway .* tersimpan/.test(flashPage) && flashPage.includes('sk_live_••••9999'));
    assert.ok(!flashPage.includes(fullKey), 'pesan hasil tidak memuat key penuh');
    const rec = db.getJbInstance(bot);
    assert.equal(rec.gateway.enabled, true);
    assert.equal(vault.decryptGatewayApiKey(rec.gateway), fullKey);
    assert.equal(vault.decryptGatewayWebhookSecret(rec.gateway), webhookSecret);

    // Set manual dengan key invalid: ditolak, DB tidak berubah.
    const cipherBefore = rec.gateway.apiKeyCipher;
    res = await request('POST', '/gateway', {
      headers: formHeaders,
      body: `_csrf=${csrf}&number=${bot}&action=set&provider=sekalipay&baseUrl=${encodeURIComponent('https://gw22.test/api')}&apiKey=bad_key_PANEL0000`
    });
    assert.equal(res.status, 303);
    assert.equal(db.getJbInstance(bot).gateway.apiKeyCipher, cipherBefore);

    // Aksi on/off.
    await request('POST', '/gateway', { headers: formHeaders, body: `_csrf=${csrf}&number=${bot}&action=off` });
    assert.equal(db.getJbInstance(bot).gateway.enabled, false);
    await request('POST', '/gateway', { headers: formHeaders, body: `_csrf=${csrf}&number=${bot}&action=on` });
    assert.equal(db.getJbInstance(bot).gateway.enabled, true);

    // stopInstance dengan removeSession menghapus key dari record.
    await manager.stopInstance(bot, { removeSession: true, reason: 'uji hapus sesi' });
    const stopped = db.getJbInstance(bot).gateway;
    assert.equal(stopped.apiKeyCipher, '');
    assert.equal(stopped.webhookSecretCipher || '', '');
    assert.equal(stopped.enabled, false);
    assert.ok(!JSON.stringify(db.getJbInstance(bot)).includes(fullKey));
    // Order baru setelah key dihapus ditolak: API key wajib diatur ulang.
    const topupsBeforeStop = mock.topups.size;
    const afterStop = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto', api });
    assert.equal(afterStop.ok, false);
    assert.ok(/Anda belum mengatur API key/.test(afterStop.error), `setelah stop: ${afterStop.error}`);
    assert.equal(mock.topups.size, topupsBeforeStop, 'tidak ada tagihan memakai gateway owner');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await manager.closeAll();
  }
});

await test('jadibot 23: perintah !jadibotkey di chat bot instance (pemilik saja, validasi & simpan terenkripsi, tetap jalan saat Store nonaktif)', async () => {
  const vault = await import('../src/services/jadibot/gatewayVault.js');
  const owner = '6287700001600';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const bot = '6287700001601';
  db.setJbInstance(bot, {
    ownerJid,
    ownerNumber: owner,
    number: bot,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    storeActive: false,
    expiresAt: Date.now() + 30 * 86_400_000
  });
  const replies = [];
  const reply = (payload) => replies.push(typeof payload === 'string' ? payload : payload.text || payload.caption || '');
  const sendFrom = async (text, { jid = ownerJid, fromMe = false } = {}) => {
    replies.length = 0;
    await handleInstanceCommand({
      record: db.getJbInstance(bot),
      message: { key: { remoteJid: jid, fromMe }, message: { conversation: text } },
      reply,
      isOwnerDevice: fromMe
    });
    return replies.join('\n');
  };
  const fullKey = 'sk_live_INSTANCEKEY7777';
  const badKey = 'bad_key_INVALID9999';

  // Non-pemilik ditolak, termasuk saat Store belum aktif.
  let out = await sendFrom('!jadibotkey', { jid: '6287700009999@s.whatsapp.net' });
  assert.ok(/khusus pemilik bot/.test(out) && !/API Key Payment Gateway/.test(out), `non-pemilik ditolak: ${out}`);
  // Perintah toko tetap ditolak saat Store nonaktif.
  out = await sendFrom('!tambahproduk Kaos | 50000 | 5 | Baju');
  assert.ok(/belum aktif/.test(out), 'perintah toko tetap menunggu add-on Store');

  // Panduan tampil untuk pemilik tanpa memuat key.
  out = await sendFrom('!jadibotkey');
  assert.ok(/API Key Payment Gateway/.test(out) && /sekalipay/.test(out) && /wajib/i.test(out), `panduan: ${out}`);
  // Status sebelum key diatur.
  out = await sendFrom('!jadibotkey status');
  assert.ok(/Anda belum mengatur API key/.test(out), `status tanpa key: ${out}`);
  // Argumen kurang ditolak.
  out = await sendFrom('!jadibotkey set sekalipay https://gw-inst.test/api');
  assert.ok(/Gunakan:/.test(out), `format perintah: ${out}`);
  // Key invalid ditolak, DB tidak berubah, key tidak di-echo.
  out = await sendFrom(`!jadibotkey set sekalipay https://gw-inst.test/api ${badKey}`);
  assert.ok(/gagal diuji/.test(out), `key invalid ditolak: ${out}`);
  assert.ok(!out.includes(badKey) && !/INVALID_API_KEY|invalid key/.test(out), 'key dan error gateway tidak bocor');
  assert.equal(db.getJbInstance(bot).gateway?.apiKeyCipher || '', '', 'DB tidak berubah saat key gagal');
  // Format key salah ditolak.
  out = await sendFrom('!jadibotkey set sekalipay https://gw-inst.test/api abc');
  assert.ok(/Format API key tidak valid/.test(out), `format key: ${out}`);

  // Set key valid: tersimpan terenkripsi, balasan hanya masked, tetap saat Store nonaktif.
  out = await sendFrom(`!jadibotkey set sekalipay https://gw-inst.test/api ${fullKey}`);
  assert.ok(/tersimpan/.test(out) && out.includes('sk_live_••••7777'), `balasan set: ${out}`);
  assert.ok(!out.includes(fullKey), 'key penuh tidak pernah muncul di balasan');
  const rec = db.getJbInstance(bot);
  assert.equal(rec.storeActive, false, 'Store tetap nonaktif');
  assert.equal(rec.gateway.enabled, true);
  assert.ok(rec.gateway.apiKeyCipher && rec.gateway.apiKeyCipher !== fullKey, 'key disimpan sebagai ciphertext');
  assert.ok(!JSON.stringify(rec).includes(fullKey), 'tidak ada plaintext di record');
  assert.equal(vault.decryptGatewayApiKey(rec.gateway), fullKey, 'ciphertext bisa didekripsi');
  assert.equal(rec.gateway.masked, 'sk_live_••••7777');
  const disk = JSON.parse(fs.readFileSync(process.env.DATABASE_FILE || 'data/smoke-db.json', 'utf8'));
  assert.ok(!JSON.stringify(disk.jbInstances[bot]).includes(fullKey), 'tidak ada plaintext di file DB');
  const balanceReq = mock.requests[mock.requests.length - 1];
  assert.equal(balanceReq.method, 'GET');
  assert.equal(balanceReq.path, '/v1/balance');
  assert.equal(balanceReq.apiKey, fullKey, 'uji koneksi memakai key yang diatur');

  // Status menampilkan masked + saldo tanpa key penuh.
  out = await sendFrom('!jadibotkey status');
  assert.ok(out.includes('sk_live_••••7777') && /aktif/.test(out) && /saldo/i.test(out), `status: ${out}`);
  assert.ok(!out.includes(fullKey));

  // off menonaktifkan; on mengaktifkan lagi.
  out = await sendFrom('!jadibotkey off');
  assert.ok(/dinonaktifkan/.test(out), `off: ${out}`);
  assert.equal(db.getJbInstance(bot).gateway.enabled, false);
  out = await sendFrom('!jadibotkey status');
  assert.ok(/nonaktif/.test(out) && out.includes('sk_live_••••7777'), `status nonaktif: ${out}`);
  out = await sendFrom('!jadibotkey on');
  assert.ok(/diaktifkan/.test(out) && out.includes('sk_live_••••7777'), `on: ${out}`);
  assert.equal(db.getJbInstance(bot).gateway.enabled, true);

  // Pesan fromMe dari akun bot juga dianggap pemilik.
  out = await sendFrom('!jadibotkey status', { jid: '6287700009998@s.whatsapp.net', fromMe: true });
  assert.ok(out.includes('sk_live_••••7777') && /aktif/.test(out), `fromMe pemilik: ${out}`);

  // Subperintah tak dikenal dibalas panduan.
  out = await sendFrom('!jadibotkey hapus');
  assert.ok(/Subperintah tidak dikenal/.test(out) && /API Key Payment Gateway/.test(out));

  // reset menghapus key; order otomatis berikutnya ditolak dengan pesan wajib API key.
  out = await sendFrom('!jadibotkey reset');
  assert.ok(/dihapus/.test(out), `reset: ${out}`);
  const reset = db.getJbInstance(bot).gateway;
  assert.equal(reset.apiKeyCipher, '');
  assert.equal(reset.masked, '');
  assert.equal(reset.enabled, false);
  out = await sendFrom('!jadibotkey status');
  assert.ok(/Anda belum mengatur API key/.test(out));
  const topupsBefore = mock.topups.size;
  const rejected = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto', api });
  assert.equal(rejected.ok, false);
  assert.ok(/Anda belum mengatur API key/.test(rejected.error), `order tanpa key: ${rejected.error}`);
  assert.equal(mock.topups.size, topupsBefore, 'tidak ada tagihan tanpa API key');

  // Rate limit: percobaan set sebelumnya (bad key, format salah, valid) = 3; dua lagi lalu percobaan ke-6 ditolak.
  for (let i = 0; i < 2; i += 1) {
    await sendFrom(`!jadibotkey set sekalipay https://gw-inst.test/api ${badKey}`);
  }
  out = await sendFrom(`!jadibotkey set sekalipay https://gw-inst.test/api ${fullKey}`);
  assert.ok(/Terlalu banyak percobaan/.test(out), `rate limit: ${out}`);

  // Menu dan bantuan singkat menyebut perintah gateway.
  out = await sendFrom('!menu');
  assert.ok(out.includes('jadibotkey'), 'menu menyebut jadibotkey');
  out = await sendFrom('!perintahtidakada');
  assert.ok(/Perintah pemilik/.test(out) && out.includes('jadibotkey'), 'bantuan menyebut jadibotkey');
});

await test('jadibot 24: polling order gateway instance jalan tanpa api owner; mask key pendek tidak membocorkan prefix', async () => {
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api: null, logger, getSock: () => jbMainSock });
  const vault = await import('../src/services/jadibot/gatewayVault.js');
  const owner = '6287700001700';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const bot = '6287700001701';
  const key24 = 'inst_live_KEY24WXYZ';
  db.setJbInstance(bot, {
    ownerJid,
    ownerNumber: owner,
    number: bot,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: Date.now() + 30 * 86_400_000
  });
  try {
    const saved = await jbPayment.testAndSaveInstanceGateway({
      number: bot,
      provider: 'sekalipay',
      baseUrl: 'https://gw24.test/api',
      apiKey: key24
    });
    assert.equal(saved.ok, true, saved.error || '');
    const created = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, botNumber: bot, planId: 'mingguan', method: 'auto' });
    assert.equal(created.ok, true, created.error || '');
    assert.equal(created.order.gatewayVia, 'instance');
    const topup = mock.topups.get(created.order.payment_ref);
    topup.data.status = 'paid';
    // api owner null: polling tetap memakai client gateway instance.
    const polled = await jbPayment.pollPendingJbOrders({ api: null, manager });
    assert.ok(polled.checked >= 1, `polling memeriksa order: ${JSON.stringify(polled)}`);
    assert.equal(db.getJbOrder(created.order.id).status, 'PAID');
    assert.equal(db.getJbOrder(created.order.id).paidVia, 'instance');
    // Key pendek: hanya 4 karakter terakhir yang tampil.
    const shortMask = vault.maskGatewayKey('ab_cd_123');
    assert.equal(shortMask, '••••_123');
    assert.ok(!shortMask.includes('ab_cd'), 'prefix tidak ikut terbuka untuk key pendek');
    assert.equal(vault.maskGatewayKey('sk_live_ABCDEFGH1234'), 'sk_live_••••1234');
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
    await manager.closeAll();
  }
});

await test('jadibot 25: nomor bot milik akun lain ditolak untuk pairing, QR, aktivasi, dan order', async () => {
  const { manager } = newJbManager();
  const owner = '6287700000800';
  const other = '6287700000809';
  const bot = '6287700000801';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const otherJid = `${other}@s.whatsapp.net`;
  db.setJbInstance(bot, {
    ownerJid,
    ownerNumber: owner,
    number: bot,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: Date.now() + 10 * 86_400_000
  });
  const expiresBefore = db.getJbInstance(bot).expiresAt;
  try {
    const pairing = await manager.startPairing({ userJid: otherJid, number: bot });
    assert.equal(pairing.ok, false, 'pairing oleh akun lain ditolak');
    assert.match(pairing.error, /milik akun lain/);
    const qr = await manager.startQr({ userJid: otherJid, number: bot });
    assert.equal(qr.ok, false, 'QR oleh akun lain ditolak');
    assert.match(qr.error, /milik akun lain/);
    const activated = await manager.activate({ ownerJid: otherJid, number: bot, days: 7, plan: 'bulanan' });
    assert.equal(activated.ok, false, 'aktivasi oleh akun lain ditolak');
    assert.match(activated.error, /milik akun lain/);
    const record = db.getJbInstance(bot);
    assert.equal(record.ownerJid, ownerJid, 'pemilik tidak berpindah');
    assert.equal(record.expiresAt, expiresBefore, 'masa aktif tidak berubah');
    const order = await jbPayment.createJbOrder({ type: 'bot', ownerJid: otherJid, number: bot, planId: 'mingguan', method: 'manual', api });
    assert.equal(order.ok, false, 'order oleh akun lain ditolak');
    assert.match(order.error, /milik akun lain/);
    assert.ok(
      !db.listJbOrders().some((item) => item.ownerJid === otherJid && item.number === bot),
      'tidak ada order milik akun lain'
    );
    const own = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, planId: 'mingguan', method: 'manual', api });
    assert.equal(own.ok, true, own.error || 'pemilik tetap bisa order');
  } finally {
    await manager.closeAll();
  }
});

await test('jadibot 26: sessionStore menolak nomor kosong', () => {
  assert.equal(jbStorePersist.ensureSessionDir(''), null, 'tidak membuat folder untuk nomor kosong');
  assert.equal(jbStorePersist.deleteSession(''), false, 'tidak menghapus sesi untuk nomor kosong');
  assert.equal(jbStorePersist.restore(''), false, 'tidak memulihkan sesi untuk nomor kosong');
});

await test('jadibot 27: setgambar menolak file yang bukan gambar', async () => {
  const bot = '6287700000820';
  const now = Date.now();
  db.setJbInstance(bot, {
    ownerJid: `${bot}@s.whatsapp.net`,
    ownerNumber: bot,
    number: bot,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: now + 30 * 86_400_000,
    storeActive: true,
    storeExpiresAt: now + 30 * 86_400_000
  });
  const added = jbStore.addProduct(bot, { nama: 'Kaos', harga: 50000, stok: 5, kategori: 'Baju' });
  assert.equal(added.ok, true, added.error || '');
  const replies = [];
  let downloaded = false;
  handleInstanceCommand({
    record: db.getJbInstance(bot),
    message: {
      key: { remoteJid: `${bot}@s.whatsapp.net`, fromMe: true },
      message: { imageMessage: { mimetype: 'application/pdf', fileLength: 1024, caption: `!setgambar ${added.product.id}` } }
    },
    reply: (payload) => replies.push(typeof payload === 'string' ? payload : payload.text || payload.caption || ''),
    downloadMedia: async () => {
      downloaded = true;
      return Buffer.from('bukan-gambar');
    }
  });
  assert.ok(replies.some((text) => /harus berupa gambar/.test(text)), 'mimetype bukan image/ ditolak');
  assert.equal(downloaded, false, 'file bukan gambar tidak diunduh');
  assert.ok(!jbStore.getProduct(bot, added.product.id).gambar, 'gambar produk tidak berubah');
});

await test('jadibot 28: sesi bukti manual dilepas saat order tidak lagi PENDING', async () => {
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const buyer = '6287700000810@s.whatsapp.net';
    const botNumber = '6287700000811';
    const ctx = makeCtx(buyer);
    sent.length = 0;
    await jbPlugin.onButton(ctx, { id: 'jb:buy:mingguan:manual' });
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botNumber, message: ctx.message });
    const order = db.listJbOrders().find((item) => item.ownerJid === buyer && item.number === botNumber);
    assert.ok(order, 'order manual dibuat');
    db.updateJbOrder(order.id, { status: 'PAID' });
    const proofCtx = makeCtx(buyer);
    proofCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-stale', fromMe: false },
      message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 2048, caption: '' } }
    };
    proofCtx.downloadMediaMessage = async () => Buffer.from('x');
    sent.length = 0;
    const handled = await jbPlugin.onMessage(proofCtx, { text: '', message: proofCtx.message });
    assert.equal(handled, false, 'media untuk order non-PENDING tidak ditelan');
    assert.equal(sent.length, 0, 'tidak ada bukti yang dikirim');
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
    await manager.closeAll();
  }
});

await test('jadibot 29: keamanan panel admin (cookie rusak, trust proxy, cookie Secure) dan batas body webhook', async () => {
  const http = await import('node:http');
  const { createJadibotAdminHandler } = await import('../src/services/jadibot/adminPanel.js');
  const gatewayMod = await import('../src/services/paymentGateway.js');
  const { manager } = newJbManager();
  const adminToken = 'smoke-admin-token-29';
  const cfg = {
    ...config,
    jadibot: { ...config.jadibot, adminToken, adminTrustProxy: true, proofDir: 'data/smoke-jadibot/proofs-29', adminHost: '127.0.0.1' }
  };
  const handler = createJadibotAdminHandler({ manager, config: cfg, logger });
  try {
    // Cookie rusak tidak boleh melempar error (sebelumnya URIError mematikan proses).
    const res = {
      status: 0,
      headers: {},
      body: '',
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers || {};
      },
      end(body) {
        this.body = String(body || '');
      }
    };
    await handler(
      { url: '/', method: 'GET', headers: { cookie: 'jadibot_admin=%E0%A4%A' }, socket: { remoteAddress: '10.9.9.1' } },
      res
    );
    assert.equal(res.status, 200, 'cookie rusak ditangani sebagai tanpa sesi');
    assert.ok(/Token admin/.test(res.body), 'halaman login tetap tampil');

    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const request = (method, path, { headers = {}, body = null } = {}) =>
      new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (response) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
        });
        req.on('error', reject);
        if (body !== null) req.write(body);
        req.end();
      });
    try {
      const malformed = await request('GET', '/', { headers: { Cookie: 'jadibot_admin=%E0%A4%A' } });
      assert.equal(malformed.status, 200, 'request dengan cookie rusak tetap dilayani');
      const alive = await request('GET', '/', { headers: { Cookie: 'jadibot_admin=%E0%A4%A' } });
      assert.equal(alive.status, 200, 'server tetap hidup setelah cookie rusak');

      // Rate limit per IP klien dari X-Forwarded-For saat trust proxy aktif.
      const formHeaders = { 'Content-Type': 'application/x-www-form-urlencoded' };
      for (let i = 0; i < 10; i += 1) {
        const fail = await request('POST', '/login', {
          headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.1' },
          body: 'token=salah'
        });
        assert.equal(fail.status, 401, 'token salah ditolak');
      }
      const blocked = await request('POST', '/login', {
        headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.1' },
        body: 'token=salah'
      });
      assert.equal(blocked.status, 429, 'IP penyerang dibatasi');
      const otherIp = await request('POST', '/login', {
        headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.2' },
        body: 'token=salah'
      });
      assert.equal(otherIp.status, 401, 'IP klien lain tidak ikut terkunci');

      // Cookie Secure saat request lewat HTTPS (reverse proxy).
      const secured = await request('POST', '/login', {
        headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.3', 'x-forwarded-proto': 'https' },
        body: `token=${adminToken}`
      });
      assert.equal(secured.status, 303, 'login berhasil');
      assert.ok(/;\s*Secure/i.test(String(secured.headers['set-cookie'] || '')), 'cookie memakai flag Secure saat HTTPS');
      const plain = await request('POST', '/login', {
        headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.4' },
        body: `token=${adminToken}`
      });
      assert.equal(plain.status, 303);
      assert.ok(!/;\s*Secure/i.test(String(plain.headers['set-cookie'] || '')), 'cookie tanpa Secure saat HTTP biasa');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    // Body webhook dibatasi ukurannya sebelum dibaca seluruhnya.
    assert.equal(typeof gatewayMod.readBodyLimited, 'function', 'helper body terbatas tersedia');
    const bigReq = {
      async *[Symbol.asyncIterator]() {
        yield Buffer.alloc(2048);
        yield Buffer.alloc(2048);
      }
    };
    let tooLarge = null;
    try {
      await gatewayMod.readBodyLimited(bigReq, 1024);
    } catch (error) {
      tooLarge = error;
    }
    assert.equal(tooLarge?.code, 'BODY_TOO_LARGE', 'body melebihi batas ditolak');
    const smallReq = {
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('halo');
      }
    };
    assert.equal(await gatewayMod.readBodyLimited(smallReq, 1024), 'halo', 'body kecil dikembalikan');
  } finally {
    await manager.closeAll();
  }
});

await test('review 30: DB korup disalin lalu startup dihentikan tanpa menimpa file', async () => {
  const { spawnSync } = await import('node:child_process');
  const os = await import('node:os');
  const pathMod = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const dir = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'db-corrupt-'));
  const dbFile = pathMod.join(dir, 'db.json');
  fs.writeFileSync(dbFile, '{"users": {"a":');
  const dbUrl = pathToFileURL(pathMod.resolve('src/db.js')).href;
  const script = `import(${JSON.stringify(dbUrl)}).then(() => process.exit(0)).catch((e) => { console.error('CODE=' + e.code); process.exit(7); })`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_FILE: dbFile, LOG_LEVEL: 'silent' },
    encoding: 'utf8'
  });
  assert.equal(result.status, 7, 'startup dihentikan saat DB rusak');
  assert.match(result.stderr, /DATABASE_CORRUPT/);
  assert.equal(fs.readFileSync(dbFile, 'utf8'), '{"users": {"a":', 'file asli tidak ditimpa');
  const copies = fs.readdirSync(dir).filter((name) => name.startsWith('db.json.corrupt-'));
  assert.equal(copies.length, 1, 'salinan file rusak dibuat');
  assert.equal(fs.readFileSync(pathMod.join(dir, copies[0]), 'utf8'), '{"users": {"a":');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('review 31: lock proses menolak instance kedua dan membersihkan lock basi', async () => {
  const os = await import('node:os');
  const pathMod = await import('node:path');
  const dir = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'bot-lock-'));
  const lockPath = pathMod.join(dir, 'bot.lock');
  try {
    const lock = dbModule.acquireProcessLock({ lockPath, pid: process.pid });
    let blocked = null;
    try {
      dbModule.acquireProcessLock({ lockPath, pid: 1 });
    } catch (error) {
      blocked = error;
    }
    assert.equal(blocked?.code, 'BOT_ALREADY_RUNNING', 'proses lain yang hidup ditolak');
    lock.release();
    assert.equal(fs.existsSync(lockPath), false, 'lock dilepas');
    fs.writeFileSync(lockPath, '999999999');
    const fresh = dbModule.acquireProcessLock({ lockPath, pid: process.pid });
    assert.equal(fs.readFileSync(lockPath, 'utf8'), String(process.pid), 'lock basi diganti');
    fresh.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test('review 32: status pembayaran penting ditulis sinkron dan touchUser tidak menulis DB tiap pesan', async () => {
  const ref = 'TP-FLUSH-REVIEW32';
  db.addTopup({ refId: ref, jid: 'flush32@s.whatsapp.net', amount: 1000, price: 1000, status: 'pending' });
  db.updateTopup(ref, { status: 'paid', lastStatus: 'paid', terminal: true });
  const raw = JSON.parse(fs.readFileSync(backupLib.dbFilePath(), 'utf8'));
  assert.equal(raw.topups[ref].status, 'paid', 'status paid langsung tertulis tanpa menunggu debounce');

  const jid = 'touch-review32@s.whatsapp.net';
  db.touchUser(jid);
  dbModule.flushDatabase();
  await new Promise((resolve) => setTimeout(resolve, 5));
  const before = JSON.parse(fs.readFileSync(backupLib.dbFilePath(), 'utf8')).users[jid].lastSeenAt;
  db.touchUser(jid);
  const afterInMemory = db.getUser(jid).lastSeenAt;
  const afterFile = JSON.parse(fs.readFileSync(backupLib.dbFilePath(), 'utf8')).users[jid].lastSeenAt;
  assert.ok(afterInMemory >= before);
  assert.equal(afterFile, before, 'pesan berikutnya tidak menulis ulang DB hanya untuk lastSeen');
});

await test('review 33: nominal topup tidak valid ditolak, ref acak memakai crypto, carts membawa variant_id', async () => {
  const { makeRefId } = await import('../src/helpers.js');
  assert.match(makeRefId('WA'), /^WA-\d{8}-\d{6}-[0-9A-F]{6}$/);
  const client = new SekaliPayClient({ apiKey: 'test_key_smoke', baseUrl: config.sekalipay.baseUrl });
  let invalid = null;
  try {
    await client.topupBalance({ refId: 'TP-BAD-33', code: 'QRIS', amount: 'bukan-angka' });
  } catch (error) {
    invalid = error;
  }
  assert.equal(invalid?.code, 'INVALID_AMOUNT', 'nominal non-finite ditolak sebelum request');
  const start = mock.requests.length;
  await client.createOrder({ itemId: 1001, variantId: 1001, quantity: 1, refId: 'WA-REVIEW33-VAR' });
  const req = mock.requests.slice(start).find((entry) => entry.path === '/v1/trx');
  assert.equal(req.body.carts[0].item_id, 1001);
  assert.equal(req.body.carts[0].variant_id, 1001, 'cart mengirim variant_id');
});

await test('review 34: hasil validasi ID disimpan per item, bukan per JID', async () => {
  const validationPlugin = (await import('../src/plugins/validation.js')).default;
  const vctx = makeCtx('628900000034@s.whatsapp.net');
  const originalValidate = vctx.api.validateAccount;
  vctx.api.validateAccount = async () => ({ data: { display_name: 'Budi' } });
  try {
    sent.length = 0;
    await validationPlugin.onButton(vctx, { id: 'validate:3342' });
    assert.ok(getSession(`validate:${vctx.jid}`), 'sesi input validasi dibuat');
    await validationPlugin.onMessage(vctx, { text: '12345' });
    await validationPlugin.onMessage(vctx, { text: '6789' });
  } finally {
    vctx.api.validateAccount = originalValidate;
  }
  assert.ok(getSession(`validated:${vctx.jid}:3342`), 'hasil disimpan dengan kunci item');
  assert.equal(getSession(`validated:${vctx.jid}`), null, 'tidak memakai kunci lama per JID');
});

await test('review 35: owner bisa rekonsiliasi dana, catat kredit manual, dan refund manual', async () => {
  const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
  const ref = 'TP-REVIEW35';
  db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user35@s.whatsapp.net',
    status: 'paid_order_failed',
    paidCredit: 12000,
    orderPrice: 12000,
    mode: 'customer_topup'
  });
  sent.length = 0;
  await plugins.ownerTools.onMessage(ownerCtx, { text: '!rekonsiliasi', message: ownerCtx.message });
  assert.match(lastBody(), /Rekonsiliasi dana/);
  assert.match(lastBody(), /TP-REVIEW35/);
  assert.match(lastBody(), /12\.000/);
  await plugins.ownerTools.onMessage(ownerCtx, { text: '!kredit 628900000030 5000 ganti rugi', message: ownerCtx.message });
  assert.match(lastBody(), /Kredit manual dicatat/);
  await plugins.ownerTools.onMessage(ownerCtx, { text: '!refund TP-REVIEW35 sudah ditransfer', message: ownerCtx.message });
  assert.match(lastBody(), /Refund manual dicatat/);
  assert.equal(db.getPendingPurchase(ref).status, 'refunded_manual');
  const mutations = db.listCreditMutations();
  assert.ok(mutations.some((item) => item.type === 'credit' && item.amount === 5000));
  assert.ok(mutations.some((item) => item.type === 'refund' && item.refId === ref));
});

await test('review 36: approval manual merekam nominal, metode, dan bukti untuk audit', async () => {
  const manualService = await import('../src/services/manualOrderService.js');
  const prev = config.payment.manual.deductAfterApproval;
  config.payment.manual.deductAfterApproval = false;
  try {
    const ref = 'MO-REVIEW36';
    db.addManualOrder({
      refId: ref,
      jid: 'user36@s.whatsapp.net',
      status: 'waiting_approval',
      approvalStatus: 'pending',
      itemName: 'Produk',
      total: 15000,
      quantity: 1,
      orderSnapshot: {},
      proofCaption: 'transfer 15rb'
    });
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    sent.length = 0;
    await manualService.approveManualOrder(ownerCtx, ref);
    const record = db.getManualOrder(ref);
    assert.equal(record.status, 'approved');
    assert.equal(record.paidAmount, 15000);
    assert.equal(record.paymentMethod, 'manual');
    assert.equal(record.proofCaption, 'transfer 15rb');
  } finally {
    config.payment.manual.deductAfterApproval = prev;
  }
});

await test('review 37: selisih nominal gateway dengan tagihan dicatat dan diberi tahu owner', async () => {
  const { handlePaid } = await import('../src/services/paymentService.js');
  const ref = 'TP-MISMATCH-REVIEW37';
  const record = db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user37@s.whatsapp.net',
    status: 'pending',
    need: 20000,
    orderPrice: 20000,
    mode: 'customer_topup',
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 20000 }, quantity: 1 }
  });
  sent.length = 0;
  await handlePaid(record, { price: 11000, amount: 11500 }, { api, sock, logger });
  const updated = db.getPendingPurchase(ref);
  assert.equal(updated?.priceMismatch, -9000, 'selisih dicatat di record');
  assert.ok(sent.some((entry) => /Nominal gateway/.test(payloadText(entry))), 'owner diberi tahu selisih nominal');
});

await test('review 38: cek harga final aman untuk open denom (pakai provider_qty, tidak dobel qty)', async () => {
  const { selectChannelForOrder } = await import('../src/services/paymentService.js');
  const catalog = normalizeCatalog(catalogPayload);
  const row = catalog.find((item) => String(item.id) === '3342');
  assert.ok(row?.providerMeta?.openDenom, 'row open denom dikenali');
  const detailCalls = [];
  const topupCalls = [];
  const texts = [];
  const fakeApi = {
    async channels() {
      return {
        data: [
          { service: 'QRIS_CUSTOM', name: 'QRIS Custom', type: 'qris', minimum: 10000, maximum: 5000000, fee_flat: 0, fee_percentage: 0.7, status: 'on' }
        ]
      };
    },
    async itemDetail(id, opts) {
      detailCalls.push({ id, opts });
      return { data: { id, price: 6000 } };
    },
    async topupBalance(body) {
      topupCalls.push(body);
      return {
        data: {
          ref_id: body.refId,
          amount: body.amount + 100,
          price: body.amount,
          status: 'pending',
          payment_link: 'https://pay.test/review38',
          qr_link: null,
          expired_at: new Date(Date.now() + 600000).toISOString()
        }
      };
    }
  };
  const ctx = {
    jid: 'review38@s.whatsapp.net',
    api: fakeApi,
    logger,
    sock: null,
    async sendText(text) {
      texts.push(String(text));
    },
    async sendButtons(payload) {
      texts.push(String(payload.body || payload.title || ''));
    },
    async sendList(payload) {
      texts.push(String(payload.body || payload.title || ''));
    },
    async sendImage() {}
  };
  const order = {
    row,
    quantity: 1,
    fields: { provider_qty: 10000 },
    providerQty: 10000,
    price: 6000,
    orderPrice: 16000,
    topupCredit: 0,
    paymentFlow: 'customer_topup',
    autoStrategy: 'customer_topup'
  };
  const ok = await selectChannelForOrder(ctx, order, 'QRIS_CUSTOM');
  assert.equal(ok, true, 'tagihan tetap dibuat');
  assert.equal(detailCalls[0].id, 3342, 'cek detail memakai id item');
  assert.equal(detailCalls[0].opts.quantity, 1, 'minta harga satuan');
  assert.equal(detailCalls[0].opts.providerQty, 10000, 'provider_qty dikirim ke itemDetail');
  assert.ok(!texts.some((text) => /berubah/.test(text)), 'harga open denom tidak dianggap berubah');
  assert.equal(topupCalls[0].amount, 16000, 'nominal tagihan sesuai harga dasar + nominal provider');
});

await test('review 39: cek harga final memakai id varian dan mengalikan qty sekali saja', async () => {
  const { selectChannelForOrder } = await import('../src/services/paymentService.js');
  const catalog = normalizeCatalog(catalogPayload);
  const row = catalog.find((item) => String(item.id) === '2002');
  assert.ok(row, 'row varian ditemukan');
  const detailCalls = [];
  const topupCalls = [];
  const texts = [];
  const fakeApi = {
    async channels() {
      return {
        data: [
          { service: 'QRIS_CUSTOM', name: 'QRIS Custom', type: 'qris', minimum: 10000, maximum: 5000000, fee_flat: 0, fee_percentage: 0.7, status: 'on' }
        ]
      };
    },
    async itemDetail(id, opts) {
      detailCalls.push({ id, opts });
      return { data: { id, price: 21000 } };
    },
    async topupBalance(body) {
      topupCalls.push(body);
      return { data: { ref_id: body.refId, amount: body.amount, price: body.amount, status: 'pending' } };
    }
  };
  const ctx = {
    jid: 'review39@s.whatsapp.net',
    api: fakeApi,
    logger,
    sock: null,
    async sendText(text) {
      texts.push(String(text));
    },
    async sendButtons(payload) {
      texts.push(String(payload.body || payload.title || ''));
    },
    async sendList(payload) {
      texts.push(String(payload.body || payload.title || ''));
    },
    async sendImage() {}
  };
  const order = {
    row: { ...row, price: 19000 },
    quantity: 2,
    fields: {},
    price: 19000,
    orderPrice: 19000,
    topupCredit: 0,
    paymentFlow: 'customer_topup',
    autoStrategy: 'customer_topup'
  };
  const { setSession } = await import('../src/state.js');
  setSession(orderKey('review39@s.whatsapp.net'), order);
  const ok = await selectChannelForOrder(ctx, order, 'QRIS_CUSTOM');
  assert.equal(ok, false, 'minta user pilih ulang setelah harga berubah');
  assert.equal(detailCalls[0].id, 2002, 'cek detail memakai id varian, bukan id produk');
  assert.equal(detailCalls[0].opts.quantity, 1, 'minta harga satuan');
  assert.ok(texts.some((text) => /berubah/.test(text) && /42\.000/.test(text)), 'total baru 2 x 21.000 = 42.000');
  assert.equal(topupCalls.length, 0, 'tidak ada tagihan dibuat saat harga berubah');
  const session = getSession(orderKey('review39@s.whatsapp.net'));
  assert.equal(session?.orderPrice, 42000, 'harga baru disimpan di sesi');
  assert.equal(session?.row?.price, 21000, 'harga satuan baru disimpan di row sesi');
});

await test('review 40: host webhook default 0.0.0.0 agar deployment langsung tetap jalan', async () => {
  assert.equal(config.payment.webhook.host, '0.0.0.0');
});

await test('review 41: identitas sesi di grup memakai jid pengirim, bukan jid grup', async () => {
  const { userJidOf } = await import('../src/helpers.js');
  const { ownershipAllowed } = await import('../src/transactions-service.js');
  const groupCtx = { jid: GROUP_JID, userJid: '628900000041@s.whatsapp.net' };
  assert.equal(userJidOf(groupCtx), '628900000041@s.whatsapp.net', 'grup memakai jid pengirim');
  assert.equal(userJidOf({ jid: '628900000042@s.whatsapp.net' }), '628900000042@s.whatsapp.net', 'privat tetap jid chat');
  assert.equal(
    ownershipAllowed(groupCtx, { jid: '628900000042@s.whatsapp.net' }),
    false,
    'anggota lain tidak boleh melihat transaksi'
  );
  assert.equal(ownershipAllowed(groupCtx, { jid: '628900000041@s.whatsapp.net' }), true, 'pemilik tetap boleh');
});

await test('review 42: updateOrder dengan status penting langsung ditulis ke file DB', async () => {
  const ref = 'WA-FLUSH-REVIEW41';
  db.addOrder({
    refId: ref,
    jid: 'user41@s.whatsapp.net',
    itemId: 1001,
    itemName: 'Produk',
    price: 1000,
    quantity: 1,
    status: 'pending',
    lastStatus: 'pending',
    terminal: false
  });
  db.updateOrder(ref, { status: 'completed', lastStatus: 'completed', terminal: true });
  const raw = JSON.parse(fs.readFileSync(backupLib.dbFilePath(), 'utf8'));
  assert.equal(raw.orders[ref].status, 'completed', 'status order penting ditulis sinkron tanpa debounce');
});

await test('review 43: refreshDetail minta harga satuan sehingga total qty > 1 tidak dobel', async () => {
  const { refreshDetail, estimateTotal } = await import('../src/order.js');
  const detailCalls = [];
  const fakeClient = {
    async itemDetail(id, opts) {
      detailCalls.push({ id, opts });
      return { data: { id, price: 20000, stock: 5, purchase_check: { purchasable: true } } };
    }
  };
  const order = {
    row: { id: 2001, productName: 'ML', variantName: '86 Diamonds', orderProcess: 'auto' },
    quantity: 3,
    fields: { target: '123456' },
    price: 1000
  };
  await refreshDetail(fakeClient, order);
  assert.equal(detailCalls[0].opts.quantity, 1, 'itemDetail diminta quantity 1');
  assert.equal(order.price, 20000, 'harga satuan diperbarui');
  assert.equal(estimateTotal(order.row, order), 60000, 'total = 20.000 x 3, bukan 2x lipat');
});

await test('review 44: pending purchase berstatus paid tetap dilanjutkan poller', async () => {
  const ref = 'TP-REVIEW43';
  db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user43@s.whatsapp.net',
    status: 'paid',
    paidAt: Date.now(),
    price: 20000,
    amount: 20000,
    need: 20000,
    orderPrice: 20000,
    topupCredit: 0,
    mode: 'customer_topup',
    expiresAt: Date.now() + 600000,
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 20000, orderProcess: 'auto' }, quantity: 1, fields: {} }
  });
  sent.length = 0;
  await pollPendingPayments({ force: true, api, sock });
  assert.equal(db.getPendingPurchase(ref), null, 'pending purchase selesai dan dihapus');
  const orders = db.listUserOrders('user43@s.whatsapp.net');
  assert.equal(orders.length, 1, 'order dibuat dari status paid yang tertunda');
});

await test('review 45: gagal kirim WhatsApp setelah order jadi tidak menandai paid_order_failed', async () => {
  const { handlePaid } = await import('../src/services/paymentService.js');
  const ref = 'TP-REVIEW44';
  const orderRef = 'WA-REVIEW44';
  const record = db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user44@s.whatsapp.net',
    status: 'pending',
    orderRefId: orderRef,
    price: 20000,
    amount: 20000,
    need: 20000,
    orderPrice: 20000,
    topupCredit: 0,
    mode: 'customer_topup',
    expiresAt: Date.now() + 600000,
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 20000, orderProcess: 'auto' }, quantity: 1, fields: {} }
  });
  const fakeApi = {
    async transaction() {
      throw Object.assign(new Error('NOT_FOUND'), { status: 404, code: 'HTTP_404' });
    },
    async createOrder() {
      return { data: { ref_id: orderRef, status: 'completed', amount: 20000, items: [] } };
    }
  };
  const failingSock = {
    async sendMessage() {
      throw new Error('WA down');
    }
  };
  await handlePaid(record, { price: 20000, amount: 20000 }, { api: fakeApi, sock: failingSock, logger });
  assert.equal(db.getPendingPurchase(ref), null, 'pending purchase selesai dan dihapus, bukan paid_order_failed');
  const order = db.getOrder(orderRef);
  assert.ok(order, 'order tersimpan');
  assert.equal(order.status, 'completed');
});

await test('review 46: notifier yang gagal kirim tidak menimpa status sehingga update dikirim ulang', async () => {
  const ref = 'WA-NOTIF-REVIEW45';
  const jid = 'notif45@s.whatsapp.net';
  db.addOrder({
    refId: ref,
    jid,
    itemId: 1001,
    itemName: 'Produk',
    price: 20000,
    quantity: 1,
    status: 'pending',
    lastStatus: 'pending',
    terminal: false
  });
  const fakeApi = {
    async transaction(requested) {
      if (requested !== ref) {
        throw Object.assign(new Error('NOT_FOUND'), { status: 404, code: 'HTTP_404' });
      }
      return { data: { ref_id: ref, status: 'completed', amount: 20000 } };
    }
  };
  let fail = true;
  const delivered = [];
  const fakeSock = {
    async sendMessage(to, content) {
      if (fail) throw new Error('WA down');
      delivered.push({ to, text: content.text });
    }
  };
  const notifier = createNotifier({ api: fakeApi, logger, getSock: () => fakeSock });
  await notifier.poll();
  const afterFail = db.getOrder(ref);
  assert.equal(afterFail.notifyAttempts, 1, 'percobaan gagal dicatat');
  assert.equal(afterFail.lastStatus, 'pending', 'lastStatus tidak ditimpa saat kirim gagal');
  assert.equal(afterFail.terminal, false, 'order belum dianggap selesai diberitahukan');

  fail = false;
  await notifier.poll();
  const afterRetry = db.getOrder(ref);
  assert.equal(afterRetry.terminal, true, 'polling berikutnya mengirim update');
  assert.equal(typeof afterRetry.notifiedAt, 'number');
  assert.equal(afterRetry.notifyAttempts, 0);
  assert.ok(delivered.some((item) => item.to === jid && /Update Pesanan/.test(item.text)));
});

await test('review 47: base URL gateway jadibot hanya https ke host publik', async () => {
  const { isValidBaseUrl } = await import('../src/services/jadibot/gatewayVault.js');
  assert.equal(isValidBaseUrl('https://gw.example.com/api'), true);
  assert.equal(isValidBaseUrl('http://gw.example.com/api'), false, 'http polos ditolak');
  assert.equal(isValidBaseUrl('https://localhost/api'), false, 'localhost ditolak');
  assert.equal(isValidBaseUrl('https://127.0.0.1/api'), false, 'loopback ditolak');
  assert.equal(isValidBaseUrl('https://10.0.0.5/api'), false, 'jaringan privat ditolak');
  assert.equal(isValidBaseUrl('https://192.168.1.10/api'), false, 'jaringan privat ditolak');
  assert.equal(isValidBaseUrl('https://172.16.0.1/api'), false, 'jaringan privat ditolak');
  assert.equal(isValidBaseUrl('https://169.254.169.254/latest'), false, 'metadata cloud ditolak');
  assert.equal(isValidBaseUrl('https://[::1]/api'), false, 'IPv6 loopback ditolak');
  assert.equal(isValidBaseUrl('https://user:pass@gw.example.com/api'), false, 'kredensial di URL ditolak');
});

await test('review 48: refund manual kedua untuk ref yang sama tidak mencatat mutasi dobel', async () => {
  const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
  const ref = 'TP-REVIEW47';
  db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user47@s.whatsapp.net',
    status: 'paid_order_failed',
    paidCredit: 7000,
    orderPrice: 7000,
    mode: 'customer_topup'
  });
  await plugins.ownerTools.onMessage(ownerCtx, { text: `!refund ${ref} transfer balik`, message: ownerCtx.message });
  assert.match(lastBody(), /Refund manual dicatat/);
  sent.length = 0;
  await plugins.ownerTools.onMessage(ownerCtx, { text: `!refund ${ref} transfer balik lagi`, message: ownerCtx.message });
  assert.match(lastBody(), /sudah dicatat/i);
  const mutations = db.listCreditMutations().filter((item) => item.type === 'refund' && item.refId === ref);
  assert.equal(mutations.length, 1, 'mutasi refund hanya tercatat sekali');
});

await test('review 49: cancelManualOrder hanya membatalkan order milik jid yang cocok', async () => {
  const manualService = await import('../src/services/manualOrderService.js');
  const ref = 'MO-REVIEW48';
  db.addManualOrder({
    refId: ref,
    jid: 'owner48@s.whatsapp.net',
    status: 'waiting_payment',
    approvalStatus: 'pending',
    itemName: 'Produk',
    total: 10000,
    quantity: 1,
    orderSnapshot: {}
  });
  await manualService.cancelManualOrder('other48@s.whatsapp.net', ref);
  assert.equal(db.getManualOrder(ref).status, 'waiting_payment', 'jid lain tidak bisa membatalkan');
  await manualService.cancelManualOrder('owner48@s.whatsapp.net', ref);
  assert.equal(db.getManualOrder(ref).status, 'canceled', 'jid pemilik membatalkan order');
});

await test('review 50: semua fitur tampil di list menu berhalaman, bukan hanya tombol', async () => {
  const ids = buildMenuItems({ owner: true }).map((item) => item.id);
  for (const key of ['tools', 'media', 'fun', 'donate', 'jadibot', 'channel', 'jpm']) {
    assert.ok(ids.includes(`menu:features:${key}:0`), `row fitur ${key} ada di list`);
  }
  assert.ok(ids.includes('menu:grouphelp') && ids.includes('menu:ownerhelp') && ids.includes('admin:open'));
  const pages = menuPageCount({ owner: true });
  assert.ok(pages >= 2, 'menu utama dipaginasi');
  const allRows = [];
  for (let p = 0; p < pages; p += 1) {
    const rows = buildMenuSections({ owner: true, page: p }).flatMap((section) => section.rows);
    assert.ok(rows.length <= 10, `halaman ${p} maksimal 10 baris`);
    allRows.push(...rows);
  }
  assert.ok(allRows.some((row) => row.id === 'menu:page:1'), 'ada navigasi halaman berikutnya');
  assert.ok(allRows.some((row) => row.id === 'menu:page:0'), 'ada navigasi kembali ke halaman sebelumnya');
  // Sublist fitur berisi perintah dan punya halaman lanjutan.
  const tools = buildFeatureListSections('tools', { owner: true, page: 0 });
  const toolRows = tools.sections.flatMap((section) => section.rows);
  assert.ok(toolRows.some((row) => row.id === 'menu:cmd:calc'));
  assert.ok(tools.totalPages >= 2 && toolRows.some((row) => row.id === 'menu:features:tools:1'));
  const toolRows2 = buildFeatureListSections('tools', { owner: true, page: 1 }).sections.flatMap((section) => section.rows);
  assert.ok(toolRows2.some((row) => row.id === 'menu:cmd:todo'), 'perintah todo ada di halaman 2 sublist tools');
  assert.match(commandGuide('calc'), /!calc 12\*3/);
  // Tombol menu membuka sublist fitur lewat list interaktif.
  sent.length = 0;
  await press(makeCtx('6281234567890@s.whatsapp.net'), 'menu:features:tools:0');
  const subRows = lastRows();
  assert.ok(subRows.some((row) => row.id === 'menu:cmd:calc'), 'sublist tools terkirim sebagai list');
});

await test('review 51: menu jadibot mengikuti semua baris menu bot utama', async () => {
  const instance = await import('../src/services/jadibot/instanceHandler.js');
  const first = instance.instanceMenuSections({ owner: true, page: 0 });
  assert.ok(first.totalPages >= 2, 'menu instance berhalaman');
  const allRows = [];
  for (let p = 0; p < first.totalPages; p += 1) {
    const page = instance.instanceMenuSections({ owner: true, page: p });
    const rows = page.sections.flatMap((section) => section.rows);
    assert.ok(rows.length <= 10, `halaman ${p} instance maksimal 10 baris`);
    allRows.push(...rows);
  }
  const rowIds = allRows.map((row) => row.id);
  assert.ok(rowIds.includes('inst:store') && rowIds.includes('inst:stok') && rowIds.includes('inst:key'));
  for (const id of buildMenuItems({ owner: true }).map((item) => item.id)) {
    assert.ok(rowIds.includes(id), `baris bot utama ${id} ikut di menu instance`);
  }
  const rec = { number: '628111111111', key: '628111111111', status: 'TRIAL', expiresAt: Date.now() + 86_400_000, prefix: '!' };
  const text = instance.instanceMenuText(rec, Date.now(), {
    owner: true,
    pushName: 'Tes',
    senderNumber: '628222222222',
    page: 0,
    totalPages: first.totalPages
  });
  assert.match(text, /B O T  I N F O/);
  assert.match(text, /B O T  I N S T A N C E/);
  assert.match(text, /Halaman : 1\//);
  assert.match(text, /jadibotkey/);
  // Baris menu bot utama yang didukung langsung menjalankan aksi instance.
  const replies = [];
  handleInstanceCommand({
    record: rec,
    isOwnerDevice: true,
    message: {
      key: { remoteJid: '628222222222@s.whatsapp.net', fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'menu:help' }, title: 'Bantuan' } }
    },
    reply: (payload) => replies.push(typeof payload === 'string' ? payload : payload.caption || payload.text || '')
  });
  assert.ok(/Bantuan/.test(replies.join('\n')), 'baris Bantuan bot utama membuka bantuan instance');
  replies.length = 0;
  handleInstanceCommand({
    record: rec,
    isOwnerDevice: true,
    message: {
      key: { remoteJid: '628222222222@s.whatsapp.net', fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'inst:cmd:calc' }, title: 'calc' } }
    },
    reply: (payload) => replies.push(typeof payload === 'string' ? payload : payload.text || '')
  });
  assert.match(replies.join('\n'), /!calc 12\*3/);
  assert.match(replies.join('\n'), /bot utama/i);
});

await test('review 52: alur lengkap pembayaran manual jadibot bisa dikonfirmasi lalu nomor ditautkan', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const buyer = '6287700000991@s.whatsapp.net';
    const botNumber = '6287700000992';
    const ctx = makeCtx(buyer);
    sent.length = 0;
    await jbPlugin.onButton(ctx, { id: 'jb:buy:mingguan:manual' });
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botNumber, message: ctx.message });
    const order = db.listJbOrders().find((item) => item.ownerJid === buyer && item.number === botNumber);
    assert.ok(order && order.method === 'manual', 'order manual dibuat');
    assert.match(lastBody(), /belum tertaut/, 'info nomor belum tertaut tampil');

    const proofCtx = makeCtx(buyer);
    proofCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-51', fromMe: false },
      message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 2048, caption: '' } }
    };
    proofCtx.downloadMediaMessage = async () => Buffer.from('proof-51');
    sent.length = 0;
    await jbPlugin.onMessage(proofCtx, { text: '', message: proofCtx.message });
    assert.ok(db.getJbOrder(order.id).proofPath, 'bukti tersimpan');
    assert.ok(
      sent.some((entry) => JSON.stringify(entry.payload || {}).includes(`jb:confirm:${order.id}`)),
      'owner dapat tombol konfirmasi manual'
    );
    assert.ok(
      sent.some((entry) => JSON.stringify(entry.payload || {}).includes(`jb:reject:${order.id}`)),
      'owner dapat tombol tolak manual'
    );

    // Owner menekan tombol Konfirmasi.
    const ownerCtx = makeCtx(`${config.owner.numbers[0]}@s.whatsapp.net`);
    sent.length = 0;
    await jbPlugin.onButton(ownerCtx, { id: `jb:confirm:${order.id}` });
    assert.match(lastBody(), /dikonfirmasi dan diaktifkan/);
    assert.equal(db.getJbOrder(order.id).status, 'PAID');
    const active = db.getJbInstance(botNumber);
    assert.equal(active.status, 'ACTIVE');
    const activeExpiry = active.expiresAt;

    // Nomor aktif tetapi belum tertaut: pairing langsung jalan tanpa pilih paket lagi.
    sent.length = 0;
    await jbPlugin.onButton(ctx, { id: 'jb:pairing' });
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botNumber, message: ctx.message });
    assert.match(lastBody(), /sudah aktif/);
    assert.match(lastBody(), /Menyiapkan kode pairing/);
    const sock = fake.created[fake.created.length - 1];
    assert.equal(sock.number, botNumber, 'socket pairing dibuat untuk nomor bot');
    jbMainSent.length = 0;
    sock.emit('qr', 'qr-51');
    await sleep(10);
    sock.emit('open');
    await sleep(20);
    assert.equal(db.getJbInstance(botNumber).status, 'ACTIVE');
    assert.equal(db.getJbInstance(botNumber).expiresAt, activeExpiry, 'masa aktif tidak berubah');
    assert.ok(jbMainSent.some((entry) => /Bot jadibot aktif/.test(entry.content.text || '')), 'nomor tertaut dan bot aktif');

    // Nomor yang sudah aktif dan tertaut tidak bisa ditautkan ulang lewat paket baru.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibot pairing ${botNumber}`, message: ctx.message });
    const rows = lastRows();
    assert.ok(rows.some((row) => row.id === `jb:go:pairing:mingguan:${botNumber}`), 'picker paket tampil');
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:mingguan:${botNumber}` });
    assert.match(lastBody(), /masih aktif/, 'nomor tertaut ditolak pairing ulang');

    // Perintah teks !jadibotconfirm tetap berlaku.
    const secondOrder = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: buyer, number: '6287700000993', planId: 'mingguan', method: 'manual', api })).order;
    db.updateJbOrder(secondOrder.id, { bukti: 'image', proofType: 'image', proofPath: 'data/smoke-jadibot/proof-test-51.jpg', proofAt: Date.now() });
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: `!jadibotconfirm ${secondOrder.id}`, message: ownerCtx.message });
    assert.match(lastBody(), /dikonfirmasi dan diaktifkan/);
    assert.equal(db.getJbOrder(secondOrder.id).status, 'PAID');
    assert.equal(db.getJbInstance('6287700000993').status, 'ACTIVE');
  } finally {
    await manager.closeAll();
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('review 53: !jadibotconfirm bisa tanpa ID (balas bukti), tanpa prefix, dan gagal aktivasi mengembalikan PENDING', async () => {
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const buyer = '6287700000994@s.whatsapp.net';
    const order = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: buyer, number: '6287700000994', planId: 'mingguan', method: 'manual', api })).order;
    db.updateJbOrder(order.id, { bukti: 'image', proofType: 'image', proofPath: 'data/smoke-jadibot/proof-test-53.jpg', proofAt: Date.now() });
    const ownerCtx = makeCtx(`${config.owner.numbers[0]}@s.whatsapp.net`);
    ownerCtx.message = {
      key: { remoteJid: ownerCtx.jid, id: 'confirm-reply-53', fromMe: false },
      message: {
        extendedTextMessage: {
          text: '!jadibotconfirm',
          contextInfo: { quotedMessage: { conversation: `Order: *${order.id}*\nNomor bot: 6287700000994` } }
        }
      }
    };
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: '!jadibotconfirm', message: ownerCtx.message });
    assert.match(lastBody(), /dikonfirmasi dan diaktifkan/);
    assert.equal(db.getJbOrder(order.id).status, 'PAID');

    // Aktivasi gagal: order dikembalikan ke PENDING agar bisa dikonfirmasi ulang.
    const order2 = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: buyer, number: '6287700000995', planId: 'mingguan', method: 'manual', api })).order;
    db.updateJbOrder(order2.id, { bukti: 'image', proofType: 'image', proofPath: 'data/smoke-jadibot/proof-test-53b.jpg', proofAt: Date.now() });
    const failed = await jbPayment.confirmManualOrder(order2.id, {
      manager: { activate: async () => ({ ok: false, error: 'Nomor bot ini milik akun lain.' }) },
      by: 'test'
    });
    assert.equal(failed.ok, false);
    assert.equal(db.getJbOrder(order2.id).status, 'PENDING');

    // Tanpa prefix di chat pribadi dengan ID eksplisit juga diterima.
    const ownerPlain = makeCtx(`${config.owner.numbers[0]}@s.whatsapp.net`);
    sent.length = 0;
    await jbPlugin.onMessage(ownerPlain, { text: `jadibotconfirm ${order2.id.toLowerCase()}`, message: ownerPlain.message });
    assert.match(lastBody(), /dikonfirmasi dan diaktifkan/);
    assert.equal(db.getJbOrder(order2.id).status, 'PAID');
  } finally {
    await manager.closeAll();
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

Object.assign(config.jadibot, JB_ORIGINAL);

await test('review 54: plugin bot utama berjalan di bot instance dengan identitas dan data terpisah', async () => {
  const number = '6287700001801';
  const ownerJid = '6287700001802@s.whatsapp.net';
  db.setJbInstance(number, {
    ownerJid,
    ownerNumber: '6287700001802',
    number,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    storeActive: false,
    prefix: '#',
    expiresAt: Date.now() + 30 * 86_400_000
  });
  const sent = [];
  const sock = {
    user: { id: `${number}@s.whatsapp.net` },
    async sendMessage(jid, payload) {
      sent.push({ jid, payload });
      return { key: { id: `m-${sent.length}` } };
    }
  };
  const bodyText = () =>
    sent
      .map(({ payload }) => (typeof payload === 'string' ? payload : payload.text || payload.caption || JSON.stringify(payload)))
      .join('\n');
  const send = (text, jid = '6287700001802@s.whatsapp.net') =>
    handleInstanceCommand({
      record: db.getJbInstance(number),
      message: { key: { remoteJid: jid, fromMe: false }, pushName: 'Tes', message: { conversation: text } },
      reply: async (payload) => sock.sendMessage(jid, typeof payload === 'string' ? { text: payload } : payload),
      sock,
      logger,
      now: Date.now()
    });

  // Prefix instance dipakai plugin (bukan prefix bot utama).
  sent.length = 0;
  await send('#calc 2+3');
  assert.match(bodyText(), /2\+3.*\*5\*/, 'kalkulator jalan di instance dengan prefix instance');

  // Fitur tetap jalan walau add-on Store nonaktif.
  sent.length = 0;
  await send('#qrcode halo');
  assert.ok(sent.some(({ payload }) => payload.image), 'qrcode menghasilkan gambar di instance');

  // Data stateful (todo) ber-scope instance: tidak muncul di setelan bot utama.
  sent.length = 0;
  await send('#todo add beli galon');
  assert.match(bodyText(), /Tugas ditambahkan/);
  assert.equal(db.getSetting(`tools.todo.${ownerJid}`), null, 'todo instance tidak bocor ke bot utama');
  sent.length = 0;
  await send('#todo list');
  assert.match(bodyText(), /beli galon/);

  // Baris menu inst:cmd menjalankan perintah di instance.
  sent.length = 0;
  await handleInstanceCommand({
    record: db.getJbInstance(number),
    message: {
      key: { remoteJid: ownerJid, fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'inst:cmd:calc' }, title: 'calc' } }
    },
    reply: async (payload) => sock.sendMessage(ownerJid, typeof payload === 'string' ? { text: payload } : payload),
    sock,
    logger
  });
  assert.match(bodyText(), /#calc/, 'tombol submenu menjalankan perintah instance');

  // Perintah khusus bot utama (toko global) tidak pretend jalan: diarahkan ke bot utama.
  sent.length = 0;
  await send('#katalog');
  assert.match(bodyText(), /bot utama/i);

  // Helper config/state di luar scope tetap memakai nilai bot utama.
  assert.equal(db.getSetting('channel.current'), null);
});

await test('review 55: !jadibot bisa dipakai di bot instance, perintah owner bot utama tetap terkunci', async () => {
  const number = '6287700001811';
  const ownerJid = '6287700001812@s.whatsapp.net';
  db.setJbInstance(number, {
    ownerJid,
    ownerNumber: '6287700001812',
    number,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    storeActive: false,
    prefix: '#',
    expiresAt: Date.now() + 30 * 86_400_000
  });
  const sent = [];
  const sock = {
    user: { id: `${number}@s.whatsapp.net` },
    async sendMessage(jid, payload) {
      sent.push({ jid, payload });
      return { key: { id: `m-${sent.length}` } };
    }
  };
  const bodyText = () =>
    sent
      .map(({ payload }) => (typeof payload === 'string' ? payload : payload.text || payload.caption || JSON.stringify(payload)))
      .join('\n');
  const send = (text, jid = ownerJid) =>
    handleInstanceCommand({
      record: db.getJbInstance(number),
      message: { key: { remoteJid: jid, fromMe: false }, pushName: 'Tes', message: { conversation: text } },
      reply: async (payload) => sock.sendMessage(jid, typeof payload === 'string' ? { text: payload } : payload),
      sock,
      logger,
      now: Date.now()
    });

  // !jadibot tidak lagi ditolak: plugin jadibot mengirim menu jadi bot di chat instance.
  sent.length = 0;
  await send('#jadibot');
  const menuText = bodyText();
  assert.match(menuText, /Menu Jadi Bot/, 'menu jadi bot terkirim di instance');
  assert.ok(menuText.includes('jb:pairing') && menuText.includes('jb:qr'), 'pilihan pairing dan QR ada');

  // Interaksi jb: dari chat instance diteruskan ke plugin jadibot.
  sent.length = 0;
  await handleInstanceCommand({
    record: db.getJbInstance(number),
    message: {
      key: { remoteJid: ownerJid, fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'jb:bantuan' }, title: 'Bantuan' } }
    },
    reply: async (payload) => sock.sendMessage(ownerJid, typeof payload === 'string' ? { text: payload } : payload),
    sock,
    logger
  });
  assert.match(bodyText(), /Bantuan Jadi Bot/, 'interaksi jb: berjalan di instance');

  // Perintah owner bot utama tidak boleh dijalankan pemilik instance.
  sent.length = 0;
  await send('#listjadibot');
  assert.match(bodyText(), /khusus owner bot/i, 'pemilik instance tidak bisa melihat semua instance');
  sent.length = 0;
  await send('#stopjadibotall');
  assert.match(bodyText(), /khusus owner bot/i, 'pemilik instance tidak bisa menghentikan semua instance');

  // Owner bot utama tetap boleh.
  const mainOwner = `${config.owner.numbers[0]}@s.whatsapp.net`;
  sent.length = 0;
  await send('#listjadibot', mainOwner);
  const ownerText = bodyText();
  assert.doesNotMatch(ownerText, /khusus owner bot/i, 'owner bot utama tidak ditolak');
  assert.match(ownerText, /Daftar Jadibot|Belum ada instance/);
});

await test('review 56: perintah hasil migrasi penuh jalan dengan prefix dan data bot ini', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const { FEATURE_GROUPS } = await import('../src/plugins/menu.js');
  const { getMigrasiPlugins, getMigrasiFailures } = await import('../src/migrasi/loader.js');
  await migrasiPlugin.init();

  const replies = [];
  const sock = {
    async sendMessage(jid, payload) {
      replies.push(payload.text || '');
      return { key: { id: `m-${replies.length}` } };
    }
  };
  const makeCtx = (sender = '6281111111111@s.whatsapp.net') => ({
    sock,
    jid: '6282222222222@s.whatsapp.net',
    sender,
    userJid: sender,
    message: { key: { remoteJid: '6282222222222@s.whatsapp.net', fromMe: false }, pushName: 'Tes', message: { conversation: '' } },
    mentionedJids: [],
    isGroup: false,
    reply: async (text) => replies.push(String(text)),
    react: async () => null
  });
  const send = async (text, ctx = makeCtx()) => migrasiPlugin.onMessage(ctx, { text });

  assert.equal(await send(`${config.bot.prefix}cekbaik`), true, 'perintah cekbaik dikenali');
  assert.match(replies.at(-1), /kebaikan/i, 'cekbaik membalas hasil cek');

  assert.equal(await send(`${config.bot.prefix}rate wajahku`), true, 'perintah rate dikenali');
  assert.match(replies.at(-1), /Rating dari aku/i, 'rate membalas penilaian');

  assert.equal(await send(`${config.bot.prefix}baik`), true, 'alias cekbaik dikenali');
  assert.equal(await send('bukan perintah'), false, 'teks biasa tidak ditangani');

  // Perintah bot lama (cekjodoh) tetap milik plugin lama, bukan hasil migrasi.
  const migrasiNames = new Set(getMigrasiPlugins().map((plugin) => plugin.config.name));
  assert.equal(migrasiNames.has('cekjodoh'), false, 'cekjodoh tidak didaftarkan ganda');
  assert.ok(migrasiNames.has('cekbaik') && migrasiNames.has('rate'), 'perintah batch 1 tetap termuat');
  assert.ok(migrasiNames.size > 900, `perintah migrasi penuh termuat (${migrasiNames.size})`);
  assert.equal(getMigrasiFailures().length, 0, 'tidak ada plugin migrasi yang gagal dimuat');

  const menuCommands = new Set(FEATURE_GROUPS.flatMap((group) => group.commands.map((entry) => entry.cmd)));
  assert.ok([...migrasiNames].every((name) => menuCommands.has(name)), 'semua perintah migrasi tampil di menu');
  assert.equal(FEATURE_GROUPS.some((group) => group.key === 'migrasi'), false, 'baris menu utama tidak bertambah');
});

await test('review 57: menu dengan semua perintah migrasi tetap di batas WhatsApp', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const { buildMenuText, groupMenuText, featureMenuText, buildMenuSections } = await import('../src/plugins/menu.js');
  await migrasiPlugin.init();
  const menuBody = buildMenuText({ owner: true, isGroup: false, pushName: 'Tes', senderNumber: '628111' });
  const groupBody = groupMenuText();
  const featureBody = featureMenuText({ all: true, compact: true, prefix: config.bot.prefix });
  // Batas pesan teks WhatsApp 65.536 karakter.
  for (const [label, body] of [['menu utama', menuBody], ['menu grup', groupBody], ['daftar fitur', featureBody]]) {
    assert.ok(Buffer.byteLength(body, 'utf8') <= 65536, `${label} maksimal 65.536 byte`);
  }
  sent.length = 0;
  await sendList(sock, '6282222222222@s.whatsapp.net', {
    title: config.menu.title,
    body: menuBody,
    footer: 'footer',
    buttonText: 'Buka Menu',
    sections: buildMenuSections({ owner: true, page: 0 })
  });
  const interactive = sent.at(-1).payload.interactive;
  assert.ok(interactive.body.length <= 1024, 'body list maksimal 1024 karakter');
  assert.ok(interactive.header.title.length <= 60, 'judul list maksimal 60 karakter');
  assert.ok(String(interactive.footer).length <= 60, 'footer list maksimal 60 karakter');
  const rows = interactive.nativeFlow.buttons[0].sections.flatMap((section) => section.rows);
  assert.ok(rows.length <= 10, 'baris list maksimal 10');
  assert.ok(rows.every((row) => row.title.length <= 24 && (row.description || '').length <= 72));
});

await test('review 58: perwakilan handler dari beberapa kategori migrasi berjalan lewat bridge', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  await migrasiPlugin.init();
  const replies = [];
  const sock = {
    async sendMessage(jid, payload) {
      replies.push(payload.text || payload.caption || '');
      return { key: { id: `m-${replies.length}` } };
    }
  };
  const makeCtx = () => ({
    sock,
    jid: '6283333333333@s.whatsapp.net',
    sender: '6281111111112@s.whatsapp.net',
    userJid: '6281111111112@s.whatsapp.net',
    message: { key: { remoteJid: '6283333333333@s.whatsapp.net', fromMe: false }, pushName: 'Tes', message: { conversation: '' } },
    mentionedJids: [],
    isGroup: false,
    reply: async (text) => replies.push(String(text)),
    react: async () => null,
    isOwner: false
  });
  const send = async (text) => {
    replies.length = 0;
    const handled = await migrasiPlugin.onMessage(makeCtx(), { text: `${config.bot.prefix}${text}` });
    return { handled, text: replies.join('\n') };
  };

  const kalkulator = await send('kalkulatormbg 2+3');
  assert.equal(kalkulator.handled, true);
  assert.match(kalkulator.text, /KALKULATOR MBG/i, 'tools: kalkulatormbg membalas hitungan');

  const apakah = await send('apakah aku bisa kaya');
  assert.equal(apakah.handled, true);
  assert.match(apakah.text, /apakah aku bisa kaya\?/i, 'fun: apakah memakai teks pengguna');

  const tebakkata = await send('tebakkata');
  assert.equal(tebakkata.handled, true);
  assert.match(tebakkata.text, /TEBAK KATA/i, 'game: tebakkata memakai data lokal');

  const cekganteng = await send('cekganteng');
  assert.equal(cekganteng.handled, true);
  assert.match(cekganteng.text, /kegantengan/i, 'cek: cekganteng membalas skor');

  const asahotak = await send('asahotak');
  assert.equal(asahotak.handled, true);
  assert.match(asahotak.text, /ASAH OTAK/i, 'game: asahotak memulai soal');

  const crypto = await send('crypto');
  assert.equal(crypto.handled, true);
  assert.match(crypto.text, /CEK HARGA CRYPTO/i, 'tools: crypto tanpa argumen menampilkan bantuan');

  const level = await send('level');
  assert.equal(level.handled, true);
  assert.match(level.text, /LEVEL INFO/i, 'user: level menampilkan profil');

  const toprole = await send('toprole');
  assert.equal(toprole.handled, true);
  assert.match(toprole.text, /TOP ROLE LEADERBOARD/i, 'rpg: toprole menampilkan papan peringkat');

  const unknown = await send('tidakadasamasekali');
  assert.equal(unknown.handled, false, 'perintah tak dikenal tidak ditangani');
});

console.log(`\n${passed} test lulus, ${failures.length} gagal.`);
if (failures.length) {
  for (const failure of failures) {
    console.error(`\n✗ ${failure.name}\n${failure.error.stack}`);
  }
  process.exit(1);
}
process.exit(0);
