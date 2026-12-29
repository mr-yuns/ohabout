// 새 작업은 창(모달) 없이 오른쪽 칸의 시작 화면으로 바로 열려요(2026-12-15 소유자 결정).
// 목록 거르기가 플랫폼이면 그 플랫폼으로, '전체'면 왼쪽 칩 줄의 첫 플랫폼으로 열어요. 플랫폼 고르기는 ⌄ 로 열 때만 펼쳐요(MA5a-03). [에이전트 연결]은 그 고르기 안에 남아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickStartPlan, readStripHidden, stripOrder, STRIP_HIDDEN_KEY } from '../src/lib/homeAi.js';
import { readKoSource } from './koSource.mjs';

const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
const css = readKoSource(new URL('../src/home.css', import.meta.url), 'utf8');

const check = {
  claude: { connected: true, available: true, login: 'ok' },
  codex: { connected: true, available: true, login: 'ok' },
  copilot: { connected: true, available: true, login: 'local' },
};

test('칩 줄의 차례: 띠에서 뺀 칩은 빼고, 숨긴 칩 기억이 깨져 있으면 빈 집합', () => {
  const chips = [{ id: 'codex' }, { id: 'copilot' }, { id: 'gemini' }];
  assert.deepEqual(stripOrder(chips, new Set(['gemini'])), ['codex', 'copilot']);
  const box = new Map([[STRIP_HIDDEN_KEY, '["codex"]']]);
  assert.deepEqual([...readStripHidden({ getItem: (k) => box.get(k) ?? null })], ['codex']);
  assert.equal(readStripHidden({ getItem: () => '{broken' }).size, 0);
});

test("'전체'면 칩 줄의 첫 플랫폼으로 엶, 플랫폼을 골라 두면 그 플랫폼을 미리 고름", () => {
  const all = quickStartPlan(check, '', ['codex', 'claude', 'copilot']);
  assert.equal(all.ai, 'codex');
  assert.equal(all.pick, true);
  const one = quickStartPlan(check, 'copilot', ['codex']);
  assert.equal(one.ai, 'copilot');
  assert.equal(one.pick, false);
});

test('Home: 새 작업 창(모달)과 그 CSS 가 없고, 모든 입구가 newChat 으로', () => {
  assert.doesNotMatch(home, /<Modal|function NewSession|NEW_FIND_AT|newAt/);
  assert.doesNotMatch(css, /\.agent-new/);
  assert.match(home, /onNew=\{newChat\} onNewMore=\{\(ai\) => newChat\(null, ai, \{ pick: true \}\)\}/);
  assert.match(home, /homeNewRef\.current = \(\) => \{ void newChat\(\); \};/);
});

test('시작 화면: pickAi 가 오면 플랫폼 고르기를 펼치고, 그 안에 터미널 묶음·[에이전트 연결]이 있음', () => {
  // 플랫폼은 입력칸 칩이 여는 칸의 왼쪽 칸(AiChat.jsx AiMeter 의 platform): pickAi 번호표가 오면 칸을 펼쳐요
  assert.match(home, /openNow: pickAi,\n\s*onOpened: \(\) => \{ pickOpen\.current = true; onPickAiUsed\?\.\(\); \},/);
  assert.doesNotMatch(home, /setAiChip|setAiMenu/); // 폴더 칩(ai-start-chip)만 입력칸 위에 남아요
  assert.match(home, /pickAi=\{aiPick\?\.key === tab\.id \? aiPick\.n : 0\} onPickAiUsed=\{\(\) => setAiPick\(null\)\}/);
  const menu = home.slice(home.indexOf('const platform = startPage ? {'), home.indexOf("} : { key: `solo:${skey}`"));
  assert.match(menu, /group: '터미널로 열기'/);
  assert.match(menu, /onClick=\{\(\) => \{ close\(\); onSettings\(\); \}\}>에이전트 연결<\/MenuItem>/);
  assert.match(readKoSource(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8'), /if \(platform\?\.openNow && modelBtn\.current\) \{ openPanel\(modelBtn\.current\); platform\.onOpened\?\.\(\); \}/);
});
