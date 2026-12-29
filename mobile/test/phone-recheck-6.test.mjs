// 얼굴(사진·색·상태 메시지)은 마지막으로 바뀐 것이 보여요(2026-12-27, 6차). 차례를 섞어 보는 시험은 app/test/faceOrder.test.mjs(같은 lib/profiles.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';

const parts = await load('ui/parts.jsx');
const { default: Profile } = await load('ui/Profile.jsx');
const { default: RoomIntro } = await load('ui/RoomIntro.jsx');
const profiles = await loadApp('src/lib/profiles.js');
const { roomsAfterMembers } = await loadApp('src/lib/spaces.js');

const { createElement: h } = (await import('react')).default;
const JPG = 'data:image/jpeg;base64,/9j/4AAQ';
const noop = () => {};
const YUNA = 31;

async function world(t) {
  parts.clearPhotos();
  t.after(() => parts.clearPhotos());
  const room = quietRoom({ on: noop, off: noop, user: { id: 1 }, api: async (_, path) => (/\/photo$/.test(path) ? { photo: JPG } : {}) });
  const page = await phone(t);
  const settle = async () => { await page.settle(); await page.settle(); };
  return {
    page, room,
    open: async (Component, props) => { await page.open((p) => h(parts.RoomContext.Provider, { value: room }, h(Component, p)), props); await settle(); },
    hear: async (list, live) => { await page.run(() => profiles.rememberProfiles(list, live)); await settle(); },
    face: () => { const a = page.all('.avatar')[0]; return { photo: a.querySelectorAll('img').length > 0, tone: Number(/tone-(\d)/.exec(a.getAttribute('class'))[1]) }; },
  };
}
const SERVERS = [['새 서버', (faceV) => ({ faceV })], ['옛 서버(1.0.97)', () => ({})]];

test('다이렉트 메시지 목록의 상대 줄이 다른 까닭(워크스페이스에 들어옴)으로 새로 만들어져도, 그사이 올린 사진·색이 그대로예요', async (t) => {
  for (const [name, n] of SERVERS) await t.test(name, async (t) => {
    const s = await world(t);
    let rooms = [{ id: 8, kind: 'dm', dm: { userId: YUNA, name: '최유나', tone: 2, photoV: 0, statusText: '', spaceIds: [1], ...n(0) } }];
    const keep = () => s.hear([{ id: 1, tone: 0, photoV: 0, ...n(0) }, ...rooms.map((r) => r.dm)]); // MobileApp 이 목록이 바뀔 때마다 하는 일
    await keep();
    await s.open(RoomIntro, { roomId: 8, title: '최유나', dm: rooms[0].dm });
    assert.deepEqual(s.face(), { photo: false, tone: 2 });
    await s.hear([{ userId: YUNA, tone: 4, photoV: 1, statusText: '', ...n(2) }], true); // 사진·색을 바꿨다는 소식
    rooms = roomsAfterMembers(rooms, { spaceId: 2, joined: [YUNA], left: [] }); // 새 목록이 오기 전에
    await keep();
    assert.deepEqual(s.face(), { photo: true, tone: 4 });
    rooms = [{ id: 8, kind: 'dm', dm: { userId: YUNA, name: '최유나', tone: 4, photoV: 1, statusText: '', spaceIds: [1, 2], ...n(2) } }];
    await keep();
    assert.deepEqual(s.face(), { photo: true, tone: 4 }, '새로 받은 목록에서도');
  });
});

test('사진이 없던 때의 답이 첫 사진 소식보다 늦게 와도 글자로 굳지 않아요(상대·내 얼굴)', async (t) => {
  for (const [name, n] of SERVERS) for (const id of [YUNA, 1]) await t.test(`${name}, ${id === 1 ? '나' : '상대'}`, async (t) => {
    const s = await world(t);
    const row = (o) => ({ id, name: '최유나', tone: 3, photoV: 0, statusText: '', ...o });
    await s.hear([row(n(1))]);
    await s.open(parts.Avatar, { id, name: '최유나' });
    await s.hear([row({ photoV: 1, ...n(2) })], true);
    await s.hear([row(n(1))]); // 늦게 온 옛 답
    if (n(1).faceV) assert.deepEqual(s.face(), { photo: true, tone: 3 });
    await s.hear([row({ photoV: 1, tone: 5, ...n(3) })]); // 다음에 받은 목록
    assert.deepEqual(s.face(), { photo: true, tone: 5 });
  });
});

test('프로필 시트: 열어 둔 동안 바꾼 상태 메시지도 사진·색처럼 바로 바뀌고, 비우면 사라져요', async (t) => {
  const s = await world(t);
  const row = (o) => ({ id: YUNA, name: '최유나', tone: 2, photoV: 0, ...o });
  await s.hear([row({ statusText: '회의 중', faceV: 1 })]);
  await s.open(Profile, { person: row({ statusText: '회의 중' }), c: { room: s.room, me: { id: 1 }, user: { id: 1 }, shared: { favoritePeople: [] }, rooms: [], back: noop, toast: noop, go: noop } });
  const status = () => s.page.all('.pf-status').map((e) => e.textContent).join();
  assert.equal(status(), '회의 중');
  await s.hear([row({ statusText: '휴가예요', faceV: 2 })], true);
  assert.equal(status(), '휴가예요');
  await s.hear([row({ statusText: '', faceV: 3 })], true);
  assert.equal(status(), '');
});
