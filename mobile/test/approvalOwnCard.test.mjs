import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('작업 화면에 그 작업의 승인 카드가 이미 있으면 위쪽 승인 띠를 겹쳐 보이지 않아요', () => {
  const src = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(src, /top\?\.kind === 'homeAi\.chat' && \(list \|\| \[\]\)\.some\(\(a\) => !a\.svcBot && a\.scope\?\.key === top\.params\?\.key\)/);
  assert.match(src, /!ownCard\(stack\.at\(-1\), approvals\.list\)/);
});
