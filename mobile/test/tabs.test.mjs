// 화면 이름표(routes.jsx)와 첫 화면의 쪽들(채널·DM 목록, 에이전트)·설정·알림 화면: 화면 모듈을 vite 로 불러 한 번씩 그려 봅니다(불러오기만으로 깨지지 않는지, VoiceOver 이름이 맞는지). 탭 목록·왼쪽 목록을 눌러 보는 시험은 list-root·side-menu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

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
  counts: { home: 3, channels: 3, dms: 0, approvals: 2, tasks: 2, activity: 120 }, shared: { favoritePeople: [], chatGroups: [] }, setShared: async () => {},
  groupSel: { channel: '전체', dm: '전체' }, setGroupSel: noop, recent: [], conn: { status: 'connected' }, toast: noop, me: { id: 1, name: '김하늘' },
  go: noop, back: noop, openRoom: noop, refreshAll: async () => {}, loadTurn: noop, setUser: noop, markSeen: noop, ...over,
});
const vite = () => createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });

test('화면 이름표: 알림·찾기·왼쪽 목록의 화면과 설정은 쌓이는 화면', async () => {
  const server = await vite();
  try {
    const { ROUTES } = await server.ssrLoadModule('/src/ui/routes.jsx');
    for (const name of ['home', 'search', 'profile', 'dmPick', 'groupPick', 'chatGroup', 'notifications', 'room', 'thread', 'org', 'homeAi.chat', 'channelAi.room', 'settings.account', 'decisions', 'questions', 'bookmarks', 'threads', 'calendar', 'memos', 'homeDone', 'browseChannels']) {
      assert.equal(typeof ROUTES[name], 'function', `${name} 화면`);
    }
    assert.equal(ROUTES.newChat, undefined, '옛 새 대화 화면은 없음');
    assert.equal(typeof ROUTES.settings, 'function', '설정은 왼쪽 목록의 톱니로 여는 화면');
    // 설정 화면: 뒤로 가기, 계정 줄과 로그아웃(알림 단추 없음)
    const { default: Settings } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const c = ctx();
    const settings = renderToStaticMarkup(React.createElement(Settings, { onBack: noop, room: { ...c.room, accounts: async () => [] }, push: { state: 'off' }, user: c.user, org: null, onGo: noop, toast: noop }));
    assert.match(settings, /aria-label="뒤로"/);
    assert.doesNotMatch(settings, /실험실|작업 \(베타\)|aria-label="알림/);
    assert.match(settings, /로그아웃/);
    const memoScreen = renderToStaticMarkup(ROUTES.memos({}, ctx({ user: { id: 1, features: { memos: true } } })));
    assert.match(memoScreen, /<h1>메모<\/h1>/, "왼쪽 목록의 '메모'가 여는 화면");
    assert.doesNotMatch(memoScreen, /class="cal"/, '달력은 왼쪽 목록의 달력 화면에만');
    const calendar = renderToStaticMarkup(ROUTES.calendar({}, ctx({ user: { id: 1, features: { memos: true } } })));
    assert.match(calendar, /<h1>달력<\/h1>/);
    assert.match(calendar, /<section class="cal" aria-label="달력">/, '메모를 읽는 동안에도 달력은 바로 보여요');
  } finally {
    await server.close();
  }
});

// 채널 쪽·DM 쪽: 대화를 종류별로 나눔. 거르기는 단추 하나(고르는 시트는 shared-settings), 보관한 채널 줄은 채널 쪽에만.
test('채널·DM 쪽은 그 종류만 최근 순 한 목록, 거르는 시트에는 그 종류의 그룹만, 알림 화면이 그려집니다', async () => {
  const server = await vite();
  try {
    const { default: Chats } = await server.ssrLoadModule('/src/ui/Chats.jsx');
    const groups = [{ id: 'g1', name: '섞인 그룹', roomIds: [10, 11] }, { id: 'g2', name: '사람만', roomIds: [11] }, { id: 'g3', name: '빈 그룹', roomIds: [] }];
    const c = ctx({ shared: { favoritePeople: [], chatGroups: groups } });
    const draw = (kind, over = {}) => renderToStaticMarkup(React.createElement(Chats, { c: { ...c, ...over }, kind, rooms: c.rooms, loading: false, problem: '', onOpen: noop, onRefresh: async () => {} }));
    const ch = draw('channel');
    assert.doesNotMatch(ch + draw('dm'), /<h1|type="search"|aria-label="[^"]*검색"/, '제목과 찾기는 첫 화면의 머리·아래 막대에 한 번만');
    assert.ok(ch.indexOf('제품-개발') < ch.indexOf('디자인'), '최근 순 한 목록');
    assert.doesNotMatch(ch, /마에스트로/, '채널 쪽에는 다이렉트 메시지가 없음');
    // 보관한 채널 줄은 보관한 채널을 받아 1개 이상일 때만(소유자 결정 PR-08) — 서버 그리기에서는 아직 받지 않아 없음. 자리는 목록 맨 아래(소스로 확인)
    assert.doesNotMatch(ch, /archive-name/, '받기 전·0개면 줄 없음');
    const chatsSrc = readFileSync(new URL('../src/ui/Chats.jsx', import.meta.url), 'utf8');
    assert.ok(chatsSrc.indexOf('className="archive-row"') > chatsSrc.indexOf('cards.map'), '보관한 채널은 맨 아래 한 줄');
    assert.match(ch, /aria-label="채널 거르기"/);
    // 거르는 시트의 그룹(Chats.jsx groups)은 이 쪽의 종류가 든 것과 아직 빈 것만
    const { groupsForKind } = await server.ssrLoadModule('/src/ui/navLists.js');
    assert.match(chatsSrc, /const groups = useMemo\(\(\) => groupsForKind\(allGroups, c\.rooms \|\| rooms, kind\)/);
    assert.deepEqual(['channel', 'dm'].map((kind) => groupsForKind(groups, c.rooms, kind).map((g) => g.name)), [['섞인 그룹', '빈 그룹'], ['섞인 그룹', '사람만', '빈 그룹']]);
    const dm = draw('dm');
    assert.match(dm, /마에스트로/);
    assert.doesNotMatch(dm, /제품-개발|디자인|보관한/, 'DM 쪽에는 채널·보관 줄이 없음');
    assert.match(dm, /aria-label="다이렉트 메시지 거르기"/);
    // 즐겨찾는 그룹을 고르면 그 쪽의 종류만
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
    assert.match(act, /<small><span class="work-kind warn">판정 요청<\/span> · # 제품-개발 · 김지원<\/small>/);
    assert.match(act, /<small><span class="work-kind accent">질문<\/span> · 마에스트로 · 김하늘<\/small>/, '다이렉트 메시지는 # 없이');
    assert.match(act, /activity-answer">판정하기<\/button>/);
    assert.match(act, /activity-answer">답하기<\/button>/, '받은 질문 화면과 같은 단추');
    assert.doesNotMatch(act, /회사 관리/, '관리자가 아니면 회사 관리 줄 없음');
    const { default: HomeAi } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
    const ai = renderToStaticMarkup(React.createElement(HomeAi, { room: c.room, toast: noop, active: true, onOpen: noop }));
    assert.doesNotMatch(ai, /head-more|aria-label="알림/, '알림은 왼쪽 목록에만');
    assert.match(ai, /Mac 없음/, '까닭은 맨 위 Mac 줄에');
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
      asks:[{ id: 1, userId: 5, name: '도윤', kind: 'room', targetId: 10, targetName: '제품-개발' }, { id: 2, userId: 3, name: '지민', kind: 'room', targetId: 11, targetName: '이동료' }, { id: 3, userId: 6, name: '하나', kind: 'space', targetId: 1, targetName: '회사' }],
      onOpen:noop, toast:noop,
    }));
    assert.doesNotMatch(dm, /최근 알림|회의실 예약했어요/);
    assert.match(dm, /도윤 님이 ‘제품-개발’의 이전 메시지를 보고 싶어 해요/);
    assert.match(dm, /지민 님이 이전 다이렉트 메시지를 보고 싶어 해요/);
    assert.match(dm, /하나 님이 ‘회사’의 이전 메시지를 보고 싶어 해요/);
    assert.doesNotMatch(dm, /채팅/);
    const src = readFileSync(new URL('../src/ui/Activity.jsx', import.meta.url), 'utf8');
    assert.match(src, /loadUnreadThreads\(\(method, path\) => room\.api\(method, path\)\)/, 'Mac 과 같은 한 번 묻기(@app/lib/unreadThreads.js, 시험은 app/test/unreadThreads.test.mjs)');
    assert.match(src, /const again = throttle\(load, 1500\);/);
    assert.match(src, /if \(threadsEvent\(m, canSee\)\) again\.run\(\);/);
  } finally {await server.close();}
});

test('탭 화면 읽기 이름은 보이는 배지와 같은 것을 말함(PH-006): 숫자=멘션·안 읽은 다이렉트 메시지·답을 기다리는 작업 수, 점=새 메시지, 배지가 없으면 이름만', async () => {
  const server = await vite();
  try {
    const { TabBar, tabAria } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    const names = (counts, more = {}) => [...renderToStaticMarkup(React.createElement(TabBar, { tab: 'channel', counts, onTab: noop, ...more })).matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(names({ channels: 4, mentions: 1, dms: 3, agentWaits: 2, botWaits: 1, devices: 1 }), ['채널, 나를 멘션한 메시지 1개', '다이렉트 메시지, 안 읽은 메시지 3개', '에이전트, 답을 기다리는 작업 2개', '서비스 봇, 답을 기다리는 작업 1개'], '보이는 숫자 1(멘션)을 무엇의 수인지와 함께 읽음, 안 읽은 4 가 아님');
    assert.deepEqual(names({ channels: 3, dms: 0 }), ['채널, 새 메시지 있음', '다이렉트 메시지', '에이전트', '서비스 봇']);
    assert.deepEqual(names({ channels: 0, dms: 0, activity: 9 }, { svc: false }), ['채널', '다이렉트 메시지', '에이전트']);
    const { createI18n } = await import('../../app/core/i18n/index.mjs');
    const en = createI18n('en').t;
    assert.equal(tabAria(en, 'Chats', { kind: 'count', what: 'mentions', n: 1 }), 'Chats, 1 mention of you');
    assert.equal(tabAria(en, 'Agents', { kind: 'count', what: 'tasks', n: 3 }), 'Agents, 3 tasks waiting on you');
  } finally {
    await server.close();
  }
});
