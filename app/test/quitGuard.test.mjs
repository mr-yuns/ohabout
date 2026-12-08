// 앱을 끄거나 업데이트하기 전: 진행 중인 일 요약(busyRooms), 그때의 일만 기다리기(whenIdle), 기록을 남기며 멈추기(stopForQuit), 확인 창 글
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { busyQuitText } from '../electron/dialogText.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

function startOrch(runner) {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({});
  const logs = [];
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} } } });
  orch.on('log', (roomId, e) => logs.push(e));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, logs };
}
const gated = () => { let open; const gate = new Promise((r) => { open = r; }); return { gate, open }; };

test('진행 중인 일 요약: 일이 없으면 빈 목록, 도는 일과 줄 선 요청을 방마다 셈', async () => {
  const g = gated();
  const { orch } = startOrch(async () => { await g.gate; return { text: '답', sessionId: 'S1', blocked: [] }; });
  assert.deepEqual(orch.busyRooms(), []);
  orch.chat(1, '첫 일');
  await until(() => orch.running.has(1), '일하는 중');
  orch.chat(1, '둘째 일');
  await until(() => orch.busyRooms()[0]?.queued === 1, '줄 섬');
  const [room] = orch.busyRooms();
  assert.equal(room.title, '주문 취소 개선');
  // 진행 줄 옆 짧은 글은 '~하는 중'(원칙 8절, 최종 디자인 검토 G4): "내 요청을 처리하고 있어요" → "처리하는 중"
  assert.equal(room.running, '처리하는 중');
  assert.equal(room.jobs.length, 2);
  g.open();
  await until(() => orch.busyRooms().length === 0, '모두 끝남');
});

test('끝나면 끄기: 그때 진행 중이던 일만 기다리고, 그 뒤에 시작한 일은 기다리지 않음', async () => {
  const first = gated();
  const later = gated();
  let n = 0;
  const { orch } = startOrch(async () => { n += 1; await (n === 1 ? first.gate : later.gate); return { text: '답', sessionId: 'S1', blocked: [] }; });
  orch.chat(1, '첫 일');
  await until(() => orch.running.has(1), '일하는 중');
  const busy = orch.busyRooms();
  let done = false;
  const waiting = orch.whenIdle(busy, { poll: 5 }).then(() => { done = true; });
  orch.chat(1, '나중에 보낸 일'); // 확인 창을 본 뒤에 들어온 일
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(done, false, '첫 일이 끝나기 전에는 기다림');
  first.open();
  await waiting; // 나중에 보낸 일이 도는 중이어도 끝남
  assert.equal(orch.running.has(1), true);
  later.open();
  await until(() => !orch.running.has(1), '끝남');
});

test('멈추고 끄기: 도는 일은 앱을 끄면서 멈췄다고 기록에 남기고, 줄 선 요청은 시작하지 않음', async () => {
  const calls = [];
  const { orch, logs } = startOrch((args) => {
    calls.push(args.prompt);
    return new Promise((_, reject) => args.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  });
  orch.chat(1, '첫 일');
  await until(() => calls.length === 1, 'AI 가 일하는 중');
  orch.chat(1, '줄 선 일');
  await until(() => orch.busyRooms()[0]?.queued === 1, '줄 섬');
  await orch.stopForQuit(2000);
  assert.equal(calls.length, 1, '줄 선 요청은 돌지 않음');
  const stopped = logs.find((e) => e.type === 'error');
  assert.equal(stopped.stopped, true);
  assert.match(stopped.text, /앱을 끄면서 작업을 멈췄어요/);
  assert.deepEqual(orch.busyRooms(), []);
});

test('확인 창 글: 방마다 하는 일·고친 파일·줄 선 요청과 세 단추', () => {
  const t = busyQuitText([{ title: '주문 취소 개선', running: '내 요청을 처리하고 있어요', edits: 2, queued: 1 }, { title: '결제', running: '', edits: 0, queued: 3 }], 'update');
  assert.equal(t.message, '봇·작업 공간이 2곳에서 일하는 중이에요. 업데이트할까요?');
  assert.match(t.detail, /• 주문 취소 개선: 내 요청을 처리하고 있어요 · 고친 파일 2개 · 대기 중인 요청 1개/);
  assert.match(t.detail, /• 결제: 대기 중인 요청 3개/);
  assert.deepEqual(t.buttons, ['끝나면 업데이트', '멈추고 업데이트', '취소']);
  assert.equal(busyQuitText(Array.from({ length: 8 }, (_, i) => ({ title: `방${i}`, running: 'x', edits: 0, queued: 0 })), 'quit').detail.split('\n').filter((l) => l.startsWith('•')).length, 7);
});

test('끄기 전 확인이 연결돼 있음: before-quit 은 먼저 묻고 정리한 뒤 다시 끄고, 업데이트는 시작 전에 묻고 끌 때 다시 묻지 않음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const quit = main.slice(main.indexOf("app.on('before-quit'"));
  assert.match(quit, /if \(!quitReady\) \{\s*event\.preventDefault\(\);[\s\S]*confirmQuit\(\)[\s\S]*stopForQuit\(\)[\s\S]*quitReady = true;\s*quitAgain\(\);/);
  const install = main.slice(main.indexOf("handle('update:install'"), main.indexOf("handle('update:install'") + 1500);
  assert.ok(install.indexOf("askBusy('update')") < install.indexOf("setUpdateState({ stage: 'prepare' })"));
  assert.match(main, /quitDecided = true; \/\/ 업데이트하겠다고 이미 답했으니/);
});

test('멈추고 끄기 뒤에는 자리가 비어도 새 일을 시작하지 않고, 끄기를 그만두면 다시 받음', async () => {
  const calls = [];
  const { orch } = startOrch(async (args) => { calls.push(args.prompt); return { text: '답', sessionId: 'S1', blocked: [] }; });
  await orch.stopForQuit(500);
  orch.chat(1, '끄는 중에 들어온 일');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls.length, 0);
  orch.resumeAfterQuit();
  orch.chat(1, '다시 받은 일');
  await until(() => calls.length === 1, '다시 일함');
});

test('고친 파일 수는 같은 파일을 여러 번 고쳐도 한 번만 셈', async () => {
  const g = gated();
  const { orch } = startOrch(async (args) => {
    for (const id of ['d1', 'd2', 'd3']) args.onPart?.({ id, kind: 'diff', file: id === 'd3' ? 'b.js' : 'a.js', path: id === 'd3' ? '/r/b.js' : '/r/a.js', added: 1, removed: 0, diff: '+x', status: 'done', sub: false });
    await g.gate;
    return { text: '답', sessionId: 'S1', blocked: [] };
  });
  orch.chat(1, '고치기');
  await until(() => orch.busyRooms()[0]?.edits === 2, '파일 두 개');
  g.open();
  await until(() => orch.busyRooms().length === 0, '끝남');
});

test('흐름 작업: 앱을 끄면서 멈춘 할 일은 멈춤 표시·실패 수를 남기지 않아 다음에 켜면 이어서 함(사람이 멈춘 것은 그대로 멈춤)', async () => {
  const { orch } = startOrch(async () => ({ text: '답', sessionId: 'S1', blocked: [] }));
  await orch.flow.workFailed(1, { id: 7, title: '취소 API' }, { flowWhy: 'quit' });
  assert.equal(orch.flow.local(1).held?.[7], undefined);
  assert.equal(orch.flow.local(1).fails?.[7], undefined);
  await orch.flow.workFailed(1, { id: 8, title: '취소 화면' }, { flowWhy: 'user' });
  assert.equal(orch.flow.local(1).held?.[8], '@stopped'); // 까닭은 코드로 두고 화면이 보는 사람 언어로 그림(src/lib/flow.js heldText)
});
