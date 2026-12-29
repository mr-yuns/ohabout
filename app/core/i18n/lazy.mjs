// Helpers for text builders that take a translator `t`: the Korean view is made on first use, and a view is built once per `t`.
import { koT } from './index.mjs';

/** Korean view of a builder, made on first use (no t() call while the file loads). */
export const koLazy = (make) => {
  let v;
  const get = () => (v ||= make());
  return new Proxy({}, { get: (_, k) => get()[k], has: (_, k) => k in get(), ownKeys: () => Reflect.ownKeys(get()), getOwnPropertyDescriptor: (_, k) => ({ enumerable: true, configurable: true, value: get()[k] }) });
};

/** Build `make(t)` once per translator (weakly held); no argument means koT. */
export const memoByT = (make) => {
  const cache = new WeakMap();
  return (t = koT) => {
    let v = cache.get(t);
    if (!v) { v = make(t); cache.set(t, v); }
    return v;
  };
};
