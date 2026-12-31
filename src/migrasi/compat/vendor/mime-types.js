const TYPES = {
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'application/javascript',
  mjs: 'application/javascript',
  json: 'application/json',
  xml: 'application/xml',
  txt: 'text/plain',
  csv: 'text/csv',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  pdf: 'application/pdf',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  apk: 'application/vnd.android.package-archive'
};
const EXTS = {};
for (const [ext, mime] of Object.entries(TYPES)) {
  if (!EXTS[mime]) EXTS[mime] = ext;
}

function extension(type) {
  if (!type) return false;
  const clean = String(type).split(';')[0].trim().toLowerCase();
  return EXTS[clean] || false;
}
function lookup(filename) {
  if (!filename) return false;
  const clean = String(filename).split('?')[0].split('#')[0];
  const match = /\.([a-z0-9]+)$/i.exec(clean);
  if (!match) return false;
  return TYPES[match[1].toLowerCase()] || 'application/octet-stream';
}
function contentType(type) {
  const ext = extension(type);
  if (!ext) return false;
  const mime = lookup(`file.${ext}`);
  return mime ? `${mime}; charset=utf-8` : false;
}
const charset = (type) => {
  const mime = String(type || '');
  return /^(text\/|application\/(json|javascript|xml))/.test(mime) ? 'UTF-8' : false;
};

export { extension, lookup, contentType, charset };
export default { extension, lookup, contentType, charset };
