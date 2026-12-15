// 글라스 개편 2단계 · 왼쪽 막대·위 막대·홈(design/glass-redesign MacHome).
// 배지 두 종류(빨간 숫자 = 나를 부름, 회색 점 = 새 글), Dock 확대, 업데이트 고리 단추, 날짜 제목만(요약은 화면 읽기에만), 유리 숫자 카드.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-glass-home-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as Rail } from ${JSON.stringify(src('components/Rail.jsx'))};`,
  `export { default as HomeBoard } from ${JSON.stringify(src('components/HomeBoard.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.md': 'text' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const railProps = { user: { id: 1, name: 'Mina' }, space: { id: 1, name: 'Team' }, onList() {}, onSettings() {}, onProfile() {} };

test('막대 배지: 채널·다이렉트 메시지는 회색 점(수는 이름에만), 홈·에이전트는 빨간 숫자', () => {
  const html = draw('ko', m.Rail, { ...railProps, counts: { home: 5, channel: 2, dm: 1 }, agentTurns: 3 });
  const btn = (list) => new RegExp(`<button[^>]*data-list="${list}"[^>]*>[\\s\\S]*?</button>`).exec(html)?.[0] || '';
  assert.match(btn('channel'), /aria-label="채널 2"/);
  assert.match(btn('channel'), /class="new-dot corner"/);
  assert.doesNotMatch(btn('channel'), /rail-badge/);
  assert.match(btn('dm'), /class="new-dot corner"/);
  assert.match(btn('home'), /class="rail-badge[^"]*"[^>]*><span[^>]*>5</);
  assert.match(btn('agent'), /class="rail-badge[^"]*"[^>]*><span[^>]*>3</);
  assert.doesNotMatch(html, /rail-badge warn/, '에이전트·서비스 봇 배지도 주황이 아니라 빨강');
});

test('막대 단추는 Dock 처럼 커지는 묶음(.dock-item)이고, 새 버전이면 둘레 빛이 도는 고리 단추', () => {
  const html = draw('ko', m.Rail, { ...railProps, counts: {}, update: { version: '1.4.0' }, onUpdate() {} });
  assert.ok((html.match(/class="tip-wrap rail-tip dock-item"/g) || []).length >= 5);
  assert.match(html, /<button type="button" class="ring-btn rail-update rail-ring ready" aria-label="새 버전 1\.4\.0 업데이트"/);
  assert.match(html, /class="ring-btn-glow"/);
  const en = draw('en', m.Rail, { ...railProps, counts: {}, update: { version: '1.4.0' }, onUpdate() {} });
  assert.doesNotMatch(en, /[가-힣]/);
});

test('홈: 날짜 제목만 보이고 요약 문장은 화면 읽기에만, 숫자 카드는 유리 판 + 숫자 굴림 + ›', () => {
  const html = draw('ko', m.HomeBoard, { rooms: [], onList() {}, onOpenRoom() {} });
  assert.match(html, /<span class="sr-only">답할 질문 0개, 확인할 작업 0개<\/span>/);
  assert.doesNotMatch(html, /board-hd-sub/);
  assert.equal((html.match(/class="glass-panel glass-mid board-stat rise"/g) || []).length, 4);
  assert.equal((html.match(/class="odometer/g) || []).length, 4);
  assert.match(html, /나에게 온 질문/, "'나에게 온 질문' 카드 유지");
  const en = draw('en', m.HomeBoard, { rooms: [], onList() {}, onOpenRoom() {} });
  assert.match(en, /Questions for me/);
});

test('홈 CSS: 섹션은 머리까지 담은 유리 카드 하나, 메모 목록은 카드 안 스크롤 없음, 위 막대 검색은 가운데', () => {
  const css = fs.readFileSync(src('homeBoard.css'), 'utf8');
  assert.match(css, /\.board-sec \{ gap: 0; border-radius: var\(--r-panel\); border: 1px solid var\(--rim\);/);
  assert.match(css, /\.memo-list \{ max-height: none; overflow: visible; \}/);
  assert.match(css, /\.memo-field \{[^}]*border: 1px solid var\(--field-line\)/);
  const shell = fs.readFileSync(src('shell.css'), 'utf8');
  assert.match(shell, /\.tb-cmd \{ flex: 0 1 640px; margin-inline: auto; \}/);
  assert.match(shell, /\.rail \.slide-thumb\.tile \{ background: var\(--glass-on\); box-shadow: var\(--glass-on-shadow\); \}/); // 밝게는 옅은 회색 채움, 어둡게는 진한 유리 타일
  // 새 알림이 오면(수가 늘면) 종이 한 번 흔들림
  const bell = fs.readFileSync(src('components/AlertsBell.jsx'), 'utf8');
  assert.match(bell, /useEffect\(\(\) => \{ if \(count > last\.current\) setSwing\(\(n\) => n \+ 1\); last\.current = count; \}, \[count\]\);/);
  assert.match(bell, /className=\{`tb-bell-ic\$\{swing \? ' bell-swing' : ''\}`\}/);
});
