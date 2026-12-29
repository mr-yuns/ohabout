// 그룹의 채널 선택 화면을 연 사이 다른 기기가 넣고 뺀 채널은 그대로 두고, 이 화면에서 켜고 끈 것만 얹어요(Mac 은 app/test/chatGroups.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';

const { GroupEdit } = await load('ui/ChatGroups.jsx');

test('채널 선택: 연 사이 다른 기기가 넣은 채널이 저장할 때 빠지지 않아요', async (t) => {
  const s = await phone(t);
  const saved = []; const said = [];
  const rooms = [1, 2, 3, 4].map((id) => ({ id, type: 'channel', title: `방${id}`, joined: true }));
  const show = (roomIds) => s.open(GroupEdit, { fields: 'rooms', groupId: 'c-1', c: { rooms, shared: { chatGroups: [{ id: 'c-1', name: '팀', roomIds }] }, setShared: async (key, v) => { saved.push([key, v]); }, back() {}, toast: (m) => said.push(m), prefs: null } });
  await show([1, 2]);
  await s.press(/방4$/); await s.press(/방1$/); // 4 를 켜고 1 을 끔
  await show([1, 2, 3]); // 다른 기기가 3 을 넣음
  await s.press('저장');
  assert.deepEqual([saved, said], [[['chatGroups', [{ id: 'c-1', name: '팀', roomIds: [2, 3, 4] }]]], []]);
});
