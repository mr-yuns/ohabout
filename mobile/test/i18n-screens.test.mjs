// 폰 화면 번역(Task 5.1a): 목록·홈·방(글·입력칸)·찾기·알림·승인을 en 과 ko 로 그려 영어 제목과 한글 없음, ko 는 원래 글 그대로를 확인해요.
import test from 'node:test';
import assert from 'node:assert/strict';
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
  counts: { home: 3, channels: 3, dms: 1, approvals: 2, activity: 4 }, shared: { favoritePeople: [], chatGroups: [] }, setShared: async () => {},
  groupSel: { channel: 'all', dm: 'all' }, setGroupSel: noop, recent: [], conn: { status: 'connected' }, toast: noop, me: { id: 1, name: p.me },
  go: noop, back: noop, openRoom: noop, refreshAll: async () => {}, loadTurn: noop, setUser: noop, markSeen: noop, ...over,
});

test('목록·홈(Tabs): en 은 영어 제목에 한글이 없고(글 표시줄 기준), ko 는 원래 글 그대로', async () => {
  await withScreens(async (server, draw) => {
    const { default: Tabs } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    const en = draw('en', React.createElement(Tabs, { c: ctx(people.en), active: true }));
    for (const s of ['Home', 'Channels', 'Direct messages', 'Unread messages', 'Ask or search anything', 'Settings']) assert.ok(textOf(en).includes(s) || attrs(en).includes(s), s);
    assert.doesNotMatch(textOf(en), hangul);
    const ko = draw('ko', React.createElement(Tabs, { c: ctx(people.ko), active: true }));
    for (const s of ['홈', '채널', '다이렉트 메시지', '안 읽은 메시지', '무엇이든 묻거나 검색', '설정', '채널 1개, 다이렉트 메시지 1개']) assert.ok(textOf(ko).includes(s) || attrs(ko).includes(s), s);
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
    assert.match(en, /You can ask AI when your Mac is on/);
    assert.match(en, /placeholder="Ask or search anything"/);
    assert.doesNotMatch(textOf(en), hangul);
    const ko = hits('ko') + idle('ko');
    assert.match(ko, /메시지 1개/);
    assert.match(ko, /취소/);
    assert.match(ko, /Mac이 켜져 있을 때 AI에게 물어볼 수 있어요/);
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
    for (const s of ['Notifications', 'Answer myself', '2 new replies', 'New reply', 'Requests to view messages', 'Decline', 'User management']) assert.ok(textOf(en).includes(s), s);
    for (const s of ['Your turn', 'Threads 1', 'Agents 1', 'View lists']) assert.ok(!textOf(en).includes(s), s);
    assert.doesNotMatch(textOf(en), hangul);
    const ko = screen('ko');
    for (const s of ['알림', '직접 답하기', '새 답글 2', '새 답변', '메시지 보기 요청', '거절', '사용자 관리', '답하지 않기']) assert.ok(textOf(ko).includes(s), s);
  });
});

test('승인 시트(ApprovalSheet): 단추와 안내가 영어/한국어로(명령 이름은 aiState.js 가 5.1b 에서 번역)', async () => {
  await withScreens(async (server, draw) => {
    const { ApprovalSheet } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const a = { id: 'a1', ai: 'claude', tool: 'Bash', kind: 'tool', canRespond: true, detail: 'npm test', scope: { kind: 'room', roomId: 10 }, roomTitle: 'product-dev' };
    const sheet = (locale) => draw(locale, React.createElement(ApprovalSheet, { a, rooms: [], onClose: noop, onRespond: noop }));
    const en = textOf(sheet('en'));
    for (const s of ['Platform', 'Action', 'Decline', 'Approve once', 'Always approve and Don’t ask again can only be chosen on your Mac.']) assert.ok(en.replaceAll('&#x27;', '’').includes(s), s);
    const ko = textOf(sheet('ko'));
    for (const s of ['플랫폼', '하려는 일', '거절', '이번만 승인', '항상 승인·다시 묻지 않기는 Mac에서만 선택할 수 있어요.']) assert.ok(ko.includes(s), s);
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
    assert.ok(textOf(enCh).includes('Channels') || attrs(enCh).includes('Channels'));
    assert.ok(textOf(enCh).includes('product-dev'));
    assert.doesNotMatch(textOf(enCh), hangul);
    assert.doesNotMatch(attrs(enCh).replace('aria-label="알림, 4"', ''), hangul); // 알림 종 aria-label(tabParts.jsx)은 5.1b
    const enDm = screen('en', 'dm');
    assert.ok(textOf(enDm).includes('Direct messages'));
    assert.doesNotMatch(textOf(enDm), hangul);
    const koCh = screen('ko', 'channel');
    assert.ok(textOf(koCh).includes('채널'));
    assert.ok(textOf(koCh).includes('제품-개발'));
    const koDm = screen('ko', 'dm');
    assert.ok(textOf(koDm).includes('다이렉트 메시지'));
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
