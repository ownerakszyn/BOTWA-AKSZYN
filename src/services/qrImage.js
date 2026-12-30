import qrcode from 'qrcode-generator';
import zlib from 'node:zlib';

/**
 * Pembuat gambar QR (PNG) tanpa modul native.
 * Memakai qrcode-generator (JS murni) untuk matriks modul, lalu encode PNG
 * grayscale 8-bit sendiri dengan zlib bawaan Node.
 */

const ECC = { L: 'L', M: 'M', Q: 'Q', H: 'H' };

// Terapkan UTF-8 agar payload non-ASCII tetap benar.
const utf8 = new TextEncoder();
qrcode.stringToBytes = (value) => Array.from(utf8.encode(String(value)));

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crcBuf]);
}

export function encodeGrayscalePng(width, height, pixels) {
  const stride = width + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter none
    pixels.copy(raw, y * stride + 1, y * width, (y + 1) * width);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type grayscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

export function renderQrMatrix(text, { ecc = 'M' } = {}) {
  const qr = qrcode(0, ECC[ecc] || 'M');
  qr.addData(String(text));
  qr.make();
  const count = qr.getModuleCount();
  const matrix = [];
  for (let row = 0; row < count; row += 1) {
    const line = new Uint8Array(count);
    for (let col = 0; col < count; col += 1) {
      line[col] = qr.isDark(row, col) ? 1 : 0;
    }
    matrix.push(line);
  }
  return matrix;
}

export function renderQrPng(text, { width = 512, margin = 4, ecc = 'M' } = {}) {
  const matrix = renderQrMatrix(text, { ecc });
  const count = matrix.length;
  const total = count + margin * 2;
  const scale = Math.max(1, Math.floor(Number(width || 512) / total));
  const size = total * scale;

  const pixels = Buffer.alloc(size * size, 255);
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (!matrix[row][col]) continue;
      const x0 = (col + margin) * scale;
      const y0 = (row + margin) * scale;
      for (let dy = 0; dy < scale; dy += 1) {
        const offset = (y0 + dy) * size + x0;
        pixels.fill(0, offset, offset + scale);
      }
    }
  }

  return encodeGrayscalePng(size, size, pixels);
}
