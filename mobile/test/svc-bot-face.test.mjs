// 채널·다이렉트 메시지에 올라온 서비스 봇 글의 그림이 Mac 과 같아요: 봇 사진이 있으면 그 사진, 없으면 첫 글자 + 번개
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';

const noop = () => {};
const quiet = { on: () => noop, off: noop };
const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
await load('ui/Game.jsx');
const PHOTO = 'data:image/png;base64,AAAA';

for (const dm of [false, true]) test(`${dm ? '다이렉트 메시지' : '채널'}의 봇 글: 사진이 있는 봇은 사진, 없는 봇은 첫 글자와 번개(같은 주인의 다른 봇 글이 이어져도 따로)`, async (t) => {
  const s = await phone(t), me = { id: 1, name: '나', features: { serviceBots: true } };
  const post = (id, bot, name) => ({ id, roomId: 7, kind: 'chat', authorId: 5, authorName: '박세찬', authorIsAi: true, body: `알림 ${id}`, createdAt: '2026-12-20T00:00:00Z', meta: { svcBot: { id: bot, name } } });
  const api = async (method, path) => {
    if (path === '/api/rooms/7/svc-bots') return { bots: [{ id: 4, name: '배포 알림', photoV: 2 }, { id: 9, name: '그대로 알림', photoV: 0 }] };
    if (path === '/api/svc-bots/4/photo') return { photo: PHOTO };
    if (!/^\/api\/rooms\/7\?/.test(path)) return {};
    return { room: { id: 7, title: dm ? '박세찬' : '개발', kind: dm ? 'dm' : 'discussion', spaceId: 1, memberCount: 2, ...(dm && { dm: { userId: 5, name: '박세찬' } }) }, me: { userId: 1, lastReadId: 4 }, members: [{ userId: 1, name: '나' }, { userId: 5, name: '박세찬' }], messages: [post(3, 4, '배포 알림'), post(4, 9, '그대로 알림')], pins: [], tasks: [], hasMore: false, hasNewer: false };
  };
  const room = quietRoom({ epoch: 1, user: me, api, on: () => noop, off: noop, content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote: { mac: null, macs: [], solo: {}, room: {}, ...quiet } });
  const { RoomContext } = await load('ui/parts.jsx');
  const Screen = (props) => s.h(RoomContext.Provider, { value: room }, s.h(RoomScreen, props));
  await s.open(Screen, { room, roomId: 7, dmHint: dm, me, turn: { list: null, questions: new Set(), decisions: new Set() }, active: true, titleHint: '개발', app: { user: me, rooms: [] }, onBack: noop, onThread: noop, onTurnChanged: noop, toast: noop });
  for (let i = 0; i < 6; i += 1) await s.settle();
  const faces = s.all('article.msg').map((m) => m.querySelectorAll('.svc-face')[0]);
  assert.deepEqual(faces.map((f) => [f.querySelectorAll('img')[0]?.getAttribute('src') || '', f.textContent, f.querySelectorAll('.svc-face-bolt').length]), [[PHOTO, '', 1], ['', '그', 1]]);
});

test('Mac 도 사진 없는 봇을 로봇이 아니라 첫 글자와 번개로 그려요', () => {
  const src = readFileSync(new URL('../../app/src/components/Message.jsx', import.meta.url), 'utf8');
  assert.match(src, /svcBot && !grouped \? <SvcAvatar bot=\{svcBot\} size=\{32\} \/>/);
  assert.doesNotMatch(src, /<Avatar ai name=\{svcBot\.name\} \/>/);
});
