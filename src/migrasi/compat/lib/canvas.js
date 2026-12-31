import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let mod;

function lib() {
  if (mod) return mod;
  try {
    mod = require('@napi-rs/canvas');
  } catch {
    mod = require('canvas');
  }
  return mod;
}

function unavailableCanvas() {
  throw new Error('Dependensi opsional "@napi-rs/canvas" belum terpasang.');
}

export const createCanvas = (...args) => {
  try {
    return lib().createCanvas(...args);
  } catch {
    return unavailableCanvas();
  }
};
export const loadImage = (...args) => {
  try {
    return lib().loadImage(...args);
  } catch {
    return unavailableCanvas();
  }
};
export const GlobalFonts = new Proxy(
  {},
  {
    get(_t, prop) {
      try {
        const target = lib().GlobalFonts;
        const value = target?.[prop];
        return typeof value === 'function' ? value.bind(target) : value;
      } catch {
        return (..._args) => unavailableCanvas();
      }
    }
  }
);
export const canvasNs = new Proxy(
  {},
  {
    get(_t, prop) {
      try {
        const target = lib();
        const value = target?.[prop];
        return typeof value === 'function' && !/^[A-Z]/.test(String(prop)) ? value.bind(target) : value;
      } catch {
        return unavailableCanvas;
      }
    }
  }
);
