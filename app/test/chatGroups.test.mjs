// 즐겨찾는 대화 그룹(칩): 만들기·이름 바꾸기·지우기·대화 넣고 빼기·정리·거르기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALL_GROUP, addGroup, cleanChatGroups, filterByGroup, groupNameProblem, kindIndex, newGroupId, groupUnread, pickRooms, pruneGroups, removeGroup, renameGroup, setGroupRooms, validSelection } from '../src/lib/chatGroups.js';
import { cleanPrefs } from '../electron/ipcGuard.mjs';
import { readKoSource } from './koSource.mjs';
import { roomActions } from '../src/lib/roomActions.js';
import { loadMac, mac } from './support/macScreen.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('그룹 이름 검사: 비어 있음·20자 초과·같은 이름·전체', () => {
  const groups = [{ id: 'a', name: '우리 팀', roomIds: [] }];
  // 말씨 기준(docs/glossary.md): '적다' → '입력'
  assert.match(groupNameProblem(groups, '  '), /입력해 주세요/);
  assert.match(groupNameProblem(groups, 'ㄱ'.repeat(21)), /20자/);
  assert.match(groupNameProblem(groups, '우리  팀'), /같은 이름/);
  assert.match(groupNameProblem(groups, '전체'), /같은 이름/);
  assert.equal(groupNameProblem(groups, '우리 팀', 'a'), ''); // 자기 이름은 그대로 둘 수 있음
  assert.equal(groupNameProblem(groups, '프로젝트'), '');
});

test('그룹 이름 겹침은 같은 목록에 보이는 그룹끼리만(Mac·폰 같은 규칙): 채널 목록의 ‘팀’과 다이렉트 메시지 목록의 ‘팀’은 함께 둘 수 있음', () => {
  const kindOf = kindIndex([{ id: 1 }, { id: 2, kind: 'dm', dm: { id: 9 } }]);
  const groups = [{ id: 'c-g1', name: '팀', roomIds: [1] }, { id: 'g2', name: '예전', roomIds: [2] }, { id: 'g3', name: '빈 예전', roomIds: [] }];
  assert.equal(groupNameProblem(groups, '팀', null, { list: 'dm', kindOf }), '', '다른 목록에만 보이는 같은 이름은 괜찮음');
  assert.match(groupNameProblem(groups, '팀', null, { list: 'channel', kindOf }), /같은 이름/);
  assert.equal(groupNameProblem(groups, '예전', null, { list: 'channel', kindOf }), '', '앞 글자 없는 예전 그룹은 든 방의 종류(다이렉트 메시지) 목록에만');
  assert.match(groupNameProblem(groups, '빈 예전', null, { list: 'dm', kindOf }), /같은 이름/, '빈 예전 그룹은 두 목록 모두에 보여요');
  assert.match(groupNameProblem(groups, '팀'), /같은 이름/, '목록을 주지 않으면 모든 그룹과 견줘요');
  // 만들기·이름 바꾸기도 새 그룹이 보일 목록에서만 견줘요
  const added = addGroup(groups, { id: newGroupId('dm'), name: '팀', roomIds: [2] }, { kindOf });
  assert.equal(added.length, 4);
  assert.equal(addGroup(groups, { id: newGroupId('channel'), name: '팀', roomIds: [] }, { kindOf }), groups);
  assert.equal(renameGroup(added, added[3].id, '빈 예전', { kindOf }), added, '빈 예전 그룹이 다이렉트 메시지 목록에도 보여 바꾸지 않음');
  assert.equal(renameGroup(groups, 'g2', '팀', { kindOf })[1].name, '팀', '다이렉트 메시지 목록에는 ‘팀’이 없어 바꿀 수 있음');
});

test('만들기·이름 바꾸기·지우기: 만든 순서를 지키고 잘못된 요청은 그대로', () => {
  let g = [];
  g = addGroup(g, { id: 'a', name: ' 우리  팀 ', roomIds: [1, 2, 2] });
  g = addGroup(g, { id: 'b', name: '프로젝트', roomIds: [] });
  assert.deepEqual(g, [{ id: 'a', name: '우리 팀', roomIds: [1, 2] }, { id: 'b', name: '프로젝트', roomIds: [] }]);
  assert.equal(addGroup(g, { id: 'c', name: '프로젝트' }), g);
  assert.equal(renameGroup(g, 'a', '프로젝트'), g);
  assert.equal(renameGroup(g, 'a', '')[0].name, '우리 팀');
  assert.equal(renameGroup(g, 'a', '새 이름')[0].name, '새 이름');
  assert.deepEqual(removeGroup(g, 'a').map((x) => x.id), ['b']);
});

test('대화 통째로 정하기(그룹 칩 메뉴의 고르기)', () => {
  const g = [{ id: 'a', name: 'A', roomIds: [1] }, { id: 'b', name: 'B', roomIds: [] }];
  assert.deepEqual(setGroupRooms(g, 'b', [3, 3, 4])[1].roomIds, [3, 4]);
});

test('대화 고르기 창을 연 사이 다른 기기가 넣고 뺀 대화는 그대로, 창에서 켜고 끈 것만 얹어요', async (t) => {
  // 연 때 · 지금 · 고른 것
  assert.deepEqual(pickRooms([1, 2], [1, 2, 3], [1, 2]), [1, 2, 3], '연 사이 넣음');
  assert.deepEqual(pickRooms([1, 2], [1], [1, 2, 4]), [1, 4], '연 사이 뺌, 나는 4 를 켬');
  assert.deepEqual(pickRooms([1, 2], [1, 2, 3], [1]), [1, 3], '나는 2 를 끔');
  assert.deepEqual(pickRooms([], [], [2, 1]), [2, 1], '새 그룹');
  const mods = await loadMac({ Dialog: 'src/dialogs/ChatGroupDialog.jsx' });
  const s = await mac(t, mods);
  const saved = [];
  const rooms = [1, 2, 3, 4].map((id) => ({ id, title: `방 ${id}` }));
  const show = (roomIds) => { const group = { id: 'c-1', name: '팀', roomIds }; return s.open(mods.Dialog, { kindOf: () => 'channel', fields: 'rooms', groups: [group], group, rooms, initialIds: roomIds, onSubmit: (x) => saved.push(x.roomIds), onClose() {} }); };
  await show([1, 2]);
  const box = (i) => s.all('.chat-pick-row')[i].querySelectorAll('input')[0];
  await s.on(box(3), 'onChange'); await s.on(box(0), 'onChange'); // 4 를 켜고 1 을 끔
  await show([1, 2, 3]); // 다른 기기가 3 을 넣음
  await s.on('form', 'onSubmit');
  assert.deepEqual(saved, [[2, 3, 4]]);
});

test('정리: 나가거나 지워진 대화는 빼고, 바뀐 것이 없으면 같은 배열', () => {
  const g = [{ id: 'a', name: 'A', roomIds: [1, 2, 3] }, { id: 'b', name: 'B', roomIds: [3] }];
  assert.equal(pruneGroups(g, [1, 2, 3, 4]), g);
  const next = pruneGroups(g, new Set([1, 3]));
  assert.deepEqual(next.map((x) => x.roomIds), [[1, 3], [3]]);
  assert.equal(next[1], g[1]);
});

test('거르기: 고른 그룹의 대화만 목록 순서대로, 전체·없는 그룹은 전체 / 칩의 안 읽은 수', () => {
  const rooms = [{ id: 5, joined: true, unread: 2 }, { id: 1, joined: true, unread: 0 }, { id: 9, joined: true, unread: 4 }, { id: 3, joined: false, unread: 7 }];
  const g = [{ id: 'a', name: 'A', roomIds: [9, 5, 3, 77] }];
  assert.deepEqual(filterByGroup(rooms, g, 'a').map((r) => r.id), [5, 9, 3]);
  assert.equal(filterByGroup(rooms, g, ALL_GROUP), rooms);
  assert.equal(filterByGroup(rooms, g, 'zzz'), rooms);
  assert.equal(groupUnread(rooms, g[0]), 6); // 참여하지 않은 대화는 세지 않음
  assert.equal(validSelection(g, 'a'), 'a');
  assert.equal(validSelection(g, 'gone'), ALL_GROUP);
  assert.equal(validSelection(g, undefined), ALL_GROUP);
});

test('저장 값 정리: 잘못된 모양·중복 번호·긴 이름을 걸러 내고 prefs 로 받음', () => {
  const messy = [{ id: 'a', name: 'x'.repeat(30), roomIds: [1, 'x', 1, -2, 4] }, { id: 'a', name: 'dup', roomIds: [] }, { id: '전체', name: 'bad' }, { id: 'b', name: '  ' }, null, { id: 'c', name: 'ok' }];
  assert.deepEqual(cleanChatGroups(messy), [{ id: 'a', name: 'x'.repeat(20), roomIds: [1, 4] }, { id: 'c', name: 'ok', roomIds: [] }]);
  assert.deepEqual(cleanPrefs({ chatGroups: messy, chatGroupSel: 'a' }), { chatGroups: cleanChatGroups(messy), chatGroupSel: 'a' });
  assert.deepEqual(cleanPrefs({ chatGroups: 'no', chatGroupSel: 5 }), {});
  // 다이렉트 메시지 목록에서 고른 그룹(채널 목록과 따로, 이 Mac 에만)
  assert.deepEqual(cleanPrefs({ dmGroupSel: 'd-g1' }), { dmGroupSel: 'd-g1' });
  assert.deepEqual(cleanPrefs({ dmGroupSel: 'x'.repeat(41) }), {});
});

test('화면 연결: 칩 줄·그룹 만들기 창, 방 넣기는 그룹 칩 메뉴에서만', () => {
  const side = read('src/components/Sidebar.jsx');
  assert.match(side, /aria-label="새 그룹"/);
  // 그룹은 목록마다 따로: 빈 그룹 안내·방 고르기 단추는 그 목록의 종류(채널·다이렉트 메시지) 이름으로
  assert.match(side, /t\(`nav\.group\.\$\{groupKind\}\.empty`\)/);
  assert.match(side, /t\(`nav\.group\.\$\{kind\}\.pick`\)\}<\/MenuItem>/);
  // 방 줄 메뉴에는 그룹에 넣기가 없어요(r2 메뉴 다듬기): 그룹 칩 메뉴의 [고르기]·새 그룹 창이 방을 넣는 길
  assert.doesNotMatch(side, /chatGroups=\{groupsForList/);
  assert.ok(!roomActions({ id: 4, joined: true, memberCount: 2 }, { id: 1 }).some((x) => x.title || x.id?.startsWith('group')));
  const app = read('src/App.jsx');
  assert.match(app, /그룹을 삭제할까요\?/);
  assert.match(read('src/dialogs/ChatGroupDialog.jsx'), /그룹 이름/);
});
