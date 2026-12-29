// 보낸 글을 고치다가 뒤로 갔다 와도 고치던 내용이 남아 있는지(S2P-08). Mac 은 app/test/editDrafts.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';

const noop = () => {};
const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
await load('ui/Game.jsx'); // 채널을 열면 뒤에서 받는 부품
const { forgetGoneEdits, leavingRoom, roomsGone } = await load('ui/roomGone.js');
const me = { id: 1, name: '나' };

async function open(t) {
  const s = await phone(t), heard = new Set(), quiet = { on: () => noop, off: noop }, writes = [], said = [];
  const mine = (id, body) => ({ id, roomId: 7, bodyRev: 1, kind: 'chat', authorId: 1, authorName: '나', body, createdAt: new Date().toISOString(), reactions: [], meta: {} });
  let messages = [mine(3, '처음 글'), mine(4, '다른 글')];
  const row = { id: 7, title: '디자인', kind: 'room', spaceId: 1, memberCount: 1 };
  const room = quietRoom({
    epoch: 1, user: me, on: (kind, fn) => { if (kind === 'event') heard.add(fn); return noop; }, off: (kind, fn) => heard.delete(fn),
    api: async (method, path, input) => {
      if (method === 'PATCH') { writes.push(input.body); messages = messages.map((m) => (path.endsWith(`/${m.id}`) ? { ...m, body: input.body, bodyRev: 2 } : m)); }
      const one = /\/messages\/(\d+)$/.exec(path);
      if (one) return { message: messages.find((m) => m.id === Number(one[1])) };
      if (/^\/api\/rooms\/7\?/.test(path)) return { room: row, me: { userId: 1, lastReadId: 4 }, members: [{ userId: 1, name: '나' }], messages, pins: [], tasks: [], hasMore: false, hasNewer: false };
      return {};
    },
    content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote: { mac: null, macs: [], solo: {}, room: {}, ...quiet },
  });
  const props = { room, roomId: 7, threadId: null, me, turn: { list: null, questions: new Set(), decisions: new Set() }, active: true, titleHint: '디자인', app: { user: me, rooms: [row] }, toast: (x) => said.push(x), onBack: noop, onThread: noop, onTurnChanged: noop, onProfile: noop, onAskAi: noop };
  const calm = async () => { for (let i = 0; i < 5; i += 1) await s.settle(); };
  const box = () => s.all('textarea').find((x) => s.propsOf(x)['aria-label'] === '메시지 내용') || null;
  return {
    s, writes, said, calm, room,
    show: async () => { await s.open(RoomScreen, { key: Math.random(), ...props }); await calm(); },
    away: async () => { await s.open(() => null, {}); await calm(); },
    text: () => { const b = box(); return b ? s.propsOf(b).value : null; },
    type: (value) => s.run(() => s.propsOf(box()).onChange({ target: { value } })),
    menu: async (id) => { const r = s.all('.msg').find((x) => x.id === `m-${id}` || x.getAttribute?.('id') === `m-${id}`); await s.on(r || s.all(`[id="m-${id}"]`)[0], 'onContextMenu'); await calm(); },
    emit: async (event) => { await s.run(() => { for (const fn of [...heard]) fn(event); }); await calm(); },
    drop: () => { messages = messages.map((m) => (m.id === 3 ? { ...m, deleted: true, body: '' } : m)); },
  };
}

test('고치던 글은 뒤로 갔다 와도 고치던 그대로 열려 있음', async (t) => {
  const p = await open(t);
  await p.show(); await p.menu(3); await p.s.press('수정'); await p.calm();
  assert.equal(p.text(), '처음 글');
  await p.type('고치던 글');
  await p.away(); await p.show();
  assert.equal(p.text(), '고치던 글');
  await p.s.press('저장'); await p.calm();
  assert.deepEqual(p.writes, ['고치던 글']);
  assert.equal(p.text(), null);
  await p.away(); await p.show();
  assert.equal(p.text(), null, '저장했으면 다시 열리지 않음');
});

test('바꾼 것이 없거나 그만두거나 지워진 글이면 다시 열리지 않고, 채널을 볼 수 없게 되면 지움', async (t) => {
  const p = await open(t);
  const edit = async (text) => { await p.away(); await p.show(); await p.menu(3); await p.s.press('수정'); await p.calm(); if (text) await p.type(text); };
  await edit(); await p.away(); await p.show();
  assert.equal(p.text(), null, '바꾼 것이 없음');
  await edit('버릴 글'); await p.s.press('수정 그만두기'); await p.calm(); await p.s.on('.danger-solid', 'onClick'); await p.calm();
  await p.away(); await p.show();
  assert.equal(p.text(), null, '그만둠');
  await edit('볼 수 없게 될 글');
  await p.emit({ type: 'room.cleared', roomId: 7, fromId: 1 });
  await p.away(); await p.show();
  assert.equal(p.text(), null, '볼 수 없게 됨');
  await edit('지워질 글'); await p.away(); p.drop(); await p.show();
  assert.equal(p.text(), null, '다른 기기에서 지움');
});

test('고치는 동안 다른 메시지의 메뉴를 열었다 닫아도 고치던 글이 남고, 다른 메시지는 먼저 저장하거나 취소한 뒤에 고침', async (t) => {
  const p = await open(t);
  await p.show(); await p.menu(3); await p.s.press('수정'); await p.calm();
  await p.type('고치던 글');
  await p.menu(4); await p.s.press('수정'); await p.calm();
  assert.equal(p.text(), '고치던 글');
  assert.deepEqual(p.said, ['고치던 메시지를 먼저 저장하거나 취소해 주세요.']);
  assert.match(fs.readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8'), /const closeMessageMenu = \(\) => \{\n\s*if \(changingMessage\.current\) return;\n\s*setMenuId\(null\);[^\n]*\n\s*\};/);
  await p.away();
});

test('채널 화면을 닫은 뒤에 그 채널에서 빠져도 고치던 글을 지움. 나가지 못했거나 워크스페이스에서 빠졌으면 남김', async (t) => {
  const p = await open(t), rows = [{ id: 7, spaceId: 1, kind: 'room' }];
  const edit = async () => { await p.away(); await p.show(); if (p.text() === null) { await p.menu(3); await p.s.press('수정'); await p.calm(); } await p.type('고치던 글'); await p.away(); };
  const heard = (m) => forgetGoneEdits(roomsGone(m, 1, rows));
  const left = (data) => ({ type: 'event', event: 'member.changed', roomId: 7, data: { left: 1, ...data } });
  for (const [why, lose, kept] of [
    ['목록에서 나감', () => leavingRoom(7, async () => ({})), null],
    ['나가지 못함', () => leavingRoom(7, async () => { throw new Error('끊김'); }).catch(() => {}), '고치던 글'],
    ['내보내짐', () => heard(left({ removed: true })), null],
    ['다른 기기에서 나감', () => heard({ type: 'rooms.changed', removed: 7 }), null],
    ['채널이 지워짐', () => heard({ type: 'event', event: 'room.deleted', roomId: 7 }), null],
    ['다른 채널에서 빠짐', () => heard({ type: 'rooms.changed', removed: 8 }), '고치던 글'],
    ['워크스페이스에서 빠짐', () => heard(left({ space: true })), '고치던 글'],
    ['워크스페이스가 지워짐', () => heard({ type: 'spaces.changed', removed: true, spaceId: 1 }), '고치던 글'],
    ['상관없는 사건', () => heard({ type: 'hello' }), '고치던 글'],
  ]) {
    await edit(); await lose(); await p.show();
    assert.equal(p.text(), kept, why);
  }
  await p.away();
  assert.match(fs.readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8'), /const gone = roomsGone\([^\n]*\n\s*forgetGoneEdits\(gone\);/);
});

test('로그인이 바뀌면 고치던 글을 지움', () => {
  assert.match(fs.readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8'), /clearEdits\(\);[^\n]*\n\s*forgetSvcBots\(\);\n\s*forgetRoomDrafts\(room\);/);
});
