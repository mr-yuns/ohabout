// Mac 의 북마크 목록과 찾기 결과: 봇 글을 대화와 같은 이름으로(정함 187). 봇 글이 주인 이름으로 보여 사람이 쓴 글처럼 읽히지 않게
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: BookmarksDialog } = await server.ssrLoadModule('/src/dialogs/BookmarksDialog.jsx');
const { useBotAliases } = await server.ssrLoadModule('/src/lib/useBotAliases.js');
const h = React.createElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const row = (messageId, more) => ({ roomId: 1, messageId, roomTitle: '배포 준비', body: '네', authorName: '이동료', createdAt: '2026-12-06T01:00:00Z', kind: 'chat', ...more });

test('북마크: 사람의 봇 글은 별칭이나 "○○님의 봇", 서비스 봇 글은 봇 이름, 사람 글은 사람 이름', async (t) => {
  const m = await mountMini(t, act);
  const items = [row(1, { authorIsAi: true, authorBotAlias: '동료봇' }), row(2, { authorIsAi: true }), row(3, { authorIsAi: true, svcName: '배포 알리미' }), row(4), row(5, { authorName: undefined })];
  globalThis.window.room = new Proxy({}, { get: (_, k) => (k === 'bookmarks' ? async () => items : String(k).startsWith('on') ? () => () => {} : async () => items) });
  await m.render(h(BookmarksDialog, { onClose() {}, onOpen() {}, onToast() {} }));
  await settle();
  const names = [...m.container.querySelectorAll('.bookmark-head')].map((x) => x.querySelector('span').textContent.split(' · '));
  assert.deepEqual(names.map((x) => (x.length > 1 ? x[0] : '')), ['동료봇', '이동료님의 봇', '배포 알리미', '이동료', '']);
});

test('찾기 결과의 별칭: 목록을 먼저 보이고 답이 오면 바꿔요. 같은 봇은 한 번만, 받은 구성원 줄이 있으면 묻지 않음', async (t) => {
  const m = await mountMini(t, act);
  const asked = [], waits = [];
  const read = (roomId, owners) => { asked.push([roomId, owners]); return new Promise((resolve, reject) => { waits.push({ resolve, reject }); }); };
  let names;
  const List = ({ rows, ...more }) => { const aliasOf = useBotAliases(rows, read, more); names = rows.map(aliasOf); return null; };
  const bot = (roomId, authorId, more) => ({ roomId, authorId, authorIsAi: true, ...more });
  await m.render(h(List, { rows: [bot(7, 5), bot(7, 9, { svcName: '배포 알리미' }), { roomId: 7, authorId: 5 }] }));
  assert.deepEqual([names, asked], [['', '', ''], [[7, [5]]]]);
  await m.render(h(List, { rows: [bot(7, 5), bot(7, 5), bot(8, 5)] })); // 답을 기다리는 사이 결과가 늘어남
  assert.deepEqual(asked, [[7, [5]], [8, [5]]]);
  await act(async () => { waits[0].resolve(new Map([[5, '동료봇']])); waits[1].reject(new Error('x')); });
  await settle();
  assert.deepEqual(names, ['동료봇', '동료봇', '']);
  await m.render(h(List, { rows: [bot(8, 5), bot(undefined, 6), bot(undefined, 7)], roomId: 7, members: [{ userId: 6, botAlias: ' 나래봇 ' }, { userId: 7 }] }));
  await settle();
  assert.deepEqual([names, asked.length], [['', '나래봇', ''], 2], '못 읽은 것은 조금 뒤에 다시 물음');
});

test('찾기 결과의 별칭: 못 읽으면 조금 뒤 다시 묻고, 떠 있는 동안 바뀐 별칭과 나간 사람은 구성원 알림으로 바로 맞춤(P3-5)', async (t) => {
  const m = await mountMini(t, act);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked = [], hear = new Set();
  let down = true, names;
  const room = { onEvent: (fn) => { hear.add(fn); return () => hear.delete(fn); } };
  const read = async (roomId, owners) => { asked.push([roomId, owners]); if (down) throw new Error('offline'); return new Map(owners.map((id) => [id, `봇${id}`])); };
  const List = ({ rows }) => { const aliasOf = useBotAliases(rows, read, { room }); names = rows.map(aliasOf); return null; };
  const bot = (authorId) => ({ roomId: 7, authorId, authorIsAi: true });
  const calm = () => act(async () => { for (let i = 0; i < 30; i += 1) await null; });
  const tick = async (ms) => { await calm(); await act(async () => { t.mock.timers.tick(ms); }); await calm(); };
  const tell = (data, roomId = 7) => act(async () => { for (const fn of [...hear]) fn({ type: 'event', roomId, event: 'member.changed', data }); });
  await m.render(h(List, { rows: [bot(5), bot(6)] }));
  assert.deepEqual([names, asked.length], [['', ''], 1]);
  await tick(5000);
  assert.equal(asked.length, 2, '5초 뒤 다시');
  await tick(5000);
  assert.equal(asked.length, 2, '그다음은 더 늦게');
  down = false;
  await tick(5000);
  assert.deepEqual([names, asked.length], [['봇5', '봇6'], 3]);
  await tell({ member: { userId: 5, botAlias: '새 이름' } });
  await tell({ left: 6 });
  await tell({ member: { userId: 5, botAlias: '다른 방' } }, 8);
  assert.deepEqual([names, asked.length], [['새 이름', ''], 3], '다시 묻지 않고 바로');
  await m.render(null);
  assert.equal(hear.size, 0);
});
