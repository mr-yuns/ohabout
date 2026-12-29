// 채널 둘러보기에서 스스로 들어온 뒤의 구성원 수(S2P-03). 서버가 준 수는 참여하기 전의 것이라, 참여한 줄은 화면이 다시 세요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ Browse: 'src/dialogs/RoomDialogs.jsx#BrowseChannelsDialog' });

test('Mac 채널 둘러보기: [참여]한 줄의 구성원 수에 나도 들어 있어요', async (t) => {
  const joined = { 5: { members: [{ userId: 1 }, { userId: 2 }, { userId: 3 }] }, 6: {} }; // 5번은 그사이 한 사람이 더 들어옴, 6번은 구성원을 주지 않는 답
  const s = await mac(t, mods, { room: { api: async (method, path) => (method === 'GET' ? { rooms: [{ id: 5, title: '산책', memberCount: 1 }, { id: 6, title: '독서', memberCount: 4 }] } : joined[/\d+/.exec(path)[0]]) } });
  await s.open(mods.Browse, { space: { id: 1 }, spaces: [{ id: 1, name: '전체', isDefault: true }], onClose() {}, onOpen() {} });
  await s.settle();
  const counts = () => s.all('.member-sub').map((x) => /구성원 \d+명|\d+명/.exec(x.textContent)[0].replace('구성원 ', ''));
  assert.deepEqual(counts(), ['1명', '4명']);
  for (const name of ['산책 참여', '독서 참여']) { await s.press(name); await s.settle(); }
  assert.deepEqual(counts(), ['3명', '5명']);
});
