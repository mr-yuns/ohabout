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
  exp('default as ConnStrip', 'components/ConnStrip.jsx'),
  exp('default as ListFind', 'components/ListFind.jsx'),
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
  exp('zoomLabel', 'lib/previewZoom.js'),
  exp('upEditOldRange', 'lib/upEdit.js'),
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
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
  assert.match(draw('ko', m.ConnStrip, { long: true, onReconnect() {} }), /서버와 연결이 끊겼어요[\s\S]*지금 다시 연결/);
  const conn = draw('en', m.ConnStrip, { long: true, onReconnect() {} });
  assert.match(conn, /Disconnected from the server[\s\S]*Reconnect now/);
  noHangul(conn, 'conn strip en');
  noHangul(draw('en', m.ConnStrip, {}), 'conn strip short en');
  assert.match(draw('ko', m.ListFind, { value: 'a', onChange() {} }), /placeholder="검색"[^>]*aria-label="검색"/);
  assert.match(draw('ko', m.ListFind, { value: 'a', onChange() {} }), /aria-label="검색어 지우기"/);
  const find = draw('en', m.ListFind, { value: 'a', onChange() {} });
  assert.match(find, /Clear search/);
  noHangul(find, 'list find en');
  assert.match(draw('ko', m.LoadingText), /불러오는 중/);
  assert.match(draw('en', m.LoadingText), /Loading/);
  assert.match(draw('ko', m.ManageStrip, { job: { action: 'archive', done: 1, total: 3 }, onStop() {} }), /중지/);
  noHangul(draw('en', m.ManageStrip, { job: { action: 'archive', done: 1, total: 3 }, onStop() {} }), 'manage strip en');
  assert.match(draw('ko', m.PaneBack, { title: '일반', onClick() {} }), /일반\(으\)로 돌아가기/);
  assert.match(draw('en', m.PaneBack, { title: 'general', onClick() {} }), /Back to general/);
  const pull = { anchorRef: { current: null }, state: 'busy', error: '' };
  assert.match(draw('ko', m.PullRefresh, { pull }), /위로 당겨 새로 고침[\s\S]*놓으면 새로 고침[\s\S]*목록을 새로 읽는 중/);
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
  const quotes = [{ id: 1, authorId: 2, authorName: 'Ann', at: '2026-01-01T00:00:00Z', text: 'Hello' }];
  const getMsg = (id) => ({ id, deleted: false, authorId: 2, authorName: 'Ann', at: '2026-01-01T00:00:00Z', body: 'Changed', kind: 'chat' });
  const list = { quotes, getMsg, onJump() {}, onRemove() {} };
  const ko = draw('ko', m.QuoteList, list);
  assert.match(ko, /빼기/);
  const en = draw('en', m.QuoteList, list);
  assert.match(en, /Remove/);
  noHangul(en.replace(/구성원 님| 님/g, ''), 'quotes en'); // quoteWho(electron/quotes.mjs)의 ' 님'은 이 작업 범위 밖
  const fold = draw('en', m.QuoteFold, { quotes, getMsg, onRemove() {}, onClear() {}, open: true });
  assert.match(fold, /1 selected message/);
  noHangul(fold.replace(/구성원 님| 님/g, ''), 'quote fold en');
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
  assert.match(draw('en', m.HiddenDesk, { work: agent, own: 'chat' }), /Agent work 2/);
  assert.equal(as('ko', () => m.placeLabel('chat')), '채널·다이렉트 메시지를 옆에 놓기');
  assert.equal(as('ko', () => m.placeLabel('agent')), '에이전트 작업을 옆에 놓기');
  assert.equal(as('en', () => m.placeLabel('chat')), 'Place channels and direct messages side by side');
  assert.equal(as('ko', () => m.hiddenSummary({ kind: 'agent', count: 2 })), '숨은 에이전트 작업 탭 2개');
  assert.equal(as('en', () => m.hiddenSummary({ kind: 'agent', count: 1 })), '1 hidden agent work tab');
  const menu = { both: true, dir: 'columns', swap() {}, orient() {}, hide() {}, orientBlock: () => '' };
  const items = draw('ko', m.WorkMenuItems, { work: menu, kind: 'chat', close() {} });
  assert.match(items, /자리 바꾸기[\s\S]*위아래로 놓기[\s\S]*채널·다이렉트 메시지 숨기기/);
  const enItems = draw('en', m.WorkMenuItems, { work: menu, kind: 'agent', close() {} });
  assert.match(enItems, /Swap places[\s\S]*Stack vertically[\s\S]*Hide agent work/);
  noHangul(enItems, 'work menu en');
  assert.match(draw('ko', m.WorkDivider, { ratio: 0.5, onResize() {}, onPreview() {} }), /aria-label="채널·다이렉트 메시지와 에이전트 작업 크기 조절"/);
  noHangul(draw('en', m.WorkDivider, { ratio: 0.5, onResize() {}, onPreview() {} }), 'work divider en');
});

test('차단 단추와 담당자 고르기는 영어로 그려도 한글이 없다', () => {
  const api = () => new Promise(() => {});
  noHangul(draw('en', m.ProfileBlockAction, { person: { userId: 1, name: 'Ann' }, api }), 'block action en');
});

test('글 동작·다시 알림·잠긴 글 문구', () => {
  const labels = (locale, kind) => as(locale, () => m.messageActions({ dm: kind, canPost: true, pinned: true, bookmarks: true, reminders: true, canEdit: true, canReport: true, pickable: true, askBot: true }).all.map((a) => a.label).join('|'));
  assert.match(labels('ko', false), /반응 추가\|.*선택\|채널에 인용 답장\|스레드에 답글\|복사\|공지 내리기\|북마크\|다시 알림\|수정\|메시지 신고\|삭제/);
  const en = labels('en', false);
  assert.match(en, /Add reaction\|.*Quote reply in channel\|Reply in thread\|Copy\|Unpin notice\|Bookmark\|Remind me\|Edit\|Report message\|Delete/);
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
  assert.equal(as('en', () => m.aiOffHint('Ann', 'ai')), "Ann's bot isn't ready right now. Once it is, it will research and answer.");
  noHangul(as('en', () => [m.aiOffHint('A', ''), m.aiManualHint('A'), m.answerMode({ ai: 'none' }), m.answerMode({ aiStatus: 'off' }), m.groupAnswerHint([{ ai: 'none' }]), m.decisionHelp('tech'), m.decisionHelp('x')].join('|')), 'ask hints en');
  assert.deepEqual(as('ko', () => [m.confirmAction('채널을 삭제할까요?'), m.confirmAction('이름을 바꿀까요?'), m.confirmAction('그냥?')]), [{ label: '삭제', danger: true }, { label: '바꾸기', danger: false }, { label: '확인', danger: false }]);
  assert.deepEqual(as('en', () => [m.confirmAction('Delete "general"? It cannot be undone.'), m.confirmAction('Leave "general"? An admin will need to add you again.'), m.confirmAction('Continue setting up?'), m.confirmAction('Something?')]), [{ label: 'Delete', danger: true }, { label: 'Leave', danger: true }, { label: 'Continue', danger: false }, { label: 'Confirm', danger: false }]);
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
  noHangul(as('en', () => [...m.REWRITE_STYLES.map((s) => s.label), ...Object.values(m.SEND_BLOCK_NOTE), m.composerWarnings({ connected: true, over: true, length: 5000, limit: 4000 }).join('')].join('|')), 'rewrite and send en');
});
