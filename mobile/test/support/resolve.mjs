const CORE = new URL('../../../app/core/', import.meta.url);
const APP_SRC = new URL('../../../app/src/', import.meta.url);
const APP = new URL('../../../app/', import.meta.url).href;
const MOBILE = new URL('../../package.json', import.meta.url).href;
const SHARED = /^(@noble\/|react($|\/)|react-dom($|\/))/;

export async function resolve(specifier, context, next) {
  if (specifier.startsWith('@core/')) return next(new URL(specifier.slice(6), CORE).href, context);
  if (specifier.startsWith('@app/')) return next(new URL(specifier.slice(5), APP_SRC).href, context);
  if (SHARED.test(specifier) && context.parentURL?.startsWith(APP)) return next(specifier, { ...context, parentURL: MOBILE });
  return next(specifier, context);
}
