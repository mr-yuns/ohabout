// 채널을 나가거나 삭제할 때 내 Mac 에서 끊기는 백그라운드 작업·되풀이를 폰의 확인 시트도 말해요(Mac 은 app/test/leaveStops.test.mjs). 보관은 아무것도 끊지 않아 말하지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';

const { useRoomActions } = await load('ui/RowActions.jsx');
const row = { id: 7, title: '기획', memberCount: 3, joined: true };
const LINE = /백그라운드 작업 2개와 되풀이 1개가 멈춰요/;

async function open(t, stops) {
  const v = await phone(t);
  const asked = [], sent = [];
  const room = {
    api: async (method, path) => { sent.push([method, path]); return { openRequests: [{ targetUserId: 1 }] }; },
    remote: { ws: { stops: async (id) => { asked.push(id); return stops(); } } }, drafts: { list: () => [], get: () => null, set() {}, remove() {}, leaving: () => () => {} },
  };
  let acts;
  await v.open(function Probe() { acts = useRoomActions({ c: { room, user: { id: 1 }, toast() {}, refreshAll() {}, go() {} } }); return acts.elements; }, {});
  t.after(() => v.run(() => new Promise((ok) => { setTimeout(ok, 400); }))); // 시트가 닫히며 움직이는 것까지
  const act = async (id) => { await v.run(() => acts.run(row, id)); await v.run(() => new Promise((ok) => { setTimeout(ok, 20); })); };
  return { ...v, asked, sent, act };
}

test('나가기: 끊기는 것이 있으면 닫히는 요청의 말과 함께 한 줄로 말함', async (t) => {
  const v = await open(t, () => ({ jobs: 2, repeats: 1 }));
  await v.act('leave');
  assert.match(v.text(), LINE);
  assert.match(v.text(), /내 판정을 기다리는 요청은 닫혀요/);
  assert.deepEqual(v.asked, [7]);
});

test('삭제도 같음', async (t) => {
  const v = await open(t, () => ({ jobs: 2, repeats: 1 }));
  await v.act('deleteRoom');
  assert.match(v.text(), LINE);
});

test('답하는 중이면 하던 일도 멈춘다고 말함', async (t) => {
  const v = await open(t, () => ({ work: true, jobs: 1, repeats: 0 }));
  await v.act('leave');
  assert.match(v.text(), /하던 일과 백그라운드 작업 1개가 멈춰요/);
});

for (const [what, id, stops, ask] of [
  ['보관은 끊는 것이 없어', 'archive', () => ({ jobs: 2, repeats: 1 }), /보관할까요/],
  ['끊기는 것이 없으면', 'leave', () => null, /나갈까요/],
  ['Mac 에 닿지 않으면', 'leave', () => { throw new Error('offline'); }, /나갈까요/],
]) {
  test(`${what} 멈춘다고 말하지 않음`, async (t) => {
    const v = await open(t, stops);
    await v.act(id);
    assert.match(v.text(), ask);
    assert.doesNotMatch(v.text(), /멈춰요/);
  });
}

test('시트가 뜬 뒤에 끊기는 것이 붙으면, 새 글을 읽기 전에 누른 것은 받지 않음', async (t) => {
  let give;
  const v = await open(t, () => new Promise((ok) => { give = ok; }));
  await v.act('leave');
  assert.match(v.text(), /나갈까요/);
  const before = v.sent.length, wait = (ms) => v.run(() => new Promise((ok) => { setTimeout(ok, ms); }));
  await wait(450);
  await v.run(() => give({ jobs: 2, repeats: 1 }));
  assert.match(v.text(), LINE);
  await v.press('나가기').catch(() => {});
  assert.equal(v.sent.length, before);
  await wait(450);
  await v.press('나가기');
  await wait(20);
  assert.deepEqual(v.sent.at(-1), ['POST', '/api/rooms/7/leave']);
});
