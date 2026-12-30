// iPhone 내 메모(src/ui/HomeMemo.jsx): 쓰기·옮기기·겹침·지우기·크게 보기는 Mac 홈과 같은 장면(app/test/support/memoBook.mjs)으로 보고, 여기서는 폰에만 있는 것(잠긴 보관, 뒤로 가기, 예전 쓰기 칸의 글)을 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';
import { bookCases, hearing, memoServer, sizing } from '../../app/test/support/memoBook.mjs';
import { DraftStore } from '../src/bridge/draftStore.js';

const KEY = new Uint8Array(32).fill(7);
/** 이 폰의 잠긴 보관(IndexedDB 자리). open: 앱을 켬 */
function phoneDisk() {
  const rows = new Map();
  const backend = { entries: async () => [...rows], set: async (k, v) => { rows.set(k, v); }, delete: async (k) => { rows.delete(k); } };
  return { rows, open: async (userId = 1) => { const d = new DraftStore({ backend, key: KEY, userId }); await d.open(); return d; } };
}
let logins = 0;
async function iphone(t, server, disk = phoneDisk()) {
  const { default: MemoScreen } = await load('ui/HomeMemo.jsx');
  const screen = await phone(t);
  const hear = hearing(screen);
  const fits = sizing(t);
  const told = [];
  const start = async () => ({ ...server.phone, epoch: logins += 1, user: { id: 1 }, drafts: await disk.open() });
  let room = await start();
  t.after(() => room.drafts?.stop());
  const w = {
    screen, doc: screen.doc, hear, told, disk, backs: 0,
    get room() { return room; },
    show: () => { screen.view.room = room; return screen.open(MemoScreen, { c: { room, toast: (text, _kind, _ms, action) => told.push({ text, label: action?.label, run: action?.onClick }), back: () => { w.backs += 1; } } }); },
    leave: () => screen.draw(null),
    restart: async () => { await w.leave(); await room.drafts.flush(); await room.drafts.stop(); room = await start(); },
    small: () => screen.press('뒤로'),
    fits: (n) => fits(screen, n),
    confirm: () => screen.on(screen.all('.sheet-actions')[0].querySelectorAll('button').find((b) => b.textContent === '삭제'), 'onClick'),
  };
  return w;
}
bookCases(test, 'iPhone 내 메모', (t, server) => iphone(t, server));

test('쓰던 메모는 이 폰의 잠긴 보관 한 자리에 두고(글이 그대로 보이지 않게), 서버가 받으면 지워요', async (t) => {
  const server = memoServer();
  server.fail = { add: Object.assign(new Error('끊김'), { code: 'offline' }) };
  const w = await iphone(t, server);
  await w.show();
  await w.screen.type('textarea', '쓰던 메모');
  await w.leave();
  await w.room.drafts.flush();
  assert.deepEqual([...w.disk.rows.keys()], ['draft:memo:new']);
  assert.doesNotMatch(Buffer.from([...w.disk.rows.values()][0]).toString('utf8'), /쓰던 메모/);
  server.fail = {};
  await w.show();
  await w.screen.run(() => new Promise((r) => { setTimeout(r, 30); }));
  assert.deepEqual(server.texts(), ['쓰던 메모']);
  await w.room.drafts.flush();
  assert.equal(w.disk.rows.size, 0);
});

test('로그인이 바뀌면 앞 사람의 글은 보이지 않고 보내지도 않아요', async (t) => {
  const server = memoServer();
  server.fail = { add: Object.assign(new Error('끊김'), { code: 'offline' }) };
  const w = await iphone(t, server);
  await w.show();
  await w.screen.type('textarea', '앞 사람 글');
  await w.leave();
  Object.assign(w.room, { epoch: logins += 1, drafts: null }); // 로그아웃하고 다른 사람이 로그인
  server.fail = {};
  server.calls.length = 0;
  await w.show();
  assert.equal(w.screen.propsOf(w.screen.all('textarea')[0]).value, '');
  assert.deepEqual(server.calls, []);
});

test('예전 앱의 쓰기 칸에 쓰던 글은 날짜 없는 새 메모로 한 번만 이어져요', async (t) => {
  const disk = phoneDisk();
  const old = await disk.open();
  old.attach('memo:new', { read: () => ({ text: '예전에 쓰던 글' }), clear() {} });
  old.touch('memo:new', false);
  await old.flush();
  await old.stop();
  const server = memoServer();
  const w = await iphone(t, server, disk);
  await w.show();
  await w.screen.run(() => new Promise((r) => { setTimeout(r, 30); }));
  assert.deepEqual(server.calls.map((c) => c.slice(0, 3)), [['add', '예전에 쓰던 글', '']]);
  await w.restart();
  await w.show();
  await w.screen.run(() => new Promise((r) => { setTimeout(r, 30); }));
  assert.equal(server.calls.length, 1);
});

test('뒤로 가기: 크게 보기에서는 작게 보기로, 그다음에 화면을 나가요(끌어서 뒤로·Android 뒤로도 같은 단추를 눌러요)', async (t) => {
  const w = await iphone(t, memoServer());
  await w.show();
  const step = () => 'data-step-back' in w.screen.all('.memo-screen')[0].attrs;
  assert.equal(step(), false);
  await w.screen.press('크게 보기');
  assert.equal(step(), true);
  await w.screen.press('뒤로');
  assert.deepEqual([w.screen.all('.cal.big').length, w.backs], [0, 0]);
  await w.screen.press('뒤로');
  assert.equal(w.backs, 1);
});
