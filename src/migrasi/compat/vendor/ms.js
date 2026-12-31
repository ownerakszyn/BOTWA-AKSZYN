const UNITS = {
  ms: 1,
  msec: 1,
  msecs: 1,
  millisecond: 1,
  milliseconds: 1,
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  m: 60000,
  min: 60000,
  mins: 60000,
  minute: 60000,
  minutes: 60000,
  h: 3600000,
  hr: 3600000,
  hrs: 3600000,
  hour: 3600000,
  hours: 3600000,
  d: 86400000,
  day: 86400000,
  days: 86400000,
  w: 604800000,
  week: 604800000,
  weeks: 604800000,
  y: 31557600000,
  year: 31557600000,
  years: 31557600000
};

function parse(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const match = /^(-?(?:\d+)?\.?\d+)\s*([a-z]+)?$/i.exec(value.trim());
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = (match[2] || 'ms').toLowerCase();
  const factor = UNITS[unit];
  if (!factor) return undefined;
  return amount * factor;
}

function ms(value) {
  const parsed = parse(value);
  if (parsed === undefined) throw new Error(`Format durasi tidak valid: ${value}`);
  return Math.round(parsed);
}
ms.parse = parse;
ms.format = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) throw new Error('Nilai tidak valid');
  const abs = Math.abs(num);
  if (abs < 1000) return `${Math.round(num)}ms`;
  if (abs < 60000) return `${Math.round(num / 1000)}s`;
  if (abs < 3600000) return `${Math.round(num / 60000)}m`;
  if (abs < 86400000) return `${Math.round(num / 3600000)}h`;
  return `${Math.round(num / 86400000)}d`;
};

export default ms;
export { ms, parse };
