import migrasiStore from '../../adapters/store.js';

export async function preloadAssets() {
  return {};
}
export function getAssetBuffer() {
  return null;
}
export async function loadAssetBuffer() {
  return null;
}
export async function fetchAndCacheAsset() {
  return null;
}
export async function refreshAsset() {
  return null;
}
export async function updateAssetAndSave(key, value) {
  return updateAssetLink(key, value);
}
export function updateAssetLink(key, value) {
  const links = migrasiStore.get('assets', {}) || {};
  links[key] = value;
  migrasiStore.set('assets', links);
  return { key, value };
}
export default { getAssetBuffer, loadAssetBuffer, refreshAsset, fetchAndCacheAsset, updateAssetAndSave, updateAssetLink, preloadAssets };
