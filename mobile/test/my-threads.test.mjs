// 폰 [스레드] 화면(D-34 13): 내가 낀 스레드 모두, 새 답글이 있는 것만 굵게, 끝이 보이면 이어 받기, 새 답글이 오면 다시 읽기, 옛 서버.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';

const { default: ThreadsScreen } = await load('ui/Threads.jsx');
const row = (threadId, lastId, more = {}) => ({ roomId: 7, threadId, lastId, lastAt: '2026-12-20T00:00:00Z', unread: 0, roomTitle: '배포 준비', dm: false, root: { id: threadId, kind: 'chat', authorId: 2, authorName: '김하늘', body: `원글 ${threadId}`, thread: { count: 3 } }, ...more });

async function draw(t, answer, { locale = 'ko', rooms = [] } = {}) {
  const eyes = [];
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; eyes.push(this); } observe() { this.on = true; } disconnect() { this.on = false; } };
  t.after(() => { globalThis.IntersectionObserver = before; });
  const page = await phone(t, locale);
  const asked = []; const went = []; const heard = [];
  const room = quietRoom({ on: (type, fn) => { if (type === 'event') heard.push(fn); }, api: async (method, path) => { asked.push(path); return answer(path, asked.length); } });
  const c = { room, user: { id: 1 }, rooms, back() {}, openRoom: (...x) => went.push(x) };
  await page.open(ThreadsScreen, { c });
  await page.settle(); await page.settle();
  const tell = async (...list) => { await page.run(async () => { for (const m of list) for (const fn of heard) fn(m); await new Promise((r) => setTimeout(r, 20)); }); await page.settle(); };
  const seeEnd = async () => { await page.run(async () => { for (const e of eyes.filter((x) => x.on)) e.fn([{ isIntersecting: true }]); await new Promise((r) => setTimeout(r, 20)); }); await page.settle(); };
  const rows = () => page.all('.note-row').map((r) => [r.querySelector('.note-title').textContent, r.querySelector('.note-sub').textContent, r.classList.contains('unread')]);
  return { page, asked, went, heard, seeEnd, rows, tell, c };
}

test('모두 최근 차례로, 새 답글이 있는 줄만 굵고, 지운 글과 차단한 사람의 글은 그렇다고만 보여요', async (t) => {
  const { page, rows, went } = await draw(t, () => ({ threads: [
    row(5, 90, { unread: 2 }), row(4, 80), row(3, 70, { root: { id: 3, body: '', deleted: true, thread: { count: 1 } } }), row(2, 60, { roomTitle: '이동료', dm: true, root: { id: 2, body: '', concealed: true, thread: { count: 1 } } }),
  ], next: null }));
  assert.deepEqual(rows(), [['원글 5', '김하늘 · 배포 준비 · 새 답글 2', true], ['원글 4', '김하늘 · 배포 준비 · 답글 3개', false], ['삭제된 메시지', '배포 준비 · 답글 1개', false], ['차단한 사용자의 메시지', '이동료 · 답글 1개', false]]);
  await page.on(page.all('.note-row')[1], 'onClick');
  assert.deepEqual(went, [[7, { focusId: 4, threadId: 4, only: true }]], '뒤로 가면 이 목록으로(채널을 사이에 끼우지 않음)');
  assert.equal(page.all('.shelf-end').length, 0, '더 없으면 끝 표시도 없음');
});

test('끝이 보이면 커서로 이어 받고, 못 받으면 보이던 줄은 그대로 두고 그 자리에서 다시 해요', async (t) => {
  let down = true;
  const { page, asked, rows, seeEnd } = await draw(t, (path) => {
    if (!path.includes('before=')) return { threads: [row(5, 90), row(4, 80)], next: 80 };
    if (down) throw Object.assign(new Error('끊김'), { status: 500 });
    return { threads: [row(4, 79), row(3, 70)], next: null };
  });
  await seeEnd();
  assert.deepEqual(asked, ['/api/my-threads?limit=30', '/api/my-threads?limit=30&before=80']);
  assert.equal(rows().length, 2);
  assert.match(page.text(), /불러오지 못했어요/);
  down = false;
  await page.press(/다시 시도/);
  await page.settle();
  assert.deepEqual(rows().map((r) => r[0]), ['원글 5', '원글 4', '원글 3'], '자리가 바뀐 스레드가 두 번 나오지 않음');
});

test('새 답글이 오면 다시 읽고, 다른 사건에는 묻지 않아요', async (t) => {
  let list = [row(5, 90), row(4, 80)];
  const { page, heard, asked, rows } = await draw(t, () => ({ threads: list, next: null }));
  await page.run(async () => { for (const fn of heard) fn({ type: 'presence', userId: 2 }); });
  assert.equal(asked.length, 1);
  list = [row(4, 95, { unread: 1 }), row(5, 90)];
  await page.run(async () => { for (const fn of heard) fn({ type: 'event', event: 'message.created', roomId: 7, data: { threadId: 4 } }); await new Promise((r) => setTimeout(r, 20)); });
  await page.settle();
  assert.deepEqual(rows().map((r) => [r[0], r[2]]), [['원글 4', true], ['원글 5', false]]);
});

test('없으면 빈 화면, 옛 서버면 새 답글이 있는 스레드만, 못 읽으면 없다고 하지 않아요', async (t) => {
  await t.test('없음', async (t) => { const { page } = await draw(t, () => ({ threads: [], next: null })); assert.match(page.text(), /스레드가 없어요/); assert.doesNotMatch(page.text(), /새 답글이 있는/); });
  await t.test('옛 서버', async (t) => {
    const { page, rows } = await draw(t, (path) => { if (!path.endsWith('/unread')) throw Object.assign(new Error('x'), { status: 404 }); return { threads: [{ roomId: 7, threadId: 5, unread: 1, lastId: 9, root: { id: 5, kind: 'chat', body: '원글' } }] }; }, { rooms: [{ id: 7, title: '배포 준비' }] });
    assert.deepEqual(rows(), [['원글', '배포 준비 · 새 답글 1', true]]);
    assert.doesNotMatch(page.text(), /없어요/);
  });
  await t.test('못 읽음', async (t) => { const { page } = await draw(t, () => { throw Object.assign(new Error('x'), { status: 500 }); }); assert.match(page.text(), /불러오지 못했어요/); assert.doesNotMatch(page.text(), /스레드가 없어요/); });
  await t.test('영어', async (t) => { const { rows } = await draw(t, () => ({ threads: [row(5, 90, { unread: 1 }), row(4, 80)], next: null }), { locale: 'en' }); assert.deepEqual(rows().map((r) => r[1]), ['김하늘 · 배포 준비 · 1 new reply', '김하늘 · 배포 준비 · 3 replies']); });
});

test('나간 채널과 차단한 사람의 줄은 바로 사라지고, 다시 받은 뒤에도 없어요. 깊이 받아 둔 줄도요', async (t) => {
  let srv = Array.from({ length: 150 }, (_, i) => row(i + 1, 9000 - i, { roomId: i % 2 ? 8 : 7, root: { id: i + 1, kind: 'chat', authorId: i % 3 ? 2 : 5, authorName: '김하늘', body: `원글 ${i + 1}`, thread: { count: 1 } } }));
  let hang = false;
  const { rows, seeEnd, tell } = await draw(t, async (path) => {
    if (hang) return new Promise(() => {});
    const q = new URL(path, 'http://x').searchParams; const before = Number(q.get('before')) || Infinity; const limit = Number(q.get('limit'));
    const all = srv.filter((x) => x.lastId < before);
    return { threads: all.slice(0, limit), next: all.length > limit ? all[limit - 1].lastId : null };
  });
  while (rows().length < 150) await seeEnd();
  srv = srv.filter((x) => x.roomId !== 8);
  await tell({ type: 'event', event: 'member.changed', roomId: 8, data: { left: 1 } }, { type: 'rooms.changed' });
  assert.equal(rows().length, 75);
  hang = true; // 서버의 답이 오지 않아도 바로
  await tell({ type: 'blocks.changed', userId: 1, targetId: 5, blocked: true, blockedUserIds: [5] });
  assert.equal(rows().length, srv.filter((x) => x.root.authorId !== 5).length);
});

test('다른 화면이 덮은 동안에는 묻지 않고, 다시 보이면 한 번 읽어요. 덮인 동안 나간 채널의 줄은 돌아왔을 때 이미 없어요', async (t) => {
  let srv = [row(5, 90), row(4, 80, { roomId: 8 })];
  let hang = false;
  const { page, asked, rows, tell, c } = await draw(t, async () => (hang ? new Promise(() => {}) : { threads: srv, next: null }));
  assert.equal(asked.length, 1);
  await page.open(ThreadsScreen, { c, active: false }); await page.settle();
  await tell({ type: 'event', event: 'message.created', roomId: 7, data: { threadId: 5 } }, { type: 'event', event: 'member.changed', roomId: 8, data: { left: 1 } });
  assert.equal(asked.length, 1, '덮인 동안');
  srv = [row(5, 95)]; hang = true;
  await page.open(ThreadsScreen, { c, active: true }); await page.settle();
  assert.deepEqual([asked.length, rows().map((r) => r[0])], [2, ['원글 5']]);
});

test('옛 서버에서 쓰다가 다시 이어지면 새 주소를 다시 물어요', async (t) => {
  let old = true;
  const { asked, rows, tell } = await draw(t, (path) => { if (path.endsWith('/unread')) return { threads: [] }; if (old) throw Object.assign(new Error('x'), { status: 404 }); return { threads: [row(5, 90)], next: null }; });
  await tell({ type: 'event', event: 'message.created', roomId: 7, data: { threadId: 5 } });
  assert.equal(asked.at(-1), '/api/my-threads/unread');
  old = false;
  await new Promise((r) => setTimeout(r, 1600));
  await tell({ type: 'hello' });
  assert.deepEqual([asked.at(-1), rows().length], ['/api/my-threads?limit=30', 1]);
});

test('계정을 바꾼 첫 그림에 앞사람의 줄이 없어요', async (t) => {
  const { useMyThreads } = await loadApp('src/lib/useMyThreads.js');
  const page = await phone(t); const drawn = [];
  const source = { api: async () => ({ threads: [row(5, 90)], next: null }), subscribe: () => () => {} };
  const Probe = ({ me }) => { const { items } = useMyThreads({ ...source, key: me }); drawn.push([me, items && items.length]); return null; };
  await page.open(Probe, { me: 1 }); await page.settle();
  assert.deepEqual(drawn.at(-1), [1, 1]);
  source.api = async () => new Promise(() => {});
  await page.open(Probe, { me: 2 }); await page.settle();
  assert.ok(drawn.filter(([me]) => me === 2).length && drawn.filter(([me]) => me === 2).every(([, n]) => n === null), JSON.stringify(drawn));
});

// 목록 자료만: 답이 늦는 가짜 서버(srv)와, 서버 알림을 보내는 tell
async function rig(t, { srv, delay = 0 }) {
  const { useMyThreads } = await loadApp('src/lib/useMyThreads.js');
  const page = await phone(t);
  const st = { srv, delay, asked: 0, times: [], heard: new Set() };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const api = async (method, path) => {
    st.asked += 1; st.times.push(Date.now()); const snap = st.srv; const q = new URL(path, 'http://x').searchParams;
    if (st.hang) return new Promise(() => {});
    await wait(st.delay);
    const before = Number(q.get('before')) || Infinity; const limit = Number(q.get('limit'));
    const all = [...snap].sort((a, b) => b.lastId - a.lastId).filter((x) => x.lastId < before);
    return { threads: all.slice(0, limit), next: all.length > limit ? all[limit - 1].lastId : null };
  };
  const subscribe = (run) => { st.heard.add(run); return () => st.heard.delete(run); };
  const Probe = () => { st.now = useMyThreads({ api, subscribe, key: 1 }); return null; };
  await page.open(Probe, {}); await page.run(() => wait(delay + 20));
  st.tell = (...list) => { for (const m of list) for (const fn of st.heard) fn(m); };
  st.run = (fn) => page.run(fn); st.wait = wait;
  st.all = async () => { while (st.now.more) await page.run(() => st.now.loadMore()); };
  return st;
}
const rowsOf = (n) => Array.from({ length: n }, (_, i) => row(i + 1, 100000 - i * 10, { roomId: 1 + (i % 4) }));
const AGAIN = { type: 'rooms.changed' };

test('처음부터 다시 받게 하는 알림이 받는 시간보다 잦아도 목록은 계속 새로워지고, 그치면 서버와 같아져요', async (t) => {
  const st = await rig(t, { srv: rowsOf(30), delay: 120 });
  const seen = new Set([st.now.items]);
  for (const end = Date.now() + 3500; Date.now() < end;) await st.run(async () => {
    st.srv = st.srv.map((x, i) => (i ? x : { ...x, lastId: x.lastId + 1 })); st.tell(AGAIN); await st.wait(60); seen.add(st.now.items);
  });
  assert.ok(seen.size >= 3, `새로워진 횟수 ${seen.size - 1}`);
  await st.run(() => st.wait(1800));
  assert.equal(st.now.items[0].lastId, st.srv[0].lastId);
});

test('다시 받는 도중에 나간 채널의 줄은 늦게 온 답에 있어도 다시 보이지 않고, 한 번 더 받아요', async (t) => {
  const st = await rig(t, { srv: rowsOf(40), delay: 80 });
  await st.all();
  const before = st.asked;
  await st.run(async () => {
    st.tell(AGAIN); await st.wait(20);
    st.srv = st.srv.filter((x) => x.roomId !== 2); // 이미 떠난 물음의 답에는 아직 있어요
    st.tell({ type: 'event', event: 'member.changed', roomId: 2, data: { left: 1 } });
    await st.wait(120);
  });
  assert.equal(st.now.items.length, 30);
  assert.ok(st.now.items.every((x) => x.roomId !== 2));
  await st.run(() => st.wait(1700));
  assert.equal(st.asked - before, 2, '도중에 온 알림 때문에 한 번 더');
});

test('많이 받아 둔 목록은 알림이 잦아도 쉬어 가며 물어요', async (t) => {
  const st = await rig(t, { srv: rowsOf(1000), delay: 20 });
  await st.all();
  const from = Date.now(); const before = st.asked;
  while (Date.now() - from < 6500) await st.run(async () => { st.tell(AGAIN); await st.wait(200); });
  const each = (st.asked - before) * 60000 / (Date.now() - from);
  assert.ok(each <= 330 && each > 60, `1분에 ${Math.round(each)}번`); // 짧게 재서 첫 묶음이 크게 잡혀요
});

test('답이 오지 않는 물음이 있어도 다시 이어지면(hello) 바로 새로 읽어요', async (t) => {
  const st = await rig(t, { srv: rowsOf(5) });
  st.hang = true;
  await st.run(async () => { st.tell(AGAIN); await st.wait(10); });
  st.hang = false; st.srv = st.srv.slice(1);
  await st.run(async () => { st.tell({ type: 'hello' }); await st.wait(1600); });
  assert.equal(st.now.items.length, 4);
});

test('목록에서 연 스레드는 ⋯ 의 [메시지로 가기]로 채널의 그 글로 가요(대화에서 연 스레드에는 없음)', () => {
  const src = (name) => readFileSync(new URL(`../src/ui/${name}`, import.meta.url), 'utf8');
  assert.match(src('MobileApp.jsx'), /if \(threadId\) add\.push\(entry\('thread', \{[^\n]*\.\.\.\(only \? \{ alone: true \} : \{\}\)/);
  assert.match(src('routes.jsx'), /onShowRoom=\{p\.alone \? \(\) => c\.openRoom\(p\.roomId, \{ focusId: p\.threadId \}\) : null\}/);
  assert.match(src('RoomScreen.jsx'), /onShowRoom \? \{ id: 'room', icon: 'Chat', label: 'mobile\.shelf\.toMessage', run: onShowRoom \} : null/);
});
