// 상대가 계정을 삭제한 다이렉트 메시지(S2P-16·17): 이름은 "삭제된 계정" 하나, 접속 표시 없음. 폰은 mobile/test/deleted-peer.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { applyRoomEvent } from '../src/lib/roomCache.js';

const mods = await loadMac({ Sidebar: 'src/components/Sidebar.jsx', RoomHeader: 'src/components/Room.jsx#RoomHeader', DmBlocked: 'src/components/UserBlocks.jsx#DmBlocked' });
const noop = () => {};
const gone = { id: 7, kind: 'dm', title: '삭제된 계정', spaceId: 1, dmUnavailable: true, dm: { userId: null, name: '삭제된 계정' } };
const here = { id: 8, kind: 'dm', title: '박세찬', spaceId: 1, dm: { userId: 5, name: '박세찬' } };

test('열어 둔 다이렉트 메시지: 상대가 계정을 삭제하면 방 정보가 바뀌고, 보는 사람의 언어로 적는다', (t) => {
  const snap = { room: here, messages: [], members: [] };
  assert.equal(applyRoomEvent(snap, 'room.changed', gone).room, gone);
  setLocale('en');
  t.after(() => setLocale('ko'));
  const room = applyRoomEvent(snap, 'room.changed', gone).room;
  assert.deepEqual([room.title, room.dm.name, room.dmUnavailable], ['Deleted account', 'Deleted account', true]);
  assert.equal(applyRoomEvent(snap, 'room.changed', { ...gone, title: '(알 수 없음)', dm: { userId: null, name: '(알 수 없음)' } }).room.title, 'Unknown', '옛 서버의 값: 계정을 삭제한 것인지 알 수 없음');
});

test('머리줄과 목록: 상대가 없으면 접속 상태도 회색 점도 없고, 있으면 전처럼. 주고받을 수 없는 동안은 머리줄에서 말하지 않음', async (t) => {
  const online = new Set([1]);
  for (const [room, sub, dots] of [[gone, '', 0], [here, '접속하지 않음', 1], [{ ...here, title: '떨어진 이', dmUnavailable: true }, '', 1]]) await t.test(room.title, async (t) => {
    const s = await mac(t, mods);
    await s.open(mods.RoomHeader, { snap: { room, me: { userId: 1 }, members: [], messages: [] }, user: { id: 1 }, info: room, online, onPanel: noop, onRoomAction: noop });
    assert.equal(s.all('.room-sub').map((x) => x.textContent).join(), sub);
    assert.equal(s.all('.room-nrow')[0].textContent, room.title);
    await s.open(mods.Sidebar, { list: 'dm', user: { id: 1 }, space: null, spaces: [], rooms: [{ ...room, joined: true, unread: 0, last: { id: 1, body: '안녕', at: '2026-12-20T00:00:00Z' } }], online, currentId: 99, onSelect: noop, onRoomAction: noop, connected: true });
    assert.equal(s.all('.room-row').length, 1);
    assert.equal(s.all('.presence').length, dots);
  });
});

test('상대가 워크스페이스에서 빠졌을 뿐이면 원래 이름 그대로 두고 받을 수 없다는 까닭만, 다시 함께 있게 되면 저절로 이어진다', (t) => {
  const snap = { room: here, messages: [], members: [] };
  const left = applyRoomEvent(snap, 'room.changed', { ...here, dmUnavailable: true });
  assert.deepEqual([left.room.title, left.room.dm.userId, left.room.dmUnavailable], ['박세찬', 5, true]);
  const back = applyRoomEvent(left, 'room.changed', { ...here, dmUnavailable: false });
  assert.deepEqual([back.room.title, back.room.dmUnavailable], ['박세찬', false]);
});

test('내가 차단한 사람이 계정을 삭제하면 [차단 해제]가 남지 않는다(폰도 같은 부품)', async (t) => {
  const s = await mac(t, mods), said = () => s.all('[role="status"]').map((x) => x.textContent).join();
  const props = { api: async () => ({ items: [{ userId: 5, name: '박세찬' }] }), fallback: '주고받을 수 없어요.' };
  await s.open(mods.DmBlocked, { ...props, dm: here.dm }); await s.settle();
  assert.match(said(), /차단 해제/);
  await s.open(mods.DmBlocked, { ...props, dm: gone.dm }); await s.settle();
  assert.equal(said(), '주고받을 수 없어요.');
});

test('목록 줄의 이름도 함께: 다이렉트 메시지의 방 정보가 바뀌면 그 줄을 다시 받는다', () => {
  assert.match(fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8'), /event === 'room\.changed' && data\?\.dm\)\) refreshRooms\(\[roomId\]\)/);
});
