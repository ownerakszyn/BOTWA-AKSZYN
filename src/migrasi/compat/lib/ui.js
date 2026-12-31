function makeUiNode(tag = 'root') {
  return new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') return undefined;
      if (prop === 'toJSON') return () => ({ tag });
      if (prop === 'toString') return () => `[${tag}]`;
      return (..._args) => makeUiNode(String(prop));
    },
    apply() {
      return makeUiNode(tag);
    }
  });
}

class A2UI {
  constructor() {
    return new Proxy(this, {
      get(target, prop) {
        if (prop in target) return target[prop];
        return (..._args) => makeUiNode(String(prop));
      }
    });
  }
  root(children) {
    this.children = children;
    return this;
  }
  card(child) {
    return makeUiNode('card');
  }
  column(children) {
    return makeUiNode('column');
  }
  text(value) {
    return { type: 'text', value: String(value ?? '') };
  }
  toJSON() {
    return { type: 'a2ui', children: this.children || [] };
  }
}

async function sendA2UIWidget(sock, jid, payload = {}, options = {}) {
  let text = '[Widget interaktif]';
  try {
    const value = payload?.a2ui ?? payload;
    if (value && typeof value.toJSON === 'function') {
      const json = value.toJSON();
      if (json?.children?.length) {
        const flatten = (nodes) =>
          (Array.isArray(nodes) ? nodes : [nodes])
            .map((node) => (node?.value || node?.text || flatten(node?.children || [])))
            .filter(Boolean)
            .join('\n');
        const isi = flatten(json.children);
        if (isi) text = isi;
      }
    } else if (typeof payload?.text === 'string') {
      text = payload.text;
    }
  } catch {}
  const sendOptions = options?.quoted ? { quoted: options.quoted } : {};
  return sock.sendMessage(jid, { text }, sendOptions);
}

export { A2UI, sendA2UIWidget };
export default { A2UI, sendA2UIWidget };
