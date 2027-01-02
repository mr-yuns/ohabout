// 폰 봇 화면의 "한 일"(agent-parity WP4b): 실행 Mac 의 기록 첫 쪽에 실려 온 조각(turn)을 에이전트 답과 같은 부품(TurnParts)으로 그려요(Mac 봇 대화 RunSteps 와 같음).
//   · 한 일은 한 줄로 접히고 답 글은 접지 않아요. 도구 그림은 그 줄 끝에 작게.
//   · 펼친 단계의 나머지는 svcBots.runPart 로(info.svcRunParts 를 주는 Mac 에서만), 60단계를 넘은 실행은 [전체 보기]로 svcBots.runTurn.
//   · 옛 Mac(turn 없음)은 예전처럼 걸음("한 일 N개")만.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { SvcBotChat, forgetSvcBots } = await load('ui/SvcBots.jsx');
const { forgetSteps } = await load('ui/stepData.js');
const BOT = { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', platform: 'claude', places: 0, live: [], last: null };
const at = (min) => new Date(Date.parse('2026-12-24T03:00:00Z') + min * 60e3).toISOString();
const run = (id, o = {}) => ({ id, kind: 'chat', state: 'done', createdAt: at(id), startedAt: at(id), endedAt: at(id + 0.5), summary: { text: `답 ${id}`, ask: `글 ${id}` }, ...o });
const PIC = `${'a'.repeat(64)}.png`;
const TURN = { parts: [
  { id: 'p1', kind: 'text', text: '시험을 돌려 볼게요' },
  { id: 'p2', kind: 'tool', tool: 'Bash', label: '명령', target: 'npm test', group: 'command', status: 'done', input: 'npm test', output: '통과 12' },
  { id: 'p3', kind: 'tool', tool: 'Read', label: '읽기', target: 'a.js', group: 'read', status: 'done', more: true },
  { id: 'p4', kind: 'tool', tool: 'Screenshot', label: '화면 찍기', target: '', group: 'browser', status: 'done', images: [PIC] },
] };

function bench({ turn = TURN, info = { svcRetry: true, svcRunParts: true } } = {}) {
  const calls = [];
  const remote = {
    mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {}, info: async () => info,
    ai: { image: async () => ({ src: 'data:image/png;base64,AAAA' }) },
    svcBots: {
      newId: () => 'n1',
      open: async () => ({ bot: BOT, runs: [run(1)], active: [], triggers: [], more: false }),
      runLog: async (botId, runId, o) => { calls.push(['runLog', botId, runId, !!o?.text]); return { stepCodes: ['@work'], ...(turn ? { turn } : {}) }; },
      runPart: async (...a) => { calls.push(['runPart', ...a]); return { kind: 'tool', input: '{"path":"/r/a.js"}', output: 'a.js 내용 한 줄' }; },
      runTurn: async (...a) => { calls.push(['runTurn', ...a]); return null; },
    },
  };
  return { calls, room: quietRoom({ remote, serverUrl: 'https://a.example', user: { id: 7 } }) };
}

const FOLD = '명령 1개 실행, 파일 1개 읽음, 브라우저 1번 사용함';
const open = async (t, b) => {
  forgetSvcBots(); forgetSteps(); // 앞 시험이 같은 실행 번호의 기록·조각을 받아 두었어요
  const page = await phone(t);
  await page.open(SvcBotChat, { room: b.room, botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  return page;
};
// 접은 줄을 펼쳐요(펼침은 이 앱을 켜 둔 동안 기억해서, 앞 시험이 펼쳐 둔 채일 수 있어요)
const expand = async (page) => { if (!page.button(/a\.js/)) await page.press(FOLD); assert.ok(page.button(/a\.js/), '펼치면 단계마다 한 줄'); };

test('한 일: 글은 그대로, 일은 한 줄로 접히고 그림은 그 줄 끝에 작게. 답 글은 접지 않고 그 아래에', async (t) => {
  const b = bench();
  const page = await open(t, b);
  const text = page.text();
  assert.ok(text.includes('시험을 돌려 볼게요') && text.includes(FOLD) && text.includes('답 1'));
  assert.ok(text.indexOf(FOLD) < text.indexOf('답 1'), '한 일 다음에 답(에이전트 답과 같은 차례)');
  assert.equal(page.all('.ai-images.on-line').length, 1, '도구 그림은 접은 줄 끝에');
  assert.equal(page.button(/a\.js/), null, '처음에는 접혀 있어요');
  assert.deepEqual(b.calls, [['runLog', 1, 1, false]], '기록 첫 쪽 한 번으로 한 일까지 받아요');
  await expand(page);
  assert.ok(page.button(/npm test/));
});

test('펼친 단계의 나머지는 svcBots.runPart 로 받아요(입력·결과)', async (t) => {
  const b = bench();
  const page = await open(t, b);
  await expand(page);
  await page.press(/a\.js/);
  await page.settle();
  assert.equal(page.all('.work-sheet').length, 1, '에이전트 대화와 같은 한 일 판(WorkSheet)');
  assert.deepEqual(b.calls.filter((c) => c[0] === 'runPart'), [['runPart', 1, 1, 'p3', {}]]);
  assert.ok(page.text().includes('a.js 내용 한 줄'), page.text());
});

test('나머지를 모르는 옛 Mac(info.svcRunParts 없음)에는 묻지 않아요', async (t) => {
  const b = bench({ info: { svcRetry: true } });
  const page = await open(t, b);
  await expand(page);
  await page.press(/a\.js/);
  await page.settle();
  assert.equal(page.all('.work-sheet').length, 1, '누르면 한 일 판은 열려요');
  assert.deepEqual(b.calls.filter((c) => c[0] === 'runPart'), [], '나머지는 묻지 않아요');
});

test('한 일을 싣지 않는 옛 Mac·옛 기록은 예전처럼 걸음만(한 일 줄 없음)', async (t) => {
  const b = bench({ turn: null });
  const page = await open(t, b);
  assert.ok(!page.text().includes(FOLD));
  assert.ok(page.text().includes('답 1'));
});

test('60단계를 넘어 뺀 실행은 [전체 보기]로 모든 한 일을 받아요', async (t) => {
  const b = bench({ turn: { ...TURN, partsDropped: 12, counts: { commands: 12 } } });
  const page = await open(t, b);
  await page.press('전체 보기');
  assert.deepEqual(b.calls.filter((c) => c[0] === 'runTurn'), [['runTurn', 1, 1]]);
});
