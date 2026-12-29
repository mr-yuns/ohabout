// 진행 화면의 스타일 이름이 다른 화면의 규칙과 겹치지 않는지(2026-12-23 확인): 폰은 모든 화면의 CSS 가 한꺼번에 걸려서,
// 같은 이름이 두 파일에 있으면 먼저 불러온 차례에 따라 여백·글자 굵기가 달라져요. 할 일 카드가 북마크 카드의 .turn-card 여백에 기대고, 파일 이름이 첨부 카드의 .file-name 처럼 굵게 나왔어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const walk = (dir) => readdirSync(at(dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : d.name.endsWith('.css') ? [join(dir, d.name)] : []));
// 이름 하나만으로 거는 규칙(".이름" · ".이름:상태")의 이름
const lone = (path) => {
  const out = new Set();
  for (const [, sel] of readFileSync(at(path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)) {
    for (const s of sel.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '()').split(',')) { // 괄호 안(:is(…))은 여러 화면이 함께 받는 묶음이라 보지 않음
      const m = s.trim().match(/^\.([\w-]+)(?::[\w-]+)?$/); if (m) out.add(m[1]); }
  }
  return out;
};
const clash = (mine, others) => others.filter((p) => p !== mine).flatMap((p) => { const o = lone(p); return [...lone(mine)].filter((n) => o.has(n)).map((n) => `${n} (${p})`); });

test('폰 진행 화면·보조 에이전트 판·변경 보기의 이름은 다른 CSS 와 겹치지 않음', () => {
  const all = walk('mobile/src');
  for (const f of ['turnProgress.css', 'workSheet.css', 'review.css']) assert.deepEqual(clash(`mobile/src/ui/${f}`, all), [], f);
});
test('Mac 진행 화면의 이름은 다른 CSS 와 겹치지 않음', () => {
  assert.deepEqual(clash('app/src/components/turnProgress.css', walk('app/src')), []);
});
test('할 일 카드는 스스로 화면 좌우 여백을 지키고, 바뀐 파일의 이름은 보통 굵기(확정 시안 4)', () => {
  const css = readFileSync(at('mobile/src/ui/turnProgress.css'), 'utf8');
  assert.match(css, /\.turn-board \{ margin: var\(--sp-2\) calc\(var\(--gut\) \+ var\(--right\)\) var\(--sp-2\) calc\(var\(--gut\) \+ var\(--left\)\);/);
  for (const p of ['mobile/src/ui/review.css', 'app/src/components/turnProgress.css']) assert.match(readFileSync(at(p), 'utf8'), /\.file-line > \.file-name \{[^}]*font-size: inherit; font-weight: 400;/, p);
});
