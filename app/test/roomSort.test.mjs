// 대화 목록의 정렬과 "모두 읽음으로 표시"(lib/roomSort.js, Sidebar.jsx, App.jsx)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROOM_SORTS, readAllNote, readAllTargets, readRoomSort, sortRooms, writeRoomSort } from '../src/lib/roomSort.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const rooms = [
  { id: 3, title: '배포 준비', joined: true, unread: 2, activeAt: '2026-12-01T09:00' },
  { id: 1, title: '점심방', joined: true, unread: 0, activeAt: '2026-12-01T08:00' },
  { id: 7, title: '', dm: { name: '동료' }, joined: true, unread: 1, activeAt: '2026-11-30T08:00' },
  { id: 5, title: '디자인 2', joined: true, unread: 0 },
  { id: 4, title: '디자인 10', joined: true, unread: 0 },
];

test('정렬: 최근순은 받은 순서(서버·App 의 최근 활동순) 그대로, 이름순은 가나다·숫자 순(다이렉트 메시지는 상대 이름)', () => {
  assert.deepEqual(ROOM_SORTS.map((o) => o.value), ['recent', 'name']);
  assert.deepEqual(sortRooms(rooms, 'recent').map((r) => r.id), [3, 1, 7, 5, 4]);
  assert.deepEqual(sortRooms(rooms, 'name').map((r) => r.id), [7, 5, 4, 3, 1]);
  assert.notEqual(sortRooms(rooms, 'recent'), rooms); // 새 배열
  assert.deepEqual(sortRooms(null), []);
});

test('정렬 기억: 에이전트 목록처럼 이 실행 동안 화면에만, 모르는 값은 받지 않음', () => {
  assert.equal(readRoomSort(), 'recent');
  writeRoomSort('name');
  assert.equal(readRoomSort(), 'name');
  writeRoomSort('weird');
  assert.equal(readRoomSort(), 'name');
  writeRoomSort('recent');
});

test('모두 읽음 범위: 보이는 대화(워크스페이스·즐겨찾는 그룹) 가운데 참여했고 안 읽은 것만(보관한 대화·참여하지 않은 즐겨찾기 빼고)', () => {
  assert.deepEqual(readAllTargets(rooms), [3, 7]);
  assert.deepEqual(readAllTargets([{ id: 9, joined: false, unread: 3 }, { id: 8, joined: true, archived: true, unread: 3 }]), []);
  assert.deepEqual(readAllTargets(undefined), []);
});

test('모두 읽음 알림: 수와 실패한 수', () => {
  assert.equal(readAllNote(3), '채널·다이렉트 메시지 3개를 읽음으로 표시했어요.');
  assert.equal(readAllNote(2, 1), '채널·다이렉트 메시지 2개를 읽음으로 표시했어요. 1개는 하지 못했어요.');
  assert.equal(readAllNote(0, 2), '채널·다이렉트 메시지 2개를 읽음으로 표시하지 못했어요.');
  // 고른 줄의 종류로 이름: 모두 채널 · 모두 다이렉트 메시지 · 섞임
  assert.equal(readAllNote(2, 0, [{ id: 1 }, { id: 2 }]), '채널 2개를 읽음으로 표시했어요.');
  assert.equal(readAllNote(1, 0, [{ id: 3, dm: { name: '이동료' } }]), '다이렉트 메시지 1개를 읽음으로 표시했어요.');
  assert.equal(readAllNote(2, 0, [{ id: 1 }, { id: 3, dm: { name: '이동료' } }]), '채널·다이렉트 메시지 2개를 읽음으로 표시했어요.');
});

test('대화 목록 머리: 정렬과 보기 메뉴(같은 Select 부품) 아래에 모두 읽음, 보이는 범위로 계산하고 방 메뉴와 같은 읽음 길을 씀', () => {
  const side = read('src/components/Sidebar.jsx');
  assert.match(side, /const sorted = sortRooms\(roomList, sort\);\n  const rooms = freezeOrder\(sorted, frozen\);/);
  // 보이는 범위: 홈은 안 읽은 것 묶음, 채널·다이렉트 메시지는 그 종류(고른 그룹이 있으면 그 그룹)
  assert.match(side, /const unreadIds = readAllTargets\(list === 'home' \? home\.unread : groupSel \? inGroupRooms : ofKind\);/);
  assert.match(side, /disabled=\{!unreadIds\.length\} hint=\{unreadIds\.length \? undefined : '안 읽은 것이 없어요'\}/);
  assert.match(side, /navRef\.current = \{ frozen: frozen \|\| \(sort === 'recent' \? null : sorted\.map\(\(r\) => r\.id\)\), key: '', list,/);
  // 에이전트 목록의 정렬 고르기와 같은 부품(Select): 좁은 자리라 trigger 로 아이콘 단추, footer 로 '모두 읽음으로 표시'
  const ui = read('src/ui.jsx');
  assert.match(ui, /\{trigger \? trigger\(\{ expanded: !!anchor, toggle: \(el\) => \(anchor \? setAnchor\(null\) : open\(el\)\) \}\) : <button type="button" id=\{id\} className=\{`select/);
  assert.match(ui, /\{footer && <><div className="menu-sep" role="separator" \/>\{footer\(\(\) => setAnchor\(null\)\)\}<\/>\}/);
  // 에이전트 목록도 같은 자리·같은 단추(머리의 정렬과 보기, 공통 머리 ListHead)
  assert.match(read('src/components/Home.jsx'), /<Select value=\{historyView\} aria-label="정렬과 보기" menuWidth=\{280\}\n\s+trigger=\{\(\{ expanded, toggle \}\) => <IconButton label="정렬과 보기"[^\n]*<Icon\.Sort2 size=\{15\} \/>/);
  const app = read('src/App.jsx');
  assert.match(app, /if \(type === 'readAll'\) return void await readRoomAll\(id\);/);
  assert.match(app, /const results = await Promise\.allSettled\(ids\.map\(\(id\) => readRoomAll\(id\)\)\);/);
  assert.match(app, /onReadAll=\{readRoomsAll\}/);
  // ⌘N(새 그룹 대화)는 메뉴·묶음 머리 + 에 그대로
  assert.match(read('electron/main.mjs'), /\{ label: '새 채널', accelerator: 'CmdOrCtrl\+N', click: \(\) => send\('menu:command', 'newRoom'\) \},\n\s+\{ label: '새 다이렉트 메시지', click: \(\) => send\('menu:command', 'newDm'\) \}/);
});
