import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function optional(name, label) {
  let mod;
  let loaded = false;
  const get = () => {
    if (loaded) return mod;
    try {
      mod = require(name);
      loaded = true;
      return mod;
    } catch {
      throw new Error(`Dependensi opsional "${label || name}" belum terpasang.`);
    }
  };
  return new Proxy(function () {}, {
    apply(_t, thisArg, args) {
      return Reflect.apply(get(), thisArg, args);
    },
    construct(_t, args) {
      return Reflect.construct(get(), args);
    },
    get(_t, prop) {
      const target = get();
      const value = target?.[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(_t, prop, value) {
      get()[prop] = value;
      return true;
    }
  });
}

let sharpMode = false;
export function getSharpMode() {
  return sharpMode;
}
export function setSharpMode(light) {
  sharpMode = Boolean(light);
  return sharpMode;
}
export const sharp = optional('sharp', 'sharp');
export const archiver = optional('archiver', 'archiver');
export const ffmpeg = optional('fluent-ffmpeg', 'fluent-ffmpeg');
export const ssh2Client = optional('ssh2', 'ssh2');
