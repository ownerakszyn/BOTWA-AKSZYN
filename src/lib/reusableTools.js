/**
 * Utilitas buyer tools lokal (tanpa API dan tanpa dependency baru).
 * Semua fungsi murni: tidak mengubah state global dan tidak memakai eval.
 */
import { encodeGrayscalePng } from '../services/qrImage.js';

// ---------- Kalkulator aman (parser rekursif turun, tanpa eval) ----------
export function safeCalc(input) {
  const expr = String(input ?? '').trim();
  if (!expr) throw new Error('Ekspresi kosong. Contoh: calc 2+3*4');
  if (expr.length > 200) throw new Error('Ekspresi terlalu panjang (maksimal 200 karakter).');
  if (!/^[0-9+\-*/%^().,\s]+$/.test(expr)) {
    throw new Error('Hanya angka dan operator + - * / % ^ ( ) yang didukung.');
  }
  const normalized = expr.replace(/,/g, '.');
  let pos = 0;

  const peek = () => normalized[pos];
  const skip = () => {
    while (pos < normalized.length && /\s/.test(normalized[pos])) pos += 1;
  };

  function parseExpr() {
    let value = parseTerm();
    for (;;) {
      skip();
      const ch = peek();
      if (ch !== '+' && ch !== '-') break;
      pos += 1;
      const right = parseTerm();
      value = ch === '+' ? value + right : value - right;
    }
    return value;
  }

  function parseTerm() {
    let value = parseUnary();
    for (;;) {
      skip();
      const ch = peek();
      if (ch !== '*' && ch !== '/' && ch !== '%') break;
      pos += 1;
      const right = parseUnary();
      if ((ch === '/' || ch === '%') && right === 0) throw new Error('Tidak bisa dibagi nol.');
      value = ch === '*' ? value * right : ch === '/' ? value / right : value % right;
    }
    return value;
  }

  function parseUnary() {
    skip();
    const ch = peek();
    if (ch === '+' || ch === '-') {
      pos += 1;
      const value = parseUnary();
      return ch === '-' ? -value : value;
    }
    return parsePower();
  }

  function parsePower() {
    const base = parsePrimary();
    skip();
    if (peek() === '^') {
      pos += 1;
      const exponent = parseUnary();
      return base ** exponent;
    }
    return base;
  }

  function parsePrimary() {
    skip();
    if (peek() === '(') {
      pos += 1;
      const value = parseExpr();
      skip();
      if (peek() !== ')') throw new Error('Tanda kurung tutup tidak ditemukan.');
      pos += 1;
      return value;
    }
    const match = /^(\d+(\.\d+)?|\.\d+)/.exec(normalized.slice(pos));
    if (!match) throw new Error('Format angka tidak valid.');
    pos += match[0].length;
    return Number(match[0]);
  }

  const result = parseExpr();
  skip();
  if (pos < normalized.length) throw new Error('Ekspresi tidak valid.');
  if (!Number.isFinite(result)) throw new Error('Hasil tidak valid.');
  return Math.round(result * 1e10) / 1e10;
}

// ---------- Base64 ----------
export function encodeBase64(text) {
  const value = String(text ?? '');
  if (!value) throw new Error('Teks kosong.');
  if (value.length > 2000) throw new Error('Teks maksimal 2000 karakter.');
  return Buffer.from(value, 'utf8').toString('base64');
}

export function decodeBase64(text) {
  const clean = String(text ?? '').replace(/\s+/g, '');
  if (!clean) throw new Error('Teks base64 kosong.');
  if (clean.length > 4000) throw new Error('Teks base64 maksimal 4000 karakter.');
  if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
    throw new Error('Format base64 tidak valid.');
  }
  const out = Buffer.from(clean, 'base64').toString('utf8');
  if (out.includes('\ufffd')) throw new Error('Hasil decode bukan teks UTF-8 yang valid.');
  return out;
}

// ---------- Terbilang (angka ke kata bahasa Indonesia) ----------
const SATUAN = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];

function terbilangInt(n) {
  if (n < 12) return SATUAN[n];
  if (n < 20) return `${terbilangInt(n - 10)} belas`;
  if (n < 100) {
    const puluh = Math.floor(n / 10);
    const sisa = n % 10;
    return `${terbilangInt(puluh)} puluh${sisa ? ` ${terbilangInt(sisa)}` : ''}`;
  }
  if (n < 200) return `seratus${n > 100 ? ` ${terbilangInt(n - 100)}` : ''}`;
  if (n < 1000) {
    const ratus = Math.floor(n / 100);
    const sisa = n % 100;
    return `${terbilangInt(ratus)} ratus${sisa ? ` ${terbilangInt(sisa)}` : ''}`;
  }
  if (n < 2000) return `seribu${n > 1000 ? ` ${terbilangInt(n - 1000)}` : ''}`;
  if (n < 1e6) {
    const ribu = Math.floor(n / 1000);
    const sisa = n % 1000;
    return `${terbilangInt(ribu)} ribu${sisa ? ` ${terbilangInt(sisa)}` : ''}`;
  }
  if (n < 1e9) {
    const juta = Math.floor(n / 1e6);
    const sisa = n % 1e6;
    return `${terbilangInt(juta)} juta${sisa ? ` ${terbilangInt(sisa)}` : ''}`;
  }
  if (n < 1e12) {
    const miliar = Math.floor(n / 1e9);
    const sisa = n % 1e9;
    return `${terbilangInt(miliar)} miliar${sisa ? ` ${terbilangInt(sisa)}` : ''}`;
  }
  if (n < 1e15) {
    const triliun = Math.floor(n / 1e12);
    const sisa = n % 1e12;
    return `${terbilangInt(triliun)} triliun${sisa ? ` ${terbilangInt(sisa)}` : ''}`;
  }
  throw new Error('Angka terlalu besar (maksimal 999 triliun).');
}

export function terbilang(value) {
  const raw = String(value ?? '').trim().replace(/[.\s]/g, '');
  if (!/^-?\d+$/.test(raw)) throw new Error('Masukkan angka bulat. Contoh: terbilang 125000');
  let n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new Error('Angka terlalu besar.');
  if (Math.abs(n) > 999_999_999_999_999) throw new Error('Angka terlalu besar (maksimal 999 triliun).');
  const negative = n < 0;
  n = Math.abs(n);
  const words = terbilangInt(n).replace(/\s+/g, ' ').trim();
  return negative ? `minus ${words}` : words;
}

// ---------- Konversi satuan ----------
const UNIT_GROUPS = {
  panjang: {
    units: {
      mm: 0.001, cm: 0.01, m: 1, km: 1000,
      in: 0.0254, ft: 0.3048, yard: 0.9144, mil: 1609.344
    }
  },
  berat: {
    units: {
      mg: 1e-6, g: 0.001, kg: 1, ons: 0.1, kuintal: 100, ton: 1000,
      pound: 0.45359237, oz: 0.028349523125
    }
  },
  waktu: {
    units: { detik: 1, menit: 60, jam: 3600, hari: 86400, minggu: 604800 }
  },
  data: {
    units: { byte: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 }
  },
  volume: {
    units: { ml: 0.001, liter: 1, m3: 1000, galon: 3.785411784 }
  }
};

const UNIT_ALIASES = {
  kilometer: 'km', meter: 'm', sentimeter: 'cm', milimeter: 'mm', inci: 'in', kaki: 'ft',
  kilogram: 'kg', gram: 'g', miligram: 'mg', pon: 'pound', lb: 'pound',
  s: 'detik', sec: 'detik', second: 'detik', min: 'menit', menit: 'menit', h: 'jam', hari: 'hari',
  day: 'hari', minggu: 'minggu', week: 'minggu',
  b: 'byte', bytes: 'byte', kilobyte: 'kb', megabyte: 'mb', gigabyte: 'gb', terabyte: 'tb',
  l: 'liter', liter: 'liter', galon: 'galon'
};

const TEMP_UNITS = { c: 'c', celsius: 'c', f: 'f', fahrenheit: 'f', k: 'k', kelvin: 'k', r: 'r', reamur: 'r' };

function normalizeUnit(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (TEMP_UNITS[key]) return { kind: 'suhu', unit: TEMP_UNITS[key] };
  const alias = UNIT_ALIASES[key] || key;
  for (const [group, data] of Object.entries(UNIT_GROUPS)) {
    if (Object.prototype.hasOwnProperty.call(data.units, alias)) return { kind: group, unit: alias };
  }
  return null;
}

function toCelsius(value, unit) {
  if (unit === 'f') return (value - 32) * (5 / 9);
  if (unit === 'k') return value - 273.15;
  if (unit === 'r') return value * (5 / 4);
  return value;
}

function fromCelsius(value, unit) {
  if (unit === 'f') return value * (9 / 5) + 32;
  if (unit === 'k') return value + 273.15;
  if (unit === 'r') return value * (4 / 5);
  return value;
}

export function convertUnits(value, fromRaw, toRaw) {
  const from = normalizeUnit(fromRaw);
  const to = normalizeUnit(toRaw);
  if (!from || !to) throw new Error('Satuan tidak dikenal. Contoh: konversi 10 km m');
  if (from.kind !== to.kind) throw new Error(`Satuan tidak sekelompok (${from.kind} ke ${to.kind}).`);
  const result =
    from.kind === 'suhu'
      ? fromCelsius(toCelsius(value, from.unit), to.unit)
      : (value * UNIT_GROUPS[from.kind].units[from.unit]) / UNIT_GROUPS[to.kind].units[to.unit];
  if (!Number.isFinite(result)) throw new Error('Hasil konversi tidak valid.');
  return { kind: from.kind, from: from.unit, to: to.unit, result: Math.round(result * 1e6) / 1e6 };
}

export function unitListText() {
  const lines = Object.entries(UNIT_GROUPS).map(
    ([kind, data]) => `• *${kind}*: ${Object.keys(data.units).join(', ')}`
  );
  lines.push('• *suhu*: c (celsius), f (fahrenheit), k (kelvin), r (reamur)');
  return lines.join('\n');
}

// ---------- Zakat (asumsi terdokumentasi, bukan fatwa) ----------
export const ZAKAT_ASSUMPTIONS = {
  maalRate: 0.025,
  nisabGoldGram: 85,
  goldPricePerGram: 1_500_000,
  fitrahKgPerPerson: 2.5,
  ricePricePerKg: 15_000,
  incomeRate: 0.025,
  incomeNisabMonthly: 5_100_000
};

function parseNumberArg(value) {
  if (value === undefined || value === null || value === '') return null;
  let text = String(value).trim().toLowerCase().replace(/^rp\.?\s*/, '').replace(/\s+/g, '');
  if (/^\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, '');
  text = text.replace(',', '.');
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

const rupiah = (value) => `Rp${Math.round(value).toLocaleString('id-ID')}`;

export function hitungZakat(jenis, args = []) {
  const type = String(jenis || '').trim().toLowerCase();
  const a = ZAKAT_ASSUMPTIONS;

  if (type === 'maal' || type === 'harta') {
    const harta = parseNumberArg(args[0]);
    if (harta === null) throw new Error('Gunakan: zakat maal <jumlah harta> [nisab]');
    const defaultNisab = a.nisabGoldGram * a.goldPricePerGram;
    const nisab = parseNumberArg(args[1]) ?? defaultNisab;
    const wajib = harta >= nisab;
    return [
      '🕌 *Zakat Maal*',
      `Harta: ${rupiah(harta)}`,
      `Nisab: ${rupiah(nisab)}`,
      `Status: ${wajib ? '✅ wajib zakat' : '❌ belum mencapai nisab'}`,
      `Zakat: ${rupiah(wajib ? harta * a.maalRate : 0)}`,
      '',
      `_Asumsi: tarif ${a.maalRate * 100}%, nisab ${a.nisabGoldGram} gram emas × ${rupiah(a.goldPricePerGram)}/gram (default). Nisab bisa diisi manual. Bukan fatwa; konsultasikan ke amil/ustadz._`
    ].join('\n');
  }

  if (type === 'fitrah') {
    const jiwa = parseNumberArg(args[0]) ?? 1;
    if (!jiwa || jiwa < 1 || jiwa > 100) throw new Error('Gunakan: zakat fitrah <jumlah jiwa> [harga beras per kg]');
    const harga = parseNumberArg(args[1]) ?? a.ricePricePerKg;
    const beras = jiwa * a.fitrahKgPerPerson;
    return [
      '🕌 *Zakat Fitrah*',
      `Jiwa: ${Math.floor(jiwa)}`,
      `Beras: ${beras} kg`,
      `Harga beras: ${rupiah(harga)}/kg`,
      `Uang: ${rupiah(beras * harga)}`,
      '',
      `_Asumsi: ${a.fitrahKgPerPerson} kg beras per jiwa. Bukan fatwa; konsultasikan ke amil/ustadz._`
    ].join('\n');
  }

  if (type === 'penghasilan' || type === 'profesi') {
    const gaji = parseNumberArg(args[0]);
    if (gaji === null) throw new Error('Gunakan: zakat penghasilan <penghasilan bulanan> [nisab]');
    const nisab = parseNumberArg(args[1]) ?? a.incomeNisabMonthly;
    const wajib = gaji >= nisab;
    return [
      '🕌 *Zakat Penghasilan*',
      `Penghasilan: ${rupiah(gaji)}/bulan`,
      `Nisab: ${rupiah(nisab)}/bulan`,
      `Status: ${wajib ? '✅ wajib zakat' : '❌ belum mencapai nisab'}`,
      `Zakat: ${rupiah(wajib ? gaji * a.incomeRate : 0)}/bulan`,
      '',
      `_Asumsi: tarif ${a.incomeRate * 100}%, nisab ${rupiah(a.incomeNisabMonthly)}/bulan (default). Nisab bisa diisi manual. Bukan fatwa; konsultasikan ke amil/ustadz._`
    ].join('\n');
  }

  throw new Error('Jenis zakat: maal, fitrah, atau penghasilan. Contoh: zakat maal 150000000');
}

// ---------- Readmore WhatsApp ----------
export function buildReadMore(title, body) {
  const label = String(title ?? '').trim() || 'Baca selengkapnya';
  const content = String(body ?? '').trim();
  if (!content) throw new Error('Isi readmore kosong.');
  return `${label}\n${'\u200e'.repeat(400)}\n${content}`;
}

// ---------- World clock ----------
export const WORLD_CITIES = [
  { label: 'Jakarta (WIB)', tz: 'Asia/Jakarta', aliases: ['wib', 'jakarta', 'jkt', 'indonesia'] },
  { label: 'Makassar (WITA)', tz: 'Asia/Makassar', aliases: ['wita', 'makassar', 'bali', 'denpasar'] },
  { label: 'Jayapura (WIT)', tz: 'Asia/Jayapura', aliases: ['wit', 'jayapura', 'papua'] },
  { label: 'Singapore', tz: 'Asia/Singapore', aliases: ['singapura', 'sg', 'sgt'] },
  { label: 'Tokyo', tz: 'Asia/Tokyo', aliases: ['tokyo', 'jepang', 'jst'] },
  { label: 'Beijing', tz: 'Asia/Shanghai', aliases: ['beijing', 'shanghai', 'china', 'cst'] },
  { label: 'Dubai', tz: 'Asia/Dubai', aliases: ['dubai', 'uea', 'gst'] },
  { label: 'London', tz: 'Europe/London', aliases: ['london', 'inggris', 'uk', 'gmt'] },
  { label: 'New York', tz: 'America/New_York', aliases: ['newyork', 'new york', 'amerika', 'est'] },
  { label: 'Los Angeles', tz: 'America/Los_Angeles', aliases: ['losangeles', 'los angeles', 'pst'] },
  { label: 'Sydney', tz: 'Australia/Sydney', aliases: ['sydney', 'australia', 'aest'] },
  { label: 'UTC', tz: 'UTC', aliases: ['utc', 'gmt0'] }
];

export function worldClock(query) {
  const key = String(query || '').trim().toLowerCase();
  if (!key) throw new Error('Gunakan: worldclock <kota>');
  const city = WORLD_CITIES.find((item) => item.aliases.includes(key) || item.tz.toLowerCase() === key);
  if (!city) throw new Error(`Kota tidak dikenal. Pilihan: ${WORLD_CITIES.map((item) => item.aliases[0]).join(', ')}`);
  const now = new Date();
  const time = new Intl.DateTimeFormat('id-ID', {
    timeZone: city.tz,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).format(now);
  const date = new Intl.DateTimeFormat('id-ID', {
    timeZone: city.tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(now);
  return { label: city.label, time, date, tz: city.tz };
}

// ---------- Barcode Code128 (PNG, JS murni) ----------
const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112'
];

export function renderBarcodePng(text, { moduleWidth = 2, height = 90, quiet = 10 } = {}) {
  const value = String(text ?? '');
  if (!value) throw new Error('Teks barcode kosong.');
  if (value.length > 60) throw new Error('Teks barcode maksimal 60 karakter.');
  if (!/^[\x20-\x7e]+$/.test(value)) throw new Error('Barcode hanya mendukung karakter ASCII 32-126.');

  const codes = [104]; // Start Code B
  for (const ch of value) codes.push(ch.charCodeAt(0) - 32);
  let checksum = 104;
  for (let i = 1; i < codes.length; i += 1) checksum += i * codes[i];
  codes.push(checksum % 103);
  codes.push(106); // Stop

  let modules = 0;
  for (const code of codes) {
    for (const width of CODE128_PATTERNS[code]) modules += Number(width);
  }
  const width = (modules + quiet * 2) * moduleWidth;
  const pixels = Buffer.alloc(width * height, 255);
  let x = quiet;
  for (const code of codes) {
    let bar = true;
    for (const widthChar of CODE128_PATTERNS[code]) {
      const barWidth = Number(widthChar);
      if (bar) {
        for (let y = 0; y < height; y += 1) {
          const offset = y * width + x * moduleWidth;
          pixels.fill(0, offset, offset + barWidth * moduleWidth);
        }
      }
      x += barWidth;
      bar = !bar;
    }
  }
  return encodeGrayscalePng(width, height, pixels);
}
