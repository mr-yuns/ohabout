// 크게 본 채 넘기는 사진의 글 묶음(src/lib/shotPages.js, 두 앱 공용): 대화의 글 목록을 건드리지 않고 이 보기 창만의 구간에 받음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { mountMini } from './support/miniDom.mjs';
import { hideBlockedAuthor } from '../core/content.mjs';
import { addPage, hearRange, joinRange, rangeOf, startRange, useShotPages } from '../src/lib/shotPages.js';
import { readsHeard } from '../src/lib/roomReads.js';
import { shotsOf } from '../src/lib/shots.js';
import { useShotTurn } from '../src/lib/useShotTurn.js';

const pic = (id, more) => ({ id, authorId: 2, authorName: '이동료', body: '', bodyRev: 1, createdAt: '2026-12-05T03:00:00Z', meta: { files: [{ id: `p${id}`, name: `${id}.jpg`, image: true, size: 9 }] }, ...more });
const say = (id, more) => ({ id, authorId: 2, body: '글', bodyRev: 1, meta: {}, ...more });
const span = (from, to, every = 1) => Array.from({ length: to - from + 1 }, (_, i) => from + i).map((id) => (id % every ? say(id) : pic(id)));
const look = (r) => [r.lo, r.hi, r.prev, r.next, r.list.map((m) => m.id)];

test('구간: 겹치면 하나로 잇고 겹친 곳은 대화의 글을 따르며, 떨어져 있으면 잇지 않고 더 있다고만 적음', () => {
  const chat = rangeOf([...span(10, 14, 2), { cid: 'c', pending: 'sending', meta: {} }], { prev: true, next: false });
  assert.deepEqual(look(chat), [10, 14, true, false, [10, 12, 14]], '글만 있는 것은 두지 않음');
  assert.equal(rangeOf([], { prev: false, next: false }), null);
  const mine = { list: [pic(6), pic(10), pic(11)], lo: 5, hi: 11, prev: false, next: true };
  assert.deepEqual(look(joinRange(mine, chat)), [5, 14, false, false, [6, 10, 12, 14]], '대화에서 지워진 11 은 빠짐');
  const far = { list: [pic(3)], lo: 1, hi: 4, prev: false, next: false };
  assert.deepEqual(look(joinRange(far, chat)), [1, 4, false, true, [3]]);
  assert.deepEqual(look(joinRange({ ...far, list: [pic(30)], lo: 30, hi: 31 }, chat)), [30, 31, true, false, [30]]);
  // 받아 보니 앞에 아무것도 없었으면, 대화가 아직 모르더라도 다시 부르지 않음
  assert.equal(joinRange({ ...chat, prev: false }, chat).prev, false);
  // 스레드 맨 위의 원글에서 시작하면 앞은 없고 뒤는 답글부터
  assert.deepEqual(look(startRange(pic(2), chat, pic(2))), [2, 2, false, true, [2]]);
  assert.equal(startRange(pic(12), chat, null), chat);
});

test('한 쪽 잇기: 받는 사이 구간이 바뀌었으면 버리고, 스레드는 답글을 다 받은 앞에 원글을 둠', () => {
  const own = { list: [pic(20)], lo: 20, hi: 25, prev: true, next: true };
  assert.deepEqual(look(addPage(own, -1, 20, { messages: span(10, 19, 5), hasMore: true })), [10, 25, true, true, [10, 15, 20]]);
  assert.equal(addPage(own, -1, 21, { messages: span(10, 19), hasMore: true }), own);
  assert.deepEqual(look(addPage(own, 1, 25, { messages: span(26, 30, 30), hasNewer: false })), [20, 30, true, false, [20, 30]]);
  assert.deepEqual(look(addPage(own, -1, 20, { messages: span(10, 19, 10), hasMore: false }, pic(3))), [3, 25, false, true, [3, 10, 20]]);
  assert.equal(addPage(own, 1, 25, { messages: [], hasNewer: true }).next, false, '빈 쪽이면 되풀이하지 않음');
});

test('실시간: 지움·고침·차단·계정 지움을 받고, 다른 방 것과 늦게 온 옛 판은 지나침', () => {
  const own = { list: [pic(1), pic(2, { authorId: 5 }), pic(3, { bodyRev: 4 })], lo: 1, hi: 3, prev: false, next: false };
  const at = { roomId: 7, userId: 1 };
  const seen = (r) => shotsOf(r.list).map((x) => x.m.id);
  const event = (event, data, roomId = 7) => ({ type: 'event', roomId, event, data });
  assert.deepEqual(seen(hearRange(own, event('message.updated', { ...say(1), deleted: true, meta: {} }), at)), [2, 3]);
  assert.equal(hearRange(own, event('message.updated', { ...say(1), deleted: true }, 8), at), own);
  assert.equal(hearRange(own, event('message.updated', { ...say(3), bodyRev: 2 }), at), own, '옛 판');
  const blocked = { type: 'blocks.changed', userId: 1, blockedUserIds: [5] };
  assert.deepEqual(seen(hearRange(own, blocked, at)), [1, 3]);
  assert.equal(hearRange(own, blocked, { ...at, dm: true }), own);
  assert.equal(hearRange(own, { ...blocked, userId: 9 }, at), own);
  assert.deepEqual(seen(hearRange(own, { type: 'account.cache.removed', authors: [5] }, at)), [1, 3]);
  // 대화가 지난 글을 보는 동안 온 새 글: 뒤에 더 있다고 적음(대화가 끝을 갖고 있으면 대화가 알려 줌)
  assert.equal(hearRange(own, event('message.created', say(9)), { ...at, tail: 2 }).next, true);
  assert.equal(hearRange(own, event('message.created', say(9)), { ...at, tail: 4 }), own);
  assert.equal(hearRange(own, event('message.created', say(9, { threadId: 4 })), { ...at, tail: 2 }), own);
});

/** 글이 많은 채널의 서버. 요청을 적어 둬요 */
function server(all) {
  const s = { all, asked: [], ears: new Set(), gate: null, down: false, blocked: new Set() };
  s.room = {
    onEvent: (fn) => { s.ears.add(fn); return () => s.ears.delete(fn); },
    api: async (method, path) => {
      const one = /^\/api\/rooms\/7\/messages\/(\d+)$/.exec(path);
      if (one) { const m = s.all.find((x) => x.id === Number(one[1])); if (!m) throw Object.assign(new Error('없음'), { code: 'no_message' }); return { message: hideBlockedAuthor(m, s.blocked) }; }
      const [, root, query] = /^\/api\/rooms\/7(?:\/threads\/(\d+))?\?(.*)$/.exec(path);
      const q = new URLSearchParams(query);
      s.asked.push([...q].filter(([k]) => k !== 'limit').map(([k, v]) => `${k}=${v}`).join('&'));
      await s.gate?.(path);
      if (s.down) throw new Error('offline');
      const list = s.all.filter((m) => (root ? m.threadId === Number(root) : !m.threadId));
      const n = Number(q.get('limit'));
      const [before, after, around] = ['before', 'after', 'around'].map((k) => (q.has(k) ? Number(q.get(k)) : null));
      let from = 0; let to = 0;
      if (before != null) { to = list.findIndex((m) => m.id >= before); if (to < 0) to = list.length; from = Math.max(0, to - n); }
      if (after != null) { from = list.findIndex((m) => m.id > after); if (from < 0) from = list.length; to = Math.min(list.length, from + n); }
      if (root && around != null && !list.some((m) => m.id === around)) throw Object.assign(new Error('없음'), { code: 'no_message' });
      if (around != null) { const at = list.findIndex((m) => m.id >= around); from = Math.max(0, at - n / 2); to = Math.min(list.length, from + n); }
      const page = list.slice(from, to).map((m) => hideBlockedAuthor(m, s.blocked));
      return { [root ? 'replies' : 'messages']: page, hasMore: from > 0, hasNewer: to < list.length };
    },
  };
  s.tell = (x) => act(async () => { for (const fn of [...s.ears]) fn(x); });
  return s;
}
/** 보기 창처럼 묶음과 넘기기를 함께 그려 놓고 봐요 */
async function opened(t, s, id, chat, more = {}) {
  const m = await mountMini(t, act);
  const out = {};
  const first = [...chat.messages, chat.head, ...s.all].find((x) => x?.id === id);
  const start = shotsOf([first])[0];
  const Probe = ({ given }) => {
    const seen = React.useRef(start.m.id);
    const pages = useShotPages({ start, room: s.room, roomId: 7, userId: 1, seen, ...given });
    const list = React.useMemo(() => shotsOf(pages.messages), [pages.messages]);
    Object.assign(out, { list, lost: pages.lost, ends: pages.ends, turn: useShotTurn({ start, list, ends: pages.ends, seen, lost: more.sweep ? pages.lost : null, ...more }) });
    return null;
  };
  const settle = () => act(async () => { for (let i = 0; i < 40; i += 1) await null; });
  const draw = async (given) => { await m.render(React.createElement(Probe, { given })); await settle(); };
  await draw(chat);
  return {
    out, draw, settle, at: () => out.turn.now.m.id, ids: () => out.list.map((x) => x.m.id),
    lost: () => out.lost(out.turn.now),
    go: async (dir) => { await act(async () => out.turn.go(dir)); await settle(); },
  };
}

test('글 600개인 채널: 가운데 사진을 연 것만으로는 부르지 않고, 끝에 가까워질 때 한 쪽씩만. 대화의 글 목록은 그대로', async (t) => {
  const s = server(span(1, 600, 5));
  const messages = Object.freeze(s.all.slice(480)); // 481~600
  const v = await opened(t, s, 550, { messages, more: { prev: true, next: false } });
  assert.deepEqual([s.asked, v.out.turn.nth, v.out.turn.can], [[], '', { prev: true, next: true }]);
  while (v.at() > 495) await v.go(-1);
  assert.deepEqual(s.asked, []);
  await v.go(-1);
  assert.deepEqual([v.at(), s.asked, v.ids()[0]], [490, ['before=481'], 385]);
  await v.go(-1); await v.go(-1); await v.go(-1);
  assert.deepEqual([v.at(), s.asked.length], [475, 1], '한 쪽에 사진이 많으면 더 부르지 않음');
  assert.equal(messages.length, 120);
  while (v.at() > 5) await v.go(-1);
  assert.deepEqual([s.asked, v.out.turn.can.prev, v.out.turn.nth], [['before=481', 'before=381', 'before=281', 'before=181', 'before=81'], false, '1 / 120']);
});

test('첫 사진을 열어도 한 쪽까지만: 그 쪽에 사진이 없으면 멈추고, 넘기려 하면 사진이 나올 때까지 이어 찾아 그 장으로', async (t) => {
  const s = server([...span(1, 600, 1000).slice(0, 9), pic(10), ...span(11, 499, 1000), pic(500), ...span(501, 600, 1000)]);
  const v = await opened(t, s, 500, { messages: s.all.slice(480), more: { prev: true, next: false } });
  assert.deepEqual(s.asked, ['before=481']);
  await act(async () => v.out.turn.go(-1));
  await v.settle();
  assert.deepEqual([v.at(), s.asked.length, v.out.turn.seeking], [10, 5, 0]);
});

test('대화가 옛 글을 받거나 최신으로 옮겨도 묶음이 이어지고, 지난 글을 보던 대화면 뒤쪽도 한 쪽씩', async (t) => {
  const s = server(span(1, 600, 5));
  const v = await opened(t, s, 300, { messages: s.all.slice(240, 360), more: { prev: true, next: true } });
  while (v.at() < 355) await v.go(1);
  assert.deepEqual([s.asked, v.ids().at(-1)], [['after=360'], 460]);
  // 뒤에서 대화가 최신 글로 옮김(481~600): 사이가 비었으니 섞지 않음
  await v.draw({ messages: s.all.slice(480), more: { prev: true, next: false } });
  assert.deepEqual([v.at(), v.ids().at(-1), v.out.turn.can.next], [355, 460, true]);
  while (v.at() < 455) await v.go(1);
  assert.deepEqual([s.asked.length, v.ids().at(-1), v.out.ends.next], [2, 600, null], '받은 쪽이 대화와 겹치면 하나로');
});

const thread = () => {
  const root = pic(3);
  const s = server([root, ...span(4, 303, 5).map((m) => ({ ...m, threadId: 3 }))]);
  return { s, chat: { messages: s.all.slice(-100), more: { prev: true, next: false }, head: root, threadId: 3 } }; // 204~303
};
test('스레드의 원글에서 열어도 뒤로 답글이 이어짐', async (t) => {
  const { s, chat } = thread();
  const v = await opened(t, s, 3, chat);
  assert.deepEqual([v.at(), v.out.turn.can.prev, s.asked], [3, false, ['after=3']]);
  await v.go(1);
  assert.equal(v.at(), 5);
});
test('답글이 많은 스레드: 앞으로 끝까지 넘기면 답글을 다 받은 앞에 원글', async (t) => {
  const { s, chat } = thread();
  const v = await opened(t, s, 205, chat);
  while (v.out.turn.can.prev) await v.go(-1);
  assert.deepEqual([v.at(), v.ids()[0], v.ids()[1], s.asked], [3, 3, 5, ['before=204', 'before=104']]);
});

test('못 받으면 바로 멈추고 다시 누르면 또 부름. 받는 사이 닫거나 차단이 바뀌면 늦은 답은 쓰지 않음', async (t) => {
  const s = server(span(1, 600, 5));
  s.down = true;
  const v = await opened(t, s, 485, { messages: s.all.slice(480), more: { prev: true, next: false } });
  assert.deepEqual([s.asked.length, v.out.turn.seeking], [1, 0]);
  s.down = false;
  await v.go(-1);
  assert.deepEqual([v.at(), s.asked.length], [480, 2]);
  let open;
  s.gate = () => new Promise((r) => { open = r; });
  while (v.at() > 390) { const p = v.go(-1); await p; }
  assert.ok(open, '받는 중');
  const had = v.ids().length;
  s.gate = null;
  await s.tell({ type: 'blocks.changed', userId: 1, blockedUserIds: [99] });
  await act(async () => open());
  await v.settle();
  assert.equal(v.ids().length, had);
});

test('대화에 없는 옛 사진이 지워지거나 그 사람을 차단하면 빠지고, 다시 이어지면 보던 둘레를 다시 받음', async (t) => {
  const s = server(span(1, 600, 5));
  const messages = s.all.slice(480);
  const v = await opened(t, s, 485, { messages, more: { prev: true, next: false } });
  while (v.at() > 460) await v.go(-1);
  await s.tell({ type: 'event', roomId: 7, event: 'message.updated', data: { ...say(455), deleted: true, bodyRev: 2 } });
  assert.equal(v.out.turn.prev.m.id, 450);
  // 끊긴 사이 465 가 지워짐: 알림은 못 받았고, 다시 이어지면 둘레를 새로 받음
  s.all = s.all.map((m) => (m.id === 465 ? { ...say(465), deleted: true } : m.id === 455 ? { ...say(455), deleted: true } : m));
  s.asked.length = 0;
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.deepEqual([s.asked[0], v.at(), v.out.turn.next.m.id, v.out.turn.prev.m.id], ['around=460', 460, 470, 450]);
  assert.equal(v.lost(), false);
  s.blocked = new Set([2]);
  await s.tell({ type: 'blocks.changed', userId: 1, blockedUserIds: [2] });
  await v.settle();
  assert.deepEqual(v.ids().filter((id) => id <= 480), []);
  assert.equal(v.lost(), true);
  // 차단을 풀면 가려 둔 것에는 내용이 없어 다시 받음
  s.asked.length = 0;
  s.blocked = new Set();
  await s.tell({ type: 'blocks.changed', userId: 1, blockedUserIds: [] });
  await v.settle();
  assert.deepEqual([s.asked[0], v.ids().includes(460)], ['around=460', true]);
});

test('열쇠가 오지 않은 글: 넘길 차례에 없다가, 열쇠가 오면 다시 받아 이어짐', async (t) => {
  const s = server(span(1, 600, 5).map((m) => (m.id === 470 ? { ...say(470), locked: 'pending' } : m)));
  const v = await opened(t, s, 485, { messages: s.all.slice(480), more: { prev: true, next: false } });
  while (v.at() > 475) await v.go(-1);
  assert.equal(v.out.turn.prev.m.id, 465);
  s.all = s.all.map((m) => (m.id === 470 ? pic(470) : m));
  await act(async () => readsHeard({ type: 'keys' }));
  await v.settle();
  assert.equal(v.out.turn.prev.m.id, 470);
});

test('볼 수 없게 됨(lost): 지운 것·끊긴 사이 지워진 것만. 구간 밖이거나 열쇠를 기다리는 것은 아님', async (t) => {
  const s = server(span(1, 600, 5));
  const v = await opened(t, s, 485, { messages: s.all.slice(480), more: { prev: true, next: false } });
  while (v.at() > 460) await v.go(-1);
  await v.draw({ messages: s.all.slice(560), more: { prev: true, next: false } }); // 대화는 뒤로 옮김
  assert.equal(v.lost(), false);
  assert.equal(v.out.lost(shotsOf([pic(500)])[0]), false, '대화가 덜어 낸 글은 지워진 것이 아님');
  assert.equal(v.out.lost(shotsOf([pic(100)])[0]), false, '아직 받지 않은 옛 글은 지워졌는지 알 수 없음');
  s.all = s.all.map((m) => (m.id === 460 ? { ...say(460), locked: 'pending' } : m));
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.deepEqual([v.ids().includes(460), v.lost()], [false, false], '열쇠를 기다리는 동안');
  s.all = s.all.filter((m) => m.id !== 460);
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.deepEqual([v.at(), v.lost()], [460, true]);
});

for (const heard of [true, false]) {
  test(`다른 기기에서 1:1 대화를 나감(${heard ? '바로 앎' : '끊긴 사이여서 다시 이어진 뒤 앎'}): 그 앞의 옛 사진이 묶음에서 모두 빠지고, 대화가 새로 받기 전의 글이 도로 들어오지 않음`, async (t) => {
    const s = server(span(1, 600, 5));
    const old = { messages: s.all.slice(480), more: { prev: true, next: false }, dm: true };
    const v = await opened(t, s, 485, old);
    while (v.at() > 460) await v.go(-1);
    s.all = heard ? [...s.all.filter((m) => m.id > 590)] : [];
    if (heard) await s.tell({ type: 'room.cleared', roomId: 7, fromId: 590 });
    else { await act(async () => readsHeard({ type: 'hello' })); await v.settle(); }
    assert.deepEqual([v.lost(), v.ids(), v.out.ends.prev], [true, heard ? [595, 600] : [], null]);
    await v.draw({ ...old, messages: old.messages.slice() });
    assert.deepEqual(v.ids(), heard ? [595, 600] : []);
  });
}

// 스레드 창은 채널의 결정 카드도 함께 그려요(ThreadPanel.jsx): 번호는 답글들 사이인데 답글 목록에는 없는 글
const card = async (t, more = {}) => {
  const { s, chat } = thread();
  const made = pic(251, { kind: 'decision', authorId: 5 });
  s.all = s.all.map((m) => (m.id === 251 ? made : m));
  const v = await opened(t, s, 251, { ...chat, messages: chat.messages.filter((m) => m.id !== 251) }, { sweep: true, ...more });
  return { s, chat, v };
};
test('스레드 창의 결정 카드: 답글 목록에 없는 글도 그대로 보이고, 새 답글이 오거나 다시 이어져도 남음', async (t) => {
  let closed = 0;
  const { s, chat, v } = await card(t, { onEmpty: () => { closed += 1; } });
  assert.deepEqual([v.at(), v.lost(), v.out.turn.prev.m.id, v.out.turn.next.m.id], [251, false, 250, 255]);
  await v.draw({ ...chat, messages: [...chat.messages.filter((m) => m.id !== 251), pic(310, { threadId: 3 })] });
  assert.deepEqual([v.at(), v.lost()], [251, false]);
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.deepEqual([v.at(), v.lost(), closed], [251, false, 0]);
  await v.go(1);
  assert.deepEqual([v.at(), v.out.turn.prev.m.id], [255, 251], '옆으로 넘긴 뒤에도 돌아갈 수 있음');
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.deepEqual([v.at(), v.ids().includes(251), v.out.lost(shotsOf([pic(251)])[0])], [255, true, false], '옆 답글을 보는 동안 다시 받아도 카드는 남음');
});
test('스레드 창의 결정 카드: 마지막 답글보다 뒤의 카드에서 답글로 넘긴 뒤, 그 뒤에 답글이 더 와도 카드는 남음', async (t) => {
  const { s, chat } = thread();
  const last = s.all.filter((m) => m.threadId === 3).at(-1).id;
  s.all = [...s.all.filter((m) => m.id <= last), pic(last + 10, { kind: 'decision', authorId: 5 })];
  const v = await opened(t, s, last + 10, chat, { sweep: true });
  await v.go(-1);
  const was = v.at();
  s.all = [...s.all, pic(last + 20, { threadId: 3 })];
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.deepEqual([was < last + 10, v.at(), v.ids().filter((id) => id > last)], [true, was, [last + 10, last + 20]]);
});
for (const [how, msg] of [
  ['지워지면', { type: 'event', roomId: 7, event: 'message.updated', data: { ...say(251), deleted: true, bodyRev: 2 } }],
  ['그 사람을 차단하면', { type: 'blocks.changed', userId: 1, blockedUserIds: [5] }],
  ['그 계정이 지워지면', { type: 'account.cache.removed', authors: [5] }],
]) {
  test(`스레드 창의 결정 카드: ${how} 치우고 옆 장으로`, async (t) => {
    const { s, v } = await card(t);
    await s.tell({ type: 'event', roomId: 8, event: 'message.updated', data: { ...say(251), deleted: true } });
    await s.tell({ type: 'blocks.changed', userId: 9, blockedUserIds: [5] });
    assert.equal(v.at(), 251, '다른 방·다른 사람의 소식');
    await s.tell(msg);
    await v.settle();
    assert.equal(v.at(), 250);
  });
}
for (const moved of [false, true]) test(`스레드 창의 결정 카드: 끊긴 사이 지워졌으면 다시 이어진 뒤 치움(${moved ? '옆 답글을 보는 중' : '카드를 보는 중'})`, async (t) => {
  const { s, v } = await card(t);
  if (moved) await v.go(1);
  s.all = s.all.map((m) => (m.id === 251 ? { ...say(251), deleted: true } : m));
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.deepEqual([v.at(), v.ids().includes(251)], [moved ? 255 : 250, false]);
});

test('대화가 다시 받기 전의 틈: 차단을 푼 뒤 아직 가려진 대화의 글이나, 새 글이 와 생긴 빈틈은 지워진 것이 아님', async (t) => {
  const s = server(span(1, 600, 5));
  const chat = { messages: s.all.slice(480), more: { prev: true, next: false } };
  const v = await opened(t, s, 500, chat, { sweep: true });
  s.blocked = new Set([2]);
  await s.tell({ type: 'blocks.changed', userId: 1, blockedUserIds: [3] });
  const hidden = { ...chat, messages: chat.messages.map((m) => (m.id === 505 ? hideBlockedAuthor(m, new Set([2])) : m)) };
  await v.draw(hidden);
  await s.tell({ type: 'blocks.changed', userId: 1, blockedUserIds: [] });
  assert.equal(v.out.lost(shotsOf([pic(505)])[0]), false, '이제 차단한 사람이 아님');
  assert.equal(v.out.lost(shotsOf([pic(505)])[0]), false);
  // 다시 이어진 직후: 보기는 새로 받은 글(~640)을 갖고 있는데 대화는 아직 600 까지, 그때 새 글 700 이 옴
  s.blocked = new Set();
  s.all = span(1, 640, 5);
  await v.draw(chat);
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  while (v.at() < 620) await v.go(1);
  await v.draw({ ...chat, messages: [...chat.messages, pic(700)] });
  assert.deepEqual([v.at(), v.lost()], [620, false]);
  // 그 뒤 정말 지워지면 치움
  await s.tell({ type: 'event', roomId: 7, event: 'message.updated', data: { ...say(620), deleted: true, bodyRev: 2 } });
  await v.settle();
  assert.notEqual(v.at(), 620);
});
test('대화가 새로 받은 글에 있던 글이 빠졌으면 치움(알림을 놓친 지움)', async (t) => {
  const s = server(span(1, 600, 5));
  const chat = { messages: s.all.slice(480), more: { prev: true, next: false } };
  const v = await opened(t, s, 500, chat, { sweep: true });
  await v.draw({ ...chat, messages: chat.messages.filter((m) => m.id !== 500) });
  assert.deepEqual([v.ids().includes(500), v.out.turn.prev?.m.id, v.lost(), v.at()], [false, 490, false, 495]);
  assert.equal(v.out.lost(shotsOf([pic(500)])[0]), true);
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.equal(v.out.lost(shotsOf([pic(500)])[0]), false, '다시 받은 글에 있으면 지워진 것이 아니었음');
});
test('끊긴 사이 지워진 글을 보고 있음: 다시 받은 글에 지운 줄로 오면 치움', async (t) => {
  const s = server(span(1, 600, 5));
  const v = await opened(t, s, 485, { messages: s.all.slice(480), more: { prev: true, next: false } }, { sweep: true });
  while (v.at() > 460) await v.go(-1);
  s.all = s.all.map((m) => (m.id === 460 ? { ...say(460), deleted: true } : m));
  await act(async () => readsHeard({ type: 'hello' }));
  await v.settle();
  assert.equal(v.at(), 455);
});
