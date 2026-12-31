import crypto from 'node:crypto';

function isBlobLike(value) {
  return value instanceof Blob || value instanceof Buffer || value instanceof ArrayBuffer || ArrayBuffer.isView(value);
}

export default class FormDataWrapper {
  constructor() {
    this.entries = [];
    this.boundary = `----formdata-${crypto.randomBytes(8).toString('hex')}`;
  }
  append(key, value, options = {}) {
    if (isBlobLike(value)) {
      this.entries.push({ key, value, filename: options.filename || options.name || 'blob', contentType: options.contentType || value?.type || 'application/octet-stream' });
    } else {
      this.entries.push({ key, value: String(value ?? '') });
    }
  }
  set(key, value, options = {}) {
    this.entries = this.entries.filter((entry) => entry.key !== key);
    this.append(key, value, options);
  }
  get(key) {
    return this.entries.find((entry) => entry.key === key)?.value ?? null;
  }
  has(key) {
    return this.entries.some((entry) => entry.key === key);
  }
  getHeaders() {
    return { 'content-type': `multipart/form-data; boundary=${this.boundary}` };
  }
  getBoundary() {
    return this.boundary;
  }
  getLength() {
    try {
      return this.toBuffer().length;
    } catch {
      return 0;
    }
  }
  toBuffer() {
    const chunks = [];
    for (const entry of this.entries) {
      if (typeof entry.value === 'string') {
        chunks.push(Buffer.from(`--${this.boundary}\r\nContent-Disposition: form-data; name="${entry.key}"\r\n\r\n${entry.value}\r\n`));
      } else {
        const buffer = Buffer.isBuffer(entry.value)
          ? entry.value
          : entry.value instanceof ArrayBuffer
            ? Buffer.from(entry.value)
            : ArrayBuffer.isView(entry.value)
              ? Buffer.from(entry.value.buffer, entry.value.byteOffset, entry.value.byteLength)
              : null;
        if (buffer) {
          chunks.push(Buffer.from(`--${this.boundary}\r\nContent-Disposition: form-data; name="${entry.key}"; filename="${entry.filename}"\r\nContent-Type: ${entry.contentType}\r\n\r\n`));
          chunks.push(buffer);
          chunks.push(Buffer.from('\r\n'));
        } else {
          const text = typeof entry.value?.text === 'function' ? awaitlessText(entry.value) : String(entry.value);
          chunks.push(Buffer.from(`--${this.boundary}\r\nContent-Disposition: form-data; name="${entry.key}"; filename="${entry.filename}"\r\nContent-Type: ${entry.contentType}\r\n\r\n${text}\r\n`));
        }
      }
    }
    chunks.push(Buffer.from(`--${this.boundary}--\r\n`));
    return Buffer.concat(chunks);
  }
  toNative() {
    const native = new globalThis.FormData();
    for (const entry of this.entries) {
      if (typeof entry.value === 'string') native.append(entry.key, entry.value);
      else if (entry.value instanceof Blob) native.append(entry.key, entry.value, entry.filename);
      else native.append(entry.key, new Blob([entry.value], { type: entry.contentType }), entry.filename);
    }
    return { body: native };
  }
}

function awaitlessText(blob) {
  return '';
}
