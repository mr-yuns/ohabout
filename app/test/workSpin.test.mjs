// 'AI가 일하는 중' O 고리(2026-12-21 소유자 결정): Mac·폰 공용 부품 ui/WorkSpin.jsx 와 loading.css F.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-work-spin-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'work-spin.mjs');
await build({ entryPoints: [fileURLToPath(new URL('../src/ui/WorkSpin.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { WorkSpin, WORK_DOTS } = await import(pathToFileURL(out).href);

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('WorkSpin: .spin 크기 셋 그대로, 점 여섯(60° 간격), 늦춤은 50ms 의 배수, 화면 읽기는 label 이 있을 때만', () => {
  const html = renderToStaticMarkup(React.createElement(WorkSpin));
  assert.match(html, /^<i class="spin sm work" aria-hidden="true">(<b style="--a:\d+deg;--k:[\d.]+;--dl:-?[\d.]+s"><\/b>){6}<\/i>$/);
  assert.deepEqual(WORK_DOTS.map(([a]) => a), [0, 60, 120, 180, 240, 300]);
  for (const [, k, dl] of WORK_DOTS) {
    assert.ok(k >= 0.4 && k <= 0.65, '흩어지는 거리는 고리 반지름의 0.4~0.65배(12px 에서 칸 밖으로 2px 남짓)');
    assert.ok(Math.abs(dl * 1000 / 50 - Math.round(dl * 1000 / 50)) < 1e-9, '늦춤은 50ms(3칸)의 배수');
  }
  assert.match(renderToStaticMarkup(React.createElement(WorkSpin, { size: 'md', label: '하는 중' })), /^<i class="spin md work" role="img" aria-label="하는 중">/);
});

test('loading.css F: 강조색 점, 움직임 줄이기는 멈춘 점 셋, 숨은 창·화면 밖에서는 점도 멈춤', () => {
  const css = read('../src/loading.css');
  assert.match(css, /\.spin\.work \{[^}]*color: var\(--accent\);[^}]*animation: none;/);
  assert.match(css, /\.spin\.work > b \{ color: inherit !important; font: inherit; overflow: visible !important; max-width: none !important;[^}]*\}/, '둘러싼 곳의 b 규칙(색·overflow hidden)이 점을 바꾸거나 잘라 내지 않게');
  // 상자를 줄인 서비스 봇 자리는 고리 크기(--spin-s)도 같이 줄여요
  const svc = read('../src/components/serviceBots.css');
  for (const [sel, px] of [['svc-row-end', 12], ['svc-st', 10], ['svc-line-icon', 14], ['svc-waitline', 13], ['svc-runcard-h', 14]]) assert.match(svc, new RegExp(`\\.${sel} \\.spin\\.work \\{ --spin-s: ${px}px; \\}`), sel);
  assert.match(css, /\.spin\.work > b::before \{[^}]*animation: work-o 2s steps\(6\) infinite; animation-delay: var\(--dl\);/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.spin \{ animation: none !important; \}\n  \.spin\.work > b \{ display: none; \}/);
  assert.match(css, /html\[data-reduced-motion\] \.spin\.work > b \{ display: none; \}/);
  assert.match(css, /html\[data-page-hidden\] \.spin\.work > b::before, \.spin\.work\[data-offscreen\] > b::before \{ animation-play-state: paused !important; \}/);
  // 움직이는 값은 transform·opacity 뿐(합성만)
  const kf = css.match(/@keyframes work-o \{[\s\S]*?\n\}/)[0];
  assert.doesNotMatch(kf.replace(/transform:|opacity:/g, ''), /[a-z-]+:\s/);
});

test('AI가 일하는 중 자리는 모두 O 고리, 사람이 누른 처리 중·로그인 연결 확인·업데이트·! 명령은 강조색 호 그대로', () => {
  const dir = new URL('../src/components/', import.meta.url);
  const all = readdirSync(dir).filter((f) => f.endsWith('.jsx')).map((f) => [f, read(`../src/components/${f}`)]);
  const accent = all.filter(([, s]) => /spin (sm|md) accent/.test(s)).map(([f]) => f).sort();
  // AiChat: 내가 친 ! 명령 줄(폰은 무채색 스피너), WordGames·SecretGames: 사람이 누른 단추의 처리 중
  assert.deepEqual(accent, ['AiChat.jsx', 'Auth.jsx', 'Rail.jsx', 'SecretGames.jsx', 'WordGames.jsx']);
  // 게임: 단추 처리 중은 Spin(강조색 호), AI 심판이 판정하는 줄만 Work(O 고리)
  const word = read('../src/components/WordGames.jsx'), secret = read('../src/components/SecretGames.jsx');
  assert.equal((word.match(/<Work \/>/g) || []).length, 4, '스무고개·끝말 판정 줄 넷');
  assert.equal((secret.match(/<Work \/>/g) || []).length, 1, '비밀 게임 판정 줄 하나');
  // 서비스 봇 실행 중(카드 머리·대화 기다림 줄·목록·머리·홈 줄)도 폰 진행 카드와 같은 O 고리
  assert.equal(all.filter(([, s]) => /<i className="spin" aria-hidden="true" \/>/.test(s)).map(([f]) => f).filter((f) => /^(Message|ServiceBot)/.test(f)).length, 0);
  for (const f of ['Message', 'ServiceBotChat', 'ServiceBots', 'ServiceBotHome']) assert.match(read(`../src/components/${f}.jsx`), /<WorkSpin size="md" \/>/, f);
  for (const f of ['AgentStatus', 'AiTaskCard', 'SessionInfo', 'FlowBar', 'FlowPanel', 'Game', 'HomeBoard', 'InfoPanel', 'Room', 'SessionDesk', 'Sidebar', 'StatusLine', 'WorkspacePanel']) {
    assert.match(read(`../src/components/${f}.jsx`), /<WorkSpin( label=(\{[^}]*\}|"[^"]*"))? \/>/, f);
  }
  // 대화 안 도구 줄에는 고리가 없어요(2026-12-22 소유자 결정): 도는 고리는 입력칸 위 상태 줄과 보조 에이전트 상세의 머리 알약·'지금 하는 일' 줄에만
  assert.doesNotMatch(read('../src/components/AiParts.jsx'), /WorkSpin/);
  assert.equal((read('../src/components/AgentPane.jsx').match(/<WorkSpin/g) || []).length, 2);
  assert.doesNotMatch(readFileSync(new URL('../../mobile/src/ui/AiSteps.jsx', import.meta.url), 'utf8'), /Spin/);
  const phone = ['Game', 'RoomDetails'].map((f) => readFileSync(new URL(`../../mobile/src/ui/${f}.jsx`, import.meta.url), 'utf8'));
  for (const s of phone) { assert.doesNotMatch(s, /spin sm accent/); assert.match(s, /<WorkSpin \/>/); }
  assert.match(readFileSync(new URL('../../mobile/src/ui/parts.jsx', import.meta.url), 'utf8'), /if \(accent\) return <WorkSpin size=\{small \? 'md' : 'lg'\} label=\{label\} role="status" \/>;/);
});
