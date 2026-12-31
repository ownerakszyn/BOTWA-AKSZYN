/** Helper fallback untuk fitur hasil migrasi yang belum punya adapter penuh. */
export function unavailable(label) {
  const fn = function () {
    throw new Error(`Fitur migrasi "${label}" belum tersedia di bot ini.`);
  };
  fn.__migrasiStub = label;
  return fn;
}

export function emptyObjectProxy(label = 'obj') {
  const base = {};
  return new Proxy(base, {
    get(target, prop) {
      if (prop === 'then') return undefined;
      if (prop in target) return target[prop];
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'toJSON') return () => ({});
      return unavailable(`${label}.${String(prop)}`);
    }
  });
}

export function softStub(label = 'fitur') {
  const fn = function () {};
  const proxy = new Proxy(fn, {
    get(_t, prop) {
      if (prop === 'then' || prop === 'catch' || prop === 'finally') return undefined;
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'toString') return () => '';
      if (prop === 'toJSON') return () => ({});
      if (prop === 'length') return 0;
      if (prop === Symbol.iterator) return function* () {};
      return softStub(`${label}.${String(prop)}`);
    },
    apply() {
      return softStub(`${label}()`);
    },
    construct() {
      return {};
    }
  });
  return proxy;
}
