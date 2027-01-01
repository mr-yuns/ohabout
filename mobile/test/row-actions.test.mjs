// 목록 줄 동작(src/ui/rowActions.js): 줄·권한마다 어떤 밀기 칸과 시트 항목이 보이는지. 시트는 Mac 줄 메뉴(roomActions.js·sessionMenuItems)와 같은 목록, 칸 글 = 목록 글.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { t } from '../../app/core/i18n/index.mjs';
import { LEFT_OUT, TASK_SHEET_IDS, roomSheetItems, roomSwipe, taskSheetItems, taskSwipe, tidySeps } from '../src/ui/rowActions.js';

const me = { id: 1 };
const admin = { id: 9, isAdmin: true };
const ids = (list) => list.map((x) => x.id);
const sheet = (items) => items.map((x) => (x.sep ? '|' : x.title ? `#${x.title}` : x.id));

const channel = { id: 10, title: '배포', kind: 'channel', joined: true, unread: 3, memberCount: 4, createdBy: 2, canArchive: false };
const mine = { ...channel, id: 11, createdBy: 1, canArchive: true };
const alone = { ...channel, id: 12, memberCount: 1 };
const dm = { id: 20, title: '이동료', joined: true, unread: 0, memberCount: 2, dm: { userId: 7, name: '이동료' } };
const archived = { ...mine, id: 13, archived: true, unread: 0 };

test('채널 밀기(B4): 되돌리기 쉬운 것만 — 오른쪽으로 모두 읽음, 왼쪽으로 알림 끄기 · 보관(권한), 나가기·삭제·즐겨찾기는 시트에만', () => {
  assert.deepEqual(ids(roomSwipe(channel, me).lead), ['readAll']);
  assert.deepEqual(ids(roomSwipe(channel, me).trail), ['mute'], '만든 사람이 아니면 알림 끄기만');
  assert.deepEqual(ids(roomSwipe(mine, me).trail), ['mute', 'archive'], '만든 사람(canArchive)은 보관도(안쪽)');
  assert.deepEqual(ids(roomSwipe({ ...channel, canArchive: undefined }, admin).trail), ['mute', 'archive'], '예전 서버: 서버 관리자도 보관');
  assert.deepEqual(ids(roomSwipe(alone, me).trail), ['mute'], '혼자 남은 채널의 삭제도 밀기에 없음');
  assert.deepEqual(ids(roomSwipe({ ...channel, unread: 0 }, me).lead), [], '안 읽은 것이 없으면 읽음 칸 없음');
  // 칸 모양: 토큰 색 이름과 칸에 들어가는 짧은 글(PA2-03: 영어 'Turn off notifications' 가 74px 칸에서 잘렸음)
  const s = roomSwipe({ ...channel, favorite: true, muted: true }, me);
  assert.deepEqual(s.lead.map((a) => [a.tone, a.label]), [['accent', 'mobile.rows.read']]);
  assert.deepEqual(s.trail.map((a) => [a.tone, a.label, a.icon]), [['neutral', 'mobile.rows.unmute', 'Bell']]);
  for (const a of [...roomSwipe(mine, me).trail, ...roomSwipe(alone, me).trail, ...roomSwipe(dm, me).trail]) assert.notEqual(a.tone, 'danger', a.id);
  // 칸의 일은 모두 시트에도 온전한 이름으로 있어요
  const inSheet = new Set(roomSheetItems(mine, me).map((x) => x.id));
  for (const a of [...roomSwipe(mine, me).lead, ...roomSwipe(mine, me).trail]) assert.ok(inSheet.has(a.id), a.id);
});

test('DM 밀기: 왼쪽으로 알림 끄기만(보관·나가기 없음), 보관한 채널은 보관 해제만', () => {
  assert.deepEqual(ids(roomSwipe(dm, me).trail), ['mute']);
  assert.deepEqual(ids(roomSwipe({ ...dm, canArchive: true }, me).trail), ['mute'], 'DM 은 보관하지 않음');
  assert.deepEqual(roomSwipe(archived, me), { lead: [], trail: [roomSwipe(archived, me).trail[0]] });
  assert.deepEqual(ids(roomSwipe(archived, me).trail), ['unarchive']);
  assert.deepEqual(ids(roomSwipe({ ...archived, canArchive: false, createdBy: 2 }, me).trail), [], '권한이 없으면 칸 없음(나가기는 시트에)');
});

test('채널 줄 시트(길게 누르기) = roomActions surface row: 즐겨찾기 · 알림 · 모두 읽음 | 사람 초대 | 보관 · 나가기/삭제', () => {
  const items = roomSheetItems(channel, me);
  assert.deepEqual(sheet(items), ['favorite', 'mute', 'readAll', '|', 'invite', '|', 'leave']);
  // 정보·파일·역할·봇·채널 설정·그룹에 넣기는 열어서 봐요(r2 메뉴 다듬기)
  for (const id of ['info', 'files', 'members', 'botSetup', 'svcBots', 'roomSettings', 'groupNew']) assert.ok(!sheet(items).includes(id), id);
  assert.ok(!items.some((x) => x.title || String(x.id).startsWith('group:')));
  assert.equal(items.find((x) => x.id === 'leave').danger, true);
  // 권한이 있으면 보관이 나가기 앞, 혼자 남으면 삭제
  assert.deepEqual(sheet(roomSheetItems(mine, me)).slice(-3), ['|', 'archive', 'leave']);
  assert.deepEqual(sheet(roomSheetItems({ ...alone, canArchive: true }, me)).slice(-2), ['archive', 'deleteRoom']);
  assert.deepEqual(sheet(roomSheetItems({ ...channel, canArchive: undefined }, admin)).slice(-2), ['archive', 'leave'], '관리자도 같은 규칙');
  // 안 읽은 것이 없으면 모두 읽음은 흐리게 + 까닭(Mac 과 같음)
  const read = roomSheetItems({ ...channel, unread: 0 }, me).find((x) => x.id === 'readAll');
  assert.deepEqual([read.disabled, read.hint], [true, 'chat.roomMenu.noUnread']);
  // 즐겨찾기·알림 글은 상태에 따라
  const on = roomSheetItems({ ...channel, favorite: true, muted: true }, me);
  assert.deepEqual([on[0].label, on[1].label, on[1].icon], ['chat.roomMenu.unfavorite', 'chat.roomMenu.unmute', 'Bell']);
  // 분할 보기·새 창만 폰 시트에 없음
  assert.deepEqual(LEFT_OUT.room, ['beside', 'newWindow']);
  for (const id of LEFT_OUT.room) assert.ok(!sheet(items).includes(id), id);
});

test('방 머리 ⋯ 시트 = roomActions surface header: 즐겨찾기 · 알림 | 초대 · 채널 설정 | 보관 · 나가기(서비스 봇은 채널 머리글 버튼, 폰에는 없음)', () => {
  const run = () => {};
  const items = roomSheetItems(mine, me, { surface: 'header', folded: [{ label: '메시지 검색', icon: null, run }] });
  assert.deepEqual(sheet(items), ['folded:0', '|', 'favorite', 'mute', '|', 'invite', 'roomSettings', '|', 'archive', 'leave']);
  assert.deepEqual((({ icon, label }) => [icon, label])(items.find((x) => x.id === 'roomSettings')), ['Gear', 'room.dlg.settingsTitle']);
  assert.ok(!sheet(roomSheetItems(archived, me, { surface: 'header' })).includes('roomSettings'), '보관한 채널은 설정 없음(Mac 과 같음)');
  assert.deepEqual(sheet(roomSheetItems(dm, me, { surface: 'header' })), ['favorite', 'mute', '|', 'leaveDm']);
  // 줄 시트에는 접힌 단추가 없어요
  assert.ok(!sheet(roomSheetItems(mine, me, { folded: [{ label: 'x', run }] })).some((x) => x.startsWith('folded:')));
});

test('DM 줄 시트: 즐겨찾기 · 알림 · 모두 읽음 | 다이렉트 메시지 나가기', () => {
  assert.deepEqual(sheet(roomSheetItems(dm, me)), ['favorite', 'mute', 'readAll', '|', 'leaveDm']);
});

test('보관한 채널 줄 시트: 초대 없이 보관 해제(권한) · 나가기', () => {
  assert.deepEqual(sheet(roomSheetItems(archived, me)), ['favorite', 'mute', 'readAll', '|', 'unarchive', 'leave']);
  assert.ok(!sheet(roomSheetItems({ ...archived, canArchive: false, createdBy: 2 }, me)).includes('unarchive'));
});

test('줄 동작 화면 연결: 줄은 surface row, 방 머리 ⋯ 는 header, 머리 시트는 초대·채널 설정만 직접 처리', () => {
  const root = new URL('../src/ui/', import.meta.url);
  const rows = readFileSync(new URL('RowActions.jsx', root), 'utf8');
  assert.match(rows, /roomSheetItems\(menu, user, \{ surface: extra \? 'header' : 'row', folded: extra\?\.folded \|\| \[\] \}\)/);
  assert.match(rows, /onMenu: \(\) => \{ setExtra\(null\); setMenu\(row\); \}/);
  const room = readFileSync(new URL('RoomScreen.jsx', root), 'utf8');
  const handlers = room.slice(room.indexOf('      handlers: {'), room.indexOf('      },', room.indexOf('      handlers: {')));
  assert.deepEqual([...handlers.matchAll(/\n\s+(?:\.\.\.\(onSettings \? \{ )?(\w+):/g)].map((m) => m[1]), ['invite', 'roomSettings']);
});

test('구분선 정리: 처음·끝·이어진 구분선은 빼요', () => {
  assert.deepEqual(sheet(tidySeps([{ sep: true }, { id: 'a' }, { sep: true }, { sep: true }, { id: 'b' }, { sep: true }])), ['a', '|', 'b']);
});

const task = { key: 'claude:k1', ai: 'claude', name: '주문 정리', cwd: '/w/shop', at: 1 };

test('작업 밀기(B4): 오른쪽으로 읽음(새 답이 있을 때), 왼쪽으로 보관, 고정·삭제는 시트에만, 보내기 전 작업은 보관 칸 없음', () => {
  assert.deepEqual(ids(taskSwipe(task).lead), []);
  assert.deepEqual(ids(taskSwipe({ ...task, unread: true }).lead), ['read']);
  assert.deepEqual(ids(taskSwipe(task).trail), ['archive']);
  assert.deepEqual(ids(taskSwipe({ ...task, fresh: true }).trail), [], 'Mac 과 같게 보내기 전 작업은 보관 못 함');
  assert.deepEqual(taskSwipe(task).trail.map((a) => [a.tone, a.label]), [['accent', 'solo.verb.archiveLabel']]);
});

test('작업 시트 = Mac sessionMenuItems 에서 폰이 할 수 있는 것만(같은 순서·글), 막힌 항목은 흐리게 + 그 아래 까닭', () => {
  const { items } = taskSheetItems({ ...task, unread: true });
  assert.deepEqual(sheet(items), ['pin', 'read', 'rename', 'fork', '|', 'archive', '|', 'delete']);
  assert.deepEqual(items.filter((x) => !x.sep).map((x) => x.text), ['solo.menu.pin', 'solo.menu.markRead', 'solo.menu.rename', 'solo.menu.fork', 'solo.verb.archiveLabel', 'common.delete'].map((k) => t(k)), 'Mac 메뉴와 같은 글(이미 번역된 글)');
  assert.equal(items.find((x) => x.id === 'delete').danger, true);
  assert.ok(items.every((x) => !x.why));
  for (const id of LEFT_OUT.task) assert.ok(!sheet(items).includes(id), id);
  assert.deepEqual(TASK_SHEET_IDS, ['pin', 'read', 'rename', 'fork', 'archive', 'delete']);
  // 보내기 전 작업: 분기·보관이 흐리고 까닭은 그 항목에
  const fresh = taskSheetItems({ ...task, fresh: true });
  assert.deepEqual(fresh.items.filter((x) => x.disabled).map((x) => x.id), ['fork', 'archive']);
  assert.ok(fresh.items.filter((x) => x.disabled).every((x) => x.why));
  // 일하는 중: 분기만 막힘
  assert.deepEqual(taskSheetItems({ ...task, busy: true }).items.filter((x) => x.disabled).map((x) => x.id), ['fork']);
  // ACP 에이전트: 분기는 지원하지 않아 Mac 줄 메뉴처럼 시트에서 빠짐(흐린 항목·까닭 줄 없음)
  const acp = taskSheetItems({ ...task, ai: 'kiro' });
  assert.ok(!sheet(acp.items).includes('fork'));
  assert.deepEqual(acp.items.filter((x) => x.disabled).map((x) => x.id), []);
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
  for (const fn of ['leaveRoomAsk(', 'leaveDmAsk(', 'deleteRoomAsk(', "t('nav.app.askArchive', { title })", "t('nav.app.askUnarchive')", 'manageAsk(', 'splitConfirmTitle(', 'confirmAction(']) assert.ok(run.includes(fn), fn);
  assert.match(run, /e\?\.code !== 'last_member'/);
  assert.match(run, /e\?\.code !== 'has_members'/);
});

test('Q3(소유자 결정): 길게 누르기 시트는 모든 동작의 길 — 밀기 칸에 있는 동작도 시트에 그대로', () => {
  const muted = { ...mine, muted: true, favorite: true };
  for (const info of [channel, mine, muted, alone, dm, archived]) {
    const list = ids(roomSheetItems(info, me).filter((x) => !x.sep));
    const { lead, trail } = roomSwipe(info, me);
    for (const a of [...lead, ...trail]) assert.ok(list.includes(a.id), `${info.id}: ${a.id}`);
  }
  for (const row of [{ key: 'k', ai: 'claude', unread: true }, { key: 'p', ai: 'codex', pinned: true }]) {
    const list = ids(taskSheetItems(row).items.filter((x) => !x.sep));
    const { lead, trail } = taskSwipe(row);
    for (const a of [...lead, ...trail]) assert.ok(list.includes(a.id), `${row.key}: ${a.id}`);
    assert.deepEqual(list, TASK_SHEET_IDS.filter((id) => list.includes(id)), '시트 차례는 그대로');
  }
});
