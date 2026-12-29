import { readFileSync } from 'node:fs';
// 첫 화면의 목록 규칙(src/ui/navLists.js): 채널 쪽·DM 쪽에 따로 보이는 즐겨찾는 그룹, 최근에 본 것, 탭 숫자.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newAsks, readAskSeen, withAskSeen, writeAskSeen } from '../../app/src/lib/readAlerts.js';
import {
  alertTurn, byRecent, groupsForKind, readRecent, recentKey, recentRooms, rememberRecent, removeKindFromGroup, roomsOfKind, seenKey, seenStore,
  setKindRooms, tabCounts, unreadRooms, waitingTasks, writeRecent, RECENT_MAX,
} from '../src/ui/navLists.js';

const rooms = [
  { id: 1, title: '배포 준비', joined: true, unread: 3, last: { createdAt: '2026-12-01T05:00:00Z' } },
  { id: 2, title: '이동료', joined: true, dm: { userId: 7 }, unread: 1, last: { createdAt: '2026-12-01T06:00:00Z' } },
  { id: 3, title: '점심방', joined: true, unread: 2, muted: true, last: { createdAt: '2026-12-01T07:00:00Z' } },
  { id: 4, title: '최유나', joined: true, dm: { userId: 8 }, unread: 0, last: { createdAt: '2026-12-01T01:00:00Z' } },
  { id: 5, title: '지난 일', joined: true, archived: true, unread: 4 },
  { id: 6, title: '안 들어간 방', joined: false, unread: 9 },
];

test('종류 나누기: 다이렉트 메시지는 dm 이 있는 방, 나머지는 채널', () => {
  assert.deepEqual(roomsOfKind(rooms, 'dm').map((r) => r.id), [2, 4]);
  assert.deepEqual(roomsOfKind(rooms, 'channel').map((r) => r.id), [1, 3, 5, 6]);
  assert.deepEqual(byRecent(rooms.slice(0, 4)).map((r) => r.id), [3, 2, 1, 4]);
});

test('즐겨찾는 그룹은 탭마다 Mac 과 같은 규칙: 앞 글자(c-·d-)가 있으면 그 탭에만, 예전 그룹은 든 방의 종류로(섞이면 두 탭, 종류를 알 수 없으면 두 탭 모두에)', () => {
  const groups = [
    { id: 'mix', name: '섞임', roomIds: [1, 2] },
    { id: 'people', name: '사람', roomIds: [2, 4] },
    { id: 'empty', name: '새 그룹', roomIds: [] },
    { id: 'gone', name: '나간 방만', roomIds: [99] },
    { id: 'c-g1', name: '채널에서 만든 빈 그룹', roomIds: [] },
    { id: 'd-g2', name: '다이렉트 메시지에서 만든 그룹', roomIds: [4] },
  ];
  assert.deepEqual(groupsForKind(groups, rooms, 'channel'), [{ id: 'mix', name: '섞임', roomIds: [1] }, { id: 'empty', name: '새 그룹', roomIds: [] }, { id: 'gone', name: '나간 방만', roomIds: [] }, { id: 'c-g1', name: '채널에서 만든 빈 그룹', roomIds: [] }]);
  assert.deepEqual(groupsForKind(groups, rooms, 'dm'), [{ id: 'mix', name: '섞임', roomIds: [2] }, { id: 'people', name: '사람', roomIds: [2, 4] }, { id: 'empty', name: '새 그룹', roomIds: [] }, { id: 'gone', name: '나간 방만', roomIds: [] }, { id: 'd-g2', name: '다이렉트 메시지에서 만든 그룹', roomIds: [4] }]);
  assert.equal(groups[0].roomIds.length, 2, '저장된 그룹은 그대로');
});

test('그룹에 넣을 방 고르기는 그 종류 안에서만 바꾸고, 다른 종류와 모르는 방 번호는 지킴', () => {
  const groups = [{ id: 'mix', name: '섞임', roomIds: [1, 2, 99] }, { id: 'other', name: '다른', roomIds: [3] }];
  const next = setKindRooms(groups, 'mix', rooms, 'channel', [3]);
  assert.deepEqual(next[0].roomIds, [2, 99, 3]);
  assert.equal(next[1], groups[1], '다른 그룹은 그대로');
  assert.deepEqual(setKindRooms(groups, 'mix', rooms, 'dm', [4])[0].roomIds, [1, 99, 4]);
});

test('그 탭에서 그룹 지우기: 다른 종류의 방이 있으면 이 종류만 빼고, 없으면 그룹을 지움', () => {
  const groups = [{ id: 'mix', name: '섞임', roomIds: [1, 2] }, { id: 'ch', name: '채널만', roomIds: [1, 3] }];
  assert.deepEqual(removeKindFromGroup(groups, 'mix', rooms, 'channel'), [{ id: 'mix', name: '섞임', roomIds: [2] }, groups[1]]);
  assert.deepEqual(removeKindFromGroup(groups, 'ch', rooms, 'channel'), [groups[0]]);
  assert.equal(removeKindFromGroup(groups, 'nope', rooms, 'channel'), groups);
});

test('홈의 안 읽은 것: 참여한·보관하지 않은·알림을 켠 방 가운데 안 읽은 것, 종류를 가리지 않고 최근 순', () => {
  assert.deepEqual(unreadRooms(rooms).map((r) => r.id), [2, 1]);
});

test('최근에 본 것: 연 방을 맨 앞에, 같은 방은 한 번만, 최대 개수까지, 참여한 방만 보이고 위 묶음의 방은 빼요', () => {
  let list = [];
  for (const id of [1, 2, 1, 4]) list = rememberRecent(list, id);
  assert.deepEqual(list, [4, 1, 2]);
  assert.equal(rememberRecent(list, 4), list, '이미 맨 앞이면 같은 배열(다시 저장하지 않음)');
  assert.equal(rememberRecent(list, 'x'), list);
  let many = [];
  for (let i = 1; i <= RECENT_MAX + 5; i += 1) many = rememberRecent(many, i);
  assert.equal(many.length, RECENT_MAX);
  assert.deepEqual(recentRooms([4, 5, 6, 1, 2, 99], rooms, new Set([2])).map((r) => r.id), [4, 1], '보관·안 들어간·모르는 방과 위 묶음의 방은 빼요');
});

test('최근에 본 것은 계정마다 이 폰에만 기억(모양이 틀리면 빈 목록)', () => {
  const m = new Map();
  const prefs = { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) };
  writeRecent(prefs, 5, [3, 1]);
  assert.equal(m.get(recentKey(5)), '[3,1]');
  assert.deepEqual(readRecent(prefs, 5), [3, 1]);
  assert.deepEqual(readRecent(prefs, 6), [], '다른 계정은 따로');
  m.set(recentKey(7), '{"a":1}');
  assert.deepEqual(readRecent(prefs, 7), []);
  m.set(recentKey(8), 'not json');
  assert.deepEqual(readRecent(prefs, 8), []);
  m.set(recentKey(9), '[1,"2",-3,4]');
  assert.deepEqual(readRecent(prefs, 9), [1, 4]);
  assert.deepEqual(readRecent(prefs, null), []);
});

test('에이전트가 기다려요: 새 답이 와 내 차례인 작업만(일하는 중은 빼요), 최근 순', () => {
  const rows = [
    { key: 'a', unread: true, at: '2026-12-01T01:00:00Z' },
    { key: 'b', unread: true, busy: true, at: '2026-12-01T05:00:00Z' },
    { key: 'c', unread: false, at: '2026-12-01T06:00:00Z' },
    { key: 'd', unread: true, at: '2026-12-01T03:00:00Z' },
  ];
  assert.deepEqual(waitingTasks(rows).map((r) => r.key), ['d', 'a']);
  assert.deepEqual(waitingTasks(null), []);
});

test('탭 숫자: 채널·DM = 그 종류의 안 읽은 수(알림을 끈 방·보관·안 들어간 방은 뺌), 알림 단추 = 예전 활동 탭 숫자', () => {
  assert.deepEqual(tabCounts({ rooms, tasks: 2, decisions: 1, questions: 3, threads: 2, agents: 1, asks: 1 }), { channels: 3, dms: 1, tasks: 2, activity: 10, mentions: 0 });
  // 읽은 내 차례는 알림 단추에서만 빠지고 에이전트 탭의 수는 답할 때까지 그대로예요
  const read = tabCounts({ rooms, tasks: 2, decisions: 1, questions: 3, threads: 2, agents: 1, asks: 1, unread: 0 });
  assert.deepEqual([read.activity, read.tasks], [3, 2]);
  // 에이전트 탭의 수와 알림 단추의 수는 목록 위 띠와 같은 작업 수 하나로 세요(PA5-32)
  assert.deepEqual([tabCounts({ rooms: [], tasks: 3 }).tasks, tabCounts({ rooms: [], tasks: 3 }).activity], [3, 3]);
  // 탭 배지(글라스 시안): 채널 빨간 숫자 = 멘션(알림을 끈 방도, 보관·안 들어간 방은 뺌)
  const withAt = [{ id: 1, joined: true, unread: 2, mentions: 1 }, { id: 2, joined: true, muted: true, mentions: 2 }, { id: 3, joined: true, archived: true, mentions: 5 }, { id: 4, joined: true, dm: { userId: 3 }, mentions: 4 }];
  assert.equal(tabCounts({ rooms: withAt }).mentions, 3);
  // 방 목록을 쪽으로 받는 중(설계 H4c)이면 채널·DM·채널 멘션은 서버 수(roomFeed live)로: 받은 줄과 상관없음
  const server = { unread: { channel: 40, dm: 7 }, mentions: 9 };
  assert.deepEqual(tabCounts({ rooms, tasks: 2, live: server }), { channels: 40, dms: 7, tasks: 2, activity: 2, mentions: 9 });
  // 알림 단추의 수는 알림 화면의 줄과 같은 자료(MobileApp: 새 답글 스레드·새 답변 작업을 한 번 받아 화면과 함께 씀)
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /threads: alertThreads\?\.length \|\| 0, agents: alertAgents\.length, asks: asks\.length/);
  assert.match(app, /unread: waitingTotal\(approvals\.list\.filter\(\(a\) => turnIsNew\(approvalRow\(a\), askRead\.seen\)\)\) \+ newAsks\(\{ turn: alertTurn\(\{ \.\.\.turn\.list, asks \}\), askSeen: askRead\.seen \}\)\.length/);
  assert.match(readFileSync(new URL('../src/ui/Activity.jsx', import.meta.url), 'utf8'), /const threads = c\.alertThreads;/);
  assert.doesNotMatch(app, /setNotices|seenAt|markSeen/);
  // 작업 목록(remote.solo.list)은 MobileApp 이 한 번만 받아 다른 화면이 그대로 씀: solo 사건마다 두 번 받지 않게
  const home = readFileSync(new URL('../src/ui/Home.jsx', import.meta.url), 'utf8');
  assert.match(app, /const taskRows = useTasks\(room, phase === 'main', setTasksFail\);\n\s*const alertTasks = useMemo\(\(\) => withRoomAsks\(taskRows, /);
  assert.match(app, /asks, alertThreads, alertTasks, tasksFail, alertAgents, askSeen: askRead\.seen, seeAsk, counts,/);
  assert.equal((home.match(/useTasks\(/g) || []).length, 1, 'HomeDone 은 자기 useTasks 를 부르지 않음(정의 하나뿐)');
  assert.deepEqual(tabCounts({ rooms: [] }), { channels: 0, dms: 0, activity: 0, mentions: 0 });
});

test('폰 알림의 내 차례: 승인 요청마다·판정·질문·보기 요청에 읽음이 있고, 읽은 기록은 계정마다 이 폰에 남음', () => {
  const map = new Map(), prefs = { get: (k) => map.get(k) || '', set: (k, v) => map.set(k, v) };
  const turn = alertTurn({ approvals: [{ id: 'a1', createdAt: 'T1' }, { id: 'a2', createdAt: 'T1' }], decisions: [{ type: 'decision', messageId: 5, createdAt: 'T1' }], questions: [{ type: 'question', messageId: 6, createdAt: 'T1' }], asks: [{ id: 'k1' }] });
  assert.equal(newAsks({ turn }).length, 5);
  const seen = withAskSeen([], newAsks({ turn }).flat());
  writeAskSeen(seenKey(7), seen, seenStore(prefs));
  const back = readAskSeen(seenKey(7), seenStore(prefs));
  assert.equal(newAsks({ turn, askSeen: back }).length, 0);
  assert.deepEqual(readAskSeen(seenKey(8), seenStore(prefs)), []);
  assert.equal(newAsks({ turn: { mine: [...turn.mine, ...alertTurn({ approvals: [{ id: 'a3', createdAt: 'T2' }] }).mine] }, askSeen: back }).length, 1, '새로 온 요청은 다시 안 읽음');
});

test('c-·d- 그룹은 다른 목록에 보이지 않아, 다른 종류의 방이 섞여 있어도 통째로 지우고 "다른 목록에 남아요" 안내를 쓰지 않음', () => {
  const groups = [{ id: 'd-g1', name: 'DM그룹', roomIds: [1, 3, 4] }, { id: 'c-g2', name: '채널그룹', roomIds: [1, 3] }, { id: 'old', name: '예전', roomIds: [1, 2] }];
  assert.deepEqual(removeKindFromGroup(groups, 'd-g1', rooms, 'dm').map((g) => g.id), ['c-g2', 'old']);
  assert.deepEqual(removeKindFromGroup(groups, 'c-g2', rooms, 'channel').map((g) => g.id), ['d-g1', 'old']);
  assert.equal(removeKindFromGroup(groups, 'old', rooms, 'channel')[2].roomIds.length, 1);
});

test('방 줄 길게 누르기 시트에는 그룹에 넣기가 없어요: 방은 그룹 칩 메뉴의 고르기로 넣어요', () => {
  const root = new URL('../src/ui/', import.meta.url);
  assert.match(readFileSync(new URL('Chats.jsx', root), 'utf8'), /useRoomActions\(\{ c \}\)/);
  assert.doesNotMatch(readFileSync(new URL('RowActions.jsx', root), 'utf8'), /toggleRoomInGroup|'groupNew'/);
  assert.match(readFileSync(new URL('ChatGroups.jsx', root), 'utf8'), /edit\('rooms'\)/);
});
