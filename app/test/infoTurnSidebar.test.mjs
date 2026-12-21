// 내 차례·채널 정보·사이드바·대화상자 여백: 확인용 앱에서 재현한 결함을 다시 들이지 않게 지킵니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { turnLists } from '../src/lib/myTurn.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.jsx');

test('단추 줄 없는 대화상자는 본문 아래 여백을 위와 맞춤(마지막 줄이 가장자리에 붙지 않게)', () => {
  assert.match(read('src/styles.css'), /\.modal-body:last-child \{ padding-bottom: 24px; \}/);
});

test('내 차례 둘째 줄: 종류와 설명을 · 로 나누고 셋째 줄과 같은 간격', () => {
  const css = read('src/styles.css');
  assert.match(css, /\.turn-sub \{ display: flex; flex-wrap: wrap; gap: 2px 4px;/);
  assert.match(css, /\.turn-sub > span \+ span::before \{ content: '·'; margin-right: 4px; font-weight: 400; \}/);
});

test('북마크가 없을 때 넣는 방법을 알려 줌', () => {
  assert.match(read('src/dialogs/BookmarksDialog.jsx'), /북마크가 없어요[\s\S]*메시지에 마우스를 올리고 ⋯ 더 보기에서 ‘북마크’를 누르면 여기에 모여요\./);
});

test('대화 정보로 옮긴 요청은 패널이 내려갈 때 비움(다시 열 때마다 접은 구역이 펼쳐지지 않게)', () => {
  const info = read('src/components/InfoPanel.jsx');
  assert.match(info, /usedFocus\.current = focus\.nonce;/);
  assert.match(info, /useEffect\(\(\) => \(\) => \{ if \(usedFocus\.current != null\) usedFocusDone\.current\?\.\(usedFocus\.current\); \}, \[\]\);/);
  assert.match(app, /onFocusUsed=\{\(n\) => setInfoFocus\(\(f\) => \(f\?\.nonce === n \? null : f\)\)\}/);
  assert.match(info, /summary=\{data && !data\.failed && \(open \|\| data\.version === version\) \? shelfSummary\(all, !!data\.filling\) : ''\}/);
});

test('다른 방에서 안 읽은 글이 지워지거나 고쳐지면(또는 미리보기 글이면) 방 목록을 다시 셈', async () => {
  assert.match(app, /if \(updateNeedsList\(row, data\) && \(roomId !== currentRef\.current \|\| row\.last\?\.id === data\.id\)\) refreshRooms\(\[roomId\]\);/); // 그 방만 다시 물음(쪽으로 받는 중이면 ids=, 설계 H4c)
  // 안 읽은 글이 있는 다른 방, 또는 미리보기가 바로 그 글인 방(보고 있는 방 포함)만
  const { updateNeedsList } = await import('../src/lib/roomListEvents.js');
  assert.equal(updateNeedsList({ unread: 2, last: { id: 1 } }, { id: 9 }), true);
  assert.equal(updateNeedsList({ unread: 0, last: { id: 9 } }, { id: 9 }), true);
  assert.equal(updateNeedsList({ unread: 0, last: { id: 1 } }, { id: 9 }), false);
});

test('키보드 방 이동은 사이드바에 보이는 순서(고정·정렬)를 따르고, 보이지 않는 다이렉트 메시지로는 뒤로 가지 않음', () => {
  assert.match(app, /const listed = freezeOrder\(sp \? roomsRef\.current\.filter\(\(r\) => visibleInSpace\(r, sp\)\) : roomsRef\.current, nav\.frozen\);/);
  // 지금 목록(홈·채널·다이렉트 메시지)과 그 목록의 묶음(최근에 본 것·고른 그룹)도 넘겨 sidebarOrder 가 화면과 같은 순서를 계산해요.
  assert.match(read('src/components/Sidebar.jsx'), /if \(navRef\) navRef\.current = \{ frozen: frozen \|\| \(sort === 'recent' \? null : sorted\.map\(\(r\) => r\.id\)\), key: '', list, recent, groups: chatGroups, groupSel, secFold: \{ fav: !!secFold\[`\$\{list\}:fav`\], ch: !!secFold\[`\$\{list\}:ch`\], dm: !!secFold\[`\$\{list\}:dm`\] \} \};/);
  assert.match(app, /const order = sidebarOrder\(shown, \{ space: sp, spaces: spacesRef\.current, folded, list: nav\.list, recent: nav\.recent, groups: nav\.groups, groupSel: nav\.groupSel, secFold: nav\.secFold \}\);/);
  assert.match(app, /const known = \(x\) => x != null && roomsRef\.current\.some\(\(r\) => r\.id === x && dmShown\(r\)\);/);
});

test('지금 방이 바뀌면 사이드바 줄이 보이게 스크롤, 공간을 바꿔도 지금 열린 방 정보로 판단', () => {
  // 지금 방 줄(aria-current, 즐겨찾는 그룹 줄은 제외)이 보이게 목록 안에서 세로로만 옮김(scrollIntoView 는 펼쳐지는 칸을 옆으로 밂)
  const side = read('src/components/Sidebar.jsx');
  assert.match(side, /list\?\.querySelector\('\.room-row\[aria-current="page"\]'\)/);
  assert.match(side, /if \(at\.top < box\.top\) list\.scrollTop \+= at\.top - box\.top;\n\s+else if \(at\.bottom > box\.bottom\) list\.scrollTop \+= at\.bottom - box\.bottom;/);
  assert.doesNotMatch(side, /\.scrollIntoView\(/);
  assert.match(app, /\|\| \(archivedRef\.current \|\| \[\]\)\.find\(\(r\) => r\.id === currentRef\.current\) \|\| open;/);
});

test('다이렉트 메시지를 만드는 사이 다른 방으로 옮겼으면 끌고 가지 않고, 다른 방을 열면 앞서 걸어 둔 할 일을 버림', () => {
  assert.match(app, /if \(currentRef\.current !== from && currentRef\.current !== s\.room\.id\) \{ const who = s\.room\.dm\?\.name \|\| ''; return notify\(tNow\(who \? 'nav\.app\.dmMadeWith' : 'nav\.app\.dmMade', \{ who \}\), s\.room\.id\); \}/);
  assert.match(app, /if \(pendingAction\.current && pendingAction\.current\.roomId !== id\) pendingAction\.current = null;/);
});

test('기다리는 넘길 차례는 그 시각에 내 차례를 다시 읽음', () => {
  assert.match(app, /const times = \(turn\?\.advances \|\| \[\]\)\.filter\(\(a\) => a\.pending && a\.until\)/);
  assert.match(app, /const wait = due > 0 \? due \+ 1500 : 30e3;/);
});

test('확인할 AI 제안 줄에도 공간 이름(방 목록에 없으면 공간 목록에서)', () => {
  const r = turnLists({ stages: [] }, { 7: { plans: 1 } }, [{ id: 7, title: '방', spaceId: 3, joined: true }], [{ id: 3, name: '팀 공간' }]);
  assert.equal(r.mine[0].spaceName, '팀 공간');
});
