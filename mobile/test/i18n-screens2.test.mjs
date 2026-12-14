// 폰 화면 번역(Task 5.1b): 설정·서비스 봇·게임·로그인·처음 설정·AI·신고/차단·봇 기억을 en 과 ko 로 그려
// 영어 제목과 한글 없음, ko 는 원래 글 그대로를 확인해요(글 표시줄과 aria-label·placeholder·title 기준).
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
const unescapeHtml = (s) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const all = (html) => unescapeHtml(`${textOf(html)} ${attrs(html)}`);

async function withScreens(run) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const draw = (locale, element) => { setLocale(locale); return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, element)); };
    await run(server, draw);
  } finally { await server.close(); }
}
const has = (html, list) => { for (const s of list) assert.ok(all(html).includes(s), `${s} 가 없어요`); };
const room = { on: noop, off: noop, api: async () => ({}), view: noop, serverUrl: 'https://room.example.com', prefs: { get: () => null, set: noop } };

test('설정(Me): en 은 영어 제목에 한글 없음, ko 는 원래 글 — 언어 줄·화면·봇', async () => {
  await withScreens(async (server, draw) => {
    const me = await server.ssrLoadModule('/src/ui/Me.jsx');
    const user = (name, title) => ({ id: 1, name, email: 'a@example.com', title });
    const settings = (locale, u) => draw(locale, React.createElement(me.default, { room, user: u, org: null, onGo: noop, onBack: noop, toast: noop, tab: true }));
    const en = settings('en', user('Hana Kim', 'Lead'));
    has(en, ['Settings', 'Language', 'Automatic (device)', 'Phone notifications', 'Security', 'About', 'Sign out', 'Add account']);
    assert.doesNotMatch(all(en), hangul);
    const ko = settings('ko', user('김하늘', '리드'));
    has(ko, ['설정', '언어', '자동(기기 따름)', '폰 알림', '보안', '앱 정보', '로그아웃', '계정 추가']);
    // 언어 화면: 이름은 팩 목록(app/core/i18n/packs.mjs)에서 가져와 늘 그 언어로
    const { LOCALES, packMeta } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/packs.mjs', import.meta.url).pathname);
    const langs = draw('en', React.createElement(me.LanguagePage, { language: 'auto', onLanguage: noop, onBack: noop }));
    for (const code of LOCALES) assert.ok(textOf(langs).includes(packMeta(code).name), code);
    assert.ok(textOf(langs).includes('Automatic (device)'));
    // 화면(DisplayPage)·봇(BotPage)
    const display = (locale) => draw(locale, React.createElement(me.DisplayPage, { theme: { mode: 'system', accent: 'blue' }, onTheme: noop, onBack: noop }));
    has(display('en'), ['Brightness', 'Text size', 'Accent color', 'Indigo', 'Graphite']);
    assert.doesNotMatch(all(display('en')), hangul);
    has(display('ko'), ['밝기', '글씨 크기', '강조색', '남색', '흑연']);
    const bot = (locale) => draw(locale, React.createElement(me.BotPage, { room, user: { id: 1, name: 'A' }, shared: { bot: { others: 'members', chain: false } }, onShared: noop, toast: noop, onBack: noop }));
    has(bot('en'), ['Bot', 'Calls from others', 'Let others call my bot']);
    assert.doesNotMatch(all(bot('en')), hangul);
    has(bot('ko'), ['봇', '다른 사람이 부를 때', '다른 사람이 내 봇 부르기']);
  });
});

test('서비스 봇: 외부 요청 카드·시트(en/ko), 자동 실행 묶음', async () => {
  await withScreens(async (server, draw) => {
    const ui = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const ask = (name, text) => ({ id: 'q'.repeat(22), botId: 3, botName: name, provider: 'github', providerLabel: 'GitHub', reason: 'unknown', extUser: { login: 'octocat' }, ref: { label: 'owner/api#42' }, state: 'pending', createdAt: new Date(Date.now() - 23 * 60e3).toISOString(), sealedPayload: 'i1.sealed', preview: text });
    const card = (locale, a) => draw(locale, React.createElement(ui.ExtAskCard, { a, onOpen: noop, onAct: noop }));
    const sheet = (locale, a) => draw(locale, React.createElement(ui.ExtAskSheet, { a, onAct: noop, onClose: noop }));
    const en = ask('CI Keeper', 'Why does this test fail?');
    has(card('en', en), ['External request', '@octocat called', 'Ignore', 'Approve once']);
    assert.doesNotMatch(all(card('en', en)), hangul);
    assert.equal(card('en', en).split('GitHub owner/api#42').length - 1, 1);
    has(sheet('en', en), ['If you approve it once', 'Always approve', 'Starts in safe mode (read-only)']);
    assert.doesNotMatch(all(sheet('en', en)), hangul);
    const expired = card('en', { ...en, state: 'expired' });
    has(expired, ['You can send it again within 7 days', 'Send again']);
    const kor = ask('CI 지킴이', '테스트가 왜 깨져요?');
    has(card('ko', kor), ['외부 요청', '@octocat 님이 ‘CI 지킴이’를 불렀어요', '무시', '이번만 승인']);
    has(sheet('ko', kor), ['이번만 승인하면', '항상 승인', '안전 모드(읽기 전용)로 시작']);
    // 자동 실행: 둘러보기·기억 정리
    const now = Date.now();
    const runs = [{ id: 41, kind: 'upkeep', state: 'done', endedAt: new Date(now - 3600e3).toISOString(), marks: {}, summary: { text: 'Tidy', upkeep: { changed: true, summary: 'Merged 4 duplicate lines', added: 1, removed: 3, lines: [] } } }];
    const triggers = [{ id: 1, kind: 'lookaround', state: 'on', origin: 'self', schedule: { cron: '0 8-20/4 * * 1-5', tz: 'Asia/Seoul' }, nextAt: new Date(now + 3600e3).toISOString() }];
    const auto = (locale) => draw(locale, React.createElement(ui.AutoSection, { room: {}, bot: { id: 3, state: 'on' }, runs, triggers, store: {}, toast: noop }));
    has(auto('en'), ['Look around', 'Memory cleanup', 'Turn on or off on the Mac', 'Undo']);
    assert.doesNotMatch(all(auto('en')).replace(/Merged 4 duplicate lines/, ''), hangul);
    has(auto('ko'), ['둘러보기', '기억 정리', '켜고 끄기는 Mac에서', '되돌리기']);
  });
});

test('게임: 고르기 목록과 카드 하나(en/ko)', async () => {
  await withScreens(async (server, draw) => {
    const g = await server.ssrLoadModule('/src/ui/Game.jsx');
    const pick = (locale, dm = false) => draw(locale, React.createElement(g.GamePickerSheet, { open: true, room, roomId: 1, dm, onPick: noop, onClose: noop }));
    has(pick('en'), ['Games', 'Quick picks', 'Wheel', 'Dice', 'Ticket draw', 'Word chain', 'Omok', 'Mafia', '1-10 players', 'Mac only']);
    assert.doesNotMatch(all(pick('en')), hangul);
    has(pick('en', true), ['Only available in channels']);
    has(pick('ko'), ['게임', '바로 결정', '돌림판', '주사위', '제비뽑기', '끝말잇기', '오목', '마피아', '1~10명 · 30초', 'Mac에서만']);
    const card = (locale, title) => draw(locale, React.createElement(g.GameCard, {
      m: { id: 5, game: { id: 5, roomId: 1, type: 'dice', status: 'open', createdBy: 1, referee: null, min: 1, max: 10, players: [{ userId: 1, seat: 0 }] } },
      meta: { type: 'dice', title }, me: { id: 1, name: 'Hana' }, people: new Map(), toast: noop,
    }));
    has(card('en', 'Lunch dice'), ['Dice', 'Lunch dice', 'Leave', 'Start', 'Game menu']);
    assert.doesNotMatch(all(card('en', 'Lunch dice')), hangul);
    has(card('ko', '점심 주사위'), ['주사위', '점심 주사위', '나가기', '시작', '게임 메뉴']);
  });
});

test('로그인(Auth)·승인 대기·비밀번호 재설정(en/ko)', async () => {
  await withScreens(async (server, draw) => {
    const a = await server.ssrLoadModule('/src/ui/Auth.jsx');
    const login = (locale) => draw(locale, React.createElement(a.default, { room, prefs: { get: () => null, set: noop }, notice: '' }));
    has(login('en'), ['Email', 'Password', 'Sign in', 'Forgot your password?', 'Request to join']);
    assert.doesNotMatch(all(login('en')), hangul);
    has(login('ko'), ['이메일', '비밀번호', '로그인', '비밀번호를 잊었나요?', '가입 신청']);
    const pending = (locale, name, extra = {}) => draw(locale, React.createElement(a.Pending, { room, who: { ...extra, email: 'new@example.com', name, password: 'pw' }, checking: false, setChecking: noop, toast: noop, toastNode: null, onBack: noop }));
    assert.doesNotMatch(all(pending('en', 'Dana')), hangul);
    assert.match(all(pending('ko', '정새봄')), /정새봄|승인/);
    for (const locale of ['ko', 'en']) {
      const isKo = locale === 'ko';
      const screen = extra => all(pending(locale, 'Dana', extra));
      for (const approvalBy of [undefined, null, 'unknown']) {
        const generic = screen({ approvalBy });
        assert.match(generic, isKo ? /가입 승인 대기/ : /Waiting for signup approval/);
        assert.doesNotMatch(generic, /회사 관리자|앱 관리자|company admin|app admin/i);
      }
      assert.match(screen({ approvalBy: 'org' }), isKo ? /회사 관리자 승인/ : /Approval by the company admin/);
      assert.match(screen({ approvalBy: 'app' }), isKo ? /앱 관리자 승인/ : /Approval by the app admin/);
      assert.match(screen({ approvalBy: 'app', orgAdminCandidate: true }), /example\.com/);
      for (const approvalBy of [undefined, 'app', 'org']) {
        const text = screen({ approvalBy });
        assert.match(text, isKo ? /승인 후.*다시 확인/ : /After approval.*Check again/);
        assert.doesNotMatch(text, /바로 들어가요|바로 이어져요|right away|as soon as/i);
      }
    }
    const reset = (locale) => draw(locale, React.createElement(a.Reset, { room, email: 'a@example.com', health: null, problem: '', setProblem: noop, onBack: noop }));
    assert.doesNotMatch(all(reset('en')), hangul);
    assert.match(all(reset('ko')), /비밀번호/);
    draw('en', React.createElement('i'));
    assert.doesNotMatch(a.signupCodeProblem('12'), hangul);
    assert.equal(a.signupCodeProblem('123456'), '');
    draw('ko', React.createElement('i'));
    assert.match(a.signupCodeProblem('12'), /6자리/);
  });
});

test('처음 설정(Setup): 프로필·화면·알림 단계(en/ko)', async () => {
  await withScreens(async (server, draw) => {
    const Setup = (await server.ssrLoadModule('/src/ui/Setup.jsx')).default;
    const props = (step, name) => ({ room, push: { permission: 'prompt', allow: async () => 'granted' }, user: { id: 3, name, title: 'Lead', tone: 1, photoV: 0 }, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared: noop, onUser: noop, onProgress: noop, onFinish: noop, toast: noop, flow: 'full', step });
    const screen = (locale, step, name = 'Hana Kim') => draw(locale, React.createElement(Setup, props(step, name)));
    has(screen('en', 'profile'), ['First-time setup 1/4', 'Profile', 'Name', 'Next', 'Skip']);
    has(screen('en', 'look'), ['First-time setup 2/4', 'Appearance', 'Accent color', 'Blue', 'Graphite']);
    has(screen('en', 'push'), ['Turn on notifications', 'Later']);
    has(screen('en', 'consent'), ['First-time setup 4/4', 'AI sharing permissions', 'Skip']);
    for (const step of ['profile', 'look', 'push', 'consent']) assert.doesNotMatch(all(screen('en', step)), hangul, step);
    has(screen('ko', 'profile', '김하늘'), ['처음 설정 1/4', '프로필', '이름', '다음', '건너뛰기']);
    has(screen('ko', 'look', '김하늘'), ['처음 설정 2/4', '강조색', '파랑', '흑연']);
    has(screen('ko', 'push', '김하늘'), ['알림 켜기', '나중에']);
  });
});

test('AI: 작업 목록(TaskList)과 진행 카드(LiveCard)(en/ko)', async () => {
  await withScreens(async (server, draw) => {
    const home = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
    const parts = await server.ssrLoadModule('/src/ui/AiParts.jsx');
    const rows = (a, b) => [{ key: 'solo:claude:1', ai: 'claude', name: a, at: Date.now() - 5 * 60e3, busy: true }, { key: 'solo:codex:2', ai: 'codex', name: b, at: new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 1, 12).getTime(), unread: true }];
    const list = (locale, r) => draw(locale, React.createElement(home.TaskList, { rows: r, onOpen: noop, groupByAgent: true }));
    const en = list('en', rows('Meeting notes', 'Fix login bug'));
    has(en, ['Meeting notes', 'Fix login bug', 'Claude Code', 'Codex', 'Yesterday']);
    assert.doesNotMatch(all(en), hangul);
    has(list('ko', rows('회의록', '로그인 버그')), ['회의록', '로그인 버그', '어제']);
    const live = (locale, label) => draw(locale, React.createElement(parts.LiveCard, { ai: 'claude', live: { on: true, parts: [{ id: 't2', kind: 'tool', group: 'command', label, target: 'npm test', status: 'running' }, { id: 'b', kind: 'tool', group: 'read', status: 'error' }] }, activity: null }));
    has(live('en', 'Run command'), ['Claude Code', 'Running commands', 'npm test', '1 failed']);
    assert.doesNotMatch(all(live('en', 'Run command')), hangul);
    has(live('ko', '명령 실행'), ['명령을 실행하는 중', '1개 실패']);
  });
});

test('신고(ReportDetail)·차단·봇 기억: en 은 영어, ko 는 원래 글', async () => {
  await withScreens(async (server, draw) => {
    const r = await server.ssrLoadModule('/src/ui/ReportsBlocks.jsx');
    const nextYear = new Date(new Date().getFullYear() + 1, 1, 3, 12).toISOString(); // 해가 바뀌어도 같은 모양(월·일만)
    const item = { id: 7, kind: 'message', status: 'reviewing', reason: 'spam', createdAt: new Date().toISOString(), expiresAt: nextYear };
    const detail = (locale, i) => draw(locale, React.createElement(r.ReportDetail, { item: i, onClose: noop }));
    has(detail('en', item), ['Report progress', 'Received', 'Under review', 'Resolved', 'Message report', 'Reason', 'Spam or scam', 'Scheduled cleanup', 'After February 3', 'Today', 'Close details']);
    assert.doesNotMatch(all(detail('en', item)), hangul);
    has(detail('ko', { ...item, kind: 'user', status: 'dismissed', reason: 'harassment', expiresAt: undefined, createdAt: '2026-11-03T05:00:00Z' }), ['처리 단계', '접수', '검토 중', '조치 없이 종료', '사용자 신고', '괴롭힘·위협', '11월 3일', '상세 닫기']);
    has(detail('ko', { ...item, expiresAt: nextYear }), ['오늘', '2월 3일 이후']); // ko 는 다른 해여도 월·일만(원래 글 그대로)
    const lists = { items: [{ ...item, id: 9 }, { ...item, id: 8, kind: 'user', status: 'resolved', expiresAt: undefined }], next: null };
    const list = (locale) => draw(locale, React.createElement(r.ReportsList, { api: async () => lists, initial: lists }));
    has(list('en'), ['Message report #9', 'User report #8', 'Review report 9', 'Cleaned up after', 'February 3', 'Your company admin decides the outcome.']);
    assert.doesNotMatch(all(list('en')), hangul);
    has(list('ko'), ['메시지 신고 #9', '사용자 신고 #8', '신고 9 확인', '2월 3일', ' 이후 정리 예정', '처리 결과는 회사 관리자가 정해요.']);
    const blocked = { items: [{ userId: 4, name: 'Jiwon', createdAt: nextYear }] };
    const blocks = (locale) => draw(locale, React.createElement(r.BlockedList, { api: async () => blocked, initial: blocked.items }));
    has(blocks('en'), ['Jiwon', 'Blocked February 3', 'Unblock', 'Message from a blocked user']);
    assert.doesNotMatch(all(blocks('en')), hangul);
    has(blocks('ko'), ['2월 3일 차단', '차단 해제']);
    const me = await server.ssrLoadModule('/src/ui/Me.jsx');
    const page = (locale, Page) => draw(locale, React.createElement(Page, { room, onBack: noop, toast: noop }));
    has(page('en', me.ReportsPage), ['My reports']);
    has(page('en', me.BlocksPage), ['Blocked users']);
    assert.doesNotMatch(all(page('en', me.BlocksPage)), hangul);
    has(page('ko', me.ReportsPage), ['내 신고']);
    // 봇 기억: 불러오는 중 글은 화면 사전, 제목·도움말은 core/botName.mjs(4단계에서 번역)
    const mem = await server.ssrLoadModule('/src/ui/BotMemory.jsx');
    const pending = { botMemory: () => new Promise(noop), botMemoryRooms: () => new Promise(noop), on: noop, off: noop };
    assert.ok(all(draw('en', React.createElement(mem.BotMemoryPage, { room: pending, roomId: 3, title: 'product-dev', onBack: noop }))).includes('Loading memories…'));
    const lines = { lines: [{ id: 'a', text: 'Deploys go out on Fridays', by: 'bot', at: new Date().toISOString() }, { id: 'b', text: 'Prefers short answers', by: 'me', at: new Date().toISOString() }], offline: true, pending: true };
    const memo = (locale) => draw(locale, React.createElement(mem.BotMemoryPage, { room: pending, roomId: 3, title: 'product-dev', initial: lines, onBack: noop }));
    has(memo('en'), ['Deploys go out on Fridays', 'Added by you', 'Remembered by the bot', 'Edit', 'Delete', 'Add your own', "Couldn't reach the server. Showing what's saved on this phone.", "Your changes upload when you're connected."]);
    has(memo('ko'), ['봇이 기억함', '직접 적음', '수정', '삭제', '직접 적기', '서버에 닿지 못해 이 폰에 저장된 것을 보여요.', '고친 것은 연결되면 올려요.']);
    const roomsList = [{ roomId: 3, rev: 1, updatedAt: new Date().toISOString() }, { roomId: 99, rev: 1, updatedAt: new Date().toISOString() }];
    const rl = (locale) => draw(locale, React.createElement(mem.BotMemoryRoomsPage, { room: pending, rooms: [{ id: 3, title: 'product-dev' }], initial: roomsList, onOpen: noop, onBack: noop }));
    has(rl('en'), ['product-dev', 'Channel you left']);
    has(rl('ko'), ['product-dev', '나간 곳']);
    assert.ok(all(draw('ko', React.createElement(mem.BotMemoryRoomsPage, { room: pending, rooms: [], onOpen: noop, onBack: noop }))).includes('기억을 불러오는 중…'));
  });
});

test('작은 화면 조각: 답장 머리·파일 보기·사진 보기는 언어를 따라가요', async () => {
  await withScreens(async (server, draw) => {
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const { replyHead } = await server.ssrLoadModule('/src/ui/replyHead.js');
    setLocale('en');
    assert.deepEqual([replyHead(null).who, replyHead(null).text], ['Reply', 'View original message']);
    assert.equal(replyHead({ deleted: true, authorName: 'Jiwon' }).who, 'Quote reply · Jiwon');
    setLocale('ko');
    assert.deepEqual([replyHead(null).who, replyHead(null).text], ['답장', '답장한 원문 보기']);
    const { default: FileViewer } = await server.ssrLoadModule('/src/ui/FileViewer.jsx');
    const file = { name: 'plan.bin', mime: 'application/octet-stream', size: 2048, bytes: new Uint8Array(4) };
    const en = draw('en', React.createElement(FileViewer, { file, onClose: noop }));
    has(en, ['plan.bin', 'open this file type', 'Open it in the Mac app.', 'Close']);
    assert.doesNotMatch(all(en), hangul);
    has(draw('ko', React.createElement(FileViewer, { file, onClose: noop })), ['폰에서 열 수 없는 형식이에요', 'Mac 앱에서 열어 주세요.', '닫기']);
    const { spaceLabel } = await server.ssrLoadModule('/src/ui/workspace.js');
    setLocale('en');
    assert.equal(spaceLabel({ isDefault: true }), 'All workspaces');
    setLocale('ko');
    assert.equal(spaceLabel({ isDefault: true }), '전체 워크스페이스');
  });
});

test('검토 1차: 테마 요약(직접 고르기), 게임 설정 시트 이름, 복수형, 입력칸 안내, 진행 요약 아이콘', async () => {
  await withScreens(async (server, draw) => {
    const me = await server.ssrLoadModule('/src/ui/Me.jsx');
    const summary = (locale) => draw(locale, React.createElement(me.default, { room, user: { id: 1, name: 'A', email: 'a@example.com' }, org: null, onGo: noop, onBack: noop, toast: noop, tab: true, theme: { mode: 'system', accent: 'custom', custom: '#336699' } }));
    assert.ok(all(summary('ko')).includes('시스템 설정 따르기 · 직접 고르기'), 'ko 요약은 원래 글 그대로');
    assert.ok(all(summary('en')).includes('Match system · Custom'));
    const g = await server.ssrLoadModule('/src/ui/Game.jsx');
    const sheet = (locale) => draw(locale, React.createElement(g.GameSetupSheet, { open: true, room, roomId: 1, type: 'wheel', members: [], me: { id: 1, name: 'A' }, onClose: noop, toast: noop }));
    assert.ok(all(sheet('en')).includes('Wheel'));
    assert.doesNotMatch(all(sheet('en')), hangul);
    assert.ok(all(sheet('ko')).includes('돌림판'));
    const { createI18n } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const en = createI18n('en').t;
    assert.equal(en('mobile.aiParts.changedFiles', { n: 1 }), 'Changed 1 file');
    assert.equal(en('mobile.aiParts.changedFiles', { n: 3 }), 'Changed 3 files');
    assert.equal(en('mobile.aiParts.queued', { n: 1 }), '1 request you sent is waiting its turn');
    assert.match(en('mobile.omokFull.boardLabel', { n: 1 }), /1 move(?!s)/);
    assert.match(en('mobile.game.marbleHint', { n: 1 }), /^1 ball ·/);
    const parts = await server.ssrLoadModule('/src/ui/AiParts.jsx');
    const box = (locale) => draw(locale, React.createElement(parts.AiComposer, { disabled: true, busy: false, queued: 0, placeholder: 'x', onSend: noop, onStop: noop, toast: noop }));
    // 꺼진 Mac 은 위 띠가 알리고 입력칸은 흐린 채 같은 안내 글을 둬요(U-123)
    assert.ok(all(box('en')).includes('placeholder="x"'));
    assert.doesNotMatch(all(box('en')), hangul);
    assert.doesNotMatch(all(box('ko')), /켜져 있어야/);
    const entry = (locale, e) => draw(locale, React.createElement(parts.AiEntry, { e: { type: 'ai', id: 'x', text: 'Done', ...e }, ai: 'claude', me: { name: 'A' }, onRetry: noop, onDrop: noop }));
    assert.match(entry('en', { note: 'Ran commands', noteBad: true }), /ai-tool-bad/);
    assert.match(entry('en', { note: 'Ran 3 commands · 1 failed' }), /ai-tool-bad/, 'Mac 이 보낸 영어 요약');
    assert.match(entry('en', { note: '명령 3개 · 1개 실패' }), /ai-tool-bad/, 'Mac 이 보낸 한국어 요약');
    assert.match(entry('en', { note: 'Ran 3 commands' }), /ai-tool-ok/);
    // 3.3d 11: 작업 공간 바꿈 구분 줄은 폰이 wsSwitch 로 자기 언어의 줄을 그려요(text 는 한국어로 남음)
    const sw = (locale) => entry(locale, { type: 'session', text: 'Claude로 바꿨어요 · 그사이 한 일 3개를 넘겨요', wsSwitch: { to: 'claude', name: 'Claude', count: 3 } });
    assert.match(all(sw('en')), /Switched to Claude/);
    assert.doesNotMatch(all(sw('en')), hangul);
    assert.ok(all(sw('ko')).includes('Claude로 바꿨어요 · 그사이 한 일 3개를 넘겨요'));
    assert.ok(all(entry('ko', { type: 'session', text: '옛 줄' })).includes('옛 줄'), 'wsSwitch 없는 옛 줄은 text 그대로');
  });
});

test('게임 설정 알림: 핵심 모듈의 한국어 이름(mod.name)을 영어 문장에 넣지 않고 gameName 을 써요', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/ui/Game.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bmod\??\.name\b/);
  assert.match(src, /toastRecruit', \{ name: gameName\(type\) \}/);
  assert.match(src, /toastNow', \{ name: gameName\(type\), wheel \}/);
});
