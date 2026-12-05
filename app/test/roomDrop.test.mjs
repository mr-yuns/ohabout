// 삭제된 방의 내 AI 작업 정리(조정부 dropRoom): 그 방에서 도는 작업을 멈추고 줄 선 일을 버리며, 다른 방의 작업과 줄은 그대로 둡니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { AiLive } from '../electron/aiLive.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

function startOrch() {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false });
  const disk = fakeDisk({});
  const logs = []; // [방, 줄]
  const store = disk.store;
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5,
    deps: { store, logs: { readLog: () => [], appendLog: (roomId, entry) => { logs.push([roomId, entry.type, entry.text]); return { id: 'x', ...entry }; }, updateLog: () => null }, runners: {} },
  });
  orch.setUser(me);
  return { orch, logs, store };
}
// 멈춤 신호가 오면 끝나는 작업
const untilAborted = (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('멈춤')), { once: true }));

test('삭제와 참여 해제는 해당 채널의 열린 Claude 세션만 각각의 사유로 닫는다', async () => {
  const { orch } = startOrch(), closed = [];
  orch.claudeLive.close = (scope, reason) => closed.push([scope, reason]);
  await orch.dropRoom(7);
  await orch.revokeRoomAccess(8);
  await orch.revokeRoomAccess(8);
  assert.deepEqual(closed, [[7,'drop'], [8,'access']]);
  orch.restoreRoomAccess(7);
  orch.restoreRoomAccess(8);
  assert.equal(orch.roomUnavailable(7), true);
  assert.equal(orch.roomUnavailable(8), false);
  orch.stop();
});

test('조사 자리가 날 때까지 기다리던 질문은 빠른 재초대 뒤에도 시작하지 않고 새 요청만 시작한다', async () => {
  const { orch } = startOrch();
  orch.slots.getMax = () => 1;
  let release;
  const occupied = orch.slots.run(() => new Promise(done => { release = done; }));
  const ran = [];
  orch.runAnswer = async (_room, _question, opts) => ran.push(opts.label);
  const old = orch.enqueueAnswer(7, 17, {label:'이전 참여의 요청'});
  assert.ok(orch.workRoomIds().has(7));
  await orch.onEvent(7, 'member.changed', {left: me.id});
  await orch.onEvent(7, 'member.changed', {member:{userId:me.id,ai:'claude'}});
  const fresh = orch.enqueueAnswer(7, 17, {label:'다시 참여한 후 요청'});
  release();
  await Promise.all([occupied, old, fresh]);
  assert.deepEqual(ran, ['다시 참여한 후 요청']);
  orch.stop();
});

test('이전 참여 중 조회한 주간 메시지와 단계 설정은 재초대된 채널에서 AI 실행을 시작하지 않는다', async () => {
  for (const kind of ['weekly','plan']) {
    const { orch, logs } = startOrch();
    const snapshot = await orch.conn.api('GET', '/api/rooms/1');
    let finish;
    orch.conn.api = async () => new Promise(done => { finish = done; });
    const request = kind === 'weekly' ? orch.weekly(1) : orch.flow.plan(1);
    await until(() => !!finish);
    await orch.revokeRoomAccess(1);
    orch.restoreRoomAccess(1);
    finish(snapshot);
    await assert.rejects(request, /바뀌어|바뀌었/);
    assert.ok(!orch.workRoomIds().has(1));
    assert.deepEqual(logs, []);
    orch.stop();
  }
});

test('삭제된 방: 도는 작업을 멈추고 줄 선 일을 버림(멈췄다는 기록도 남기지 않음). 다른 방의 작업과 줄은 그대로', async () => {
  const { orch, logs } = startOrch();
  const ran = [];
  let releaseOther;
  // 지울 방(7): 도는 작업 하나 + 줄 선 일 둘(하나는 멈춘 뒤 [보내기]를 기다리는 내 요청)
  orch.enqueue(7, '도는 작업', (signal) => { ran.push('7-running'); return untilAborted(signal); });
  orch.enqueue(7, '줄 선 질문 조사', async () => { ran.push('7-queued'); }, { questionId: 3 });
  const held = orch.enqueue(7, '줄 선 내 요청', async () => { ran.push('7-held'); }, { private: true, queued: { kind: 'chat', text: '이어서 물어볼 것' } });
  // 남길 방(8): 도는 작업 하나 + 줄 선 일 하나
  orch.enqueue(8, '다른 방의 작업', async () => { ran.push('8-running'); await new Promise((r) => { releaseOther = r; }); });
  const otherQueued = orch.enqueue(8, '다른 방의 줄 선 일', async () => { ran.push('8-queued'); return '끝'; });
  await until(() => ran.includes('7-running') && ran.includes('8-running'));
  orch.cancel(7); // 내 요청은 멈춘 뒤 [보내기]를 기다리는 상태로(held)
  await until(() => logs.some(([room, type]) => room === 7 && type === 'error')); // 사람이 멈춘 것은 기록에 남음
  logs.length = 0;
  orch.enqueue(7, '다시 도는 작업', (signal) => { ran.push('7-again'); return untilAborted(signal); });
  await until(() => ran.includes('7-again'));
  assert.equal(orch.live.queue(7).length, 1); // 멈춰 둔 내 요청이 줄에 보임
  orch.roomAi.set(7, 'claude');
  orch.roomAi.set(8, 'claude');
  orch.titles.set(7, '지울 방');

  const settled = orch.dropRoom(7);
  await settled;
  assert.equal(await held, undefined);
  assert.deepEqual(ran.filter((x) => x.startsWith('7-')), ['7-running', '7-queued', '7-again'].filter((x) => ran.includes(x)));
  assert.ok(!ran.includes('7-held')); // 줄 서 있던 내 요청은 시작하지 않음
  assert.deepEqual(logs.filter(([room]) => room === 7), []); // 삭제로 멈춘 작업은 "멈췄어요" 줄을 남기지 않음
  assert.deepEqual([orch.activity(7), orch.live.queue(7), orch.live.snapshot(7).live], [null, [], null]);
  assert.deepEqual([orch.roomAi.has(7), orch.titles.has(7), orch.jobs.has(7), orch.waiting.has(7)], [false, false, false, false]);
  // 삭제된 방에는 새 일을 세워도 시작하지 않음(뒤늦게 온 질문 조사 등)
  assert.equal(await orch.enqueue(7, '늦게 온 일', async () => { ran.push('7-late'); }), undefined);
  assert.equal(await orch.enqueueAnswer(7, 9, { label: '질문을 조사하고 있어요' }), undefined);
  assert.ok(!ran.includes('7-late'));
  // 다른 방: 도는 작업은 그대로 돌고, 줄 선 일도 차례가 오면 돎
  assert.equal(orch.activity(8)?.label, '다른 방의 작업');
  assert.equal(orch.roomAi.get(8), 'claude');
  assert.equal(orch.live.queue(8).length, 1);
  releaseOther();
  assert.equal(await otherQueued, '끝');
  assert.deepEqual(ran.filter((x) => x.startsWith('8-')), ['8-running', '8-queued']);
  orch.stop();
});

test('삭제된 방: 작업 흐름의 예약과 기억을 지우고 다시 확인하지 않음', async () => {
  const { orch } = startOrch();
  const flow = orch.flow;
  flow.titles.set(7, '지울 방');
  flow.titles.set(8, '남길 방');
  flow.shown.set(7, 'x');
  flow.asking.add('7:s#1:a');
  flow.asking.add('8:s#1:a');
  flow.asking.add('77:s#1:a'); // 번호가 7로 시작하는 다른 방
  flow.joining.add('7:s#1');
  flow.plain.add(7);
  flow.resumeAt(7, Date.now() + 60e3);
  flow.resumeAt(8, Date.now() + 60e3);
  orch.dropRoom(7);
  assert.deepEqual([flow.titles.has(7), flow.shown.has(7), flow.pauses.has(7), flow.plain.has(7), flow.joining.size], [false, false, false, false, 0]);
  assert.deepEqual([...flow.asking].sort(), ['77:s#1:a', '8:s#1:a']);
  assert.deepEqual([flow.titles.get(8), flow.pauses.has(8)], ['남길 방', true]);
  flow.schedule(7);
  assert.equal(flow.timers.has(7), false); // 삭제된 방은 다시 확인하지 않음
  orch.stop();
});

test('참여가 해제된 방은 실행과 대기만 멈추고 로컬 기록을 보존하며 재참여 후 다시 실행한다', async () => {
  const { orch, logs } = startOrch();
  const ran = [];
  let release;
  const running = orch.enqueue(9, '개인 작업', signal => {
    ran.push('run');
    return new Promise((resolve, reject) => {
      release = resolve;
      signal.addEventListener('abort', () => reject(new Error('접근 해제')), { once: true });
    });
  });
  const queued = orch.enqueue(9, '대기 작업', async () => { ran.push('queued'); });
  await until(() => ran.includes('run'));
  orch.logs.appendLog(9, { type: 'me', text: '보존할 기록' });
  const stopped = orch.revokeRoomAccess(9);
  release?.();
  await Promise.allSettled([running, queued, stopped]);
  assert.ok(!ran.includes('queued'));
  assert.ok(logs.some(([room, , text]) => room === 9 && text === '보존할 기록'));
  orch.restoreRoomAccess(9);
  const next = orch.enqueue(9, '재참여 후 작업', async () => { ran.push('rejoined'); });
  await next;
  assert.ok(ran.includes('rejoined'));
});

test('진행 표시: 방 하나만 지움', () => {
  const sent = [];
  const live = new AiLive({ emit: (roomId, payload) => sent.push([roomId, Object.keys(payload).join()]), delay: 0 });
  live.begin(7, 'a');
  live.begin(8, 'b');
  live.setQueue(7, [{ id: 'q', kind: 'chat' }]);
  live.setQueue(8, [{ id: 'r', kind: 'chat' }]);
  live.drop(7);
  assert.deepEqual([live.snapshot(7), live.snapshot(8).live.streamId, live.queue(8).length], [{ live: null, queue: [], extra: {} }, 'b', 1]);
  live.drop(7); // 두 번 불러도 그대로
  assert.equal(live.queue(8).length, 1);
});
