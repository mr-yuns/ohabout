import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { mountMini } from './support/miniDom.mjs';
import { activityShelfItems, activityShelfPage, joinActivityPages, updateActivity } from '../src/lib/roomActivity.js';
import { clearReads, dryOf, keepRead, readsHeard, recallRead, setDry } from '../src/lib/roomReads.js';

const poll = (id, extra = {}) => ({ id, meta: { poll: { question: '점심 투표', options: ['비빔밥', '수프'] } }, ...extra });
const game = (id, extra = {}) => ({ id, meta: { ladder: { title: '당번', players: ['가', '나'], results: ['월', '화'] } }, ...extra });

test('모아보기는 원문 번호와 스레드 번호를 보존하고 잠기거나 삭제·차단된 항목을 제외한다', () => {
  const messages = [poll(10, { locked: true }), game(11, { deleted: true }), poll(12, { blockedByViewer: true }),
    game(13, { concealed: true }), poll(14, { threadId: 5 }), game(15)];
  assert.deepEqual(activityShelfItems(messages).map(({ id, threadId, kind }) => [id, threadId, kind]),
    [[15, null, 'ladder'], [14, 5, 'poll']]);
});

test('투표 상태는 실제 마감 정보와 정해진 시각을 반영한다', () => {
  const base = Date.parse('2026-11-28T16:00:00Z');
  const scheduled = poll(1, { meta: { poll: { question: '순서', options: ['가', '나'], closesAt: '2026-11-28T16:00:00Z' } } });
  const manuallyClosed = poll(2, { poll: { closedAt: '2026-11-28T15:59:00Z' } });
  assert.equal(activityShelfItems([scheduled], base - 1)[0].closed, false);
  assert.equal(activityShelfItems([scheduled], base)[0].closed, true);
  assert.equal(activityShelfItems([manuallyClosed], base)[0].closed, true);
});

test('투표나 게임이 없는 페이지도 메시지 번호로 커서를 앞으로 이동한다', () => {
  assert.deepEqual(activityShelfPage({ messages: [{ id: 90 }, { id: 91 }], hasMore: true }, 92),
    { messages: [], before: 90, last: 91, hasMore: true });
  assert.equal(activityShelfPage({ messages: [{ id: 90 }], hasMore: true }, 90).hasMore, false);
  assert.equal(activityShelfPage({ messages: [], hasMore: true }, 90).hasMore, false);
});

test('대화방 게임 카드도 모아 보기에 들어가고, 제목이 없으면 게임 이름', () => {
  const card = (id, title) => ({ id, meta: { game: { type: 'dice', title } }, game: { id, v: 3, status: 'running' } });
  const items = activityShelfItems([card(20, '커피 내기'), card(21, ''), poll(19)]);
  assert.deepEqual(items.map(({ id, kind, title }) => [id, kind, title]), [[21, 'game', '주사위'], [20, 'game', '커피 내기'], [19, 'poll', '점심 투표']]);
  assert.equal(items[0].game.status, 'running');
});

test('이어 읽은 쪽은 앞에 붙이고, 다시 열면 전에 읽은 구간과 이어질 때만 합쳐요', () => {
  const page = (ids, before = null, hasMore = true) => activityShelfPage({ messages: ids.map((id) => (id % 10 ? { id } : poll(id))), hasMore }, before);
  const ids = (h) => h.messages.map((m) => m.id);
  let had = joinActivityPages(null, page([97, 98, 100]));
  had = joinActivityPages(had, page([80, 85, 96], 97), 97);
  assert.deepEqual([ids(had), had.before, had.last], [[80, 100], 80, 100]);
  assert.equal(joinActivityPages(had, page([10, 20], 97), 97), had, '그사이 구간이 바뀐 늦은 답은 넣지 않음');
  const back = joinActivityPages(had, page([99, 100, 110]));
  assert.deepEqual([ids(back), back.before, back.last, back.hasMore], [[80, 100, 110], 80, 110, true], '새 쪽만 더해 읽던 자리에서 이어 읽음');
  assert.deepEqual(ids(joinActivityPages(had, page([99, 110]))), [80, 110], '그사이 지워진 투표는 빠짐');
  const apart = joinActivityPages(had, page([200, 210]));
  assert.deepEqual([ids(apart), apart.before], [[200, 210], 200], '사이가 비면 그 쪽부터');
  assert.equal(joinActivityPages(had, page([1, 100], null, false)).hasMore, false, '새 쪽이 채널의 처음까지면 다 읽은 것');
  assert.equal(activityShelfItems(updateActivity(had, { event: 'message.updated', data: poll(80, { deleted: true }) }).messages).length, 1);
  assert.equal(updateActivity(had, { event: 'message.updated', data: { id: 85 } }), had);
});

test('채널 정보가 읽어 둔 것: 채널마다 기억하고, 고침은 반영하고, 보이는 사람이 바뀌거나 끊겼다 이어지면 버려요', () => {
  clearReads();
  const had = { messages: [poll(5)], before: 1, last: 9, hasMore: true };
  keepRead(7, had, updateActivity); setDry('7:acts', 20);
  readsHeard({ type: 'event', roomId: 7, event: 'message.updated', data: poll(5, { deleted: true }) });
  assert.equal(recallRead(7).messages[0].deleted, true);
  readsHeard({ type: 'event', roomId: 8, event: 'room.deleted' });
  assert.ok(recallRead(7), '다른 채널의 일');
  assert.equal(dryOf('7:acts'), 20);
  for (const msg of [{ type: 'room.accessLost', roomId: 7 }, { type: 'room.cleared', roomId: 7 }, { type: 'event', roomId: 7, event: 'member.changed', data: { left: 3 } }, { type: 'hello' }, { type: 'blocks.changed' }, { type: 'account.cache.removed', authors: [3] }]) {
    keepRead(7, had, updateActivity); setDry('7:acts', 20);
    readsHeard(msg);
    assert.deepEqual([recallRead(7), dryOf('7:acts')], [null, 0], msg.type);
  }
  for (const id of [1, 2, 3, 4, 5]) keepRead(id, had, updateActivity);
  assert.deepEqual([recallRead(1), !!recallRead(2), !!recallRead(5)], [null, true, true], '최근에 본 채널 넷까지');
  clearReads();
});

test('두 앱의 맨 바깥 화면이 알림을 넘기고, 로그아웃하면 비워요', async () => {
  const { readFileSync } = await import('node:fs');
  const mac = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const phone = readFileSync(new URL('../../mobile/src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(mac, /const onServer = \(msg\) => \{\n\s*readsHeard\(msg\);/);
  assert.match(mac.slice(mac.indexOf('const resetSession = useCallback'), mac.indexOf('setBookmarkRefs([]);')), /clearReads\(\);/);
  assert.match(phone, /const onEvent = \(m\) => \{\n\s*readsHeard\(m\);/);
  assert.match(phone, /clearInviteUrls\(\);\n\s*clearReads\(\);/);
});

test('끊긴 사이 지운 투표는 다시 이어지면 사라지고 늦게 열린 투표는 열쇠가 오면 나와요: 펴 있으면 보던 만큼 새로 읽어 바꾸고, 접혀 있으면 버려요', async (t) => {
  const dir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-activity-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const outfile = join(dir, 'section.mjs');
  await build({ stdin: { contents: "export { ActivityCollectionSection } from './src/components/InfoPanel.jsx'; export * from './src/lib/roomReads.js';", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'js' },
    outfile, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  const m = await import(pathToFileURL(outfile).href);
  let erased = false;
  let shut = false; // 10번 투표의 열쇠를 아직 받지 못함
  const all = () => Array.from({ length: 200 }, (_, i) => (i === 9 && shut ? { id: 10, meta: {}, locked: 'waiting' } : i === 4 && older ? poll(5) : i === 9 ? poll(10, erased ? { deleted: true } : {}) : i === 189 ? poll(190) : { id: i + 1, meta: {} }));
  let down = false;
  let gate = null; // 답을 잡아 두는 문
  let older = false; // 5번 투표도 있음
  const asked = [];
  const dom = await mountMini(t, act);
  dom.doc.documentElement.setAttribute('data-reduced-motion', ''); // 접고 펼치는 움직임 없이(자리 계산이 없는 문서)
  const heard = new Set();
  window.room = { onEvent: (fn) => { heard.add(fn); return () => heard.delete(fn); }, api: async (_, path) => {
    if (path.includes('/games')) return { games: [] };
    const before = Number(path.match(/before=(\d+)/)?.[1]) || null;
    asked.push(before);
    await gate?.promise;
    if (down) throw Object.assign(new Error('연결할 수 없어요'), { status: 0 });
    const rows = all().filter((x) => !before || x.id < before);
    return { me: {}, messages: rows.slice(-80), hasMore: rows.length > 80 };
  } };
  const draw = (open) => dom.render(React.createElement(m.ActivityCollectionSection, { roomId: 7, messages: [], open, onToggle() {}, onOpenMessage() {} }));
  const step = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const rows = () => (m.recallRead(7)?.messages || []).filter((x) => !x.deleted).map((x) => x.id);
  const had = () => m.keepRead(7, { messages: [poll(10), poll(190)], before: 1, last: 200, hasMore: false }, updateActivity);

  had();
  await draw(true); await step();
  assert.deepEqual(rows(), [10, 190]);
  asked.length = 0; erased = true;
  await act(async () => m.readsHeard({ type: 'hello' })); await step();
  assert.deepEqual([rows(), asked], [[190], [null, 121, 41]]);

  // 다시 읽는 사이 다른 투표가 바뀌고 다른 채널로 감: 옛 목록을 기억하지 않아요
  erased = false; had();
  await dom.render(null); await draw(true); await step();
  erased = true;
  gate = Promise.withResolvers();
  await act(async () => m.readsHeard({ type: 'hello' }));
  await act(async () => { for (const fn of [...heard]) fn({ type: 'event', roomId: 7, event: 'message.updated', data: poll(190, { bodyRev: 2 }) }); });
  assert.equal(m.recallRead(7), null, '다 읽기 전에는 기억하지 않음');
  await dom.render(null);
  gate.resolve(); gate = null; await step();
  assert.equal(m.recallRead(7), null);

  // 다시 읽다가 또 끊김: 보이던 목록을 두고 다음 연결을 기다려요
  erased = false; had();
  await draw(true); await step();
  const seen = () => dom.container.querySelectorAll('[data-post]').map((x) => Number(x.getAttribute('data-post')));
  assert.deepEqual(seen(), [190, 10]);
  erased = true; down = true;
  await act(async () => m.readsHeard({ type: 'hello' })); await step();
  assert.deepEqual([seen(), m.recallRead(7)], [[190, 10], null], '비우지 않고, 기억하지도 않음');
  down = false; asked.length = 0;
  await act(async () => m.readsHeard({ type: 'hello' })); await step();
  assert.deepEqual([seen(), rows(), asked], [[190], [190], [null, 121, 41]]);

  erased = false; had();
  await dom.render(null); await draw(true); await step();
  erased = true;
  await act(async () => m.readsHeard({ type: 'hello' })); // 읽는 사이 접음
  await draw(false); await step();
  assert.equal(rows().includes(10), false);
  erased = false; had();
  await dom.render(null); await draw(false); asked.length = 0; erased = true;
  await act(async () => m.readsHeard({ type: 'hello' })); await step();
  assert.deepEqual([rows(), asked], [[], []], '접혀 있으면 요청 없이 버림');

  erased = false; shut = true; older = true;
  m.keepRead(7, { messages: [poll(5), { id: 10, meta: {}, locked: 'waiting' }, poll(190)], before: 1, last: 200, hasMore: false }, updateActivity);
  await dom.render(null); await draw(true); await step();
  asked.length = 0; shut = false;
  await act(async () => m.readsHeard({ type: 'keys' })); await step();
  assert.deepEqual([m.recallRead(7).messages.map((x) => !!x.meta.poll), asked], [[true, true, true], [null, 121, 41]], '열쇠가 오면 잠겨 있던 투표가 나옴');
  asked.length = 0;
  await act(async () => m.readsHeard({ type: 'keys' })); await step();
  assert.deepEqual(asked, [], '열리지 않은 글이 없으면 다시 읽지 않음');
  m.clearReads();
});
