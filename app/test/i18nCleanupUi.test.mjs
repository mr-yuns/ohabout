// 2단계 마무리(Task 2.8): 게임 이름·불러오는 글·영어 복수형·실패 글(열쇠를 두고 그릴 때 번역)·언어 바꿈·확인 단추·티켓 초안.
// i18nMiscUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup). 한국어는 원래 글 그대로여야 해요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-cleanup-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const exp = (names, p) => `export { ${names} } from ${JSON.stringify(src(p))};`;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  exp('I18nProvider', 'lib/i18n.jsx'),
  exp('default as LoadingText', 'components/LoadingText.jsx'),
  exp('default as ActivityPreview', 'components/ActivityPreview.jsx'),
  exp('turnRowParts', 'dialogs/MyTurnDialog.jsx'),
  exp('activityShelfItems', 'lib/roomActivity.js'),
  exp('default as EmojiPicker', 'components/EmojiPicker.jsx'),
  exp('InviteLinkList', 'dialogs/InviteLinkForm.jsx'),
  exp('BlockedList', 'components/UserBlocks.jsx'),
  exp('failure, failureText', 'lib/failure.js'),
  exp('confirmAction', 'lib/confirmText.js'),
  exp('ticketDraft', 'lib/ticket.js'),
  exp('default as Rail', 'components/Rail.jsx'),
  exp('default as TopBar', 'components/TopBar.jsx'),
  exp('default as AppNotice', 'components/AppNotice.jsx'),
  exp('QuitWaitStrip, UpdateStrip', 'components/AppStrips.jsx'),
  exp('default as AlertsList', 'components/AlertsList.jsx'),
  exp('default as AlertsBell', 'components/AlertsBell.jsx'),
  exp('default as PaneBack', 'components/PaneBack.jsx'),
  exp('default as ThreadsDialog', 'dialogs/ThreadsDialog.jsx'),
  `export { setLocale, t } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' }, define: { 'import.meta.env': '{}' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const HANGUL = /[가-힣]/;
const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const as = (locale, fn) => { m.setLocale(locale); try { return fn(); } finally { m.setLocale('ko'); } };
const noHangul = (html, what) => assert.deepEqual(String(html).match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

test('A. 게임 이름: 화면에 보이는 곳은 언어를 따라가고, 한국어 이름은 그대로', () => {
  const messages = [{ id: 5, threadId: null, meta: { game: { type: 'wheel' } } }];
  assert.equal(as('en', () => m.activityShelfItems(messages)[0].title), 'Wheel');
  assert.equal(as('ko', () => m.activityShelfItems(messages)[0].title), '돌림판');
  const turn = { type: 'game', gameType: 'dice', roomTitle: 'dev' };
  assert.ok(as('en', () => m.turnRowParts(turn).title).startsWith('Dice'), 'my turn row en');
  assert.equal(as('ko', () => m.turnRowParts(turn).title), '주사위 · 내 차례예요');
  const props = { proposal: { kind: 'game', draft: { type: 'lots', title: '', options: [] }, incomplete: false }, post: async () => {}, sourceId: 1, roomId: 1 };
  const en = draw('en', m.ActivityPreview, props);
  assert.ok(en.includes('Ticket draw'), 'activity preview en');
  noHangul(en, 'activity preview game en');
  assert.ok(draw('ko', m.ActivityPreview, props).includes(`<b>${as('ko', () => m.t('games.names.lots'))}</b>`) && as('ko', () => m.t('games.names.lots')) === '제비뽑기');
  // AiChat 는 무거워서 그리지 않고, 같은 조회 함수를 쓰는지만 본다.
  assert.match(fs.readFileSync(src('components/AiChat.jsx'), 'utf8'), /import \{ gameName \} from '\.\.\/lib\/gameNames\.js';/);
  for (const f of ['components/ActivityPreview.jsx', 'dialogs/MyTurnDialog.jsx', 'lib/roomActivity.js']) {
    assert.doesNotMatch(fs.readFileSync(src(f), 'utf8'), /import \{ gameName \} from '[./]*core\/games\/index\.mjs'/, f);
  }
});

test('B. LoadingText 기본 글은 언어를 따라가요', () => {
  assert.ok(draw('ko', m.LoadingText).includes('불러오는 중'));
  const en = draw('en', m.LoadingText);
  assert.ok(en.includes('Loading'));
  noHangul(en, 'loading text en');
  assert.ok(draw('en', m.LoadingText, { text: 'Custom' }).includes('Custom'));
});

test('D. 영어 복수형: 1개와 여러 개, 한국어는 그대로', () => {
  const n = (key, params) => [as('ko', () => m.t(key, params)), as('en', () => m.t(key, params))];
  assert.equal(n('nav.app.readAllBoth', { waiting: 1, unread: 1 })[1], '1 request waiting for my decision and 1 unread message.');
  assert.equal(n('nav.app.readAllBoth', { waiting: 2, unread: 3 })[1], '2 requests waiting for my decision and 3 unread messages.');
  assert.equal(n('nav.app.readAllBoth', { waiting: 2, unread: 3 })[0], '내 판정을 기다리는 요청 2건, 안 읽은 메시지 3개가 있어요.');
  assert.equal(n('nav.app.readAllWaiting', { waiting: 1 })[1], '1 request waiting for my decision.');
  assert.equal(n('nav.app.readAllUnread', { unread: 1 })[1], '1 unread message.');
  assert.equal(n('nav.app.readAllUnread', { unread: 4 })[1], '4 unread messages.');
  assert.equal(n('home.board.sub', { ask: 1, wait: 1 })[1], '1 question to answer, 1 task to check');
  assert.equal(n('home.board.sub', { ask: 2, wait: 5 })[1], '2 questions to answer, 5 tasks to check');
  assert.equal(n('home.board.sub', { ask: 2, wait: 5 })[0], '답할 질문 2개, 확인할 작업 5개');
  assert.equal(n('solo.ui.groupAria', { name: 'dev', n: 1 })[1], 'dev · 1 task');
  assert.equal(n('solo.ui.groupAria', { name: 'dev', n: 3 })[1], 'dev · 3 tasks');
  assert.equal(n('solo.ui.groupAria', { name: 'dev', n: 3 })[0], 'dev · 작업 3개');
  assert.equal(n('room.info.pollLine', { n: 1, state: 'open' })[1], 'Poll · 1 option · open');
  assert.equal(n('room.info.pollLine', { n: 3, state: 'open' })[1], 'Poll · 3 options · open');
  assert.equal(n('room.info.pollLine', { n: 3, state: '진행 중' })[0], '투표 · 선택지 3개 · 진행 중');
  assert.equal(n('room.info.ladderLine', { n: 1 })[1], 'Ladder game · 1 participant');
  assert.equal(n('room.info.ladderLine', { n: 4 })[1], 'Ladder game · 4 participants');
  assert.equal(n('room.info.ladderLine', { n: 4 })[0], '사다리 게임 · 참가자 4명');
  assert.equal(n('games.gameUi.setup.winsUnit', { n: 1 })[1], 'ticket');
  assert.equal(n('games.gameUi.setup.winsUnit', { n: 2 })[1], 'tickets');
  assert.equal(n('games.gameUi.setup.winsUnit', { n: 2 })[0], '장');
});

test('D. 작업 공간이 못 일하는 까닭: 문장 하나씩(조각을 잇지 않음), 한국어는 원래 글 그대로', () => {
  const [ko, en] = [as('ko', () => m.t('workspace.panel.notReadyDefault')), as('en', () => m.t('workspace.panel.notReadyDefault'))];
  assert.equal(ko, '봇 플랫폼을 사용할 수 없어서 지금은 작업 공간에서 일할 수 없어요.');
  assert.equal(en, "The bot platform is unavailable, so the work area can't work right now.");
  assert.equal(as('ko', () => m.t('workspace.panel.notReady', { reason: '폴더가 없어서' })), '폴더가 없어서 지금은 작업 공간에서 일할 수 없어요.');
});

test('D. 초대 링크 모르는 상태·이모지 이름표', () => {
  const invites = [{ id: 1, email: 'a@x.com', role: '', status: 'mystery', expiresAt: '2030-01-01T00:00:00Z' }];
  const en = draw('en', m.InviteLinkList, { invites, issued: new Map(), onCopy() {}, onRevoke() {} });
  assert.ok(en.includes('Unknown'));
  assert.ok(!en.includes('chat.invite.status'), 'key path is not shown');
  assert.ok(draw('ko', m.InviteLinkList, { invites, issued: new Map(), onCopy() {}, onRevoke() {} }).includes('알 수 없음'));
  const ok = draw('en', m.InviteLinkList, { invites: [{ ...invites[0], status: 'revoked' }], issued: new Map(), onCopy() {}, onRevoke() {} });
  assert.ok(ok.includes('Revoked'));
  // 이모지 고르기: 영어 이름표는 "Emoji 이모지", 한국어는 원래 이름표
  const pickerEn = draw('en', m.EmojiPicker, { onPick() {} });
  assert.ok(pickerEn.includes('aria-label="Emoji 👍"'), 'en emoji label');
  assert.ok(!pickerEn.includes('aria-label="👍"'));
  noHangul(pickerEn, 'emoji picker en');
  assert.ok(draw('ko', m.EmojiPicker, { onPick() {} }).includes('aria-label="좋아요 엄지"'), 'ko emoji label unchanged');
});

test('E. 실패 글은 열쇠로 두고 그릴 때 번역: 한국어로 낸 오류가 영어로 바꾸면 영어로', () => {
  const error = m.failure(null, 'misc.block.listFail');
  assert.equal(JSON.stringify(Object.keys(error)), '["message","key","params"]');
  // 보일 목록이 있을 때 다시 읽기에 실패하면 목록 위 실패 글(처음부터 목록이 없으면 앱 맨 위 안내 띠, 기준 A)
  const props = { api: async () => ({}), items: [{ userId: 'u1', name: 'Kim' }], setItems() {}, error, reload() {}, refresh: async () => {} };
  const ko = draw('ko', m.BlockedList, props);
  assert.ok(ko.includes('차단 목록을 열지 못했어요.'), 'ko error');
  const en = draw('en', m.BlockedList, props); // 같은 상태를 언어만 바꿔 다시 그림
  assert.ok(en.includes("Couldn&#x27;t open the block list.") || en.includes("Couldn't open the block list."), 'en error');
  noHangul(en, 'blocked list error en');
  // 서버·시스템이 준 글이 있으면 그대로
  const given = draw('en', m.BlockedList, { ...props, error: m.failure({ message: 'Server said no' }, 'misc.block.listFail') });
  assert.ok(given.includes('Server said no'));
  assert.equal(as('en', () => m.failureText((k) => m.t(k), m.failure(new Error(''), 'misc.block.listFail'))), "Couldn't open the block list.");
  assert.equal(m.failureText(() => '', ''), '');
  assert.equal(m.failureText(() => '', 'plain'), 'plain');
  // 상태에 번역된 글을 넣은 곳이 남아 있지 않은지(고친 곳): 열쇠를 두는 도우미를 쓴다.
  for (const f of ['components/FilePreview.jsx', 'dialogs/SoloShareDialog.jsx', 'dialogs/BookmarksDialog.jsx', 'components/PeoplePicker.jsx', 'components/WorkspacePanel.jsx', 'components/InfoPanel.jsx', 'dialogs/RoomDialogs.jsx']) {
    assert.match(fs.readFileSync(src(f), 'utf8'), /failure\(/, f);
  }
  const share = fs.readFileSync(src('dialogs/SoloShareDialog.jsx'), 'utf8');
  assert.match(share, /shareDestinations\(rooms, spaces, query\), \[rooms, spaces, query, locale\]\)/, '보낼 곳 목록은 언어 바뀜에 다시 만듦');
});

test('F. 언어를 바꾸면 열려 있는 화면 조각에 한글이 남지 않는다(사용자 자료 제외)', () => {
  const user = { id: 1, name: 'Mina' };
  const pieces = [
    [m.Rail, { user, space: { id: 1, name: 'Team' }, counts: {}, onList() {}, onSettings() {}, onProfile() {} }],
    [m.TopBar, { sideW: 280, winW: 1200, onSearch() {}, spaces: [], selected: null, user }],
    [m.AppNotice, { notice: { kind: 'conn', tone: 'warn', text: '' }, onRefresh() {} }],
    [m.QuitWaitStrip, { wait: { action: 'quit', text: 'Waiting' }, onAct() {} }],
    [m.UpdateStrip, { line: { title: 'Failed', detail: '', retry: true, failed: true }, onRetry() {} }],
    [m.AlertsList, { threads: { items: [{ roomId: 1, threadId: 2, body: 'Hello', unread: 3, lastAt: '2026-01-01T00:00:00Z' }], error: m.failure(null, 'alerts.sources.loadFailed'), retry() {}, hide() {} }, agents: [], onBookmarks() {}, bookmarkCount: 2, onThread() {}, svcRoomTitle: () => 'general' }],
    [m.AlertsBell, { count: 2, alerts: { onReadAll() {} }, onOpen() {} }],
    [m.PaneBack, { title: 'general', onClick() {} }],
    [m.EmojiPicker, { onPick() {} }],
  ];
  for (const [Comp, props] of pieces) {
    const ko = draw('ko', Comp, props);
    assert.match(ko.replace(/Mina|Team|general|Hello|Waiting|Failed/g, ''), HANGUL, `ko has Korean: ${Comp.name || 'piece'}`);
    const en = draw('en', Comp, props); // 같은 자료로 언어만 en 으로 바꿔 다시 그림
    noHangul(en.replace(/Mina|Team/g, ''), `en after switch: ${Comp.name || 'piece'}`);
  }
});

test('H. 확인 단추: 한국어 제목은 영어로 시작해도 한국어 단추, 영어 제목끼리·한국어와 뜻이 같음', () => {
  const act = (locale, title) => as(locale, () => m.confirmAction(title));
  // 한글이 있는 제목은 영어 규칙을 보지 않는다(ko 단추는 그대로)
  assert.deepEqual(act('ko', 'Unblock 님을 차단할까요?'), { label: '확인', danger: false });
  assert.deepEqual(act('en', 'Unblock 님을 차단할까요?'), { label: 'Confirm', danger: false });
  assert.deepEqual(act('ko', 'Delete 님을 삭제할까요?'), { label: '삭제', danger: true });
  // 영어 제목은 그대로 영어 규칙
  assert.deepEqual(act('en', 'Unblock Ann?'), { label: 'Unblock', danger: false });
  assert.deepEqual(act('en', 'Delete this message?'), { label: 'Delete', danger: true });
  // 작업 흐름 넘기기 확인: 한국어 단추(넘기기, 빨강 아님)와 같은 뜻
  assert.deepEqual(act('ko', as('ko', () => m.t('flow.advance.ask', { from: 'A', to: 'B', jo: '로' }))), { label: '넘기기', danger: false });
  assert.deepEqual(act('en', as('en', () => m.t('flow.advance.ask', { from: 'A', to: 'B', jo: '로' }))), { label: 'Advance', danger: false });
  // 멈추고 넘기는 확인은 부르는 쪽이 단추를 정한다(제목 추측은 Stop/빨강)
  const flow = fs.readFileSync(src('components/FlowPanel.jsx'), 'utf8');
  assert.match(flow, /claimAsk === 'release' && \(runningId \|\| planning\) \? \{ confirmLabel: t\('misc\.confirm\.handOff'\), danger: false \}/);
  assert.equal(as('ko', () => m.t('misc.confirm.handOff')), '넘기기');
  assert.equal(as('en', () => m.t('misc.confirm.handOff')), 'Hand off');
});

test('H. 티켓 초안: 판정 결과가 없으면 {outcome} 이 찍히지 않는다', () => {
  const facts = { title: 'Deploy', roomTitle: 'dev', question: 'Q', answer: 'A', decidedBy: 'Ann', decidedAt: '', note: '' };
  for (const locale of ['ko', 'en']) {
    const text = as(locale, () => m.ticketDraft(facts));
    assert.ok(!text.includes('{outcome}'), locale);
    assert.ok(!text.includes('undefined'), locale);
  }
  const withOutcome = { ...facts, outcome: 'Approved' };
  assert.ok(as('en', () => m.ticketDraft(withOutcome)).includes('- Result: Approved'));
  assert.ok(as('ko', () => m.ticketDraft(withOutcome)).includes('- 결과: Approved'));
});

test('스레드 대화상자 실패 상태: 창 안은 중립 한 줄, 안내 띠에 올릴 실패 글은 열쇠로 둔 글이 [object Object] 없이 풀린다', () => {
  const base = { items: [], retry() {}, hide() {} };
  const err = m.failure(null, 'alerts.sources.loadFailed');
  const ko = draw('ko', m.ThreadsDialog, { threads: { ...base, error: err }, onClose() {}, onOpen() {} });
  assert.ok(ko.includes('아직 불러오지 못했어요.'), 'ko neutral line');
  assert.ok(!ko.includes('[object Object]') && !ko.includes('다시 시도'));
  const en = draw('en', m.ThreadsDialog, { threads: { ...base, error: err }, onClose() {}, onOpen() {} });
  assert.ok(en.includes('Not loaded yet.'));
  noHangul(en, 'threads dialog error en');
  // 안내 띠 글(useScreenFail 에 넘기는 failureText)
  assert.equal(as('ko', () => m.failureText(m.t, err)), '스레드를 불러오지 못했어요.');
  assert.equal(as('en', () => m.failureText(m.t, err)), as('en', () => m.t('alerts.sources.loadFailed')));
  const given = m.failure({ message: '서버가 거절했어요.' }, 'alerts.sources.loadFailed');
  assert.equal(as('ko', () => m.failureText(m.t, given)), '서버가 거절했어요.');
});
