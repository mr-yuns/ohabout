import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { build } from '../scripts/genLicenses.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const made = JSON.parse(read('licenses/third-party.json'));
const lock = JSON.parse(read('package-lock.json'));
const pkg = JSON.parse(read('package.json'));

test('오픈소스 고지 자료(licenses/third-party.json)가 package-lock.json 과 맞는다', () => {
  const now = build();
  const key = (d) => d.items.map((i) => `${i.name}@${i.version}:${i.license}`).join('\n');
  assert.equal(key(made), key(now), 'node scripts/genLicenses.mjs 로 다시 만들어야 해요');
});

test('운영 의존성(dependencies)이 빠짐없이 들어 있고, 개발용 의존성은 들어 있지 않다', () => {
  const names = new Set(made.items.map((i) => i.name));
  for (const dep of Object.keys(pkg.dependencies)) assert.ok(names.has(dep), `${dep} 가 빠졌어요`);
  for (const dev of Object.keys(pkg.devDependencies || {})) if (!pkg.dependencies[dev]) assert.ok(!names.has(dev) || lock.packages[`node_modules/${dev}`]?.dev !== true, `${dev} 는 개발용이에요`);
  // lock 의 운영 패키지(플랫폼별 실행 파일 제외)가 모두 들어 있음
  const prod = Object.entries(lock.packages).filter(([k, v]) => k.startsWith('node_modules/') && !v.dev && !v.devOptional && !/claude-agent-sdk-/.test(k));
  assert.ok(prod.length >= 50);
  for (const [k, v] of prod) assert.ok(made.items.some((i) => i.name === k.replace(/^.*node_modules\//, '') && i.version === v.version), `${k} 가 빠졌어요`);
});

test('오픈소스가 아닌 사용권(claude-agent-sdk)은 따로 표시되고, 글꼴·아이콘 사용권 전문도 들어 있다', () => {
  const sdk = made.items.find((i) => i.name === '@anthropic-ai/claude-agent-sdk');
  assert.equal(sdk.open, false);
  for (const name of ['Pretendard', 'Standard Webhooks']) assert.ok(made.items.find((i) => i.name === name)?.text.length > 100, name);
  assert.ok(made.items.filter((i) => i.open).length > 40);
});

test('앱에 함께 싣고(build.files) 빌드 때 만들고, 설정 화면이 읽는다', () => {
  assert.ok(pkg.build.files.includes('licenses/third-party.json'));
  for (const script of ['build', 'pack', 'dist']) assert.match(pkg.scripts[script], /genLicenses\.mjs/);
  assert.ok(!existsSync(new URL('../core/openSource.mjs', import.meta.url)), '손으로 적은 목록은 없어야 해요');
  assert.match(read('electron/main.mjs'), /handle\('licenses:list'/);
  assert.match(read('src/dialogs/Settings.jsx'), /window\.room\.openSourceList\(\)/);
});
