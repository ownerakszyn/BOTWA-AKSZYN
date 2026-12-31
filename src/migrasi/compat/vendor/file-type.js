function detect(buffer) {
  if (!buffer || buffer.length < 4) return undefined;
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const hex = buf.subarray(0, 12).toString('hex');
  if (hex.startsWith('ffd8ff')) return { ext: 'jpg', mime: 'image/jpeg' };
  if (hex.startsWith('89504e47')) return { ext: 'png', mime: 'image/png' };
  if (hex.startsWith('47494638')) return { ext: 'gif', mime: 'image/gif' };
  if (hex.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (hex.startsWith('25504446')) return { ext: 'pdf', mime: 'application/pdf' };
  if (hex.startsWith('504b0304')) return { ext: 'zip', mime: 'application/zip' };
  if (hex.startsWith('1f8b08')) return { ext: 'gz', mime: 'application/gzip' };
  if (hex.startsWith('4f676753')) return { ext: 'ogg', mime: 'audio/ogg' };
  if (hex.includes('66747970')) {
    if (buf.subarray(4, 12).toString().includes('mp42') || buf.subarray(4, 12).toString().includes('isom')) return { ext: 'mp4', mime: 'video/mp4' };
    return { ext: 'm4a', mime: 'audio/mp4' };
  }
  if (hex.startsWith('494433') || hex.startsWith('fffb')) return { ext: 'mp3', mime: 'audio/mpeg' };
  if (hex.startsWith('7b') || hex.startsWith('5b')) return { ext: 'json', mime: 'application/json' };
  return undefined;
}

async function fileTypeFromBuffer(buffer) {
  return detect(buffer);
}
async function fileTypeFromBlob(blob) {
  try {
    return detect(Buffer.from(await blob.arrayBuffer()));
  } catch {
    return undefined;
  }
}
async function fileTypeFromStream(stream) {
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
    total += chunk.length;
    if (total >= 4100) break;
  }
  return detect(Buffer.concat(chunks));
}
function fileTypeFromFile() {
  return Promise.resolve(undefined);
}

export { fileTypeFromBuffer, fileTypeFromBlob, fileTypeFromStream, fileTypeFromFile, detect };
export default { fileTypeFromBuffer, fileTypeFromBlob, fileTypeFromStream, fileTypeFromFile };
