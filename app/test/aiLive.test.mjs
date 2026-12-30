// 방마다 지금 쓰는 중인 내 AI 진행의 보관(aiLive.mjs)과 50ms 묶음, 조정부의 대기열·승인 칸의 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AiLive } from '../electron/aiLive.mjs';
import { FakeServer, fakeDisk, until, sleep } from './support/flowHarness.mjs';
import { applyLive, emptyLive, fromSnapshot } from '../src/lib/aiParts.js';
import { liveView } from '../electron/remoteAi.mjs';

// 손으로 돌리는 타이머: run() 하면 걸어 둔 것을 실행합니다.
function fakeTimers() {
  const q = new Map();
  let n = 0;
  return { set: (fn) => { q.set(++n, fn); return n; }, clear: (id) => q.delete(id), run() { const fns = [...q.values()]; q.clear(); fns.forEach((f) => f()); }, size: () => q.size };
}

test('진행 보관: 바뀐 조각을 묶어 한 번에 보내고, 글은 늘어난 뒷부분만 보냄', () => {
  const sent = [];
  const timers = fakeTimers();
  const live = new AiLive({ emit: (roomId, p) => sent.push([roomId, p]), timers, now: () => 5 });
  live.begin(1, 's1', { kind: 'chat' });
  assert.deepEqual(sent.pop(), [1, { streamId: 's1', seq: 1, begin: true, kind: 'chat', startedAt: 5 }]);
  live.change(1, 's1', { id: 't1', kind: 'text', text: '안' });
  live.change(1, 's1', { id: 't1', kind: 'text', text: '안녕' });
  live.change(1, 's1', { id: 'u1', kind: 'tool', status: 'running' });
  live.change(1, 'other', { id: 'x', kind: 'text', text: '다른 진행' }); // 지금 진행이 아니면 버림
  assert.equal(sent.length, 0); // 아직 묶는 중
  assert.equal(timers.size(), 1); // 타이머는 하나만
  timers.run();
  assert.deepEqual(sent.pop()[1], { streamId: 's1', seq: 2, changes: [{ id: 't1', part: { id: 't1', kind: 'text', text: '안녕' } }, { id: 'u1', part: { id: 'u1', kind: 'tool', status: 'running' } }] });
  live.change(1, 's1', { id: 't1', kind: 'text', text: '안녕하세요' });
  live.patch(1, 's1', 'u1', { status: 'done' });
  timers.run();
  assert.deepEqual(sent.pop()[1].changes, [{ id: 't1', part: { id: 't1', kind: 'text' }, from: 2, add: '하세요' }, { id: 'u1', part: { id: 'u1', kind: 'tool', status: 'done' } }]);
  // 화면이 나중에 와도 지금까지를 그대로 받아 감
  assert.deepEqual(live.snapshot(1).live.parts.map((p) => p.id), ['t1', 'u1']);
  assert.equal(live.snapshot(2).live, null);
  live.change(1, 's1', { id: 't2', kind: 'text', text: '끝' });
  live.end(1); // 묶어 둔 것은 보내지 않고 끝을 알림(기록이 먼저 감)
  assert.deepEqual(sent.pop()[1], { streamId: 's1', seq: 4, end: true });
  assert.equal(timers.size(), 0);
  assert.deepEqual(live.parts(1), []);
});

test('진행 보관: 여러 범위가 함께 흘러도 묶는 시계는 하나라 같은 순간에 보냄(화면이 한 장면에 그리게)', () => {
  const sent = [];
  const timers = fakeTimers();
  const live = new AiLive({ emit: (roomId, p) => sent.push([roomId, p]), timers, now: () => 5 });
  live.begin('a', 'sa');
  live.begin('b', 'sb');
  sent.length = 0;
  live.change('a', 'sa', { id: 't', kind: 'text', text: '가' });
  live.change('b', 'sb', { id: 't', kind: 'text', text: '나' });
  assert.equal(timers.size(), 1);
  timers.run();
  assert.deepEqual(sent.map(([r]) => r), ['a', 'b']);
  // 한 범위만 먼저 보내도(승인 요청 앞) 다른 범위는 같이 쓰는 시계에 남고, 다 보내면 시계가 멈춤
  live.change('a', 'sa', { id: 't', kind: 'text', text: '가다' });
  live.change('b', 'sb', { id: 't', kind: 'text', text: '나다' });
  live.flush('a');
  assert.equal(timers.size(), 1);
  live.flush('b');
  assert.equal(timers.size(), 0);
  // 묶어 둔 범위가 끝나면 시계도 멈춤
  live.change('a', 'sa', { id: 't', kind: 'text', text: '가다라' });
  live.end('a');
  assert.equal(timers.size(), 0);
  live.end('b');
});

test('화면 쪽: 묶음을 받아 조각을 이어 붙이고, 놓친 앞부분이 있으면 다시 받아야 한다고 알림', () => {
  let st = emptyLive();
  st = applyLive(st, { streamId: 's1', seq: 1, begin: true, kind: 'chat', startedAt: 1 }).state;
  st = applyLive(st, { streamId: 's1', seq: 2, changes: [{ id: 't1', part: { id: 't1', kind: 'text', text: '안녕' } }] }).state;
  const before = st.parts[0];
  let r = applyLive(st, { streamId: 's1', seq: 3, changes: [{ id: 't1', part: { id: 't1', kind: 'text' }, from: 2, add: '하세요' }, { id: 'u1', part: { id: 'u1', kind: 'tool' } }] });
  assert.equal(r.state.parts[0].text, '안녕하세요');
  assert.equal(r.state.parts.length, 2);
  assert.notEqual(r.state.parts[0], before);
  assert.equal(r.refetch, false);
  // 오래된 묶음(seq 가 작음)은 버림
  assert.equal(applyLive(r.state, { streamId: 's1', seq: 2, changes: [{ id: 't1', part: { id: 't1', kind: 'text', text: '옛' } }] }).state, r.state);
  // 받은 상태(snapshot)에 이미 있는 글 뒤에 붙는 묶음: 같은 앞부분 위에 다시 씀
  r = applyLive({ ...r.state, parts: [{ id: 't1', kind: 'text', text: '안녕하세요 반가' }, r.state.parts[1]] }, { streamId: 's1', seq: 4, changes: [{ id: 't1', part: { id: 't1', kind: 'text' }, from: 5, add: ' 반가워요' }] });
  assert.equal(r.state.parts[0].text, '안녕하세요 반가워요');
  // 앞부분을 놓쳤으면 다시 받아야 함
  r = applyLive(r.state, { streamId: 's1', seq: 5, changes: [{ id: 't1', part: { id: 't1', kind: 'text' }, from: 50, add: 'x' }] });
  assert.equal(r.refetch, true);
  // 다른 진행의 끝 알림은 무시하고, 같은 진행이 끝나면 비움
  assert.equal(applyLive(r.state, { streamId: 'zz', seq: 9, end: true }).state.streamId, 's1');
  assert.equal(applyLive(r.state, { streamId: 's1', seq: 9, end: true }).state.streamId, null);
  // 대기열만 바뀜
  assert.deepEqual(applyLive(r.state, { queue: [{ id: 'q', kind: 'chat' }] }).state.queue, [{ id: 'q', kind: 'chat' }]);
});

const me = { id: 7, name: '나' };
function startOrch({ runner, askApproval = async () => 'deny' } = {}) {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false });
  const disk = fakeDisk();
  const lives = [];
  const logs = [];
  return import('./support/flowHarness.mjs').then(async () => {
    const { Orchestrator } = await import('../electron/orchestrator.mjs');
    const orch = new Orchestrator({ connection: server.connect(me), askApproval, deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner } } });
    orch.on('live', (roomId, p) => lives.push(p));
    orch.on('log', (roomId, e) => logs.push(e));
    orch.setUser(me);
    orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
    return { orch, lives, logs, disk };
  });
}

test('조정부: 쓰는 중인 진행을 메모리에 들고 있다가, 끝나면 조각째 기록으로 넘기고 지움', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const runner = async ({ onPart }) => {
    onPart({ id: 'k1', kind: 'thinking', text: '생각', done: true, ms: 1000 });
    onPart({ id: 'u1', kind: 'tool', label: '파일 읽기', status: 'done' });
    onPart({ id: 't1', kind: 'text', text: '답이에요.' });
    await gate;
    return { text: '답이에요.', sessionId: 's', blocked: [] };
  };
  const { orch, lives, logs } = await startOrch({ runner });
  orch.chat(1, '물어볼게요');
  await until(() => orch.live.parts(1).length === 3, '진행 세 조각');
  // 화면이 이 방을 보지 않다가 돌아와도 지금까지를 그대로 받음
  assert.deepEqual(orch.live.snapshot(1).live.parts.map((p) => p.kind), ['thinking', 'tool', 'text']);
  await until(() => lives.some((p) => p.changes?.length), '묶어 보낸 조각');
  release();
  await until(() => logs.some((e) => e.type === 'ai'), '답 기록');
  const ai = logs.find((e) => e.type === 'ai');
  assert.equal(ai.text, '답이에요.');
  assert.deepEqual(ai.parts.map((p) => p.kind), ['thinking', 'tool']); // 끝의 답 글은 text 로 따로
  assert.equal(logs[0].type, 'me');
  await until(() => orch.live.snapshot(1).live === null, '진행 지움');
  assert.ok(lives.at(-1).end || lives.at(-1).queue);
});

test('조정부: 승인을 기다리면 말풍선에 승인 칸이 생기고, 답에 따라 결과로 바뀜', async () => {
  const runner = async ({ askApproval, onPart }) => {
    onPart({ id: 't1', kind: 'text', text: '명령을 돌릴게요.' });
    const a = await askApproval({ ai: 'claude', tool: 'Bash', input: { command: 'ls' } });
    return { text: a, sessionId: 's', blocked: [] };
  };
  let answer;
  const askApproval = (req) => new Promise((resolve) => {
    req.onRequest({ id: 42, tool: 'Bash', summary: '이 Mac에서 아래 명령을 실행해요.', expiresAt: 123 });
    answer = (a, how = 'user') => { req.onSettled(how); resolve(a); };
  });
  const { orch, logs } = await startOrch({ runner, askApproval });
  orch.chat(1, '해 줘');
  await until(() => orch.live.parts(1).some((p) => p.kind === 'approval'), '승인 칸');
  const card = orch.live.parts(1).find((p) => p.kind === 'approval');
  assert.deepEqual({ approvalId: card.approvalId, state: card.state, expiresAt: card.expiresAt }, { approvalId: 42, state: 'pending', expiresAt: 123 });
  // 승인 대기 글은 '~하는 중'(G4): "내 확인을 기다리고 있어요" → "승인 기다리는 중"
  assert.equal(orch.activity(1).progress, '승인 기다리는 중');
  // 승인에는 기한이 없어 'timeout' 으로 끝나는 일이 없어요. 중지·로그아웃(abort)으로 끝나면 '멈춤'이에요(사람이 거절한 것이 아님).
  answer('deny', 'abort');
  await until(() => logs.some((e) => e.type === 'ai'), '답 기록');
  assert.equal(logs.find((e) => e.type === 'ai').parts.find((p) => p.kind === 'approval').state, 'stopped');
});

test('조정부: 계획 카드를 고칠 점으로 닫은 것(how feedback)은 멈춤이 아니라 거절(deny, "계속 계획하기로 했어요")로 남고, 메인은 카드가 닫힌 까닭으로 how 를 정함', async () => {
  const runner = async ({ askApproval }) => ({ text: await askApproval({ ai: 'codex', tool: '계획', kind: 'plan', detail: '1. 고치기' }), sessionId: 's', blocked: [] });
  let answer;
  const askApproval = (req) => new Promise((resolve) => {
    req.onRequest({ id: 9, tool: '계획', summary: '' });
    answer = (a, how) => { req.onSettled(how); resolve(a); };
  });
  const { orch, logs } = await startOrch({ runner, askApproval });
  orch.chat(1, '계획');
  await until(() => orch.live.parts(1).some((p) => p.kind === 'approval'), '계획 카드');
  // 메인 waitForApproval 이 쓰는 까닭 → how: 계획에 고칠 점으로 닫으면 feedback, 그 밖의 닫힘은 abort
  const { approvalAbortHow, PLAN_FEEDBACK } = await import('../electron/ai/codex.mjs');
  const fb = new AbortController(); fb.abort(PLAN_FEEDBACK);
  const stop = new AbortController(); stop.abort();
  assert.deepEqual([approvalAbortHow(fb.signal), approvalAbortHow(stop.signal), approvalAbortHow(undefined)], ['feedback', 'abort', 'abort']);
  answer('deny', approvalAbortHow(fb.signal));
  await until(() => logs.some((e) => e.type === 'ai'), '답 기록');
  assert.equal(logs.find((e) => e.type === 'ai').parts.find((p) => p.kind === 'approval').state, 'deny');
});

// 실제 Claude Code 로 확인(2026-11-29): 승인 카드가 떠 있는데 다른 훅이 돌았다는 알림이 와서 상태 줄이 "훅을 실행하고 있어요"로 덮였음.
test('조정부: 승인을 기다리는 동안 엔진의 진행 알림은 덮어쓰지 않고, 답한 뒤 그 알림으로 이어 감', async () => {
  let progress;
  const runner = async ({ askApproval, onProgress }) => {
    progress = onProgress;
    return { text: await askApproval({ ai: 'claude', tool: 'Bash', input: { command: 'ls' } }), sessionId: 's', blocked: [] };
  };
  let answer;
  const askApproval = (req) => new Promise((resolve) => {
    req.onRequest({ id: 7, tool: 'Bash', summary: '명령', expiresAt: 1 });
    answer = (a) => { req.onSettled('user'); resolve(a); };
  });
  const { orch } = await startOrch({ runner, askApproval });
  orch.chat(1, '해 줘');
  await until(() => orch.activity(1)?.progress === '승인 기다리는 중', '승인 대기');
  assert.equal(typeof progress, 'function');
  progress('훅 실행하는 중');
  assert.equal(orch.activity(1).progress, '승인 기다리는 중');
  answer('once');
  await until(() => orch.activity(1)?.progress !== '승인 기다리는 중', '승인 뒤');
});

test('조정부: 앞의 일이 도는 동안 보낸 내 요청은 줄을 서고, 취소하면 보내지 않으며, 멈추면 [보내기]를 기다림', async () => {
  const gates = [];
  const prompts = [];
  const runner = ({ prompt, signal }) => new Promise((resolve, reject) => {
    prompts.push(prompt);
    gates.push(() => resolve({ text: '끝', sessionId: 's', blocked: [] }));
    signal?.addEventListener('abort', () => reject(new Error('멈췄어요.')));
  });
  const { orch, logs } = await startOrch({ runner });
  orch.chat(1, '첫째');
  await until(() => gates.length === 1, '첫 일 시작');
  orch.chat(1, '둘째');
  orch.chat(1, '셋째');
  let q = orch.live.queue(1);
  assert.deepEqual(q.map((x) => [x.kind, x.text, x.held]), [['chat', '둘째', false], ['chat', '셋째', false]]);
  assert.equal(logs.filter((e) => e.type === 'me').length, 1); // 줄 선 말은 시작할 때 기록
  assert.deepEqual(orch.queueAction(1, q[0].id, 'cancel'), { text: '둘째', batch: null });
  // 멈추면 지금 일만 멈추고, 남은 내 요청은 바로 시작하지 않음
  orch.cancel(1);
  await until(() => logs.some((e) => e.type === 'error' && e.stopped), '멈춤 기록');
  await sleep(20);
  assert.equal(gates.length, 1);
  q = orch.live.queue(1);
  assert.deepEqual(q.map((x) => [x.text, x.held]), [['셋째', true]]);
  orch.queueAction(1, q[0].id, 'send');
  await until(() => gates.length === 2, '셋째 시작');
  assert.match(prompts[1], /셋째/);
  assert.ok(!prompts.some((p) => /둘째/.test(p)));
  gates[1]();
  await until(() => logs.filter((e) => e.type === 'ai').length === 1, '셋째 답');
  assert.deepEqual(logs.filter((e) => e.type === 'me').map((e) => e.text), ['첫째', '셋째']);
  assert.throws(() => orch.queueAction(1, 'nope', 'cancel'), /이미 시작했거나/);
  // 로그아웃하면 줄도 진행도 비움
  orch.chat(1, '넷째');
  orch.chat(1, '다섯째');
  orch.setUser(null);
  assert.deepEqual(orch.live.queue(1), []);
});

test('조정부: [중지] 뒤 붙잡아 둔 내 요청은 사슬 밖에 보류돼, 그 방의 다른 일(질문 조사·흐름·문장 다듬기)을 막지 않음', async () => {
  const gates = [];
  const prompts = [];
  const runner = ({ prompt, signal }) => new Promise((resolve, reject) => {
    prompts.push(prompt);
    gates.push(() => resolve({ text: '끝', sessionId: 's', blocked: [] }));
    signal?.addEventListener('abort', () => reject(new Error('멈췄어요.')));
  });
  const { orch, logs } = await startOrch({ runner });
  orch.chat(1, '첫째');
  await until(() => gates.length === 1, '첫 일 시작');
  orch.chat(1, '둘째');
  orch.cancel(1);
  await until(() => logs.some((e) => e.type === 'error' && e.stopped), '멈춤 기록');
  // 붙잡힌 요청이 있어도 그 방의 다른 일은 바로 돎
  let ran = false;
  await Promise.race([orch.enqueue(1, '다른 일', async () => { ran = true; return 'ok'; }, { silent: true }), sleep(500)]);
  assert.equal(ran, true);
  assert.deepEqual(orch.live.queue(1).map((x) => [x.text, x.held]), [['둘째', true]]);
  // [보내기]를 누르면 맨 뒤로 새로 줄 서 돎
  orch.queueAction(1, orch.live.queue(1)[0].id, 'send');
  await until(() => gates.length === 2, '둘째 시작');
  assert.match(prompts[1], /둘째/);
  gates[1]();
  await until(() => logs.filter((e) => e.type === 'ai').length === 1, '둘째 답');
  // 붙잡힌 채 [취소]하면 바로 끝나고(약속도 풀림), 뒤의 일을 막지 않음
  orch.chat(1, '셋째');
  await until(() => gates.length === 3, '셋째 시작');
  const fourth = orch.chat(1, '넷째');
  orch.cancel(1);
  await until(() => orch.live.queue(1).some((x) => x.held), '넷째 붙잡힘');
  orch.queueAction(1, orch.live.queue(1)[0].id, 'cancel');
  await Promise.race([Promise.resolve(fourth).catch(() => {}), sleep(500)]);
  assert.deepEqual(orch.live.queue(1), []);
  let after = false;
  await Promise.race([orch.enqueue(1, '뒤의 일', async () => { after = true; }, { silent: true }), sleep(500)]);
  assert.equal(after, true);
  assert.ok(!prompts.some((p) => /넷째/.test(p)));
});

test('조정부: 도구가 알리지 않고 명령으로 고친 파일도 내 비공개 대화 답의 "고친 파일"로 남음', async () => {
  const { writeFileSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  let folder = '';
  const runner = async ({ cwd, onPart }) => {
    // python 으로 고친 것처럼: 명령 실행 칸만 있고 고친 파일은 알리지 않음. 도구가 알린 파일은 그 조각 그대로
    onPart({ id: 'b1', kind: 'tool', tool: 'Bash', label: '명령 실행', target: 'python fix.py', group: 'command', input: 'python fix.py', status: 'done' });
    writeFileSync(join(cwd, 'avg.py'), 'def avg(a):\n    return sum(a) / len(a) if a else 0\n');
    writeFileSync(join(cwd, 'tool.py'), 'x = 2\n');
    onPart({ id: 'd1', kind: 'diff', file: join(cwd, 'tool.py'), added: 1, removed: 1, diff: '-x = 1\n+x = 2', status: 'done' });
    return { text: '고쳤어요.', sessionId: 's', blocked: [] };
  };
  const { orch, logs, disk } = await startOrch({ runner });
  folder = disk.store.room(1).folder;
  writeFileSync(join(folder, 'avg.py'), 'def avg(a):\n    return sum(a) / len(a)\n');
  writeFileSync(join(folder, 'tool.py'), 'x = 1\n');
  await new Promise((r) => setTimeout(r, 20)); // 수정 시각이 달라지게
  await orch.chat(1, '평균 함수 고쳐 줘');
  const ai = logs.find((e) => e.type === 'ai');
  assert.deepEqual(ai.changed.map((p) => [p.file, p.added, p.removed]), [['avg.py', 1, 1]]);
  assert.ok(ai.changed[0].diff.includes('+    return sum(a) / len(a) if a else 0'));
  assert.equal(readFileSync(join(folder, 'avg.py'), 'utf8').includes('if a else 0'), true);
});

test('조정부: 실행부가 멈춤 신호를 듣지 않아도 정한 시간 뒤 "멈춤"으로 끝내고 그 방의 다음 요청이 돈다', async () => {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false });
  const disk = fakeDisk();
  const logs = [];
  const stuckSeen = [];
  let calls = 0;
  // 첫 실행은 신호를 무시하고 영영 끝나지 않음, 둘째는 바로 답함
  const runner = async () => { calls += 1; if (calls === 1) return new Promise(() => {}); return { text: '둘째 답', sessionId: 's', blocked: [] }; };
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 60, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner } } });
  orch.on('log', (roomId, e) => logs.push(e));
  orch.on('stuck', (roomId) => stuckSeen.push(roomId));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  orch.chat(1, '첫째');
  await until(() => calls === 1, '첫 실행 시작');
  orch.chat(1, '둘째');
  orch.abortJob(1);
  await until(() => logs.some((e) => e.type === 'error' && e.stopped), '멈춤 기록');
  assert.deepEqual(stuckSeen, [1]);
  await until(() => logs.some((e) => e.type === 'ai' && e.text === '둘째 답'), '다음 요청이 돎');
  orch.stop();
});

test('동시 실행 자리: 로그아웃(flush)하면 도는 수도 0 으로 되돌리고, 그 전에 시작한 작업이 늦게 끝나도 새 수를 깎지 않음', async () => {
  const { Slots } = await import('../electron/limits.mjs');
  const slots = new Slots(() => 1);
  let finishOld;
  const old = slots.run(() => new Promise((r) => { finishOld = r; }));
  assert.equal(slots.active, 1);
  slots.flush();
  assert.equal(slots.active, 0);
  let ran = false;
  await slots.run(async () => { ran = true; }); // 멈추지 않은 옛 작업이 자리를 차지하지 않음
  assert.equal(ran, true);
  let finishNew;
  const fresh = slots.run(() => new Promise((r) => { finishNew = r; }));
  finishOld();
  await old;
  assert.equal(slots.active, 1); // 옛 작업이 끝나도 새 작업의 수는 그대로
  finishNew();
  await fresh;
  assert.equal(slots.active, 0);
});

test('조정부: 질문 조사는 늘 일회용(앞 세션을 잇지 않음), 기록을 남기지 않는 표시(noRecord)는 실행부에 넘기고, 그 표시가 붙은 실행은 방의 세션도 쓰지 않음', async () => {
  const calls = [];
  const runner = async (args) => { calls.push(args); return { text: '답', sessionId: args.mode === 'chat' ? (args.sessionId || `S${calls.length}`) : null, threadId: null, blocked: [] }; };
  const { orch, disk } = await startOrch({ runner });
  await orch.runAi(1, '조사', { mode: 'question', questionId: 5 });
  await orch.runAi(1, '조사', { mode: 'question', questionId: 5 });
  assert.equal(calls[1].sessionId, undefined); // 같은 질문이어도 앞 세션을 잇지 않음(질문 조사는 세션을 남기지 않음)
  await orch.runAi(1, '조사', { mode: 'question', questionId: 5, noRecord: true });
  assert.deepEqual([calls[2].noRecord, calls[2].sessionId], [true, undefined]);
  assert.equal(calls[0].noRecord, false);
  // 내 대화는 방의 세션 하나를 이어 쓰고, 기록을 남기지 않는 표시가 붙은 실행은 그 세션을 쓰지도 바꾸지도 않음
  await orch.runAi(1, '대화', { mode: 'chat' });
  await orch.runAi(1, '대화', { mode: 'chat', noRecord: true });
  await orch.runAi(1, '대화', { mode: 'chat' });
  assert.deepEqual(calls.slice(3).map((c) => c.sessionId), [undefined, undefined, 'S4']);
  assert.equal(disk.store.room(1).claudeSessionId, 'S4');
});

// 승인 카드에는 기한이 없어요(main.mjs askApproval). 시간 제한이 있는 일(질문 조사 20분 등)도 카드를 기다리는 동안은 시간을 세지 않아,
// 늦게 답해도 그 차례가 이어 가요. 기다리는 동안은 onHold(질문 조사의 서버 맡기 이어 가기)를 10분마다 불러요.
test('조정부: 시간 제한이 있는 일도 승인 카드를 기다리는 동안은 시간을 세지 않고, 늦게 답해도 이어 감', async () => {
  let answer;
  const { orch } = await startOrch({ runner: async () => ({ text: '', sessionId: 's', blocked: [] }), askApproval: () => new Promise((go) => { answer = go; }) });
  orch.jobTimeoutMs = 700; // 일하는 60ms 보다 넉넉히(바쁜 컴퓨터에서도 넘지 않게)
  const done = orch.enqueue(1, '질문 조사', async (signal) => {
    await sleep(30);
    const a = await orch.approvalFor(1, { streamId: null, title: '방', cwd: '/x', context: { kind: 'question' }, signal })({ tool: 'Bash' });
    await sleep(30);
    return { a, aborted: signal.aborted };
  }, { questionId: 5 });
  await until(() => answer, '승인 카드');
  await sleep(900); // 시간 제한보다 오래 기다림
  answer('once');
  assert.deepEqual(await done, { a: 'once', aborted: false });
  // 카드 없이 일만 길면 시간 제한은 그대로 걸려요
  const slow = orch.enqueue(1, '질문 조사', async (signal) => { await sleep(900); return signal.aborted; }, { questionId: 6 });
  assert.equal(await slow, true);
});

test('조정부: 승인 카드를 기다리는 동안 onHold 를 10분마다 부르고, 답한 뒤에는 멈춤', async (t) => {
  const { BOT_WAIT_REFRESH_MS } = await import('../electron/orchestrator.mjs');
  let answer;
  const { orch } = await startOrch({ runner: async () => ({ text: '', sessionId: 's', blocked: [] }), askApproval: () => new Promise((go) => { answer = go; }) });
  const held = [];
  let asked;
  t.mock.timers.enable({ apis: ['setInterval'] });
  const done = orch.enqueue(1, '질문 조사', async (signal) => {
    asked = true;
    return orch.approvalFor(1, { streamId: null, title: '방', cwd: '/x', context: { kind: 'question' }, signal })({ tool: 'Bash' });
  }, { questionId: 5, onHold: () => held.push(1) });
  await until(() => asked && answer, '승인 카드');
  t.mock.timers.tick(BOT_WAIT_REFRESH_MS * 3);
  assert.equal(held.length, 3);
  answer('deny');
  assert.equal(await done, 'deny');
  t.mock.timers.tick(BOT_WAIT_REFRESH_MS * 3);
  assert.equal(held.length, 3, '답한 뒤에는 부르지 않음');
});

test('진행 보관: 한 방을 보내다 오류가 나도 다른 방은 같은 차례에 보내고 시계가 멈추지 않음', () => {
  const sent = [];
  const timers = fakeTimers();
  let fail = true;
  const live = new AiLive({ emit: (roomId, p) => { if (roomId === 1 && p.changes && fail) { fail = false; throw new Error('보내기 실패'); } sent.push([roomId, p]); }, timers, now: () => 5 });
  live.begin(1, 's1'); live.begin(2, 's2'); live.begin(3, 's3');
  sent.length = 0;
  live.change(1, 's1', { id: 'a', kind: 'text', text: '하나' });
  live.change(2, 's2', { id: 'b', kind: 'text', text: '둘' });
  live.change(3, 's3', { id: 'c', kind: 'text', text: '셋' });
  assert.throws(() => timers.run(), /보내기 실패/); // 오류는 그대로 알려요
  assert.deepEqual(sent.map(([r]) => r), [2, 3]); // 뒤의 방은 같은 차례에 나감
  live.change(1, 's1', { id: 'a', kind: 'text', text: '하나 더' });
  assert.equal(timers.size(), 1);
  timers.run();
  assert.deepEqual(sent.map(([r]) => r), [2, 3, 1]);
});

test('스스로 이어 답하는 차례(auto): 시작 알림·다시 받은 모습·폰으로 가는 모습에 모두 실리고, 다음 보통 차례에서는 사라짐', () => {
  const sent = [];
  const live = new AiLive({ emit: (_id, p) => sent.push(p), timers: fakeTimers(), now: () => 5 });
  live.begin(1, 's1', { kind: 'chat', auto: true });
  assert.equal(sent.at(-1).auto, true);
  assert.equal(applyLive(emptyLive(), sent.at(-1)).state.auto, true);
  const snap = live.snapshot(1);
  assert.equal(fromSnapshot(snap).auto, true);
  assert.equal(liveView(snap.live).auto, true);
  live.begin(1, 's2', { kind: 'chat' });
  assert.equal(applyLive(fromSnapshot(snap), sent.at(-1)).state.auto, false);
  assert.equal('auto' in liveView(live.snapshot(1).live), false);
});

test('Slots: 자리를 물려주는 순간에 새 작업이 들어와도 한도를 넘지 않아요', async () => {
  const { Slots } = await import('../electron/limits.mjs');
  const slots = new Slots(() => 1);
  let now = 0; let most = 0;
  const work = async () => { most = Math.max(most, now += 1); await new Promise((r) => setImmediate(r)); now -= 1; };
  const first = slots.run(work);
  const second = slots.run(work);
  const third = first.then(() => slots.run(work));
  const waiting = slots.waiting[0];
  let fourth;
  slots.waiting[0] = (round) => { waiting(round); fourth = slots.run(work); };
  await Promise.all([first, second, third]);
  await fourth;
  assert.deepEqual([most, slots.active, slots.waiting.length], [1, 0, 0]);
});
