// 일하는 중에 끼워 넣은 내 말(steered)을 보낸 자리에 그리기: 순수 재배치(lib/steerOrder.js)·폰으로 보내는 자리(remoteAi slimEntry)·
// 조정부가 남기는 자리(streamId·afterPart, 답 줄의 steers)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldOf, placeSteers, segFold, splitParts, liveSegments, steerAnchor, shownAnswer } from '../src/lib/steerOrder.js';
import { entryFlags, entryTook } from '../src/lib/aiParts.js';
import { foldBgEdits } from '../src/lib/aiTasks.js';
import { slimEntry, slimPage } from '../electron/remoteAi.mjs';
import { withoutDeliveryRow } from '../core/delivery.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');

const tool = (id, extra = {}) => ({ id, kind: 'tool', tool: 'Read', label: '읽기', target: `${id}.js`, group: 'read', status: 'done', ...extra });
const text = (id, t) => ({ id, kind: 'text', text: t });
const at = (s) => new Date(Date.UTC(2026, 11, 21, 3, 0, s)).toISOString();
const types = (rows) => rows.map((e) => `${e.type}:${e.id}`);
const ids = (parts) => parts.map((p) => p.id);

test('한 번 끼워 넣기: 그때까지 한 일 → 끼워 넣은 말 → 그 뒤의 일·답 순서, 기록 줄 자체는 그대로', () => {
  const first = { id: 'm1', type: 'me', text: '고쳐 줘', at: at(0) };
  const steer = { id: 'm2', type: 'me', text: '테스트도', steered: true, streamId: 'c1', afterPart: 't2', at: at(20) };
  const ai = { id: 'a1', type: 'ai', text: '다 했어요', streamId: 'c1', at: at(60), took: 60e3, parts: [tool('t1'), text('t2', '먼저 읽었어요'), tool('t3'), tool('t4')] };
  const entries = [first, steer, ai];
  const snapshot = JSON.stringify(entries);
  const { rows, live } = placeSteers(entries);
  assert.deepEqual(types(rows), ['me:m1', 'aiSteps:a1~0', 'me:m2', 'ai:a1']);
  assert.deepEqual(ids(rows[1].parts), ['t1', 't2']);
  assert.deepEqual(ids(rows[3].parts), ['t3', 't4']);
  assert.deepEqual(ids(rows[3].turnParts), ['t1', 't2', 't3', 't4'], '바뀐 파일 카드는 차례 전체로 셈');
  // 도는 동안 펼친 줄이 끝난 뒤에도 펼친 채: 앞 묶음·마지막 묶음의 열쇠가 진행 칸(AiChat.jsx·폰 LiveCard)이 쓰는 것과 같음
  const during = placeSteers([first, steer], { liveStreamId: 'c1' }).live;
  const segs = liveSegments(ai.parts, during);
  assert.equal(foldOf(rows[1]), segFold('c1', segs[0].me));
  assert.equal(foldOf(rows[3]), 'c1');
  assert.equal(foldOf({ id: 'a1', turn: 'c1' }), 'c1', '폰이 받은 줄');
  assert.equal(slimEntry(ai).turn, 'c1');
  assert.equal(slimEntry({ id: 'x', type: 'ai', text: '옛 줄' }).turn, undefined);
  assert.equal(rows[2], steer, '끼워 넣은 말은 같은 줄을 그대로 씀(복사·고쳐 보내기 판단이 같음)');
  // 걸린 시간: 시작(60초 전)→끼워 넣은 때(20초)→끝(60초)
  assert.equal(rows[1].took, 20e3);
  assert.equal(rows[3].took, 40e3);
  assert.deepEqual(live, []);
  assert.equal(JSON.stringify(entries), snapshot, '기록 자료는 바꾸지 않음');
  // 고쳐 보내기·다시 하기·"답을 받지 못했어요"
  const flags = entryFlags(rows);
  assert.equal(flags.lastMe, 0, '끼워 넣은 말은 고쳐 보내기 대상이 아님');
  assert.equal(flags.lastAi, 3);
  assert.ok(flags.flags.every((f) => !f.unanswered));
  assert.deepEqual(entryTook(rows), [0, 0, 0, 40e3]);
});

test('여러 번 끼워 넣기·조각 0개·자리 조각을 찾지 못함·보조 AI 안의 조각은 부모 쪽에', () => {
  const parts = [tool('t1'), tool('ag', { group: 'agent', tool: 'Agent' }), tool('k1', { parent: 'ag' }), tool('t2'), tool('k2', { parent: 'ag' }), text('t3', '마무리')];
  const entries = [
    { id: 'm1', type: 'me', text: '시작', at: at(0) },
    { id: 's0', type: 'me', text: '맨 처음 덧붙임', steered: true, streamId: 'c9', afterPart: '', at: at(1) },
    { id: 's1', type: 'me', text: '하나', steered: true, streamId: 'c9', afterPart: 'k1', at: at(10) },
    { id: 's2', type: 'me', text: '둘', steered: true, streamId: 'c9', afterPart: 't2', at: at(20) },
    { id: 'a9', type: 'ai', text: '끝', streamId: 'c9', at: at(30), parts },
  ];
  const { rows } = placeSteers(entries);
  // 조각이 없을 때 끼워 넣은 말은 한 일 없이 바로, 빈 묶음은 줄을 만들지 않음
  assert.deepEqual(types(rows), ['me:m1', 'me:s0', 'aiSteps:a9~1', 'me:s1', 'aiSteps:a9~2', 'me:s2', 'ai:a9']);
  assert.deepEqual(ids(rows[2].parts), ['t1', 'ag', 'k1', 'k2'], '나중에 온 보조 AI 안의 조각(k2)도 부모 칸 묶음에');
  assert.deepEqual(ids(rows[4].parts), ['t2']);
  assert.deepEqual(ids(rows[6].parts), ['t3']);
  assert.equal(rows[2].took, undefined, '걸린 시간을 모르면 나누지 않음');
  // 자리 조각이 기록에서 빠졌으면(빈 글 등) 맨 끝, 자리가 거꾸로 와도 앞 자리보다 앞으로 가지 않음
  assert.deepEqual(splitParts(parts, ['nope']).map(ids), [ids(parts), []]);
  assert.deepEqual(splitParts(parts, ['t2', 't1']).map(ids), [['t1', 'ag', 'k1', 't2', 'k2'], [], ['t3']]);
  assert.deepEqual(splitParts([], ['']).map(ids), [[], []]);
});

test('자리 표시가 없는 옛 기록·다른 차례는 예전처럼(같은 배열), 오류 줄(멈춤)도 나눔', () => {
  const old = [{ id: 'm1', type: 'me', text: 'a' }, { id: 'm2', type: 'me', text: 'b', steered: true }, { id: 'a1', type: 'ai', text: 'c', streamId: 'c1', parts: [tool('t1')] }];
  assert.equal(placeSteers(old).rows, old);
  // 답 줄이 다른 차례면 옮기지 않음(그 차례의 답이 없음)
  const other = [{ id: 'm2', type: 'me', text: 'b', steered: true, streamId: 'c1', afterPart: 't1' }, { id: 'a2', type: 'ai', text: 'c', streamId: 'c2', parts: [tool('t1')] }];
  assert.deepEqual(types(placeSteers(other).rows), ['me:m2', 'ai:a2']);
  const stopped = [{ id: 'm2', type: 'me', text: 'b', steered: true, streamId: 'c1', afterPart: 't1' }, { id: 'e1', type: 'error', stopped: true, text: '멈췄어요', streamId: 'c1', parts: [tool('t1'), tool('t2')] }];
  const r = placeSteers(stopped).rows;
  assert.deepEqual(types(r), ['aiSteps:e1~0', 'me:m2', 'error:e1']);
  assert.deepEqual(ids(r[2].parts), ['t2']);
  // 차례 사이 편집 묶기(foldBgEdits)와 함께: 편집 줄은 그대로 답 줄에 붙고 나눈 마지막 줄이 가짐
  const bg = { id: 'b1', type: 'ai', auto: 'edit', undo: { files: ['a.js'] }, text: '고침' };
  const withBg = placeSteers(foldBgEdits([bg, ...stopped.slice(0, 1), { ...stopped[1], type: 'ai', stopped: false }])).rows;
  assert.ok(withBg.some((e) => e.type === 'ai' && e.id === 'e1'));
});

test('일하는 중: 그 차례에 끼워 넣은 말은 기록 줄에서 빼 진행 조각 사이에(같은 자리 규칙)', () => {
  const steer = { id: 's1', type: 'me', text: '이것도', steered: true, streamId: 'c5', afterPart: 'p2', at: at(5) };
  const entries = [{ id: 'm1', type: 'me', text: '시작' }, steer];
  const { rows, live } = placeSteers(entries, { liveStreamId: 'c5' });
  assert.deepEqual(types(rows), ['me:m1']);
  assert.deepEqual(live, [{ entry: steer, after: 'p2' }]);
  const segs = liveSegments([tool('p1'), tool('p2'), tool('p3')], live);
  assert.deepEqual(segs.map((s) => [ids(s.parts), s.me?.id || null]), [[['p1', 'p2'], 's1'], [['p3'], null]]);
  assert.deepEqual(liveSegments([tool('p1')], []).map((s) => ids(s.parts)), [['p1']]);
  // 진행이 끝나 답 줄이 오면 그 답 줄 쪽으로
  const done = placeSteers([...entries, { id: 'a5', type: 'ai', text: '끝', streamId: 'c5', parts: [tool('p1'), tool('p2'), tool('p3')] }], { liveStreamId: null });
  assert.deepEqual(types(done.rows), ['me:m1', 'aiSteps:a5~0', 'me:s1', 'ai:a5']);
  // 다른 차례가 도는 중이면 진행 칸으로 옮기지 않음
  assert.deepEqual(types(placeSteers(entries, { liveStreamId: 'c6' }).rows), ['me:m1', 'me:s1']);
});

test('끼워 넣을 때 기록할 자리: 마지막 조각 번호(빈 글 조각은 건너뜀), 조각이 없으면 빈 글', () => {
  assert.equal(steerAnchor([tool('t1'), text('t2', '  ')]), 't1');
  assert.equal(steerAnchor([tool('t1'), text('t2', '읽는 중')]), 't2');
  assert.equal(steerAnchor([]), '');
});

test('폰으로 보내는 자료: 내 말에 자리(streamId·afterPart), 답 줄에 폰 쪽 조각 번호로 바꾼 steers. 폰은 같은 함수로 그 자리에', () => {
  const steer = { id: 's1', type: 'me', text: '이것도', steered: true, streamId: 'c1', afterPart: 't2', at: at(5) };
  const ai = { id: 'a1', type: 'ai', text: '다 했어요', streamId: 'c1', at: at(9), took: 9e3, steers: [{ id: 's1', after: 't2' }],
    parts: [tool('t1'), text('t2', '먼저 읽었어요'), { id: 'e0', kind: 'text', text: '  ' }, tool('t3')] };
  const me = slimEntry(steer);
  assert.deepEqual([me.steered, me.streamId, me.afterPart], [true, 'c1', 't2']);
  assert.equal(slimEntry({ id: 'x', type: 'me', text: 'a' }).afterPart, undefined, '보통 말에는 없음');
  const slim = slimEntry(ai);
  assert.deepEqual(slim.parts.map((p) => p.id), ['p1', 'p2', 'p3']);
  assert.deepEqual(slim.steers, [{ id: 's1', after: 'p2' }]);
  // 폰: 받은 줄로 같은 재배치(폰 쪽 번호 기준)
  const phone = placeSteers([{ id: 'm1', type: 'me', text: '시작' }, me, slim]).rows;
  assert.deepEqual(types(phone), ['me:m1', 'aiSteps:a1~0', 'me:s1', 'ai:a1']);
  assert.deepEqual(ids(phone[1].parts), ['p1', 'p2']);
  assert.deepEqual(ids(phone[3].parts), ['p3']);
  // 쪽으로 보낼 때도(조각이 자리에 안 들어가 빠져도 steers 는 남아 맨 끝 규칙)
  const page = slimPage([steer, ai]);
  assert.deepEqual(page[1].steers, [{ id: 's1', after: 'p2' }]);
  // 조각 없는 답 줄·자리 조각이 없는 경우
  assert.deepEqual(slimEntry({ ...ai, parts: undefined }).steers, [{ id: 's1', after: '' }]);
  assert.deepEqual(slimEntry({ ...ai, steers: [{ id: 's1', after: 'gone' }] }).steers, [{ id: 's1', after: 'p3' }]);
  // 멈춘 줄: 글 조각도 그 자리에 보내므로(said 도 함께) 자리는 답 줄과 같은 규칙
  const stop = slimEntry({ id: 'e1', type: 'error', stopped: true, text: '멈췄어요', streamId: 'c1', steers: [{ id: 's1', after: 't2' }], parts: [tool('t1'), text('t2', '읽었어요'), tool('t3')] });
  assert.deepEqual(stop.steers, [{ id: 's1', after: 'p2' }]);
});

function startOrch(runner) {
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({});
  const logs = [];
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} } } });
  orch.on('log', (roomId, e) => logs.push(e));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, logs };
}

test('조정부: 끼워 넣은 말에 그 차례·그때 마지막 조각을 남기고, 차례의 답 줄에 자리 목록(steers)을 남김', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let args0;
  const runner = async (args) => {
    args0 = args;
    args.onPart?.(tool('t1'));
    args.onPart?.(text('t2', '읽었어요'));
    args.onSteer?.({ send: async () => true });
    await gate;
    args.onPart?.(tool('t3'));
    args.onSteer?.(null);
    return { text: '답', sessionId: 'S1', blocked: [] };
  };
  const { orch, logs } = startOrch(runner);
  orch.chat(1, '오래 걸리는 일');
  await until(() => orch.steers.has(1) && orch.live.parts(1).length === 2, '조각 두 개와 통로');
  assert.deepEqual(await orch.steer(1, '이것도'), { ok: true });
  const steered = logs.find((e) => e.steered);
  assert.equal(steered.streamId, orch.live.streamId(1));
  assert.equal(steered.afterPart, 't2');
  release();
  await until(() => logs.some((e) => e.type === 'ai'), '답');
  const ai = logs.find((e) => e.type === 'ai');
  assert.equal(ai.streamId, steered.streamId);
  assert.deepEqual(ai.steers, [{ id: steered.id, after: 't2' }]);
  assert.ok(args0);
  const { rows } = placeSteers(logs);
  assert.deepEqual(rows.map((e) => e.type), ['me', 'aiSteps', 'me', 'ai']);
  assert.deepEqual(ids(rows.at(-1).parts), ['t3']);
  // 다음 차례의 답에는 지난 자리를 붙이지 않음
  assert.deepEqual(orch.steersOf(1, steered.streamId), {});
});


// 끼워 넣기를 한 번 받는 실행부: 조각 두 개 → 통로 열기 → (gate) → 조각 하나 더. fail 이면 조각 없이 실패
function steerRunner({ fail = false, parts = true } = {}) {
  const st = { calls: 0 };
  st.gate = new Promise((r) => { st.release = r; });
  st.run = async (args) => {
    st.calls += 1;
    if (st.calls > 1 && st.after) return st.after(args);
    if (parts) { args.onPart?.(tool('t1')); args.onPart?.(text('t2', '읽었어요')); }
    args.onSteer?.({ send: async () => true });
    await st.gate;
    args.onSteer?.(null);
    if (fail) throw new Error('터짐');
    if (parts) args.onPart?.(tool('t3'));
    return { text: '답', texts: ['답'], sessionId: 'S1', blocked: [] };
  };
  return st;
}

test('조정부: 스스로 이은 답(liveTurn)·한도 뒤 이어 하기·요약 등 모든 답 줄이 같은 길(appendTurn)로 자리 목록을 실음', async () => {
  for (const kind of ['liveTurn', 'resume']) {
    const st = steerRunner();
    const { orch, logs } = startOrch(st.run);
    try {
      if (kind === 'liveTurn') orch.liveTurn(1); else orch.resumeAfterLimit(1, { n: 1 });
      await until(() => orch.steers.has(1) && orch.live.parts(1).length === 2, `${kind}: 통로`);
      assert.deepEqual(await orch.steer(1, '이것도'), { ok: true });
      st.release();
      await until(() => logs.some((e) => e.type === 'ai'), `${kind}: 답`);
      const steered = logs.find((e) => e.steered);
      const ai = logs.find((e) => e.type === 'ai');
      assert.equal(ai.auto, kind === 'liveTurn' ? true : 'resume');
      assert.deepEqual(ai.steers, [{ id: steered.id, after: 't2' }], `${kind}: 답 줄에 자리`);
      assert.equal(orch.steerSpots.size, 0);
      // 폰도 같은 자리(옛 순서로 그렸다가 끝날 때 뛰지 않음)
      const phone = placeSteers(logs.map((e) => slimEntry(e))).rows;
      assert.deepEqual(phone.filter((e) => e.type !== 'session').map((e) => e.type), ['aiSteps', 'me', 'ai']);
    } finally { orch.stop(); }
  }
  // 넘겨받은 요청·흐름 작업·요약의 답 줄도 같은 길(실제 흐름은 무거워 쓰는 곳을 봄)
  const fs = await import('node:fs');
  const read = (f) => fs.readFileSync(new URL(`../electron/${f}`, import.meta.url), 'utf8');
  for (const f of ['orchestrator.mjs', 'flowRunner.mjs', 'soloRunner.mjs']) {
    const src = read(f);
    const direct = [...src.matchAll(/appendLog\((?:roomId|scope|key), \{\s*type: ?'(?:ai|error)'[^\n]*\bstreamId\b/g)];
    assert.deepEqual(direct.map((m) => m[0].slice(0, 80)), [], `${f}: 차례의 답 줄은 appendTurn 으로`);
  }
  assert.equal((read('flowRunner.mjs').match(/o\.appendTurn\(roomId, \{/g) || []).length, 3, '흐름 작업 답 줄 셋');
  assert.match(read('orchestrator.mjs'), /const row = this\.appendTurn\(roomId, \{ type: 'ai', text: withoutActivity\(text\), streamId,[^\n]*handoff:/);
});

test('조정부: 답 줄 없이 끝난 차례·로그아웃·방에서 빠짐은 자리를 비우고, 보내는 사이 차례가 바뀌면 자리를 남기지 않음', async () => {
  // 조각 없이 실패(오류 줄에 조각·streamId 없음): 차례가 끝날 때 비움 → 다음 차례 답에 붙지 않음
  const st = steerRunner({ fail: true, parts: false });
  st.after = async () => ({ text: '다음 답', texts: ['다음 답'], sessionId: 'S1', blocked: [] });
  const { orch, logs } = startOrch(st.run);
  orch.on('error', () => {}); // 실패 알림(이 시험은 기록 줄만 봄)
  try {
    orch.chat(1, '오래 걸리는 일').catch(() => {});
    await until(() => orch.steers.has(1), '통로');
    assert.deepEqual(await orch.steer(1, '이것도'), { ok: true });
    assert.equal(logs.find((e) => e.steered).afterPart, '', '조각이 없을 때는 맨 앞');
    assert.equal(orch.steerSpots.size, 1);
    st.release();
    await until(() => logs.some((e) => e.type === 'error') && !orch.running.has(1), '실패 줄');
    assert.equal(orch.steerSpots.size, 0, '답 줄 없이 끝난 차례의 자리를 비움');
    await orch.chat(1, '다음');
    assert.equal(logs.filter((e) => e.type === 'ai').at(-1).steers, undefined);
    // 로그아웃(stop)·방에서 빠짐(stopRoomWork)
    orch.steerSpots.set(1, { streamId: 'cX', list: [{ id: 'z', after: '' }] });
    await orch.stopRoomWork(1, 'access');
    assert.equal(orch.steerSpots.has(1), false);
    orch.steerSpots.set(2, { streamId: 'cY', list: [] });
  } finally { orch.stop(); }
  assert.equal(orch.steerSpots.size, 0, '로그아웃하면 모두 비움');
  // 보내는 사이 차례가 끝나고 다음 차례가 시작됨: 그 말에 자리를 남기지 않음(그 뒤 차례에 끼워 그리지 않게)
  const o2 = Object.create(Orchestrator.prototype);
  let sid = 'c1';
  o2.live = { streamId: () => sid, parts: () => [tool('t1')] };
  assert.deepEqual(o2.steerSpot(1, 'c1'), { streamId: 'c1', afterPart: 't1' });
  sid = 'c2';
  assert.deepEqual(o2.steerSpot(1, 'c1'), {});
  sid = null;
  assert.deepEqual(o2.steerSpot(1, 'c1'), {});
});

test('되돌린 차례는 나눈 줄도 흐리게, 빈 묶음의 시간은 다음 묶음에(합 = 전체), 뺀 단계 표시는 첫 말풍선 위에', () => {
  const s1 = { id: 's1', type: 'me', text: '하나', steered: true, streamId: 'c1', afterPart: '', at: at(10) };
  const s2 = { id: 's2', type: 'me', text: '둘', steered: true, streamId: 'c1', afterPart: 't1', at: at(25) };
  const ai = { id: 'a1', type: 'ai', text: '끝', streamId: 'c1', at: at(60), took: 60e3, rewound: true, parts: [tool('t1'), tool('t2')] };
  const { rows } = placeSteers([s1, s2, ai]);
  assert.deepEqual(types(rows), ['me:s1', 'aiSteps:a1~1', 'me:s2', 'ai:a1']);
  assert.equal(rows[1].rewound, true);
  assert.equal(rows[1].took, 25e3, '앞의 빈 묶음(0~10초) 시간을 더함');
  assert.equal(rows[3].took, 35e3);
  assert.equal(rows.reduce((n, e) => n + (Number(e.took) || 0), 0), 60e3, '나눈 시간의 합 = 차례 전체');
  // 가운데 빈 묶음(같은 자리에 두 번)
  const s3 = { ...s2, id: 's3', at: at(40) };
  const r2 = placeSteers([s1, s2, s3, { ...ai, rewound: undefined }]).rows;
  assert.deepEqual(types(r2), ['me:s1', 'aiSteps:a1~1', 'me:s2', 'me:s3', 'ai:a1']);
  assert.equal(r2[1].rewound, undefined);
  assert.equal(r2.reduce((n, e) => n + (Number(e.took) || 0), 0), 60e3);
  assert.equal(r2[4].took, 35e3, '빈 묶음(25~40초)은 마지막 줄에');
  // 폰: 첫 자리가 뺀 단계 안이면 첫 묶음이 비어도 "앞의 N단계 생략" 줄이 말풍선 위에
  const phone = placeSteers([{ ...s1, afterPart: undefined }, { id: 'a1', type: 'ai', text: '끝', parts: [tool('p1')], partsDropped: 70, counts: { read: 70 }, steers: [{ id: 's1', after: '' }] }]).rows;
  assert.deepEqual(types(phone), ['aiSteps:a1~0', 'me:s1', 'ai:a1']);
  assert.deepEqual([phone[0].parts.length, phone[0].partsDropped, phone[0].counts], [0, 70, { read: 70 }]);
  assert.equal(phone[2].partsDropped, undefined);
  // 일하는 중(폰): 자리가 폰이 받지 않은(앞에서 뺀) 조각이면 맨 앞
  const live = [{ entry: s1, after: 'gone' }];
  assert.deepEqual(liveSegments([tool('x9')], live, { dropped: new Set(['gone']) }).map((s) => ids(s.parts)), [[], ['x9']]);
  assert.deepEqual(liveSegments([tool('x9')], live).map((s) => ids(s.parts)), [['x9'], []], '모르는 자리는 예전처럼 맨 끝');
});

test('폰: 한 차례에 끼워 넣은 말이 21개를 넘어도 모두 그 자리에(자리 목록 200개까지)', () => {
  const parts = Array.from({ length: 30 }, (_, i) => tool(`t${i}`));
  const steers = Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, after: `t${i}` }));
  const mes = steers.map((x, i) => ({ id: x.id, type: 'me', text: `말${i}`, steered: true, streamId: 'c1', afterPart: x.after }));
  const ai = { id: 'a1', type: 'ai', text: '끝', streamId: 'c1', steers, parts };
  const slim = slimEntry(ai);
  assert.equal(slim.steers.length, 25);
  assert.deepEqual(slim.steers.at(-1), { id: 's24', after: 'p25' });
  const rows = placeSteers([...mes.map((e) => slimEntry(e)), slim]).rows;
  assert.deepEqual(rows.filter((e) => e.type === 'me').map((e) => e.id), steers.map((x) => x.id));
  assert.equal(rows.at(-2).id, 's24', '마지막 말은 마지막 묶음 앞');
  assert.equal(rows.at(-3).type, 'aiSteps');
  assert.deepEqual(ids(rows.at(-1).parts), ['p26', 'p27', 'p28', 'p29', 'p30']);
  assert.equal(rows.filter((e) => e.type === 'aiSteps').length, 25);
});

test('끝나는 순간: 일하는 중에 그린 나눔과 끝난 줄의 나눔이 같음(Mac 원래 번호·폰 번호·할 일 조각에 끼워 넣음)', () => {
  const todo = { id: 'td', kind: 'todo', items: [{ text: '읽기', status: 'done' }] };
  const parts = [tool('t1'), todo, tool('t2'), text('t3', '거의'), tool('t4')];
  const steer = { id: 's1', type: 'me', text: '이것도', steered: true, streamId: 'c1', afterPart: steerAnchor(parts.slice(0, 2)), at: at(5) };
  assert.equal(steer.afterPart, 'td', '할 일 조각 뒤에 끼워 넣음');
  // 일하는 중(Mac): 나눈 뒤에 할 일을 거름 → 끝난 줄과 같은 자리
  const { live } = placeSteers([steer], { liveStreamId: 'c1' });
  const working = liveSegments(parts, live).map((s) => ids(s.parts.filter((p) => p.kind !== 'todo')));
  const ai = { id: 'a1', type: 'ai', text: '끝', streamId: 'c1', at: at(9), took: 9e3, steers: [{ id: 's1', after: 'td' }], parts };
  const done = placeSteers([steer, ai]).rows;
  assert.deepEqual(working, [['t1'], ['t2', 't3', 't4']]);
  assert.deepEqual([ids(done[0].parts), ids(done[2].parts)], [['t1', 'td'], ['t2', 't3', 't4']]);
  // 폰: 받은 번호로 같은 자리
  const phone = placeSteers([slimEntry(steer), slimEntry(ai)]).rows;
  assert.deepEqual(types(phone), ['aiSteps:a1~0', 'me:s1', 'ai:a1']);
  assert.deepEqual([ids(phone[0].parts), ids(phone[2].parts)], [['p1', 'p2'], ['p3', 'p4', 'p5']]);
});

test('끼워 넣은 말에 따로 답한 차례(답이 여럿): 앞 묶음에 보인 첫 답은 마지막 줄에 다시 그리지 않음(글 text 는 그대로)', () => {
  // Claude: 첫 답(A)을 쓴 뒤 끼워 넣은 말을 받아 따로 답(B). 기록 줄 글은 A\n\nB, 조각에는 A 가 남음(끝 답 B 만 뺌, feed.mjs finalParts)
  const A = '첫 요청은 다 했어요.';
  const B = '테스트도 돌렸어요.';
  const steer = { id: 's1', type: 'me', text: '테스트도', steered: true, streamId: 'c1', afterPart: 'tA', at: at(30) };
  const ai = { id: 'a1', type: 'ai', text: `${A}\n\n${B}`, answerTexts: [A, B], streamId: 'c1', at: at(60), took: 60e3, steers: [{ id: 's1', after: 'tA' }], parts: [tool('t1'), text('tA', A), tool('t2')] };
  const rows = placeSteers([steer, ai]).rows;
  assert.deepEqual(types(rows), ['aiSteps:a1~0', 'me:s1', 'ai:a1']);
  assert.equal(rows[2].shownText, B, '첫 답은 앞 묶음(말풍선 위)에 한 번만');
  assert.equal(rows[2].text, `${A}\n\n${B}`, '복사·공유·투표 제안은 원래 글');
  assert.deepEqual(rows[2].answerTexts, [A, B]);
  // 끼워 넣은 말이 첫 답보다 먼저여도(첫 답이 마지막 묶음 안에 보임) 첫 답은 한 번만. 말을 끼워 넣지 않고 답이 여럿인 차례도
  const early = placeSteers([{ ...steer, afterPart: 't1' }, { ...ai, steers: [{ id: 's1', after: 't1' }] }]).rows;
  assert.deepEqual([early.at(-1).shownText, ids(early.at(-1).parts)], [B, ['tA', 't2']]);
  const early2 = slimEntry({ ...ai, steers: [{ id: 's1', after: 't1' }] });
  assert.deepEqual([early2.shownFrom, early2.shown], [undefined, { from: A.length + 2, hide: [] }], '1.0.0 폰은 그 글을 접으므로 답 줄에 그대로 둠');
  assert.equal(placeSteers([slimEntry({ ...steer, afterPart: 't1' }), early2]).rows.at(-1).shownText, B);
  const { steers, ...alone } = ai;
  for (const rows1 of [placeSteers([alone]).rows, placeSteers([slimEntry(alone)]).rows]) {
    assert.deepEqual(types(rows1), ['ai:a1']);
    assert.deepEqual([rows1[0].shownText, rows1[0].parts.length], [B, 3]);
  }
  // 답 뒤에 일이 이어진 앞 묶음, 말을 둘 끼워 넣은 차례
  const C = '셋째 답이에요.';
  const many = { ...alone, text: [A, B, C].join('\n\n'), answerTexts: [A, B, C], parts: [tool('t1'), text('tA', A), tool('t2'), text('tB', B), tool('t3')] };
  const s2 = { ...steer, id: 's2', at: at(40) };
  for (const spots of [[['s1', 't1'], ['s2', 't2']], [['s1', 't2'], ['s2', 't3']]]) {
    const at2 = new Map(spots);
    const row2 = { ...many, steers: spots.map(([id, after]) => ({ id, after })) };
    const said2 = [steer, s2].map((x) => ({ ...x, afterPart: at2.get(x.id) }));
    for (const rows2 of [placeSteers([...said2, row2]).rows, placeSteers([...said2, row2].map((x) => slimEntry(x))).rows]) assert.equal(rows2.at(-1).shownText, C);
  }
  // 첫 답이 폰의 글 상한보다 길면 마지막 줄에 실리지 않는 뒤의 답은 제자리에 남음(모든 답이 폰에서도 한 번은 보임)
  const long = '가'.repeat(25000);
  const big = { ...alone, text: [long, B, C].join('\n\n'), answerTexts: [long, B, C], parts: [text('tA', long), tool('t2'), text('tB', B), tool('t3')], steers: [{ id: 's1', after: 't2' }] };
  const inPhone = placeSteers([{ ...steer, afterPart: 't2' }, big].map((x) => slimEntry(x))).rows;
  assert.deepEqual(inPhone.flatMap((r) => (r.parts || []).filter((p) => p.kind === 'text').map((p) => p.text)), [B]);
  assert.ok(inPhone.at(-1).text.startsWith('가가'));
  const plain = { ...alone, parts: [tool('t1')] };
  assert.equal(placeSteers([plain]).rows[0], plain, '조각에 앞의 답이 없으면 줄을 바꾸지 않음');
  // 폰(같은 짧은 답): Mac 이 판단한 결과만 받음(답 글 묶음은 보내지 않음)
  const slim = slimEntry(ai);
  assert.equal(slim.answerTexts, undefined);
  assert.equal(slim.shownFrom, A.length + 2);
  assert.equal(slim.hideParts, undefined);
  assert.equal(slimEntry({ ...ai, steers: undefined }).shownFrom, undefined, '끼워 넣은 말이 없으면 보내지 않음');
  const phone = placeSteers([slimEntry(steer), slim]).rows;
  assert.equal(phone.at(-1).shownText, B);
  assert.equal(phone.at(-1).text, `${A}\n\n${B}`);
  // 폰이 끼워 넣은 말 일부를 아직 받지 않음(지난 쪽): 1.0.0 Mac 의 판단(shownFrom·hideParts)은 쓰지 않고 예전처럼 전체 글, 새 판단(shown)은 그대로 씀
  const s0 = { ...steer, id: 's0', afterPart: 't1', at: at(10) };
  const two = slimEntry({ ...ai, steers: [{ id: 's0', after: 't1' }, { id: 's1', after: 'tA' }] });
  assert.equal(two.shownFrom, A.length + 2);
  assert.equal(placeSteers([slimEntry(s0), slimEntry(steer), two]).rows.at(-1).shownText, B, '모두 받았으면 Mac 의 판단대로');
  assert.equal(placeSteers([slimEntry(steer), two]).rows.at(-1).shownText, B);
  const partial = placeSteers([slimEntry(steer), { ...two, shown: undefined }]).rows;
  assert.deepEqual(types(partial), ['aiSteps:a1~0', 'me:s1', 'ai:a1']);
  assert.equal(partial.at(-1).shownText, undefined);
  assert.equal(partial.at(-1).text, `${A}\n\n${B}`);
  const hidden = placeSteers([slimEntry(steer), { ...two, shown: undefined, shownFrom: undefined, hideParts: ['p2'] }]).rows;
  assert.ok(hidden[0].parts.some((p) => p.id === 'p2'), '잘린 조각도 빼지 않음');
});

test('답이 여럿: 폰의 긴 첫 답(잘린 조각)·우연히 같은 중간 글·같은 문장 반복', () => {
  const B = '테스트도 돌렸어요.';
  const steer = { id: 's1', type: 'me', text: '테스트도', steered: true, streamId: 'c1', afterPart: 'tA', at: at(30) };
  // 폰 긴 첫 답(3000자): 중간 글 자리가 모자라 조각이 잘리면 → 앞 묶음의 잘린 조각을 빼고 마지막 줄에 A 전체를 둠(자리가 있으면 Mac 과 같이 온전히)
  const long = '가'.repeat(3000);
  const ai = { id: 'a1', type: 'ai', text: `${long}\n\n${B}`, answerTexts: [long, B], streamId: 'c1', at: at(60), took: 60e3, steers: [{ id: 's1', after: 'tA' }], parts: [tool('t1'), text('tA', long), tool('t2')] };
  assert.deepEqual([slimEntry(ai).parts[1].cut, slimEntry(ai).shownFrom], [undefined, long.length + 2]);
  const slim = slimEntry(ai, 20000, { texts: 500 });
  assert.equal(slim.parts[1].cut, true);
  assert.equal(slim.shownFrom, undefined);
  assert.deepEqual(slim.hideParts, ['p2']);
  const phone = placeSteers([slimEntry(steer), slim]).rows;
  assert.deepEqual(types(phone), ['aiSteps:a1~0', 'me:s1', 'ai:a1']);
  assert.deepEqual(ids(phone[0].parts), ['p1'], '잘린 첫 답 조각은 앞 묶음에서 뺌');
  assert.equal(phone[2].shownText, undefined);
  assert.equal(phone[2].text, `${long}\n\n${B}`, '첫 답 전체가 마지막 줄에 남음');
  // Mac(같은 기록): 조각이 잘리지 않아 앞 묶음에 A 전체, 마지막 줄은 B
  const mac = placeSteers([steer, ai]).rows;
  assert.equal(mac[0].parts.find((p) => p.id === 'tA').text, long);
  assert.equal(mac[2].shownText, B);
  // 우연히 같은 중간 글: 앞 묶음 끝의 글이 아닌 중간 글('확인했어요.')이 끝 답과 같아도 끝 답은 남음
  const OK = '확인했어요.';
  const mid = { id: 'a2', type: 'ai', text: `${'첫 답'}\n\n${OK}`, answerTexts: ['첫 답', OK], streamId: 'c1', at: at(60), took: 60e3, steers: [{ id: 's1', after: 't2' }], parts: [text('m1', OK), tool('t2'), tool('t3')] };
  const r = placeSteers([{ ...steer, afterPart: 't2' }, mid]).rows;
  assert.equal(r.at(-1).shownText, undefined, '끝 답은 절대 빼지 않음');
  // 앞 묶음 끝의 글이 끝 답과 같아도(첫 답과는 다름) 앞에서부터만 견주므로 빼지 않음
  const endSame = { ...mid, parts: [tool('t1'), text('m2', OK), tool('t3')], steers: [{ id: 's1', after: 'm2' }] };
  assert.equal(placeSteers([{ ...steer, afterPart: 'm2' }, endSame]).rows.at(-1).shownText, undefined);
  // 같은 문장 반복(첫 답 = 끝 답): 첫 답만 빼고 끝 답은 남김
  const same = { ...mid, text: `${OK}\n\n${OK}`, answerTexts: [OK, OK], parts: [tool('t1'), text('m2', OK), tool('t3')], steers: [{ id: 's1', after: 'm2' }] };
  const rs = placeSteers([{ ...steer, afterPart: 'm2' }, same]).rows;
  assert.equal(rs.at(-1).shownText, OK);
  assert.equal(rs.at(-1).text, `${OK}\n\n${OK}`);
  // 순수 함수: 마지막 답은 남기고, 잘린 조각 뒤의 맞은 조각도 앞 묶음에서 뺌(글은 앞에서부터만 뺌)
  const three = ['하나', '둘', '셋'];
  assert.deepEqual(shownAnswer([[text('x', '하나')], [text('y', '둘')], [text('z', '셋')]], three), { from: '하나'.length + 2 + '둘'.length + 2, hide: [] });
  assert.deepEqual(shownAnswer([[{ ...text('x', '하'), cut: true }], [text('y', '둘')]], three), { from: 0, hide: ['x', 'y'] });
  assert.deepEqual(shownAnswer([[text('x', '하나'), tool('t9')]], three), { from: 0, hide: [] }, '끝이 글이 아닌 묶음은 견주지 않음');
});

test('끼워 넣은 말 뒤의 답이 전달 항목 목록뿐이면: 앞 묶음에 보인 답을 마지막 줄에 다시 그리지 않음(Mac·폰, 복사할 글은 그대로)', () => {
  const list = '```deliver\n{"items":[{"n":1,"to":"all","text":"확인","must":true}]}\n```';
  const steer = { id: 's1', type: 'me', text: '이것도', steered: true, streamId: 'c1', afterPart: 'tA', at: at(30) };
  const row = (texts, parts) => withoutDeliveryRow({ id: 'a1', type: 'ai', text: texts.join('\n\n'), answerTexts: texts, streamId: 'c1', at: at(60), steers: [{ id: 's1', after: 'tA' }], parts });
  const ai = row(['첫 답', list], [text('tA', '첫 답'), text('tB', list)]);
  for (const rows of [placeSteers([steer, ai]).rows, placeSteers([slimEntry(steer), slimEntry(ai)]).rows]) {
    assert.deepEqual(types(rows), ['aiSteps:a1~0', 'me:s1', 'ai:a1']);
    assert.deepEqual([rows[0].parts.map((p) => p.text), rows[2].shownText, rows[2].text], [['첫 답'], '', '첫 답']);
  }
  // 앞 묶음에 보이지 않았으면 마지막 줄에 그대로, 폰에서 글이 잘린 줄도 그대로
  assert.equal(placeSteers([steer, row(['첫 답', list], [tool('tA')])]).rows.at(-1).shownText, undefined);
  assert.equal(placeSteers([slimEntry(steer), { ...slimEntry(ai), cut: true }]).rows.at(-1).shownText, undefined);
});

test('Mac 대화 칸(AiChat): 끝난 차례·일하는 중 모두 끼워 넣은 말이 그 자리에, 옛 기록은 예전처럼(ko·en)', async () => {
  const { build } = await import('esbuild');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-steer-order-'));
  try {
    const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
    const entry = path.join(dir, 'entry.jsx');
    fs.writeFileSync(entry, [
      `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
      `export { AiChat } from ${JSON.stringify(src('components/AiChat.jsx'))};`,
      `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
    ].join('\n'));
    const out = path.join(dir, 'bundle.mjs');
    await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
    globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
    const m = await import(pathToFileURL(out).href);
    const React = (await import('react')).default;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const draw = (locale, props) => { m.setLocale(locale); try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(m.AiChat, props))); } finally { m.setLocale('ko'); } };
    const api = new Proxy({ folder: '/w', home: false, scope: { kind: 'solo', key: 'k1' } }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
    const chat = (extra) => ({ api, scopeKey: 'k1', ai: 'claude', ready: true, working: false, activity: null, entries: [], live: { on: false, parts: [], queue: [] }, approvals: [], draftKey: 'k1', folder: '/w', loaded: true, onToast() {}, ...extra });
    const before = (html, a, b) => { const i = html.indexOf(a); const j = html.indexOf(b); assert.ok(i >= 0 && j >= 0 && i < j, `${a} 가 ${b} 보다 위`); };
    const first = { id: 'm1', type: 'me', text: '첫 요청', at: at(0) };
    const steer = { id: 's1', type: 'me', text: '테스트도 돌려 줘', steered: true, streamId: 'c1', afterPart: 't2', at: at(20) };
    const ai = { id: 'a1', type: 'ai', text: '다 했어요', streamId: 'c1', at: at(60), took: 60e3, parts: [tool('t1'), text('t2', '먼저 읽었어요'), tool('t3'), { id: 'd1', kind: 'diff', file: 'a.js', path: '/w/a.js', added: 2, removed: 1, diff: '+x', status: 'done' }] };
    const done = draw('ko', chat({ entries: [first, steer, ai] }));
    before(done, 't1.js 읽음', '먼저 읽었어요');
    before(done, '먼저 읽었어요', '테스트도 돌려 줘');
    before(done, '테스트도 돌려 줘', '파일 1개 읽음, 파일 1개 고침');
    before(done, '파일 1개 읽음, 파일 1개 고침', '다 했어요');
    before(done, '다 했어요', 'class="ai-reply-took"');
    assert.match(done, /진행 중에 보냄/);
    assert.equal((done.match(/data-kind="aiSteps"/g) || []).length, 1);
    assert.equal((done.match(/class="ai-reply-actions last"/g) || []).length, 1, '답 동작 줄은 차례의 마지막 줄에만');
    assert.match(draw('en', chat({ entries: [first, steer, ai] })), /Sent while working/);
    // 일하는 중: 그때까지 한 일 다음에 내 말, 그 뒤의 일은 그 아래
    const live = { on: true, streamId: 'c1', startedAt: Date.now() - 5000, parts: [tool('t1'), text('t2', '먼저 읽었어요'), tool('t3', { status: 'running', target: 'test.js' })], queue: [] };
    const working = draw('ko', chat({ working: true, activity: { text: 'x' }, entries: [first, steer], live }));
    before(working, '첫 요청', '먼저 읽었어요');
    before(working, '먼저 읽었어요', '테스트도 돌려 줘');
    before(working, '테스트도 돌려 줘', '파일을 읽는 중');
    assert.ok(!working.includes('test.js'), '간단히 보기: 마지막 말 뒤에 도는 일은 하는 중 줄을 눌러서 봐요');
    assert.equal((working.match(/class="ai-reply live"/g) || []).length, 2);
    // 할 일 조각 뒤에 끼워 넣음: 일하는 중에도(할 일은 입력칸 위 줄로 빠져도) 끝난 모양과 같은 자리
    const todoLive = { ...live, parts: [tool('t1'), { id: 'td', kind: 'todo', items: [{ text: '읽기', status: 'running' }] }, tool('t3', { status: 'running', target: 'later.js' })] };
    const todoSteer = { ...steer, afterPart: 'td' };
    const todoWorking = draw('ko', chat({ working: true, activity: { text: 'x' }, entries: [first, todoSteer], live: todoLive }));
    before(todoWorking, 't1.js 읽음', '테스트도 돌려 줘');
    before(todoWorking, '테스트도 돌려 줘', 'class="turn-card"');
    // 되돌린 차례: 나눈 앞 묶음도 흐리게
    const rew = draw('ko', chat({ entries: [first, { ...steer, rewound: true }, { ...ai, rewound: true }] }));
    assert.equal((rew.match(/class="ai-reply rewound"/g) || []).length, 2);
    // 끝나는 순간 펼침이 이어지게: 앞 묶음의 안쪽 칸은 차례 번호(streamId), 접은 줄만 묶음마다
    const chatSrc = fs.readFileSync(src('components/AiChat.jsx'), 'utf8');
    assert.match(chatSrc, /e\.type === 'aiSteps'\) return <div[^\n]*<TurnParts parts=\{entryParts\(e\)\} sid=\{sid\} foldKey=\{foldOf\(e\)\}/);
    assert.match(fs.readFileSync(src('components/AiParts.jsx'), 'utf8'), /<TurnFlow parts=\{parts\} sid=\{sid\} foldKey=\{foldKey\}/);
    // 답이 여럿: 그린 글은 앞 묶음에 보인 첫 답을 빼고, [복사]는 원래 글 전체(useCopy 가 받는 글 = e.text, 소스로 확인)
    const multi = draw('ko', chat({ entries: [first, { ...steer, afterPart: 't2' }, { ...ai, text: '먼저 읽었어요\n\n다 했어요', answerTexts: ['먼저 읽었어요', '다 했어요'], steers: [{ id: 's1', after: 't2' }] }] }));
    assert.equal((multi.match(/먼저 읽었어요/g) || []).length, 1, '첫 답은 한 번만 보임');
    before(multi, '테스트도 돌려 줘', '다 했어요');
    assert.match(chatSrc, /: e\.shownText \?\? e\.text\)\} className="ai-text chat-prose ai-answer-prose"/);
    assert.match(chatSrc, /parseActivityDraft\(e\.text\)/);
    assert.match(chatSrc, /original: e\.text/);
    assert.match(chatSrc, /runCopy\(activityPlainText\(e\.text \|\| '', t\)\)/);
    // 옛 기록(자리 표시 없음): 예전처럼 답 줄 위
    const oldSteer = { id: 's1', type: 'me', text: '테스트도 돌려 줘', steered: true, at: at(20) };
    const old = draw('ko', chat({ entries: [first, oldSteer, { ...ai, streamId: undefined }] }));
    before(old, '테스트도 돌려 줘', 't1.js 읽음');
    assert.equal((old.match(/class="ai-reply-took"/g) || []).length, 1);
    assert.doesNotMatch(old, /aiSteps/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
