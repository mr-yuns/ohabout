// 남은 Mac 화면(알림 줄·인용·숨은 책상·서비스 봇 책상·차단 등)과 도우미 글: 영어로는 영어, 한국어로는 원래 글 그대로.
// i18nChatUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-misc-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
const exp = (names, p) => `export { ${names} } from ${JSON.stringify(src(p))};`;
fs.writeFileSync(entry, [
  exp('I18nProvider', 'lib/i18n.jsx'),
  exp('QuitWaitStrip, UpdateStrip', 'components/AppStrips.jsx'),
  exp('default as AppNotice', 'components/AppNotice.jsx'),
  exp('default as LoadingText', 'components/LoadingText.jsx'),
  exp('default as ManageStrip', 'components/ManageStrip.jsx'),
  exp('default as PaneBack', 'components/PaneBack.jsx'),
  exp('default as PullRefresh', 'components/PullRefresh.jsx'),
  exp('default as ServiceLinks', 'components/ServiceLinks.jsx'),
  exp('default as Sources', 'components/Sources.jsx'),
  exp('QuoteList, QuoteFold', 'components/Quotes.jsx'),
  exp('default as HiddenDesk, WorkMenuItems, placeLabel', 'components/HiddenDesk.jsx'),
  exp('default as WorkDivider', 'components/WorkDivider.jsx'),
  exp('default as TargetMenu', 'components/TargetMenu.jsx'),
  exp('ProfileBlockAction', 'components/UserBlocks.jsx'),
  exp('messageActions', 'lib/msgActions.js'),
  exp('remindWhen, remindChoices', 'lib/reminders.js'),
  exp('LOCKED_LONG, LOCKED_SHORT', 'lib/locked.js'),
  exp('aiOffHint, aiManualHint, answerMode, groupAnswerHint, decisionHelp', 'lib/askHint.js'),
  exp('confirmAction, updateAskText', 'lib/confirmText.js'),
  exp('waitingText, signupCodeError', 'lib/org.js'),
  exp('scheduleBlock, scheduledLine, lateLine', 'lib/scheduled.js'),
  exp('SLASH_COMMANDS, GAME_SLASH_COMMANDS', 'lib/slash.js'),
  exp('updateLine', 'lib/updateProgress.js'),
  exp('terminalTabStatus', 'lib/terminalStatus.js'),
  exp('decisionsMarkdown, exportFileName', 'lib/exportDecisions.js'),
  exp('hiddenSummary', 'lib/workspace.js'),
  exp('keyWaitText', 'lib/keyWait.js'),
  exp('REVIEW_KINDS', 'lib/reviewTarget.js'),
  exp('copyLabel', 'lib/copy.js'),
  exp('inviteHistoryNote, leaveRoomAsk, historyFilling', 'lib/historyText.js'),
  exp('leaveDmAsk', 'lib/dmList.js'),
  exp('REWRITE_STYLES', 'lib/rewrite.js'),
  exp('composerWarnings, SEND_BLOCK_NOTE, duePassedNote', 'lib/sendBlock.js'),
  exp('editConfirmText, sourceEdited', 'lib/msgEdit.js'),
  exp('askExamples', 'lib/askAvailable.js'),
  exp('PresetCards, PresetSaveCard, PresetSaveForm', 'components/Presets.jsx'),
  exp('default as StageEditor', 'components/StageEditor.jsx'),
  exp('default as AlertsList', 'components/AlertsList.jsx'),
  exp('default as AlertsBell', 'components/AlertsBell.jsx'),
  exp('BlockedUsers, BlockedList', 'components/UserBlocks.jsx'),
  exp('default as ActivityPreview', 'components/ActivityPreview.jsx'),
  exp('outItem, matchPending', 'lib/outbox.js'),
  exp('ticketFacts, ticketPrompt, ticketDraft', 'lib/ticket.js'),
  exp('reflectPrompt', 'lib/reflectCheck.js'),
  exp('newMessageToast', 'lib/newMessage.js'),
  exp('zoomLabel', 'lib/previewZoom.js'),
  exp('upEditOldRange', 'lib/upEdit.js'),
  exp('default as SearchPalette, ScopeChip, AgentTaskRow, HistoryFindRow, SvcBotRow', 'dialogs/SearchPalette.jsx'),
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' }, define: { 'import.meta.env': '{}' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
// 메뉴는 문서에 붙여 그리는데 정적 그리기에는 문서가 없으므로, 묶은 코드를 불러오기 전에 그 자리에서 그냥 그리게 한다.
const { createRequire } = await import('node:module');
createRequire(import.meta.url)('react-dom').createPortal = (node) => node;
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const HANGUL = /[가-힣]/;
const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
// 함수(도우미 글)는 그 언어로 부른다.
const as = (locale, fn) => { m.setLocale(locale); try { return fn(); } finally { m.setLocale('ko'); } };
const noHangul = (html, what) => assert.deepEqual(String(html).match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

test('알림 줄·연결 띠·찾기 칸·불러오는 글', () => {
  const wait = { action: 'update', text: 'Waiting' };
  assert.match(draw('ko', m.QuitWaitStrip, { wait, onAct() {} }), /지금 업데이트[\s\S]*취소/);
  const en = draw('en', m.QuitWaitStrip, { wait: { action: 'quit', text: 'Waiting' }, onAct() {} });
  assert.match(en, /Quit now/);
  noHangul(en, 'quit strip en');
  const line = { title: 'Failed', detail: '', retry: true, failed: true };
  assert.match(draw('ko', m.UpdateStrip, { line, onRetry() {} }), /다시 시도/);
  noHangul(draw('en', m.UpdateStrip, { line, onRetry() {} }), 'update strip en');
  const conn = { kind: 'conn', tone: 'soft', text: '' };
  assert.match(draw('ko', m.AppNotice, { notice: conn, onRefresh() {} }), /서버와 연결이 끊겼어요[\s\S]*<\/i>새로고침<\/button>/);
  const connEn = draw('en', m.AppNotice, { notice: conn, onRefresh() {} });
  assert.match(connEn, /Disconnected from the server[\s\S]*<\/i>Refresh<\/button>/);
  noHangul(connEn, 'app notice conn en');
  noHangul(draw('en', m.AppNotice, { notice: { kind: 'fail', tone: 'warn', text: '' }, onRefresh() {} }), 'app notice fail en');
  assert.match(draw('ko', m.LoadingText), /불러오는 중/);
  assert.match(draw('en', m.LoadingText), /Loading/);
  assert.match(draw('ko', m.ManageStrip, { job: { action: 'archive', done: 1, total: 3 }, onStop() {} }), /중지/);
  noHangul(draw('en', m.ManageStrip, { job: { action: 'archive', done: 1, total: 3 }, onStop() {} }), 'manage strip en');
  assert.match(draw('ko', m.PaneBack, { title: '일반', onClick() {} }), /일반으로 돌아가기/);
  assert.match(draw('en', m.PaneBack, { title: 'general', onClick() {} }), /Back to general/);
  const pull = { anchorRef: { current: null }, state: 'busy', error: '' };
  assert.match(draw('ko', m.PullRefresh, { pull }), /class="spin icon-spin"[\s\S]*새로고침하는 중/);
  noHangul(draw('en', m.PullRefresh, { pull }), 'pull refresh en');
  assert.match(draw('ko', m.ServiceLinks), /고객 지원[\s\S]*개인정보처리방침[\s\S]*이용약관/);
  const links = draw('en', m.ServiceLinks);
  assert.match(links, /Support[\s\S]*Privacy Policy[\s\S]*Terms of Service/);
  noHangul(links, 'service links en');
});

test('참고 자료·인용 글·차단 단추', () => {
  const refs = [{ kind: 'file', text: 'a.js', label: 'a.js' }, { kind: 'search', text: 'deploy', label: 'deploy' }];
  assert.match(draw('ko', m.Sources, { label: 'x', refs, roomId: 1, dm: false }), /웹에서 찾아본 말: deploy/);
  const src = draw('en', m.Sources, { label: 'x', refs, roomId: 1, dm: false });
  assert.match(src, /Searched the web for: deploy/);
  assert.match(src, /this channel&#x27;s reference folder/);
  noHangul(src, 'sources en');
  const quotes = [{ id: 1, authorId: 2, author: 'Ann', authorName: 'Ann', at: '2026-01-01T00:00:00Z', text: 'Hello' }];
  const getMsg = (id) => ({ id, deleted: false, authorId: 2, authorName: 'Ann', at: '2026-01-01T00:00:00Z', body: 'Changed', kind: 'chat' });
  const list = { quotes, getMsg, onJump() {}, onRemove() {} };
  const ko = draw('ko', m.QuoteList, list);
  assert.match(ko, /빼기/);
  const en = draw('en', m.QuoteList, list);
  assert.match(en, /Remove/);
  noHangul(en, 'quotes en');
  assert.match(en, /Remove message from Ann/);
  assert.doesNotMatch(en, /Ann 님/);
  const fold = draw('en', m.QuoteFold, { quotes, getMsg, onRemove() {}, onClear() {}, open: true });
  assert.match(fold, /1 selected message/);
  noHangul(fold, 'quote fold en');
  assert.match(draw('ko', m.QuoteFold, { quotes, getMsg, onClear() {} }), /선택한 메시지 1개/);
});

test('숨은 책상 표시와 작업 공간 글', () => {
  const rooms = [{ id: 1, title: 'general' }, { id: 2, title: 'x', dm: { userId: 3, name: 'Bob' } }];
  const work = { hidden: { kind: 'chat', count: 2, rooms }, narrow: true, place() {}, show() {} };
  const ko = draw('ko', m.HiddenDesk, { work, own: 'agent' });
  assert.match(ko, /숨은 채널 1개 · 다이렉트 메시지 1개/);
  const en = draw('en', m.HiddenDesk, { work, own: 'agent' });
  assert.match(en, /Hidden: 1 channel · 1 direct message/);
  noHangul(en, 'hidden desk en');
  const agent = { hidden: { kind: 'agent', count: 2 }, place() {}, show() {} };
  assert.match(draw('ko', m.HiddenDesk, { work: agent, own: 'chat' }), /에이전트 작업 2/);
  assert.match(draw('en', m.HiddenDesk, { work: agent, own: 'chat' }), /Agent tasks 2/);
  assert.equal(as('ko', () => m.placeLabel('chat')), '채널·다이렉트 메시지를 옆에 놓기');
  assert.equal(as('ko', () => m.placeLabel('agent')), '에이전트 작업을 옆에 놓기');
  assert.equal(as('en', () => m.placeLabel('chat')), 'Place channels and direct messages side by side');
  assert.equal(as('en', () => m.placeLabel('agent')), 'Place agent tasks side by side');
  assert.equal(as('ko', () => m.hiddenSummary({ kind: 'agent', count: 2 })), '숨은 에이전트 작업 탭 2개');
  assert.equal(as('en', () => m.hiddenSummary({ kind: 'agent', count: 1 })), '1 hidden agent task tab');
  const menu = { both: true, dir: 'columns', swap() {}, orient() {}, hide() {}, orientBlock: () => '' };
  const items = draw('ko', m.WorkMenuItems, { work: menu, kind: 'chat', close() {} });
  assert.match(items, /자리 바꾸기[\s\S]*위아래로 놓기[\s\S]*채널·다이렉트 메시지 숨기기/);
  const enItems = draw('en', m.WorkMenuItems, { work: menu, kind: 'agent', close() {} });
  assert.match(enItems, /Swap places[\s\S]*Stack vertically[\s\S]*Hide agent tasks/);
  noHangul(enItems, 'work menu en');
  assert.match(draw('ko', m.WorkDivider, { ratio: 0.5, onResize() {}, onPreview() {} }), /aria-label="채널·다이렉트 메시지와 에이전트 작업 크기 조절"/);
  noHangul(draw('en', m.WorkDivider, { ratio: 0.5, onResize() {}, onPreview() {} }), 'work divider en');
});

test('차단 단추와 담당자 고르기는 영어로 그려도 한글이 없다', () => {
  const api = () => new Promise(() => {});
  noHangul(draw('en', m.ProfileBlockAction, { person: { userId: 1, name: 'Ann' }, api }), 'block action en');
});

test('글 동작·다시 알림·잠긴 글 문구', () => {
  const labels = (locale, kind) => as(locale, () => m.messageActions({ dm: kind, canPost: true, pinned: true, bookmarks: true, reminders: true, canEdit: true, canReport: true, pickable: true, askBot: true }).list.map((a) => a.label).join('|'));
  assert.equal(labels('ko', false), '반응 추가|스레드에 답글|인용 답장|봇에게 묻기|복사|공지 내리기|북마크|다시 알림|선택|수정|메시지 신고|삭제');
  const en = labels('en', false);
  assert.equal(en, 'Add reaction|Reply in thread|Quote reply|Ask bot|Copy|Unpin notice|Bookmark|Remind me|Select|Edit|Report message|Delete');
  noHangul(en, 'message actions en');
  const at = new Date(2026, 10, 30, 15, 5).toISOString();
  const now = new Date(2026, 10, 30, 9, 0);
  assert.equal(as('ko', () => m.remindWhen(at, now)), '오늘 오후 3:05');
  assert.equal(as('ko', () => m.remindWhen(new Date(2026, 11, 1, 9, 0).toISOString(), now)), '내일 오전 9:00');
  assert.equal(as('ko', () => m.remindWhen(new Date(2027, 0, 2, 9, 0).toISOString(), now)), '2027년 1월 2일 오전 9:00');
  assert.match(as('en', () => m.remindWhen(at, now)), /^Today, 3:05\s?PM$/);
  noHangul(as('en', () => m.remindWhen(new Date(2027, 0, 2, 9, 0).toISOString(), now)), 'remind when en');
  assert.deepEqual(as('ko', () => m.remindChoices(now).map((c) => c.label)), ['20분 뒤', '1시간 뒤', '3시간 뒤', '내일 오전 9시', '다음 주 월요일 오전 9시']);
  noHangul(as('en', () => m.remindChoices(now).map((c) => c.label).join('|')), 'remind choices en');
  assert.equal(as('ko', () => m.LOCKED_LONG.failed), '열 수 없는 메시지예요.');
  noHangul(as('en', () => JSON.stringify([m.LOCKED_LONG, m.LOCKED_SHORT])), 'locked en');
  assert.equal(as('ko', () => m.copyLabel('ok')), '복사했어요');
  assert.equal(as('en', () => m.copyLabel(null)), 'Copy');
  assert.equal(as('ko', () => m.sourceEdited()), '원문이 수정됨');
  noHangul(as('en', () => [m.sourceEdited(), m.upEditOldRange(), m.duePassedNote(), m.historyFilling(), ...m.askExamples()].join('|')), 'notes en');
  assert.equal(as('ko', () => m.upEditOldRange()), '예전 메시지를 보고 있어요. 최신 메시지로 이동한 뒤 ↑로 고칠 수 있어요.');
  assert.equal(as('ko', () => m.zoomLabel(true)), '창에 맞춤');
  assert.equal(as('en', () => m.zoomLabel(false)), 'Zoom in');
  const edit = as('en', () => m.editConfirmText({ answered: true, openPolls: [{ ownerId: 1 }] }, [1]));
  assert.match(edit, /^Save your changes\?/);
  noHangul(edit, 'edit confirm en');
});

test('질문 안내·확인 단추·가입 안내·예약 문구', () => {
  assert.equal(as('ko', () => m.aiOffHint('가온', 'folder')), '가온 님이 아직 참고 폴더를 선택하지 않았어요.');
  assert.equal(as('en', () => m.aiOffHint('Ann', 'ai')), "Ann's agent isn't ready right now. Once it is, it will research and answer.");
  noHangul(as('en', () => [m.aiOffHint('A', ''), m.aiManualHint('A'), m.answerMode({ ai: 'none' }), m.answerMode({ aiStatus: 'off' }), m.groupAnswerHint([{ ai: 'none' }]), m.decisionHelp('tech'), m.decisionHelp('x')].join('|')), 'ask hints en');
  assert.deepEqual(as('ko', () => [m.confirmAction('채널을 삭제할까요?'), m.confirmAction('이름을 바꿀까요?'), m.confirmAction('그냥?')]), [{ label: '삭제', danger: true }, { label: '바꾸기', danger: false }, { label: '확인', danger: false }]);
  assert.deepEqual(as('en', () => [m.confirmAction('Delete "general"? It cannot be undone.'), m.confirmAction('Leave "general"? An admin will need to add you again.'), m.confirmAction('Continue setting up?'), m.confirmAction('Something?')]), [{ label: 'Delete', danger: true }, { label: 'Leave', danger: false }, { label: 'Continue', danger: false }, { label: 'Confirm', danger: false }]);
  assert.equal(as('ko', () => m.updateAskText({ version: '1.0', canInstall: true })), '1.0 버전으로 업데이트할까요?');
  assert.equal(as('en', () => m.updateAskText({ version: '1.0', canInstall: true })), 'Update to version 1.0?');
  assert.equal(as('ko', () => m.waitingText({ approvalBy: 'org', orgAdminCandidate: true, email: 'a@x.com' })), '회사 관리자가 승인하면 바로 들어가요.\n승인되면 x.com의 회사 관리자가 돼요.');
  assert.equal(as('en', () => m.waitingText({ approvalBy: 'admin' })), 'You join right away once an admin approves.');
  assert.equal(as('ko', () => m.signupCodeError({ code: 'bad_code', detail: { left: 2 } })), '인증번호가 맞지 않아요. 2번 더 입력할 수 있어요.');
  noHangul(as('en', () => [m.signupCodeError({ code: 'bad_code', detail: { left: 2 } }), m.signupCodeError({ code: 'too_many_codes' }), m.signupCodeError({})].join('|')), 'signup code en');
  assert.equal(as('ko', () => m.scheduleBlock({ files: 1 })), '첨부가 있는 메시지는 예약할 수 없어요.');
  assert.equal(as('ko', () => m.scheduledLine([{ state: 'failed' }, {}])), '예약한 메시지 2개 · 보내지 못함 1개');
  assert.equal(as('en', () => m.scheduledLine([{ state: 'failed' }, {}])), '2 scheduled messages · 1 not sent');
  assert.equal(as('ko', () => m.lateLine([{ roomTitle: 'a' }, { roomTitle: 'b' }, { roomTitle: 'c' }])), '예약한 메시지 3개를 정한 시각보다 늦게 보냈어요 (a, b 외).');
  noHangul(as('en', () => [m.lateLine([{ roomTitle: 'a' }, { roomTitle: 'b' }, { roomTitle: 'c' }]), m.lateLine([{}]), m.scheduleBlock({ asking: true }), m.scheduleBlock({ reply: true })].join('|')), 'schedule en');
});

test('명령 설명·업데이트 진행·터미널 상태·내보내기·기타', () => {
  assert.equal(as('ko', () => m.SLASH_COMMANDS[0].desc), '사람에게 질문해요. 받을 사람을 선택하는 목록이 이어서 열려요.');
  noHangul(as('en', () => [...m.SLASH_COMMANDS, ...m.GAME_SLASH_COMMANDS].map((c) => c.desc).join('|')), 'slash en');
  assert.equal(as('ko', () => m.updateLine({ stage: 'download', total: 100, received: 50, bytesPerSec: 5 }).title), '다운로드 중 50% · 약 10초 남음');
  noHangul(as('en', () => ['prepare', 'verify', 'install', 'failed'].map((stage) => JSON.stringify(m.updateLine({ stage }))).join('|')), 'update line en');
  assert.equal(as('ko', () => m.terminalTabStatus({ phase: 'waiting', status: { kind: 'auth' } }).tip), '로그인이 필요해요');
  assert.equal(as('en', () => m.terminalTabStatus({ phase: 'working', status: {} }).tip), 'Working');
  const data = { room: { title: 'general' }, exportedAt: '2026-11-11T00:00:00Z', decisions: [{ title: 'T', decisionKind: 'tech', outcome: 'ok', decidedByName: 'Ann', createdAt: '2026-11-11T01:00:00Z', question: { authorName: 'Bob', authorIsAi: true, body: 'Q', createdAt: '2026-11-11T00:00:00Z' }, answer: { authorName: 'Bot', body: 'A', createdAt: '2026-11-11T00:30:00Z' } }] };
  const ko = as('ko', () => m.decisionsMarkdown(data));
  assert.match(ko, /^# general · 판정 기록\n/);
  assert.match(ko, /- 판정 수: 1건/);
  assert.match(ko, /Bob님의 봇 · /);
  assert.equal(as('ko', () => m.exportFileName('방', new Date(2026, 10, 11))), '방-판정기록-2026-11-11.md');
  const en = as('en', () => m.decisionsMarkdown(data));
  assert.match(en, /^# general · Decision record\n/);
  assert.match(en, /Bob's bot · /);
  noHangul(en, 'export en');
  assert.match(as('en', () => m.exportFileName('', new Date(2026, 10, 11), null)), /-decisions-2026-11-11\.md$/);
  noHangul(as('en', () => m.exportFileName('', new Date(2026, 10, 11), null)), 'file name en');
  assert.equal(as('ko', () => m.keyWaitText({ making: false, review: true, names: ['가온', '나래'] })), '가온, 나래 님 중 한 명이 승인하면 보여요.');
  noHangul(as('en', () => [m.keyWaitText(null), m.keyWaitText({ review: false, names: ['A'] }), m.keyWaitText({ review: true, names: ['A', 'B', 'C', 'D', 'E'] })].join('|')), 'key wait en');
  assert.deepEqual(as('ko', () => m.REVIEW_KINDS.map((k) => k.label)), ['커밋하지 않은 변경', '기준 브랜치와 비교', '특정 커밋']);
  noHangul(as('en', () => m.REVIEW_KINDS.map((k) => `${k.label}${k.desc}`).join('|')), 'review kinds en');
  assert.equal(as('ko', () => m.leaveDmAsk('나래')), '‘나래’ 님과의 다이렉트 메시지에서 나갈까요?\n내 화면의 메시지가 모두 삭제돼요.');
  assert.equal(as('ko', () => m.leaveRoomAsk('방', true)), '‘방’에서 나갈까요? 다시 초대받아야 들어올 수 있어요. 내 판정을 기다리는 요청은 닫혀요.');
  noHangul(as('en', () => [m.leaveDmAsk(''), m.leaveRoomAsk('room', true), m.inviteHistoryNote({ historyVisible: true })].join('|')), 'leave en');
  assert.deepEqual(as('ko', () => m.REWRITE_STYLES.map((s) => s.label)), ['짧게', '정중하게', '질문으로']);
  noHangul(as('en', () => [...m.REWRITE_STYLES.map((s) => s.label), ...Object.values(m.SEND_BLOCK_NOTE), m.composerWarnings({ over: true, length: 5000, limit: 4000 }).join('')].join('|')), 'rewrite and send en');
});

// 자료가 있는 화면: 영어로는 한글이 없고, 한국어로는 원래 글 그대로.
const stages = [{ label: 'Plan', role: 'planner' }, { label: '', role: '' }];
const mineList = [{ id: 7, name: 'My style', stages: [{ label: 'A' }], flow: true, guide: 'x' }];

test('진행 방식 카드·저장 카드·저장 창(자료 있음)', () => {
  const props = { value: '', onPick() {}, mine: mineList, onMine() {}, current: { stages: [{ label: 'A' }], flow: true, guide: '' }, canOverwrite: true };
  const ko = draw('ko', m.PresetCards, props);
  assert.match(ko, /기능 개발[\s\S]*이슈 처리[\s\S]*공동 업무[\s\S]*자유 논의/);
  const en = draw('en', m.PresetCards, props);
  noHangul(en, 'preset cards en');
  assert.match(en, /My style/);
  const saveKo = draw('ko', m.PresetSaveCard, { open: false, mine: mineList, onClick() {} });
  assert.match(saveKo, /내 방식으로 저장/);
  noHangul(draw('en', m.PresetSaveCard, { open: false, mine: mineList, onClick() {} }), 'save card en');
  const form = { mine: mineList, stages: [{ label: 'A' }], flow: true, guide: 'x', withGuideChoice: true, onSaved() {}, onClose() {} };
  assert.match(draw('ko', m.PresetSaveForm, form), /내 방식/);
  noHangul(draw('en', m.PresetSaveForm, form), 'save form en');
});

test('진행 단계 편집기·알림 목록·종·서비스 봇 책상(자료 있음)', () => {
  const editor = { value: stages, onChange() {}, defaults: stages, current: stages };
  assert.match(draw('ko', m.StageEditor, editor), /이름 없음/);
  const enEditor = draw('en', m.StageEditor, editor);
  noHangul(enEditor, 'stage editor en');
  assert.match(enEditor, /Plan/);
  const list = { threads: { items: [{ roomId: 1, threadId: 2, body: 'Hello', unread: 3, lastAt: '2026-01-01T00:00:00Z' }], error: '', retry() {}, hide() {} }, agents: [], onBookmarks() {}, bookmarkCount: 2, onThread() {}, svcRoomTitle: () => 'general' };
  assert.match(draw('ko', m.AlertsList, list), /새 답글 3/);
  const en = draw('en', m.AlertsList, list);
  assert.match(en, /3 new replies/);
  noHangul(en, 'alerts list en');
  noHangul(draw('en', m.AlertsList, { threads: { items: [], error: '', retry() {}, hide() {} } }), 'alerts empty en');
  // 에이전트 줄(새 답변)이 있는 목록
  const withAgents = { threads: { items: [], error: '', retry() {}, hide() {} }, agents: [{ key: 'claude:1', ai: 'claude', platform: 'claude', title: 'Fix login', name: 'Fix login', at: Date.parse('2026-01-01T00:00:00Z') }], onBookmarks() {}, bookmarkCount: 0, onThread() {}, svcRoomTitle: () => 'general' };
  const koAgents = draw('ko', m.AlertsList, withAgents);
  assert.ok(koAgents.includes('에이전트'), 'ko agents label');
  assert.ok(koAgents.includes('새 답변을 남겼어요'), 'ko agent row');
  const enAgents = draw('en', m.AlertsList, withAgents);
  assert.ok(enAgents.includes('Agents'), 'en agents label');
  assert.ok(enAgents.includes('left a new answer'), 'en agent row');
  noHangul(enAgents, 'alerts agents en');
  assert.match(draw('ko', m.AlertsBell, { count: 2, alerts: { onReadAll() {} }, onOpen() {} }), /알림 · 처리할 알림 2/);
  noHangul(draw('en', m.AlertsBell, { count: 2, alerts: { onReadAll() {} }, onOpen() {} }), 'alerts bell en');
});

test('차단 목록(자료 있음)·활동 제안 미리보기·담당자 고르기', async () => {
  const api = async () => ({ items: [{ userId: 2, name: 'Bob', createdAt: '2026-01-01T00:00:00Z' }] });
  // 정적 그리기는 비동기 자료를 기다리지 못하므로, 자료를 받은 뒤의 모습은 받아 그리는 부분(BlockedList)에 자료를 채워 그린다.
  const loaded = { api, items: [{ userId: 2, name: 'Bob', createdAt: '2026-01-01T00:00:00Z' }], setItems() {}, error: '', reload() {}, refresh: async () => {} };
  const koRow = draw('ko', m.BlockedList, loaded);
  assert.ok(koRow.includes('메시지와 알림을 숨기고 있어요'), 'ko data row');
  assert.ok(koRow.includes('Bob'));
  const enRow = draw('en', m.BlockedList, loaded);
  assert.ok(enRow.includes('Their messages and notifications are hidden'), 'en data row');
  assert.ok(enRow.includes('Bob'));
  noHangul(enRow, 'blocked list en');
  // 처음 읽기(자료 없음)
  noHangul(draw('en', m.BlockedUsers, { api }), 'blocked users en');
  assert.ok(draw('ko', m.BlockedUsers, { api }).includes('차단한 사용자'));
  const poll = { kind: 'poll', draft: { question: 'Lunch?', options: ['A', 'B'] }, incomplete: false };
  const props = { proposal: poll, post: async () => {}, sourceId: 1, roomId: 1 };
  const ko = draw('ko', m.ActivityPreview, props);
  assert.match(ko, /투표[\s\S]*미리보기/);
  assert.match(ko, />올리기</);
  const en = draw('en', m.ActivityPreview, props);
  assert.match(en, /Poll[\s\S]*Preview/);
  noHangul(en, 'activity preview en');
  const draft = { kind: 'ladder', draft: { title: '', players: ['A', 'B'], results: [] }, incomplete: true };
  assert.match(draw('ko', m.ActivityPreview, { ...props, proposal: draft }), /결과 정하기/);
  noHangul(draw('en', m.ActivityPreview, { ...props, proposal: draft }), 'activity draft en');
  const others = [{ userId: 1, name: 'Ann', role: 'QA' }, { userId: 2, name: 'Bob', disabled: true }];
  const doc = globalThis.document;
  globalThis.document = { documentElement: { dataset: {} }, activeElement: null, addEventListener() {}, removeEventListener() {} };
  try {
    const menu = { anchor: { getBoundingClientRect: () => ({ top: 0, left: 0, right: 10, bottom: 10, width: 10, height: 10 }) }, others, targets: [1], onPick() {}, onClose() {} };
    const enMenu = draw('en', m.TargetMenu, menu);
    assert.match(enMenu, /Choose an owner/);
    noHangul(enMenu, 'target menu en');
    assert.ok(draw('ko', m.TargetMenu, menu).includes('담당자를 선택해 주세요'));
  } finally {
    globalThis.document = doc;
  }
});

test('보내는 중 줄·티켓·알림 글: 서버 비교는 한국어, AI 로 가는 글은 한국어, 사람이 가져가는 글은 보는 언어', () => {
  // 파일만 보낸 글: 서버 본문은 한국어 "파일 N개"
  const files = [{ id: 'a', name: 'a.png' }, { id: 'b', name: 'b.png' }];
  const item = as('en', () => m.outItem({ roomId: 1, body: {}, text: '', files, me: { id: 1, name: 'Me' }, cid: 'c1' }));
  assert.equal(item.text, '2 files');
  const hit = as('en', () => m.matchPending([item], { roomId: 1, authorId: 1, kind: 'chat', body: '파일 2개', threadId: null }, 1));
  assert.equal(hit, 'c1');
  const request = { meta: { title: 'T' }, decision: { outcome: 'approve', decisionKind: 'tech', decidedByName: 'Ann', createdAt: '2026-11-11T01:00:00Z' } };
  const facts = as('en', () => m.ticketFacts({ roomTitle: 'general', request, question: { authorName: 'Bob', authorIsAi: true, body: 'Q' }, answer: { authorName: 'Bot', body: 'A' } }));
  const prompt = as('en', () => m.ticketPrompt(facts));
  assert.match(prompt, /판정 결과: 가능 \(Ann/);
  assert.match(prompt, /질문\(Bob님의 봇\)/);
  assert.doesNotMatch(prompt, /Feasible|'s bot/);
  const reflect = as('en', () => m.reflectPrompt(facts, [{ url: 'https://x/y', kind: { service: 'jira', label: 'Jira 티켓', title: 'A-1' } }]));
  assert.match(reflect, /판정 결과: 가능/);
  assert.doesNotMatch(reflect, /Feasible/);
  const draft = as('en', () => m.ticketDraft(facts));
  noHangul(draft, 'ticket draft en');
  assert.match(draft, /Title: T \(Feasible\)/);
  assert.match(draft, /Bob's bot/);
  const ko = as('ko', () => m.ticketDraft(as('ko', () => m.ticketFacts({ roomTitle: 'general', request, question: { authorName: 'Bob', authorIsAi: true, body: 'Q' }, answer: { authorName: 'Bot', body: 'A' } }))));
  assert.match(ko, /^제목: T \(가능\)\n\n## 배경\nOh! About ‘general’에서 나온 질문이에요 \(Bob님의 봇\)\./);
  assert.match(ko, /## 판정\n- 결과: 가능\n- 조건·메모: 없음\n- 판정한 사람: Ann · /);
  assert.match(ko, /## 할 일\n- \[ \] \(할 일을 적어 주세요\)/);
});

test('확인 단추: 한국어 제목은 영어 이름으로 시작해도 한국어 단추, 영어 제목은 영어 단추', () => {
  const ko = (title) => as('ko', () => m.confirmAction(title));
  assert.deepEqual(ko('Start 팀에서 나갈까요?'), { label: '나가기', danger: false });
  assert.deepEqual(ko('Delete 봇을 끌까요?'), { label: '끄기', danger: false });
  assert.deepEqual(ko('Update Bot 님을 관리자로 정할까요?'), { label: '관리자로 지정', danger: false });
  const en = (title) => as('en', () => m.confirmAction(title));
  assert.deepEqual(en('Unblock Ann?'), { label: 'Unblock', danger: false });
  // 영어 화면에서 한글 이름을 따옴표로 든 제목(폰 목록 줄의 삭제·나가기 확인)도 영어 동사·빨간 단추
  assert.deepEqual(en('Delete "배포 스크립트 점검"? This can\'t be undone.'), { label: 'Delete', danger: true });
  assert.deepEqual(en('Leave "배포 준비"? You\'ll need to be invited again to join.'), { label: 'Leave', danger: false });
  assert.deepEqual(en('Archive “디자인”?'), { label: 'Archive', danger: false });
  assert.deepEqual(en('Transfer the company lead role to Ann?'), { label: 'Transfer', danger: false });
  assert.deepEqual(en("2 to-dos aren't finished. Advance anyway?"), { label: 'Advance', danger: false });
  assert.deepEqual(en('Keep the files and rewind only the history?'), { label: 'Rewind', danger: false });
  assert.deepEqual(en('Ann has this stage. Get suggestions for the work you could split?'), { label: 'Get suggestions', danger: false });
  assert.deepEqual(en('Memories added after the cleanup will also be lost. Revert?'), { label: 'Undo', danger: false });
  assert.deepEqual(en('Stop setting up?'), { label: 'Confirm', danger: false });
  assert.deepEqual(ko('처음 설정을 그만둘까요?'), { label: '확인', danger: false });
});

test('알림·영어 복수형·상태 문구', () => {
  assert.equal(as('en', () => m.signupCodeError({ code: 'bad_code', detail: { left: 1 } })), "That verification code doesn't match. You can try 1 more time.");
  assert.equal(as('en', () => m.newMessageToast({ from: 'Svc', fromSvc: true })).startsWith('Service bot'), true);
  assert.equal(as('en', () => m.newMessageToast({ from: 'Bot', fromBot: true })), 'Bot (bot) sent a new message.');
  assert.equal(as('ko', () => m.LOCKED_SHORT.waiting), '메시지를 기다리는 중');
  assert.equal(as('en', () => m.LOCKED_SHORT.waiting), 'Waiting for messages');
  assert.equal(as('en', () => m.decisionHelp('tech')), 'Answer with Feasible, Feasible with conditions, or Not feasible');
});

test('⌘K 의 에이전트 작업·서비스 봇 줄과 범위 칩(목록 위 찾기 칸 대신, 2026-12-21)', () => {
  const row = { key: 'k1', name: 'Fix checkout', cwd: '/w/shop', ai: 'claude', at: Date.UTC(2026, 11, 20, 9) };
  const one = { id: 'p-0', row, query: 'check', onPick() {}, onChoose() {} };
  assert.match(draw('ko', m.AgentTaskRow, one), /palette-name[^>]*>[\s\S]*check[\s\S]*palette-meta">Claude Code · shop</);
  const hit = { ...one, hit: { entryId: 'e1', snippet: 'check the retry' } };
  assert.match(draw('ko', m.AgentTaskRow, hit), /palette-item two[\s\S]*palette-snippet/);
  noHangul(draw('en', m.AgentTaskRow, hit), 'agent task row en');
  assert.match(draw('ko', m.HistoryFindRow, { id: 'p-1', query: '재시도' }), /작업 기록에서 ‘재시도’ 찾기/);
  const find = draw('en', m.HistoryFindRow, { id: 'p-1', query: 'retry' });
  assert.match(find, /Search task history for &quot;retry&quot;/);
  noHangul(find, 'history find row en');
  const bot = { id: 'b1', name: 'Deploy bot', handle: 'deploy' };
  assert.match(draw('en', m.SvcBotRow, { id: 'p-2', b: bot, query: 'dep' }), /palette-meta">@deploy</);
  assert.match(draw('ko', m.ScopeChip, { text: '에이전트 작업', className: 'agent-scope' }), /class="scope-chip agent-scope"[\s\S]*aria-label="전체에서 검색"/);
  const chip = draw('en', m.ScopeChip, { text: 'Agent tasks', className: 'agent-scope' });
  assert.match(chip, /aria-label="Search everywhere"/);
  noHangul(chip, 'scope chip en');
  // 이어 가기·기존 작업 열기로 연 ⌘K: 범위 칩과 그 범위의 안내 글
  const pal = (locale) => draw(locale, m.SearchPalette, { rooms: [], space: null, onClose() {}, onOpen() {}, agentScope: true, onAgent() {} });
  assert.match(pal('ko'), /scope-chip-text">에이전트 작업<[\s\S]*placeholder="작업 이름이나 작업 기록으로 검색"/);
  const palEn = pal('en');
  assert.match(palEn, /scope-chip agent-scope[\s\S]*placeholder="Search by task name or task history"/);
  noHangul(palEn, 'palette agent scope en');
});
