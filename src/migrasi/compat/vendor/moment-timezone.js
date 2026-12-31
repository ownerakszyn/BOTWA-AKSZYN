const pad = (value, len = 2) => String(value ?? '').padStart(len, '0');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function toDate(input) {
  if (input === undefined || input === null) return new Date();
  if (input instanceof Date) return new Date(input.getTime());
  if (typeof input === 'number') return new Date(input);
  if (typeof input === 'object' && typeof input.valueOf === 'function' && !Array.isArray(input)) {
    const value = Number(input.valueOf());
    if (!Number.isNaN(value)) return new Date(value);
  }
  if (typeof input === 'string' && /^\d+$/.test(input.trim())) return new Date(Number(input.trim()));
  const parsed = new Date(input);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function momentFactory(input = new Date()) {
  let current = toDate(input);
  const api = {
    get _date() {
      return current;
    },
    format(pattern = 'YYYY-MM-DDTHH:mm:ssZ') {
      const year = current.getFullYear();
      const month = current.getMonth();
      const date = current.getDate();
      const day = current.getDay();
      const hours = current.getHours();
      const minutes = current.getMinutes();
      const seconds = current.getSeconds();
      const ms = current.getMilliseconds();
      const offset = -current.getTimezoneOffset();
      const sign = offset >= 0 ? '+' : '-';
      const offH = pad(Math.floor(Math.abs(offset) / 60));
      const offM = pad(Math.abs(offset) % 60);
      const map = {
        YYYY: year,
        YY: String(year).slice(-2),
        MMMM: MONTHS[month],
        MMM: MONTHS[month].slice(0, 3),
        MM: pad(month + 1),
        M: month + 1,
        DD: pad(date),
        D: date,
        dddd: DAYS[day],
        ddd: DAYS[day].slice(0, 3),
        HH: pad(hours),
        H: hours,
        hh: pad(hours % 12 || 12),
        h: hours % 12 || 12,
        mm: pad(minutes),
        m: minutes,
        ss: pad(seconds),
        s: seconds,
        SSS: pad(ms, 3),
        A: hours < 12 ? 'AM' : 'PM',
        a: hours < 12 ? 'am' : 'pm',
        ZZ: `${sign}${offH}${offM}`,
        Z: `${sign}${offH}:${offM}`
      };
      if (pattern === 'x') return String(current.getTime());
      if (pattern === 'X') return String(Math.floor(current.getTime() / 1000));
      return String(pattern).replace(/\[([^\]]+)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|SSS|A|a|ZZ|Z/g, (token, literal) => {
        if (literal !== undefined) return literal;
        return map[token] ?? token;
      });
    },
    locale() {
      return api;
    },
    lang() {
      return api;
    },
    tz(zone) {
      const zoned = momentFactory(current);
      zoned._zone = zone;
      return zoned;
    },
    utc() {
      return api;
    },
    local() {
      return api;
    },
    add(amount, unit = 'milliseconds') {
      const value = Number(amount) || 0;
      const key = String(unit || '').toLowerCase();
      const d = new Date(current.getTime());
      if (key.startsWith('d')) d.setDate(d.getDate() + value);
      else if (key.startsWith('h')) d.setHours(d.getHours() + value);
      else if (key.startsWith('m') && !key.startsWith('mo')) d.setMinutes(d.getMinutes() + value);
      else if (key.startsWith('mo') || key.startsWith('M')) d.setMonth(d.getMonth() + value);
      else if (key.startsWith('y')) d.setFullYear(d.getFullYear() + value);
      else if (key.startsWith('s')) d.setSeconds(d.getSeconds() + value);
      else if (key.startsWith('w')) d.setDate(d.getDate() + value * 7);
      else d.setMilliseconds(d.getMilliseconds() + value);
      current = d;
      return api;
    },
    subtract(amount, unit = 'milliseconds') {
      return api.add(-Number(amount) || 0, unit);
    },
    startOf(unit = 'day') {
      const key = String(unit || '').toLowerCase();
      const d = new Date(current.getTime());
      if (key.startsWith('y')) d.setMonth(0, 1);
      if (key.startsWith('mo')) d.setDate(1);
      if (key.startsWith('d')) d.setHours(0, 0, 0, 0);
      if (key.startsWith('h')) d.setMinutes(0, 0, 0);
      if (key.startsWith('m')) d.setSeconds(0, 0);
      if (key.startsWith('s')) d.setMilliseconds(0);
      if (key.startsWith('week')) {
        d.setDate(d.getDate() - d.getDay());
        d.setHours(0, 0, 0, 0);
      }
      current = d;
      return api;
    },
    endOf(unit = 'day') {
      api.startOf(unit);
      return api.add(1, unit).subtract(1, 'millisecond');
    },
    hour(value) {
      if (value === undefined) return current.getHours();
      current = new Date(current.setHours(Number(value)));
      return api;
    },
    minute(value) {
      if (value === undefined) return current.getMinutes();
      current = new Date(current.setMinutes(Number(value)));
      return api;
    },
    second(value) {
      if (value === undefined) return current.getSeconds();
      current = new Date(current.setSeconds(Number(value)));
      return api;
    },
    millisecond(value) {
      if (value === undefined) return current.getMilliseconds();
      current = new Date(current.setMilliseconds(Number(value)));
      return api;
    },
    date(value) {
      if (value === undefined) return current.getDate();
      current = new Date(current.setDate(Number(value)));
      return api;
    },
    month(value) {
      if (value === undefined) return current.getMonth();
      current = new Date(current.setMonth(Number(value)));
      return api;
    },
    year(value) {
      if (value === undefined) return current.getFullYear();
      current = new Date(current.setFullYear(Number(value)));
      return api;
    },
    day(value) {
      if (value === undefined) return current.getDay();
      current = new Date(current.setDate(current.getDate() + (Number(value) - current.getDay())));
      return api;
    },
    valueOf: () => current.getTime(),
    unix: () => Math.floor(current.getTime() / 1000),
    toDate: () => new Date(current.getTime()),
    toISOString: () => current.toISOString(),
    toJSON: () => current.toISOString(),
    isAfter(other) {
      return current.getTime() > toDate(other).getTime();
    },
    isBefore(other) {
      return current.getTime() < toDate(other).getTime();
    },
    isSame(other, unit = 'millisecond') {
      const a = api.clone().startOf(unit).valueOf();
      const b = momentFactory(other).startOf(unit).valueOf();
      return a === b;
    },
    isSameOrAfter(other) {
      return current.getTime() >= toDate(other).getTime();
    },
    isSameOrBefore(other) {
      return current.getTime() <= toDate(other).getTime();
    },
    diff(other, unit = 'milliseconds') {
      const delta = current.getTime() - momentFactory(other).valueOf();
      const key = String(unit || '').toLowerCase();
      if (key.startsWith('s')) return Math.trunc(delta / 1000);
      if (key.startsWith('m') && !key.startsWith('mo')) return Math.trunc(delta / 60000);
      if (key.startsWith('h')) return Math.trunc(delta / 3600000);
      if (key.startsWith('d')) return Math.trunc(delta / 86400000);
      return delta;
    },
    clone() {
      return momentFactory(current);
    },
    isValid: () => !Number.isNaN(current.getTime()),
    daysInMonth: () => new Date(current.getFullYear(), current.getMonth() + 1, 0).getDate(),
    fromNow: () => api.format('YYYY-MM-DD HH:mm'),
    calendar: () => api.format('DD/MM/YYYY')
  };
  return api;
}

function moment(input) {
  return momentFactory(input);
}
moment.tz = (input, zone) => {
  if (typeof zone === 'string' || zone === undefined) {
    if (typeof input === 'string' && zone === undefined) {
      const m = momentFactory(input);
      return m;
    }
    const m = momentFactory(typeof input === 'string' ? input : input);
    m._zone = zone;
    return m;
  }
  return momentFactory(input);
};
moment.utc = (input) => momentFactory(input);
moment.unix = (seconds) => momentFactory(Number(seconds) * 1000);
moment.locale = () => 'id';
moment.updateLocale = () => {};
moment.defineLocale = () => {};
moment.tz.guess = () => 'Asia/Makassar';
moment.tz.zone = () => ({ name: 'Asia/Makassar' });
moment.isMoment = (value) => Boolean(value && typeof value.format === 'function' && value._date);
moment.duration = (amount, unit) => ({
  asSeconds: () => {
    const key = String(unit || 'seconds');
    if (key.startsWith('m')) return Number(amount) * 60;
    if (key.startsWith('h')) return Number(amount) * 3600;
    if (key.startsWith('d')) return Number(amount) * 86400;
    return Number(amount) || 0;
  },
  asMinutes: function () {
    return this.asSeconds() / 60;
  },
  asHours: function () {
    return this.asSeconds() / 3600;
  },
  humanize: () => ''
});

export default moment;
export { moment };
