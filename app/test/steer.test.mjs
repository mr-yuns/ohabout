// 일하는 중에 보내기: 흘려 넣는 입력(Claude)·turn/steer 인자(Codex)·조정부의 통로와 끝난 뒤 보내기로 돌리기·IPC·입력칸 키
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { readFileSync as readRaw } from 'node:fs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { steerInput } from '../electron/ai/claude.mjs';
import { codexSteerParams } from '../electron/ai/codex.mjs';
import { messageNo } from '../electron/ai/codexAsk.mjs';
import { aiSendKey, entryFlags, busyPlaceholder, steerFits } from '../src/lib/aiParts.js';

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

const ids = () => { let n = 0; return () => `u${++n}`; };

test('Claude 흘려 넣는 입력: 첫 요청을 내보내고, 남은 말이 없는 result 가 오면 닫혀 실행이 끝남', async () => {
  const input = steerInput('처음 요청', { uuid: ids() });
  const it = input.messages[Symbol.asyncIterator]();
  const first = (await it.next()).value;
  // 글 하나로 줄 때 SDK 가 쓰는 모양과 같음(우선순위 없음)
  assert.deepEqual(first, { type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: '처음 요청' }] }, parent_tool_use_id: null, uuid: 'u1' });
  const next = it.next();
  input.onResult({ type: 'result', subtype: 'success', user_message_uuids: ['u1'], queued_turn_count: 0 });
  assert.equal(input.closed, true);
  assert.deepEqual(await next, { value: undefined, done: true });
  assert.equal(input.push('늦게 보낸 말'), false); // 닫힌 뒤에는 받지 않음(끝난 뒤 보내기로)
});

test('Claude 흘려 넣는 입력: 일하는 중에 보낸 말은 priority next 로 이어 내보내고, 그 말까지 처리된 result 뒤에 닫힘', async () => {
  const input = steerInput('처음 요청', { uuid: ids() });
  const it = input.messages[Symbol.asyncIterator]();
  await it.next();
  const waiting = it.next(); // 다음 말을 기다리는 중
  assert.equal(input.push('이것도 반영해 줘'), true);
  const pushed = (await waiting).value;
  assert.equal(pushed.priority, 'next');
  assert.equal(pushed.uuid, 'u2');
  assert.equal(pushed.message.content[0].text, '이것도 반영해 줘');
  // 첫 요청의 result: 끼워 넣은 말이 아직 처리되지 않았으면 닫지 않음(그 말로 이어지는 turn 의 result 를 기다림)
  input.onResult({ type: 'result', user_message_uuids: ['u1'], queued_turn_count: 1 });
  assert.equal(input.closed, false);
  input.onResult({ type: 'result', user_message_uuids: ['u2'], queued_turn_count: 0 });
  assert.equal(input.closed, true);
  assert.equal((await it.next()).done, true);
  // 같은 turn 에 접혀 들어가 한 result 가 둘 다 돌려줘도 닫힘
  const folded = steerInput('처음', { uuid: ids() });
  folded.push('덧붙임');
  folded.onResult({ user_message_uuids: ['u1', 'u2'] });
  assert.equal(folded.closed, true);
});

test('Claude 흘려 넣는 입력: uuid 를 돌려주지 않는 판은 queued_turn_count, 그것도 없으면 result 하나에 말 하나로 셈. 멈추면 닫힘', async () => {
  const a = steerInput('처음', { uuid: ids() });
  a.push('덧붙임');
  a.onResult({ queued_turn_count: 1 }); // 남은 보낸 말이 있음
  assert.equal(a.closed, false);
  a.onResult({ queued_turn_count: 0 });
  assert.equal(a.closed, true);
  const b = steerInput('처음', { uuid: ids() });
  b.push('덧붙임');
  b.onResult({});
  assert.equal(b.closed, false);
  b.onResult({});
  assert.equal(b.closed, true);
  // 돌려준 uuid 가 내가 보낸 것이 아니면(Claude Code 가 지은 번호) 셈으로 돌아감
  const c = steerInput('처음', { uuid: ids() });
  c.onResult({ user_message_uuid: 'cli-made', queued_turn_count: 0 });
  assert.equal(c.closed, true);
  const ac = new AbortController();
  const d = steerInput('처음', { signal: ac.signal, uuid: ids() });
  const it = d.messages[Symbol.asyncIterator]();
  await it.next();
  const waiting = it.next();
  ac.abort();
  assert.equal((await waiting).done, true);
  assert.equal(d.push('멈춘 뒤'), false);
});

test('Codex turn/steer 인자: 스레드·지금 도는 turn·글 입력 항목', () => {
  assert.deepEqual(codexSteerParams('T1', 'turn-9', '이것도 해 줘'), { threadId: 'T1', expectedTurnId: 'turn-9', input: [{ type: 'text', text: '이것도 해 줘', text_elements: [] }] });
  // 사람이 보낸 말: clientUserMessageId 를 붙여요(Codex 가 그 말의 clientId 로 남겨 예약 실행으로 읽지 않음)
  assert.deepEqual(codexSteerParams('T1', 'turn-9', '이것도', 'c-1'), { threadId: 'T1', expectedTurnId: 'turn-9', input: [{ type: 'text', text: '이것도', text_elements: [] }], clientUserMessageId: 'c-1' });
});

test('Codex 사람이 보낸 말에만 매번 새 clientUserMessageId(turn/start·turn/steer), 내부 도우미 요청에는 없음', () => {
  const src = readRaw(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(src, /const no = messageNo\(hide, to\);\n    said\.set\(no, [^\n]+\n    try \{\n      await s\.request\('turn\/steer', codexSteerParams\(tid, target, text, no, used, pics\)/); // 그 번호로 읽었는지를 알아요(pics: 붙인 그림)
  assert.match(src, /const userTurn = mode === 'chat' && !work && !botRun;/);
  assert.match(src, /s\.request\('turn\/start', \{ threadId: tid, input: turnInput, \.\.\.pin, \.\.\.extra, \.\.\.\(userTurn \|\| hide \? \{ clientUserMessageId: no \|\| messageNo\(hide\) \} : \{\}\) \}/); // hide: 사람이 카드에 쓴 가린 답(남의 글이 든 차례에도 표시), no: 부르는 쪽이 만든 말 번호(질문 카드의 답·계획에 고칠 점)
  assert.match(messageNo(), /^[0-9a-f-]{36}$/); // 가린 답의 표시는 codexAsyncAsk.test.mjs
  assert.notEqual(messageNo(), messageNo());
  // 질문 하나만 하는 내부 요청(옆 스레드)에는 붙이지 않아요
  const side = src.split('\n').find((l) => l.includes("s.request('turn/start', { threadId: tid, input: [{ type: 'text', text: String(question)"));
  assert.ok(side && !side.includes('clientUserMessageId'), side);
});

test('조정부: 내 대화가 도는 동안 보낸 말은 실행부의 통로로 이어 넣고("/" 로 시작해도 명령이 되지 않게), 내 말(steered)로 기록', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const sent = [];
  const runner = async (args) => {
    args.onSteer?.({ send: async (text) => { sent.push(text); return true; } });
    await gate;
    args.onSteer?.(null);
    return { text: '답', sessionId: 'S1', blocked: [] };
  };
  const { orch, logs } = startOrch(runner);
  assert.deepEqual(await orch.steer(1, '아무 일도 없을 때'), { ok: false, reason: 'idle' }); // 도는 일이 없으면 그냥 보내면 됨
  orch.chat(1, '오래 걸리는 일');
  await until(() => orch.steers.has(1), '통로가 생김');
  assert.deepEqual(await orch.steer(1, '/clear 이것도 반영해 줘'), { ok: true });
  assert.equal(sent.length, 1);
  assert.ok(!/^\s*\//.test(sent[0]), '맨 앞이 / 가 아님');
  assert.match(sent[0], /\/clear 이것도 반영해 줘$/);
  const steered = logs.find((e) => e.steered);
  assert.deepEqual([steered.type, steered.text], ['me', '/clear 이것도 반영해 줘']);
  await assert.rejects(orch.steer(1, '   '), /비어 있어요/);
  release();
  await until(() => !orch.running.has(1), '끝남');
  assert.equal(orch.steers.has(1), false); // 끝나면 통로를 지움
});

test('조정부: 통로가 없거나(받을 수 없는 때) 실행부가 거절하면 보내지 않고 busy(화면이 끝난 뒤 보내기로)', async () => {
  let release;
  let gate = new Promise((r) => { release = r; });
  let accept = false;
  const runner = async (args) => {
    if (accept !== null) args.onSteer?.({ send: async () => accept });
    await gate;
    return { text: '답', sessionId: 'S1', blocked: [] };
  };
  const { orch, logs } = startOrch(runner);
  orch.chat(1, '오래 걸리는 일');
  await until(() => orch.steers.has(1), '통로가 생김');
  assert.deepEqual(await orch.steer(1, '덧붙임'), { ok: false, reason: 'busy' }); // 실행부가 false
  assert.ok(!logs.some((e) => e.steered)); // 넣지 못한 말은 기록하지 않음
  release();
  await until(() => !orch.running.has(1), '끝남');
  // 실행부가 통로를 알리지 않은 실행(시작 전 등)
  accept = null;
  gate = new Promise((r) => { release = r; });
  orch.chat(1, '오래 걸리는 일');
  await until(() => orch.running.has(1), '일하는 중');
  assert.deepEqual(await orch.steer(1, '덧붙임'), { ok: false, reason: 'busy' });
  release();
  await until(() => !orch.running.has(1), '끝남');
});

test('조정부: 통로는 내 대화·흐름 작업(chat 모드)에만 주고, 남의 질문 조사·요약에는 주지 않음', async () => {
  const seen = [];
  const runner = async (args) => { seen.push([args.mode, args.work, typeof args.onSteer]); return { text: '답', sessionId: 'S1', blocked: [] }; };
  const { orch } = startOrch(runner);
  await orch.runAi(1, '요청', { mode: 'chat' });
  await orch.runAi(1, '할 일', { mode: 'chat', work: true });
  await orch.runAi(1, '질문', { mode: 'question', asker: '다른 사람' });
  await orch.runAi(1, '요약', { mode: 'summary' });
  // 흐름 작업도 작업 공간 세션의 차례라 실행부에는 내 대화와 같게 보여요(흐름 작업 표시 없음, 3a-2). 통로는 둘 다.
  assert.deepEqual(seen, [['chat', undefined, 'function'], ['chat', true, 'function'], ['question', undefined, 'undefined'], ['summary', undefined, 'undefined']]);
  // 질문 조사처럼 통로가 없는 일이 도는 중이면 busy
  let release;
  const gate = new Promise((r) => { release = r; });
  orch.enqueue(1, '질문을 조사하고 있어요', () => gate);
  await until(() => orch.running.has(1), '일하는 중');
  assert.deepEqual(await orch.steer(1, '덧붙임'), { ok: false, reason: 'busy' });
  release();
});

test('IPC: preload 의 aiSteer 는 ai:steer 로, 메인은 방 번호·글 상한(ai:chat 과 같은 100,000자)을 확인하고 조정부의 steer 를 부름', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(preload, /aiSteer: \(roomId, text\) => call\('ai:steer', roomId, text\)/);
  assert.match(main, /handle\('ai:steer', \(rawRoom, text\) => orchestrator\.steer\(roomNo\(rawRoom\), cleanText\(text, 100000, 'sendBody'\)\)\)/);
});

test('내 AI 입력칸은 작업 중 Enter로 대기시키고 빈 입력칸의 ⌘Enter로 대기 요청을 이어 보낸다', () => {
  const queued = { working: true, hasQueued: true, emptyDraft: true };
  assert.equal(aiSendKey({ key: 'Enter' }), 'now');
  assert.equal(aiSendKey({ key: 'Enter' }, { working: true }), 'later');
  // 일하는 중 ⌘Enter·⌃Enter 는 지금 이어서 보내기(2026-12-18), 쉬는 중에는 그냥 보내기
  // 입력칸이 비어 있고 줄 선 요청이 있으면 ⌘Enter·⌃Enter 가 그 요청을 지금 보내요(2026-12-18 소유자 요청). 글이 있으면 그 글을 지금 보내요.
  assert.equal(aiSendKey({ key: 'Enter', metaKey: true }, queued), 'steerQueued');
  assert.equal(aiSendKey({ key: 'Enter', ctrlKey: true }, queued), 'steerQueued');
  assert.equal(aiSendKey({ key: 'Enter', metaKey: true }, { ...queued, emptyDraft: false }), 'now');
  assert.equal(aiSendKey({ key: 'Enter', metaKey: true }, { ...queued, hasQueued: false }), 'now');
  assert.equal(aiSendKey({ key: 'Enter', metaKey: true }, { working: false }), 'now');
  assert.equal(aiSendKey({ key: 'Enter', metaKey: true, altKey: true }, queued), 'later');
  // Shift+Enter 는 늘 줄 바꿈(보내지 않음). 줄 선 요청을 지금 보내는 키는 ⌘Enter 하나(2026-12-18 소유자 결정)
  assert.equal(aiSendKey({ key: 'Enter', shiftKey: true }, queued), null);
  assert.equal(aiSendKey({ key: 'Enter', shiftKey: true, metaKey: true }, queued), null);
  assert.equal(aiSendKey({ key: 'Enter', isComposing: true }, queued), null);
  assert.equal(aiSendKey({ key: 'a' }, queued), null);
  assert.equal(busyPlaceholder(), '다음 요청'); // 일하는 중 입력칸 안내는 짧게(2026-12 점검 3차)
  const entries = [{ type: 'me', text: '처음' }, { type: 'me', text: '덧붙임', steered: true }, { type: 'ai', text: '답' }];
  const f = entryFlags(entries);
  assert.equal(f.lastMe, 0);
  assert.equal(f.lastAi, 2);
  // 입력칸은 공통 부품(AiChat.jsx)이고, 이어 넣기는 그 범위의 통로(lib/aiBackend.js)를 거쳐 채널은 ai:steer, 홈 세션은 solo:steer 로 감
  const panel = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  const backend = readFileSync(new URL('../src/lib/aiBackend.js', import.meta.url), 'utf8');
  assert.match(panel, /await api\.steer\(body\)/);
  assert.match(backend, /steer: \(text\) => room\.aiSteer\(roomId, text\)/);
  assert.match(backend, /steer: \(text\) => room\.soloSteer\(key, text\)/);
  assert.match(panel, /e\.steered && <div className="ai-me-note">진행 중에 보냄<\/div>/);
});

test('Claude 흘려 넣는 입력: 처리됐다는 말을 듣지 못한 것이 남았는데 더 할 일이 없다고 하면, 잠시 뒤 닫혀 실행이 끝남(입력이 영영 열려 있지 않게)', async () => {
  const { steerInput, STEER_GRACE_MS } = await import('../electron/ai/claude.mjs');
  assert.equal(STEER_GRACE_MS, 60e3);
  const timers = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return { unref() {} }; };
  try {
    const b = steerInput('첫 요청', { uuid: (() => { let i = 0; return () => `u${++i}`; })() });
    await b.messages.next();
    b.push('덧붙인 말');
    b.onResult({ user_message_uuids: ['u1'], queued_turn_count: 0 }); // 덧붙인 말(u2)이 처리됐다는 말이 없음
    assert.equal(b.closed, false);
    assert.deepEqual(timers.map((t) => t.ms), [STEER_GRACE_MS]);
    timers[0].fn();
    assert.equal(b.closed, true, '기다린 뒤 닫힘');
  } finally {
    globalThis.setTimeout = real;
  }
});

test('조정부: 흐름 작업에 이어 넣으면 끝낼 때 처음 답 형식으로 전체 결과를 다시 적게 함. 내 대화에는 붙이지 않음', async () => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const sent = [];
  const orch = Object.create(Orchestrator.prototype);
  orch.notReadyReason = () => ''; orch.notReadyWhy = () => null;
  orch.running = new Map([[1, {}], [2, {}]]);
  orch.steers = new Map([[1, { key: {}, send: async (t) => { sent.push(t); return true; }, work: true }], [2, { key: {}, send: async (t) => { sent.push(t); return true; }, work: false }]]);
  orch.logs = { appendLog: (r, e) => e };
  orch.emit = () => {};
  assert.deepEqual(await orch.steer(1, '경로도 확인해 줘'), { ok: true });
  assert.deepEqual(await orch.steer(2, '경로도 확인해 줘'), { ok: true });
  assert.match(sent[0], /경로도 확인해 줘\n\n끝낼 때는 처음 요청한 답 형식\(\[상태\]·\[결과\]/);
  assert.equal(sent[1], '경로도 확인해 줘');
  await orch.steer(2, '/plain');
  assert.ok(!sent[2].startsWith('/') && sent[2].endsWith('/plain'));
});

for (const accepted of [true, false]) {
  test(`대기 요청 이어 보내기: 첫 작업이 먼저 끝나도 ${accepted ? '수락한 메시지를 다시 실행하지 않음' : '거절된 메시지는 원래 차례에 한 번 실행'}`, async () => {
    const requests = [], steered = [];
    const turnEnd = Promise.withResolvers();
    const reply = Promise.withResolvers();
    const {orch, logs} = startOrch(async args => {
      requests.push(args.prompt);
      if (requests.length === 1) {
        args.onSteer({send: text => { steered.push(text); return reply.promise; }});
        await turnEnd.promise;
        args.onSteer(null);
      }
      return {text:'완료', sessionId:'S1', blocked:[]};
    });
    const first = orch.chat(1,'첫 요청');
    await until(() => orch.steers.has(1), '첫 요청 준비');
    const queued = orch.chat(1, '두 번째 요청');
    const [item] = orch.live.queue(1);
    assert.equal(item.canSteer, true);
    const delivery = orch.queueAction(1, item.id, 'steer');
    assert.equal(orch.queueAction(1, item.id, 'steer'), delivery);
    assert.throws(() => orch.queueAction(1, item.id, 'cancel'), /보내는 중/);
    turnEnd.resolve();
    await first;
    assert.equal(requests.length, 1);
    reply.resolve(accepted);
    assert.equal((await delivery).ok, accepted);
    await queued;
    assert.deepEqual(steered, ['두 번째 요청']);
    assert.equal(requests.length, accepted ? 1 : 2);
    assert.equal(logs.filter(e => e.type === 'me' && e.text === '두 번째 요청').length, 1);
    assert.deepEqual(orch.live.queue(1), []);
  });
}

test('첨부·인용을 붙인 말도 현재 턴에 이어 넣는다(파일은 폴더 안내, 그림은 그림으로, 2027-01-01 소유자). 실행 명령은 끝난 뒤 보낸다', async () => {
  const end = Promise.withResolvers();
  const delivered = [];
  const {orch} = startOrch(async args => {
    args.onSteer({send: async (text, _id, opts = {}) => { delivered.push({ text, images: opts.images || [], dirs: opts.dirs || [] }); return true; }});
    await end.promise;
    return {text:'완료',sessionId:'S1',blocked:[]};
  });
  const first = orch.chat(1, '진행 중인 요청');
  await until(() => orch.steers.has(1));
  const attachment = {dir:'/tmp/att', batch:'test', saved:[{name:'참고.md', file:'01.md', size:1, mime:'text/markdown'}, {name:'화면.png', file:'02.png', size:1, mime:'image/png', image:true, path:'/tmp/att/02.png'}]};
  const jobs = [
    orch.chat(1, '첨부를 읽어 주세요', attachment),
    orch.chat(1, '인용을 읽어 주세요', null, null, [{id:12,authorId:2,who:'동료',kind:'chat',text:'인용문'}]),
    orch.chat(1, '/compact', null, null, [], 'compact'),
  ];
  const queue = orch.live.queue(1);
  assert.equal(queue.length, 3);
  assert.deepEqual(queue.map((x) => !!x.canSteer), [true, true, false]);
  assert.ok(!JSON.stringify(queue).includes('/tmp/att'), '대기 줄(화면·폰)에는 파일 경로를 싣지 않음');
  assert.equal((await orch.queueAction(1, queue[0].id, 'steer')).ok, true);
  assert.equal((await orch.queueAction(1, queue[1].id, 'steer')).ok, true);
  assert.equal((await orch.queueAction(1, queue[2].id, 'steer')).ok, false);
  assert.equal(orch.queueAction(1, queue[2].id, 'cancel').text, '/compact');
  assert.equal(delivered.length, 2);
  assert.match(delivered[0].text, /^첨부를 읽어 주세요[\s\S]*\/tmp\/att[\s\S]*01\.md[\s\S]*02\.png/, '파일 폴더 안내가 글 뒤에');
  assert.deepEqual(delivered[0].images, ['/tmp/att/02.png'], '그림은 그림으로');
  assert.deepEqual(delivered[0].dirs, ['/tmp/att'], '그 폴더는 이 차례에서 읽기 허용');
  assert.match(delivered[1].text, /^인용을 읽어 주세요[\s\S]*인용문/);
  assert.deepEqual(delivered[1].images, []);
  const mine = orch.logs.readLog(1).filter((e) => e.type === 'me' && e.steered);
  assert.deepEqual(mine.map((e) => [e.text, (e.files || []).map((f) => f.name), (e.quotes || []).length]), [['첨부를 읽어 주세요', ['참고.md', '화면.png'], 0], ['인용을 읽어 주세요', [], 1]], '기록의 내 말에도 붙인 것이 남음');
  assert.ok(!JSON.stringify(mine).includes('/tmp/att/02.png'), '기록에는 경로를 남기지 않음');
  end.resolve();
  await Promise.allSettled([first,...jobs]);
});

test('원격 작업을 Mac에서 이어 넣어도 동의가 철회된 내용은 실행부에 전달하지 않는다', async () => {
  const { withRemoteConsent } = await import('../electron/remoteConsent.mjs');
  const end = Promise.withResolvers();
  const sent = [];
  const { orch } = startOrch(async args => {
    args.onSteer({ send: async text => { sent.push(text); return true; } });
    await end.promise;
    return { text: 'ok', sessionId: 'S1', blocked: [] };
  });
  const first = orch.chat(1, 'first');
  try {
    await until(() => orch.steers.has(1));
    const consent = { provider: 'claude', roomId: 1, verify: async () => { throw new Error('revoked'); } };
    const queued = withRemoteConsent(consent, () => orch.chat(1, 'private'));
    const [item] = orch.live.queue(1);
    await assert.rejects(orch.queueAction(1, item.id, 'steer'), /revoked/);
    orch.queueAction(1, item.id, 'cancel');
    assert.deepEqual(sent, []);
    end.resolve();
    await queued;
  } finally {
    end.resolve();
    await first;
  }
});

test('조정부: 통로를 열고 닫을 때 범위 상태(extra.steer)에 지금 끼워 넣을 수 있는지 적음(now·plan, 닫히면 지움)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let open;
  const runner = async (args) => {
    open = args.onSteer;
    args.onSteer?.({ send: async () => true });
    await gate;
    args.onSteer?.(null);
    return { text: '답', sessionId: 'S1', blocked: [] };
  };
  const { orch } = startOrch(runner);
  assert.equal(orch.live.extra(1).steer, undefined);
  orch.chat(1, '오래 걸리는 일');
  await until(() => orch.steers.has(1), '통로가 생김');
  assert.equal(orch.live.extra(1).steer, 'now');
  open({ send: async () => true, plan: true }); // 계획 승인 카드가 뜸(Codex): 보낸 말은 계획에 고칠 점
  assert.equal(orch.live.extra(1).steer, 'plan');
  assert.equal(orch.steers.get(1).plan, true);
  open({ send: async () => true });
  assert.equal(orch.live.extra(1).steer, 'now');
  release();
  await until(() => !orch.running.has(1), '끝남');
  assert.equal(orch.live.extra(1).steer, undefined);
  // 다른 실행이 연 통로는 앞 실행이 닫지 못함
  orch.steerOpen(1, { key: {}, send: async () => true, ai: 'claude' });
  orch.steerClose(1, {});
  assert.equal(orch.live.extra(1).steer, 'now');
});

test('입력칸 안내·보내기 단추는 지금 끼워 넣을 수 있는지(extra.steer)를 보고 사실대로 말함, 승인 중 끼워 넣으면 승인 칸 밑에 한 줄', () => {
  const panel = readRaw(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8'); // 번역 키 그대로 봐요
  const parts = readRaw(new URL('../src/components/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(panel, /const steerMode = working \? String\(live\.extra\?\.steer \|\| ''\) : '';/);
  // 끼워 넣을 수 없으면 "끝난 뒤 보내요", 대기 요청을 ⌘Enter 로 보내는 안내는 끼워 넣을 수 있을 때만
  assert.match(panel, /const queueHint = !steerMode \? t\('ai\.chat\.busyAfter'\)/);
  assert.match(panel, /steerMode === 'plan' \? 'ai\.chat\.sendFirstQueuedPlan' : 'ai\.chat\.sendFirstQueued'/);
  assert.match(panel, /steerMode === 'now' \? 'ai\.chat\.sendNow' : steerMode === 'plan' \? 'ai\.chat\.sendPlan' : 'ai\.chat\.sendLater'/);
  assert.match(panel, /if \(!steerFits\(item, live\.extra\) \|\| !steerMode\)/);
  // 지금 하는 일이 받지 못하면 ⌘Enter 도 실행부에 묻지 않고(알림 없이) 대기열로
  assert.match(panel, /if \(\(how === 'now' \|\| steerMode === 'plan'\) && working && steerMode\) \{/);
  assert.match(panel, /<ApprovalDock list=\{dock\}.*note=\{shownNote\} \/>/);
  assert.match(parts, /note \? <p className="hint" role="status">\{note\}<\/p> : null/);
});

test('대기 요청을 지금 통로에 넣을 수 있는지(steerFits): 끼워 넣을 수 있는 요청이고 통로의 플랫폼과 같을 때만(대기 중 플랫폼을 바꾼 요청은 끝난 뒤)', () => {
  assert.equal(steerFits({ canSteer: true, steerAi: 'codex' }, { steer: 'now', steerAi: 'codex' }), true);
  assert.equal(steerFits({ canSteer: true, steerAi: 'claude' }, { steer: 'now', steerAi: 'codex' }), false);
  assert.equal(steerFits({ steerAi: 'codex' }, { steer: 'now', steerAi: 'codex' }), false); // 첨부·인용 요청(canSteer 없음)
  assert.equal(steerFits({ canSteer: true, steerAi: 'codex' }, { steer: 'now' }), true); // 통로 플랫폼을 모르면(옛 상태) 실행부가 마지막으로 확인
  assert.equal(steerFits(null, { steer: 'now' }), false);
});

test('조정부: 통로를 열면 범위 상태에 통로의 플랫폼(steerAi)도 적고, 대기 요청 줄에도 그 요청의 플랫폼을 실음', async () => {
  const runner = async (args) => { args.onSteer?.({ send: async () => true }); await new Promise((r) => setTimeout(r, 30)); return { text: '답', sessionId: 'S1', blocked: [] }; };
  const { orch } = startOrch(runner);
  orch.chat(1, '일');
  await until(() => orch.steers.has(1), '통로');
  assert.equal(orch.live.extra(1).steerAi, orch.steers.get(1).ai);
  orch.live.setQueue(1, [{ id: 'q', kind: 'chat', steerAi: 'codex' }]);
  assert.deepEqual([orch.live.queue(1)[0].canSteer, orch.live.queue(1)[0].steerAi], [true, 'codex']);
  orch.live.setQueue(1, []);
  await until(() => !orch.running.has(1), '끝남');
  assert.equal(orch.live.extra(1).steerAi, undefined);
});

