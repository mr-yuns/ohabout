#!/usr/bin/env node
// Start a new language pack.
// Usage: node ci/i18n-new.mjs <code> --name <native name> --english <English name> [--rtl] [--root <repo>]
//   code       BCP 47 language code in canonical case: ja, de, pt-BR, zh-Hant, es-419
//   --name     the language's name written in that language (shown in the language picker): 日本語
//   --english  the language's name in English (used for AI replies later): Japanese
//   --rtl      the language is written right to left (sets meta.dir 'rtl')
//   --root     repository root to change (default: this repository; the tests point it at a temporary copy)
// It creates app/core/i18n/<code>/ with meta (status 'beta') and an empty file for every area of the en pack,
// registers the pack in app/core/i18n/packs.mjs, and copies both to server/src/i18n (which must stay identical).
// A regional pack falls back to its base pack when one exists (pt-BR → pt). Creating a base pack later (pt after pt-BR)
// also re-points existing regional packs whose fallback is still 'en' (pt-BR: en → pt).
// Empty areas are fine: every missing key shows in the fallback language (English) until you translate it.
// Guide: docs/i18n/README.md
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// language[-Script][-REGION]: ja, pt-BR, zh-Hant, zh-Hant-TW, es-419 (the subset of BCP 47 the app matches against device languages).
const CODE = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/;

/** Why the code can't be a pack code, or '' when it can. */
export function codeProblem(code) {
  if (!CODE.test(String(code || ''))) return `'${code}' is not a language code like ja, pt-BR, zh-Hant or es-419 (lowercase language, Titlecase script, UPPERCASE region)`;
  let canonical;
  try { [canonical] = Intl.getCanonicalLocales(code); } catch { return `'${code}' is not a valid BCP 47 language tag`; }
  if (canonical !== code) return `use the canonical form '${canonical}'`;
  return '';
}

/** JS string literal in single quotes (the dictionaries' style). */
export const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** packs.mjs with one more pack: an import line after the last pack import and the name in the ALL list. */
export function registerInPacks(source, code) {
  const id = `pack_${code.replace(/-/g, '_')}`;
  if (source.includes(`'./${code}/index.mjs'`)) throw new Error(`packs.mjs already registers ${code}`);
  const imports = [...source.matchAll(/^import \* as pack_\w+ from '\.\/[^']+\/index\.mjs';$/gm)];
  if (!imports.length || !/^const ALL = \[[^\]]*\];$/m.test(source)) throw new Error('packs.mjs: could not find the pack imports and "const ALL = [...]"');
  const last = imports[imports.length - 1];
  const at = last.index + last[0].length;
  const withImport = `${source.slice(0, at)}\nimport * as ${id} from './${code}/index.mjs';${source.slice(at)}`;
  return withImport.replace(/^const ALL = \[([^\]]*)\];$/m, (m, list) => `const ALL = [${[...list.split(',').map((s) => s.trim()).filter(Boolean), id].join(', ')}];`);
}

export function packIndexSource({ code, name, english, rtl, fallback, areas }) {
  return [
    `// ${english} language pack (${name}). Started with ci/i18n-new.mjs; guide: docs/i18n/README.md.`,
    `// Translate the area files next to this one from ../en/<area>.mjs. Keys you haven't translated yet show in ${fallback === 'en' ? 'English' : `the ${fallback} pack, then English`}.`,
    ...areas.map((a) => `import ${a} from './${a}.mjs';`),
    '',
    `// Language pack info (read by ../packs.mjs). Change status to 'complete' when every key is translated (node ci/i18n-status.mjs ${code}).`,
    `export const meta = { code: ${quote(code)}, name: ${quote(name)}, englishName: ${quote(english)}, dir: ${quote(rtl ? 'rtl' : 'ltr')}, fallback: ${quote(fallback)}, status: 'beta' };`,
    '',
    `export default { ${areas.join(', ')} };`,
    '',
  ].join('\n');
}

export const areaSource = (english, area) => [
  `// ${english}: ${area}. Same keys and nesting as ../en/${area}.mjs; copy the ones you translate.`,
  '// Keep {placeholders} as they are. Use a function value (p, h) => ... for plurals (h.plural) and word order.',
  'export default {',
  '};',
  '',
].join('\n');

/** Create the pack under root. Returns { dir, files } (paths relative to root). */
export async function createPack({ root, code, name, english, rtl = false }) {
  const problem = codeProblem(code);
  if (problem) throw new Error(problem);
  if (!String(name || '').trim()) throw new Error('--name <native name> is required (the language name written in that language)');
  if (!String(english || '').trim()) throw new Error('--english <English name> is required');
  if (/[\n\r]/.test(name + english)) throw new Error('names must be one line');
  const i18nDir = join(root, 'app', 'core', 'i18n');
  const serverDir = join(root, 'server', 'src', 'i18n');
  const packDir = join(i18nDir, code);
  if (existsSync(packDir)) throw new Error(`app/core/i18n/${code} already exists`);
  const { LOCALES, PACKS } = await import(pathToFileURL(join(i18nDir, 'packs.mjs')).href);
  if (LOCALES.includes(code)) throw new Error(`${code} is already registered`);
  const en = (await import(pathToFileURL(join(i18nDir, 'en', 'index.mjs')).href)).default;
  const areas = Object.keys(en);
  // A regional pack falls back to its base language pack first when there is one (pt-BR → pt → en).
  const parts = code.split('-');
  let fallback = 'en';
  for (let n = parts.length - 1; n > 0; n -= 1) {
    if (LOCALES.includes(parts.slice(0, n).join('-'))) { fallback = parts.slice(0, n).join('-'); break; }
  }
  const packsPath = join(i18nDir, 'packs.mjs');
  const packs = registerInPacks(readFileSync(packsPath, 'utf8'), code);

  mkdirSync(packDir);
  const files = [`app/core/i18n/${code}/index.mjs`];
  writeFileSync(join(packDir, 'index.mjs'), packIndexSource({ code, name: name.trim(), english: english.trim(), rtl, fallback, areas }));
  for (const a of areas) {
    writeFileSync(join(packDir, `${a}.mjs`), areaSource(english.trim(), a));
    files.push(`app/core/i18n/${code}/${a}.mjs`);
  }
  writeFileSync(packsPath, packs);
  files.push('app/core/i18n/packs.mjs');
  if (existsSync(serverDir)) {
    cpSync(packDir, join(serverDir, code), { recursive: true });
    writeFileSync(join(serverDir, 'packs.mjs'), packs);
    files.push(`server/src/i18n/${code}/`, 'server/src/i18n/packs.mjs');
  }
  // Regional packs of this language that still fall back straight to en now fall back to the new base pack (pt-BR → pt → en).
  const repointed = [];
  for (const other of LOCALES.filter((c) => c.startsWith(`${code}-`) && PACKS[c].meta.fallback === 'en')) {
    const rel = join(other, 'index.mjs');
    const src = readFileSync(join(i18nDir, rel), 'utf8');
    const next = repointFallback(src, code);
    if (next === src) continue;
    writeFileSync(join(i18nDir, rel), next);
    files.push(`app/core/i18n/${other}/index.mjs (fallback → ${code})`);
    if (existsSync(join(serverDir, rel))) writeFileSync(join(serverDir, rel), next);
    repointed.push(other);
  }
  return { dir: packDir, files, fallback, repointed };
}

/** A pack's index.mjs with `fallback: 'en'` in its `export const meta = { … }` line changed to the given pack (unchanged if the line isn't found). */
export const repointFallback = (source, to) => source.replace(/^(export const meta = \{.*\bfallback: )'en'(.*\};)$/m, `$1${quote(to)}$2`);

async function main(argv) {
  const args = [...argv];
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
  const root = resolve(take('--root') || join(dirname(fileURLToPath(import.meta.url)), '..'));
  const name = take('--name');
  const english = take('--english');
  const rtl = args.includes('--rtl');
  const code = args.find((a) => !a.startsWith('--'));
  if (!code) {
    console.error('Usage: node ci/i18n-new.mjs <code> --name <native name> --english <English name> [--rtl]');
    return 2;
  }
  try {
    const { files, fallback } = await createPack({ root, code, name, english, rtl });
    console.log(`Created the ${english} pack (${code}, beta, falls back to ${fallback}):`);
    for (const f of files) console.log(`  ${f}`);
    console.log(`\nNext: translate app/core/i18n/${code}/*.mjs from app/core/i18n/en/ (guide: docs/i18n/README.md).`);
    console.log(`Check progress with: node ci/i18n-status.mjs ${code} --missing`);
    console.log(`server/src/i18n must stay identical: after translating, run  cp -R app/core/i18n/${code} server/src/i18n/`);
    return 0;
  } catch (e) {
    console.error(`i18n-new: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
