// 홈 대시보드(막대의 홈, 2026-12-03): 섹션마다의 줄 규칙(src/lib/homeBoard.js)과 App 이 홈에서 둘째 칸 목록 대신 대시보드를 그리는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOARD_MAX, BOARD_SHOWN, boardAgents, boardRecent, boardUnread, roomPreview, roomWhen } from '../src/lib/homeBoard.js';

const at = (d) => `2026-12-0${d}T01:00:00Z`;
const ROOMS = [
  { id: 1, title: '배포', joined: true, unread: 2, last: { body: '올렸어요', authorName: '김', createdAt: at(1) } },
  { id: 2, title: '디자인', joined: true, unread: 0, last: { body: '좋아요', authorName: '박', createdAt: at(3) } },
  { id: 3, title: '조용한', joined: true, unread: 4, muted: true, last: { body: '쉿', createdAt: at(4) } },
  { id: 4, title: '판정', joined: true, unread: 0, openRequests: 1, activeAt: at(2) },
  { id: 5, title: '보관', joined: true, archived: true, unread: 9, last: { createdAt: at(9) } },
  { id: 6, title: '안 들어감', joined: false, unread: 9, last: { createdAt: at(9) } },
  { id: 7, title: '이동료', joined: true, dm: { userId: 2 }, unread: 1, last: { body: '확인', createdAt: at(5) } },
  { id: 8, title: '최동료', joined: true, dm: { userId: 3 }, unread: 0, last: { body: '네', createdAt: at(6) } },
];

test('안 읽은 것: 채널·다이렉트 메시지를 섞어 최근 것부터, 알림을 끈 방·보관·참여하지 않은 방은 빼고 내 판정을 기다리는 방은 넣어요', () => {
  assert.deepEqual(boardUnread(ROOMS).map((r) => r.id), [7, 4, 1]);
  assert.deepEqual(boardUnread([]), []);
  assert.deepEqual(boardUnread(null), []);
});

test('채널·다이렉트 메시지: 그 종류에서 가장 최근 것부터 max 개(폰 5개·Mac 카드 20개, 안 읽은 것도 차례는 시각대로)', () => {
  assert.deepEqual(boardRecent(ROOMS, 'channel').map((r) => r.id), [3, 2, 4, 1]);
  assert.deepEqual(boardRecent(ROOMS, 'dm').map((r) => r.id), [8, 7]);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: 100 + i, title: `c${i}`, joined: true, activeAt: `2026-11-1${i}T00:00:00Z` }));
  assert.equal(BOARD_MAX, 5);
  assert.equal(BOARD_SHOWN, 20);
  assert.equal(boardRecent(many, 'channel', BOARD_SHOWN).length, 9);
  assert.deepEqual(boardRecent(many, 'channel').map((r) => r.id), [108, 107, 106, 105, 104]);
  assert.deepEqual(boardRecent(many, 'channel', 2).map((r) => r.id), [108, 107]);
  assert.equal(roomWhen({ activeAt: 'a', updatedAt: 'b' }), 'a');
});

test('줄의 마지막 글: 채널은 글쓴이를 앞에, 다이렉트 메시지는 내용만, 없으면 안내', () => {
  assert.equal(roomPreview(ROOMS[0]), '김: 올렸어요');
  assert.equal(roomPreview(ROOMS[6]), '확인');
  assert.equal(roomPreview({ title: 'x' }), '아직 메시지가 없어요.');
  assert.equal(roomPreview({ title: 'x', dm: {} }), '아직 메시지가 없어요.');
  assert.equal(roomPreview({ last: { body: '' }, title: 'x' }), '첨부');
});

test('에이전트: 손이 가야 할 것(답을 기다림·실패·새 답)을 먼저, 그다음 최근 작업으로 5개까지, 보관한 작업은 빼요', () => {
  const rows = [
    { key: 'a', at: 10 }, { key: 'b', at: 60 }, { key: 'c', at: 30, unreadReply: 'e1' }, { key: 'd', at: 50 },
    { key: 'e', at: 20 }, { key: 'f', at: 70, archived: true }, { key: 'g', at: 40 }, { key: 'h', at: 5 },
  ];
  const out = boardAgents(rows, { waiting: new Map([['a', 'approval']]), failed: { e: 'x' } });
  assert.deepEqual(out.map((x) => [x.row.key, x.need]), [['c', 'unread'], ['e', 'failed'], ['a', 'wait'], ['b', ''], ['d', '']]);
  assert.deepEqual(boardAgents(rows).map((x) => x.row.key), ['c', 'b', 'd', 'g', 'e'], '내 차례가 없으면 새 답이 온 작업 → 최근');
  assert.deepEqual(boardAgents(rows, { max: 2 }).map((x) => x.row.key), ['c', 'b']);
  assert.deepEqual(boardAgents([{ key: 'p', at: 1, unread: true }]).map((x) => x.need), ['unread'], '폰 작업 줄(unread)도 같은 규칙');
  assert.deepEqual(boardAgents(null), []);
});

test('App: 홈이면 둘째 칸 목록 대신 오른쪽 전체에 대시보드를 그리고, 책상은 숨긴 채 남겨요(탭 유지). 홈에서 연 것은 그 목록으로 옮겨 보여요', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const boardOn = list === 'home' && !config\.windowRoomId;/);
  assert.match(app, /list !== 'agent' && list !== 'svcbot' && !boardOn && <ErrorBoundary where="sidebar"/);
  assert.match(app, /\{boardOn && <ErrorBoundary where="home-board"[^]*<HomeBoard /);
  assert.match(app, /\$\{boardOn \? ' home-view' : ''\}/);
  // 방을 열면 채널·다이렉트 메시지 목록으로, 에이전트 작업을 열면 에이전트 목록으로(검색·알림·단축키로 연 때도)
  assert.match(app, /boardLeave\.current\?\.\(row\?\.dm \? 'dm' : 'channel'\);\n\s+setCurrentId\(id\);/);
  assert.match(app, /const goHome = useCallback\(\(\) => \{\n\s+if \(config\.windowRoomId\) return;\n\s+boardLeave\.current\?\.\('agent'\);/);
  const css = readFileSync(new URL('../src/homeBoard.css', import.meta.url), 'utf8');
  assert.match(css, /\.app\.home-view > :is\(\.chat-desk, \.home-workarea, \.work-divider, \.list-slot\) \{ display: none !important; \}/, '책상은 숨기기만(그려 둔 채), 접기 단추는 남김');
  assert.doesNotMatch(css, /home-view > \.rail/, '막대는 목록을 접은 모습 그대로(shell.css 의 규칙을 따름)');
  assert.match(css, /\.board-quad \.board-list, \.board-quad \.board-empty \{ height: calc\(56px \* 6\.5\); flex: none; \}/, '카드는 같은 높이, 줄은 카드 안에서 스크롤');
  // 홈에는 둘째 칸이 없어 접기 단추는 '목록 펼치기'이고, 누르면 마지막으로 본 목록을 펼쳐요
  assert.match(app, /const listOpenNow = boardOn \? false :/);
  assert.match(app, /const toggleList = \(\) => \{ if \(boardOn\) showList\(lastListRef\.current\);/);
  assert.match(css, /repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.board-quad \.board-list, \.board-quad \.board-empty \{ height: calc\(56px \* 6\.5\); flex: none; \}/, '카드는 같은 높이, 줄은 카드 안에서 스크롤');
  assert.match(css, /@container board \(max-width: 1119\.9px\) \{\n\s+\.board-quad \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /@container board \(max-width: 879\.9px\) \{\n\s+\.board-quad \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});

test('안 읽은 것 [모두 보기]: 알림 목록이 아니라 그 자리에서 안 읽은 방을 모두 펼치고(폰 홈의 안 읽은 것 화면과 같은 boardUnread), 보이는 것보다 많을 때만', () => {
  const board = readFileSync(new URL('../src/components/HomeBoard.jsx', import.meta.url), 'utf8');
  const sec = board.slice(board.indexOf('<BoardSection id="unread"'), board.indexOf('<BoardSection id="channel"'));
  assert.doesNotMatch(sec, /onList\('alerts'\)/);
  assert.match(sec, /link=\{unread\.length > BOARD_SHOWN \? \(allUnread \? '접기' : '모두 보기'\) : ''\} onLink=\{\(\) => setAllUnread\(\(v\) => !v\)\}/);
  assert.match(sec, /roomBody\(allUnread \? unread : unread\.slice\(0, BOARD_SHOWN\), '안 읽은 것이 없어요\.'\)/);
  const phone = readFileSync(new URL('../../mobile/src/ui/Home.jsx', import.meta.url), 'utf8');
  assert.match(phone, /const unread = boardUnread\(roomsInSpace\(c\.rooms, c\.space\)\);/);
  assert.match(phone, /link=\{unread\.length > BOARD_MAX \? '더 보기' : ''\}/);
});
