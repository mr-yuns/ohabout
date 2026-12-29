// 폰 다듬기의 재검토에서 나온 것(2026-12): 협의 질문의 줄, 안 보는 동안 끝난 진행, 최신 쪽에 닿을 때의 자리, 다시 그리는 횟수, 상태를 모르는 사람, 확인 시트의 기다림.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { MobileRoom } from '../src/bridge/session.js';
import { load, phone, quietRoom } from './support/screen.mjs';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure, tick } from './support/fakes.mjs';
import { openRoom, post } from './support/roomWorld.mjs';

const ask = (id, more) => ({ ...post(id), kind: 'question', authorId: 1, authorName: '나', targetUserId: 5, targetName: '김하나', createdAt: new Date().toISOString(), meta: {}, ...more });
const states = (p) => p.s.all('.ask-state').map((x) => x.textContent);
const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const REVIEW = '김하나 님이 에이전트가 작성한 답을 확인하고 있어요.';

test('협의 질문(선택지로 묻기)에는 Mac 과 같이 나감·사용 중지·질문 바뀜만 줄로 보여요', async (t) => {
  const consult = { needsDecision: true, consult: { v: 1, options: [{ label: 'A', text: '하나' }, { label: 'B', text: '둘' }] } };
  const p = await openRoom(t, { total: 6, extra: (id) => (id === 6 ? ask(6, { meta: consult }) : null) });
  assert.deepEqual(states(p), [], '곧 조사해요 같은 줄 없음');
  await p.come(7, { kind: 'decision_request', authorId: 5, authorName: '김하나', targetUserId: 5, meta: { questionId: 6 }, decision: { outcome: 'approve', choice: 'A' } });
  assert.deepEqual(states(p), [], '고른 답은 판정 글이 말해요');
  await p.event('message.updated', { ...p.server.list.at(-1), meta: { questionId: 6, outdatedQuestion: true }, bodyRev: 1 });
  assert.equal(states(p).length, 1, '질문이 바뀐 것은 남음');
});

test('협의 질문: 받은 사람이 채널을 나갔으면 말해요', async (t) => {
  const consult = { needsDecision: true, consult: { v: 1, options: [{ label: 'A', text: '하나' }, { label: 'B', text: '둘' }] } };
  const p = await openRoom(t, { total: 6, extra: (id) => (id === 6 ? ask(6, { targetUserId: 9, targetName: '이늦게', meta: consult }) : null) });
  assert.match(states(p).join(), /나갔어요/);
});

test('안 보는 동안 끝난 진행은 다시 볼 때 사라지고, 아직 도는 것은 서버가 다시 알려 남아요', async (t) => {
  const p = await openRoom(t, { total: 6, extra: (id) => (id === 6 ? ask(6) : null) });
  const review = () => p.event('ai.progress', { userId: 5, name: '김하나', label: '', active: true, review: true, questionId: 6 });
  await review();
  assert.deepEqual(states(p), [REVIEW]);
  await p.view(8);
  assert.deepEqual(states(p), [REVIEW], '다른 채널의 것은 아님');
  await p.view();
  assert.deepEqual(states(p), ['김하나 님이 앱을 켜면 에이전트가 답해요.']);
  await p.view(); await review();
  assert.deepEqual(states(p), [REVIEW]);
});

test('다리: 보는 채널을 서버에 알릴 때마다(다시 앞에 옴·다른 화면에서 돌아옴) 화면에도 알려요. 뒤로 갔거나 채널이 아니면 아님', async () => {
  const server = fakeServer(), sockets = fakeSockets(), backends = memoryBackends();
  await server.addUser('a@example.com', 'correct-horse-1');
  const room = new MobileRoom({ secure: memorySecure(), prefs: memoryPrefs(), push: { start: async () => {}, stop: async () => {} }, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: sockets.FakeSocket, kdf: { N, minN: N } });
  try {
    await room.login('a@example.com', 'correct-horse-1'); await tick();
    const told = [];
    room.on('view', (id) => told.push(id));
    room.view(7); assert.deepEqual(told, [7]);
    room.background(); assert.deepEqual(told, [7]);
    room.foreground(); assert.deepEqual(told, [7, 7]);
    room.view(0); assert.deepEqual(told, [7, 7]);
    room.view(7); assert.deepEqual(told, [7, 7, 7]);
  } finally { room.conn.disconnect(); }
});

test('올려 읽다 최신 쪽에 닿아 위의 내 질문마다 줄이 생겨도 읽던 글이 그 자리', async (t) => {
  let p = null;
  const noted = (id) => !!p?.rows().find((row) => row.id === `m-${id}`)?.querySelectorAll('.ask-state').length;
  p = await openRoom(t, { total: 120, unread: 40, opening: true, high: (id) => 100 + (noted(id) ? 28 : 0), extra: (id) => (id % 5 === 0 && id > 30 && id < 90 ? ask(id) : null) });
  await p.letAll();
  p.server.hold = true;
  for (let i = 0; i < 20 && !p.ids().includes(120); i += 1) {
    const at = p.el.scrollHeight - 1000;
    await p.scroll(at); await p.rest(200);
    if (!p.held.length) continue;
    assert.equal(states(p).length, 0, '최신 쪽 전에는 줄이 없음');
    const [id] = p.seen(), was = p.where(id);
    await p.let();
    assert.equal(p.where(id), was, `글 ${id}`);
  }
  assert.ok(p.ids().includes(120));
  assert.ok(states(p).length > 5, '줄이 생김');
});

/** 하는 동안 다시 그린 말풍선의 번호들 */
async function drawn(p, act) {
  const was = new Map(p.rows().map((row) => [row.id, p.s.propsOf(row)]));
  await act();
  return p.rows().filter((row) => p.s.propsOf(row) !== was.get(row.id)).map((row) => Number(row.id.slice(2)));
}
test('상태 알림에 다시 그리는 말풍선: 값이 같거나 명단에 없는 사람이면 없음, 바뀌면 그 질문만, 이름표만 바뀌면 없음', async (t) => {
  const p = await openRoom(t, { total: 40, extra: (id) => (id === 40 ? ask(40) : id === 38 ? ask(38, { targetUserId: 6, targetName: '박세찬' }) : null) });
  await p.event('member.status', { userId: 5, aiStatus: 'online', aiMentionStatus: 'online' });
  const status = (data) => drawn(p, () => p.event('member.status', data));
  const progress = (data) => drawn(p, () => p.event('ai.progress', { userId: 5, name: '김하나', active: true, questionId: 40, ...data }));
  assert.ok(p.n() > 20);
  assert.deepEqual(await status({ userId: 5, aiStatus: 'online', aiMentionStatus: 'online' }), [], '같은 값');
  assert.deepEqual(await status({ userId: 99, aiStatus: 'online' }), [], '명단에 없는 사람');
  assert.deepEqual(await status({ userId: 5, aiStatus: 'busy', aiMentionStatus: 'online' }), [40], '바뀜: 그 질문만');
  await progress({ label: '파일을 읽는 중' });
  assert.deepEqual(await progress({ label: '답을 쓰는 중' }), [], '이름표만 바뀜');
  assert.deepEqual(await progress({ label: '', review: true }), [40]);
  assert.deepEqual(states(p).at(-1), REVIEW);
});

test('프로필은 말풍선을 다시 그리지 않아도 지금 상태로 열려요', async (t) => {
  const shown = [];
  const p = await openRoom(t, { total: 6, more: { onProfile: (x) => shown.push(x) } });
  await p.event('member.status', { userId: 5, aiStatus: 'busy', aiMentionStatus: 'offline' });
  const who = p.rows().find((row) => row.querySelectorAll('.avatar-btn').length && Number(row.id.slice(2)) % 2 === 0).querySelectorAll('.avatar-btn')[0];
  await p.s.on(who, 'onClick');
  assert.deepEqual([shown[0].id, shown[0].aiStatus], [5, 'busy']);
});

test('구성원이 많은 채널: 상태를 모르는 사람(멘션 명단의 줄)에게 물은 질문에는 꺼졌다고 말하지 않아요', async (t) => {
  const light = { userId: 9, name: '이늦게', title: '', role: 'dev', disabled: false, ai: 'none', aiMentionStatus: 'offline', botMention: true };
  const p = await openRoom(t, { total: 6, extra: (id) => (id === 6 ? ask(6, { targetUserId: 9, targetName: '이늦게' }) : null), snap: { membersLite: true, membersTotal: 900 }, mention: [light] });
  await p.rest(30);
  assert.deepEqual(states(p), []);
  await p.event('member.status', { userId: 9, aiStatus: 'online' });
  assert.deepEqual(states(p), []);
});

const settled = (v, ms) => v.run(() => wait(ms));
const buttons = (v) => v.all('.sheet-actions')[0].querySelectorAll('button');
const busy = (v, name) => { const b = buttons(v).at(-1); assert.match(b.textContent, name); return b.getAttribute('aria-busy') === 'true'; };
const row = { id: 7, title: '기획', memberCount: 3, joined: true };
for (const [name, answer, line] of [['받으면 수와 함께', (ok) => ok({ jobs: 2, repeats: 0 }), /백그라운드 작업 2개가 멈춰요/], ['멈추는 것이 없으면 수 없이', (ok) => ok(null), null], ['받지 못하면 수 없이', (ok, no) => no(new Error('offline')), null]]) {
  test(`나가기: 멈추는 것의 수를 받기 전에는 누를 수 없고 취소는 돼요. ${name} 누를 수 있어요`, async (t) => {
    const { useRoomActions } = await load('ui/RowActions.jsx');
    const v = await phone(t);
    const sent = []; let give, acts;
    const room = quietRoom({ api: async (method, path) => { sent.push(method); return { openRequests: [] }; }, remote: { ws: { stops: () => new Promise((ok, no) => { give = () => answer(ok, no); }) } }, drafts: { leaving: () => () => {} } });
    await v.open(function Probe() { acts = useRoomActions({ c: { room, user: { id: 1 }, toast() {}, refreshAll() {}, go() {} } }); return acts.elements; }, {});
    await v.run(() => acts.run(row, 'leave')); await settled(v, 450);
    assert.equal(busy(v, /나가기/), true);
    await v.press('나가기').catch(() => {});
    assert.equal(sent.includes('POST'), false);
    assert.equal(!!v.propsOf(buttons(v)[0]).disabled, false, '취소는 됨');
    await v.run(give); await settled(v, 450);
    assert.equal(busy(v, /나가기/), false);
    if (line) assert.match(v.text(), line); else assert.doesNotMatch(v.text(), /멈춰요/);
    await v.press('나가기'); await settled(v, 450);
    assert.ok(sent.includes('POST'));
  });
}

test('보관처럼 멈추는 것을 묻지 않는 확인은 기다리지 않아요', async (t) => {
  const { useRoomActions } = await load('ui/RowActions.jsx');
  const v = await phone(t); let acts;
  const room = quietRoom({ remote: { ws: { stops: () => assert.fail('묻지 않음') } } });
  await v.open(function Probe() { acts = useRoomActions({ c: { room, user: { id: 1 }, toast() {}, refreshAll() {}, go() {} } }); return acts.elements; }, {});
  await v.run(() => acts.run(row, 'archive')); await settled(v, 30);
  assert.equal(busy(v, /보관/), false);
});

test('Mac 이 오래 답하지 않으면 4초 뒤에는 수 없이 누를 수 있고, 늦게 온 수는 붙어요. 다시 열면 앞의 수를 쓰지 않아요', async (t) => {
  const { useStops, MAC_WAIT_DELAY } = await load('ui/macRead.js');
  const v = await phone(t); let give, now, show;
  await v.open(function Probe() { const [key, set] = React.useState('a'); show = set; now = useStops(key, () => new Promise((ok) => { give = ok; })); return null; }, {});
  assert.deepEqual(now, { stops: null, wait: true });
  await settled(v, MAC_WAIT_DELAY + 60);
  assert.deepEqual(now, { stops: null, wait: false });
  await v.run(() => give({ jobs: 1, repeats: 0 })); await settled(v, 5);
  assert.deepEqual(now, { stops: { jobs: 1, repeats: 0 }, wait: false });
  await v.run(() => show(null));
  assert.deepEqual(now, { stops: null, wait: false });
  await v.run(() => show('a'));
  assert.deepEqual(now, { stops: null, wait: true });
});

test('시트 위의 시트를 닫아도 아래 시트에서 고른 글은 남고, 말풍선에서 고른 것은 풀려요', async (t) => {
  const parts = await load('ui/parts.jsx');
  const v = await phone(t), h = React.createElement;
  const Page = ({ top }) => h(React.Fragment, null, h('p', { className: 'bubble' }, '글'), h(parts.Sheet, { open: true, onClose() {}, title: '아래' }, h('p', { className: 'low' }, '고른 글')),
    h(parts.Sheet, { open: top, onClose() {}, title: '위' }, '내용'));
  const draw = async (top) => { await v.open(Page, { top }); await settled(v, 60); };
  let dropped = 0;
  for (const [where, want] of [['.low', 0], ['.bubble', 1]]) {
    await draw(true);
    const node = v.all(where)[0].childNodes[0];
    v.doc.getSelection = () => ({ type: 'Range', anchorNode: node, removeAllRanges() { dropped += 1; } });
    await draw(false);
    assert.equal(dropped, want, where);
  }
});
