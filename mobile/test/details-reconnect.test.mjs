// 끊겼다 다시 이어진 뒤의 채널 정보(app/src/lib/roomReads.js): 그사이 고치거나 지운 글의 옛 판이 남지 않고, 늦게 온 열쇠로 열린 글이 나와요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { server } from './support/stage.mjs';
import { mountMini } from '../../app/test/support/miniDom.mjs';

test.after(() => server.close());
const step = (ms) => act(() => new Promise((r) => setTimeout(r, ms)));
const wait = async (ms) => { for (let left = ms; left >= 0; left -= 10) await step(10); };
const row = (id, extra = {}) => ({ id, roomId: 7, authorId: 5, authorName: '가온', bodyRev: 1, createdAt: '2026-12-01T01:00:00Z', kind: 'user', body: '', meta: {}, ...extra });
const file = (id) => row(id, { meta: { files: [{ id: `f${id}`, name: `현장${id}.pdf`, size: 10 }] } });

/** n: 채널의 글 수, files: 파일이 있는 글. draw(open, 더 넘길 것) · fresh(): 방 화면이 새로 받음(최근 50개) · now(): 기억해 둔 [개수, 파일이 보이는 글] · lines: 모아보기에 그려진 줄 [글, 화면에서의 자리] · hold()/release(): 지난 쪽의 답을 잡아 두기/보내기 */
async function stage(t, { n = 300, files = [20, 290] } = {}) {
  const { default: RoomDetails } = await server.ssrLoadModule('/src/ui/RoomDetails.jsx');
  const reads = await server.ssrLoadModule('@app/lib/roomReads.js');
  const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
  reads.clearReads();
  t.after(reads.clearReads);
  const s = { reads, rows: new Map(), asked: [], down: false, gate: null, loaded: 1, lines: [[20, 300]] };
  s.fill = () => { s.rows.clear(); for (let id = 1; id <= n; id += 1) s.rows.set(id, files.includes(id) ? file(id) : row(id)); };
  s.fill();
  const all = () => [...s.rows.values()].sort((a, b) => a.id - b.id);
  const heard = new Set();
  const room = {
    user: { id: 4 }, on: (_, fn) => heard.add(fn), off: (_, fn) => heard.delete(fn),
    api: async (method, path) => {
      const q = new URLSearchParams(path.split('?')[1]);
      const page = q.get('limit') === '100';
      if (page) s.asked.push(Number(q.get('before')) || 'latest');
      if (page) await s.gate?.promise;
      if (page && s.down) throw Object.assign(new Error('연결할 수 없어요'), { status: 0 });
      const got = all().filter((m) => m.id < (Number(q.get('before')) || Infinity));
      return structuredClone({ room: { id: 7, title: '출시', kind: 'feature' }, me: { userId: 4 }, members: [], messages: got.slice(-100), hasMore: got.length > 100 });
    },
  };
  const dom = await mountMini(t, act);
  Object.assign(window, { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) }); // 움직임 줄이기: 화면이 바로 바뀜
  document.documentElement.html = true; // 길이·곡선 값은 무대의 것(stage.mjs)
  const make = document.createElement;
  document.createElement = (tag) => Object.assign(make(tag), { animate: () => ({ cancel() {} }), closest: () => null });
  const find = document.querySelectorAll;
  document.querySelectorAll = (sel) => (sel === '[data-post]' ? s.lines.map(([id, top]) => ({ closest: () => null, getBoundingClientRect: () => ({ top, bottom: top + 50, height: 50 }), getAttribute: () => String(id) })) : find.call(document, sel));
  globalThis.innerHeight = 800;
  t.after(() => { delete globalThis.innerHeight; });
  let messages = [];
  s.fresh = () => { messages = structuredClone(all().slice(-50)); s.loaded += 1; };
  s.fresh();
  s.live = (id) => { messages = [...messages, s.rows.get(id)]; }; // 실시간으로 온 글: 통째로 새로 받은 것은 아님
  s.draw = (open, extra = {}) => dom.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(RoomDetails, { room, roomId: 7, userId: 4, snapshot: null, messages, loaded: s.loaded, hasMore: true, open, onClose() {}, ...extra })));
  s.leave = () => dom.render(null);
  s.hold = () => { s.gate = Promise.withResolvers(); };
  s.release = () => { s.gate.resolve(); s.gate = null; };
  s.keep = () => reads.keepRead(7, { list: all(), more: false }, (had) => had); // 전에 끝까지 읽어 둔 것
  s.say = (type) => act(async () => { reads.readsHeard({ type }); for (const fn of [...heard]) fn({ type }); });
  s.erase = (id) => s.rows.set(id, row(id, { deleted: true, bodyRev: 2 }));
  s.write = (count) => { for (let i = 0; i < count; i += 1) s.rows.set(s.rows.size + 1, row(s.rows.size + 1)); };
  s.now = () => { const had = reads.recallRead(7); return had && [had.list.length, had.list.filter((m) => m.meta.files).map((m) => m.id)]; };
  return s;
}

test('닫혀 있을 때 다시 이어지면 끊기기 전의 방 화면 글도 쓰지 않아요: 방 화면이 새로 받은 글로 시작해요', async (t) => {
  const s = await stage(t, { files: [20, 265, 290] });
  s.keep();
  await s.draw(false);
  assert.deepEqual(s.now(), [300, [20, 265, 290]], '전에 읽어 둔 것에서 이어 감');
  s.erase(20); s.erase(265); s.write(20); // 265 는 방 화면에도 있던 글: 새로 받은 최근 50개(271~320) 밖으로 밀려남
  await s.say('hello');
  assert.equal(s.now(), null, '새로 받기 전에는 아무것도 남기지 않음');
  s.live(320);
  await s.draw(false);
  assert.equal(s.now(), null, '실시간으로 온 글이 붙어도 새로 받은 것이 아님');
  s.fresh();
  await s.draw(false);
  assert.deepEqual([s.now(), s.asked], [[50, [290]], []], '요청 없이 새로 받은 글만');
  await s.leave(); await s.draw(false);
  assert.deepEqual(s.now(), [50, [290]], '채널을 나갔다 와도 그대로');
});

test('보고 있을 때 다시 이어지면 같은 구간을 새로 읽어 바꿔요: 방 화면이 먼저 받아도, 나중에 받아도', async (t) => {
  const s = await stage(t, { files: [20, 265, 290] });
  for (const late of [false, true]) {
    s.fill(); s.fresh(); s.keep();
    await s.draw(true); await wait(30);
    s.asked.length = 0;
    s.erase(20); s.erase(265); s.write(20);
    await s.say('hello');
    if (!late) { s.fresh(); await s.draw(true); }
    await wait(60);
    assert.deepEqual([s.now(), s.asked], [[320, [290]], ['latest', 221, 121, 21]], late ? '정보가 먼저' : '방 화면이 먼저');
    if (late) { s.fresh(); await s.draw(true); await wait(30); }
    assert.deepEqual(s.now(), [320, [290]]);
    await s.leave();
  }
});

test('다시 읽는 사이 닫거나 다른 채널로 가면 옛것을 기억하지 않아요', async (t) => {
  const s = await stage(t);
  for (const away of [() => s.draw(false), s.leave]) {
    s.rows.set(20, file(20));
    s.fresh(); s.keep();
    await s.draw(true); await wait(30);
    assert.deepEqual(s.now()[1], [20, 290]);
    s.erase(20);
    s.hold();
    await s.say('hello');
    s.fresh();
    await s.draw(true); await wait(20); // 방 화면이 먼저 받음
    assert.equal(s.now(), null, '다 읽기 전에는 기억하지 않음');
    await away(); s.release(); await wait(60);
    assert.equal((s.now()?.[1] || []).includes(20), false);
    await s.leave(); s.reads.clearReads();
  }
});

test('다시 읽다가 또 끊기면 보이던 목록을 두고, 방 화면이 새로 받거나 다시 이어지면 읽어요', async (t) => {
  const s = await stage(t);
  s.keep();
  await s.draw(true); await wait(30);
  s.erase(20);
  for (const again of [() => s.say('hello'), async () => { s.fresh(); await s.draw(true); }]) {
    s.down = true;
    await s.say('hello'); await wait(40);
    assert.equal(s.now(), null, '옛것이라 기억하지 않음');
    s.down = false; s.asked.length = 0;
    await again(); await wait(60);
    assert.deepEqual([s.now(), s.asked], [[300, [290]], ['latest', 201, 101]]);
  }
});

test('지난 글 둘레를 보며 연 정보가 가장 새 쪽을 받는 사이 다시 이어지면 한 번 더 읽어요', async (t) => {
  const s = await stage(t);
  s.hold();
  await s.draw(true, { gap: true, messages: [] }); await wait(30);
  assert.deepEqual([s.now(), s.asked], [null, ['latest']], '아직 받는 중');
  await s.say('hello'); s.release(); await wait(60);
  assert.deepEqual([s.now(), s.asked], [[100, [290]], ['latest', 'latest']]);
});

test('다시 읽을 때는 지금 보이는 자리까지만 읽어요: 길게 읽어 둔 목록을 처음부터 모두 받지 않아요', async (t) => {
  const s = await stage(t, { n: 2000, files: [20, 1700, 1990] });
  s.keep();
  await s.draw(true); await wait(30);
  s.lines = [[1990, -400], [1700, 300], [20, 900]]; // 위로 지나간 줄 · 보이는 줄 · 아직 아래에 있는 줄
  s.asked.length = 0;
  await s.say('hello'); await wait(60);
  assert.deepEqual([s.now(), s.asked], [[400, [1700, 1990]], ['latest', 1901, 1801, 1701]]);
  s.lines = []; s.asked.length = 0;
  await s.say('hello'); await wait(60);
  assert.deepEqual([s.now(), s.asked], [[100, [1990]], ['latest']], '보이는 줄이 없으면 가장 새 쪽만');
});

test('늦게 열린 글은 열쇠가 오면 나와요: 열리지 않은 글이 없으면 다시 읽지 않고, 잇달아 온 열쇠는 묶어요', async (t) => {
  const s = await stage(t);
  s.rows.set(20, row(20, { locked: 'waiting' }));
  s.keep();
  await s.draw(true); await wait(30);
  assert.deepEqual(s.now()[1], [290]);
  s.asked.length = 0;
  await s.say('keys'); await s.say('keys'); // 다른 채널의 열쇠가 먼저 옴
  s.rows.set(20, file(20));
  await s.say('keys'); await wait(60);
  assert.deepEqual(s.asked, ['latest', 201, 101], '처음 것에 한 번');
  await wait(1100);
  assert.equal(s.now()[1].includes(20), true, '마지막 열쇠 뒤에도 새로 읽음');
  const had = s.asked.length;
  await s.say('keys'); await wait(1100);
  assert.equal(s.asked.length, had, '모두 열렸으면 읽지 않음');
  await s.leave();
  s.rows.set(20, row(20, { locked: 'failed' }));
  s.keep();
  await s.say('keys');
  assert.equal(s.now(), null, '화면이 없으면 열리지 않은 글이 섞인 기억만 버림');
});
