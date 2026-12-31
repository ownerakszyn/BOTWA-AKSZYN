/**
 * Builder pesan universal versi sederhana. Semua plugin hasil migrasi yang
 * memakai API builder lama tetap jalan dan mengirim pesan teks biasa dengan
 * gaya bot ini (bukan tampilan sumber).
 */
const VERSION = '1.0-migrasi';

function formatValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(formatValue).join(' | ');
  if (typeof value === 'object') {
    const parts = [];
    for (const key of ['title', 'subtitle', 'body', 'text', 'caption', 'description', 'name', 'value', 'url']) {
      if (value[key]) parts.push(typeof value[key] === 'string' ? value[key] : formatValue(value[key]));
    }
    if (parts.length) return parts.join(' — ');
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function makeBuilder(sock, kind = 'rich') {
  const state = { sock, kind, title: '', footer: '', blocks: [], suggestions: [], lastKey: null, jid: null };

  const render = () => {
    const lines = [];
    if (state.title) lines.push(`*${state.title}*`);
    for (const block of state.blocks) if (block) lines.push(block);
    if (state.suggestions.length) lines.push(`\nPilihan: ${state.suggestions.join(' | ')}`);
    if (state.footer) lines.push(`\n_${state.footer}_`);
    return lines.join('\n').trim() || '✅';
  };

  const proxy = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === 'then' || prop === 'catch' || prop === 'finally') return undefined;
      if (prop === Symbol.toPrimitive) return () => render();
      if (prop === 'toString') return () => render();
      if (prop === 'toJSON') return () => ({ text: render() });
      if (prop === 'text') return render();

      const handlers = {
        setTitle: (value) => {
          state.title = formatValue(value);
          return proxy;
        },
        setBody: (value) => {
          state.blocks.push(formatValue(value));
          return proxy;
        },
        setFooter: (value) => {
          state.footer = formatValue(value);
          return proxy;
        },
        addText: (value) => {
          state.blocks.push(formatValue(value));
          return proxy;
        },
        addImage: (value) => {
          if (value) state.blocks.push(`🖼️ ${formatValue(value)}`);
          return proxy;
        },
        addVideo: (value) => {
          if (value) state.blocks.push(`🎬 ${formatValue(value)}`);
          return proxy;
        },
        addTable: (rows = []) => {
          if (Array.isArray(rows) && rows.length) {
            state.blocks.push(rows.map((row) => (Array.isArray(row) ? row.map(formatValue).join(' | ') : formatValue(row))).join('\n'));
          }
          return proxy;
        },
        addCode: (_language, code) => {
          state.blocks.push(`\`\`\`\n${formatValue(code)}\n\`\`\``);
          return proxy;
        },
        addPost: (post) => {
          state.blocks.push(formatValue(post));
          return proxy;
        },
        addCompact: (item) => {
          state.blocks.push(formatValue(item));
          return proxy;
        },
        addSuggest: (items = []) => {
          if (Array.isArray(items)) state.suggestions.push(...items.map(formatValue).filter(Boolean));
          return proxy;
        },
        addMetadata: () => proxy,
        addFOAText: (value) => {
          state.blocks.push(formatValue(value));
          return proxy;
        },
        addSection: () => proxy,
        addButton: () => proxy,
        addReply: () => proxy,
        addUrl: () => proxy,
        setResponseId: () => proxy,
        setBotResponseId: () => proxy,
        setImage: (value) => {
          if (value) state.blocks.push(`🖼️ ${formatValue(value)}`);
          return proxy;
        },
        loadFrom: (message) => {
          const content = message || {};
          const text =
            content.conversation ||
            content.extendedTextMessage?.text ||
            content.imageMessage?.caption ||
            content.videoMessage?.caption ||
            '';
          if (text) state.blocks.push(text);
          return proxy;
        },
        finish: () => proxy,
        update: () => proxy,
        build: () => {
          const text = render();
          return {
            text,
            message: { conversation: text },
            unifiedResponse: { data: { result: text } }
          };
        },
        send: async (jid, options = {}) => {
          const activeSock = sock || state.sock;
          if (!activeSock?.sendMessage) throw new Error('Socket WhatsApp belum siap');
          const payload = { text: render() };
          if (Array.isArray(options?.mentions) && options.mentions.length) payload.mentions = options.mentions;
          const sendOptions = {};
          if (options?.quoted) sendOptions.quoted = options.quoted;
          const sent = await activeSock.sendMessage(jid, payload, sendOptions);
          state.lastKey = sent?.key || null;
          state.jid = jid;
          return sent;
        },
        sendEdit: async (jid) => {
          const activeSock = sock || state.sock;
          const targetJid = jid || state.jid;
          if (!activeSock?.sendMessage || !targetJid) throw new Error('Socket WhatsApp belum siap');
          if (state.lastKey) {
            try {
              return await activeSock.sendMessage(targetJid, { text: render(), edit: state.lastKey });
            } catch {}
          }
          return activeSock.sendMessage(targetJid, { text: render() });
        }
      };
      if (prop in handlers) return handlers[prop];
      return (..._args) => proxy;
    },
    apply() {
      return proxy;
    },
    construct() {
      return proxy;
    }
  });
  return proxy;
}

function AIRich(sock) {
  return makeBuilder(sock, 'rich');
}
AIRich.newLayout = (options = {}) => makeBuilder(options?.sock || null, 'rich');
AIRich.build = (options = {}) => makeBuilder(options?.sock || null, 'rich').build();

function Button(sock) {
  return makeBuilder(sock, 'button');
}
Button.newLayout = (options = {}) => makeBuilder(options?.sock || null, 'button');
function ButtonV2(sock) {
  return makeBuilder(sock, 'button');
}
function Carousel(sock) {
  return makeBuilder(sock, 'carousel');
}
function BaseBuilder(sock) {
  return makeBuilder(sock, 'base');
}
class Toolkit {
  constructor() {}
}

const Typenames = {};
const Enums = {};

const defaultExport = { VERSION, BaseBuilder, Button, ButtonV2, Carousel, AIRich, Toolkit, Typenames, Enums };
export default defaultExport;
export { VERSION, BaseBuilder, Button, ButtonV2, Carousel, AIRich, Toolkit, Typenames, Enums };
