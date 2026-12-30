// 폰 화면 번역(Task 5.1a): 첫 화면·목록·방(글·입력칸)·찾기·알림·승인을 en 과 ko 로 그려 영어 제목과 한글 없음, ko 는 원래 글 그대로를 확인해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};
const hangul = /[가-힣]/;
const textOf = (html) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const attrs = (html) => (html.match(/(?:aria-label|placeholder|title)="[^"]*"/g) || []).join(' ');

async function withScreens(run) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const draw = (locale, element) => { setLocale(locale); return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, element)); };
    await run(server, draw);
    setLocale('ko');
  } finally { await server.close(); }
}

const fakeRoom = () => ({
  on: noop, off: noop, api: async () => ({}), view: noop, keyAsks: () => [], denyAsk: noop, serverUrl: 'https://room.example.com',
  remote: { macs: [], mac: null, picked: null, on: noop, off: noop, solo: {}, room: {}, approvals: { on: noop, off: noop } },
});
const people = {
  en: { me: 'Hana Kim', other: 'Jiwon', ch: 'product-dev', dm: 'Maestro', last: 'Posted the mockup' },
  ko: { me: '김하늘', other: '김지원', ch: '제품-개발', dm: '마에스트로', last: '시안 올렸어요' },
};
const ctx = (p, over = {}) => ({
  room: fakeRoom(), user: { id: 1, name: p.me, email: 'a@example.com', title: 'Lead', features: { memos: true } }, org: null,
  spaces: [{ id: 1, name: 'All', isDefault: true }],
  rooms: [
    { id: 10, title: p.ch, joined: true, unread: 3, last: { body: p.last, authorName: p.other, createdAt: '2026-11-23T01:00:00Z' } },
    { id: 11, title: p.dm, joined: true, dm: { userId: 2 }, unread: 1, last: { body: 'Got it', createdAt: '2026-11-24T01:00:00Z' } },
  ],
  listState: { loading: false, problem: '' }, turn: { status: 'ready', list: { decisions: [], questions: [] } }, notices: [], asks: [],
  counts: { channels: 3, dms: 1, tasks: 2, activity: 4 }, shared: { favoritePeople: [], chatGroups: [] }, setShared: async () => {},
  groupSel: { channel: 'all', dm: 'all' }, setGroupSel: noop, recent: [], conn: { status: 'connected' }, toast: noop, me: { id: 1, name: p.me },
  go: noop, back: noop, openRoom: noop, refreshAll: async () => {}, loadTurn: noop, setUser: noop, markSeen: noop, ...over,
});

test('첫 화면(ListRoot·아래 탭·왼쪽 목록): en 은 영어 제목에 한글이 없고(글 표시줄 기준), ko 는 원래 글 그대로', async () => {
  await withScreens(async (server, draw) => {
    const { default: ListRoot } = await server.ssrLoadModule('/src/ui/ListRoot.jsx');
    const { TabBar } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    const { default: SideShell } = await server.ssrLoadModule('/src/ui/SideMenu.jsx');
    const home = (p) => {
      const c = ctx(p, { tab: 'channel', openSide: noop });
      return React.createElement(SideShell, { c, open: true, setOpen: noop, root: true },
        React.createElement(ListRoot, { c, active: true }),
        React.createElement(TabBar, { tab: 'channel', counts: { dms: 1, agentWaits: 2 }, onTab: noop }));
    };
    const all = (html) => `${textOf(html)} ${attrs(html)}`;
    const en = all(draw('en', home(people.en)));
    for (const s of ['Channels', 'Direct messages, 1 unread message', 'Agents, 2 tasks waiting on you', 'Settings', 'Search', 'Browse channels', 'Open list', 'New channel', 'product-dev']) assert.ok(en.includes(s), s);
    assert.doesNotMatch(en, hangul);
    const ko = all(draw('ko', home(people.ko)));
    for (const s of ['채널', '다이렉트 메시지, 안 읽은 메시지 1개', '에이전트, 답을 기다리는 작업 2개', '설정', '검색', '채널 둘러보기', '목록 열기', '새 채널', '제품-개발']) assert.ok(ko.includes(s), s);
  });
});

test('방 글과 입력칸(Message·Composer): en 은 영어, ko 는 원래 글', async () => {
  await withScreens(async (server, draw) => {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const { default: Composer } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    const members = new Map([[1, { name: 'A' }], [2, { name: 'B' }]]);
    const deleted = { id: 3, kind: 'chat', authorId: 2, authorName: 'Jiwon', body: '', deleted: true, createdAt: '2026-11-23T01:06:00Z' };
    const own = { id: 2, kind: 'chat', authorId: 1, authorName: 'Hana Kim', body: 'Looks good', createdAt: '2026-11-23T01:05:00Z' };
    const joined = { id: 4, kind: 'system', authorId: 2, authorName: 'Jiwon', body: '', meta: { event: 'member_join' }, createdAt: '2026-11-23T01:07:00Z' };
    const row = (m) => React.createElement(Message, { m, me: { id: 1 }, members, rooms: [], onOpen: noop, onProfile: noop, roomId: 10 });
    const state = { text: '', replyTo: null, askTo: null, busy: false, error: '', files: [] };
    const draft = { subscribe: () => () => {}, snapshot: () => state, edit() {} };
    const box = React.createElement(Composer, { room: {}, roomId: 1, draft, members: [], me: { id: 1 }, onSend() {}, onOpenFile() {}, toast() {} });
    const en = draw('en', React.createElement(React.Fragment, null, row(deleted), row(own), row(joined), box));
    assert.match(en, /This message was deleted\./);
    // 누가 지웠든 가운데 한 줄: 이름 줄·말풍선 없이
    assert.match(en, /<div class="msg-center" id="m-3"><p class="msg-center-line">This message was deleted\. · /);
    // 채널 안내 줄(들어옴 등)도 지운 글과 같은 가운데 한 줄(r3: 사람 글만 왼쪽·오른쪽)
    assert.match(en, /<div class="msg-center" id="m-4"><p class="msg-center-line">[^<]*Jiwon[^<]*<\/p><\/div>/);
    assert.doesNotMatch(en, /msg-system/);
    assert.match(en, /Looks good/);
    assert.match(en, /placeholder="Message"/);
    assert.match(en, /aria-label="Add"/); // Mac 입력칸과 같은 도구 줄 [+](composer.add)
    assert.match(en, /aria-label="Send"/);
    assert.doesNotMatch(en, hangul);
    const ko = draw('ko', React.createElement(React.Fragment, null, row(deleted), box));
    assert.match(ko, /삭제된 메시지예요\./);
    assert.match(ko, /placeholder="메시지 입력"/);
    assert.match(ko, /aria-label="넣기"/);
    assert.match(ko, /aria-label="보내기"/);
  });
});

test('찾기(Search·MessageHits): 결과 묶음 제목과 안내가 영어/한국어로', async () => {
  await withScreens(async (server, draw) => {
    const { default: Search, MessageHits } = await server.ssrLoadModule('/src/ui/Search.jsx');
    const hit = (p) => ({ roomId: 10, id: 5, authorName: p.other, roomTitle: p.ch, preview: 'mockup', createdAt: '2026-11-23T01:00:00Z' });
    const hits = (locale) => draw(locale, React.createElement(MessageHits, { hits: [hit(people[locale])], query: 'mockup', c: { openRoom: noop } }));
    const idle = (locale) => draw(locale, React.createElement(Search, { c: { rooms: [], space: null, go: noop, openRoom: noop }, onClose: noop, onTab: noop }));
    const en = hits('en') + idle('en');
    assert.match(en, /1 message/);
    assert.match(en, /Cancel/);
    assert.match(en, /placeholder="Ask or search anything"/);
    assert.doesNotMatch(textOf(en), hangul);
    const ko = hits('ko') + idle('ko');
    assert.match(ko, /메시지 1개/);
    assert.match(ko, /취소/);
    assert.match(ko, /placeholder="무엇이든 묻거나 검색"/);
  });
});

test('알림 화면(Activity)과 질문 목록(TurnList): en 은 영어, ko 는 원래 글', async () => {
  await withScreens(async (server, draw) => {
    const { default: Activity } = await server.ssrLoadModule('/src/ui/Activity.jsx');
    const { ApprovalContext } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const { TurnList } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    const approvals = { list: [], open: noop, respond: noop };
    const screen = (locale) => {
      const p = people[locale];
      const c = ctx(p, {
        turn: { status: 'ready', list: { decisions: [{ roomId: 10, messageId: 3, title: 'Pick a date', roomTitle: p.ch, from: p.other }], questions: [{ roomId: 10, messageId: 4, title: 'Which build?', roomTitle: p.ch, from: p.other }] } },
        alertThreads: [{ roomId: 10, threadId: 3, body: 'Thread text', unread: 2, lastAt: '2026-11-23T01:00:00Z' }],
        alertAgents: [{ key: 'k', ai: 'claude', name: 'Fix the build', cwd: '' }],
        asks: [{ id: 'q1', name: 'Dana', type: 'trust' }], user: { id: 1, orgAdmin: true },
      });
      return draw(locale, React.createElement(ApprovalContext.Provider, { value: approvals }, React.createElement(React.Fragment, null, React.createElement(Activity, { c, active: true }), React.createElement(TurnList, { c, kind: 'question' }))));
    };
    const en = screen('en');
    // B9: 종류별 묶음 제목(내 차례·스레드 n·에이전트 n)과 "목록으로 보기" 없이 시간 순 한 목록
    for (const s of ['Notifications', 'Decision request', 'Decide', 'Question', 'Reply', '2 new replies', 'New reply', 'Requests to view messages', 'Decline', 'User management']) assert.ok(textOf(en).includes(s), s);
    for (const s of ['Your turn', 'Threads 1', 'Agents 1', 'View lists']) assert.ok(!textOf(en).includes(s), s);
    assert.doesNotMatch(textOf(en), hangul);
    const ko = screen('ko');
    for (const s of ['알림', '판정 요청', '판정하기', '질문', '답하기', '새 답글 2', '새 답변', '메시지 보기 요청', '거절', '사용자 관리']) assert.ok(textOf(ko).includes(s), s);
  });
});

test('승인 시트(ApprovalSheet): 단추와 안내가 영어/한국어로', async () => {
  await withScreens(async (server, draw) => {
    const { ApprovalSheet } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const a = { id: 'a1', ai: 'claude', tool: 'Bash', kind: 'tool', canRespond: true, detail: 'npm test', scope: { kind: 'room', roomId: 10 }, roomTitle: 'product-dev' };
    const sheet = (locale) => draw(locale, React.createElement(ApprovalSheet, { a, rooms: [], onClose: noop, onRespond: noop }));
    const en = textOf(sheet('en'));
    for (const s of ['Run this command?', 'Claude Code', 'product-dev', 'npm test', 'Details']) assert.ok(en.includes(s), s);
    assert.doesNotMatch(en, hangul);
    const ko = textOf(sheet('ko'));
    for (const s of ['이 명령을 실행할까요?', 'Claude Code', '‘product-dev’', 'npm test', '자세히']) assert.ok(ko.includes(s), s);
    // 단추는 시트 아래 자리(SheetFooter)에 그려져 여기(서버 그리기)에는 안 나와요 → 사전 키와 두 언어의 말로 확인
    const src = readFileSync(new URL('../src/ui/Approvals.jsx', import.meta.url), 'utf8');
    const { createI18n } = await import('../../app/core/i18n/index.mjs');
    for (const [key, e, k] of [['chat.approval.decline', 'Decline', '거절'], ['ai.permit.review', 'Review all', '끝까지 보기']]) {
      assert.ok(src.includes(`t('${key}')`), key);
      assert.equal(createI18n('en').t(key), e);
      assert.equal(createI18n('ko').t(key), k);
    }
    // [승인]의 글은 요청에 따라 달라요(approveLabel): 한 번만인지, 계속 기억하는지
    assert.ok(src.includes('{approveLabel(a)}'));
    const { approveLabel } = await server.ssrLoadModule('/src/ui/aiState.js');
    assert.deepEqual([approveLabel(a), approveLabel({ ...a, svcBot: { botId: 1, gitConfig: true } })], ['이번만 승인', '승인']);
  });
});

test('채널·다이렉트 메시지 목록(Chats): en 은 영어에 한글 없음, ko 는 원래 글 그대로', async () => {
  await withScreens(async (server, draw) => {
    const { default: Chats } = await server.ssrLoadModule('/src/ui/Chats.jsx');
    const screen = (locale, kind) => {
      const p = people[locale];
      const c = ctx(p);
      return draw(locale, React.createElement(Chats, { c, kind, rooms: c.rooms, loading: false, problem: '', conn: c.conn, onOpen: noop, onRefresh: async () => {} }));
    };
    const enCh = screen('en', 'channel');
    assert.ok(textOf(enCh).includes('All channels'));
    assert.ok(textOf(enCh).includes('product-dev'));
    assert.doesNotMatch(textOf(enCh), hangul);
    assert.doesNotMatch(attrs(enCh), hangul);
    const enDm = screen('en', 'dm');
    assert.ok(textOf(enDm).includes('All direct messages'));
    assert.doesNotMatch(textOf(enDm), hangul);
    const koCh = screen('ko', 'channel');
    assert.ok(textOf(koCh).includes('모든 채널'));
    assert.ok(textOf(koCh).includes('제품-개발'));
    const koDm = screen('ko', 'dm');
    assert.ok(textOf(koDm).includes('모든 다이렉트 메시지'));
  });
});

test('입력칸 멘션 칠하기(Mac useMentionHighlights 와 같은 이름·범위): 사람·봇 멘션만 .mention 으로, 멘션이 없으면 판도 없음', async () => {
  await withScreens(async (server, draw) => {
    const { default: Composer } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    const box = (text) => {
      const state = { text, replyTo: null, askTo: null, busy: false, error: '', files: [] };
      const draft = { subscribe: () => () => {}, snapshot: () => state, edit() {} };
      return React.createElement(Composer, { room: {}, roomId: 1, draft, members: [{ userId: 1, name: '김하늘' }, { userId: 2, name: '이동료', ai: 'claude' }], me: { id: 1 }, onSend() {}, onOpenFile() {}, toast() {} });
    };
    const html = draw('ko', box('@이동료 확인 부탁해요 @CI 지킴이 a@이동료.com'));
    assert.match(html, /<div class="composer-mirror" aria-hidden="true"><span class="mention">@이동료<\/span> 확인 부탁해요 @CI 지킴이 a@이동료\.com/, '서비스 봇 이름은 칠하지 않아요(폰에는 서비스 봇이 없음)');
    assert.match(html, /class="composer-input has-marks"/);
    const plain = draw('ko', box('그냥 글'));
    assert.doesNotMatch(plain, /composer-mirror|has-marks/);
  });
});
