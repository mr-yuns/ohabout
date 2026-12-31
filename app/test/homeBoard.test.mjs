// 홈(막대의 홈, 달력과 메모장): App 이 둘째 칸 목록 대신 홈을 그리는지, 홈에서 뺀 소식이 갈 곳(막대 배지·종)이 이어져 있는지. 화면은 homeBook.test.mjs.
// 폰의 '오늘 끝난 작업'에 보일 작업 고르기(src/lib/homeBoard.js)도 여기서 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneRows } from '../src/lib/homeBoard.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('App: 홈이면 둘째 칸 목록 대신 오른쪽 전체에 달력과 메모장을 그리고, 책상은 숨긴 채 남겨요(탭 유지). 다른 것을 열면 그 목록으로 옮겨 보여요', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const boardOn = list === 'home' && !config\.windowRoomId;/);
  assert.match(app, /list !== 'agent' && list !== 'svcbot' && list !== 'tools' && !boardOn && <ErrorBoundary where="sidebar"/);
  assert.match(app, /\{boardOn && <ErrorBoundary where="home-board"[^]*?<HomeBook key=\{sessionGen\.current\} session=\{sessionGen\.current\} memos=\{user\.features\?\.memos === true\} draftBase=\{memoDraftBase\(config\.serverUrl, user\.id\)\} allowed=\{memoAllowed\(sessionGen\.current\)\}/);
  assert.match(app, /const memoAllowed = \(gen\) => \(\) => gen === sessionGen\.current && !switchingRef\.current;/, '계정이 바뀌는 순간부터는 앞 계정의 글을 보내지 않아요');
  assert.match(app, /\$\{boardOn \? ' home-view' : ''\}/);
  // 방을 열면 채널·다이렉트 메시지 목록으로, 에이전트 작업을 열면 에이전트 목록으로(검색·알림·단축키로 연 때도)
  assert.match(app, /boardLeave\.current\?\.\(row\?\.dm \? 'dm' : 'channel'\);\n\s+setCurrentId\(id(, tab)?\);/);
  assert.match(app, /const goHome = useCallback\(\(\) => \{\n\s+if \(config\.windowRoomId\) return;\n\s+boardLeave\.current\?\.\('agent'\);/);
  const css = read('src/homeBoard.css');
  assert.match(css, /\.app\.home-view > :is\(\.chat-desk, \.home-workarea, \.work-divider, \.list-slot\) \{ display: none !important; \}/, '책상은 숨기기만(그려 둔 채)');
  assert.doesNotMatch(css, /home-view > \.rail/, '막대는 목록을 접은 모습 그대로(shell.css 의 규칙을 따름)');
  // 홈에는 둘째 칸이 없어 접기 단추는 '목록 펼치기'이고, 누르면 마지막으로 본 목록을 펼쳐요
  assert.match(app, /const listOpenNow = boardOn \? false :/);
  assert.match(app, /const toggleList = \(\) => \{ if \(boardOn\) \{ showList\(lastListRef\.current\);/);
});

test('홈에서 뺀 소식: 이 Mac 만 아는 것(내 AI 대기·입력을 기다리는 터미널·끝나지 못한 작업·보기 요청)도 종의 목록에 넘기고, 누르면 그 자리로 가요', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const turnLocal = \{ approvals: [^;]*reviews: aiReviews, reminders: reminderRefs, terms: agentWaiting[^;]*failed: failedNew\(alertFailed, askRead\.seen\), viewAsks: keyAsks \};/);
  for (const type of ['term', 'failed', 'view', 'mention']) assert.match(app, new RegExp(`if \\(item\\.type === '${type}'\\)`), type);
  assert.doesNotMatch(app, /homeTurn|boardStat|HomeBoard/, '없어진 카드를 가리키지 않아요');
});

test('오늘 끝난 작업: 가장 최근 것부터, 기다리거나 실패했거나 일하는 중이거나 새 작업·보관한 것은 빼요', () => {
  const now = new Date(2026, 11, 5, 15, 45);
  const at = (d, h = 10) => new Date(2026, 11, d, h).getTime();
  const rows = [{ key: 'a', at: at(5) }, { key: 'b', at: at(5, 9) }, { key: 'c', at: at(5, 8) }, { key: 'w', at: at(5) }, { key: 'y', at: at(4) }, { key: 'x', at: at(5), archived: true }];
  const waiting = new Map([['w', 'approval']]);
  const keys = (o) => doneRows({ now, ...o }).map((r) => r.key);
  assert.deepEqual(keys({ rows: [rows[2], rows[1], rows[0], rows[3], rows[5]], waiting }), ['a', 'b', 'c']);
  assert.deepEqual(keys({ rows: [rows[1], rows[0]], failed: { a: true } }), ['b']);
  assert.deepEqual(keys({ rows: [{ key: 'n', at: at(5), fresh: true }, { key: 'r', at: at(5) }], activity: { r: true } }), []);
  assert.deepEqual(keys({ rows: [rows[3], rows[4]], waiting }), [], '오늘 끝난 것이 없으면 빈 목록');
  assert.deepEqual(keys({}), []);
});
