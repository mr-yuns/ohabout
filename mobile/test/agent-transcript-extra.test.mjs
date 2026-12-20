// 에이전트 기록 표시 보강(Codex 앱 표시·Claude Code ! 명령)이 폰에서도 Mac 과 같은지: 진행 조각 고쳐 쓰기, 셸 줄, 예약 실행 표시
// 견본 글은 모두 지어낸 것입니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StreamView } from '../src/bridge/remote.js';
import { AiLive } from '../../app/electron/aiLive.mjs';
import { slimChange, slimEntry } from '../../app/electron/remoteAi.mjs';
import { applyLive, emptyLive } from '../../app/src/lib/aiParts.js';
import { claudeHistory } from '../../app/electron/soloSessions.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
let vite;
let parts;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  parts = await vite.ssrLoadModule('/src/ui/AiParts.jsx');
});
test.after(() => vite?.close());

const manual = () => {
  const q = new Map();
  let n = 0;
  return { set: (fn) => { q.set(++n, fn); return n; }, clear: (id) => q.delete(id), run() { const fns = [...q.values()]; q.clear(); fns.forEach((f) => f()); } };
};

test('진행 조각을 앞부분부터 고쳐 써도(Codex 지시 줄을 걷어 냄) Mac·폰 화면이 Mac 의 조각과 같아요', () => {
  const sent = [];
  const timers = manual();
  const live = new AiLive({ emit: (_room, p) => sent.push(p), timers, now: () => 1 });
  live.begin('r', 's1', { kind: 'chat' });
  // 받는 중에 보인 글이 다음 조각에서 줄어들거나 앞부분이 바뀌는 흐름(빈 줄 접기·끝 공백 정리 포함)
  const steps = ['A\n', 'A\n:', 'A\n\n\n', 'A\n\nHello there', 'A  ', 'A\n\n본문', 'A\n\n본문 이어서'];
  let mac = emptyLive();
  const phone = new StreamView();
  for (const text of steps) {
    live.change('r', 's1', { id: 't1', kind: 'text', text });
    timers.run();
    for (const p of sent.splice(0)) {
      mac = applyLive(mac, p).state;
      const items = p.changes ? [{ ...p, changes: p.changes.map((c) => slimChange(c)).filter(Boolean) }] : [p];
      assert.equal(phone.apply(items), 'ok');
    }
    assert.equal(mac.parts.find((x) => x.id === 't1').text, text);
    assert.equal(phone.parts.find((x) => x.id === 't1').text, text);
  }
});

test('폰: Claude Code 의 ! 명령 기록이 Mac 처럼 명령·출력 줄로 보이고, 태그는 보이지 않아요', () => {
  const lines = [
    { type: 'user', uuid: 'u1', timestamp: '2026-01-03T00:00:00Z', message: { role: 'user', content: '<bash-input>ls docs</bash-input>' } },
    { type: 'user', uuid: 'u2', timestamp: '2026-01-03T00:00:01Z', message: { role: 'user', content: '<bash-stdout>guide.md\nplan.md</bash-stdout><bash-stderr></bash-stderr>' } },
  ];
  const out = claudeHistory(lines);
  assert.deepEqual(out.map((e) => e.type), ['shell']);
  const e = slimEntry(out[0]);
  assert.equal(e.command, 'ls docs');
  assert.equal(e.output, 'guide.md\nplan.md');
  const html = renderToStaticMarkup(React.createElement(parts.AiEntry, { e, ai: 'claude', me: null }));
  assert.match(html, /ai-shell-cmd/);
  assert.match(html, /ls docs/);
  assert.match(html, /guide\.md/);
  assert.doesNotMatch(html, /bash-input|bash-stdout/);
});

test('폰: 내 말 표시 줄은 "진행 중에 보냄"·"예약 실행이 보냄"을 함께 붙이고, 알릴 내용 없는 예약 실행 답은 폰 언어로', () => {
  const me = renderToStaticMarkup(React.createElement(parts.AiEntry, { e: { id: 'm1', type: 'me', text: '지시', steered: true, scheduled: true }, ai: 'codex', me: null }));
  assert.match(me, /진행 중에 보냄 · 예약 실행이 보냄/);
  const quiet = renderToStaticMarkup(React.createElement(parts.AiEntry, { e: { id: 'a1', type: 'ai', text: 'The scheduled run finished with nothing to report.', quiet: true }, ai: 'codex', me: null }));
  assert.match(quiet, /예약 실행이 알릴 내용 없이 끝났어요/);
});

test('폰: 명령 없이 출력만 온 셸 줄은 빈 "!" 말풍선 없이 출력 상자만, 끝난 줄은 왼쪽(Mac 과 같음)', () => {
  const html = renderToStaticMarkup(React.createElement(parts.AiEntry, { e: { id: 's1', type: 'shell', command: '', output: 'hello' }, ai: 'claude', me: null }));
  assert.doesNotMatch(html, /ai-shell-cmd/);
  assert.match(html, /ai-shell-out[^>]*>hello</);
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /\.ai-row\.ai-shell \.ai-meta \{ align-self: flex-start; \}/);
});
