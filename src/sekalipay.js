import fs from 'node:fs';
import path from 'node:path';
import config from '../config.js';
import { makeRefId } from './helpers.js';

export class SekaliPayError extends Error {
  constructor(message, { status, code, data, field } = {}) {
    super(message);
    this.name = 'SekaliPayError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.field = field ?? data?.field ?? null;
  }
}

const isCode = (value) => typeof value === 'string' && /^[A-Z][A-Z0-9_]*$/.test(value);
const RETRYABLE_CODES = new Set([
  'HTTP_5XX',
  'HTTP_429',
  'TIMEOUT',
  'NETWORK_ERROR',
  'INTERNAL_SERVER_ERROR',
  'CATALOG_REBUILDING'
]);
const DEFAULT_CATALOG_CACHE_FILE = 'data/catalog-cache.json';

export class SekaliPayClient {
  constructor(options = {}) {
    this.baseUrl = String(options.baseUrl || config.sekalipay.baseUrl).replace(/\/$/, '');
    this.apiKey = options.apiKey ?? config.sekalipay.apiKey;
    this.timeoutMs = options.timeoutMs || config.sekalipay.timeoutMs;
    this.retryDelayMs = options.retryDelayMs;
    this.logger = options.logger || null;
    this.cacheFile = options.cacheFile ?? config.sekalipay.catalogCacheFile ?? DEFAULT_CATALOG_CACHE_FILE;
    this.diskLoaded = false;
    this.diskCache = null;
    this.cache = new Map();
  }

  async request(path, { method = 'GET', body, query = {}, headers = {}, timeoutMs, retries, retryDelayMs } = {}) {
    // Hanya method GET yang aman diulang otomatis. POST tidak diulang agar
    // tidak membuat transaksi ganda.
    const maxRetries = Number.isInteger(retries) ? retries : method === 'GET' ? 2 : 0;
    let lastError = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await this.requestOnce(path, { method, body, query, headers, timeoutMs });
      } catch (error) {
        lastError = error;
        const retryable = error instanceof SekaliPayError && RETRYABLE_CODES.has(error.code);
        if (!retryable || attempt >= maxRetries) throw error;
        const delay = Number.isFinite(retryDelayMs)
          ? retryDelayMs
          : this.retryDelayMs ?? Math.min(4000, (error.code === 'CATALOG_REBUILDING' ? 1500 : 400) * 2 ** attempt);
        this.logger?.debug?.(
          { path, method, attempt: attempt + 1, code: error.code, delay },
          'Payment gateway sibuk; mencoba lagi'
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    throw lastError;
  }

  async requestOnce(path, { method = 'GET', body, query = {}, headers = {}, timeoutMs } = {}) {
    if (!this.apiKey) {
      throw new SekaliPayError('PAYMENT_API_KEY belum diisi. Isi .env atau config.js.', {
        code: 'MISSING_API_KEY'
      });
    }

    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || this.timeoutMs);

    try {
      const response = await fetch(url, {
        method,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'akszyn-store-bot/1.1',
          'X-APIKEY': this.apiKey,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers
        },
        body: body ? JSON.stringify(body) : undefined
      });

      const text = await response.text();
      let data;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { raw: text };
      }

      if (!response.ok) {
        // Kode error bisa ada di error_code, code, atau message (dokumentasi SekaliPay).
        const apiCode = [data?.error_code, data?.code, data?.message].find(isCode) || null;
        const code = apiCode || (response.status >= 500 ? 'HTTP_5XX' : `HTTP_${response.status}`);
        const message = data?.error || data?.message || data?.message_code || `HTTP ${response.status}`;
        throw new SekaliPayError(message, { status: response.status, code, data });
      }

      return data;
    } catch (error) {
      if (error instanceof SekaliPayError) throw error;
      if (error.name === 'AbortError') {
        throw new SekaliPayError('Request ke payment gateway timeout.', { code: 'TIMEOUT' });
      }
      throw new SekaliPayError(error.message || 'Network error.', { code: 'NETWORK_ERROR' });
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- Balance ----------
  async balance() {
    return this.request('/v1/balance');
  }

  async channels() {
    return this.request('/v1/balance/channels');
  }

  async mutations(params = {}) {
    return this.request('/v1/balance/mutations', { query: params });
  }

  async topupBalance({ refId, code, amount }) {
    const nominal = Number(amount);
    if (!Number.isFinite(nominal) || nominal <= 0) {
      throw new SekaliPayError('Nominal top up tidak valid.', { code: 'INVALID_AMOUNT' });
    }
    return this.request('/v1/balance', {
      method: 'POST',
      body: {
        ref_id: refId || makeRefId('TP'),
        code,
        amount: nominal
      }
    });
  }

  // ---------- Catalog ----------
  loadCatalogFromDisk() {
    if (this.diskLoaded) return;
    this.diskLoaded = true;
    if (!this.cacheFile) return;
    try {
      const raw = fs.readFileSync(this.cacheFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.items) && parsed.items.length) {
        // Hanya cadangan saat server gagal. Data segar tetap diambil dari API.
        this.diskCache = { at: Number(parsed.at) || 0, data: parsed.items };
      }
    } catch {
      // File cache belum ada atau rusak. Abaikan.
    }
  }

  saveCatalogToDisk(data, at = Date.now()) {
    if (!this.cacheFile) return;
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      fs.writeFileSync(this.cacheFile, JSON.stringify({ at, items: data }));
    } catch (error) {
      this.logger?.debug?.({ error: error.message }, 'Gagal menyimpan cache katalog');
    }
  }

  async items({ force = false } = {}) {
    const cacheKey = 'items';
    this.loadCatalogFromDisk();
    const cached = this.cache.get(cacheKey);
    const now = Date.now();

    if (!force && cached && now - cached.at < config.sekalipay.catalogCacheTtlMs) {
      return cached.data;
    }

    try {
      // Wajib pakai garis miring di akhir. Tanpa garis miring, nginx SekaliPay
      // membalas 503 Service Temporarily Unavailable, bukan JSON API.
      const response = await this.request('/v1/item/', { query: { per_page: 'all' } });
      const normalized = normalizeCatalog(response);
      if (normalized.length || !cached?.data?.length) {
        this.cache.set(cacheKey, { at: now, data: normalized });
        if (normalized.length) this.saveCatalogToDisk(normalized, now);
      }
      return normalized.length ? normalized : cached?.data || normalized;
    } catch (error) {
      // Server SekaliPay sedang gangguan (503/timeout/jaringan). Pakai katalog
      // terakhir yang berhasil diambil agar toko tetap bisa dibuka.
      const stale = cached?.data?.length ? cached : this.diskCache;
      if (!stale) throw error;
      this.logger?.warn?.(
        {
          code: error.code,
          status: error.status,
          ageMinutes: Math.round((now - stale.at) / 60000)
        },
        'Katalog payment gateway gagal dimuat; memakai cache terakhir'
      );
      return stale.data;
    }
  }

  async itemDetail(id, { quantity, providerQty } = {}) {
    return this.request(`/v1/item/${encodeURIComponent(id)}`, {
      query: {
        quantity: quantity !== undefined ? quantity : undefined,
        provider_qty: providerQty !== undefined && providerQty !== null ? providerQty : undefined
      }
    });
  }

  async validateAccount({ itemId, customerId, zoneId }) {
    const body = {
      item_id: Number(itemId),
      customer_id: String(customerId)
    };
    if (zoneId !== undefined && zoneId !== null && zoneId !== '') body.zone_id = String(zoneId);
    return this.request('/v1/item/validate', { method: 'POST', body });
  }

  async validationServices() {
    return this.request('/v1/validation/services');
  }

  // ---------- Stock lock ----------
  async lockStock({ itemId, quantity = 1, durationSec }) {
    return this.request('/v1/item/lock', {
      method: 'POST',
      body: {
        item_id: Number(itemId),
        quantity: Number(quantity),
        lock_duration: Math.min(600, Math.max(60, Number(durationSec || config.store.lockDurationSec)))
      }
    });
  }

  async activeLocks() {
    return this.request('/v1/item/lock');
  }

  async releaseLock(lockToken) {
    return this.request(`/v1/item/lock/${encodeURIComponent(lockToken)}`, { method: 'DELETE' });
  }

  // ---------- Transactions ----------
  async transactions(params = {}) {
    return this.request('/v1/trx', { query: params });
  }

  async transaction(refId) {
    return this.request(`/v1/trx/${encodeURIComponent(refId)}`);
  }

  async inquiry({ itemId, target }) {
    return this.request('/v1/trx/inquiry', {
      method: 'POST',
      body: { item_id: Number(itemId), target }
    });
  }

  async createOrder({
    itemId,
    variantId,
    quantity = 1,
    note = '',
    zoneId,
    providerQty,
    lockToken,
    inquiryToken,
    refId
  }) {
    const finalRefId = refId || makeRefId('WA');
    const cart = {
      item_id: Number(itemId),
      ...(variantId ? { variant_id: Number(variantId) } : {}),
      quantity: Number(quantity)
    };

    if (note !== undefined && note !== null && note !== '') cart.note = note;
    if (zoneId !== undefined && zoneId !== null && zoneId !== '') cart.zone_id = String(zoneId);
    if (providerQty !== undefined && providerQty !== null) cart.provider_qty = Number(providerQty);
    if (inquiryToken) cart.inquiry_token = inquiryToken;

    const body =
      config.sekalipay.orderPayloadStyle === 'legacy'
        ? {
            ref_id: finalRefId,
            item_id: cart.item_id,
            ...(variantId ? { variant_id: Number(variantId) } : {}),
            quantity: cart.quantity,
            ...(cart.note ? { note: cart.note } : {}),
            ...(cart.zone_id ? { zone_id: cart.zone_id } : {}),
            ...(cart.provider_qty ? { provider_qty: cart.provider_qty } : {}),
            ...(cart.inquiry_token ? { inquiry_token: cart.inquiry_token } : {})
          }
        : {
            ref_id: finalRefId,
            ...(lockToken ? { lock_token: lockToken } : {}),
            carts: [cart]
          };

    return this.request('/v1/trx', { method: 'POST', body });
  }

  // ---------- Leaderboard ----------
  async leaderboard() {
    return this.request('/v1/leaderboard');
  }

  async leaderboardProfile() {
    return this.request('/v1/leaderboard/profile');
  }
}

// ---------- Normalization ----------

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.variants)) return value.variants;
  if (Array.isArray(value?.products)) return value.products;
  return [];
}

function toNumberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeFields(list) {
  return asArray(list)
    .map((field) => {
      if (typeof field === 'string') {
        return { key: field, label: field, required: true };
      }
      if (!field || typeof field !== 'object') return null;
      const key = field.key || field.name || field.field;
      if (!key) return null;
      return {
        key: String(key),
        label: String(field.label || field.name || key),
        required: field.required !== false,
        min: toNumberOrNull(field.min),
        max: toNumberOrNull(field.max),
        step: toNumberOrNull(field.step),
        type: field.type || null
      };
    })
    .filter(Boolean);
}

function normalizeProviderMeta(meta) {
  if (!meta || typeof meta !== 'object') {
    return { openDenom: false, minQty: null, maxQty: null, stepQty: null, qtyLabel: 'Nominal' };
  }
  return {
    openDenom: Boolean(meta.open_denom ?? meta.openDenom),
    minQty: toNumberOrNull(meta.min_qty ?? meta.minQty),
    maxQty: toNumberOrNull(meta.max_qty ?? meta.maxQty),
    stepQty: toNumberOrNull(meta.step_qty ?? meta.stepQty),
    qtyLabel: meta.qty_label || meta.qtyLabel || 'Nominal'
  };
}

function normalizeValidation(validation) {
  if (!validation || typeof validation !== 'object') {
    return { available: false, requiresZoneId: false, fields: [], endpoint: null };
  }
  return {
    available: Boolean(validation.available),
    requiresZoneId: Boolean(validation.requires_zone_id ?? validation.requiresZoneId),
    fields: normalizeFields(validation.fields),
    endpoint: validation.endpoint || null
  };
}

function normalizeVariant(raw, context = {}) {
  const variantId = raw.id ?? raw.variant_id ?? raw.variantId ?? raw.item_id ?? raw.itemId;
  const rawProductName = raw.product_name || raw.item_name || raw.productName || context.productName || raw.name || raw.title || 'Produk';
  const rawVariantName = raw.variant_name || raw.variantName || (context.hasProduct ? raw.name || raw.title : null);
  const productName = String(rawProductName);
  const variantName = rawVariantName ? String(rawVariantName) : '';
  const displayName =
    variantName && variantName.toLowerCase() !== productName.toLowerCase()
      ? `${productName} - ${variantName}`
      : productName;

  const categoryRaw = raw.category_name || raw.category || context.categoryName || 'Umum';

  // Data region bisa ada di level produk, bukan di varian (nama field bisa macam-macam).
  // Salin field region dari produk ke raw varian agar terdeteksi.
  const productRaw = context.product && typeof context.product === 'object' ? context.product : {};
  const regionKeyPattern = /region|country|negara|wilayah/i;
  const hasOwnRegion = Object.entries(raw).some(
    ([key, value]) => regionKeyPattern.test(key) && value !== null && value !== undefined && value !== ''
  );
  const productRegionEntry = hasOwnRegion
    ? null
    : Object.entries(productRaw).find(
        ([key, value]) => regionKeyPattern.test(key) && value !== null && value !== undefined && value !== ''
      );
  const rawWithRegion = productRegionEntry ? { ...raw, region: productRegionEntry[1] } : raw;

  return {
    id: variantId,
    itemId: variantId,
    variantId,
    productId: context.productId ?? raw.product_id ?? raw.productId ?? null,
    categoryId: context.categoryId ?? raw.category_id ?? null,
    category: typeof categoryRaw === 'object' ? categoryRaw?.name || 'Umum' : String(categoryRaw),
    productName,
    variantName: variantName || productName,
    displayName,
    sku: raw.sku || null,
    price: toNumberOrNull(raw.price ?? raw.selling_price ?? raw.price_amount) ?? 0,
    stock: toNumberOrNull(raw.stock ?? raw.stock_count),
    orderProcess: String(raw.order_process || raw.orderProcess || context.product?.order_process || 'auto').toLowerCase(),
    h2hProvider: raw.h2h_provider ?? raw.h2hProvider ?? null,
    providerMeta: normalizeProviderMeta(raw.provider_meta ?? raw.providerMeta),
    requiredFields: normalizeFields(raw.required_fields ?? raw.requiredFields),
    validation: normalizeValidation(raw.validation),
    sellerNote: raw.seller_note || raw.sellerNote || context.product?.seller_note || null,
    raw: rawWithRegion
  };
}

/**
 * Normalisasi katalog SekaliPay ke daftar varian datar (satu varian = satu item order).
 * Mendukung: categories[].products[].variants[], items[].variants[], baris varian datar,
 * dan baris item datar.
 */
export function normalizeCatalog(payload) {
  const root = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : asArray(payload?.items ?? payload);
  const out = [];
  const seen = new Set();

  const push = (variant, context) => {
    if (!variant || typeof variant !== 'object') return;
    const normalized = normalizeVariant(variant, context);
    if (normalized.variantId === undefined || normalized.variantId === null) return;
    const key = String(normalized.variantId);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(normalized);
  };

  for (const row of root) {
    if (!row || typeof row !== 'object') continue;

    const rowCategoryName = row.category_name || row.category || row.name;
    const rowCategoryId = row.category_id ?? null;

    // 1. Kategori dengan products[].variants[]
    if (Array.isArray(row.products)) {
      for (const product of row.products) {
        if (!product || typeof product !== 'object') continue;
        const context = {
          categoryId: row.id,
          categoryName: rowCategoryName,
          productId: product.id,
          productName: product.name || row.name,
          product,
          hasProduct: true
        };
        const variants = asArray(product.variants);
        if (variants.length) {
          for (const variant of variants) push(variant, context);
        } else {
          push(product, context);
        }
      }
      continue;
    }

    // 2. Item dengan variants[] langsung
    if (Array.isArray(row.variants) && row.variants.length) {
      const context = {
        categoryId: rowCategoryId,
        categoryName: rowCategoryName,
        productId: row.id,
        productName: row.name || row.product_name,
        product: row,
        hasProduct: true
      };
      for (const variant of row.variants) push(variant, context);
      continue;
    }

    // 3. Baris varian datar
    if (row.variant_id !== undefined || row.variant_name !== undefined) {
      push(row, {
        categoryId: rowCategoryId,
        categoryName: rowCategoryName,
        productId: row.product_id ?? row.productId ?? row.item_id,
        productName: row.product_name || row.item_name || row.name
      });
      continue;
    }

    // 4. Baris item datar (item itu sendiri adalah varian)
    push(row, {
      categoryId: rowCategoryId,
      categoryName: rowCategoryName,
      productId: row.product_id ?? row.productId ?? null,
      productName: row.product_name || row.item_name || row.name
    });
  }

  return out;
}

export function unwrapData(payload) {
  if (payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
    return payload.data;
  }
  return payload || {};
}

export function isNotFoundError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  return error.status === 404 || code === 'ITEM_NOT_FOUND' || code === 'NOT_FOUND' || code === 'HTTP_404';
}
