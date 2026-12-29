// 새 막대와 둘째 칸 목록(홈 · 채널 · 다이렉트 메시지 · 에이전트 · 알림, 시안 mod-nav)의 순수 함수: lib/navLists.js 와 lib/roomNav.js sidebarOrder
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GROUP_PREFIX, RECENT_KEEP, RECENT_SHOWN, groupLists, groupsForList, homeSections, isRecentStorageKey, kindIndex, listGroupSel, mergeGroupRooms, pushRecent, railCounts, myTurnCount, turnAsks, readRecent, recentStorageKey, roomKind, unreadRooms, writeRecent } from '../src/lib/navLists.js';
import { sidebarOrder } from '../src/lib/roomNav.js';
import { newGroupId, cleanChatGroups } from '../src/lib/chatGroups.js';
import { sessionKeys } from '../src/lib/draftKey.js';
import { badgeCount } from '../electron/notifyRules.mjs';

const memory = () => {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k), data };
};
// 채널 셋(1 즐겨찾기, 3 알림 끔), 다이렉트 메시지 둘(11 즐겨찾기), 보관한 채널 하나, 참여하지 않은 채널 하나
const ROOMS = [
  { id: 1, joined: true, favorite: true, unread: 3, openRequests: 1 },
  { id: 2, joined: true, unread: 2 },
  { id: 3, joined: true, muted: true, unread: 5 },
  { id: 4, joined: true },
  { id: 10, joined: true, dm: { userId: 7 }, unread: 1 },
  { id: 11, joined: true, favorite: true, dm: { userId: 8 } },
  { id: 20, joined: true, archived: true, unread: 4 },
  { id: 30, joined: false, unread: 9 },
];

test('홈의 빨간 점: 내 답을 기다리는 것(승인·판정·질문·보기 요청)만 세고 안 읽은 글은 세지 않아요', () => {
  assert.equal(myTurnCount(), 0);
  assert.equal(myTurnCount({ approvals: 2, decisions: 1, questions: 3, asks: 1 }), 7);
  assert.equal(myTurnCount({ unread: 40, mentions: 3, channel: 9, threads: 2 }), 0);
});

test('나에게 온 판정·질문: 내용이 어디에도 없는 옛 글(locked gone)은 제목 없는 줄이 되므로 두 앱 모두 세지도 보이지도 않아요', () => {
  assert.deepEqual(turnAsks(null), { decisions: [], questions: [] });
  const t = { decisions: [{ messageId: 1 }, { messageId: 2, locked: 'gone' }], questions: [{ messageId: 3, locked: 'waiting' }, { messageId: 4, locked: 'gone' }], waiting: [{ messageId: 5 }] };
  assert.deepEqual(turnAsks(t), { decisions: [{ messageId: 1 }], questions: [{ messageId: 3, locked: 'waiting' }] });
});

test('막대 배지: 홈 = Dock 배지와 같은 합, 채널·다이렉트 메시지 = 같은 함수에 그 종류만 거른 배열', () => {
  const c = railCounts(ROOMS);
  assert.equal(c.home, badgeCount(ROOMS));
  assert.equal(c.channel, badgeCount(ROOMS.filter((r) => !r.dm)));
  assert.equal(c.dm, badgeCount(ROOMS.filter((r) => r.dm)));
  assert.deepEqual(c, { home: 3 + 1 + 2 + 1, channel: 6, dm: 1 }); // 알림 끔·보관·참여 안 함은 빼고, 판정 요청은 셈
  assert.equal(c.home, c.channel + c.dm);
  // 배지 끄기·방해 금지면 모두 0(같은 함수라 같은 규칙)
  assert.deepEqual(railCounts(ROOMS, { dnd: true }), { home: 0, channel: 0, dm: 0 });
  assert.deepEqual(railCounts(null), { home: 0, channel: 0, dm: 0 });
  assert.equal(roomKind({ dm: {} }), 'dm');
  assert.equal(roomKind({}), 'channel');
});

test('알림 종 단추의 수: 알림 목록과 같은 자료로 안 읽은 줄만 세요(lib/readAlerts.js freshCount, 읽은 내 차례는 빠짐)', () => {
  // App: 막대의 수는 목록과 같은 자료(lib/useAlertSources.js)로 세요. 최근 알림의 새 알림 점은 없어요.
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const svcWaits = svc\.enabled \? svc\.counts\.asks : 0;/);
  assert.match(app, /const alertAsks = \{ turn: turns, svcAsks: svc\.enabled \? svc\.asks : \[\], svcExtAsks: svc\.enabled \? svc\.extAsks : \[\], askSeen: askRead\.seen \};/);
  assert.match(app, /const alertsTotal = freshCount\(\{ \.\.\.alertAsks, threads: alertThreads, agents: alertAgents \}\);/);
  assert.match(app, /alertsCount=\{alertsTotal\}/); // 위 막대 종 단추의 배지(빈 오른쪽 칸 안내도 같은 수, U-018)
  assert.match(app, /threads: alertThreads, agents: alertAgents, onAgent:/);
  assert.doesNotMatch(app, /setNotices|alertsDot|noticeSeen/);
});

test('홈: 안 읽은 것(종류 가리지 않음, 막대 배지가 세는 방) · 최근에 본 것(이 Mac 에서 연 순서, 넷, 안 읽은 것·보관·참여 안 함 제외)', () => {
  assert.deepEqual(unreadRooms(ROOMS).map((r) => r.id), [1, 2, 10]);
  // 판정만 기다리는 방(알림 끔이어도)도 안 읽은 것
  assert.deepEqual(unreadRooms([{ id: 5, joined: true, muted: true, openRequests: 1 }]).map((r) => r.id), [5]);
  const { unread, recent } = homeSections(ROOMS, [2, 4, 11, 20, 30, 999, 3, 10, 4]);
  assert.deepEqual(unread.map((r) => r.id), [1, 2, 10]);
  assert.deepEqual(recent.map((r) => r.id), [4, 11, 3]);
  assert.equal(RECENT_SHOWN, 4);
  const many = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, joined: true }));
  assert.equal(homeSections(many, [1, 2, 3, 4, 5, 6]).recent.length, 4);
  assert.deepEqual(homeSections([], null), { unread: [], recent: [] });
});

test('최근에 본 것: 연 방을 맨 앞으로(같은 방은 한 번, 최대 20), 에이전트 작업(글자 키)은 넣지 않음, 계정마다 이 Mac 에 저장', () => {
  assert.deepEqual(pushRecent([], 3), [3]);
  assert.deepEqual(pushRecent([1, 2, 3], 3), [3, 1, 2]);
  const same = [3, 1];
  assert.equal(pushRecent(same, 3), same); // 이미 맨 앞이면 그대로(저장하지 않음)
  assert.deepEqual(pushRecent([1], 'solo:claude:x'), [1]);
  assert.deepEqual(pushRecent([1], null), [1]);
  assert.equal(pushRecent(Array.from({ length: 30 }, (_, i) => i + 1), 99).length, RECENT_KEEP);
  const key = recentStorageKey('https://s', 7);
  assert.equal(key, 'recentRooms:v1:https%3A%2F%2Fs:7');
  assert.equal(recentStorageKey('', 7), '');
  assert.ok(isRecentStorageKey(key));
  assert.deepEqual(sessionKeys([key, 'other']), [key]); // '이 Mac의 내 자료 삭제'가 지움
  const store = memory();
  writeRecent(key, [5, 4], store);
  assert.deepEqual(readRecent(key, store), [5, 4]);
  store.setItem(key, '{잘린');
  assert.deepEqual(readRecent(key, store), []);
  store.setItem(key, JSON.stringify([1, 'x', -2, 3.5, 4]));
  assert.deepEqual(readRecent(key, store), [1, 4]);
  assert.deepEqual(readRecent('', store), []);
  // App: 주 창에서 연 채널·다이렉트 메시지만 기억(서버에 올리지 않음)
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /if \(!recentKey \|\| typeof currentId !== 'number'\) return;/);
  assert.match(app, /const recentKey = config\.windowRoomId \? '' : recentStorageKey\(config\.serverUrl, user\?\.id\);/);
});

test('즐겨찾는 그룹을 목록마다 따로: 앞 글자(c-·d-)면 그 목록에만, 예전 그룹은 든 방의 종류로(섞이면 둘 다, 그 종류만 보임)', () => {
  const kindOf = kindIndex(ROOMS);
  assert.equal(kindOf(10), 'dm');
  assert.equal(kindOf(1), 'channel');
  assert.equal(kindOf(999), null);
  const groups = [
    { id: 'g1', name: '출시', roomIds: [1, 2] },
    { id: 'g2', name: '디자인', roomIds: [2, 10] }, // 섞인 예전 그룹
    { id: 'g3', name: '자주 연락', roomIds: [10, 11] },
    { id: 'c-gx', name: '기획', roomIds: [] }, // 채널 목록에서 만든 빈 그룹
    { id: 'd-gy', name: '팀원', roomIds: [11] },
    { id: 'g4', name: '빈 예전', roomIds: [] },
    { id: 'g5', name: '모르는 방만', roomIds: [999] },
  ];
  assert.deepEqual(groupLists(groups[0], kindOf), ['channel']);
  assert.deepEqual(groupLists(groups[1], kindOf), ['channel', 'dm']);
  assert.deepEqual(groupLists(groups[3], kindOf), ['channel']);
  assert.deepEqual(groupLists(groups[5], kindOf), ['channel', 'dm']); // 방이 하나도 없는 예전 그룹은 어디서도 지울 수 있게 둘 다
  assert.deepEqual(groupLists(groups[6], kindOf), ['channel', 'dm']); // 종류를 알 수 있는 방이 없으면(나간 방만 남음) 빈 그룹처럼 두 목록 모두에(지울 수 있게)
  const ch = groupsForList(groups, 'channel', kindOf);
  assert.deepEqual(ch.map((g) => [g.id, g.roomIds]), [['g1', [1, 2]], ['g2', [2]], ['c-gx', []], ['g4', []], ['g5', []]]);
  const dm = groupsForList(groups, 'dm', kindOf);
  assert.deepEqual(dm.map((g) => [g.id, g.roomIds]), [['g2', [10]], ['g3', [10, 11]], ['d-gy', [11]], ['g4', []], ['g5', []]]);
  // 고른 그룹이 그 목록에 없으면 전체
  assert.equal(listGroupSel(ch, 'g1'), 'g1');
  assert.equal(listGroupSel(ch, 'g3'), '');
  assert.equal(listGroupSel(dm, ''), '');
  // 한 목록에서 방을 고치면 다른 종류의 방은 그대로
  assert.deepEqual(mergeGroupRooms(groups[1], 'channel', [1, 4], kindOf), [10, 1, 4]);
  assert.deepEqual(mergeGroupRooms(groups[1], 'dm', [], kindOf), [2]);
  assert.deepEqual(mergeGroupRooms(null, 'dm', [11], kindOf), [11]);
});

test('새 그룹 번호: 만든 목록의 앞 글자(c-·d-)를 붙이고, 저장 모양 검사(cleanChatGroups)를 그대로 통과', () => {
  assert.deepEqual(GROUP_PREFIX, { channel: 'c-', dm: 'd-' });
  const c = newGroupId('channel');
  const d = newGroupId('dm');
  assert.match(c, /^c-g[0-9a-z]+$/);
  assert.match(d, /^d-g[0-9a-z]+$/);
  assert.match(newGroupId(), /^g[0-9a-z]+$/);
  assert.deepEqual(cleanChatGroups([{ id: c, name: '가', roomIds: [1] }, { id: d, name: '나', roomIds: [] }]).map((g) => g.id), [c, d]);
});

test('키보드 순서(sidebarOrder)는 지금 보이는 목록의 순서: 홈·채널·다이렉트 메시지·고른 그룹, 그 밖은 전체 순서', () => {
  const rooms = ROOMS.filter((r) => !r.archived);
  // 목록이 없을 때(에이전트·알림·접음): 즐겨찾기 → 채널 → 다이렉트 메시지
  assert.deepEqual(sidebarOrder(rooms), [1, 11, 2, 3, 4, 10]);
  assert.deepEqual(sidebarOrder(rooms, { list: 'agent' }), [1, 11, 2, 3, 4, 10]);
  // 홈: 안 읽은 것 → 최근에 본 것
  assert.deepEqual(sidebarOrder(rooms, { list: 'home', recent: [4, 2, 11] }), [1, 2, 10, 4, 11]);
  // 채널(채널만): 별표한 채널 → 채널(다이렉트 메시지는 다이렉트 메시지 목록에)
  assert.deepEqual(sidebarOrder(rooms, { list: 'channel' }), [1, 2, 3, 4]);
  // 접은 묶음(secFold)의 방은 건너뜀
  assert.deepEqual(sidebarOrder(rooms, { list: 'channel', secFold: { dm: true } }), [1, 2, 3, 4]); // 채널 목록에는 다이렉트 메시지 묶음이 없어 접어도 그대로
  assert.deepEqual(sidebarOrder(rooms, { list: 'channel', secFold: { ch: true } }), [1]);
  assert.deepEqual(sidebarOrder(rooms, { list: 'channel', secFold: { fav: true } }), [2, 3, 4]);
  // 다이렉트 메시지: 즐겨찾기(다이렉트 메시지만) → 다이렉트 메시지
  assert.deepEqual(sidebarOrder(rooms, { list: 'dm' }), [11, 10]);
  // 고른 그룹: 그 목록의 종류만, 목록 순서대로
  const groups = [{ id: 'g2', name: '디자인', roomIds: [10, 4, 2] }];
  assert.deepEqual(sidebarOrder(rooms, { list: 'channel', groups, groupSel: 'g2' }), [2, 4]); // 섞인 그룹도 채널 목록에서는 그 안의 채널만
  assert.deepEqual(sidebarOrder(rooms, { list: 'channel', groups: [{ id: 'd-g1', name: '자주', roomIds: [10, 11] }], groupSel: 'd-g1' }), [1, 2, 3, 4]); // 다이렉트 메시지만 든 그룹은 채널 목록 칩에 없어 전체 순서
  assert.deepEqual(sidebarOrder(rooms, { list: 'dm', groups, groupSel: 'g2' }), [10]);
  assert.deepEqual(sidebarOrder(rooms, { list: 'dm', secFold: { dm: true } }), [11]); // 다이렉트 메시지 목록도 접은 묶음을 건너뜀
  assert.deepEqual(sidebarOrder(rooms, { list: 'dm', groups, groupSel: 'gone' }), [11, 10]);
  // 전체 워크스페이스: 채널은 워크스페이스 묶음 순서, 접은 묶음은 뺌
  const spaces = [{ id: 1, isDefault: true, name: '전체' }, { id: 2, name: 'A' }, { id: 3, name: 'B' }];
  const spaced = [{ id: 1, joined: true, spaceId: 3 }, { id: 2, joined: true, spaceId: 2 }, { id: 5, joined: true, spaceId: 1 }, { id: 6, joined: true, dm: {}, spaceId: 1 }];
  assert.deepEqual(sidebarOrder(spaced, { list: 'channel', space: spaces[0], spaces }), [5, 2, 1]); // 전체 → A → B(이름순)
  assert.deepEqual(sidebarOrder(spaced, { list: 'channel', space: spaces[0], spaces, folded: (id) => id === 2 }), [5, 1]);
  assert.deepEqual(sidebarOrder(spaced, { list: 'dm', space: spaces[0], spaces }), [6]);
});

test("'이 Mac의 내 자료 삭제' 뒤 화면: 최근에 본 것 저장 키를 지우고 메모리의 최근 방도 비워요", () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const wiped = app.slice(app.indexOf('onWiped={() => {'), app.indexOf("notify('이 Mac의 내 자료를 삭제했어요.')"));
  assert.match(wiped, /dropWritten\(config\.serverUrl, user\.id, recentKey\)/);
  assert.match(app, /function dropWritten\([^)]*recentKey\) \{[^]*?k === recentKey/);
  assert.match(wiped, /setRecentRooms\(\[\]\)/);
});
