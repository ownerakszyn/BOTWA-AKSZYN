import config from '../../adapters/config.js';
import { updateAssetLink } from './assets.js';

async function uploadToHost(url, field, buffer, filename) {
  const form = new FormData();
  form.append(field || 'file', new Blob([buffer]), filename || 'image.jpg');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(url, { method: 'POST', body: form, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const type = response.headers.get('content-type') || '';
    const data = type.includes('json') ? await response.json() : await response.text();
    if (typeof data === 'string' && /^https?:\/\//i.test(data.trim())) return data.trim();
    const found = data?.url || data?.link || data?.data?.url || data?.data?.link || data?.files?.[0]?.url;
    if (typeof found === 'string' && /^https?:\/\//i.test(found)) return found;
    throw new Error('Respon upload tidak berisi link');
  } finally {
    clearTimeout(timer);
  }
}

async function uploadImage(buffer, filename = 'image.jpg') {
  if (!buffer || !Buffer.isBuffer(buffer)) throw new Error('Buffer gambar tidak valid');
  const hosts = [
    { url: config.uploader?.url || '', field: 'file' },
    { url: 'https://catbox.moe/user/api.php', field: 'fileToUpload', extra: { reqtype: 'fileupload' } }
  ].filter((host) => host.url);
  const errors = [];
  for (const host of hosts) {
    try {
      if (host.url.includes('catbox')) {
        const form = new FormData();
        form.append('reqtype', 'fileupload');
        form.append('fileToUpload', new Blob([buffer]), filename);
        const response = await fetch(host.url, { method: 'POST', body: form });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = (await response.text()).trim();
        if (/^https?:\/\//i.test(text)) return text;
      } else {
        return await uploadToHost(host.url, host.field, buffer, filename);
      }
    } catch (error) {
      errors.push(error.message);
    }
  }
  throw new Error(`Upload gagal: fitur butuh host upload yang bisa diakses${errors.length ? ` (${errors.join('; ')})` : ''}`);
}

const uploadToTelegraph = uploadImage;
const uploadTo0x0 = uploadImage;
const uploadToCatbox = uploadImage;
const uploadToTmpfiles = uploadImage;
const uploadToUguu = uploadImage;

async function backupAssetToKappa() {
  throw new Error('Backup aset ke kappa belum dikonfigurasi');
}

async function updateAssetUrl(assetKey, buffer, filename) {
  const url = await uploadImage(buffer, filename);
  return updateAssetLink(assetKey, url);
}

async function setAssetFromInput(assetKey, { buffer, linkUrl, filename } = {}) {
  if (linkUrl) return updateAssetLink(assetKey, linkUrl);
  if (!buffer) throw new Error('Tidak ada media atau link');
  return updateAssetUrl(assetKey, buffer, filename);
}

export {
  uploadImage,
  uploadToTelegraph,
  uploadTo0x0,
  uploadToCatbox,
  uploadToTmpfiles,
  uploadToUguu,
  updateAssetUrl,
  updateAssetLink,
  setAssetFromInput,
  backupAssetToKappa
};
