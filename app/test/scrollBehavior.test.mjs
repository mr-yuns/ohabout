// 움직임 줄이기를 켜면 부드럽게 굴리지 않아요(2026-12-22 QA MO-21, Mac·폰 공용).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { scrollBehavior } from '../src/lib/scrollBehavior.js';

test('보통은 부드럽게, 움직임 줄이기(시스템 설정·폰의 html 표시)면 바로', (t) => {
  t.after(() => { delete globalThis.document; delete globalThis.matchMedia; });
  assert.equal(scrollBehavior(), 'smooth');
  globalThis.matchMedia = (q) => ({ matches: q.includes('reduce') });
  assert.equal(scrollBehavior(), 'instant');
  globalThis.matchMedia = () => ({ matches: false });
  assert.equal(scrollBehavior(), 'smooth');
  let on = true;
  globalThis.document = { documentElement: { hasAttribute: (n) => on && n === 'data-reduced-motion' } };
  assert.equal(scrollBehavior(), 'instant');
  on = false;
  assert.equal(scrollBehavior(), 'smooth');
});

test("화면 코드는 behavior: 'smooth' 를 직접 적지 않음", () => {
  const root = new URL('../../', import.meta.url);
  const bad = [];
  for (const dir of ['app/src/', 'mobile/src/']) {
    for (const f of readdirSync(new URL(dir, root), { recursive: true })) {
      if (!/\.jsx?$/.test(f)) continue;
      if (/behavior: 'smooth'/.test(readFileSync(new URL(dir + f, root), 'utf8'))) bad.push(dir + f);
    }
  }
  assert.deepEqual(bad, []);
});
