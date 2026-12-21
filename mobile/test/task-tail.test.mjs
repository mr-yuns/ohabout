// 에이전트 작업 목록 꼬리(단계 C G2): 내 차례면 '승인 기다림'·'답 기다림'(주의 색), 진행 중이면 스피너 옆 지난 시간, 목록 위 기다림 띠는 개수만.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
async function screens(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}

test('작업 줄 꼬리: 기다림 꼬리표(승인·답), 진행 중 지난 시간, 시작 시각을 모르면 스피너만', async () => {
  await screens(async (load) => {
    const { setLocale } = await load('@core/i18n/index.mjs');
    setLocale('ko');
    const { TaskList } = await load('/src/ui/HomeAi.jsx');
    const now = Date.now();
    const rows = [
      { key: 'solo:claude:a', ai: 'claude', name: '승인 줄', at: now - 1000, busy: true, busyAt: now - 5 * 60e3 },
      { key: 'solo:codex:b', ai: 'codex', name: '질문 줄', at: now - 2000 },
      { key: 'solo:claude:c', ai: 'claude', name: '도는 줄', at: now - 3000, busy: true, busyAt: now - 65 * 60e3 },
      { key: 'solo:claude:d', ai: 'claude', name: '옛 Mac 줄', at: now - 4000, busy: true },
    ];
    const waiting = new Map([['solo:claude:a', 'approval'], ['solo:codex:b', 'question']]);
    const html = renderToStaticMarkup(React.createElement(TaskList, { rows, onOpen() {}, waiting, now }));
    assert.match(html, /<span class="task-tail wait">승인 기다림<\/span>/);
    assert.match(html, /<span class="task-tail wait">답 기다림<\/span>/);
    assert.match(html, /class="task-tail busy"><i class="spin md work"[^>]*>(<b style="[^"]+"><\/b>){6}<\/i>1시간 5분<\/span>/);
    assert.match(html, /aria-label="승인 줄[^"]*승인 기다림/);
    assert.match(html, /aria-label="도는 줄[^"]*진행 중 1시간 5분/);
    assert.doesNotMatch(html, /aria-label="승인 줄[^"]*5분/, '기다림이 진행 중보다 먼저');
    assert.equal([...html.matchAll(/class="spin md work"/g)].length, 2, '진행 중 두 줄(시간을 아는 줄·모르는 줄)에 일하는 중 O 고리');
  });
});

test('기다림 띠: 개수만 말하고, 누르면 기다리는 작업만 모으는 단추(펼침 상태), 모은 묶음에는 [모두 보기]', async () => {
  await screens(async (load) => {
    const { setLocale } = await load('@core/i18n/index.mjs');
    setLocale('ko');
    const { WaitBand } = await load('/src/ui/HomeAi.jsx');
    const closed = renderToStaticMarkup(React.createElement(WaitBand, { n: 3, open: false, onToggle() {} }));
    assert.match(closed, /class="ap-strip inline wait-band" aria-expanded="false"/);
    assert.match(closed, />작업 3개가 기다려요</);
    assert.doesNotMatch(closed, /‘/, '첫 요청 제목은 넣지 않음(개수만)');
    assert.match(renderToStaticMarkup(React.createElement(WaitBand, { n: 1, open: true, onToggle() {} })), /class="ap-strip inline wait-band open" aria-expanded="true"/);
  });
  const { default: en } = await import('@core/i18n/en/mobile.mjs');
  assert.equal(en.aiHome.waitBand({ n: 1 }), '1 task is waiting for you');
  assert.equal(en.aiHome.waitBand({ n: 3 }), '3 tasks are waiting for you');
  const home = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(home, /waitingSessions\(taskApprovals\.map\(\(a\) => \(\{ \.\.\.a, roomId: a\.scope\?\.kind === 'solo' \? a\.scope\.key : null \}\)\)\)/);
  assert.match(home, /\{t\('mobile\.aiHome\.showAll'\)\}/);
  assert.match(home, /<TaskList rows=\{visibleRows\}[^>]*waiting=\{waiting\}/);
});
