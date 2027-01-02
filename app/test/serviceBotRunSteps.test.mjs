// Mac 봇 대화·실행 기록의 "한 일"(agent-parity WP4b): 실행 기록(runs/<실행>.bin)의 조각을 에이전트 답과 같은 부품(TurnParts)으로 그려요.
//   · 한 일은 한 줄로 접히고 답 글(RunText)은 따로라 여기서 되풀이하지 않아요. 도구 그림은 그 줄 끝에 작게.
//   · 다른 Mac 이 도는 봇·조각 없는 옛 기록은 그리지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ RunSteps: 'src/components/ServiceBotRuns.jsx#RunSteps' });
const PIC = `${'a'.repeat(64)}.png`;
const PARTS = [
  { id: 'r0.t1', kind: 'text', text: '시험을 돌려 볼게요' },
  { id: 'r0.c1', kind: 'tool', tool: 'Bash', label: '명령', target: 'npm test', group: 'command', status: 'done', input: 'npm test', output: '통과 12' },
  { id: 'r0.c2', kind: 'tool', tool: 'Screenshot', label: '화면 찍기', target: '', group: 'browser', status: 'done', images: [{ ref: PIC, mime: 'image/png' }] },
  { id: 'r0.t2', kind: 'text', text: '답 글이에요' },
];
const BOT = { id: 3, thisMac: true };
const R = { id: 101, summary: { text: '답 글이에요' } };

test('한 일: 글은 그대로, 일은 한 줄로 접히고 답 글은 되풀이하지 않아요', async (t) => {
  const calls = [];
  const s = await mac(t, mods, { room: { svcBotRunLog: async (...a) => { calls.push(a); return { parts: PARTS, steps: [] }; }, aiImage: async () => ({ src: 'data:image/png;base64,AAAA' }) } });
  await s.open(mods.RunSteps, { bot: BOT, r: R, onToast() {} });
  await s.settle?.();
  const text = s.text();
  assert.deepEqual(calls, [[3, 101]], '이 Mac 의 실행 기록을 한 번 읽어요');
  assert.ok(text.includes('시험을 돌려 볼게요'), text);
  assert.ok(!text.includes('답 글이에요'), '답 글은 RunText 가 보여요');
  assert.ok(s.all('.svc-run-steps').length === 1);
  assert.equal(s.button(/npm test/), null, '처음에는 접혀 있어요');
  assert.ok(text.includes('명령 1개 실행, 브라우저 1번 사용함'), '일은 한 줄로 접혀요');
  assert.equal(s.all('.part-images.on-line').length, 1, '도구 그림은 접은 줄 끝에 작게');
  await s.press('명령 1개 실행, 브라우저 1번 사용함');
  assert.ok(s.button(/npm test/) || s.text().includes('npm test'), '누르면 펼쳐져요');
});

test('부른 쪽이 준 기록(log)은 다시 읽지 않고, 다른 Mac 이 도는 봇·조각 없는 기록은 그리지 않아요', async (t) => {
  const calls = [];
  const s = await mac(t, mods, { room: { svcBotRunLog: async (...a) => { calls.push(a); return { parts: PARTS }; } } });
  await s.open(mods.RunSteps, { bot: BOT, r: R, log: { steps: [] }, onToast() {} });
  assert.equal(s.all('.svc-run-steps').length, 0);
  await s.open(mods.RunSteps, { bot: { id: 3, thisMac: false }, r: R, onToast() {} });
  assert.equal(s.all('.svc-run-steps').length, 0);
  await s.open(mods.RunSteps, { bot: BOT, r: R, log: null, onToast() {} });
  assert.equal(s.all('.svc-run-steps').length, 0);
  assert.deepEqual(calls, []);
});
