// 첫 화면(아래 탭: 홈 · 채널 · DM · 에이전트 · 설정, 2026-12)과 탭 화면들: 화면 모듈을 vite 로 불러 한 번씩 그려 봅니다(불러오기만으로 깨지지 않는지, 숫자·VoiceOver 이름이 맞는지).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};
const fakeRoom = () => ({
  on: noop, off: noop, api: async () => ({}), view: noop, keyAsks: () => [], denyAsk: noop, serverUrl: 'https://room.example.com',
  remote: { macs: [], mac: null, picked: null, on: noop, off: noop, solo: {}, room: {}, approvals: { on: noop, off: noop } },
});
const ctx = (over = {}) => ({
  room: fakeRoom(), user: { id: 1, name: '김하늘', email: 'a@example.com', title: '제품 리드' }, org: null,
  spaces: [{ id: 1, name: '전체 워크스페이스', isDefault: true }],
  rooms: [
    { id: 10, title: '제품-개발', joined: true, unread: 3, last: { body: '시안 올렸어요', authorName: '김지원', createdAt: '2026-11-23T01:00:00Z' } },
    { id: 11, title: '마에스트로', joined: true, dm: { userId: 2 }, unread: 0, last: { body: '확인했어요', createdAt: '2026-11-22T01:00:00Z' } },
    { id: 12, title: '디자인', joined: true, unread: 0, last: { body: '좋아요', createdAt: '2026-11-21T01:00:00Z' } },
  ],
  listState: { loading: false, problem: '' }, turn: { list: { decisions: [{}], questions: [] } }, notices: [], asks: [],
  counts: { home: 3, channels: 3, dms: 0, approvals: 2, activity: 120 }, shared: { favoritePeople: [], chatGroups: [] }, setShared: async () => {},
  groupSel: { channel: '전체', dm: '전체' }, setGroupSel: noop, recent: [], conn: { status: 'connected' }, toast: noop, me: { id: 1, name: '김하늘' },
  go: noop, back: noop, openRoom: noop, refreshAll: async () => {}, loadTurn: noop, setUser: noop, markSeen: noop, ...over,
});
const vite = () => createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });

test('첫 화면의 탭은 홈 · 채널 · DM · 에이전트 · 설정 순서(알림은 탭이 아님), 탭마다 숫자와 VoiceOver 이름이 붙음', async () => {
  const server = await vite();
  try {
    const { ROUTES } = await server.ssrLoadModule('/src/ui/routes.jsx');
    for (const name of ['home', 'profile', 'dmPick', 'groupPick', 'chatGroup', 'notifications', 'room', 'thread', 'org', 'homeAi.chat', 'channelAi.room', 'settings.account']) {
      assert.equal(typeof ROUTES[name], 'function', `${name} 화면`);
    }
    assert.equal(ROUTES.newChat, undefined, '옛 새 대화 화면은 없음');
    for (const name of ['decisions', 'questions', 'bookmarks']) assert.equal(typeof ROUTES[name], 'function', `${name}: 알림 화면의 "목록으로 보기"로 들어가는 목록 화면`);
    assert.equal(ROUTES.settings, undefined, '설정은 탭이라 따로 쌓는 화면이 없음');
    const { default: Tabs, TABS } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    assert.deepEqual(TABS.map((t) => ko(t.label)), ['홈', '채널', 'DM', '에이전트', '설정']);
    assert.deepEqual(TABS.map((t) => t.count || ''), ['home', 'channels', 'dms', 'approvals', ''], '탭 숫자: 홈 = 안 읽은 것 전체, 채널·DM = 그 종류, 에이전트 = 승인 요청');
    const html = renderToStaticMarkup(React.createElement(Tabs, { c: ctx(), active: true }));
    assert.match(html, /<h1 class="big-title">홈<\/h1>/, '처음에는 홈 탭');
    assert.match(html, /<h1 class="big-title">채널<\/h1>/, '채널 목록은 숨겨 둔 채 살려 둠(찾기·스크롤 자리 보존)');
    assert.match(html, /<h1 class="big-title">다이렉트 메시지<\/h1>/, 'DM 탭의 큰 제목은 다이렉트 메시지');
    assert.match(html, /aria-label="홈"/, '홈은 안 읽은 수로 배지가 없으니 읽기에도 숫자 없음(PH-006)');
    assert.match(html, /aria-label="채널, 새 메시지 있음"/, '채널은 멘션이 없으면 회색 점 → 읽기도 새 메시지 있음(PH-006)');
    assert.match(html, /aria-label="다이렉트 메시지"/, '탭 글자는 DM, 읽어 주는 이름은 다이렉트 메시지');
    assert.match(html, /<span class="tab-label" aria-hidden="true">DM<\/span>/);
    assert.match(html, /aria-label="에이전트, 승인 요청 2개"/);
    assert.match(html, /aria-label="설정"/, '설정 탭에는 숫자가 없음');
    assert.doesNotMatch(html, /aria-label="활동|aria-label="채팅|β|tab-beta|베타/);
    assert.match(html, /grid-template-columns:repeat\(5, minmax\(0, 1fr\)\)/);
    const bar = html.slice(html.indexOf('class="tabbar"'));
    assert.ok(['홈', '채널', '다이렉트 메시지', '에이전트', '설정'].map((l) => bar.indexOf(`aria-label="${l}`)).every((i, k, arr) => i > 0 && (k === 0 || i > arr[k - 1])), '탭 순서');
    // 알림 단추: 홈 머리줄 맨 오른쪽 한 곳(B2), 숫자는 예전 활동 탭 숫자(100 이 넘으면 99+)
    const bells = html.match(/<div class="toolbar-side">[\s\S]*?<\/div>/g).filter((side) => /aria-label="알림, 120개"/.test(side));
    assert.equal(bells.length, 1, '알림 단추는 홈 머리줄에만');
    for (const side of bells) assert.match(side, /class="icon-btn notice-bell"[^>]*aria-label="알림, 120개"><svg[\s\S]*?<span class="icon-badge" aria-hidden="true">99\+<\/span><\/button><\/div>$/, '알림 단추는 머리줄 맨 오른쪽');
    assert.match(html, /aria-label="새 채널"/);
    assert.match(html, /aria-label="새 다이렉트 메시지"/);
    // 설정 탭의 화면: 큰 제목 "설정", 뒤로 가기 없음, 계정 줄과 로그아웃(알림 단추 없음)
    const { default: Settings } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const c = ctx();
    const settings = renderToStaticMarkup(React.createElement(Settings, { tab: true, room: { ...c.room, accounts: async () => [] }, push: { state: 'off' }, user: c.user, org: null, onGo: noop, toast: noop }));
    assert.match(settings, /<h1 class="big-title">설정<\/h1>/);
    assert.doesNotMatch(settings, /aria-label="뒤로"|실험실|작업 \(베타\)|aria-label="알림/);
    assert.match(settings, /로그아웃/);
  } finally {
    await server.close();
  }
});

test('홈 탭(D3): 숫자 카드(이름·숫자만) 다음 채널 · 다이렉트 메시지 · 에이전트(각각 최근 5개, 안 읽은 방도 함께), 안 읽은 것·서비스 봇 섹션 없음, 내 메모는 맨 아래 한 줄', async () => {
  const server = await vite();
  try {
    const { default: Home } = await server.ssrLoadModule('/src/ui/Home.jsx');
    const { ApprovalContext } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const rooms = [
      { id: 10, title: '제품-개발', joined: true, unread: 3, last: { body: '시안', createdAt: '2026-11-23T01:00:00Z' } },
      { id: 11, title: '마에스트로', joined: true, dm: { userId: 2 }, unread: 1, last: { body: '확인', createdAt: '2026-11-24T01:00:00Z' } },
      { id: 12, title: '디자인', joined: true, unread: 0, last: { body: '좋아요', createdAt: '2026-11-21T01:00:00Z' } },
      { id: 13, title: '조용한-방', joined: true, unread: 5, muted: true, last: { body: '쉿', createdAt: '2026-11-25T01:00:00Z' } },
      ...[1, 2, 3, 4, 5].map((n) => ({ id: 20 + n, title: `옛-채널-${n}`, joined: true, unread: 0, last: { body: '예전', createdAt: `2026-11-0${n}T01:00:00Z` } })),
    ];
    const approvals = { list: [{ id: 'a1', ai: 'claude', tool: 'Bash', kind: 'tool', canRespond: true, scope: { kind: 'room', roomId: 11 }, roomTitle: '마에스트로' }], open: noop };
    const draw = (over) => renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: approvals },
      React.createElement(Home, { c: ctx({ rooms, recent: [12, 10, 99], ...over }), active: false, onOpenTask: noop })));
    const oldServer = draw({ user: { id: 1, features: { sealed: true } } });
    assert.doesNotMatch(oldServer, /<span class="nav-title">내 메모<\/span>/, '메모를 모르는 서버에서는 내 메모 줄이 없어요');
    const html = draw({ user: { id: 1, features: { memos: true } } });
    assert.match(html, /<h1 class="big-title">홈<\/h1>/);
    const at = (t) => html.indexOf(`<h2><span class="home-group-t">${t}`);
    assert.doesNotMatch(html, /aria-label="새 메모"/, '홈에는 메모 쓰기 칸이 없어요(내 메모 화면에)');
    assert.ok(html.indexOf('<span class="nav-title">내 메모</span>') > at('에이전트'), '내 메모는 맨 아래 한 줄');
    assert.ok(html.indexOf('<span class="nav-title">내 메모</span>') < html.indexOf('<span class="nav-title">북마크</span>'));
    assert.doesNotMatch(html, /home-group-t">(안 읽은 것|서비스 봇|내 메모)/, '안 읽은 것·서비스 봇 섹션은 폰 홈에 없어요(D3)');
    assert.ok(at('채널') >= 0 && at('채널') < at('다이렉트 메시지') && at('다이렉트 메시지') < at('에이전트'), '섹션 차례: 채널 > 다이렉트 메시지 > 에이전트');
    const channels = html.slice(at('채널'), at('다이렉트 메시지'));
    assert.equal((channels.match(/class="room-row/g) || []).length, 5, '채널은 최근 5개');
    assert.match(channels, /제품-개발/, '안 읽은 방도 채널 묶음에(배지로)');
    assert.match(channels, /조용한-방/);
    assert.doesNotMatch(channels, /옛-채널-1|옛-채널-2|마에스트로/, '오래된 채널·다이렉트 메시지는 빼요');
    assert.match(html.slice(at('다이렉트 메시지'), at('에이전트')), /마에스트로/);
    assert.doesNotMatch(html, /<h2><span class="home-group-t">(승인 요청|나에게 온 질문)/, '카드와 같은 일을 묶음으로 또 보이지 않아요(U-100)');
    assert.doesNotMatch(html, /home-ask-allow/, '홈에는 결정 단추가 없어요(D-2)');
    assert.match(html, /<h2><span class="home-group-t">에이전트<\/span><\/h2>/, "빈 묶음은 '모두 보기'·0 을 숨겨요(U-100)");
    assert.match(html, /<h2><span class="home-group-t">채널<\/span><span class="home-group-n">\d+<\/span><button type="button" class="home-group-link" aria-label="채널 모두 보기">모두 보기/, '묶음 링크는 Mac 홈과 같은 말(모두 보기)');
    assert.match(html, /class="home-stat-unknown">—<\/b>/, 'Mac 이 꺼져 있으면 에이전트 숫자는 — 만(U-101)');
    assert.doesNotMatch(html, /<span>Mac이 켜지면 보여요<\/span>/, '숫자 카드에 풀이 줄 없음(D3)');
    assert.match(html, /<button type="button" class="home-stat-c" aria-label="[^"]+"><small>답을 기다리는 작업<\/small><b class="home-stat-unknown">—<\/b><\/button>/);
    assert.match(html, /<span class="nav-title">북마크<\/span>/, '북마크는 홈 맨 아래(U-107)');
    assert.match(html, /aria-label="알림, 120개"/);
    const empty = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list: [], open: noop } },
      React.createElement(Home, { c: ctx({ rooms: [], recent: [] }), active: false, onOpenTask: noop })));
    assert.doesNotMatch(empty, /안 읽은 것이 없어요/);
    assert.match(empty, /참여한 채널이 없어요/);
    assert.match(empty, /다이렉트 메시지가 없어요/);
    assert.match(empty, /최근 작업이 없어요\.<button type="button" class="link-btn home-empty-act">새 작업<\/button>/, 'Mac 홈처럼 빈 묶음에서 바로 만들기');
    assert.match(empty, /참여한 채널이 없어요\.?<button type="button" class="link-btn home-empty-act">새 채널<\/button>/);
    const teamRooms = Array.from({ length: 7 }, (_, i) => ({ id: 40 + i, spaceId: 8, title: `시험 채널 ${i}`, joined: true, unread: 1 }));
    const otherRoom = { id: 77, spaceId: 9, title: '다른 팀 방', joined: true, unread: 2 };
    const macRoom = { ...fakeRoom(), remote: { ...fakeRoom().remote, mac: { sid: 'm1' }, macs: [{ sid: 'm1' }] } };
    const team = ctx({ room: macRoom, rooms: [...teamRooms, otherRoom], space: { id: 8, memberIds: [] } });
    const requests = Array.from({ length: 7 }, (_, i) => ({ ...approvals.list[0], id: i + 1 }));
    // Mac 이 목록에 있어도 작업 목록을 한 번도 받지 못했으면(답하지 않음) 숫자 대신 '—'(PH-020)
    const silent = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list: [], open: noop } },
      React.createElement(Home, { c: ctx({ room: macRoom, rooms: [], turn: { status: 'ready', list: { decisions: [], questions: [] } } }), active: false, onOpenTask: noop })));
    assert.match(silent, /<small>답을 기다리는 작업<\/small><b class="home-stat-unknown">—<\/b>/, '받은 적 없으면 0 이 아니라 —');
    assert.match(silent, /<small>오늘 끝난 작업<\/small><b class="home-stat-unknown">—<\/b>/);
    assert.doesNotMatch(silent, /시작 목록/, '모르는 숫자가 있으면 시작 목록 대신 카드');
    const { keepTasks } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
    keepTasks(macRoom, 'm1', []); // 이 Mac 에서 작업 목록을 한 번 받음
    const teamHome = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list: requests, open: noop } },
      React.createElement(Home, { c: team, active: false, onOpenTask: noop })));
    assert.doesNotMatch(teamHome, /다른 팀 방/);
    const channelCard = teamHome.split('<h2><span class="home-group-t">채널')[1].split('<h2><span class="home-group-t">')[0];
    assert.equal((channelCard.match(/class="room-row/g) || []).length, 5);
    assert.match(channelCard, /모두 보기/);
    assert.equal((teamHome.match(/class="home-ask"/g) || []).length, 0, '승인 요청은 카드 하나로만(누르면 승인 요청 화면)');
    assert.match(teamHome, /<small>답을 기다리는 작업<\/small><b class="acc">/, 'Mac 이 켜져 있으면 숫자');
    assert.doesNotMatch(teamHome, /<span>승인 7<\/span>|home-stat-two/, '종류별 풀이 줄은 적지 않아요(D3)');
    const zero = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list: [], open: noop } },
      React.createElement(Home, { c: ctx({ room: macRoom, rooms: [], turn: { status: 'ready', list: { decisions: [], questions: [] } } }), active: false, onOpenTask: noop })));
    assert.match(zero, /시작 목록/, '숫자가 모두 0 이면 시작 목록 카드(Mac 과 같은 항목)');
    assert.match(zero, /첫 에이전트 작업 열기/);
    assert.doesNotMatch(zero, /home-stat-c/);
    const { ROUTES } = await server.ssrLoadModule('/src/ui/routes.jsx');
    const allRoute = ROUTES.homeUnread({ active: true }, team);
    assert.equal(allRoute.props.active, true);
    const allUnread = renderToStaticMarkup(allRoute);
    assert.match(allUnread, /<h1 tabindex="-1">안 읽은 메시지<\/h1>/i, "화면 제목 = 홈 카드 이름(PX-037)");
    assert.equal((allUnread.match(/class="room-row/g) || []).length, 7);
    assert.doesNotMatch(allUnread, /다른 팀 방/);
    const memoScreen = renderToStaticMarkup(ROUTES.memos({}, ctx({ user: { id: 1, features: { memos: true } } })));
    assert.match(memoScreen, /<h1>내 메모<\/h1>/, "홈 '내 메모' 줄이 여는 화면");
    assert.match(memoScreen, /aria-label="새 메모"/);
  } finally {
    await server.close();
  }
});

// 채널 탭·DM 탭: 예전 대화 탭의 한 목록을 종류별로 나눔. 칩은 [전체][안 읽음 n] + 그 탭의 종류가 든 즐겨찾는 그룹, 보관한 채널 줄은 채널 탭에만.
test('채널 탭·DM 탭은 그 종류만 최근 순 한 목록, 칩은 전체·안 읽음·그 종류의 그룹이고 알림 화면이 그려집니다', async () => {
  const server = await vite();
  try {
    const { default: Chats } = await server.ssrLoadModule('/src/ui/Chats.jsx');
    const groups = [{ id: 'g1', name: '섞인 그룹', roomIds: [10, 11] }, { id: 'g2', name: '사람만', roomIds: [11] }, { id: 'g3', name: '빈 그룹', roomIds: [] }];
    const c = ctx({ shared: { favoritePeople: [], chatGroups: groups } });
    const draw = (kind, over = {}) => renderToStaticMarkup(React.createElement(Chats, { c: { ...c, ...over }, kind, rooms: c.rooms, loading: false, problem: '', onOpen: noop, onRefresh: async () => {} }));
    const ch = draw('channel');
    assert.match(ch, /<h1 class="big-title">채널<\/h1>/);
    assert.ok(ch.indexOf('제품-개발') < ch.indexOf('디자인'), '최근 순 한 목록');
    assert.doesNotMatch(ch, /마에스트로/, '채널 탭에는 다이렉트 메시지가 없음');
    // 보관한 채널 줄은 보관한 채널을 받아 1개 이상일 때만(소유자 결정 PR-08) — 서버 그리기에서는 아직 받지 않아 없음. 자리는 목록 맨 아래(소스로 확인)
    assert.doesNotMatch(ch, /archive-name/, '받기 전·0개면 줄 없음');
    assert.match(ch, /<span class="browse-row-name">채널 둘러보기<\/span>/, '채널 탭 끝의 채널 둘러보기 줄(공개 채널 찾아 참여)');
    const chatsSrc = readFileSync(new URL('../src/ui/Chats.jsx', import.meta.url), 'utf8');
    assert.ok(chatsSrc.indexOf('className="archive-row"') > chatsSrc.indexOf('cards.map'), '보관한 채널은 맨 아래 한 줄');
    assert.match(ch, /aria-label="채널 거르기"/);
    assert.match(ch, /<span class="chat-chip-name">안 읽음<\/span><span class="chat-chip-count">1<\/span>/);
    assert.doesNotMatch(ch, /<span class="chat-chip-name">(그룹|다이렉트)<\/span>/, '그룹·다이렉트 칩은 탭이 맡아 빠짐');
    assert.match(ch, /aria-label="섞인 그룹 그룹, 안 읽은 메시지 3개\./, '섞인 그룹은 이 탭 종류의 방만 셈');
    assert.match(ch, /aria-label="빈 그룹 그룹\./, '아직 방이 없는 그룹은 두 탭 모두에');
    assert.doesNotMatch(ch, /사람만/, '이 종류가 없는 그룹은 빠짐');
    assert.match(ch, /aria-label="새 그룹"/);
    assert.match(ch, /placeholder="채널 이름으로 거르기"/);
    const dm = draw('dm');
    assert.match(dm, /<h1 class="big-title">다이렉트 메시지<\/h1>/);
    assert.match(dm, /마에스트로/);
    assert.doesNotMatch(dm, /제품-개발|디자인|보관한/, 'DM 탭에는 채널·보관 줄이 없음');
    assert.match(dm, /aria-label="다이렉트 메시지 거르기"/);
    assert.match(dm, /사람만/);
    assert.match(dm, /섞인 그룹/);
    assert.match(dm, /placeholder="이름으로 거르기"/);
    // 즐겨찾는 그룹을 고르면 그 탭의 종류만
    const picked = draw('channel', { groupSel: { channel: 'g1', dm: '전체' } });
    assert.match(picked, /제품-개발/);
    assert.doesNotMatch(picked, /마에스트로|디자인/);
    const { default: Activity } = await server.ssrLoadModule('/src/ui/Activity.jsx');
    const activityCtx = ctx({ turn: { list: {
      decisions: [{ messageId: 100, roomId: 10, title: '배포 승인', roomTitle: '제품-개발', from: '김지원' }],
      questions: [{ messageId: 101, roomId: 11, title: '확인해 주세요', roomTitle: '마에스트로', from: '김하늘' }],
    } } });
    const act = renderToStaticMarkup(React.createElement(Activity, { c: activityCtx, onBack: noop }));
    assert.match(act, /<div class="bar-title"><h1>알림<\/h1><\/div>/, '밀어 넣은 알림 화면은 다른 하위 화면처럼 가운데 제목');
    assert.doesNotMatch(act, /big-title/);
    assert.match(act, /aria-label="뒤로"/, '알림은 쌓이는 화면이라 뒤로 단추');
    assert.match(act, /배포 승인/);
    assert.match(act, /# 제품-개발 · 김지원/);
    assert.match(act, /<small>마에스트로 · 김하늘<\/small>/, '다이렉트 메시지는 # 없이');
    assert.match(act, /직접 답하기/);
    assert.doesNotMatch(act, /회사 관리/, '관리자가 아니면 회사 관리 줄 없음');
    const { default: HomeAi } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
    const ai = renderToStaticMarkup(React.createElement(HomeAi, { room: c.room, toast: noop, active: true, onOpen: noop }));
    // Mac 이 꺼져도 새 작업 단추는 자리를 지키고 흐리게 막아 둬요(까닭은 큰 제목 아래 Mac 줄, B7)
    assert.match(ai, /<button type="button" class="icon-btn" aria-label="새 작업" disabled="">/, 'Mac이 연결되지 않으면 새 작업 단추는 흐리게 막아 둠(B7)');
    assert.doesNotMatch(ai, /aria-label="알림/, '알림 단추(종)는 홈에만(B2)');
    assert.match(ai, /<span>Mac 없음<\/span>/);
    assert.doesNotMatch(ai, /<textarea/, 'Mac이 연결되지 않으면 본문 입력창을 만들지 않음');
  } finally {
    await server.close();
  }
});


test('알림 화면: 최근 알림 묶음 없이 처리하거나 읽을 것만, 새 답글 스레드는 Mac 과 같은 API 한 번으로', async () => {
  const server = await createServer({root:here,logLevel:'silent',server:{middlewareMode:true,hmr:false},appType:'custom'});
  try {
    const { NoticeSections } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    const rooms = [{ id: 10, title: '제품-개발' }, { id: 11, title: '이동료', dm: { userId: 3 } }];
    const dm = renderToStaticMarkup(React.createElement(NoticeSections, {
      room:fakeRoom(), rooms, notices:[{kind:'chat',from:'이동료',roomId:11,messageId:21,roomTitle:'이동료',body:'회의실 예약했어요',at:Date.now()}],
      asks:[{ id: 1, name: '도윤', kind: 'room', targetId: 10, targetName: '제품-개발' }, { id: 2, name: '지민', kind: 'room', targetId: 11, targetName: '이동료' }, { id: 3, name: '하나', kind: 'space', targetId: 1, targetName: '회사' }],
      onOpen:noop, toast:noop,
    }));
    assert.doesNotMatch(dm, /최근 알림|회의실 예약했어요/);
    assert.match(dm, /‘제품-개발’ 채널의 메시지를 보려는 요청/);
    assert.match(dm, /이동료 님과의 다이렉트 메시지를 보려는 요청/);
    assert.match(dm, /‘회사’ 워크스페이스의 메시지를 보려는 요청/);
    assert.doesNotMatch(dm, /채팅/);
    const src = readFileSync(new URL('../src/ui/Activity.jsx', import.meta.url), 'utf8');
    assert.match(src, /loadUnreadThreads\(\(method, path\) => room\.api\(method, path\)\)/, 'Mac 과 같은 한 번 묻기(@app/lib/unreadThreads.js, 시험은 app/test/unreadThreads.test.mjs)');
    assert.match(src, /const again = throttle\(load, 1500\);/);
    assert.match(src, /if \(threadsEvent\(m, canSee\)\) again\.run\(\);/);
  } finally {await server.close();}
});

test('탭 배지(글라스 시안): 빨간 숫자는 멘션·승인만, 회색 점은 새 글만, 홈은 내 차례일 때 빨간 점', async () => {
  const server = await vite();
  try {
    const { tabMark } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    assert.deepEqual(tabMark('home', { home: 5, turn: 0 }), null, '안 읽은 수만으로는 홈에 배지 없음');
    assert.deepEqual(tabMark('home', { turn: 2 }), { kind: 'red-dot' });
    assert.deepEqual(tabMark('channels', { channels: 4, mentions: 1 }), { kind: 'count', what: 'mentions', n: 1 });
    assert.deepEqual(tabMark('channels', { channels: 4 }), { kind: 'dot' });
    assert.deepEqual(tabMark('dms', { dms: 3 }), { kind: 'dot' });
    assert.deepEqual(tabMark('ai', { approvals: 2 }), { kind: 'count', what: 'approvals', n: 2 });
    assert.equal(tabMark('settings', { approvals: 2 }), null);
  } finally {
    await server.close();
  }
});

test('탭 화면 읽기 이름은 보이는 배지와 같은 것을 말함(PH-006): 숫자=멘션·승인 수, 회색 점=새 메시지, 홈 빨간 점=내 차례', async () => {
  const server = await vite();
  try {
    const { TabBar } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    const html = renderToStaticMarkup(React.createElement(TabBar, { tab: 'home', counts: { home: 9, turn: 2, channels: 4, mentions: 1, dms: 3, approvals: 2 }, onTab: noop }));
    assert.match(html, /aria-label="홈, 내 차례 있음"/);
    assert.match(html, /aria-label="채널, 나를 멘션한 메시지 1개"/, '보이는 숫자 1(멘션)을 무엇의 수인지와 함께 읽음, 안 읽은 4 가 아님');
    assert.doesNotMatch(html, /채널, 4개/);
    assert.match(html, /aria-label="다이렉트 메시지, 새 메시지 있음"/);
    assert.match(html, /aria-label="에이전트, 승인 요청 2개"/);
    const { tabAria } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    const { createI18n } = await import('../../app/core/i18n/index.mjs');
    const en = createI18n('en').t;
    assert.equal(tabAria(en, 'Channels', { kind: 'count', what: 'mentions', n: 1 }), 'Channels, 1 mention of you');
    assert.equal(tabAria(en, 'Agents', { kind: 'count', what: 'approvals', n: 3 }), 'Agents, 3 approval requests');
    const none = renderToStaticMarkup(React.createElement(TabBar, { tab: 'home', counts: { home: 9, channels: 0, dms: 0 }, onTab: noop }));
    assert.match(none, /aria-label="홈"/, '배지가 없으면 이름만');
  } finally {
    await server.close();
  }
});
