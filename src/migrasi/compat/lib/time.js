const TIMEZONE = 'Asia/Makassar';

function parts(date = new Date(), timeZone = TIMEZONE) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'long',
    hour12: false
  });
  const map = {};
  for (const part of fmt.formatToParts(date)) map[part.type] = part.value;
  return map;
}

const pad = (value, len = 2) => String(value).padStart(len, '0');

export function formatInZone(date, pattern = 'HH:mm:ss', timeZone = TIMEZONE) {
  const p = parts(date, timeZone);
  const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const monthIndex = Number(p.month) - 1;
  const dateObj = new Date(Date.UTC(Number(p.year), monthIndex, Number(p.day)));
  const dayIndex = dateObj.getUTCDay();
  return String(pattern)
    .replace(/YYYY/g, p.year)
    .replace(/MMMM/g, months[monthIndex] || p.month)
    .replace(/MM/g, p.month)
    .replace(/dddd/g, days[dayIndex] || p.weekday)
    .replace(/DD/g, p.day)
    .replace(/HH/g, p.hour)
    .replace(/mm/g, p.minute)
    .replace(/ss/g, p.second);
}

function momentLike(date = new Date(), timeZone = TIMEZONE) {
  let current = new Date(date);
  const api = {
    get _date() {
      return current;
    },
    format(pattern = 'DD-MM-YYYY HH:mm:ss') {
      return formatInZone(current, pattern, timeZone);
    },
    locale() {
      return api;
    },
    tz(zone) {
      return momentLike(current, zone || timeZone);
    },
    add(amount, unit = 'milliseconds') {
      const ms = { day: 86400000, days: 86400000, hour: 3600000, hours: 3600000, minute: 60000, minutes: 60000, second: 1000, seconds: 1000 }[unit] ?? 1;
      current = new Date(current.getTime() + Number(amount) * ms);
      return api;
    },
    subtract(amount, unit = 'milliseconds') {
      return api.add(-Number(amount), unit);
    },
    hour(value) {
      const p = parts(current, timeZone);
      current = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), value ?? Number(p.hour), Number(p.minute), Number(p.second)));
      return value === undefined ? Number(p.hour) : api;
    },
    minute(value) {
      const p = parts(current, timeZone);
      current = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), value ?? Number(p.minute), Number(p.second)));
      return value === undefined ? Number(p.minute) : api;
    },
    second(value) {
      const p = parts(current, timeZone);
      current = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), value ?? Number(p.second)));
      return value === undefined ? Number(p.second) : api;
    },
    millisecond() {
      return current.getMilliseconds();
    },
    startOf(unit = 'day') {
      const p = parts(current, timeZone);
      if (unit === 'day') current = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), 0, 0, 0));
      return api;
    },
    valueOf() {
      return current.getTime();
    },
    unix() {
      return Math.floor(current.getTime() / 1000);
    },
    toDate() {
      return new Date(current);
    },
    isAfter(other) {
      return current.getTime() > new Date(other?._date || other).getTime();
    },
    isBefore(other) {
      return current.getTime() < new Date(other?._date || other).getTime();
    }
  };
  return api;
}

export const now = () => momentLike(new Date());
export const formatTime = (format = 'HH:mm:ss') => formatInZone(new Date(), format);
export const formatDate = (format = 'DD-MM-YYYY') => formatInZone(new Date(), format);
export const formatDateTime = (format = 'DD-MM-YYYY HH:mm:ss') => formatInZone(new Date(), format);
export const formatFull = (format = 'dddd, DD MMMM YYYY HH:mm:ss') => formatInZone(new Date(), format);
export const getHour = () => Number(parts().hour);
export const getMinute = () => Number(parts().minute);
export const getCurrentTimeString = () => formatTime('HH:mm');
export const fromTimestamp = (timestamp, format = 'DD-MM-YYYY HH:mm:ss') => formatInZone(new Date(timestamp), format);
export const getLocalDateObject = () => new Date();
export { TIMEZONE, momentLike, pad };
