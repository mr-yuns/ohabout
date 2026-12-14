// 목록 줄 동작(src/ui/rowActions.js): 줄·권한마다 어떤 밀기 칸과 시트 항목이 보이는지. 시트는 Mac 줄 메뉴(roomActions.js·sessionMenuItems)와 같은 목록, 칸 글 = 목록 글.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { t } from '../../app/core/i18n/index.mjs';
import { LEFT_OUT, ROOM_SHEET_PENDING, TASK_SHEET_IDS, roomSheetItems, roomSwipe, taskSheetItems, taskSwipe, tidySeps } from '../src/ui/rowActions.js';

const me = { id: 1 };
const admin = { id: 9, isAdmin: true };
const ids = (list) => list.map((x) => x.id);
const sheet = (items) => items.map((x) => (x.sep ? '|' : x.title ? `#${x.title}` : x.id));

const channel = { id: 10, title: '배포', kind: 'channel', joined: true, unread: 3, memberCount: 4, createdBy: 2, canArchive: false };
const mine = { ...channel, id: 11, createdBy: 1, canArchive: true };
const alone = { ...channel, id: 12, memberCount: 1 };
const dm = { id: 20, title: '이동료', joined: true, unread: 0, memberCount: 2, dm: { userId: 7, name: '이동료' } };
const archived = { ...mine, id: 13, archived: true, unread: 0 };

test('채널 밀기: 가장자리([0])는 되돌리기 쉬운 것 — 오른쪽으로 모두 읽음 · 즐겨찾기, 왼쪽으로 알림 끄기 · 보관(권한) · 나가기', () => {
  assert.deepEqual(ids(roomSwipe(channel, me).lead), ['readAll', 'favorite']);
  assert.deepEqual(ids(roomSwipe(channel, me).trail), ['mute', 'leave'], '만든 사람이 아니면 보관 없이 나가기(안쪽)');
  assert.deepEqual(ids(roomSwipe(mine, me).trail), ['mute', 'archive', 'leave'], '만든 사람(canArchive)은 보관도(안쪽)');
  assert.deepEqual(ids(roomSwipe({ ...channel, canArchive: undefined }, admin).trail), ['mute', 'archive', 'leave'], '예전 서버: 서버 관리자도 보관');
  assert.deepEqual(ids(roomSwipe(alone, me).trail), ['mute', 'deleteRoom'], '혼자 남은 채널은 나가기 대신 삭제');
  assert.deepEqual(ids(roomSwipe({ ...channel, unread: 0 }, me).lead), ['favorite'], '안 읽은 것이 없으면 읽음 칸 없음');
  // 칸 모양: 토큰 색 이름과 목록과 같은 글
  const s = roomSwipe({ ...channel, favorite: true, muted: true }, me);
  assert.deepEqual(s.lead.map((a) => [a.tone, a.label]), [['accent', 'chat.roomMenu.readAll'], ['warn', 'chat.roomMenu.unfavorite']]);
  assert.deepEqual(s.trail.map((a) => [a.tone, a.label, a.icon]), [['neutral', 'chat.roomMenu.unmute', 'Bell'], ['danger', 'chat.roomMenu.leave', 'Exit']]);
  // 칸 글 = 시트 항목 글
  const sheetLabel = Object.fromEntries(roomSheetItems(mine, me).filter((x) => x.label).map((x) => [x.id, x.label]));
  for (const a of [...roomSwipe(mine, me).lead, ...roomSwipe(mine, me).trail]) assert.equal(a.label, sheetLabel[a.id], a.id);
});

test('DM 밀기: 왼쪽으로 알림 끄기 · 다이렉트 메시지 나가기(보관 없음), 보관한 채널은 보관 해제만', () => {
  assert.deepEqual(ids(roomSwipe(dm, me).trail), ['mute', 'leaveDm']);
  assert.deepEqual(ids(roomSwipe({ ...dm, canArchive: true }, me).trail), ['mute', 'leaveDm'], 'DM 은 보관하지 않음');
  assert.equal(roomSwipe(dm, me).trail[1].label, 'chat.roomMenu.leaveDm');
  assert.deepEqual(roomSwipe(archived, me), { lead: [], trail: [roomSwipe(archived, me).trail[0]] });
  assert.deepEqual(ids(roomSwipe(archived, me).trail), ['unarchive']);
  assert.deepEqual(ids(roomSwipe({ ...archived, canArchive: false, createdBy: 2 }, me).trail), ['leave'], '권한이 없으면 나가기');
});

test('채널 시트 = roomActions(Mac RoomMenu 와 같은 목록): 즐겨찾기 · 알림 · 모두 읽음 | 그룹 | 정보 · 파일 | 초대 · 서비스 봇 · 채널 설정 | 보관 · 나가기/삭제', () => {
  const groups = [{ id: 'c-a', name: '운영', roomIds: [10] }, { id: 'c-b', name: '제품', roomIds: [] }];
  const items = roomSheetItems(channel, me, { groups, svcOn: true });
  assert.deepEqual(sheet(items), ['favorite', 'mute', 'readAll', '|', '#chat.roomMenu.addToGroup', 'group:c-a', 'group:c-b', 'groupNew', '|', 'info', 'files', '|', 'invite', 'svcBots', 'roomSettings', '|', 'leave']);
  // 내 역할·내 봇 설정은 시트를 여는 화면이 처리할 때만(withPending)
  assert.deepEqual(ROOM_SHEET_PENDING, ['members', 'botSetup']);
  assert.deepEqual(sheet(roomSheetItems(channel, me, { svcOn: true, withPending: true })), ['favorite', 'mute', 'readAll', '|', 'info', 'files', 'members', '|', 'invite', 'botSetup', 'svcBots', 'roomSettings', '|', 'leave']);
  assert.deepEqual(items.filter((x) => x.check !== undefined).map((x) => [x.text, x.check]), [['운영', true], ['제품', false]]);
  assert.equal(items.find((x) => x.id === 'info').params.kind, 'channel');
  assert.equal(items.find((x) => x.id === 'leave').danger, true);
  // 권한이 있으면 보관이 나가기 앞, 혼자 남으면 삭제
  assert.deepEqual(sheet(roomSheetItems(mine, me)).slice(-3), ['|', 'archive', 'leave']);
  assert.deepEqual(sheet(roomSheetItems({ ...alone, canArchive: true }, me)).slice(-2), ['archive', 'deleteRoom']);
  // 서비스 봇을 끈 계정·그룹 없음
  assert.ok(!sheet(roomSheetItems(channel, me)).includes('svcBots'));
  assert.ok(!sheet(roomSheetItems(channel, me)).includes('groupNew'));
  // 안 읽은 것이 없으면 모두 읽음은 흐리게 + 까닭(Mac 과 같음)
  const read = roomSheetItems({ ...channel, unread: 0 }, me).find((x) => x.id === 'readAll');
  assert.deepEqual([read.disabled, read.hint], [true, 'chat.roomMenu.noUnread']);
  // 즐겨찾기·알림 글은 상태에 따라
  const on = roomSheetItems({ ...channel, favorite: true, muted: true }, me);
  assert.deepEqual([on[0].label, on[1].label, on[1].icon], ['chat.roomMenu.unfavorite', 'chat.roomMenu.unmute', 'Bell']);
  // 채널 설정은 Mac 과 같은 자리(서비스 봇 다음), 같은 글·아이콘. 분할 보기만 폰 시트에 없음
  assert.deepEqual(LEFT_OUT.room, ['beside', 'newWindow']);
  assert.deepEqual((({ icon, label }) => [icon, label])(items.find((x) => x.id === 'roomSettings')), ['Gear', 'room.dlg.settingsTitle']);
  assert.ok(!sheet(roomSheetItems(archived, me)).includes('roomSettings'), '보관한 채널은 설정 없음(Mac 과 같음)');
  assert.ok(!sheet(roomSheetItems(dm, me)).includes('roomSettings'), 'DM 은 채널 설정 없음');
  for (const id of LEFT_OUT.room) assert.ok(!sheet(items).includes(id), id);
});

test('DM 시트: 초대·보관 없이 정보 · 파일 · 서비스 봇 | 다이렉트 메시지 나가기', () => {
  assert.deepEqual(sheet(roomSheetItems(dm, me, { groups: [], svcOn: true })), ['favorite', 'mute', 'readAll', '|', '#chat.roomMenu.addToGroup', 'groupNew', '|', 'info', 'files', '|', 'svcBots', '|', 'leaveDm']);
  assert.equal(roomSheetItems(dm, me).find((x) => x.id === 'info').params.kind, 'dm');
});

test('보관한 채널 시트: 그룹·초대·서비스 봇 없이 보관 해제(권한) · 나가기', () => {
  const items = sheet(roomSheetItems(archived, me, { groups: [{ id: 'c-a', name: '운영', roomIds: [] }], svcOn: true }));
  assert.deepEqual(items, ['favorite', 'mute', 'readAll', '|', 'info', 'files', '|', 'unarchive', 'leave']);
  assert.ok(!sheet(roomSheetItems(archived, me, { withPending: true })).includes('botSetup'), '보관한 채널은 내 봇 설정 없음');
  assert.ok(!sheet(roomSheetItems({ ...archived, canArchive: false, createdBy: 2 }, me)).includes('unarchive'));
});

test('구분선 정리: 처음·끝·이어진 구분선은 빼요', () => {
  assert.deepEqual(sheet(tidySeps([{ sep: true }, { id: 'a' }, { sep: true }, { sep: true }, { id: 'b' }, { sep: true }])), ['a', '|', 'b']);
});

const task = { key: 'claude:k1', ai: 'claude', name: '주문 정리', cwd: '/w/shop', at: 1 };

test('작업 밀기: 오른쪽으로 읽음(새 답이 있을 때, 가장자리) · 고정, 왼쪽으로 보관(가장자리) · 삭제(안쪽), 보내기 전 작업은 보관 칸 없음', () => {
  assert.deepEqual(ids(taskSwipe(task).lead), ['pin']);
  assert.deepEqual(ids(taskSwipe({ ...task, unread: true }).lead), ['read', 'pin']);
  assert.deepEqual(taskSwipe({ ...task, pinned: true }).lead.map((a) => a.label), ['solo.menu.unpin']);
  assert.deepEqual(ids(taskSwipe(task).trail), ['archive', 'delete']);
  assert.deepEqual(ids(taskSwipe({ ...task, fresh: true }).trail), ['delete'], 'Mac 과 같게 보내기 전 작업은 보관 못 함');
  assert.deepEqual(taskSwipe(task).trail.map((a) => [a.tone, a.label]), [['accent', 'solo.verb.archiveLabel'], ['danger', 'common.delete']]);
});

test('작업 시트 = Mac sessionMenuItems 에서 폰이 할 수 있는 것만(같은 순서·글), 막힌 항목은 흐리게 + 까닭 한 줄', () => {
  const { items, notes } = taskSheetItems({ ...task, unread: true });
  assert.deepEqual(sheet(items), ['pin', 'read', 'rename', 'fork', '|', 'archive', '|', 'delete']);
  assert.deepEqual(items.filter((x) => !x.sep).map((x) => x.text), ['solo.menu.pin', 'solo.menu.markRead', 'solo.menu.rename', 'solo.menu.fork', 'solo.verb.archiveLabel', 'common.delete'].map((k) => t(k)), 'Mac 메뉴와 같은 글(이미 번역된 글)');
  assert.equal(items.find((x) => x.id === 'delete').danger, true);
  assert.deepEqual(notes, []);
  for (const id of LEFT_OUT.task) assert.ok(!sheet(items).includes(id), id);
  assert.deepEqual(TASK_SHEET_IDS, ['pin', 'read', 'rename', 'fork', 'archive', 'delete']);
  // 보내기 전 작업: 분기·보관이 흐리고 까닭이 한 번
  const fresh = taskSheetItems({ ...task, fresh: true });
  assert.deepEqual(fresh.items.filter((x) => x.disabled).map((x) => x.id), ['fork', 'archive']);
  assert.equal(fresh.notes.length, 1);
  // 일하는 중: 분기만 막힘
  assert.deepEqual(taskSheetItems({ ...task, busy: true }).items.filter((x) => x.disabled).map((x) => x.id), ['fork']);
  // ACP 에이전트: 분기는 지원하지 않음(Mac 과 같은 까닭)
  assert.deepEqual(taskSheetItems({ ...task, ai: 'kiro' }).items.filter((x) => x.disabled).map((x) => x.id), ['fork']);
});

test('연결: 채널·DM 탭과 보관한 채널 줄, 에이전트 탭 줄이 같은 동작을 쓰고, 실행은 Mac 과 같은 요청', () => {
  const read = (p) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8');
  const chats = read('Chats.jsx');
  assert.match(chats, /const row = \(r\) => <RoomRow key=\{r\.id\} r=\{r\} onOpen=\{onOpen\} onLong=\{actions\.openMenu\} swipe=\{actions\.swipeFor\(r\)\}/);
  assert.match(chats, /byRecent\(archivedShown\)\.map\(\(r\) => <RoomRow key=\{r\.id\} r=\{r\} onOpen=\{onOpen\} onLong=\{actions\.openMenu\} swipe=\{actions\.swipeFor\(r\)\} \/>\)/);
  assert.match(read('HomeAi.jsx'), /<TaskList rows=\{visibleRows\}[^>]*actions=\{taskActions\}/);
  const run = read('RowActions.jsx');
  assert.ok(run.includes('saveRoomPreference(c.room, row.id, field, value)'), '즐겨찾기·알림 끄기는 RoomDetails 의 같은 저장(PATCH /prefs)');
  for (const req of ["'POST', `/api/rooms/${row.id}/read`, { all: true }", "'PATCH', `/api/rooms/${row.id}`, { archived:", "'POST', `/api/rooms/${row.id}/leave`", "'POST', `/api/rooms/${row.id}/clear`", "'DELETE', `/api/rooms/${row.id}`"]) assert.ok(run.includes(req), req);
  for (const req of ['remote.solo.pin(', 'remote.solo.read(', 'remote.solo.rename(', 'remote.solo.fork(', 'remote.solo.manage(']) assert.ok(run.includes(req), req);
  // 확인 글은 Mac 과 같은 함수(나가기·DM 나가기·삭제·보관·작업 정리), 단추 이름·빨강도 Mac 규칙(confirmAction)
  for (const fn of ['leaveRoomAsk(', 'leaveDmAsk(', 'deleteRoomAsk(', "t('nav.app.askArchive')", "t('nav.app.askUnarchive')", 'manageAsk(', 'splitConfirmTitle(', 'confirmAction(']) assert.ok(run.includes(fn), fn);
  assert.match(run, /e\?\.code !== 'last_member'/);
  assert.match(run, /e\?\.code !== 'has_members'/);
});
