// 폰의 작업 기억 안내: [보기] 시트를 연 때의 지문을 [확인]이 보내요. 그사이 또 바뀌었으면 시트가 그대로 남아 그렇다고 말해요(Mac 은 app/test/memoryNotice.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';

const { WorkspaceNotes } = await load('ui/WorkspaceScreen.jsx');
const { RemoteAi } = await load('bridge/remote.js');

/** 실제 폰 다리에서 부탁(request)만 가로챈 것. answer(args) → Mac 이 돌려준 작업 공간 */
const bridge = (answer) => {
  const sent = [];
  const remote = new RemoteAi({ send() {}, me: () => null });
  remote.request = async (op, args) => { sent.push([op, args]); return { workspace: await answer(args) }; };
  return { sent, memoryOk: remote.ws.memoryOk };
};

test('폰: 시트를 연 뒤에 바뀐 것은 확인한 것이 되지 않아요', async (t) => {
  const ui = await phone(t);
  let ws = { has: true, memoryTaint: 'members', memoryMark: 'm1' };
  const mac = { mark: 'm1' };
  const b = bridge(({ mark }) => (mark === mac.mark ? { has: true } : { has: true, memoryTaint: 'members', memoryMark: mac.mark, memoryAgain: true }));
  const show = () => ui.open(WorkspaceNotes, { remote: { ws: { memoryOk: b.memoryOk } }, roomId: 7, ws, onWs: (w) => { ws = w; } });
  await show();
  await ui.press('보기');
  // 시트를 보는 사이 또 바뀜: 새 정보가 먼저 도착해도 연 때의 지문을 보내요
  mac.mark = 'm2'; ws = { ...ws, memoryMark: 'm2' };
  await show();
  await ui.press('확인');
  await show();
  assert.match(ui.text(), /확인하는 사이 작업 기억이 또 바뀌었어요/);
  assert.ok(ui.button('확인'), '시트를 닫지 않음');
  await ui.press('확인');
  await show();
  assert.equal(ui.button('확인'), null);
  assert.deepEqual(b.sent, [['ws.memoryOk', { roomId: 7, mark: 'm1' }], ['ws.memoryOk', { roomId: 7, mark: 'm2' }]]);
});

test('폰: 다 보지 못한 기억이면 바뀌었다고 하지 않고 시트를 그대로 둬, 한 번 더 누르면 지워져요', async (t) => {
  const ui = await phone(t);
  let ws = { has: true, memoryTaint: 'members', memoryMark: ' m1 ' };
  const b = bridge(({ mark }) => (mark === 'm1 ' ? { has: true } : { has: true, memoryTaint: 'members', memoryMark: 'm1 ' }));
  const show = () => ui.open(WorkspaceNotes, { remote: { ws: { memoryOk: b.memoryOk } }, roomId: 7, ws, onWs: (w) => { ws = w; } });
  await show();
  await ui.press('보기');
  await ui.press('확인');
  await show();
  assert.doesNotMatch(ui.text(), /또 바뀌었어요/);
  await ui.press('확인');
  await show();
  assert.equal(ui.button('확인'), null);
  assert.deepEqual(b.sent.map((x) => x[1].mark), [' m1 ', 'm1 ']);
});

test('폰: 지문을 주지 않는 옛 Mac 에는 전처럼 방 번호만 보내요', async (t) => {
  const ui = await phone(t);
  const b = bridge(() => ({ has: true }));
  await ui.open(WorkspaceNotes, { remote: { ws: { memoryOk: b.memoryOk } }, roomId: 7, ws: { has: true, memoryTaint: 'external' }, onWs() {} });
  await ui.press('보기');
  await ui.press('확인');
  assert.deepEqual(b.sent, [['ws.memoryOk', { roomId: 7 }]]);
});
