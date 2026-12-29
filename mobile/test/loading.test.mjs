// 불러오기·처리 중 표시(폰, docs/design/principles.md 8절 · docs/design/screens/mobile.md): 공용 @app/loading.css 의 표시 다섯 가지만 써요.
// 뼈대는 목록마다 최종 줄 모양(kind), 도는 표시는 .spin 하나, 처리 중 단추는 아이콘 자리를 스피너가 대신하고,
// 대화방 보내기는 낙관적(글을 바로 그리고 흐리게, 실패하면 그 자리에서 [다시 보내기]·[삭제]).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const noop = () => {};

async function withServer(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
}

test('뼈대: 목록마다 최종 줄 모양이고, 바탕·물결은 공용 .sk(300ms 뒤 물결), 화면 읽기 이름은 "~하고 있어요."', async () => {
  await withServer(async (server) => {
    const { Skeleton } = await server.ssrLoadModule('/src/ui/parts.jsx');
    const html = (p) => renderToStaticMarkup(React.createElement(Skeleton, p));
    const agents = html({ rows: 2, kind: 'agents' });
    assert.match(agents, /^<div class="skeleton agents" role="status" aria-label="에이전트 작업을 불러오고 있어요\.">/);
    assert.equal([...agents.matchAll(/class="sk-when sk"/g)].length, 2, '에이전트 줄은 오른쪽 시각 자리까지');
    const messages = html({ rows: 3, kind: 'messages', label: '메시지를 불러오고 있어요.' });
    assert.match(messages, /class="skeleton messages"/);
    assert.match(messages, /class="sk-line name sk"/, '글 모양: 이름 줄 + 글 줄');
    assert.match(messages, /width:72%/);
    const devices = html({ rows: 2, kind: 'devices' });
    assert.match(devices, /aria-label="기기 목록을 불러오고 있어요\."/);
    assert.match(devices, /^<div class="section skeleton devices"[^>]*><div class="section-body">/, '실제 카드와 같은 묶음(PA7-44)');
    assert.doesNotMatch(devices, /sk-title|sk-btn/, '실제 화면에 없는 묶음 제목·단추 자리는 없어요');
    assert.equal([...devices.matchAll(/class="sk-line [^"]*"/g)].length, 4, '줄마다 이름과 마지막 사용 두 줄');
    const rows = html({ rows: 2, kind: 'rows' });
    assert.doesNotMatch(rows, /sk-avatar/, '설정 줄은 아이콘 없이 제목 + 값');
    assert.match(rows, /class="sk-value sk"/);
    assert.match(rows, /^<div class="section skeleton rows"[^>]*><div class="section-body">/, '설정 줄도 실제 카드와 같은 묶음');
    // 작업 대화 뼈대: 얼굴 동그라미 없이 내 말풍선 하나 뒤에 글 줄(DP-63, 실제 대화에도 얼굴이 없음)
    const thread = html({ rows: 4, kind: 'thread' });
    assert.doesNotMatch(thread, /sk-avatar/);
    assert.deepEqual([thread.match(/sk-bubble/g).length, thread.match(/sk-line/g).length], [1, 3]);
    assert.match(html({ rows: 1 }), /class="skeleton rooms"[^>]*>.*class="sk-avatar sk"/, '기본은 작업 목록 모양');
    assert.match(html({ rows: 1, still: true }), /class="sk-avatar sk sk-still"/, '실패·기다림 안내와 함께면 멈춤');
  });
  // 물결·바탕은 공용 파일이 맡고 폰 CSS 는 모양만 둬요(옛 shimmer 키프레임 없음).
  assert.doesNotMatch(read('mobile.css'), /@keyframes shimmer|animation: shimmer/);
  // 최종 검토 G11: 폰이 덩어리를 --chip(#efeeeb), 빛을 흰색으로 덮어 흰 바탕 위 대비가 1.1:1 이라 뼈대가 거의 보이지 않았어요.
  // 덮어쓰기를 지우고 Mac 과 같은 공용 기본값(덩어리 --chip + 글자색 4%, 빛은 덩어리보다 밝게)을 써요.
  const css = read('mobile.css');
  assert.doesNotMatch(css, /--sk-(base|shine):/);
  // 내 기기 뼈대는 실제 줄(아이콘 칸 + 두 줄)과 같은 모양이라 내용이 와도 아래가 밀리지 않아요.
  assert.match(read('ui/Me.jsx'), /<Skeleton rows=\{3\} kind="devices" \/>/);
  assert.match(read('ui/HomeAi.jsx'), /<Skeleton rows=\{4\} kind="agents" \/>/);
  assert.match(read('ui/RoomScreen.jsx'), /<Skeleton rows=\{7\} kind="messages"/);
  assert.match(read('ui/AiParts.jsx'), /<Skeleton rows=\{4\} kind="thread" \/>/);
});

test('스피너는 .spin 하나: 글줄·단추는 md, 넓은 빈 자리는 lg, AI가 일하는 중은 강조색', async () => {
  await withServer(async (server) => {
    const { Spinner, Busy, Icon } = await server.ssrLoadModule('/src/ui/parts.jsx');
    const html = (p) => renderToStaticMarkup(React.createElement(Spinner, p));
    assert.equal(html({ small: true }), '<span class="spin md" aria-hidden="true"></span>');
    assert.equal(html({}), '<span class="spin lg" aria-hidden="true"></span>');
    // 2026-12-21: AI가 일하는 중(accent)은 Mac 과 같은 O 고리(@app/ui/WorkSpin.jsx)예요.
    const dots = '<b style="--a:0deg;--k:0.45;--dl:0s"></b><b style="--a:60deg;--k:0.6;--dl:-0.2s"></b><b style="--a:120deg;--k:0.5;--dl:-0.05s"></b><b style="--a:180deg;--k:0.65;--dl:-0.25s"></b><b style="--a:240deg;--k:0.4;--dl:-0.1s"></b><b style="--a:300deg;--k:0.55;--dl:-0.15s"></b>';
    assert.equal(html({ small: true, accent: true }), `<i class="spin md work" aria-hidden="true">${dots}</i>`);
    assert.equal(html({ accent: true, label: '일하는 중' }), `<i class="spin lg work" role="status" aria-label="일하는 중">${dots}</i>`);
    assert.equal(html({ label: '새로 고침하는 중' }), '<span class="spin lg" role="status" aria-label="새로 고침하는 중"></span>');
    // 처리 중이 아닌 단추는 돌지 않아요(예전 오프라인 화면의 [지금 다시 시도]는 누르지 않아도 늘 돌았음).
    const idle = renderToStaticMarkup(React.createElement(Busy, { className: 'btn primary', onClick: noop }, React.createElement(Icon.Refresh, { size: 16 }), ' 지금 다시 시도'));
    assert.match(idle, /aria-busy="false"/);
    assert.doesNotMatch(idle, /class="spin/);
  });
  // 처리 중이면 앞 아이콘을 숨겨 스피너가 그 자리를 대신하고, 비활성 흐림이 스피너까지 흐리지 않게 해요.
  assert.match(read('mobile.css'), /\.btn\[aria-busy="true"\] > svg \{ display: none; \}/);
  assert.match(read('mobile.css'), /\.btn\[aria-busy="true"\]:disabled \{ opacity: 1; \}/);
  assert.match(read('ui/parts.jsx'), /busyState\(\{ onChange: setBusy \}\)/, 'Mac 단추와 같은 최소 표시 400ms(@app/lib/busy.js)');
  // 연결 안 됨 화면(Auth.jsx Offline, Mac 연결 화면과 같은 문구)의 [지금 다시 시도]는 앱의 boot 를 다시 불러요.
  assert.match(read('ui/Auth.jsx'), /<RetryButton className="btn primary lg wide" onClick=\{onRetry\}>\{t\('auth\.connect\.retryNow'\)\}<\/RetryButton>/); // '↻ 지금 다시 시도' 한 단추(처리 중 ↻ 가 돎)
  assert.match(read('ui/MobileApp.jsx'), /<Offline room=\{room\} tries=\{offlineTries\} onRetry=\{boot\}/);
  assert.equal(ko('auth.connect.retryNow'), '지금 다시 시도');
  assert.match(read('ui/MobileApp.jsx'), /useShownWhile\(phase === 'boot', \{ delay: 1000 \}\)/, '시작 화면은 정지 로고, 1초 뒤에야 스피너');
});

test('처리 중 단추: 누르는 동안 처리 중이고 최소 400ms 보이며, 그동안 다시 눌러도 한 번만 실행', async () => {
  await withServer(async (server) => {
    const { Busy } = await server.ssrLoadModule('/src/ui/parts.jsx');
    let runs = 0;
    let click;
    function Capture() {
      const button = Busy({ onClick: async () => { runs += 1; }, children: '확인' });
      click = button.props.onClick;
      return button;
    }
    renderToStaticMarkup(React.createElement(Capture));
    const started = Date.now();
    const first = click();
    assert.equal(click(), undefined, '처리 중에 다시 누르면 건너뜀');
    await first;
    assert.equal(runs, 1);
    assert.ok(Date.now() - started >= 380, '빨리 끝나도 최소 400ms 처리 중');
  });
});

test('당겨서 새로 고침: 글 없이 새로고침 아이콘 하나(당기는 동안 돌며 짙어지고 다 읽을 때까지 돎), 최소 700ms, 같은 목록의 막대는 숨김', () => {
  const parts = read('ui/parts.jsx');
  assert.doesNotMatch(parts, /Icon\.Down size=\{20\}|'flip'/, '아래 화살표·뒤집힘 없음');
  assert.match(parts, /export const PULL_MIN_MS = 700;/);
  // 2026-12 움직임 2차: 당기는 동안의 돌기·짙기는 다시 그리지 않고 요소에 바로 써요(pullIconStyle, 같은 270도·0.35→1)
  assert.match(parts, /<PullIcon ref=\{icon\} \/>/);
  assert.match(parts, /transform: `rotate\(\$\{Math\.round\(p \* 270\)\}deg\)`, opacity: 0\.35 \+ p \* 0\.65/);
  assert.match(parts, /rotate\(\$\{Math\.round\(p \* 270\)\}deg\)/, '당긴 만큼 돎');
  // 다시 읽는 동안: 같은 아이콘을 공용 .spin 움직임으로 돌리고, 글자는 화면에 쓰지 않아요(읽어 주기 이름만)
  assert.match(parts, /className="spin icon-spin pull-icon" role=\{busy \? 'status' : undefined\} aria-label=\{busy \? t\('mobile\.parts\.refreshing'\) : undefined\}><Icon\.Refresh size=\{22\} \/><\/span>/);
  assert.match(read('../../app/src/loading.css'), /\.spin\.icon-spin \{[^}]*border: 0/, '원 테두리 대신 아이콘');
  assert.doesNotMatch(read('mobile.css'), /\.pull svg\.flip/);
});

test('더 불러오기·검색: 300ms 뒤에야 스피너 + 짧은 글, 문구는 "이전"·"~하는 중"(말줄임표 없음)', async () => {
  await withServer(async (server) => {
    const { LoadingLine } = await server.ssrLoadModule('/src/ui/parts.jsx');
    // 그리는 첫 순간(300ms 전)에는 표시 대신 평소 글이 보여요.
    assert.equal(renderToStaticMarkup(React.createElement(LoadingLine, { active: true, text: '이전 메시지를 불러오는 중', idle: '위로 올리면 이전 메시지를 불러와요' })), '위로 올리면 이전 메시지를 불러와요');
  });
  const all = ['ui/RoomScreen.jsx', 'ui/AiParts.jsx', 'ui/RoomDetails.jsx', 'ui/RoomMessageSearch.jsx', 'ui/PeoplePick.jsx', 'ui/Auth.jsx', 'ui/MobileApp.jsx', 'ui/Message.jsx', 'ui/FileViewer.jsx', 'ui/Activity.jsx'].map(read).join('\n');
  assert.doesNotMatch(all, /지난 (메시지|작업|항목)을 불러오/, '"지난" 대신 "이전"');
  assert.doesNotMatch(all, /하는 중…|불러오는 중…|찾는 중이에요|불러오는 중이에요/, '짧은 글은 "~하는 중", 마침표·말줄임표 없음');
  assert.match(all, /text=\{t\('chat\.room\.loadingOlder'\)\}/);
  assert.equal(ko('chat.room.loadingOlder'), '이전 메시지를 불러오는 중');
  assert.match(all, /text=\{t\('mobile\.aiParts\.older'\)\}/);
  assert.equal(ko('mobile.aiParts.older'), '이전 기록을 불러오는 중');
  assert.match(all, /text=\{t\('nav\.search\.searching'\)\}/);
  assert.equal(ko('nav.search.searching'), '검색하는 중');
});

test('대화방 보내기는 낙관적: 보내는 중인 내 글은 말풍선 왼쪽에 도는 표시, 메뉴·반응이 없고, 실패하면 같은 자리에 ↻ | ✕(D-19)', async () => {
  await withServer(async (server) => {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const { pendingMessage, outItem } = await import('../../app/src/lib/outbox.js');
    const me = { id: 3, name: '나' };
    const item = outItem({ roomId: 7, body: { kind: 'chat', body: '안녕하세요', clientId: 'x' }, text: '안녕하세요', me, cid: 'c1', now: Date.parse('2026-11-29T09:00:00Z') });
    const render = (m) => renderToStaticMarkup(React.createElement(Message, {
      m, room: {}, roomId: 7, me, names: [], byId: new Map(), people: new Map(), onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop, onRetry: noop, onDiscard: noop,
    }));
    const sending = render(pendingMessage(item));
    // 최종 검토 G9: 내 글은 Mac 처럼 오른쪽 말풍선(.msg.mine). 보내는 중·실패 표시는 그대로예요.
    assert.match(sending, /<article class="msg mine pending sending" data-cid="c1"/, '번호가 없어 id 없이 cid 로');
    assert.match(sending, /class="mine-line"><span class="send-state"><i class="spin sm" aria-hidden="true"><\/i>[^]*class="mine-bubble"/, '도는 표시는 말풍선 바로 왼쪽');
    assert.doesNotMatch(sending, /메시지 메뉴|swipe-reply|class="msg-time"/, '받기 전에는 메뉴·답장 밀기·시각 없음');
    assert.doesNotMatch(sending, /<p[^>]*>보내는 중|send-note/, '아래에 줄을 더하지 않음(글이 밀리지 않게)');
    const failed = render(pendingMessage({ ...item, state: 'failed', error: '서버에 연결할 수 없어요.', code: 'offline' }));
    assert.match(failed, /class="msg mine pending failed"/);
    assert.match(failed, /class="mine-line"><span class="send-state" role="alert"><span class="send-pill"><button type="button" class="send-retry" aria-label="보내지 못했어요\. 다시 보내기">[^]*<button type="button" class="send-drop" aria-label="보내지 못한 글 삭제">[^]*class="mine-bubble"/);
    assert.doesNotMatch(failed, /다시 보내기<\/button>|send-note|서버에 연결할 수 없어요/, '글자 단추가 없고, 연결이 끊긴 것이면 까닭 줄도 없음');
    // 사람이 할 일이 있을 때만 아래 한 줄
    const why = (patch) => /<p class="send-note" role="alert">([^<]*)/.exec(render(pendingMessage({ ...item, state: 'failed', ...patch })))?.[1] || '';
    assert.equal(why({ code: 'archived', error: '보관한 채널에는 쓸 수 없어요.\n둘째 줄' }), '보관한 채널에는 쓸 수 없어요.');
    assert.equal(why({ code: 'server_busy', error: '잠시 뒤 다시 시도해 주세요.' }), '');
    // 스레드의 내 글(왼쪽 줄)은 글 오른쪽 끝에, 보낸 뒤에도 그 자리를 비워 둠
    const inThread = (m) => renderToStaticMarkup(React.createElement(Message, { m, room: {}, roomId: 7, me, names: [], byId: new Map(), people: new Map(), inThread: true, onMenu: noop, onReact: noop, onFile: noop, onRetry: noop, onDiscard: noop }));
    assert.match(inThread(pendingMessage({ ...item, state: 'failed' })), /<div class="own-line">[^]*안녕하세요[^]*<\/div><span class="send-state" role="alert">/);
    assert.match(inThread({ id: 45, cid: 'c1', roomId: 7, kind: 'chat', authorId: 3, authorName: '나', body: '안녕하세요', createdAt: '2026-11-29T09:00:01Z', reactions: [] }), /<div class="own-line">[^]*<span class="send-state" aria-hidden="true"><\/span><\/div>/);
    // 한 겹 싸인 글도 다른 사람 글과 같은 말풍선(S5P-39): 말풍선 규칙이 .msg-main 바로 아래만 보면 내 답글만 맨 글자가 돼요
    const bubbles = read('ui/room.css').match(/^[^{}\n]*:not\(\.mine\)[^{}\n]*> \.msg-body(?= \{)/gm);
    assert.equal(bubbles.length, 2);
    for (const rule of bubbles) assert.match(rule, /:is\(\.msg-main, \.own-line\) > \.msg-body$/);
    // 진짜 글이 되면(번호 + 같은 cid) 보통 글로 그려져요.
    const sent = render({ id: 41, cid: 'c1', roomId: 7, kind: 'chat', authorId: 3, authorName: '나', body: '안녕하세요', createdAt: '2026-11-29T09:00:01Z', reactions: [] });
    assert.match(sent, /<article class="msg mine swipeable" id="m-41" data-cid="c1"/);
    assert.match(sent, /class="mine-line"><time class="msg-time">/, '보낸 시각은 말풍선 왼쪽 아래');
    // 묶음 첫 글은 다른 사람 글처럼 이름 줄(오른쪽 맞춤)과 내 아바타(글 오른쪽 칸)가 있어요(Mac .msg.mine 과 같은 거울 모양).
    assert.match(sent, /<div class="msg-main"><div class="msg-head mine-head"><span class="msg-author">나<\/span><\/div>/, '말풍선 위 이름 줄');
    assert.match(sent, /<\/div><div class="msg-face" aria-hidden="true"><span class="avatar[^"]*"/, '글 오른쪽 칸에 내 아바타');
    // 채널에도 보낸 스레드 답글: 내 글에도 스레드로 가는 표시가 있어요(없으면 "파일 2개"만 보이고 파일을 볼 길이 없음)
    const copy = render({ id: 46, roomId: 7, kind: 'chat', authorId: 3, authorName: '나', body: '파일 2개', l10n: { key: 'notes.files.count', params: { n: 2 }, lang: 'ko' }, meta: { fromThread: 9, fromThreadFiles: 2 }, createdAt: '2026-11-29T09:00:01Z', reactions: [] });
    assert.match(copy, /class="from-thread"[^>]*><svg[^]*?<\/svg>스레드 답글<\/button><div class="mine-line">/);
    // 같은 분에 이어 보낸 글은 마지막 글에만 시각(stamp=false 면 시각 없음, Mac 의 markStamps 와 같음)
    const quiet = renderToStaticMarkup(React.createElement(Message, { m: { id: 42, roomId: 7, kind: 'chat', authorId: 3, authorName: '나', body: '또', createdAt: '2026-11-29T09:00:02Z', reactions: [] }, room: {}, roomId: 7, me, names: [], byId: new Map(), people: new Map(), cont: true, stamp: false, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop }));
    assert.match(quiet, /class="msg mine cont swipeable"/);
    assert.doesNotMatch(quiet, /msg-time/);
    assert.match(quiet, /<div class="msg-face" aria-hidden="true"><\/div>/, '이어진 글은 아바타 자리만 비움');
    assert.doesNotMatch(quiet, /mine-head|class="avatar/, '이어진 글은 이름 줄·아바타 없음');
    const { stampOf } = await server.ssrLoadModule('/src/ui/RoomScreen.jsx');
    const at = (t, extra = {}) => ({ id: t, kind: 'chat', authorId: 3, createdAt: `2026-11-29T09:${t}Z`, ...extra });
    assert.equal(stampOf(at('00:01'), at('00:40')), false, '같은 분에 이어 보낸 글은 다음 글에 시각');
    assert.equal(stampOf(at('00:40'), at('01:05')), true, '다음 글이 다른 분이면 시각');
    assert.equal(stampOf(at('00:01'), at('00:02', { authorId: 5 })), true, '다음 글이 다른 사람이면 시각');
    assert.equal(stampOf(at('00:01'), undefined), true, '마지막 글');
    // 남의 글은 Slack 형 그대로(왼쪽 아바타 + 이름 줄)
    const theirs = render({ id: 43, roomId: 7, kind: 'chat', authorId: 5, authorName: '회사 직원', body: '네', createdAt: '2026-11-29T09:00:03Z', reactions: [] });
    assert.match(theirs, /<article class="msg swipeable" id="m-43"/);
    assert.match(theirs, /class="msg-author[^"]*"[^>]*>회사 직원</);
    // 답장한 내 글은 원문 머리가 말풍선 안 맨 위, 반응은 말풍선 아래
    const replied = render({ id: 44, roomId: 7, kind: 'chat', authorId: 3, authorName: '나', body: '좋아요', createdAt: '2026-11-29T09:00:04Z', meta: { replyTo: 40 }, reactions: [{ emoji: '👍', users: [{ id: 5, name: '회사 직원' }] }] });
    assert.match(replied, /class="mine-bubble"><button type="button" class="reply-head"/);
    assert.match(replied, /<\/div><\/div><div class="reactions">/);
  });
  const screen = read('ui/RoomScreen.jsx');
  // 보내는 중 줄과 진짜 글의 짝 맞춤은 Mac 과 같은 규칙(@app/lib/outbox.js): 응답의 글엔 cid 를 붙이고, 이벤트가 먼저 오면 matchPending 으로 맞춰요.
  assert.match(screen, /const cid = here && \(newer\.current \|\| !behind\.current\) \? sentAs\(d\) : null;/);
  assert.match(screen, /tagCid\(next, mineId, cid\)/);
  assert.match(screen, /<React\.Fragment key=\{m\.cid \|\| m\.id\}>/, '같은 key 로 같은 자리에서 바뀜(깜빡이지 않음)');
  assert.match(read('ui/Composer.jsx'), /if \(!asking && onPost\) \{/, '일반 글은 onPost(낙관적), 질문만 기다렸다 그림');
});

// 최종 검토 G14: 앱 정보의 고객 지원·정책 링크가 12px 글자·29px 칸이었어요. 폰에서는 설정 줄(48, 오른쪽 바깥 링크 표시)로 그려요.
test('앱 정보: 고객 지원·개인정보처리방침·이용약관은 누르는 칸 44pt 이상의 설정 줄', async () => {
  await withServer(async (server) => {
    const { AboutPage } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const html = renderToStaticMarkup(React.createElement(AboutPage, { onBack: noop }));
    assert.match(html, /class="about-name">Oh! About<\/p>/);
    for (const label of ['고객 지원', '개인정보처리방침', '이용약관']) assert.match(html, new RegExp(`<button type="button" class="nav-row">[^]*?<span class="nav-title">${label}</span>`), label);
    assert.doesNotMatch(html, /service-links|about-links/);
  });
});
