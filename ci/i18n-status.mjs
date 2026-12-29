#!/usr/bin/env node
// Language pack status: how much of each pack is translated, and what is wrong with it.
// Usage: node ci/i18n-status.mjs [code] [--json] [--missing] [--root <repo>]
//   code       show one pack only (e.g. ja, pt-BR)
//   --missing  list the keys each pack still lacks (they show in the fallback language for now)
//   --json     print { packs: [...], errors } as JSON
//   --root     repository root to read (default: this repository; the tests point it at a temporary copy)
// Exit code 1 when any pack has errors. Missing keys are not errors (except in en and ko, which must be complete).
// Errors: a folder with index.mjs that packs.mjs doesn't register, bad meta, keys en doesn't have,
// {placeholder} mismatches with en (for a string translating an en function: placeholders the function doesn't read),
// function values that throw or return empty/undefined/'{', Hangul outside the ko pack.
// Warnings (printed, not failing): a string that leaves out a value the en function always shows.
// The same checks run in app/test/i18nDict.test.mjs and app/test/i18nPacks.test.mjs.
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
// en is the base language and ko holds the original text: both must have every key.
export const COMPLETE_REQUIRED = new Set(['en', 'ko']);

/** Flatten a dictionary into { 'area.path': value }. Functions and arrays are leaves. */
export function flatten(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flatten(v, key));
    else out[key] = v;
  }
  return out;
}

export const placeholders = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

// Sample params for function values: any name reads 'Sample', n is a count.
const sampleParams = (n, named = []) => {
  const base = { n };
  for (const name of named) base[name] = 'Sample';
  return new Proxy(base, { get: (o, p) => (p in o ? o[p] : typeof p === 'string' ? 'Sample' : undefined) });
};

// Stand-in helpers for running an en function only to see which params it reads.
const HELPER_STUB = {
  josa: () => '',
  plural: (n, forms) => String(forms?.[n === 1 ? 'one' : 'other'] ?? forms?.other ?? '').replace(/#/g, String(n)),
  number: (n) => String(n),
  date: () => 'date',
  list: (items) => [].concat(items ?? []).join(', '),
};

/**
 * Which params an en function value reads: runs it with a recording proxy for n = 0, 1, 2, 5,
 * once with every other param 'Sample' and once with '' (to reach both sides of `p.x ? … : …`).
 * Returns { all, always } (Sets of names; always = read in every run) or null when it never ran.
 */
export function paramsRead(fn) {
  const all = new Set();
  let always = null;
  for (const n of [0, 1, 2, 5]) {
    for (const fill of ['Sample', '']) {
      const seen = new Set();
      const p = new Proxy({}, {
        get: (_, k) => { if (typeof k !== 'string') return undefined; seen.add(k); return k === 'n' ? n : fill; },
        has: (_, k) => { if (typeof k === 'string') seen.add(k); return true; },
      });
      try { fn(p, HELPER_STUB); } catch { continue; }
      for (const k of seen) all.add(k);
      always = always ? new Set([...always].filter((k) => seen.has(k))) : seen;
    }
  }
  return always ? { all, always } : null;
}

/** Check a pack's meta. Returns a list of error strings. */
export function metaErrors(meta, folder, codes) {
  const out = [];
  if (!meta || typeof meta !== 'object') return [`${folder}: index.mjs must export meta`];
  if (meta.code !== folder) out.push(`${folder}: meta.code is '${meta.code}', expected the folder name '${folder}'`);
  for (const f of ['name', 'englishName']) if (typeof meta[f] !== 'string' || !meta[f].trim()) out.push(`${folder}: meta.${f} is required`);
  if (!['ltr', 'rtl'].includes(meta.dir)) out.push(`${folder}: meta.dir must be 'ltr' or 'rtl'`);
  if (!['complete', 'beta'].includes(meta.status)) out.push(`${folder}: meta.status must be 'complete' or 'beta'`);
  if (meta.fallback != null && (!codes.includes(meta.fallback) || meta.fallback === meta.code)) out.push(`${folder}: meta.fallback '${meta.fallback}' is not another registered pack`);
  if (meta.code !== 'en' && meta.fallback == null) out.push(`${folder}: meta.fallback is required (usually 'en')`);
  return out;
}

/**
 * Compare one pack with en. i18n: a createI18n(code) translator for running function values.
 * Returns { code, total, translated, missing, unknown, placeholderMismatches, errors, warnings }.
 * When en is a function and the pack writes a plain string, every {placeholder} must be a param the en function reads
 * (error), and a param the en function always reads should appear (warning). ko is the source text, so it is not checked against en this way.
 */
export function packReport({ code, dict, en, i18n }) {
  const base = flatten(en);
  const mine = flatten(dict);
  const keys = Object.keys(base);
  const missing = keys.filter((k) => !(k in mine));
  const unknown = Object.keys(mine).filter((k) => !(k in base));
  const placeholderMismatches = [];
  const errors = [];
  const warnings = [];
  for (const [key, v] of Object.entries(mine)) {
    if (!(key in base)) continue;
    const ref = base[key];
    if (typeof v === 'string' && typeof ref === 'string') {
      const a = placeholders(v).join(','); const b = placeholders(ref).join(',');
      if (a !== b) placeholderMismatches.push(`${key}: {${a}} vs en {${b}}`);
    }
    if (typeof v === 'string' && typeof ref === 'function' && code !== 'ko' && code !== 'en') {
      const read = paramsRead(ref);
      if (read) {
        const unknownParams = placeholders(v).filter((x) => !read.all.has(x));
        if (unknownParams.length) placeholderMismatches.push(`${key}: {${unknownParams.join(',')}} is not a value the en function reads (it reads ${[...read.all].sort().map((x) => `{${x}}`).join(', ') || 'none'})`);
        const dropped = [...read.always].filter((x) => !placeholders(v).includes(x)).sort();
        if (dropped.length) warnings.push(`${key}: leaves out {${dropped.join(',')}}, which the en text always shows`);
      } else warnings.push(`${key}: couldn't run the en function to check the placeholders`);
    }
    if (typeof v !== 'string' && typeof v !== 'function' && !Array.isArray(v)) errors.push(`${key}: value must be a string or a function`);
    if (typeof v === 'function') {
      const named = typeof ref === 'string' ? placeholders(ref) : [];
      for (const n of [0, 1, 2, 5, 21]) {
        let out;
        try { out = i18n.t(key, sampleParams(n, named)); } catch (e) { errors.push(`${key}: throws for n=${n} (${e.message})`); break; }
        if (typeof out !== 'string' || !out || out.includes('undefined') || out.includes('{')) { errors.push(`${key}: returns ${JSON.stringify(out)} for n=${n}`); break; }
        if (code !== 'ko' && HANGUL.test(out)) { errors.push(`${key}: Hangul in the output for n=${n}`); break; }
      }
    }
    if (code !== 'ko' && typeof v === 'string' && HANGUL.test(v)) errors.push(`${key}: Hangul in a non-Korean pack`);
  }
  for (const k of unknown) errors.push(`${k}: en has no such key`);
  for (const m of placeholderMismatches) errors.push(`placeholder mismatch ${m}`);
  if (COMPLETE_REQUIRED.has(code)) for (const k of missing) errors.push(`${k}: missing (${code} must have every key)`);
  return { code, total: keys.length, translated: keys.length - missing.length, missing, unknown, placeholderMismatches, errors, warnings };
}

/** Load the registry of a repository root and build the report for every pack (or one). */
export async function collectStatus({ root, only = '' } = {}) {
  const dir = join(root, 'app', 'core', 'i18n');
  const { PACKS, LOCALES } = await import(pathToFileURL(join(dir, 'packs.mjs')).href);
  const { createI18n } = await import(pathToFileURL(join(dir, 'index.mjs')).href);
  const errors = [];
  const folders = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'index.mjs'))).map((e) => e.name);
  for (const f of folders) if (!LOCALES.includes(f)) errors.push(`${f}: folder has index.mjs but app/core/i18n/packs.mjs doesn't register it`);
  // ko's keys that en lacks: en must be complete against the original text too.
  const englishKeys = flatten(PACKS.en.dict);
  const koOnly = PACKS.ko ? Object.keys(flatten(PACKS.ko.dict)).filter((k) => !(k in englishKeys)) : [];
  for (const k of koOnly) errors.push(`${k}: en is missing a key that ko has`);
  const packs = [];
  for (const code of LOCALES) {
    if (only && code !== only) continue;
    const { dict, meta } = PACKS[code];
    const report = packReport({ code, dict, en: PACKS.en.dict, i18n: createI18n(code) });
    report.meta = meta;
    report.errors.unshift(...metaErrors(meta, code, LOCALES));
    packs.push(report);
  }
  if (only && !packs.length) errors.push(`${only}: no such registered pack (registered: ${LOCALES.join(', ')})`);
  return { packs, errors: [...errors, ...packs.flatMap((p) => p.errors.map((e) => `${p.code}: ${e}`))] };
}

const pct = (p) => (p.total ? Math.floor((p.translated / p.total) * 1000) / 10 : 100);

function printText({ packs, errors }, { missing }) {
  for (const p of packs) {
    const flag = p.errors.length ? `  ${p.errors.length} error(s)` : '';
    // The language name goes last: names in other scripts have different display widths.
    console.log(`${p.code.padEnd(10)} ${p.meta.status.padEnd(8)} ${String(p.translated).padStart(5)}/${p.total} ${String(pct(p)).padStart(5)}%  ${p.meta.name} (${p.meta.englishName})${flag}`);
    for (const w of p.warnings) console.log(`    warning  ${w}`);
    if (missing && p.missing.length) for (const k of p.missing) console.log(`    missing  ${k}`);
  }
  if (errors.length) {
    console.log('');
    for (const e of errors) console.log(`error  ${e}`);
  }
}

async function main(argv) {
  const args = [...argv];
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
  const root = resolve(take('--root') || join(dirname(fileURLToPath(import.meta.url)), '..'));
  const json = args.includes('--json');
  const missing = args.includes('--missing');
  const only = args.find((a) => !a.startsWith('--')) || '';
  const status = await collectStatus({ root, only });
  if (json) console.log(JSON.stringify({ packs: status.packs.map((p) => ({ ...p, percent: pct(p) })), errors: status.errors }, null, 2));
  else printText(status, { missing });
  return status.errors.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e); process.exitCode = 1; });
}
