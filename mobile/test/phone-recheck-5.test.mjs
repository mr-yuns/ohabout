// "다시 확인"의 재검토에서 이어 고친 얼굴 사진·받은 질문의 기한(2026-12-27, 5차)
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';

const parts = await load('ui/parts.jsx');
const details = await load('ui/RoomDetails.jsx');
const { default: RoomIntro } = await load('ui/RoomIntro.jsx');
const { default: Profile } = await load('ui/Profile.jsx');
const { OnlineKey, OnlineLine, OnlineProvider } = await load('ui/OnlinePeople.jsx');
const { PickList, usePeople } = await load('ui/PeoplePick.jsx');
const { TurnList } = await load('ui/Notices.jsx');
const { default: Message } = await load('ui/Message.jsx');
const { MessageHits } = await load('ui/Search.jsx');
const profiles = await loadApp('src/lib/profiles.js');

const { createElement: h } = (await import('react')).default;
const JPG = 'data:image/jpeg;base64,/9j/4AAQ';
const noop = () => {};
const YUNA = 31;

/** 화면 하나와 서버 흉내. api(path) 가 돌려준 것을 받고, 사진은 늘 있어요. hear(photoV) 는 구성원이 바뀌었다는 소식이에요. */
async function world(t, api = () => ({})) {
  parts.clearPhotos();
  t.after(() => parts.clearPhotos());
  const photos = [];
  const on = new Set();
  const room = quietRoom({
    on: (_, fn) => on.add(fn), off: (_, fn) => on.delete(fn), user: { id: 1 },
    api: async (_, path) => { if (/\/photo$/.test(path)) { photos.push(path); return { photo: JPG }; } return api(path); },
  });
  const page = await phone(t);
  const settle = async () => { await page.settle(); await page.settle(); };
  const open = async (Component, props) => { await page.open((p) => h(parts.RoomContext.Provider, { value: room }, h(Component, p)), props); await settle(); };
  const face = (n = 0) => { const a = page.all('.avatar')[n]; return { photo: a.querySelectorAll('img').length > 0, tone: Number(/tone-(\d)/.exec(a.getAttribute('class'))[1]) }; };
  return {
    page, room, photos, open, settle, face, shown: (n) => face(n).photo,
    hear: async (photoV, tone = 4) => { await page.run(() => profiles.rememberProfiles([{ userId: YUNA, tone, photoV }])); await settle(); },
    emit: async (m) => { await page.run(() => { for (const fn of [...on]) fn(m); }); await settle(); },
  };
}
const dmOf = (photoV) => ({ id: 8, kind: 'dm', title: '최유나', dm: { userId: YUNA, name: '최유나', tone: 2, photoV } });

test('열어 둔 다이렉트 메시지의 머리·첫 화면: 상대가 사진을 올리고 바꾸고 지우면 그 자리에서 바뀌어요', async (t) => {
  for (const [name, Component, props] of [['머리', details.RoomDetailsButton, { info: dmOf(0), sub: '', open: false, onClick: noop }], ['첫 화면', RoomIntro, { roomId: 8, title: '최유나', dm: dmOf(0).dm }]]) await t.test(name, async (t) => {
    const s = await world(t);
    profiles.rememberProfiles([dmOf(0).dm]);
    await s.open(Component, props);
    assert.equal(s.shown(), false);
    await s.hear(1);
    assert.deepEqual(s.face(), { photo: true, tone: 4 }, '올린 사진과 색');
    await s.hear(2);
    assert.equal(s.photos.length, 2, '바꾼 사진을 새로 받아요');
    await s.hear(0);
    assert.equal(s.shown(), false, '지운 사진이 머리에만 남지 않아요');
  });
});

test('프로필 시트: 열어 둔 동안 바뀐 사진이 닿아요', async (t) => {
  const s = await world(t);
  await s.open(Profile, { person: { id: YUNA, name: '최유나', tone: 2, photoV: 0 }, c: { room: s.room, me: { id: 1 }, user: { id: 1 }, shared: { favoritePeople: [] }, rooms: [], back: noop, toast: noop, go: noop } });
  assert.equal(s.shown(), false);
  await s.hear(1);
  assert.equal(s.shown(), true);
  await s.hear(0);
  assert.equal(s.shown(), false);
});

test('사람 고르기: 받은 목록의 사진이 기억한 값보다 새것이고, 열어 둔 동안 온 소식도 닿아요', async (t) => {
  let photoV = 2;
  const s = await world(t, (path) => (path.startsWith('/api/users?') ? { users: [{ id: YUNA, name: '최유나', email: 'yuna@example.com', tone: 3, photoV }] } : { users: [] }));
  await s.hear(1); // 전에 채널에서 본 사람
  let people;
  function Pick() { people = usePeople(s.room, 1); return h(PickList, { people, query: '', onQuery: noop, favorites: [], user: { id: 1 }, mode: 'single', onPick: noop, onProfile: noop }); }
  await s.open(Pick, {});
  assert.deepEqual([s.face(), s.photos.at(-1)], [{ photo: true, tone: 3 }, `/api/users/${YUNA}/photo`]);
  assert.equal(s.photos.length, 1, '새 번호의 사진 하나만 받아요(지난 번호의 사진은 그 사이 지워졌을 수 있어요)');
  await s.hear(0);
  assert.equal(s.shown(), false);
  photoV = 5; // 이 폰에 소식이 오지 않는 사람(함께 있는 채널이 없음)도 다시 받으면 맞아요
  await s.page.run(() => people.reload());
  await s.settle();
  assert.equal(s.shown(), true);
});

test('접속 중인 사람 줄과 구성원 시트: 사진이 있는 사람은 사진으로, 열어 둔 동안 올리고 지운 것도 바로', async (t) => {
  let photoV = 0;
  const row = () => ({ id: YUNA, name: '최유나', title: '디자이너', tone: 3, photoV, online: true });
  const s = await world(t, (path) => (path.startsWith('/api/online') ? { members: true, paged: true, users: [row()], onlineIds: [1, YUNA], total: 2, next: null, hasMore: false } : {}));
  const c = { room: s.room, conn: { status: 'connected' }, user: { id: 1, name: '나', tone: 0, photoV: 0 }, space: { id: 7, name: '디자인' }, spaces: [{ id: 7, memberIds: [1, YUNA] }], go: noop, toast: noop };
  await s.open((p) => h(OnlineProvider, { ...p, active: true }, h(OnlineKey), h(OnlineLine, p)), { c });
  await s.page.press('현재 접속자 2명');
  // 얼굴 줄(나를 뺀 접속 중인 사람)이 앞, 시트의 구성원이 뒤
  const at = () => s.page.all('.side-face').length + s.page.all('.sheet-person').findIndex((b) => /최유나/.test(b.textContent));
  assert.deepEqual([s.page.all('.side-face').length, at()], [1, 2], s.page.text());
  assert.equal(s.shown(at()), false);
  await s.hear(1);
  assert.deepEqual([s.shown(0), s.shown(at())], [true, true], '올린 사진');
  await s.hear(0);
  assert.deepEqual([s.shown(0), s.shown(at())], [false, false], '지운 사진');
  photoV = 7; // 소식을 받지 못하는 사람: 목록을 다시 받을 때
  await s.emit({ type: 'hello' });
  await new Promise((r) => setTimeout(r, 600));
  await s.settle();
  assert.equal(s.shown(at()), true, '다시 받은 목록의 사진');
});

test('찾은 글: 글쓴이의 사진·색도 기억한 값이라 열어 둔 동안 바뀌고, 봇의 글은 봇 얼굴이에요', async (t) => {
  const s = await world(t);
  await s.hear(1);
  const hit = (id, extra) => ({ id, roomId: 7, roomTitle: '디자인', authorName: '최유나', authorId: YUNA, authorIsAi: false, createdAt: '2026-12-27T01:00:00Z', preview: '색', ...extra });
  await s.open(MessageHits, { hits: [hit(1), hit(2, { authorIsAi: true, authorName: '최유나님의 봇' })], query: '색', c: { rooms: [dmOf(0)], user: { id: 1, tone: 0 } } });
  assert.deepEqual([s.face(0), s.shown(1)], [{ photo: true, tone: 4 }, false]); // 다이렉트 메시지 목록의 옛 색(2)이 아니라
  assert.match(s.page.all('.avatar')[1].getAttribute('class'), /\bai\b/);
  await s.hear(0, 5);
  assert.deepEqual(s.face(0), { photo: false, tone: 5 });
});

test('저장하기 전의 내 색·사진은 기억한 값이 아니라 고른 값으로 보여요', async (t) => {
  const s = await world(t);
  await s.hear(1, 4);
  await s.open(parts.Avatar, { id: YUNA, name: '최유나', tone: 5, photo: '', preview: true });
  assert.deepEqual(s.face(), { photo: false, tone: 5 });
  await s.open(parts.Avatar, { id: YUNA, name: '최유나', tone: 5, photo: undefined, preview: true });
  assert.deepEqual(s.face(), { photo: true, tone: 5 }, '사진은 그대로 두고 색만 골랐을 때');
});

test('받은 질문: 목록을 열어 둔 채 기한이 지나면 말과 색이 바뀌어요', async (t) => {
  const due = new Date(2026, 11, 27, 15, 0).getTime();
  mock.timers.enable({ apis: ['Date', 'setInterval'], now: due - 90e3 });
  t.after(() => mock.timers.reset());
  const s = await world(t);
  const item = { type: 'question', messageId: 5, roomId: 7, roomTitle: '디자인', authorId: YUNA, authorName: '최유나', title: '이 색으로 갈까요?', createdAt: new Date(due - 36e5).toISOString(), dueAt: new Date(due).toISOString() };
  await s.open(TurnList, { kind: 'question', c: { room: s.room, rooms: [], user: { id: 1 }, turn: { list: { questions: [item], decisions: [], waiting: [] }, loaded: true, reload: async () => {} }, openRoom: noop, toast: noop, back: noop } });
  const chip = () => { const e = s.page.all('.turn-place')[0].querySelectorAll('em')[0]; return [e.textContent, e.getAttribute('class'), e.getAttribute('aria-label')]; };
  assert.deepEqual(chip(), ['오늘 오후 3:00까지', 'soon', '기한 오늘 오후 3:00까지']);
  await s.page.run(() => mock.timers.tick(120e3));
  assert.deepEqual(chip(), ['오늘 오후 3:00 지남', 'over', '기한 지남 · 오늘 오후 3:00까지였어요']);
});

test('판정 요청 글: 머리의 기한은 받은 질문 목록과 같은 짧은 글·색이고, 글을 열어 둔 채 지나면 바뀌어요', async (t) => {
  const due = new Date(2026, 11, 27, 15, 0).getTime();
  mock.timers.enable({ apis: ['Date', 'setInterval'], now: due - 90e3 });
  t.after(() => mock.timers.reset());
  const s = await world(t);
  const m = { id: 60, roomId: 7, kind: 'decision_request', authorId: 1, authorName: '나', body: '재시도 3회로 충분한지', createdAt: new Date(due - 36e5).toISOString(), reactions: [], meta: { decisionKind: 'tech', draftId: 59, dueAt: new Date(due).toISOString() } };
  await s.open(Message, { m, room: s.room, roomId: 7, me: { id: 1, name: '나' }, names: [], byId: new Map(), people: new Map(), onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop });
  const chip = () => { const e = s.page.all('.kind-due')[0]; return [e.textContent, e.getAttribute('class'), e.getAttribute('aria-label')]; };
  assert.deepEqual(chip(), ['오늘 오후 3:00까지', 'kind-due soon', '기한 오늘 오후 3:00까지']);
  await s.page.run(() => mock.timers.tick(120e3));
  assert.deepEqual(chip(), ['오늘 오후 3:00 지남', 'kind-due over', '기한 지남 · 오늘 오후 3:00까지였어요']);
});
