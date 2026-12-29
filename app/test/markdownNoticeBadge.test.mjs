// 결함(마크다운·링크 카드·공지·코드 블록·알림과 Dock 배지·연결과 실패·로그인 만료·접근성) 시험.
// 마크다운과 linksOf 는 실제로 그리거나 실행해 확인하고, 화면·메인 코드는 그 자리의 소스를 확인합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { linksOf } from '../src/lib/format.js';
import { isNoticeFolded, loadFolded, noticeList, saveFolded } from '../src/lib/notice.js';
import * as newMessage from '../src/lib/newMessage.js';
import { badgeAllowed, badgeCount, badgeDelta, RoomStates, shouldTellMain } from '../electron/notifyRules.mjs';
import { saveErrorText } from '../electron/dialogText.mjs';
import { Connection } from '../electron/connection.mjs';
import { HELD_DRAFTS, sessionKeys } from '../src/lib/draftKey.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.jsx');
const main = read('electron/main.mjs');
const sidebar = read('src/components/Sidebar.jsx');
const css = read('src/styles.css');

// markdown.jsx 를 한 파일로 묶어 서버 쪽 렌더로 그려 봅니다(react 는 앱의 것을 씀).
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-md13-'));
const out = path.join(dir, 'md.mjs');
await build({ entryPoints: [new URL('../src/lib/markdown.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { Markdown, cells } = await import(pathToFileURL(out).href);
fs.rmSync(dir, { recursive: true, force: true });
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const html = (text, extra = {}) => renderToStaticMarkup(React.createElement(Markdown, { text, ...extra })).replace(/^<div[^>]*>|<\/div>$/g, '');

test('1 대화 메시지의 중첩 목록은 실제 하위 목록(번호가 1~4로 펴지지 않음)', () => {
  assert.equal(html('1. 준비\n   1. 설치\n   2. 설정\n2. 배포'), '<ol><li>준비<ol><li>설치</li><li>설정</li></ol></li><li>배포</li></ol>');
  assert.equal(html('- 가\n  - 나\n- 다'), '<ul><li>가<ul><li>나</li></ul></li><li>다</li></ul>');
  assert.ok(!html('- 가\n  - 나').includes('margin-left'));
  // 하위 목록은 여백을 줄이고 글머리표 모양을 바꿉니다.
  assert.match(css, /\.msg-body li > :is\(ul, ol\), \.msg-body blockquote :is\(ul, ol\) \{ margin: 2px 0; \}/);
});

test('2 강조 안쪽의 링크·주소·멘션도 다시 해석', () => {
  assert.equal(html('**[문서](https://a.com/x)**'), '<p><b><a class="link" title="https://a.com/x" href="https://a.com/x" draggable="false">문서</a></b></p>');
  assert.match(html('**주소: https://a.com/x**'), /<b>주소: <a class="link" href="https:\/\/a\.com\/x"/);
  assert.match(html('~~https://a.com/old 끝~~'), /<s><a class="link" href="https:\/\/a\.com\/old"[^>]*>https:\/\/a\.com\/old<\/a> 끝<\/s>/);
  assert.match(html('*[링크](https://a.com)*'), /<i><a class="link"[^>]*>링크<\/a><\/i>/);
  assert.match(html('**`코드` 와 굵게**'), /<b><code>코드<\/code> 와 굵게<\/b>/);
  assert.match(renderToStaticMarkup(React.createElement(Markdown, { text: '**@가나 확인**', names: ['가나'], onMention: () => {} })), /<b><button[^>]*class="mention"[^>]*>@가나<\/button> 확인<\/b>/);
});

test('3 표 칸: 인라인 코드 안의 | 와 \\| 는 칸을 나누지 않고, 넘친 칸은 마지막 칸에 붙음', () => {
  assert.deepEqual(cells('| `a|b` | c \\| d | |'), ['`a|b`', 'c | d', '']);
  assert.deepEqual(cells('| 열린 `백틱 | 둘 |'), ['열린 `백틱', '둘']);
  const t = html('| 이름 | 값 |\n|---|---|\n| `x|y` | c \\| d |\n| 1 | 2 | 3 |');
  assert.match(t, /<td><code>x\|y<\/code><\/td><td>c \| d<\/td>/);
  assert.match(t, /<td>1<\/td><td>2 \| 3<\/td><\/tr>/);
  assert.equal((t.match(/<th scope="col">/g) || []).length, 2);
});

test('표 머리줄: thead 없이 tbody 첫 줄의 열 제목(scope="col")으로(그릴 때마다 메모리가 남지 않게, PF-12)', () => {
  const t = html('| 이름 | 값 |\n|---|---|\n| a | b |');
  assert.doesNotMatch(t, /<thead/);
  assert.match(t, /<tbody><tr><th scope="col">이름<\/th><th scope="col">값<\/th><\/tr><tr><td>a<\/td><td>b<\/td><\/tr><\/tbody>/);
});

test('4 링크 주소의 짝이 맞는 괄호는 주소에 넣음', () => {
  assert.match(html('[링크](https://ko.wikipedia.org/wiki/A_(B))'), /href="https:\/\/ko\.wikipedia\.org\/wiki\/A_\(B\)"[^>]*>링크<\/a><\/p>$/);
  // 바깥 괄호는 주소가 아님
  assert.match(html('([문서](https://a.com/x))'), /href="https:\/\/a\.com\/x"[^>]*>문서<\/a>\)<\/p>$/);
});

test('5 인용 안의 목록은 목록으로 그림(나머지 줄은 문단)', () => {
  assert.equal(html('> 인용\n> - 하나\n>   - 둘\n> 1. 셋\n> 끝'), '<blockquote><p class="md-qp">인용</p><ul><li>하나<ul><li>둘</li></ul></li></ul><ol><li>셋</li></ol><p class="md-qp">끝</p></blockquote>');
  assert.equal(html('> 그냥 인용\n> 둘째 줄'), '<blockquote><p class="md-qp">그냥 인용</p><p class="md-qp">둘째 줄</p></blockquote>');
});

test('6 링크 카드 주소는 본문 링크와 같은 규칙으로 조사·문장부호·짝 없는 괄호를 뗌', () => {
  assert.deepEqual(linksOf('https://jira.example.com/browse/ABC-123를 확인해 주세요'), ['https://jira.example.com/browse/ABC-123']);
  assert.deepEqual(linksOf('MR https://gitlab.example.com/g/p/-/merge_requests/5에서, 그리고 [문서](https://a.com/b)를 봐요.'), ['https://gitlab.example.com/g/p/-/merge_requests/5', 'https://a.com/b']);
  assert.deepEqual(linksOf('(https://a.com/x_(y))에서'), ['https://a.com/x_(y)']);
  assert.deepEqual(linksOf('https://a.com/wiki/이 문서'), ['https://a.com/wiki/이']); // '/' 바로 뒤 한 글자는 주소의 일부
  assert.deepEqual(linksOf('`https://code.example.com` 는 빼고 https://b.com.'), ['https://b.com']);
});

test('7 공지 접힘: 최근 공지를 내리기만 하면 접힌 채, 접은 뒤 새로 고정된 공지가 있을 때만 다시 펼침', () => {
  const pin = (messageId, pinnedAt) => ({ messageId, pinnedAt, body: `글 ${messageId}` });
  const store = (() => { const d = {}; return { d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = v; }, removeItem: (k) => { delete d[k]; } }; })();
  saveFolded('r1', 20, store, 5000);
  assert.equal(store.d['notice:r1'], '{"id":20,"at":5000}');
  const folded = loadFolded('r1', store);
  assert.deepEqual(folded, { id: 20, at: 5000 });
  assert.equal(isNoticeFolded(noticeList([pin(10, 1000), pin(20, 2000)]), folded), true);
  assert.equal(isNoticeFolded(noticeList([pin(10, 1000)]), folded), true); // 20 을 내림
  assert.equal(isNoticeFolded(noticeList([pin(10, 1000), pin(30, 6000)]), folded), false); // 그 뒤 새로 고정
  // 다시 켠 뒤(접은 공지가 이미 없음): 저장된 접은 시각(at)을 기준으로 봅니다.
  assert.equal(isNoticeFolded(noticeList([pin(11, 1500)]), { id: 21, at: 5000 }), true);
  assert.equal(isNoticeFolded(noticeList([pin(11, 1500), pin(31, 7000)]), { id: 21, at: 5000 }), false);
  // 예전 형식(번호만)도 읽음
  store.d['notice:old'] = '42';
  assert.equal(loadFolded('old', store), 42);
  assert.equal(isNoticeFolded(noticeList([pin(41, 100), pin(42, 200)]), 42), true);
  assert.equal(isNoticeFolded(noticeList([pin(41, 100), pin(42, 200), pin(43, 300)]), 42), false);
  assert.equal(loadFolded('bad', { getItem: () => '{"id":"x"}' }), null);
});

test('8 언어를 적지 않은 코드 블록은 복사 단추 자리만큼 오른쪽을 비움', () => {
  assert.match(css, /\.code-wrap:not\(\.has-lang\) pre \{ padding-right: 64px; \}/);
  assert.match(css, /\.code-wrap\.has-lang pre \{ padding-top: 30px; \}/);
  assert.match(html('```\nnpm test\n```'), /<div class="code-wrap"><div class="code-tools"><button type="button" class="code-copy"/);
});

const me = { id: 1 };
const room = { id: 7, title: '배포', joined: true, muted: false };
const ev = (extra = {}) => ({ id: 10, roomId: 7, kind: 'chat', authorId: 2, authorName: '다라', body: '안녕', meta: {}, ...extra });

test('9 주 창이 없으면 메인이 message.created 를 직접 판단(화면과 같은 shouldTellMain 코드)', () => {
  assert.equal(newMessage.shouldTellMain, shouldTellMain); // 화면은 메인의 함수를 그대로 다시 내보냄
  assert.deepEqual(shouldTellMain(ev(), room, me), { roomId: 7, from: '다라', roomTitle: '배포', body: '안녕', muted: false, mine: false });
  assert.equal(shouldTellMain(ev({ meta: { mentions: [1] } }), room, me), null); // 멘션은 서버 알림이 따로
  assert.equal(shouldTellMain(ev(), null, me), null);
  // 방 상태: 방 목록 응답과 room.prefs 로 기억
  const states = new RoomStates();
  states.replace([{ id: 7, title: '배포', joined: true, muted: false, unread: 3 }, { id: 'x' }]);
  assert.deepEqual(states.get(7), { id: 7, title: '배포', joined: true, muted: false, mute: 'on', archived: false, dm: false, spaceId: null });
  states.replace([{ id: 9, title: '이동료', kind: 'dm', dm: { id: 2 }, joined: true }]);
  assert.equal(states.get(9).dm, true, '화면 글의 방 종류(다이렉트 메시지)');
  states.replace([{ id: 7, title: '배포', joined: true, muted: false, unread: 3 }]);
  states.patch(7, { muted: true });
  assert.equal(states.get(7).muted, true);
  assert.equal(states.get(8), null);
  // 메인: 창이 없을 때만 판단하고, 창이 있으면 주 창의 ui:newMessage 만 받습니다(두 번 뜨지 않게).
  assert.match(main, /const primaryClosed = \(\) => !win \|\| win\.isDestroyed\(\);/);
  assert.match(main, /function watchRoomEvent\(msg\) \{\n  if \(msg\.type === 'room\.prefs'\) roomStates\.patch\(Number\(msg\.roomId\), \{ muted: !!msg\.muted, mute: msg\.mute === 'off' \? 'off' : msg\.muted \? 'mention' : 'on' \}\);\n  if \(!primaryClosed\(\) \|\| !orchestrator\.me\) return;/);
  // 키워드 알림: 주 창이 없을 때도 지금 설정의 키워드 목록을 같은 함수에 넘깁니다.
  assert.match(main, /const tell = shouldTellMain\(msg\.data, room, me, \(store\.get\('prefs'\) \|\| \{\}\)\.notifyKeywords\);\n  if \(tell\) notify\(\{ kind: 'chat', \.\.\.tell \}\);/);
  assert.match(main, /send\('server:event', msg\);\n  watchRoomEvent\(msg\);/);
  assert.match(main, /if \(method === 'GET' && \(path === '\/api\/rooms' \|\| path === '\/api\/rooms\?dmSpaces=1'\)\) roomStates\.replace\(result\?\.rooms\);/);
  // 쪽·ids= 로 받은 일부 목록은 합쳐요(받지 않은 방을 지우지 않게, 설계 H4c)
  assert.match(main, /else if \(method === 'GET' && [^\n]*\(\?:limit=\|ids=\)[^\n]*\.test\(path\)\) roomStates\.merge\(result\?\.rooms, \(\/\[\?&\]ids=\(\[\\d,\]\+\)\/\.exec\(path\)\?\.\[1\] \|\| ''\)\.split\(','\)\.filter\(Boolean\)\.map\(Number\)\);/);
  // ids= 로 물었는데 답에 없는 방·이 앱에서 나간 방은 지움(검토 L5)
  const kept = new RoomStates();
  kept.replace([{ id: 1, title: 'a', joined: true }, { id: 2, title: 'b', joined: true }, { id: 3, title: 'c', joined: true }]);
  kept.merge([{ id: 2, title: 'b2', joined: true }], [2, 3]);
  assert.deepEqual([kept.get(1)?.title, kept.get(2)?.title, kept.get(3)], ['a', 'b2', null]);
  kept.merge([], [1]);
  assert.equal(kept.get(1), null);
  assert.match(main, /if \(leaving\) roomStates\.merge\(\[\], \[Number\(leaving\[1\]\)\]\);/);
  assert.match(main, /handle\('ui:newMessage', \(e, info\) => \{\n[^\n]*\n  if \(e\.sender !== win\?\.webContents\) return true;/);
  assert.match(main, /\}, \{ sender: true \}\);\n\/\/ 승인 창의 답/);
});

test('10 창을 닫아 둔 동안의 배지도 badgeCount 와 같은 규칙(방해 금지·알림 끄기·알림 끈 대화)', () => {
  assert.equal(badgeDelta(ev(), room, 1, {}), 1);
  assert.equal(badgeDelta(ev(), room, 1, { dnd: true }), 0);
  assert.equal(badgeDelta(ev(), room, 1, { notifications: false }), 0);
  assert.equal(badgeDelta(ev(), room, 1, { dockBadge: false }), 0);
  assert.equal(badgeDelta(ev(), { ...room, muted: true }, 1, {}), 0); // 알림 끈 채널
  assert.equal(badgeDelta(ev({ kind: 'decision_request', targetUserId: 1 }), { ...room, muted: true }, 1, {}), 1); // 내 판정 요청은 끈 방이어도
  assert.equal(badgeDelta(ev({ kind: 'decision_request', targetUserId: 1 }), room, 1, {}), 2); // 안 읽음 + 판정 요청(화면과 같음)
  // 서버가 만드는 실제 모양: 내 AI 가 내 이름으로 올린 답에서 생긴 판정 요청(글쓴이도 나)
  assert.equal(badgeDelta(ev({ kind: 'decision_request', targetUserId: 1, authorId: 1 }), room, 1, {}), 1);
  assert.equal(badgeDelta(ev({ kind: 'chat', authorId: 1 }), room, 1, {}), 0);
  assert.equal(badgeDelta(ev({ authorId: 1 }), room, 1, {}), 0);
  assert.equal(badgeDelta(ev({ kind: 'system' }), room, 1, {}), 0);
  assert.equal(badgeDelta(ev({ threadId: 3 }), room, 1, {}), 0);
  assert.equal(badgeDelta(ev({ threadId: 3, followers: [1] }), room, 1, {}), 1);
  assert.equal(badgeDelta(ev(), { ...room, joined: false }, 1, {}), 0);
  // 화면의 badgeCount 와 같은 결과: 같은 글이 화면에서 늘리는 수와 같습니다.
  assert.equal(badgeCount([{ ...room, unread: 1 }], {}), badgeDelta(ev(), room, 1, {}));
  assert.equal(badgeAllowed({ dnd: true }), false);
  // 예전처럼 서버 알림 종류마다 배지를 더하지 않습니다.
  assert.doesNotMatch(main, /badgeExtra\+\+/);
  assert.match(main, /app\.dock\?\.setBadge\(badgeAllowed\(store\.get\('prefs'\) \|\| \{\}\) \? badgeLabel\(badgeBase \+ badgeExtra\) : ''\)/);
  // 화면: 배지 끄기를 다시 켜면 다시 셉니다(dockBadge 가 의존값).
  assert.match(app, /\}, \[rooms, liveHome, user, prefs\.dnd, prefs\.notifications, prefs\.dockBadge\]\);/);
  // 쪽으로 받는 중(설계 H4c)이면 받은 줄 대신 서버 수(live)로, 같은 배지 규칙(badgeAllowed)을 따름
  assert.match(app, /window\.room\.setBadge\(liveHome != null \? \(badgeAllowed\(prefs\) \? liveHome : 0\) : badgeCount\(rooms, prefs\)\)/);
});

test('11 내 차례·분담 요청·돌려보냄 macOS 알림을 누르면 진행 현황(flow)을, 단계 담당자 지목은 진행 단계(stages)를 엶', async () => {
  // main.mjs 의 FLOW_NOTIFY·flowOpen 을 그대로 떼어 종류마다 실어 보내는 값을 봐요(별도 창·주 창 둘 다 같은 flowOpen)
  const head = main.indexOf('const FLOW_NOTIFY = ');
  const flowOpen = new Function(`${main.slice(head, main.indexOf('\n', main.indexOf('const flowOpen = ', head)))}\nreturn flowOpen;`)();
  for (const kind of ['turn', 'assign', 'returned']) assert.deepEqual(flowOpen(kind), { flow: true }, kind);
  assert.deepEqual(flowOpen('stage_nominated'), { stages: true });
  assert.deepEqual(flowOpen('mention'), {});
  assert.equal((main.match(/threadId: m\.threadId \|\| null, \.\.\.flowOpen\(m\.kind\) \}\);/g) || []).length, 2, '별도 창·주 창 둘 다');
  // 화면: flow 는 진행 현황, stages 는 진행 단계 구역으로 openFlow
  assert.match(app, /window\.room\.onOpenRoom\(\(\{ roomId, messageId, threadId, ai, requestId, flow, stages \}\) => viaNotice\(\(\) => \{\n\s+if \(flow \|\| stages\) return openFlow\(roomId, stages \? 'stages' : 'flow'\);/);
  // 앱 안 알림 줄도 같은 길: 'stages' 를 실은 줄은 진행 단계로
  assert.match(app, /else if \(t\.action === 'flow' \|\| t\.action === 'stages'\) openFlow\(t\.roomId, t\.action\);/);
  // 지금 보는 채널이면 그 구역을 바로, 다른 채널이면 연 다음 같은 구역(pendingAction → runRoomAction 이 'stages' 를 showRight('stages') 로)
  const open = app.slice(app.indexOf('function openFlow('), app.indexOf('\n  }\n', app.indexOf('function openFlow(')));
  assert.match(open, /return showRight\(section\);/);
  assert.match(open, /pendingAction\.current = \{ roomId: id, type: section \};/);
  assert.match(app, /else if \(type === 'stages' \|\| type === 'guide' \|\| type === 'members'\) showRight\(type\);/);
  const { focusTarget } = await import('../src/lib/infoPanel.js');
  assert.equal(focusTarget('stages', { feature: true, checks: 2 }), 'info-stages', '확인할 것이 있어도 진행 단계로');
  assert.equal(focusTarget('flow', { feature: true, checks: 2 }), 'info-checks');
});

test('12 연결이 끊긴 채 대화를 열면 캐시를 남기고, 정말 열 수 없을 때만 캐시를 버리고 닫음', () => {
  assert.match(app, /const ROOM_GONE = new Set\(\['no_room', 'private_room', 'forbidden', 'not_member'\]\);/);
  assert.match(app, /const ROOM_WAIT = new Set\(\['offline', 'server_busy', 'timeout'\]\);/);
  const failed = app.slice(app.indexOf('const roomLoadFailed = useCallback'), app.indexOf('const reopening = useRef'));
  assert.match(failed, /if \(ROOM_GONE\.has\(e\?\.code\)\) \{\n\s+notify\(e\.message, null, 'error'\);\n\s+roomCache\.current\.drop\(id\);/);
  assert.equal((failed.match(/roomCache\.current\.drop/g) || []).length, 1); // 그 밖의 실패는 캐시를 버리지 않음
  assert.match(failed, /const waiting = ROOM_WAIT\.has\(e\?\.code\) && connStatusRef\.current !== 'connected';/);
  assert.match(failed, /setRoomWait\(\{ roomId: id, waiting, kept: snapRef\.current\?\.room\.id === id, error: failure\(e\) \}\);/); // 보일 것이 없으면 그 칸 가운데가, 있으면 글 끝 한 줄이 말해요
  assert.equal((failed.match(/notify\(/g) || []).length, 1, '알림 줄은 더 열 수 없게 된 채널에만');
  assert.match(app, /onStaleRetry=\{roomWait\?\.kept && !roomWait\.waiting && roomWait\.roomId === snap\.room\.id \? \(\) => rereadRoom\(snap\.room\.id\) : null\}/);
  assert.match(app, /loadRoom\(id, hit \? \{ keepMarker: true, markNew: true, fresh: hit \} : \{\}\)\.catch\(roomLoadFailed\(id\)\);/);
  // 2026-12-23: 열지 못한 채널은 그 칸 가운데 "불러오지 못했어요" + [다시 시도](LoadFail) 하나. 맨 위 띠와 겹쳐 알리지 않음
  assert.match(app, /<RoomSkeleton key=\{currentId\} roomId=\{currentId\} fail=\{waitHere \? roomWait\.error : null\} onRetry=\{\(\) => reopenRoom\(currentId\)\}/);
  assert.doesNotMatch(app, /roomFailText/);
  assert.match(css, /\.skel-host \{ order: 2; flex: 1; min-width: 0; display: flex; position: relative; \}/);
});

test('13 "내 차례"에서 지금 보는 대화의 항목을 눌러도 창이 닫힘', () => {
  assert.match(app, /function openFlow\(id, section = 'flow'\) \{\n[^\n]*\n\s+if \(id === currentRef\.current && snapRef\.current\?\.room\.id === id\) \{ setOverlay\(null\); return showRight\(section\); \}/);
});

test('14 방 목록을 받는 중·받지 못함을 "참여한 대화가 없어요"와 구분', () => {
  assert.match(app, /const \[roomsLoad, setRoomsLoad\] = useState\('loading'\);/);
  assert.match(app, /return feed\.reset\(\{ touch, full \}\)\.then\(\(list\) => \{\n[^\n]*\n\s+setRoomsLoad\('ready'\);/);
  assert.match(app, /setRoomsLoad\(\(cur\) => \(cur === 'ready' \? cur : 'failed'\)\);/);
  assert.match(app, /roomsLoad=\{roomsLoad\} roomsStale=\{roomsStale\} roomsMore=\{[^\n]*\} liveCounts=\{liveCounts\} onRefreshRooms=/);
  // 받지 못함: 보여 줄 줄이 하나도 없으니 칸 가운데에 한 번(2026-12-23)
  assert.match(sidebar, /if \(failedRows && \['home', 'channel', 'dm'\]\.includes\(list\)\) \{\n\s*body = <LoadFail onRetry=\{onRetryRooms\} \/>;/);
  assert.match(app, /<Sidebar list=\{list\} [^\n]* onRetryRooms=\{retryRooms\}/);
  // 불러오는 중은 글 한 줄 대신 줄 모양의 뼈대(빛이 위에서 아래로 지나감). 화면 읽기에는 같은 글을 알림. 홈·채널·다이렉트 메시지 목록이 같은 뼈대
  assert.match(sidebar, /const loadingRows = roomsLoad === 'loading' && joined\.length === 0;/);
  assert.match(sidebar, /<div className="side-skeleton" role="status" aria-label="목록을 불러오고 있어요">/);
  // 빈 상태는 다 받은 뒤 그 목록의 종류가 하나도 없을 때만(쪽으로 받는 중이면 아직 받지 않은 방이 있을 수 있어 보이지 않음, 설계 H4c)
  assert.equal((sidebar.match(/\{roomsLoad === 'ready' && ofKind\.length === 0 && !roomsMore (?:&& !mainEmpty )?&& \(/g) || []).length, 2);
});

test('15 서버 앞단이 5xx 를 주면 네트워크 안내가 아니라 "서버가 잠시 응답하지 않아요"', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  for (const res of [
    { status: 502, ok: false, json: async () => { throw new SyntaxError('html'); } },
    { status: 503, ok: false, json: async () => ({ error: { code: 'maintenance', message: '점검 중' } }) },
  ]) {
    globalThis.fetch = async () => res;
    const conn = new Connection();
    conn.configure({ serverUrl: 'http://localhost', token: 't' });
    await conn.connect();
    assert.equal(conn.state.reason, 'unavailable');
    conn.disconnect();
  }
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  const conn = new Connection();
  conn.configure({ serverUrl: 'http://localhost', token: 't' });
  await conn.connect();
  assert.equal(conn.state.reason, 'offline');
  conn.disconnect();
  assert.ok(read('src/lib/appNotice.js').includes("'unavailable'"));
  assert.ok(read('core/i18n/ko/nav.mjs').includes("unavailable: '서버를 잠시 쓸 수 없어 다시 연결하고 있어요.'"), '띠 한 줄(네트워크 안내가 아님)');
});

test('16 다운로드 저장 실패는 영어 시스템 오류·전체 경로 대신 우리말', () => {
  const err = (code, message) => Object.assign(new Error(message), { code });
  assert.equal(saveErrorText(err('ENOSPC', "ENOSPC: no space left on device, write '/Users/me/Downloads/a.zip'")), '디스크 공간이 부족해 파일을 저장하지 못했어요.');
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.equal(saveErrorText(err('EACCES', "EACCES: permission denied, open '/Users/me/x'")), '이 폴더에 저장할 권한이 없어요. 다른 폴더를 선택해 주세요.');
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.equal(saveErrorText(err('EPERM', 'EPERM: operation not permitted')), '이 폴더에 저장할 권한이 없어요. 다른 폴더를 선택해 주세요.');
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.equal(saveErrorText(err('EROFS', "EROFS: read-only file system, open '/Volumes/x/a'")), '읽기 전용 위치라 파일을 저장하지 못했어요. 다른 폴더를 선택해 주세요.');
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.equal(saveErrorText(err('EIO', "EIO: i/o error, write '/a/b'")), '파일을 저장하지 못했어요. 다른 폴더를 선택해 주세요.');
  assert.equal(saveErrorText(new Error('파일을 받지 못했어요.')), '파일을 받지 못했어요.');
  for (const code of ['ENOSPC', 'EACCES', 'EROFS', 'EIO']) assert.ok(!saveErrorText(err(code, `${code}: x '/Users/me/a'`)).includes('/Users'));
  assert.match(main, /await writePicked\(\(\) => write\(path\)\);/);
});

test('17 로그인 만료 뒤 같은 서버·같은 사용자면 쓰던 글을 되살리고, 로그아웃·다른 계정이면 지움', () => {
  const keys = ['draft:https://s:1:7', 'draft:https://s:1:7:unsent', 'draft:guide:7', 'lastRoom', 'lastRoom:3', 'infoOpen:4', 'panelWidth'];
  assert.deepEqual(sessionKeys(keys), ['draft:https://s:1:7', 'draft:https://s:1:7:unsent', 'draft:guide:7', 'lastRoom', 'lastRoom:3', 'infoOpen:4']);
  assert.deepEqual(sessionKeys(keys, { holdDrafts: true }), ['lastRoom', 'lastRoom:3', 'infoOpen:4']); // 만료: 쓰던 글·보내지 못한 글 사본은 남김
  assert.equal(HELD_DRAFTS, 'heldDrafts');
  // 만료(logout 이 아님)일 때만 남기고, 직접 로그아웃은 지웁니다.
  assert.match(app, /resetSession\(!\['logout', 'disabled', 'device_removed', \.\.\.DELETED_REASONS\]\.includes\(reason\)\);[^\n]*\n\s+setAuthNotice\(expiredNotice\(reason\)\);/);
  assert.match(app, /resetSession\(false\); \/\/ 직접 로그아웃/);
  // 로그인한 사람의 것인지 화면에 올리기 전에 봅니다(로그인 화면과 저장된 로그인으로 이어 가기 모두). 하는 일은 accountDrafts.test.mjs
  assert.match(app, /onLoggedIn=\{\(u\) => \{\n\s+setAddFrom\(null\);\n\s+settleHeldDrafts\(config\.serverUrl, u\);/);
  assert.match(app, /if \(!user\) return;\n[^\n]*\n\s+settleHeldDrafts\(config\.serverUrl, user\);\n[^\n]*\n\s+try \{\n\s+const mine = /);
  // 키체인을 거절해 풀지 못한 것(sealed)은 로그아웃이 아니라 남겨요
  assert.match(app, /if \(!\['ok', 'sealed'\]\.includes\(r\.status\)\) \{ clearSessionKeys\(\); await dropStrayDrafts\(\); \}/);
});

test('18 업데이트 진행: 막대 아래쪽 동그라미(진행만큼 차오름), 실시간 영역에는 단계 이름만', () => {
  const rail = readKoSource(new URL('../src/components/Rail.jsx', import.meta.url), 'utf8');
  const btn = rail.slice(rail.indexOf('function UpdateButton'), rail.indexOf('export default function Rail'));
  assert.match(btn, /<span className="sr-only" role="status" aria-live="polite">\{updateStageText\(progress\.stage, line, t\)\}<\/span>/);
  assert.equal((btn.match(/aria-live/g) || []).length, 1);
  assert.match(btn, /strokeDashoffset=/); // 받은 만큼 테두리가 차오름
  assert.match(rail, /if \(stage === 'download'\) return '업데이트를 받고 있어요';/);
  assert.ok(rail.indexOf('<UpdateButton') < rail.indexOf('<OnlineButton') && rail.indexOf('<OnlineButton') < rail.indexOf('<AccountButton user'), '업데이트 · 현재 접속자 · 프로필 순서');
  assert.doesNotMatch(sidebar, /function UpdateProgress|새 버전 \{update\.version\}/); // 사이드바 아래 줄은 없앰
  assert.match(css, /\.sr-only \{ position: absolute; width: 1px; height: 1px;/);
});

test('19 대화 ⋯ 단추는 메뉴를 여는 단추이고, 지금 연 대화 줄에는 aria-current', () => {
  assert.match(sidebar, /className="room-more" aria-label="\{title\} 메뉴" title="더 보기" aria-haspopup="menu" aria-expanded=\{!!menu\}/);
  assert.match(sidebar, /aria-current=\{active \? 'page' : undefined\}>/);
});

test('20 대화 목록의 이름 거르기 칸은 없앰(⌘K 검색 창이 같은 범위의 대화 이름을 찾음)', () => {
  assert.doesNotMatch(sidebar, /side-filter|setFilterOpen|대화 이름 검색/);
  assert.doesNotMatch(sidebar, /<ListFind/); // ⌘K 는 위 막대 입력창 칸이 맡음
});

test('21 알림 줄: 늘 떠 있는 실시간 영역에 글만 바꾸고, 오류는 role=alert 유지', () => {
  assert.match(app, /<div className="sr-only" role="status" aria-live="polite">\{toast && \(user \|\| toast\.out\) && toast\.tone !== 'error' \? <span key=\{toast\.id\}>\{toast\.text\}<\/span> : null\}<\/div>\n\s+\{toast && \(user \|\| toast\.out\) && \(/);
  assert.equal(app.match(/\{toastArea\(/g).length, 2, '로그인 화면과 앱이 같은 알림 줄을 씀');
  assert.match(app, /className=\{`toast \$\{toast\.tone\}`\} role=\{toast\.tone === 'error' \? 'alert' : undefined\}/);
  assert.doesNotMatch(app, /role=\{toast\.tone === 'error' \? 'alert' : 'status'\}/);
});

test('검토 보강: 창 없이 알릴 방 상태를 모르면 먼저 읽고, 창 닫힘·다시 연결 때 다시 읽음, 사용 중지·서버 바꾸기는 글을 남기지 않음, 다시 읽기 실패 안내, 도는 터미널은 delete 로 안 닫음', () => {
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(!roomStates\.get\(Number\(msg\.roomId\)\)\) \{ void readRoomStates\(\)\.then\(\(\) => tellClosed\(msg, me\)\); return; \}/);
  assert.match(main, /win = null; if \(orchestrator\.me\) refreshRoomStates\(0\); \}/);
  assert.match(main, /if \(primaryClosed\(\) && orchestrator\.me\) refreshRoomStates\(0\);/);
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const rereadRoom = useCallback\(\(id\) => loadRoom\(id, \{[^\n]*\}\)\.catch\(roomLoadFailed\(id\)\)/);
  assert.match(app, /const waiting = ROOM_WAIT\.has\(e\?\.code\) && connStatusRef\.current !== 'connected';/);
  assert.match(readKoSource(new URL('../src/components/SessionDesk.jsx', import.meta.url), 'utf8'), /if \(tabs\[i\]\.kind === 'terminal' && !exited\.has\(tabs\[i\]\.id\)\) return;/);
});
