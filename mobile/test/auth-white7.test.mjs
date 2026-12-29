// 7차 소유자 결정 지킴(폰): 로그인·가입·계정 추가·승인 대기·시작 화면은 앱 안과 같은 흰 단색 바탕(오로라 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

test('로그인 전 폰 화면은 오로라 부품 없이 단색 --tray 바탕', () => {
  for (const f of ['../src/ui/Auth.jsx', '../src/ui/MobileApp.jsx']) assert.doesNotMatch(read(f), /\bAurora\b/, f);
  const css = strip(read('../src/ui/authm.css'));
  assert.doesNotMatch(css, /aurora-img/);
  assert.match(css, /\.m-auth, \.m-splash, \.m-center \{ position: absolute; inset: 0; isolation: isolate; background: var\(--tray\);/);
});

test('흰 바탕 위 카드는 유리 판(가는 테두리·그림자) 그대로라 묻히지 않음', () => {
  const auth = read('../src/ui/Auth.jsx');
  assert.match(auth, /<GlassPanel tier="strong" className="m-card">/);
});
