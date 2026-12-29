// 열어 둔 다이렉트 메시지가 다른 워크스페이스로 옮겨지면 그대로 이어지고(S2P-20), 정말 볼 수 없게 된 때만 닫혀요. 서버는 두 사람이 함께 쓰는 다른 곳으로 옮긴 뒤 빠진 워크스페이스를 알려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const noop = () => {};
const quiet = { on: () => noop, off: noop };
const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
await load('ui/Game.jsx'); // 채널을 열면 뒤에서 받는 부품

async function open(t, { threadId = null, dm = true } = {}) {
  const s = await phone(t), me = { id: 1, name: '나' }, heard = new Set(), asked = [];
  const root = { id: 3, roomId: 7, kind: 'chat', authorId: 5, authorName: '박세찬', body: '지난 글', createdAt: '2026-12-20T00:00:00Z' }, reply = { ...root, id: 4, threadId: 3, body: '지난 답글' };
  const server = { spaceId: 1, status: 200, hold: null };
  const answer = async (method, path) => {
    asked.push(path);
    const out = /thread/.test(path) ? { root, replies: [reply], hasMore: false, hasNewer: false }
      : /^\/api\/rooms\/7\?/.test(path) ? { room: { id: 7, title: dm ? '박세찬' : '개발', kind: dm ? 'dm' : 'discussion', spaceId: server.spaceId, memberCount: 2, ...(dm ? { dm: { userId: 5, name: '박세찬' } } : {}) }, me: { userId: 1, lastReadId: 4 }, members: [{ userId: 1, name: '나' }, { userId: 5, name: '박세찬' }], messages: [root], pins: [], tasks: [], hasMore: false, hasNewer: false } : {};
    if (server.hold && /^\/api\/rooms\/7/.test(path)) await server.hold;
    if (server.status !== 200) throw Object.assign(new Error('없음'), { status: server.status });
    return out;
  };
  const room = quietRoom({ epoch: 1, user: me, on: (kind, fn) => { if (kind === 'event') heard.add(fn); return noop; }, off: (kind, fn) => heard.delete(fn), api: answer,
    content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote: { mac: null, macs: [], solo: {}, room: {}, ...quiet } });
  const show = s.open(RoomScreen, { room, roomId: 7, threadId, dmHint: dm, me, turn: { list: null, questions: new Set(), decisions: new Set() }, active: true, titleHint: '박세찬', app: { user: me, rooms: [] }, onBack: noop, onThread: noop, onTurnChanged: noop, toast: noop });
  const rest = async () => { for (let i = 0; i < 5; i += 1) await s.settle(); };
  const tell = async (...events) => { await s.run(() => { for (const e of events) for (const fn of [...heard]) fn(e); }); await rest(); };
  return { s, server, asked, show, rest, tell };
}
const removed = { type: 'spaces.changed', spaceId: 1, removed: true };
const seen = (s, text) => s.text().includes(text) && s.all('textarea').length === 1;

for (const threadId of [null, 3]) test(`${threadId ? '스레드' : '본문'}: 옮겨진 다이렉트 메시지는 지난 글과 쓰던 글이 그대로이고, 새 곳에서도 이어져요`, async (t) => {
  const w = await open(t, { threadId }), { s, server, asked, tell } = w;
  await w.show; await w.rest();
  const past = threadId ? '지난 답글' : '지난 글';
  assert.ok(seen(s, past));
  await s.type('textarea', '쓰던 글');
  const [box, line] = [s.all('textarea')[0], s.all('[id^="m-"]')[0]];
  asked.length = 0;
  server.spaceId = 2;
  await tell({ type: 'rooms.changed' }, removed);
  assert.ok(seen(s, past), s.text());
  assert.equal(s.all('textarea')[0].value, '쓰던 글');
  assert.ok(s.all('textarea')[0] === box && s.all('[id^="m-"]')[0] === line, '화면을 새로 그리지 않아 넘긴 자리가 남음');
  assert.ok(!asked.some((p) => /around|latest|thread/.test(p)), `글을 다시 받지 않음: ${asked}`);
  // 새 곳에서도 빠져 볼 수 없게 됨
  server.status = 404;
  await tell({ ...removed, spaceId: 2 });
  assert.equal(s.all('textarea').length, 0);
  assert.doesNotMatch(s.text(), /지난 글/);
});

test('처음 여는 중에 옮겨져도 막히지 않아요', async (t) => {
  let go; const w = await open(t);
  w.server.hold = new Promise((r) => { go = r; });
  await w.show; await w.rest();
  await w.tell(removed);
  w.server.spaceId = 2; w.server.hold = null; go();
  await w.rest();
  assert.ok(seen(w.s, '지난 글'), w.s.text());
});

test('이어질 곳이 없으면 바로 닫혀요. 확인하다 연결이 끊긴 것은 닫지 않아요', async (t) => {
  const w = await open(t);
  await w.show; await w.rest();
  w.server.status = 503;
  await w.tell(removed);
  assert.ok(seen(w.s, '지난 글'));
  await w.tell({ type: 'event', event: 'member.changed', roomId: 7, data: { left: 1, space: true } });
  assert.equal(w.s.all('textarea').length, 0);
});

test('채널은 전처럼 워크스페이스에서 빠지면 바로 닫혀요', async (t) => {
  const w = await open(t, { dm: false });
  await w.show; await w.rest();
  await w.tell(removed);
  assert.equal(w.s.all('textarea').length, 0);
});
