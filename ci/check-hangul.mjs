#!/usr/bin/env node
// 번역하지 않은 한글이 코드에 얼마나 남았는지 세어 보여 줍니다(국제화 진행 지표).
// 사용: node ci/check-hangul.mjs [--strict] [--json]
//   --json    { total, files: { 경로: 개수 } } 를 출력
//   --strict  하나라도 남아 있으면 종료 코드 1(모든 폴더). 닫지 않은 `// hangul-ok-start`, 짝 없는 `// hangul-ok-end`,
//             바로 위에 까닭 주석(#)이 없는 허용 목록 항목이 있어도 1
//   (옵션 없이도 STRICT_ROOTS 의 폴더에 한 줄이라도 있으면 종료 코드 1: 번역을 끝낸 폴더는 새 한글이 들어오지 못하게 막고, 나머지는 보고만 합니다)
// 세는 곳: app/src, app/core, app/electron, mobile/src, server/src 의 .js/.jsx/.mjs/.cjs 에서 한글이 든 줄.
// 건너뛰는 것: 주석 줄(//, /*, *), **/i18n/** (사전 파일: en 의 한글은 app/test/i18nDict.test.mjs 가 지킴) , 시험 폴더, ci/hangul-allow.txt 의 글로,
//   그 줄에 `// hangul-ok` 가 있는 줄, `// hangul-ok-start` ~ `// hangul-ok-end` 사이.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOTS = ['app/src', 'app/core', 'app/electron', 'mobile/src', 'server/src'];
// 번역을 끝내서 새 한글을 막는 폴더(2단계 끝: Mac 화면). 다른 폴더는 각 단계가 끝날 때 여기에 더합니다.
export const STRICT_ROOTS = ['app/src', 'mobile/src'];
/** 결과(scan)에서 STRICT_ROOTS 안에 한글이 남은 파일만 { 경로: 줄 수 }. */
export function strictFiles(result) {
  return Object.fromEntries(Object.entries(result.files).filter(([file]) => STRICT_ROOTS.some((root) => file.startsWith(`${root}/`))));
}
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

/**
 * 까닭 주석이 없는 허용 목록 항목들. 항목 바로 위(빈 줄 없이)에 `#` 줄이 있어야 해요. 이어진 항목은 그 위의 같은 까닭을 나눠 써요.
 */
export function allowWithoutReason(text) {
  const lines = text.split('\n').map((l) => l.trim());
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i] || lines[i].startsWith('#')) continue;
    let j = i - 1;
    while (j >= 0 && lines[j] && !lines[j].startsWith('#')) j -= 1;
    if (j < 0 || !lines[j].startsWith('#')) out.push(lines[i]);
  }
  return out;
}

export function parseAllow(text) {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map(globToRegExp);
}

/** 문자열·템플릿 밖의 // 주석을 떼어 낸 코드 부분(따옴표 상태만 간단히 따라감). */
export function stripLineComment(line) {
  let q = '';
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (q) { if (c === '\\') i += 1; else if (c === q) q = ''; } else if (c === "'" || c === '"' || c === '`') q = c;
    else if (c === '/' && line[i + 1] === '/' && (i === 0 || line[i - 1] !== ':')) return line.slice(0, i);
  }
  return line;
}

/** 줄 안의 블록 주석을 뗍니다(문자열·템플릿 안의 `image/*` 같은 글은 주석이 아님). 줄 끝까지 안 닫히면 open: true. */
function stripBlocks(line) {
  let out = '';
  let q = '';
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (q) {
      out += c;
      if (c === '\\') { out += line[i + 1] || ''; i += 1; } else if (c === q) q = '';
    } else if (c === '/' && line[i + 1] === '/' && (i === 0 || line[i - 1] !== ':')) {
      return { line: out, open: false }; // 줄 주석 안의 /* 는 블록을 열지 않음
    } else if (c === '/' && line[i + 1] === '*') {
      const end = line.indexOf('*/', i + 2);
      if (end < 0) return { line: out, open: true };
      i = end + 1;
    } else {
      if (c === "'" || c === '"' || c === '`') q = c;
      out += c;
    }
  }
  return { line: out, open: false };
}

/** 한 파일의 소스에서 번역하지 않은 한글 줄 수. */
export function countHangul(source) {
  let skipping = false;
  let block = false;
  let n = 0;
  for (const raw of source.split('\n')) {
    if (raw.includes('// hangul-ok-start')) { skipping = true; continue; }
    if (raw.includes('// hangul-ok-end')) { skipping = false; continue; }
    if (skipping || raw.includes('// hangul-ok')) continue;
    if (!block && raw.trim().startsWith('*') && !raw.trim().startsWith('*/')) continue; // 블록 주석 안쪽 줄(앞에 * 가 붙은 모양)
    let line = raw;
    if (block) {
      const end = line.indexOf('*/');
      if (end < 0) continue; // 여러 줄 블록 주석의 안쪽 줄
      line = line.slice(end + 2);
      block = false;
    }
    const stripped = stripBlocks(line);
    line = stripped.line;
    if (stripped.open) block = true;
    line = stripLineComment(line);
    if (HANGUL.test(line)) n += 1;
  }
  return n;
}

/** 짝 없는 `// hangul-ok-end`(열린 start 가 없는데 나온 것)의 줄 번호(1부터), 없으면 0. */
export function strayEnd(source) {
  let open = false;
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes('// hangul-ok-start')) open = true;
    else if (lines[i].includes('// hangul-ok-end')) { if (!open) return i + 1; open = false; }
  }
  return 0;
}

/** 닫지 않은 `// hangul-ok-start` 의 줄 번호(1부터). 열린 채로 또 start 가 오거나 파일이 끝나면 그 start 의 줄, 다 닫혔으면 0. */
export function openMarker(source) {
  let open = 0;
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes('// hangul-ok-start')) { if (open) return open; open = i + 1; } else if (lines[i].includes('// hangul-ok-end')) open = 0;
  }
  return open;
}

/** 종료 코드: 엄격 폴더에 한글이 남았으면 1. --strict 에서는 한글이 남았거나, 마커 짝이 안 맞거나, 까닭 없는 허용 항목이 있어도 1. */
export function exitCode(result, { strict = false, bareAllow = [] } = {}) {
  if (Object.keys(strictFiles(result)).length) return 1;
  if (strict && (result.total > 0 || Object.keys(result.unclosed || {}).length || Object.keys(result.stray || {}).length || bareAllow.length)) return 1;
  return 0;
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) { if (!SKIP_DIRS.has(name)) yield* walk(full); } else if (EXT.test(name)) yield full;
  }
}

export function scan(root, allow = []) {
  const files = {};
  const unclosed = {};
  const stray = {};
  for (const r of ROOTS) {
    const base = join(root, r);
    try { statSync(base); } catch { continue; }
    for (const file of walk(base)) {
      const rel = relative(root, file).split(sep).join('/');
      if (/(^|\/)i18n\//.test(rel) || allow.some((re) => re.test(rel))) continue;
      const source = readFileSync(file, 'utf8');
      const n = countHangul(source);
      if (n > 0) files[rel] = n;
      const open = openMarker(source);
      if (open) unclosed[rel] = open;
      const end = strayEnd(source);
      if (end) stray[rel] = end;
    }
  }
  const total = Object.values(files).reduce((a, b) => a + b, 0);
  return { total, files, unclosed, stray };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  let allow = [];
  let bareAllow = [];
  try {
    const text = readFileSync(join(root, 'ci/hangul-allow.txt'), 'utf8');
    allow = parseAllow(text);
    bareAllow = allowWithoutReason(text);
  } catch { /* 허용 목록이 없으면 전부 셈 */ }
  const result = scan(root, allow);
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else {
    for (const [file, n] of Object.entries(result.files).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) console.log(`${String(n).padStart(6)}  ${file}`);
    console.log(`${String(result.total).padStart(6)}  total (${Object.keys(result.files).length} files)`);
  }
  const blocked = strictFiles(result);
  if (Object.keys(blocked).length) {
    console.error(`번역하지 않은 한글이 ${STRICT_ROOTS.join(', ')} 에 남아 있어요(새 한글은 t() 로 옮기거나, 보내는 글이면 // hangul-ok: <까닭>):`);
    for (const [file, n] of Object.entries(blocked)) console.error(`${String(n).padStart(6)}  ${file}`);
  }
  if (Object.keys(result.unclosed).length) {
    console.error('닫지 않은 // hangul-ok-start 가 있어요(// hangul-ok-end 로 닫아 주세요):');
    for (const [file, line] of Object.entries(result.unclosed)) console.error(`  ${file}:${line}`);
  }
  if (Object.keys(result.stray).length) {
    console.error('짝 없는 // hangul-ok-end 가 있어요(여는 // hangul-ok-start 가 없어요):');
    for (const [file, line] of Object.entries(result.stray)) console.error(`  ${file}:${line}`);
  }
  if (bareAllow.length) {
    console.error('ci/hangul-allow.txt 에 까닭 주석(바로 위의 # 줄)이 없는 항목이 있어요:');
    for (const entry of bareAllow) console.error(`  ${entry}`);
  }
  process.exit(exitCode(result, { strict: process.argv.includes('--strict'), bareAllow }));
}
