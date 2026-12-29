// 공개 채널에 스스로 들어온 뒤의 화면: 둘러보기의 구성원 수(S2P-03)와, 이전 메시지를 볼 수 없는 채널의 첫 화면(S2P-02)
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const noop = () => {};

test('채널 둘러보기: [참여]한 줄의 구성원 수에 나도 들어 있어요', async (t) => {
  const { default: Browse } = await load('ui/BrowseChannels.jsx');
  const s = await phone(t);
  const joined = { 5: { members: [{ userId: 1 }, { userId: 2 }, { userId: 3 }] }, 6: {} }; // 5번은 그사이 한 사람이 더 들어옴, 6번은 구성원을 주지 않는 답
  const room = quietRoom({ api: async (method, path) => (method === 'GET' ? { rooms: [{ id: 5, title: '산책', memberCount: 1 }, { id: 6, title: '독서', memberCount: 4 }] } : joined[/\d+/.exec(path)[0]]) });
  await s.open(Browse, { c: { room, spaces: [{ id: 1, name: '전체', isDefault: true }], space: null, toast: noop, back: noop, openRoom: noop, refreshAll: async () => {} } });
  await s.settle();
  const counts = () => s.all('.invite-link-text').map((x) => /구성원 \d+명/.exec(x.textContent)[0]);
  assert.deepEqual(counts(), ['구성원 1명', '구성원 4명']);
  for (const name of ['산책 참여', '독서 참여']) { await s.press(name); await s.settle(); }
  assert.deepEqual(counts(), ['구성원 3명', '구성원 5명']);
});

async function empty(t, snap, listRow = {}) {
  const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
  await load('ui/Game.jsx'); // 채널을 열면 뒤에서 받는 부품. 받는 도중에 시험이 끝나면 vite 가 닫히지 못해 이 파일이 끝나지 않아요
  const s = await phone(t), me = { id: 1, name: '나' };
  const base = { id: 7, title: '산책', kind: 'discussion', visibility: 'public', spaceId: 1, memberCount: 2 };
  const out = { room: base, me: { userId: 1, lastReadId: 0 }, members: [{ userId: 1, name: '나' }, { userId: 2, name: '하나' }], messages: [], pins: [], tasks: [], hasMore: false, hasNewer: false, ...snap };
  const quiet = { on: () => noop, off: noop };
  const room = quietRoom({
    epoch: 1, user: me, on: () => noop, off: noop, api: async (method, path) => (/^\/api\/rooms\/7\?/.test(path) ? out : {}),
    content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote: { mac: null, macs: [], solo: {}, room: {}, ...quiet },
  });
  await s.open(RoomScreen, { room, roomId: 7, me, turn: { questions: [], decisions: [] }, active: true, titleHint: '산책', app: { user: me, rooms: [{ ...base, ...listRow }] }, onBack: noop, onThread: noop, onTurnChanged: noop, onProfile: noop, toast: noop });
  for (let i = 0; i < 5; i += 1) await s.settle();
  return s.all('.room-intro')[0];
}

test('글이 있지만 볼 수 없는 채널은 폰에서도 Mac 과 같이 말하고, 첫 메시지를 권하지 않아요', async (t) => {
  // 들어올 때 그때까지의 마지막 글 번호가 읽은 자리로 적혀요
  const intro = await empty(t, { me: { userId: 1, lastReadId: 12 } });
  assert.match(intro.textContent, /이전 메시지는 볼 수 없어요/);
  assert.doesNotMatch(intro.textContent, /첫 메시지|사람 초대/);
});

test('들어오기 전에 안내 줄만 있던 채널은 빈 채널로 봐요: 서버가 알려 주면 읽은 자리로 짐작하지 않아요', async (t) => {
  const intro = await empty(t, { me: { userId: 1, lastReadId: 12, hiddenBefore: false } });
  assert.doesNotMatch(intro.textContent, /이전 메시지는 볼 수 없어요/);
  assert.match(intro.textContent, /첫 메시지를 남겨 보세요/);
});

test('정말 빈 채널은 그대로 첫 메시지를 권해요', async (t) => {
  const intro = await empty(t, {});
  assert.match(intro.textContent, /첫 메시지를 남겨 보세요/);
  assert.match(intro.textContent, /첫 메시지 쓰기/);
  assert.match(intro.textContent, /사람 초대/);
});
