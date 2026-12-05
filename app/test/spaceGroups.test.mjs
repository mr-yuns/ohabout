// 전체 공간 사이드바의 공간별 묶음 규칙 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldedBadge, foldKey, groupUnread, orderSpaces, spaceGroups, spaceTag, visibleInSpace } from '../src/lib/spaceGroups.js';

const all = { id: 1, name: '전체 공간', isDefault: true, memberIds: [1, 2, 3] };
const paas = { id: 2, name: 'PaaS팀', isDefault: false, memberIds: [1, 2] };
const biz = { id: 3, name: '기획팀', isDefault: false, memberIds: [1] };
const empty = { id: 4, name: '빈 공간', isDefault: false, memberIds: [1] };
const room = (id, spaceId, extra = {}) => ({ id, spaceId, title: `방${id}`, joined: true, unread: 0, ...extra });

test('전체 공간을 보면 내 모든 공간의 방과 1:1 이 보이고, 팀 공간을 보면 그 공간 것만 보임', () => {
  const dm = { id: 9, spaceId: 1, dm: { userId: 2 } };
  assert.equal(visibleInSpace(room(10, 2), all), true);
  assert.equal(visibleInSpace(dm, all), true);
  assert.equal(visibleInSpace(room(10, 1), paas), false);
  assert.equal(visibleInSpace(room(11, 2), paas), true);
  assert.equal(visibleInSpace(dm, paas), true);
  assert.equal(visibleInSpace({ ...dm, dm: { userId: 3 } }, paas), false);
  assert.equal(visibleInSpace(room(10, 2), null), true);
});

test('묶음 순서는 전체 공간, 그다음 팀 공간 이름순이고 방이 없는 팀 공간은 숨김', () => {
  const rooms = [room(1, 3), room(2, 2), room(3, 1), room(4, 2)];
  const r = spaceGroups(rooms, [all, paas, biz, empty]);
  assert.equal(r.grouped, true);
  assert.deepEqual(r.groups.map((g) => g.space.name), ['전체 공간', '기획팀', 'PaaS팀']);
  assert.deepEqual(r.groups[2].rooms.map((x) => x.id), [2, 4]); // 받은 순서를 지킴
});

test('팀 공간이 없거나 팀 공간에 방이 없으면 묶지 않음', () => {
  assert.equal(spaceGroups([room(1, 1)], [all]).grouped, false);
  const r = spaceGroups([room(1, 1)], [all, empty]);
  assert.equal(r.grouped, false);
  assert.equal(r.groups.length, 1);
  assert.deepEqual(r.groups[0].rooms.map((x) => x.id), [1]);
});

test('1:1 대화는 묶음에 들어가지 않음', () => {
  const r = spaceGroups([room(1, 1), { id: 2, spaceId: 1, dm: { userId: 2 }, joined: true }], [all, paas]);
  assert.equal(r.groups[0].rooms.length, 1);
});

test('접힌 묶음의 안 읽은 합계는 알림을 끈 방을 빼고, 펼쳐져 있으면 배지가 없음', () => {
  const g = spaceGroups([room(1, 2, { unread: 3 }), room(2, 2, { unread: 4, muted: true }), room(3, 2, { unread: 2, joined: false }), room(4, 1)], [all, paas]).groups[1];
  assert.equal(g.unread, 3);
  assert.equal(foldedBadge(g, true), 3);
  assert.equal(foldedBadge(g, false), 0);
  assert.equal(foldedBadge({ unread: 0 }, true), 0);
  assert.equal(groupUnread([]), 0);
});

test('공간 꼬리표는 팀 공간의 방에만 붙음', () => {
  assert.equal(spaceTag(room(1, 2), [all, paas]), 'PaaS팀');
  assert.equal(spaceTag(room(1, 1), [all, paas]), '');
  assert.equal(spaceTag({ id: 5, spaceId: 1, dm: { userId: 2 } }, [all, paas]), '');
  assert.equal(spaceTag(room(1, 9), [all, paas]), '');
});

test('접힘 저장 키는 공간 번호별', () => {
  assert.equal(foldKey(2), 'spaceFold:2');
});

test('워크스페이스 트리: 상위가 보이지 않는 자식·중복·순환도 숨기지 않고 한 번씩 표시', () => {
  const result = orderSpaces([
    { id: 4, name: '자식', parentId: 99 },
    { id: 2, name: '팀', parentId: 1 },
    { id: 3, name: '하위', parentId: 2 },
    { id: 1, name: '전체', isDefault: true },
    { id: 2, name: '중복 팀', parentId: 1 },
    { id: 5, name: '순환 A', parentId: 6 },
    { id: 6, name: '순환 B', parentId: 5 },
  ]);
  assert.deepEqual(result.map((space) => space.id), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(result.map((space) => space.treeDepth), [0, 1, 2, 0, 0, 1]);
});
