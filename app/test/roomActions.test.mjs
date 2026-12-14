// 방 동작 목록 하나(U-005, ACTION-MAP §2): Mac 목록 ⋯·우클릭·머리 ⋯ 와 폰 시트가 같은 목록·순서·글을 써요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROOM_MAC_ONLY, roomActions, tidySeps } from '../src/lib/roomActions.js';
import { createI18n } from '../core/i18n/index.mjs';

const me = { id: 1 };
const shape = (items) => items.map((x) => (x.sep ? '|' : x.title ? `#${x.title}` : x.id));
const channel = { id: 10, title: '배포', kind: 'channel', joined: true, unread: 3, memberCount: 4, createdBy: 2, canArchive: false };
const mine = { ...channel, id: 11, createdBy: 1, canArchive: true };
const dm = { id: 20, title: '이동료', joined: true, unread: 0, memberCount: 2, dm: { userId: 7, name: '이동료' } };

test('채널 목록 순서: 되돌리기 쉬운 것 | 그룹 | 보기·열기 | 사람·봇·설정 | 보관·나가기', () => {
  const groups = [{ id: 'g1', name: '운영', roomIds: [11] }];
  const items = roomActions(mine, me, { groups, svcOn: true, beside: true, newWindow: true });
  assert.deepEqual(shape(items), [
    'favorite', 'mute', 'readAll', '|',
    '#chat.roomMenu.addToGroup', 'group:g1', 'groupNew', '|',
    'info', 'files', 'members', 'beside', 'newWindow', '|',
    'invite', 'botSetup', 'svcBots', 'roomSettings', '|',
    'archive', 'leave',
  ]);
  const by = Object.fromEntries(items.filter((x) => x.id).map((x) => [x.id, x]));
  assert.deepEqual([by.info.icon, by.info.keys, by.info.params.kind], ['Info', '⌘I', 'channel']);
  assert.deepEqual([by.newWindow.icon, by.newWindow.label], ['Out', 'chat.roomMenu.newWindow']);
  assert.equal(by['group:g1'].check, true);
  assert.equal(by.leave.danger, true);
  assert.ok(!by.archive.danger, '보관은 빨강 아님');
});

test('권한 규칙은 예전 그대로: 보관 = canArchiveRoom, 나가기·삭제 = roomExitAction', () => {
  assert.ok(!shape(roomActions(channel, me)).includes('archive'), '보관 권한 없음');
  assert.deepEqual(shape(roomActions({ ...mine, memberCount: 1 }, me)).slice(-2), ['archive', 'deleteRoom'], '혼자 남으면 삭제');
  assert.deepEqual(shape(roomActions({ ...mine, archived: true, unread: 0 }, me)).slice(-2), ['unarchive', 'leave']);
  const notJoined = shape(roomActions({ id: 30, joined: false, memberCount: 5 }, me, { svcOn: true, groups: [] }));
  assert.deepEqual(notJoined, ['favorite', '|', 'info'], '참여하지 않은 채널은 보기만');
});

test('DM: 내 역할·초대·채널 설정·보관 없이 다이렉트 메시지 나가기', () => {
  const items = shape(roomActions(dm, me, { svcOn: true }));
  assert.deepEqual(items, ['favorite', 'mute', 'readAll', '|', 'info', 'files', '|', 'botSetup', 'svcBots', '|', 'leaveDm']);
  assert.equal(roomActions(dm, me).find((x) => x.id === 'info').params.kind, 'dm');
});

test('안 읽은 것이 없으면 모두 읽음은 흐리게 + 까닭, 즐겨찾기·알림은 상태에 따라 글·아이콘', () => {
  const read = roomActions({ ...channel, unread: 0 }, me).find((x) => x.id === 'readAll');
  assert.deepEqual([read.disabled, read.hint], [true, 'chat.roomMenu.noUnread']);
  const on = roomActions({ ...channel, favorite: true, muted: true }, me);
  assert.deepEqual([on[0].label, on[0].filled, on[1].label, on[1].icon], ['chat.roomMenu.unfavorite', true, 'chat.roomMenu.unmute', 'Bell']);
});

test('여는 곳에 따라 가르지 않음: 접힌 머리 단추만 맨 위 "이 화면" 묶음으로 더해져요', () => {
  const run = () => {};
  const row = roomActions(mine, me);
  const head = roomActions(mine, me, { where: 'header', folded: [{ label: '방 안 찾기', icon: null, hint: '⌘F', run }, null] });
  assert.deepEqual(shape(head).slice(0, 3), ['#chat.roomMenu.thisScreen', 'folded:0', '|']);
  assert.deepEqual(head.slice(3), row, '나머지는 목록 ⋯ 와 똑같음');
  assert.deepEqual((({ text, keys }) => [text, keys])(head[1]), ['방 안 찾기', '⌘F']);
  assert.equal(head[1].run, run);
});

test('폰: Mac 전용(옆에 나란히·새 창)과 단축키 글을 빼요', () => {
  assert.deepEqual(ROOM_MAC_ONLY, ['beside', 'newWindow']);
  const phone = roomActions(mine, me, { platform: 'phone', beside: true, newWindow: true, svcOn: true });
  for (const id of ROOM_MAC_ONLY) assert.ok(!shape(phone).includes(id), id);
  assert.equal(phone.find((x) => x.id === 'info').keys, undefined);
  assert.deepEqual(shape(phone).filter((x) => x !== '|'), shape(roomActions(mine, me, { svcOn: true })).filter((x) => x !== '|'));
});

test('서비스 봇: svcOn 이 없으면 계정 features.serviceBots 를 봐요', () => {
  assert.ok(shape(roomActions(channel, { id: 1, features: { serviceBots: true } })).includes('svcBots'));
  assert.ok(!shape(roomActions(channel, { id: 1, features: {} })).includes('svcBots'));
});

test('구분선 정리', () => {
  assert.deepEqual(shape(tidySeps([{ sep: true }, { id: 'a' }, { sep: true }, { sep: true }, { id: 'b' }, { sep: true }])), ['a', '|', 'b']);
});

test('사전: 새 글 두 개(ko/en)', () => {
  const ko = createI18n('ko');
  const en = createI18n('en');
  assert.equal(ko.t('chat.roomMenu.newWindow'), '새 창에서 열기');
  assert.equal(en.t('chat.roomMenu.newWindow'), 'Open in new window');
  assert.equal(ko.t('chat.roomMenu.thisScreen'), '이 화면');
  assert.equal(en.t('chat.roomMenu.thisScreen'), 'This screen');
});

test('RoomMenu 는 목록을 그리기만: header 로 가르지 않고, 새 창은 onNewWindow, 나머지는 onAction', () => {
  const src = readFileSync(new URL('../src/components/RoomMenu.jsx', import.meta.url), 'utf8');
  assert.match(src, /roomActions\(info, user, \{ platform: 'mac', groups, beside, newWindow: typeof onNewWindow === 'function', folded \}\)/);
  assert.match(src, /if \(x\.id === 'newWindow'\) return onNewWindow\(info\.id\);/);
  assert.match(src, /return onAction\(info\.id, x\.id\);/);
  assert.ok(!/header &&/.test(src), 'header 로 항목을 가르지 않음');
});
