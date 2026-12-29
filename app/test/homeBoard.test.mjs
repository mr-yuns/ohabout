// 홈 대시보드(막대의 홈, 2026-12-03): 섹션마다의 줄 규칙(src/lib/homeBoard.js)과 App 이 홈에서 둘째 칸 목록 대신 대시보드를 그리는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOARD_MAX, BOARD_SHOWN, boardAgents, boardDate, boardRecent, boardStats, doneRows, boardUnread, HOME_ORDER, roomMentions, roomNeedsLook, roomPreview, roomWhen } from '../src/lib/homeBoard.js';
import { readKoSource } from './koSource.mjs';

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

test('안 읽은 것: 채널·다이렉트 메시지를 섞어 최근 것부터, 알림을 끈 방·보관·참여하지 않은 방은 빼요(질문만 남은 방은 "나에게 온 질문" 카드가 세요)', () => {
  // 4번은 안 읽은 글 없이 내 판정만 기다리는 방: "안 읽은 메시지 0" 옆에 줄이 보이지 않게 빼고(2026-12-23 확정 시안 01), 줄의 판정 표시 규칙은 그대로
  assert.deepEqual(boardUnread(ROOMS).map((r) => r.id), [7, 1]);
  assert.equal(roomNeedsLook(ROOMS[3]), true);
  assert.deepEqual(boardUnread([]), []);
  assert.deepEqual(boardUnread(null), []);
});

test('채널·다이렉트 메시지: 그 종류에서 가장 최근 것부터 max 개(폰·Mac 모두 5개, 나머지는 [모두 보기], 안 읽은 것도 차례는 시각대로)', () => {
  assert.deepEqual(boardRecent(ROOMS, 'channel').map((r) => r.id), [3, 2, 4, 1]);
  assert.deepEqual(boardRecent(ROOMS, 'dm').map((r) => r.id), [8, 7]);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: 100 + i, title: `c${i}`, joined: true, activeAt: `2026-11-1${i}T00:00:00Z` }));
  assert.equal(BOARD_MAX, 5);
  assert.equal(BOARD_SHOWN, 5);
  assert.equal(boardRecent(many, 'channel', BOARD_SHOWN).length, 5);
  assert.equal(boardRecent(many, 'channel', Infinity).length, 9);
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
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const boardOn = list === 'home' && !config\.windowRoomId;/);
  assert.match(app, /list !== 'agent' && list !== 'svcbot' && !boardOn && <ErrorBoundary where="sidebar"/);
  assert.match(app, /\{boardOn && <ErrorBoundary where="home-board"[^]*<HomeBoard /);
  assert.match(app, /\$\{boardOn \? ' home-view' : ''\}/);
  // 방을 열면 채널·다이렉트 메시지 목록으로, 에이전트 작업을 열면 에이전트 목록으로(검색·알림·단축키로 연 때도)
  assert.match(app, /boardLeave\.current\?\.\(row\?\.dm \? 'dm' : 'channel'\);\n\s+setCurrentId\(id(, tab)?\);/);
  assert.match(app, /const goHome = useCallback\(\(\) => \{\n\s+if \(config\.windowRoomId\) return;\n\s+boardLeave\.current\?\.\('agent'\);/);
  const css = readKoSource(new URL('../src/homeBoard.css', import.meta.url), 'utf8');
  assert.match(css, /\.app\.home-view > :is\(\.chat-desk, \.home-workarea, \.work-divider, \.list-slot\) \{ display: none !important; \}/, '책상은 숨기기만(그려 둔 채), 접기 단추는 남김');
  assert.doesNotMatch(css, /home-view > \.rail/, '막대는 목록을 접은 모습 그대로(shell.css 의 규칙을 따름)');
  assert.match(css.slice(css.lastIndexOf('.board-list {')), /^\.board-list \{ max-height: none; overflow: visible; \}/, '줄은 카드 안에서 따로 스크롤하지 않고 화면이 한 번에 스크롤(처음 5줄, 나머지는 [모두 보기])');
  // 홈에는 둘째 칸이 없어 접기 단추는 '목록 펼치기'이고, 누르면 마지막으로 본 목록을 펼쳐요
  assert.match(app, /const listOpenNow = boardOn \? false :/);
  assert.match(app, /const toggleList = \(\) => \{ if \(boardOn\) \{ showList\(lastListRef\.current\);/);
  assert.match(css, /repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.board-two \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/, '안 읽은 것|에이전트는 2열');
  assert.match(css, /@container board \(max-width: 759\.9px\) \{\n\s+\.board-stats \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}\n\s+\.board-two \{ grid-template-columns: minmax\(0, 1fr\); \}/, '좁으면 숫자 카드 2열·섹션 1열');
});

test('안 읽은 것 [모두 보기]: 알림 목록이 아니라 그 자리에서 안 읽은 방을 모두 펼치고, 보이는 것보다 많을 때만', () => {
  const board = readKoSource(new URL('../src/components/HomeBoard.jsx', import.meta.url), 'utf8');
  const sec = board.slice(board.indexOf('<BoardSection id="unread"'), board.indexOf('{svc}'));
  assert.doesNotMatch(sec, /onList\('alerts'\)/);
  assert.match(sec, /link=\{unread\.length > BOARD_SHOWN \? \(allUnread \? '접기' : '모두 보기'\) : ''\} linkFolds=\{allUnread\} onLink=\{\(\) => setAllUnread\(\(v\) => !v\)\}/);
  assert.match(sec, /roomBody\(allUnread \? unread : unread\.slice\(0, BOARD_SHOWN\), '안 읽은 것이 없어요\.'\)/);
});

test('나를 멘션한 메시지: 그 방을 안 읽은 것의 맨 앞에(알림을 끈 방도), 수는 안 읽은 메시지 카드의 보조 글에', () => {
  const rooms = [
    ...ROOMS.map((r) => (r.id === 1 ? { ...r, mentions: 2 } : r.id === 3 ? { ...r, mentions: 1 } : r)),
    { id: 9, title: '옛 서버', joined: true, unread: 1, last: { createdAt: at(8) } }, // mentions 를 모르는 서버: 0
    { id: 10, title: '안 들어간 방', joined: false, unread: 3, mentions: 3, last: { createdAt: at(8) } },
  ];
  assert.deepEqual(rooms.map(roomMentions), [2, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
  // 멘션한 방(알림을 끈 3번 포함)이 먼저, 그 안에서는 최근 것부터. 나머지는 예전 순서 그대로.
  assert.deepEqual(boardUnread(rooms).map((r) => r.id), [3, 1, 9, 7]);
  assert.equal(roomNeedsLook(rooms[2]), true);
  assert.equal(roomNeedsLook(ROOMS[2]), false, '멘션이 없는 알림 끈 방은 예전대로 빠짐');
  const stats = boardStats({ unread: boardUnread(rooms) });
  assert.equal(stats.mentions, 3);
  assert.equal(stats.msgs, 4, '안 읽은 메시지 수는 예전 규칙(알림을 켠 방만) 그대로');
  assert.equal(stats.unreadSub, '채널 3 · 다이렉트 1', '큰 수와 같은 것(안 읽은 메시지)을 세요. 멘션은 아래 줄의 @ 배지');
  assert.equal(boardStats({ unread: boardUnread(rooms).filter((r) => r.muted) }).unreadSub, '멘션 1', '알림을 끈 방의 멘션만 남으면 다 읽었다고 하지 않음');
  assert.equal(boardStats({ unread: boardUnread(ROOMS) }).mentions, 0);
  assert.equal(boardStats({ unread: boardUnread(ROOMS) }).msgs, 3);
  assert.equal(boardStats({ unread: boardUnread(ROOMS) }).unreadSub, '채널 2 · 다이렉트 1');
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  const board = read('src/components/HomeBoard.jsx');
  assert.match(board, /\{mentions > 0 && <span className="board-judge board-at" title=\{mentionText\}><Icon\.At size=\{12\} \/>/);
  // 폰은 목록의 그 방 줄에 같은 수(알림을 끈 방이어도)
  assert.match(read('../mobile/src/ui/Rooms.jsx'), /tail=\{r\.mentions > 0 \? <CountBadge n=\{r\.mentions\} max=\{9\} className="at" \/>/);
});

test('홈 숫자 카드: 실제 자료로 계산하고, 자료가 없으면 0 과 "없어요" 문구(비교 문구는 어제 자료가 있을 때만)', () => {
  const now = new Date(2026, 11, 5, 15, 45);
  assert.equal(boardDate(now), '12월 5일 토요일');
  const empty = boardStats({ now });
  assert.deepEqual([empty.waitN, empty.askN, empty.msgs, empty.doneN], [0, 0, 0, 0]);
  assert.equal(empty.waitSub, '기다리는 작업이 없어요.');
  assert.equal(empty.askSub, '받은 질문이 없어요.');
  assert.equal(empty.unreadSub, '모두 읽었어요.');
  assert.equal(empty.doneSub, '끝난 작업이 없어요.');
  const at = (d, h = 10) => new Date(2026, 11, d, h).getTime();
  const rows = [{ key: 'a', at: at(5) }, { key: 'b', at: at(5, 9) }, { key: 'c', at: at(5, 8) }, { key: 'w', at: at(5) }, { key: 'y', at: at(4) }, { key: 'x', at: at(3), archived: true }];
  const waiting = new Map([['w', 'approval']]);
  const rooms = [{ id: 1, unread: 3, joined: true }, { id: 2, unread: 2, dm: { userId: 2 }, joined: true }, { id: 3, unread: 9, muted: true, joined: true }];
  const stats = boardStats({ rows, waiting, terms: [{ key: 't' }], asks: [{ roomTitle: '배포 준비' }, { roomTitle: '주간 회의' }], unread: rooms, now });
  assert.equal(stats.waitN, 2);
  assert.equal(stats.waitSub, '승인 1개, 입력 1개');
  assert.equal(stats.askN, 2);
  assert.equal(stats.askSub, '배포 준비 외 1곳', '가장 먼저 답할 질문의 채널과 나머지 곳 수');
  assert.equal(boardStats({ asks: [{ roomTitle: '배포 준비' }, { roomTitle: '배포 준비' }], now }).askSub, '배포 준비', '같은 채널의 질문 둘은 한 곳');
  assert.equal(stats.msgs, 5, '알림을 끈 방은 빼요');
  assert.equal(stats.unreadSub, '채널 3 · 다이렉트 2', '더하면 큰 수');
  assert.equal(stats.doneN, 3, '기다리는 작업은 끝난 작업이 아니에요');
  assert.equal(stats.doneSub, '3개를 마쳤어요', '어제와의 비교 문구는 쓰지 않아요');
  assert.equal(boardStats({ rows: rows.map((r) => ({ ...r, name: `작업 ${r.key}` })), waiting, now }).doneSub, '작업 a', '이름을 알면 가장 최근에 끝난 작업의 이름');
  assert.equal(boardStats({ rows: [{ key: 'n', at: at(5), fresh: true }, { key: 'r', at: at(5) }], activity: { r: true }, now }).doneN, 0, '새 작업·일하는 중은 끝난 작업이 아니에요');
  // 카드를 누르면 여는 것(2026-12-23 확정 2번): 카드가 세는 것과 같은 목록, 가장 최근 것부터
  const keys = (o) => doneRows({ now, ...o }).map((r) => r.key);
  assert.deepEqual(keys({ rows: [rows[2], rows[1], rows[0], rows[3]], waiting }), ['a', 'b', 'c']);
  assert.deepEqual(keys({ rows: [rows[1], rows[0]], failed: { a: true } }), ['b'], '실패한 작업은 끝난 작업이 아니에요');
  assert.deepEqual(keys({ rows: [rows[3], rows[4]], waiting }), [], '오늘 끝난 것이 없으면 빈 목록');
  assert.deepEqual(keys({}), []);
});

test('내 메모의 때는 다른 목록과 같은 함수(shortWhen)로 적음(Mac·폰)', () => {
  for (const f of ['../src/components/HomeMemo.jsx', '../../mobile/src/ui/HomeMemo.jsx']) assert.match(readFileSync(new URL(f, import.meta.url), 'utf8'), /shortWhen\(/, f);
});

test('홈 섹션 차례: 안 읽은 메시지 > 에이전트 > 메모(2026-12-23 소유자 확정 1번). Mac 은 두 단(왼쪽 안 읽은 메시지·메모 | 오른쪽 에이전트), 좁으면 한 단으로 같은 차례, 서비스 봇 칸 없음(r3)', () => {
  assert.deepEqual(HOME_ORDER, ['unread', 'agent', 'memo'], '나를 기다리는 것이 먼저, 나만 보는 메모는 뒤');
  const mac = readKoSource(new URL('../src/components/HomeBoard.jsx', import.meta.url), 'utf8');
  // Mac 은 채널·다이렉트 메시지 전체 카드를 두지 않아요(왼쪽 목록이 맡음, U-014). 서비스 봇 칸은 없어요(r3)
  const at = (id) => mac.indexOf(id === 'memo' ? '{memo}' : `<BoardSection id="${id}"`);
  assert.doesNotMatch(mac, /\{svc\}|data-board="svcbot"|HomeSvc/);
  assert.ok(HOME_ORDER.every((id) => at(id) >= 0), 'Mac 에 섹션이 모두 있음');
  assert.equal(at('channel'), -1);
  assert.equal(at('dm'), -1);
  // 넓으면 두 단: 왼쪽 단(board-col) 안에 안 읽은 메시지·메모, 그다음 에이전트
  const cols = mac.indexOf('<div className="board-two board-cols"');
  const col = mac.indexOf('<div className="board-col">');
  assert.ok(cols > 0 && cols < col && col < at('unread') && at('unread') < at('memo') && at('memo') < at('agent'));
  assert.match(mac.slice(at('memo'), at('agent')), /^\{memo\}\s*<\/div>/, '메모가 왼쪽 단의 끝');
  const css = readKoSource(new URL('../src/homeBoard.css', import.meta.url), 'utf8');
  // 단마다 위에서부터 쌓아요(짧은 카드 아래가 비지 않게)
  assert.match(css.slice(css.lastIndexOf('.board-cols {')), /^\.board-cols \{ align-items: start; \}/);
  // 좁으면 한 단: 단 묶음을 풀고 HOME_ORDER 차례로
  const narrow = css.slice(css.lastIndexOf('.board-col { display: contents; }'));
  const order = Object.fromEntries([...narrow.matchAll(/\.board-sec\[data-board="(\w+)"\] \{ order: (\d); \}/g)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(order, Object.fromEntries(HOME_ORDER.map((id, i) => [id, i + 1])));
});

test('홈 숫자 카드는 창을 띄우지 않고 그 자리로 바로 가요(소유자 결정): 기다림 → 기다리는 첫 작업, 질문 → 가장 급한 판정·질문, 안 읽은 것 → 이 화면의 카드, 끝남 → 하나면 그 작업, 둘 이상이면 이 화면의 목록(확정 2번)', () => {
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const fn = app.slice(app.indexOf('const boardStat = (key, item = null) => {'), app.indexOf('function openBoardAgent(r, jump'));
  assert.ok(fn.length > 0);
  assert.doesNotMatch(fn, /setOverlay|myTurn/);
  assert.match(fn, /if \(key === 'wait'\) return agentWaiting\.length \? openAgentWaiting\(agentWaiting\[0\]\) : svcWaits \? openSvc\(\{[^;]+\}\) : showList\('agent'\);/);
  assert.match(fn, /if \(key === 'ask'\) return item \? openTurnItem\(item\) : showList\('channel'\);/);
  // 끝남: 홈 에이전트 줄을 누를 때와 같은 길로 그 작업을 열고, 없으면 '답을 기다리는 작업' 카드처럼 에이전트 목록. 목록을 굴리기만 하지 않아요.
  assert.match(fn, /if \(key === 'done'\) return item \? openBoardAgent\(item\) : showList\('agent'\);/);
  assert.doesNotMatch(fn, /solo-day|scrollIntoView/);
  assert.doesNotMatch(app, /only: 'asks'|only: 'agent'|overlay\.only/);
  const board = readKoSource(new URL('../src/components/HomeBoard.jsx', import.meta.url), 'utf8');
  assert.match(board, /const done = useMemo\(\(\) => doneRows\(\{ rows: agents\?\.rows \|\| \[\], waiting, failed, activity \}\)/, '카드가 세는 것과 같은 자료로 고름');
  assert.match(board, /if \(done\.length < 2\) return onStat\?\.\(key, done\[0\] \|\| null\);\n\s+setDoneOpen\(true\);\n\s+return pointTo\('agent'\)/, '하나면 바로, 둘 이상이면 이 화면에 목록');
  assert.match(board, /link=\{doneShown \? '접기'/, '[접기]로 최근 작업으로 돌아감');
  assert.match(board, /if \(key !== 'unread'\) return onStat\?\.\(key, key === 'ask' \? sortTurn\(spaceAsks\)\[0\] \|\| null : null\);/, '질문은 이 워크스페이스의 가장 급한 것(내 차례와 같은 줄 세우기)');
  assert.match(board, /if \(unread\.length === 1\) return onOpenRoom\(unread\[0\]\.id\);\n\s+setAllUnread\(true\);\n\s+return pointTo\('unread'\)/);
  assert.match(board, /onClick=\{\(\) => stat\(key\)\}/);
});
