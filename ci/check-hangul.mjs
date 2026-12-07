#!/usr/bin/env node
// 번역하지 않은 한글이 코드에 얼마나 남았는지 세어 보여 줍니다(국제화 진행 지표).
// 사용: node ci/check-hangul.mjs [--strict] [--json]
//   --json    { total, files: { 경로: 개수 } } 를 출력
//   --strict  하나라도 남아 있으면 종료 코드 1
// 세는 곳: app/src, app/core, app/electron, mobile/src, server/src 의 .js/.jsx/.mjs/.cjs 에서 한글이 든 줄.
// 건너뛰는 것: 주석 줄(//, /*, *), **/i18n/ko/** , 시험 폴더, ci/hangul-allow.txt 의 글로,
//   그 줄에 `// hangul-ok` 가 있는 줄, `// hangul-ok-start` ~ `// hangul-ok-end` 사이.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOTS = ['app/src', 'app/core', 'app/electron', 'mobile/src', 'server/src'];
const EXT = /\.(?:js|jsx|mjs|cjs)$/;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const SKIP_DIRS = new Set(['node_modules', 'test', 'tests', '__tests__', 'dist', 'build']);

/** 글로(**, *)를 정규식으로. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i += 1; if (glob[i + 1] === '/') i += 1; } else re += '[^/]*';
    } else re += c.replace(/[.+^${}()|[\]\\?]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export function parseAllow(text) {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map(globToRegExp);
}

const isComment = (t) => t.startsWith('//') || t.startsWith('/*') || t.startsWith('*');

/** 한 파일의 소스에서 번역하지 않은 한글 줄 수. */
export function countHangul(source) {
  let skipping = false;
  let n = 0;
  for (const line of source.split('\n')) {
    if (line.includes('// hangul-ok-start')) { skipping = true; continue; }
    if (line.includes('// hangul-ok-end')) { skipping = false; continue; }
    if (skipping || line.includes('// hangul-ok')) continue;
    if (isComment(line.trim())) continue;
    if (HANGUL.test(line)) n += 1;
  }
  return n;
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) { if (!SKIP_DIRS.has(name)) yield* walk(full); } else if (EXT.test(name)) yield full;
  }
}

export function scan(root, allow = []) {
  const files = {};
  for (const r of ROOTS) {
    const base = join(root, r);
    try { statSync(base); } catch { continue; }
    for (const file of walk(base)) {
      const rel = relative(root, file).split(sep).join('/');
      if (/(^|\/)i18n\/ko\//.test(rel) || allow.some((re) => re.test(rel))) continue;
      const n = countHangul(readFileSync(file, 'utf8'));
      if (n > 0) files[rel] = n;
    }
  }
  const total = Object.values(files).reduce((a, b) => a + b, 0);
  return { total, files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  let allow = [];
  try { allow = parseAllow(readFileSync(join(root, 'ci/hangul-allow.txt'), 'utf8')); } catch { /* 허용 목록이 없으면 전부 셈 */ }
  const result = scan(root, allow);
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else {
    for (const [file, n] of Object.entries(result.files).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) console.log(`${String(n).padStart(6)}  ${file}`);
    console.log(`${String(result.total).padStart(6)}  total (${Object.keys(result.files).length} files)`);
  }
  if (process.argv.includes('--strict') && result.total > 0) process.exit(1);
}
