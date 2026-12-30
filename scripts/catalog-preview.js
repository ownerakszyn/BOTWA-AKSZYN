/**
 * Cek hasil pengelompokan katalog SekaliPay tanpa WhatsApp.
 * Jalankan di Termux: node scripts/catalog-preview.js
 * Tidak menampilkan API key. Hanya membaca .env lalu memanggil GET /v1/item.
 */
import config from '../config.js';
import { SekaliPayClient } from '../src/sekalipay.js';
import {
  categoryLabel,
  getItemCategory,
  getItemInfo,
  groupByCategory,
  groupCatalog,
  resolveCategoryKey
} from '../src/services/catalogGroups.js';

const api = new SekaliPayClient();

function main() {
  if (!config.sekalipay.apiKey) {
    console.error('PAYMENT_API_KEY belum diisi di .env');
    process.exit(1);
  }
  return api.items({ force: true });
}

const items = await main().catch((error) => {
  console.error(`Gagal ambil katalog: ${error.code || error.message}`);
  process.exit(1);
});

console.log(`Total item: ${items.length}`);
console.log(`Urutan kategori: ${config.catalog.categoryOrder.map((key) => categoryLabel(key)).join(', ')}\n`);

// Mode debug satu game: node scripts/catalog-preview.js "Mobile Legends"
// Menampilkan nama produk, contoh varian, dan field mentah untuk melihat cara API menandai region.
const targetGame = String(process.argv[2] || '').trim().toLowerCase();
if (targetGame) {
  const gameItems = items.filter((item) => getItemCategory(item) === 'game');
  const games = groupCatalog(gameItems);
  const game = games.find((entry) => entry.name.toLowerCase().includes(targetGame));
  if (!game) {
    console.log(`Game "${process.argv[2]}" tidak ditemukan di kategori Game.`);
    process.exit(0);
  }
  console.log(`== DEBUG GAME: ${game.name} (${game.items.length} produk) ==`);
  console.log(`Region terdeteksi: ${[...game.regions.keys()].join(', ') || '(tidak ada)'}\n`);

  const productNames = new Map();
  for (const entry of game.items) {
    const name = entry.item.productName || '-';
    productNames.set(name, (productNames.get(name) || 0) + 1);
  }
  console.log('-- Nama produk (product_name) --');
  for (const [name, count] of [...productNames.entries()].slice(0, 40)) {
    console.log(`- "${name}": ${count} varian`);
  }
  if (productNames.size > 40) console.log(`... dan ${productNames.size - 40} nama produk lain`);
  console.log('');

  console.log('-- Contoh varian (nama | sku | raw region-like field) --');
  for (const entry of game.items.slice(0, 25)) {
    const item = entry.item;
    const raw = item.raw && typeof item.raw === 'object' ? item.raw : {};
    const regionFields = Object.entries(raw)
      .filter(([key]) => /region|country|negara|wilayah/i.test(key))
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join(', ');
    console.log(
      `- varian="${item.variantName || '-'}" | sku="${item.sku || '-'}" | region field: ${regionFields || '(tidak ada)'}`
    );
  }
  console.log('');

  console.log('-- Field mentah item pertama --');
  const firstRaw = game.items[0]?.item?.raw || {};
  for (const [key, value] of Object.entries(firstRaw)) {
    const preview = typeof value === 'string' && value.length > 120 ? `${value.slice(0, 120)}...` : value;
    console.log(`- ${key}: ${JSON.stringify(preview)}`);
  }
  process.exit(0);
}

const groups = groupByCategory(items);
console.log('== KATEGORI ==');
for (const group of groups) {
  console.log(`- ${group.label} (${group.key}): ${group.count} produk`);
}
console.log('');

const unknown = new Map();
for (const item of items) {
  if (getItemCategory(item) !== 'lainnya') continue;
  const name = String(item.category || '(kosong)').trim() || '(kosong)';
  unknown.set(name, (unknown.get(name) || 0) + 1);
}
if (unknown.size) {
  console.log('== KATEGORI MASUK LAINNYA ==');
  for (const [name, count] of [...unknown.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`- "${name}": ${count} produk (alias belum cocok)`);
  }
  console.log('');
}

console.log('== GAME (urutan tampil: populer dulu, lalu alfabetis) ==');
const gameItems = items.filter((item) => getItemCategory(item) === 'game');
const games = groupCatalog(gameItems);
for (const game of games.slice(0, 25)) {
  const regions = [...game.regions.values()].map((region) => `${region.name}(${region.items.length})`);
  console.log(
    `- ${game.name}: ${game.items.length} produk${regions.length ? ` | region: ${regions.join(', ')}` : ' | tanpa region'}`
  );
}
if (games.length > 25) console.log(`... dan ${games.length - 25} game lain`);
console.log('');

// Game tanpa region: tampilkan isi mentah item pertama supaya field region yang belum terbaca ketahuan.
const noRegionGames = games.filter((game) => game.regions.size === 0);
if (noRegionGames.length) {
  console.log('== GAME TANPA REGION TERDETEKSI (contoh field mentah item pertama) ==');
  for (const game of noRegionGames.slice(0, 10)) {
    const entry = game.items[0]?.item;
    const raw = entry?.raw && typeof entry.raw === 'object' ? entry.raw : {};
    const rawKeys = Object.keys(raw).join(', ') || '(kosong)';
    console.log(
      `- ${game.name} | produk="${entry?.productName || '-'}" | varian="${entry?.variantName || '-'}" | sku="${entry?.sku || '-'}" | raw keys: ${rawKeys}`
    );
  }
  console.log('');
}

console.log('== LAYANAN KATEGORI NON-GAME (contoh Voucher / E-Wallet / Pulsa) ==');
for (const key of config.catalog.categoryOrder) {
  if (key === 'game' || key === 'lainnya') continue;
  const groupItems = items.filter((item) => getItemCategory(item) === key);
  if (!groupItems.length) continue;
  const services = groupCatalog(groupItems);
  console.log(`- ${categoryLabel(key)}: ${services.length} layanan`);
  for (const service of services.slice(0, 8)) {
    console.log(`  • ${service.name}: ${service.items.length} produk`);
  }
  if (services.length > 8) console.log(`  ... dan ${services.length - 8} layanan lain`);
}
console.log('');

console.log('== CONTOH 10 ITEM PERTAMA ==');
for (const item of items.slice(0, 10)) {
  const info = getItemInfo(item);
  console.log(
    `- id=${item.id} | kategori API="${item.category}" -> ${resolveCategoryKey(item.category)} | layanan="${info.game}" | region="${info.region || '-'}" | display="${item.displayName}"`
  );
}
