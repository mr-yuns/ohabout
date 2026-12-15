// 차분한 바탕(2026-12 결정 D7): 앱 안 화면(Mac·폰)은 단색 바탕, 빛 덩어리(오로라)는 로그인·처음 설정·시작 화면에만
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = [...walk(join(root, 'app/src')), ...walk(join(root, 'mobile/src'))].filter((p) => /\.(css|jsx|js)$/.test(p));
const rel = (p) => p.slice(root.length);
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

test('바탕 그림 스위치 하나: --tray-img 는 none(밝게), 어둡게·창 뒤 비침에서도 다시 켜지 않음', () => {
  const tokens = strip(readFileSync(join(root, 'app/src/theme/tokens.css'), 'utf8'));
  assert.deepEqual([...tokens.matchAll(/--tray-img:\s*([^;]+);/g)].map((m) => m[1]), ['none']);
});

test('오로라 빛 덩어리(--aurora-img)는 로그인·처음 설정 틀에서만 바탕으로 씀', () => {
  const users = files.filter((p) => /background[^;]*var\(--aurora-img\)/.test(strip(readFileSync(p, 'utf8')))).map(rel).sort();
  assert.deepEqual(users, ['app/src/auth.css', 'app/src/ui/glass.css', 'mobile/src/ui/authm.css']);
});

test('<Aurora /> 부품은 로그인 전 화면(Mac Auth, 폰 Auth·시작 화면)에만, 폰 탭 화면에는 없음', () => {
  const users = files.filter((p) => p.endsWith('.jsx') && /<Aurora\b/.test(readFileSync(p, 'utf8'))).map(rel).sort();
  assert.deepEqual(users, ['app/src/components/Auth.jsx', 'mobile/src/ui/Auth.jsx', 'mobile/src/ui/MobileApp.jsx']);
  assert.doesNotMatch(readFileSync(join(root, 'mobile/src/ui/Tabs.jsx'), 'utf8'), /Aurora/);
});
