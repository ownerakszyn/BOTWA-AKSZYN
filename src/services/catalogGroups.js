import config from '../../config.js';

/**
 * Pengelompokan katalog untuk tampilan WhatsApp:
 * kategori -> game/layanan (game populer dulu) -> region (jika ada) -> varian produk.
 * Semua berasal dari katalog API; tidak ada produk yang di-hardcode.
 */

const REGION_WORDS = [
  ['indonesia', 'Indonesia'],
  ['indo', 'Indonesia'],
  ['idn', 'Indonesia'],
  ['malaysia', 'Malaysia'],
  ['singapore', 'Singapura'],
  ['singapura', 'Singapura'],
  ['thailand', 'Thailand'],
  ['thailandia', 'Thailand'],
  ['philippines', 'Filipina'],
  ['filipina', 'Filipina'],
  ['vietnam', 'Vietnam'],
  ['asia tenggara', 'Asia Tenggara'],
  ['global', 'Global'],
  ['sea', 'SEA'],
  ['asia', 'Asia'],
  ['south korea', 'Korea Selatan'],
  ['korea selatan', 'Korea Selatan'],
  ['jepang', 'Jepang'],
  ['japan', 'Jepang'],
  ['korea', 'Korea'],
  ['taiwan', 'Taiwan'],
  ['hong kong', 'Hong Kong'],
  ['hongkong', 'Hong Kong'],
  ['brasil', 'Brasil'],
  ['brazil', 'Brasil'],
  ['turki', 'Turki'],
  ['turkey', 'Turki'],
  ['india', 'India'],
  ['united states', 'Amerika Serikat'],
  ['amerika serikat', 'Amerika Serikat'],
  ['usa', 'Amerika Serikat'],
  ['eropa', 'Eropa'],
  ['europe', 'Eropa'],
  ['united kingdom', 'Inggris'],
  ['inggris', 'Inggris'],
  ['uk', 'Inggris'],
  ['jerman', 'Jerman'],
  ['germany', 'Jerman'],
  ['prancis', 'Prancis'],
  ['france', 'Prancis'],
  ['rusia', 'Rusia'],
  ['russia', 'Rusia'],
  ['australia', 'Australia'],
  ['kanada', 'Kanada'],
  ['canada', 'Kanada'],
  ['meksiko', 'Meksiko'],
  ['mexico', 'Meksiko'],
  ['arab saudi', 'Arab Saudi'],
  ['saudi arabia', 'Arab Saudi'],
  ['uni emirat arab', 'Uni Emirat Arab'],
  ['uae', 'Uni Emirat Arab']
].sort((a, b) => b[0].length - a[0].length);

const REGION_CODES = new Map([
  ['id', 'Indonesia'],
  ['idn', 'Indonesia'],
  ['my', 'Malaysia'],
  ['mys', 'Malaysia'],
  ['sg', 'Singapura'],
  ['sgp', 'Singapura'],
  ['ph', 'Filipina'],
  ['phl', 'Filipina'],
  ['th', 'Thailand'],
  ['tha', 'Thailand'],
  ['vn', 'Vietnam'],
  ['vnm', 'Vietnam'],
  ['jp', 'Jepang'],
  ['jpn', 'Jepang'],
  ['kr', 'Korea'],
  ['kor', 'Korea'],
  ['tw', 'Taiwan'],
  ['twn', 'Taiwan'],
  ['hk', 'Hong Kong'],
  ['hkg', 'Hong Kong'],
  ['br', 'Brasil'],
  ['bra', 'Brasil'],
  ['tr', 'Turki'],
  ['tur', 'Turki'],
  ['in', 'India'],
  ['ind', 'India'],
  ['us', 'Amerika Serikat'],
  ['eu', 'Eropa'],
  ['gb', 'Inggris'],
  ['au', 'Australia'],
  ['ca', 'Kanada'],
  ['de', 'Jerman'],
  ['fr', 'Prancis'],
  ['ru', 'Rusia'],
  ['mx', 'Meksiko'],
  ['sa', 'Arab Saudi'],
  ['ae', 'Uni Emirat Arab']
]);

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function matchRegionToken(token, { allowCode = true } = {}) {
  const text = String(token || '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!text) return null;
  if (allowCode && REGION_CODES.has(text)) return REGION_CODES.get(text);
  for (const [name, label] of REGION_WORDS) {
    if (name.length < 3) continue;
    if (new RegExp(`(^|[^a-z])${escapeRegex(name)}([^a-z]|$)`).test(text)) return label;
  }
  return null;
}

function cleanBase(text) {
  return String(text || '')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\[\s*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—|,]+|[\s\-–—|,]+$/g, '')
    .trim();
}

/**
 * Pisahkan nama region dari nama produk/varian.
 * Contoh: "Mobile Legends (Indonesia)" -> { base: "Mobile Legends", region: "Indonesia" }
 */
export function extractRegion(name) {
  let text = String(name || '').trim();
  let region = null;

  if (!text) return { base: '', region: null };

  // 1. Region di dalam kurung: "(Indonesia)", "[MY]"
  text = text.replace(/\(([^()]*)\)|\[([^[\]]*)\]/g, (match, paren, bracket) => {
    if (region) return match;
    const found = matchRegionToken(paren ?? bracket, { allowCode: true });
    if (!found) return match;
    region = found;
    return ' ';
  });

  // 2. Region sebagai segmen setelah pemisah: "Mobile Legends - Malaysia"
  if (!region) {
    const segments = text.split(/\s+[-–—|]\s+/);
    if (segments.length > 1) {
      const kept = [];
      for (const segment of segments) {
        if (!region) {
          const found = matchRegionToken(segment, { allowCode: true });
          if (found) {
            region = found;
            continue;
          }
        }
        kept.push(segment);
      }
      if (region) text = kept.join(' ');
    }
  }

  // 3. Region di akhir nama: "Mobile Legends Malaysia" atau "MOBILE LEGENDS ID"
  if (!region) {
    const words = text.split(/\s+/);
    for (let count = 3; count >= 1 && !region; count--) {
      if (words.length <= count) continue;
      const tail = words.slice(-count).join(' ');
      const found = matchRegionToken(tail, { allowCode: false });
      if (found) {
        region = found;
        words.splice(words.length - count, count);
        text = words.join(' ');
        break;
      }
    }
    if (!region && words.length > 1) {
      const last = words[words.length - 1];
      const upper = /^[A-Z]{2,3}$/.test(last);
      if (upper && REGION_CODES.has(last.toLowerCase())) {
        region = REGION_CODES.get(last.toLowerCase());
        words.pop();
        text = words.join(' ');
      }
    }

    // 4. Region di depan nama: "ID 86 Diamonds", "Mobile Legends - ID" sudah tertangani,
    //    atau "Indonesia 86 Diamonds".
    if (!region && words.length > 1) {
      const first = words[0];
      if (/^[A-Z]{2,3}$/.test(first) && REGION_CODES.has(first.toLowerCase())) {
        region = REGION_CODES.get(first.toLowerCase());
        words.shift();
        text = words.join(' ');
      }
    }
    if (!region && words.length > 2) {
      const firstTwo = words.slice(0, 2).join(' ');
      const found = matchRegionToken(firstTwo, { allowCode: false });
      if (found) {
        region = found;
        words.splice(0, 2);
        text = words.join(' ');
      }
    }
  }

  const base = cleanBase(text);
  return { base: base || String(name || '').trim(), region };
}

function normalizeRawRegion(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    return normalizeRawRegion(
      value.name || value.label || value.region || value.code || value.country || value.country_code || null
    );
  }
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > 40) return null;
  return matchRegionToken(text, { allowCode: true }) || text;
}

// Cari field region dari nama key apa pun yang mengandung region/country/negara/wilayah.
const REGION_KEY_RE = /region|country|negara|wilayah/i;

function rawRegionFrom(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  for (const [key, value] of Object.entries(raw)) {
    if (!REGION_KEY_RE.test(key)) continue;
    if (value === null || value === undefined || value === '') continue;
    if (typeof value === 'object') {
      const nested = normalizeRawRegion(value);
      if (nested) return nested;
      continue;
    }
    const found = normalizeRawRegion(value);
    if (found) return found;
  }
  return null;
}

// Region dari SKU untuk produk game, mis. "ML-ID-86" atau "FF_MY".
function regionFromSku(sku) {
  const text = String(sku || '').trim();
  if (!text) return null;
  const tokens = text.split(/[-_/|\s]+/).filter(Boolean);
  for (const token of tokens) {
    if (/^[A-Za-z]{2,3}$/.test(token)) {
      const code = REGION_CODES.get(token.toLowerCase());
      if (code) return code;
    }
    const word = matchRegionToken(token, { allowCode: false });
    if (word) return word;
  }
  return null;
}

/**
 * Ambil info tampilan satu item katalog: nama game/produk, region, label varian.
 */
export function getItemInfo(item = {}) {
  const raw = item.raw || {};
  const rawRegion = rawRegionFrom(raw);

  const product = extractRegion(item.productName || item.displayName || 'Produk');
  const variant = extractRegion(item.variantName || '');
  const game = product.base || String(item.productName || item.displayName || 'Produk');

  // SKU hanya dipakai untuk produk game, dan hanya jika nama/field region tidak ada.
  const skuRegion = !product.region && !variant.region && !rawRegion && getItemCategory(item) === 'game'
    ? regionFromSku(item.sku)
    : null;

  // Urutan: region dari nama produk, nama varian, field region mentah (termasuk dari produk), lalu SKU.
  const region = product.region || variant.region || rawRegion || skuRegion || null;

  const variantBase = variant.base || '';
  const variantLabel =
    variantBase && variantBase.toLowerCase() !== game.toLowerCase() ? variantBase : '';

  return { game, region: region || null, variantLabel };
}

// ---------- Kategori ----------

export const CATEGORY_KEYS = ['game', 'pulsa', 'data', 'ewallet', 'voucher', 'smm', 'tagihan', 'lainnya'];
const GENERIC_CATEGORY = new Set(['', 'umum', 'general', 'lainnya', 'lain-lain', 'other', 'others', 'uncategorized', '-', 'default']);

const normalizeText = (value = '') =>
  String(value || '')
    .toLowerCase()
    .replace(/[_/|]+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Ubah nama kategori mentah menjadi kunci kategori baku (case-insensitive, dukung alias).
 * Kategori yang tidak dikenali masuk ke 'lainnya'.
 */
export function resolveCategoryKey(rawName) {
  const text = normalizeText(rawName);
  if (!text) return 'lainnya';

  const aliases = config.catalog?.categoryAliases || {};
  const order = (config.catalog?.categoryOrder || CATEGORY_KEYS).filter((key) => key !== 'lainnya');

  // 1. Cocok persis dengan kunci kategori atau alias.
  for (const key of order) {
    const names = [key, ...(aliases[key] || [])].map(normalizeText);
    if (names.includes(text)) return key;
  }

  // 2. Cocok sebagian (kata utuh) sesuai urutan prioritas kategori.
  for (const key of order) {
    const names = [key, ...(aliases[key] || [])].map(normalizeText).filter((name) => name.length >= 3);
    for (const name of names) {
      if (new RegExp(`(^|[^a-z0-9])${escapeRegex(name)}([^a-z0-9]|$)`).test(text)) return key;
    }
  }
  return 'lainnya';
}

export function categoryLabel(key) {
  const labels = config.catalog?.categoryLabels || {};
  return labels[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Tentukan kategori baku satu item katalog.
 * Prioritas: field kategori resmi dari API. Jika kosong/generik, pakai nama produk/varian/sku/raw.
 */
export function getItemCategory(item = {}) {
  const raw = item.raw || {};
  const categoryFields = [
    item.category,
    raw.category_name,
    raw.categoryName,
    raw.category,
    raw.category_label
  ];
  for (const value of categoryFields) {
    const name = typeof value === 'object' && value ? value.name : value;
    if (name === undefined || name === null) continue;
    if (GENERIC_CATEGORY.has(normalizeText(name))) continue;
    const key = resolveCategoryKey(name);
    if (key !== 'lainnya') return key;
  }

  const fallbackFields = [
    raw.category_id,
    item.productName,
    item.variantName,
    item.sku,
    raw.type,
    raw.product_type,
    raw.group,
    raw.subcategory,
    raw.sub_category
  ];
  for (const value of fallbackFields) {
    if (value === undefined || value === null || value === '') continue;
    const key = resolveCategoryKey(value);
    if (key !== 'lainnya') return key;
  }
  return 'lainnya';
}

/**
 * Kelompokkan item per kategori baku sesuai config.catalog.categoryOrder.
 */
export function groupByCategory(items = []) {
  const order = [...(config.catalog?.categoryOrder || CATEGORY_KEYS)];
  if (!order.includes('lainnya')) order.push('lainnya');
  const buckets = new Map(order.map((key) => [key, []]));

  for (const item of items) {
    const key = getItemCategory(item);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }

  return order
    .map((key) => ({
      key,
      label: categoryLabel(key),
      items: buckets.get(key) || [],
      count: (buckets.get(key) || []).length
    }))
    .filter((group) => group.count > 0);
}

// ---------- Game populer ----------

const POPULAR_ALIASES = {
  'pubg mobile': ['pubg', 'pubg mobile', 'pubg global'],
  'mobile legends': ['mobile legends', 'mobile legend', 'mlbb', 'ml'],
  'free fire': ['free fire', 'freefire', 'ff'],
  'genshin impact': ['genshin impact', 'genshin'],
  'honor of kings': ['honor of kings', 'hok'],
  'call of duty mobile': ['call of duty mobile', 'call of duty', 'cod mobile', 'codm'],
  valorant: ['valorant'],
  roblox: ['roblox'],
  mlbb: ['mobile legends', 'mobile legend', 'mlbb'],
  ff: ['free fire', 'freefire', 'ff']
};

function nameKey(name) {
  return normalizeText(name);
}

function popularCandidates(popular) {
  const base = nameKey(popular);
  const aliases = (POPULAR_ALIASES[base] || []).map(nameKey);
  return [...new Set([base, ...aliases].filter(Boolean))];
}

/**
 * Peringkat game populer berdasarkan config.catalog.popularGames. -1 jika tidak populer.
 * Hanya nama yang cocok dengan nama dari API yang mendapat peringkat.
 */
export function popularRank(name) {
  const key = nameKey(name);
  if (!key) return -1;
  const popularGames = config.catalog?.popularGames || [];
  for (let index = 0; index < popularGames.length; index += 1) {
    for (const candidate of popularCandidates(popularGames[index])) {
      if (key === candidate) return index;
      if (candidate.length >= 4 && new RegExp(`(^|[^a-z0-9])${escapeRegex(candidate)}([^a-z0-9]|$)`).test(key)) {
        return index;
      }
    }
  }
  return -1;
}

export function sortGames(games = []) {
  const limit = Number(config.catalog?.popularLimit ?? 10);
  const withRank = games.map((game) => ({ game, rank: popularRank(game.name) }));
  const popular = withRank
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.game.name.localeCompare(b.game.name))
    .slice(0, Math.max(0, limit));
  const rest = withRank
    .filter((entry) => entry.rank < 0)
    .sort((a, b) => a.game.name.localeCompare(b.game.name));
  return [...popular.map((entry) => entry.game), ...rest.map((entry) => entry.game)];
}

/**
 * Kelompokkan semua item katalog per game/produk dan region.
 * Nama yang sama (beda kapitalisasi/spasi/region) digabung jadi satu.
 */
export function groupCatalog(items = []) {
  const games = new Map();

  for (const item of items) {
    const info = getItemInfo(item);
    const key = nameKey(info.game) || info.game.toLowerCase();
    let game = games.get(key);
    if (!game) {
      game = { name: cleanBase(info.game) || info.game, items: [], regions: new Map() };
      games.set(key, game);
    }
    const entry = { item, info };
    game.items.push(entry);

    if (info.region) {
      const regionKey = info.region.toLowerCase();
      let region = game.regions.get(regionKey);
      if (!region) {
        region = { name: info.region, items: [] };
        game.regions.set(regionKey, region);
      }
      region.items.push(entry);
    }
  }

  return sortGames([...games.values()]);
}

/**
 * Cari satu game berdasarkan namanya (tanpa peduli huruf besar/kecil).
 */
export function findGame(items = [], gameName = '') {
  const key = nameKey(gameName) || String(gameName || '').trim().toLowerCase();
  if (!key) return null;
  return groupCatalog(items).find((game) => (nameKey(game.name) || game.name.toLowerCase()) === key) || null;
}
