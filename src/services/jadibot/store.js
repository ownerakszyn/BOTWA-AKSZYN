/**
 * Add-on Store untuk jadibot. Data produk dipisah per instance_number,
 * sehingga instance lain tidak bisa membaca atau mengubah data ini.
 */
import db from '../../db.js';
import { makeRefId } from '../../helpers.js';

export const ORDER_STATUSES = ['PENDING', 'PROCESSING', 'DONE', 'CANCELED'];
// Kunci stok sementara saat checkout agar dua request bersamaan tidak minus.
export const CHECKOUT_LOCK_MS = 5000;
export const MAX_CHECKOUT_QTY = 100;

export function isStoreActive(instance, now = Date.now()) {
  if (!instance) return false;
  return Boolean(instance.storeActive) && Number(instance.storeExpiresAt || 0) > now;
}

export function listProducts(number) {
  return Object.values(db.getJbStoreProducts(number)).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
}

export function getProduct(number, id) {
  return db.getJbStoreProducts(number)[String(id)] || null;
}

export function nextProductId(number) {
  return `P${listProducts(number).length + 1}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

export function addProduct(number, { nama, harga, stok = 0, kategori = 'Umum', gambar = '' } = {}) {
  const name = String(nama || '').trim();
  const price = Number(harga);
  const stock = Number(stok);
  if (!name) return { ok: false, error: 'Nama produk wajib diisi.' };
  if (!Number.isFinite(price) || price <= 0) return { ok: false, error: 'Harga harus angka lebih dari 0.' };
  if (!Number.isFinite(stock) || stock < 0) return { ok: false, error: 'Stok harus angka 0 atau lebih.' };
  const id = nextProductId(number);
  const product = db.setJbStoreProduct(number, id, {
    nama: name.slice(0, 60),
    harga: Math.round(price),
    stok: Math.floor(stock),
    kategori: String(kategori || 'Umum').trim().slice(0, 30) || 'Umum',
    gambar: String(gambar || '').trim().slice(0, 300),
    lockedUntil: 0,
    createdAt: Date.now()
  });
  return { ok: true, product };
}

export function editProduct(number, id, patch = {}) {
  const existing = getProduct(number, id);
  if (!existing) return { ok: false, error: 'Produk tidak ditemukan.' };
  const next = { ...existing };
  if (patch.nama !== undefined) next.nama = String(patch.nama).trim().slice(0, 60) || existing.nama;
  if (patch.harga !== undefined) {
    const price = Number(patch.harga);
    if (!Number.isFinite(price) || price <= 0) return { ok: false, error: 'Harga tidak valid.' };
    next.harga = Math.round(price);
  }
  if (patch.stok !== undefined) {
    const stock = Number(patch.stok);
    if (!Number.isFinite(stock) || stock < 0) return { ok: false, error: 'Stok tidak valid.' };
    next.stok = Math.floor(stock);
  }
  if (patch.kategori !== undefined) next.kategori = String(patch.kategori).trim().slice(0, 30) || next.kategori;
  if (patch.gambar !== undefined) next.gambar = String(patch.gambar).trim().slice(0, 300);
  const product = db.setJbStoreProduct(number, id, next);
  return { ok: true, product };
}

export function deleteProduct(number, id) {
  if (!getProduct(number, id)) return { ok: false, error: 'Produk tidak ditemukan.' };
  db.deleteJbStoreProduct(number, id);
  return { ok: true };
}

export function setKategori(number, id, kategori) {
  const value = String(kategori || '').trim();
  if (!value) return { ok: false, error: 'Kategori wajib diisi.' };
  return editProduct(number, id, { kategori: value.slice(0, 30) });
}

export function setProductImage(number, id, filePath) {
  return editProduct(number, id, { gambar: filePath });
}

export function checkout(number, id, { buyer = '', buyerJid = '', buyerNumber = '', qty = 1, now = Date.now() } = {}) {
  const product = getProduct(number, id);
  if (!product) return { ok: false, error: 'Produk tidak ditemukan.' };

  // Lock sementara: checkout lain untuk produk yang sama ditolak sampai selesai.
  if (Number(product.lockedUntil || 0) > now) {
    return { ok: false, error: 'Produk sedang diproses checkout lain. Coba lagi sebentar.' };
  }
  const amount = Number(qty);
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_CHECKOUT_QTY) {
    return { ok: false, error: `Jumlah harus angka 1 sampai ${MAX_CHECKOUT_QTY}.` };
  }
  if (Number(product.stok) < amount) return { ok: false, error: `Stok tidak cukup. Sisa: ${product.stok}` };

  // Pasang lock lalu baca ulang stok terbaru.
  db.setJbStoreProduct(number, id, { ...product, lockedUntil: now + CHECKOUT_LOCK_MS });
  try {
    const fresh = getProduct(number, id);
    if (!fresh || Number(fresh.stok) < amount) {
      db.setJbStoreProduct(number, id, { ...(fresh || product), lockedUntil: 0 });
      return { ok: false, error: `Stok tidak cukup. Sisa: ${fresh?.stok ?? 0}` };
    }
    const updated = db.setJbStoreProduct(number, id, {
      ...fresh,
      stok: Number(fresh.stok) - amount,
      lockedUntil: 0
    });
    const order = db.addJbStoreOrder({
      id: makeRefId('JS'),
      instance_number: String(number),
      product_id: product.id,
      nama: product.nama,
      qty: amount,
      total: Number(product.harga) * amount,
      buyer: String(buyer || '').slice(0, 80),
      buyerJid: String(buyerJid || '').slice(0, 120),
      buyerNumber: String(buyerNumber || '').replace(/\D/g, '').slice(0, 20),
      status: 'PENDING',
      createdAt: now
    });
    return { ok: true, order, product: updated };
  } catch {
    // Rollback lock saat gagal.
    const current = getProduct(number, id);
    if (current) db.setJbStoreProduct(number, id, { ...current, lockedUntil: 0 });
    return { ok: false, error: 'Checkout gagal. Coba lagi.' };
  }
}

export function listOrders(number) {
  return db.listJbStoreOrders(number);
}

export function setOrderStatus(number, orderId, status, { now = Date.now() } = {}) {
  const id = String(orderId || '').trim();
  const order = db.getJbStoreOrder(id);
  if (!order || String(order.instance_number) !== String(number)) {
    return { ok: false, error: 'Order tidak ditemukan.' };
  }
  if (!['DONE', 'CANCELED'].includes(status)) return { ok: false, error: 'Status tidak valid.' };
  if (!['PENDING', 'PROCESSING'].includes(order.status)) {
    return { ok: false, error: `Order sudah ${order.status}.` };
  }
  if (status === 'CANCELED') {
    // Kembalikan stok saat order dibatalkan.
    const product = getProduct(number, order.product_id);
    if (product) {
      db.setJbStoreProduct(number, order.product_id, {
        ...product,
        stok: Number(product.stok || 0) + Number(order.qty || 0)
      });
    }
  }
  const updated = db.updateJbStoreOrder(id, { status, [`${status.toLowerCase()}At`]: now });
  return { ok: true, order: updated };
}

export function totalStock(number) {
  return listProducts(number).reduce((sum, item) => sum + Number(item.stok || 0), 0);
}
