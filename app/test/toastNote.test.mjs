// 안 된 일·할 것이 없음·이미 끝남을 알리는 줄에는 해낸 일의 체크를 붙이지 않아요(2026-12-23 "창이 좁아 더 나눌 수 없어요."에 체크가 붙어 있었어요).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toastMs, toastTone } from '../src/lib/toast.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const files = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.jsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));

// 사전의 글: '방.키' → 한국어 글(함수면 그 소스)
async function dictionary() {
  const out = new Map();
  const walk = (o, at) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${at}.${k}`); else out.set(`${at}.${k}`, String(v)); } };
  for (const f of readdirSync(join(root, 'app/core/i18n/ko'))) if (f.endsWith('.mjs')) walk((await import(join(root, 'app/core/i18n/ko', f))).default, f.replace('.mjs', ''));
  return out;
}
// 알림을 부르는 자리의 인자 글자(괄호를 세어 끝까지)
function calls(src) {
  const out = [];
  for (const m of src.matchAll(/\b(?:notify|onToast|toast)(?:\?\.)?\(/g)) {
    let i = m.index + m[0].length, depth = 1, quote = null;
    const from = i;
    for (; depth && i < src.length; i++) {
      const c = src[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; } else if (`'"\``.includes(c)) quote = c; else if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
    }
    out.push({ args: src.slice(from, i - 1), line: src.slice(0, m.index).split('\n').length });
  }
  return out;
}
// 끝이 '…못했어요·없어요·않아요'처럼 안 됨을 말하는 글(뒤에 할 일을 덧붙여도)
const NOT_DONE = /(?:못했어요|수 없어요|[가이] 없어요|[가이] 아직 없어요|지원하지 않아요|찾지 못|아니에요|이미 [^.]*(?:이에요|예요|했어요))[.`']/; // hangul-ok: matches dictionary text

test('note: 보통 알림과 같은 시간이고 모르는 종류는 info', () => {
  assert.equal(toastTone('note'), 'note');
  assert.equal(toastTone('아무거나'), 'info');
  assert.equal(toastMs('가'.repeat(10), 'note'), toastMs('가'.repeat(10), 'info'));
  assert.equal(toastMs('가'.repeat(10), 'info', true), 5000, '[되돌리기]처럼 누를 것이 있으면 적어도 5초');
  assert.equal(toastMs('가'.repeat(200), 'info', true), toastMs('가'.repeat(200), 'info'));
  assert.ok(toastMs('가'.repeat(10), 'warning') > toastMs('가'.repeat(10), 'note'));
});

test('아이콘: 체크는 종류가 없는(해낸) 알림에만. 폰도 같아요', () => {
  assert.match(read('app/src/App.jsx'), /toast\.tone !== 'info' \? <Icon\.Info size=\{16\} \/> : toast\.roomId != null \? <Icon\.Bell size=\{16\} \/> : <Icon\.Check size=\{16\} \/>/);
  assert.match(read('mobile/src/ui/parts.jsx'), /\['bad', 'warning', 'note'\]\.includes\(toast\.tone\) \? <Icon\.Info size=\{18\} \/>/);
});

test('[되돌리기]는 그 단추로만 돼요: 알림 글을 누르면 닫히기만 함(Mac·폰 같음)', () => {
  const app = read('app/src/App.jsx');
  assert.match(app, /if \(typeof t\.action\?\.run === 'function'\) return;/);
  assert.match(app, /<\/button>\n\s*\{typeof toast\.action\?\.run === 'function' && <button type="button" className="toast-link" onClick=\{\(\) => \{ const \{ run \} = toast\.action; endToast\(\); run\(\); \}\}>/);
  assert.match(read('mobile/src/ui/parts.jsx'), /role="status" onClick=\{dismiss\}>/);
});

test('안 된 일을 말하는 글은 종류(note·warning·error·bad)와 함께 불러요', async () => {
  const words = await dictionary();
  const bare = [];
  for (const f of [...files('app/src'), ...files('mobile/src')]) {
    for (const { args, line } of calls(read(f))) {
      if (/'(?:note|warning|error|bad)'/.test(args) || (f.startsWith('mobile/') && /'info'/.test(args))) continue; // 폰의 info 는 종 아이콘
      for (const [, key] of args.matchAll(/'([a-z][\w]*(?:\.\w+)+)'/gi)) if (NOT_DONE.test(`${words.get(key) || ''}'`)) bare.push(`${f}:${line} ${key} ${words.get(key)}`);
    }
  }
  assert.deepEqual(bare, []);
});
