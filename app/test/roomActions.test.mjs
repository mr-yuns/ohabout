// 방 동작 목록 하나(U-005, ACTION-MAP §2): 항목·순서·글·권한은 한 곳, 여는 곳(줄 ⋯·우클릭·폰 줄 시트 = 'row', 방 머리 ⋯·폰 머리 시트 = 'header')마다
// 그곳에서 달리 닿을 수 없는 항목만 보여요(r2 메뉴 다듬기).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROOM_MAC_ONLY, ROOM_SURFACES, roomActions, tidySeps } from '../src/lib/roomActions.js';
import { createI18n } from '../core/i18n/index.mjs';

const me = { id: 1 };
const admin = { id: 9, isAdmin: true };
const shape = (items) => items.map((x) => (x.sep ? '|' : x.title ? `#${x.title}` : x.id));
const channel = { id: 10, title: '배포', kind: 'channel', joined: true, unread: 3, memberCount: 4, createdBy: 2, canArchive: false };
const mine = { ...channel, id: 11, createdBy: 1, canArchive: true };
const dm = { id: 20, title: '이동료', joined: true, unread: 0, memberCount: 2, dm: { userId: 7, name: '이동료' } };
const GONE = ['info', 'files', 'members', 'botSetup', 'groupNew'];

test('채널 줄(⋯·우클릭): 즐겨찾기 · 알림 · 모두 읽음 | 옆에·새 창 | 사람 초대 | 보관 · 나가기 — 정보·파일·역할·봇·설정·그룹 없음', () => {
  const items = roomActions(mine, me, { svcOn: true, beside: true, newWindow: true });
  assert.deepEqual(shape(items), ['favorite', 'mute', 'readAll', '|', 'beside', 'newWindow', '|', 'invite', '|', 'archive', 'leave']);
  for (const id of [...GONE, 'svcBots', 'roomSettings']) assert.ok(!shape(items).includes(id), id);
  assert.ok(!items.some((x) => x.title || String(x.id).startsWith('group:')), '그룹에 넣기 묶음 없음');
  const by = Object.fromEntries(items.filter((x) => x.id).map((x) => [x.id, x]));
  assert.deepEqual([by.newWindow.icon, by.newWindow.label], ['Out', 'chat.roomMenu.newWindow']);
  assert.equal(by.leave.danger, true);
  assert.ok(!by.archive.danger, '보관은 빨강 아님');
  // 관리자 줄(보관 권한)도 같은 모양
  assert.deepEqual(shape(roomActions({ ...channel, canArchive: undefined }, admin, { svcOn: true, newWindow: true })), ['favorite', 'mute', 'readAll', '|', 'newWindow', '|', 'invite', '|', 'archive', 'leave']);
});

test('채널 머리 ⋯: 즐겨찾기 · 알림 | 사람 초대 · 서비스 봇 · 채널 설정 | 보관 · 나가기 — 모두 읽음·정보·파일·역할·새 창·내 봇 없음', () => {
  const items = roomActions(mine, me, { surface: 'header', svcOn: true, beside: true, newWindow: true });
  assert.deepEqual(shape(items), ['favorite', 'mute', '|', 'invite', 'svcBots', 'roomSettings', '|', 'archive', 'leave']);
  for (const id of [...GONE, 'readAll', 'beside', 'newWindow']) assert.ok(!shape(items).includes(id), id);
  assert.deepEqual(shape(roomActions(channel, me, { surface: 'header' })), ['favorite', 'mute', '|', 'invite', 'roomSettings', '|', 'leave'], '서비스 봇을 끈 계정·보관 권한 없음');
});

test('DM: 줄 = 즐겨찾기 · 알림 · 모두 읽음 | 새 창 | 나가기, 머리 = 즐겨찾기 · 알림 | 서비스 봇 | 나가기', () => {
  assert.deepEqual(shape(roomActions(dm, me, { svcOn: true, newWindow: true })), ['favorite', 'mute', 'readAll', '|', 'newWindow', '|', 'leaveDm']);
  assert.deepEqual(shape(roomActions(dm, me, { surface: 'header', svcOn: true, newWindow: true })), ['favorite', 'mute', '|', 'svcBots', '|', 'leaveDm']);
});

test('권한 규칙은 예전 그대로: 보관 = canArchiveRoom, 나가기·삭제 = roomExitAction', () => {
  for (const surface of ['row', 'header']) {
    assert.ok(!shape(roomActions(channel, me, { surface })).includes('archive'), '보관 권한 없음');
    assert.deepEqual(shape(roomActions({ ...mine, memberCount: 1 }, me, { surface })).slice(-2), ['archive', 'deleteRoom'], '혼자 남으면 삭제');
    assert.deepEqual(shape(roomActions({ ...mine, archived: true, unread: 0 }, me, { surface, svcOn: true })).slice(-2), ['unarchive', 'leave']);
    assert.ok(!shape(roomActions({ ...mine, archived: true }, me, { surface, svcOn: true })).some((id) => ['invite', 'svcBots', 'roomSettings'].includes(id)), '보관한 채널은 초대·봇·설정 없음');
  }
  assert.deepEqual(shape(roomActions({ id: 30, joined: false, memberCount: 5 }, me, { svcOn: true })), ['favorite'], '참여하지 않은 채널은 즐겨찾기만');
});

test('안 읽은 것이 없으면 모두 읽음은 흐리게 + 까닭, 즐겨찾기·알림은 상태에 따라 글·아이콘', () => {
  const read = roomActions({ ...channel, unread: 0 }, me).find((x) => x.id === 'readAll');
  assert.deepEqual([read.disabled, read.hint], [true, 'chat.roomMenu.noUnread']);
  const on = roomActions({ ...channel, favorite: true, muted: true }, me);
  assert.deepEqual([on[0].label, on[0].filled, on[1].label, on[1].icon], ['chat.roomMenu.unfavorite', true, 'chat.roomMenu.unmute', 'Bell']);
});

test('접힌 머리 단추는 머리 ⋯ 맨 위 "이 화면" 묶음에만', () => {
  const run = () => {};
  const folded = [{ label: '방 안 찾기', icon: null, hint: '⌘F', run }, null];
  const head = roomActions(mine, me, { surface: 'header', folded });
  assert.deepEqual(shape(head).slice(0, 3), ['#chat.roomMenu.thisScreen', 'folded:0', '|']);
  assert.deepEqual(head.slice(3), roomActions(mine, me, { surface: 'header' }));
  assert.deepEqual((({ text, keys }) => [text, keys])(head[1]), ['방 안 찾기', '⌘F']);
  assert.equal(head[1].run, run);
  assert.deepEqual(roomActions(mine, me, { folded }), roomActions(mine, me), '줄 메뉴에는 접힌 단추 없음');
});

test('폰: Mac 전용(옆에 나란히·새 창)만 빼고 같은 목록', () => {
  assert.deepEqual(ROOM_MAC_ONLY, ['beside', 'newWindow']);
  for (const surface of Object.keys(ROOM_SURFACES)) {
    const phone = roomActions(mine, me, { surface, platform: 'phone', beside: true, newWindow: true, svcOn: true });
    for (const id of ROOM_MAC_ONLY) assert.ok(!shape(phone).includes(id), id);
    assert.deepEqual(shape(phone), shape(roomActions(mine, me, { surface, svcOn: true })));
  }
});

test('서비스 봇: svcOn 이 없으면 계정 features.serviceBots 를 봐요(머리 ⋯)', () => {
  assert.ok(shape(roomActions(channel, { id: 1, features: { serviceBots: true } }, { surface: 'header' })).includes('svcBots'));
  assert.ok(!shape(roomActions(channel, { id: 1, features: {} }, { surface: 'header' })).includes('svcBots'));
});

test('구분선 정리', () => {
  assert.deepEqual(shape(tidySeps([{ sep: true }, { id: 'a' }, { sep: true }, { sep: true }, { id: 'b' }, { sep: true }])), ['a', '|', 'b']);
});

test('사전: 쓰는 글은 있고, 뺀 항목의 글은 없어요(ko/en)', () => {
  const ko = createI18n('ko');
  const en = createI18n('en');
  assert.equal(ko.t('chat.roomMenu.newWindow'), '새 창에서 열기');
  assert.equal(en.t('chat.roomMenu.newWindow'), 'Open in new window');
  assert.equal(ko.t('chat.roomMenu.thisScreen'), '이 화면');
  assert.equal(en.t('chat.roomMenu.thisScreen'), 'This screen');
  for (const lang of ['ko', 'en']) {
    const src = readFileSync(new URL(`../core/i18n/${lang}/chat.mjs`, import.meta.url), 'utf8');
    const block = src.slice(src.indexOf('  roomMenu: {'), src.indexOf('  },', src.indexOf('  roomMenu: {')));
    for (const k of ['addToGroup', 'newGroup', 'files', 'myRole', 'botSetup', 'info']) assert.doesNotMatch(block, new RegExp(`\\n    ${k}:`), `${lang} ${k}`);
  }
});

test('RoomMenu 는 여는 곳(surface)을 넘기고 그리기만: 줄은 기본, 머리는 header, 새 창은 onNewWindow, 나머지는 onAction', () => {
  const src = readFileSync(new URL('../src/components/RoomMenu.jsx', import.meta.url), 'utf8');
  assert.match(src, /roomActions\(info, user, \{ surface, platform: 'mac', beside, newWindow: typeof onNewWindow === 'function', folded \}\)/);
  assert.match(src, /if \(x\.id === 'newWindow'\) return onNewWindow\(info\.id\);/);
  assert.match(src, /return onAction\(info\.id, x\.id\);/);
  const room = readFileSync(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
  assert.match(room, /<RoomMenu anchor=\{menu\} info=\{info\} user=\{user\} surface="header" align="right"/);
  assert.doesNotMatch(room, /onPopout/, '머리에는 새 창이 없어요(목록 줄에서)');
  const side = readFileSync(new URL('../src/components/Sidebar.jsx', import.meta.url), 'utf8');
  assert.match(side, /<RoomMenu anchor=\{menu\} info=\{r\} user=\{user\} beside=/);
});

test('⌘I 는 메뉴 항목이 없어도 채널 정보를 열고 닫아요', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /else if \(cmd === 'sessionInfo' && snapRef\.current && mainViewRef\.current === 'chat' && !coversDesks\(listRef\.current\)\) openSide\(rightRef\.current\.open && !rightRef\.current\.ai \? null : 'info'\);/);
});
