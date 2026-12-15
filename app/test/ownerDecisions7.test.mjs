// 7차 소유자 결정 지킴(Mac): 로그인·가입·시작 화면은 앱 안과 같은 흰 단색 바탕(오로라 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

test('로그인·가입·시작 화면 바탕은 앱 안과 같은 단색(--tray), 오로라 부품·빛 덩어리 없음', () => {
  const auth = src('src/components/Auth.jsx');
  assert.doesNotMatch(auth, /<Aurora\b|\bAurora\b/);
  const css = strip(src('src/auth.css'));
  assert.doesNotMatch(css, /aurora/);
  assert.match(css, /\.auth\.au-shell \{ height: 100%; box-sizing: border-box; background: var\(--tray\); overflow: hidden; \}/);
  assert.match(css, /\.auth\.au-boot \{ height: 100%; background: var\(--tray\); box-sizing: border-box; \}/);
  // 흰 바탕 위에서도 묻히지 않게: 소개 판·폼 판은 가는 테두리와 그림자가 있는 유리 판 그대로
  assert.match(auth, /<GlassPanel as="main" tier="strong" className="au-main no-drag rise"/);
  assert.match(strip(src('src/ui/glass.css')), /\.glass-panel \{\n\s+border: 1px solid var\(--rim\);[^}]*box-shadow: var\(--hi\), var\(--shadow-glass\);/);
});
