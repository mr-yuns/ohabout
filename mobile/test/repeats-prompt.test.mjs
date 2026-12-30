// 되풀이가 멈추는 일을 폰에서 시작할 때의 물음(src/ui/RepeatsPrompt.jsx): 글·단추는 Mac 확인 창과 같고, 답이 기다리던 요청에 돌아가요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { fakePage, findAll, propsOf } from './support/dom.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));

test('되풀이 물음: 하려던 일을 제목과 단추로 말하고, 그 단추는 true, [취소]·새 물음·화면을 떠남은 false', async (t) => {
  const doc = fakePage(t);
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: RepeatsPrompt } = await server.ssrLoadModule('/src/ui/RepeatsPrompt.jsx');
  const { createRoot } = await import('react-dom/client');
  const room = { epoch: 1 };
  const box = doc.body.appendChild(doc.createElement('div'));
  const root = createRoot(box);
  await act(async () => root.render(React.createElement(RepeatsPrompt, { room })));
  const buttons = () => findAll(doc.body, (n) => n.tagName === 'BUTTON' && /\bbtn\b/.test(n.getAttribute('class') || ''));
  const press = async (label) => act(async () => { await propsOf(buttons().find((b) => b.textContent === label)).onClick({}); });
  let answer;
  const asked = async (n) => { answer = undefined; await act(async () => { room.askStopRepeats({ n, jobs: 0, what: 'start' }).then((x) => { answer = x; }); }); };
  assert.equal(buttons().length, 0);
  await asked(2);
  assert.match(doc.body.textContent, /할 일을 시작할까요\?.*되풀이 2개가 멈춰요\./s);
  assert.deepEqual(buttons().map((b) => b.textContent), ['취소', '시작']);
  assert.equal(buttons().flatMap((b) => findAll(b, (n) => n.tagName === 'SVG')).length, 0, '단추에 그림이 없음');
  await press('시작');
  assert.equal(answer, true);
  await act(async () => { room.askStopRepeats({ n: 0, jobs: 1, what: 'platform', more: { ai: 'codex' } }).then((x) => { answer = x; }); });
  assert.match(doc.body.textContent, /Codex로 바꿀까요\?.*백그라운드 작업 1개가 멈춰요\./s);
  await press('Codex로 바꾸기');
  await asked(1);
  await press('취소');
  assert.equal(answer, false);
  const first = [];
  await act(async () => { room.askStopRepeats({ n: 1, jobs: 0, what: 'chat' }).then((x) => first.push(x)); });
  await asked(1);
  assert.deepEqual([first, answer], [[false], undefined]);
  await act(async () => root.unmount());
  assert.deepEqual([answer, room.askStopRepeats], [false, undefined]);
});
