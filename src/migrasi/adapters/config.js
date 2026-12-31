/**
 * Tampilan config yang kompatibel dengan plugin hasil migrasi.
 * Semua nilai diambil dari config bot ini, bukan dari sumber lama.
 * Field yang tidak tersedia mengembalikan nilai kosong yang aman agar plugin
 * gagal lembut, bukan melempar TypeError.
 */
import config from '../../../config.js';

function makeEmpty(label = '') {
  const fn = function () {};
  return new Proxy(fn, {
    get(_target, prop) {
      if (prop === 'then' || prop === 'catch' || prop === 'finally') return undefined;
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'toString') return () => '';
      if (prop === 'valueOf') return () => 0;
      if (prop === 'length') return 0;
      if (prop === Symbol.iterator) return function* () {};
      if (prop === 'toJSON') return () => null;
      if (prop === 'map' || prop === 'filter' || prop === 'forEach' || prop === 'some' || prop === 'every' || prop === 'find') {
        return () => (prop === 'some' ? false : prop === 'every' ? true : prop === 'find' ? undefined : []);
      }
      if (prop === 'includes' || prop === 'startsWith' || prop === 'endsWith') return () => false;
      if (prop === 'replace' || prop === 'replaceAll' || prop === 'trim') return () => '';
      if (prop === 'split' || prop === 'join') return () => [];
      if (prop === 'slice' || prop === 'substring') return () => '';
      return makeEmpty(`${label}.${String(prop)}`);
    },
    apply() {
      return '';
    },
    construct() {
      return {};
    }
  });
}

const empty = () => makeEmpty('config');
const proxyObject = (base, label) =>
  new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive) return () => '';
      return makeEmpty(`${label}.${String(prop)}`);
    }
  });

const botName = config.bot?.name || 'Bot';
const ownerName = config.owner?.name || 'Owner';
const ownerNumbers = Array.isArray(config.owner?.numbers) ? config.owner.numbers : [];
const prefix = config.bot?.prefix || '!';

const base = {
  info: proxyObject({ website: process.env.BOT_WEBSITE || '', grupwa: '' }, 'info'),
  owner: proxyObject(
    {
      name: ownerName,
      number: ownerNumbers,
      numbers: ownerNumbers,
      get jid() {
        return ownerNumbers[0] ? `${ownerNumbers[0]}@s.whatsapp.net` : '';
      }
    },
    'owner'
  ),
  session: proxyObject({ pairingNumber: '', usePairingCode: false }, 'session'),
  fake_call: proxyObject({ active: false, usePairing: false, dir: './data/migrasi-voip' }, 'fake_call'),
  bot: proxyObject(
    {
      name: botName,
      version: config.bot?.version || '',
      developer: ownerName,
      prefix,
      totalPlugins: 0
    },
    'bot'
  ),
  assets: proxyObject({}, 'assets'),
  uploader: proxyObject({ hosts: [] }, 'uploader'),
  mode: 'public',
  command: proxyObject({ prefix }, 'command'),
  sticker: proxyObject(
    {
      get packname() {
        return config.sticker?.packname || config.bot?.name || 'Bot';
      },
      get author() {
        return config.sticker?.author || config.owner?.name || 'Owner';
      }
    },
    'sticker'
  ),
  saluran: proxyObject({ id: '', name: botName, link: config.channel?.link || '' }, 'saluran'),
  idgc: '',
  errorTemplate: '⚠️ Perintah {prefix}{command} gagal dijalankan. Coba lagi nanti, {pushName}.',
  messages: proxyObject(
    {
      ownerOnly: '⛔ Perintah ini khusus owner.',
      groupOnly: '⛔ Perintah ini hanya untuk grup.',
      adminOnly: '⛔ Perintah ini khusus admin grup.',
      privateOnly: '⛔ Perintah ini hanya untuk chat pribadi.'
    },
    'messages'
  ),
  groupProtection: proxyObject({}, 'groupProtection'),
  features: proxyObject({ ...config.features, migrasiNsfw: process.env.MIGRASI_NSFW === 'true' }, 'features'),
  energi: proxyObject({ enabled: true, default: 25, premium: -1, owner: -1 }, 'energi'),
  limits: proxyObject({ default: 25, premium: -1, owner: -1 }, 'limits'),
  registration: proxyObject({ enabled: false, rewards: { koin: 0, energi: 0, exp: 0 } }, 'registration'),
  scheduler: proxyObject({ resetHour: 0, resetMinute: 0 }, 'scheduler'),
  welcome: proxyObject({ defaultEnabled: false, card: {}, preview: {} }, 'welcome'),
  goodbye: proxyObject({ defaultEnabled: false, card: {}, preview: {} }, 'goodbye'),
  donation: proxyObject({}, 'donation'),
  donasi: proxyObject({ payment: [], links: [], benefits: [], qris: '' }, 'donasi'),
  payment: proxyObject({ dana: '', gopay: '', nama: '', qris: '', qrisUrl: '', methods: [], banks: [], customText: '' }, 'payment'),
  broadcast: proxyObject({ jpm: config.broadcast?.jpm || {} }, 'broadcast'),
  jadibotNotif: proxyObject({ groupId: '' }, 'jadibotNotif'),
  jadibotMaxPerOwner: 0,
  jadibotMaxTotal: 0,
  timezone: 'Asia/Makassar',
  apiUrl: '',
  botName,
  prefix,
  isOwner(jid = '') {
    const digits = String(jid).replace(/[^0-9]/g, '');
    return Boolean(digits && ownerNumbers.some((number) => String(number).replace(/[^0-9]/g, '') === digits));
  },
  isPremium() {
    return false;
  },
  isVip() {
    return false;
  },
  isPartner() {
    return false;
  },
  isBanned() {
    return false;
  },
  getPrefix() {
    return prefix;
  }
};

for (const key of [
  'APIkey',
  'pterodactyl',
  'digitalocean',
  'alipshop',
  'alip',
  'vercel',
  'nokos',
  'jasaotp',
  'numlookup',
  'geminiApiKey',
  'autoaiPersonas',
  'groupProtection',
  'yusufPayment',
  'meldapay',
  'austinpay',
  'pakasir',
  'zanspiw',
  'ui',
  'autoSession',
  'admin',
  'store',
  'database',
  'backup',
  'channel'
]) {
  if (!(key in base)) base[key] = empty();
}

const adapter = proxyObject(base, 'config');

export default adapter;
export { adapter as config, empty };
export function getOwnerName() {
  return ownerName;
}
