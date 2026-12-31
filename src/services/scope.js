/**
 * Scope eksekusi per bot jadibot.
 * Saat scope aktif, config, db, dan state memakai prefix/nilai milik instance
 * sehingga data dan identitas bot instance tidak bercampur dengan bot utama.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage();

export function runInScope(scope, fn) {
  return storage.run(scope, fn);
}

export function currentScope() {
  return storage.getStore() || null;
}

// Kunci penyimpanan untuk setelan/state. Tanpa scope, kunci asli tidak diubah.
export function scopedDataKey(kind, key) {
  const scope = currentScope();
  if (!scope?.key) return String(key);
  return `jb:${scope.key}:${kind}:${String(key)}`;
}
