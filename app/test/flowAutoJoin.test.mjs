// 작업 흐름 채널에 초대받았는데 이 채널의 AI 를 아직 정하지 않았으면, 채널을 열지 않아도 기본 AI 로 맞춥니다(Orchestrator.adoptDefaultAi).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/flowHarness.mjs'; // Node 용 Electron 저장소 준비
const { Orchestrator } = await import('../electron/orchestrator.mjs');

function fake({ defaultAi = 'claude', prefs = {}, local = {} } = {}) {
  const calls = [], logs = [], stored = {};
  const o = {
    epoch: 1, calls, lines: logs, stored,
    defaultAi: () => defaultAi,
    prefs: () => prefs,
    store: { room: (id) => ({ ...(local[id] || {}), ...(stored[id] || {}) }), setRoom: (id, patch) => { stored[id] = { ...(stored[id] || {}), ...patch }; } },
    conn: { api: async (method, path, body) => { calls.push([method, path, body]); return { me: { ai: body?.ai } }; } },
    logs: { appendLog: (id, e) => { logs.push([id, e.text]); return { id: logs.length, ...e }; } },
    emit() {},
  };
  return o;
}
const room = (over = {}) => ({ id: 5, kind: 'feature', flow: true, archived: false, joined: true, myAi: 'none', myAiChosen: false, myRole: 'QA', ...over });

test('초대받은 작업 흐름 채널: 고른 적 없으면 기본 AI 로 맞추되(서버가 이미 고른 값은 덮지 않음), 사람이 고른 것과 구분해 정했음은 올리지 않음', async () => {
  const o = fake();
  const rooms = [room()];
  await Orchestrator.prototype.adoptDefaultAi.call(o, rooms, 1);
  assert.deepEqual(o.calls, [['POST', '/api/rooms/5/join', { role: 'QA', ai: 'claude', onlyIfUnchosen: true, chosen: false }]]);
  assert.equal(rooms[0].myAi, 'claude');
  assert.equal(o.stored[5], undefined);
  assert.match(o.lines[0][1], /기본 플랫폼\(Claude Code\)으로 맞췄어요/);
});

test('그 사이 다른 Mac 에서 먼저 정해 서버가 바꾸지 않았으면 반영하지도 알리지도 않음', async () => {
  const o = fake();
  o.conn.api = async () => ({ me: { ai: 'none' } });
  const rooms = [room()];
  await Orchestrator.prototype.adoptDefaultAi.call(o, rooms, 1);
  assert.equal(rooms[0].myAi, 'none');
  assert.deepEqual(o.lines, []);
});

test('맞추지 않는 경우: 직접 정한 채널·이 Mac 에서 정한 채널·흐름이 꺼졌거나 기능 개발이 아닌 채널·보관 채널·옛 서버·기본 AI 없음·설정을 끔', async () => {
  const cases = [
    [fake(), room({ myAiChosen: true })],
    [fake({ local: { 5: { aiChosen: true } } }), room()],
    [fake(), room({ flow: false })],
    [fake(), room({ kind: 'discussion' })],
    [fake(), room({ archived: true })],
    [fake(), room({ myAiChosen: undefined })],
    [fake(), room({ myAi: 'codex' })],
    [fake({ defaultAi: '' }), room()],
    [fake({ defaultAi: 'none' }), room()],
    [fake({ prefs: { flowAutoJoin: false } }), room()],
  ];
  for (const [o, r] of cases) {
    await Orchestrator.prototype.adoptDefaultAi.call(o, [r], 1);
    assert.deepEqual(o.calls, [], JSON.stringify(r));
  }
});

test('맞추다 실패하면 다음 훑기에서 다시 해 볼 수 있게 정했음을 남기지 않음', async () => {
  const o = fake();
  o.conn.api = async () => { throw new Error('offline'); };
  const rooms = [room()];
  await Orchestrator.prototype.adoptDefaultAi.call(o, rooms, 1);
  assert.equal(rooms[0].myAi, 'none');
  assert.equal(o.stored[5], undefined);
});
