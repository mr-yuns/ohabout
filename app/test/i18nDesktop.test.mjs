// Mac 메인 프로세스의 글(3.1): 메뉴 막대, 네이티브 대화상자, macOS 알림, 대화 내보내기, 인용 글쓴이.
// 한국어는 옛 글과 한 글자도 다르지 않고, 영어에는 한글이 없어야 해요(사용자가 쓴 이름·제목은 예외).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { menuTemplate } from '../electron/menuTemplate.mjs';
import { applyLocale } from '../electron/locale.mjs';
import { createI18n, getLocale, setLocale, t } from '../core/i18n/index.mjs';
import { WS_TEXT } from '../core/workspaceText.mjs';
import { gameName as coreGameName } from '../core/games/index.mjs';
import { FLOW_START_TEXT } from '../core/flowStart.mjs';
import * as dlg from '../electron/dialogText.mjs';
import { NOTIFY_TITLE } from '../electron/notifyTitle.mjs';
import { shouldTellMain } from '../electron/notifyRules.mjs';
import { messagePreview } from '../core/notificationPreview.mjs';
import { messageAlert, senderName } from '../core/botName.mjs';
import { chatMarkdown, exportFileName } from '../electron/exportChat.mjs';
import { quoteWho, quotesText } from '../core/quotes.mjs';

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const noHangul = (text, what) => assert.ok(!HANGUL.test(String(text)), `${what}: ${text}`);
const withLocale = (locale, fn) => { const before = getLocale(); setLocale(locale); try { return fn(); } finally { setLocale(before); } };
// 새로고침(U-003)은 아래 따로 봐요(보기 메뉴 맨 위 ⌘R + 숨은 F5). 옛 메뉴 글 비교에서는 빼요.
const REFRESH_KEYS = ['CmdOrCtrl+R', 'F5'];
const labels = (items) => items.flatMap((i) => (i.type === 'separator' || REFRESH_KEYS.includes(i.accelerator) ? [] : [i.label, ...(i.submenu ? labels(i.submenu) : [])]));
const build = () => menuTemplate({ t, appName: 'ohabout', isPackaged: false, send() {}, changeChatFont() {}, appWindows: () => [] });
const fakeApp = (languages = ['en-US'], region = 'US') => ({ getPreferredSystemLanguages: () => languages, getLocaleCountryCode: () => region });

// ---- 메뉴
const KO_MENU = [
  'ohabout', 'ohabout 정보', '서비스', 'ohabout 가리기', '기타 가리기', '모두 보기', 'ohabout 종료',
  '파일', '에이전트', '서비스 봇', '새 채널', '새 다이렉트 메시지', '작업 맡기기', '검색', '작업 공간 열기·닫기', '설정…', '탭 또는 창 닫기', '창 닫기',
  '편집', '실행 취소', '다시 실행', '오려두기', '복사하기', '붙여넣기', '모두 선택',
  '보기', '밝게·어둡게 바꾸기', '사이드바 숨기기·보이기', '정보 칸 열기·닫기', '메시지 글자 작게', '메시지 글자 크게', '메시지 글자 기본 크기',
  '화면 전체 배율', '실제 크기', '확대', '축소', '전체 화면', '다시 불러오기', '개발자 도구',
  '창', '최소화', '확대/축소', '모두 앞으로 가져오기',
  '도움말', '단축키와 사용법', '처음 설정 다시 보기',
];

test('메뉴: 한국어 글은 옛 글과 같고(순서까지), 영어 메뉴에는 한글이 없어요', () => {
  withLocale('ko', () => assert.deepEqual(labels(build()), KO_MENU));
  withLocale('en', () => {
    const en = labels(build());
    assert.equal(en.length, KO_MENU.length);
    for (const label of en) noHangul(label, 'menu');
    assert.ok(en.includes('New Channel…') && en.includes('Settings…') && en.includes('Quit ohabout'));
    // 맥 메뉴 막대 규칙(Apple HIG): 모든 항목 Title Case, 표준 이름, 입력을 더 받는 창을 여는 항목은 …로 끝나요.
    for (const label of ['Hide Others', 'Show All', 'Select All', 'Enter Full Screen', 'Bring All to Front', 'New Direct Message…', 'New Task…', 'Search…']) assert.ok(en.includes(label), label);
    const lower = new Set(['a', 'an', 'the', 'or', 'and', 'of', 'to', 'in', 'on', 'for']);
    for (const label of en) {
      const words = label.replace(/…$/, '').split(/\s+/);
      words.forEach((w, i) => assert.ok(i > 0 && lower.has(w) ? true : /^[A-Z0-9]|^ohabout$/.test(w), `Title Case: ${label}`));
    }
  });
});

test('메뉴: 단축키와 동작은 언어와 상관없이 그대로', () => {
  const sent = [];
  const tpl = menuTemplate({ t, appName: 'a', isPackaged: true, send: (...a) => sent.push(a), changeChatFont() {}, appWindows: () => [] });
  const file = tpl[1].submenu;
  assert.equal(file.find((i) => i.accelerator === 'CmdOrCtrl+N').label, t('desktop.menu.newChannel'));
  file.find((i) => i.accelerator === 'CmdOrCtrl+K').click();
  assert.deepEqual(sent, [['menu:command', 'search']]);
  // 포장한 앱에는 개발자 도구가 없어요
  assert.ok(!labels(tpl).includes('개발자 도구') && !labels(tpl).includes('Developer tools'));
});

test('보기 › 새로고침: 배포판에도 ⌘R 과 숨은 F5 가 같은 화면 명령(refresh)을 보내고, 개발판 창 다시 띄우기는 ⌥⌘R', () => {
  for (const isPackaged of [true, false]) {
    const sent = [];
    const tpl = menuTemplate({ t, appName: 'a', isPackaged, send: (...a) => sent.push(a), changeChatFont() {}, appWindows: () => [] });
    const view = tpl[3].submenu;
    assert.equal(view[0].accelerator, 'CmdOrCtrl+R');
    assert.equal(view[0].label, t('desktop.menu.refresh'));
    assert.deepEqual([view[1].accelerator, view[1].visible, view[1].acceleratorWorksWhenHidden], ['F5', false, true]);
    view[0].click(); view[1].click();
    assert.deepEqual(sent, [['menu:command', 'refresh'], ['menu:command', 'refresh']]);
    assert.ok(!view.some((i) => i.role === 'reload' && i.accelerator !== 'Alt+CmdOrCtrl+R'), '⌘R 은 창을 다시 띄우지 않음');
    assert.equal(view.some((i) => i.role === 'reload'), !isPackaged);
  }
  withLocale('ko', () => assert.equal(t('desktop.menu.refresh'), '새로고침'));
  withLocale('en', () => assert.equal(t('desktop.menu.refresh'), 'Refresh'));
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /if \(cmd === 'refresh' && !refreshVisible\(\) && snapRef\.current\) reloadHere\(snapRef\.current\.room\.id\)/);
});

test('언어 바꾸기: 같은 언어로 다시 정하면 메뉴를 다시 만들지 않고, 바뀌면 새 언어로 만들어요', () => {
  const before = getLocale();
  setLocale('ko');
  try {
    let built = 0; let lastFile = '';
    const onChange = () => { built += 1; lastFile = build()[1].label; };
    assert.equal(applyLocale({ setting: 'ko', app: fakeApp(), onChange }), 'ko');
    assert.equal(built, 0);
    assert.equal(applyLocale({ setting: 'en', app: fakeApp(), onChange }), 'en');
    assert.equal(built, 1);
    assert.equal(lastFile, 'File');
    assert.equal(applyLocale({ setting: 'en', app: fakeApp(), onChange }), 'en');
    assert.equal(built, 1);
    assert.equal(applyLocale({ setting: 'ko', app: fakeApp(), onChange }), 'ko');
    assert.equal(built, 2);
    assert.equal(lastFile, '파일');
  } finally { setLocale(before); }
});

// ---- 대화상자
test('대화상자: 한국어는 옛 글 그대로', () => {
  withLocale('ko', () => {
    assert.deepEqual(dlg.keyAskText({ name: '가온', reason: 'seen' }), { title: '가온 님이 새 기기에서 다시 로그인했어요.', message: '가온 님이 계정 확인을 마치면 자동으로 처리돼요.' });
    const room = dlg.keyAskText({ name: '가온', kind: 'room', targetName: '배포' });
    assert.equal(room.title, '가온 님이 ‘배포’의 메시지를 볼 수 있게 할까요?');
    assert.equal(room.message, '가온 님이 ‘배포’의 메시지를 볼 수 있게 할까요? 이전 메시지도 모두 보여요.');
    assert.equal(dlg.keyChangedNotice(''), '어느 구성원 님이 새 기기에서 다시 로그인했어요.\n지난 메시지는 어느 구성원 님이 원래 쓰던 기기에서 확인을 마치면 다시 볼 수 있어요.');
    assert.equal(dlg.trustBrokenText({}).approve, '새로 시작');
    assert.equal(dlg.folderConfirmText('/a/배포', { level: 'ok' }, { dm: false }).message, '‘배포’ 폴더를 이 채널의 작업 폴더로 연결할까요? 폴더 내용이 답으로 채널에 나갈 수 있어요.');
    assert.equal(dlg.folderConfirmText('/Volumes/X', { level: 'warn', reason: '디스크 전체예요. 모든 파일이 답으로 공유될 수 있어요.' }, true).message, '‘X’ 폴더를 이 다이렉트 메시지의 작업 폴더로 연결할까요? 디스크 전체예요. 모든 파일이 답으로 공유될 수 있어요.');
    assert.deepEqual(dlg.leftoverQuitText({ files: 2, dialogs: 1 }, 'quit'), { message: '앱을 끄면 아래 내용이 사라져요. 앱을 끌까요?', detail: '• 보내지 않은 첨부 2개\n• 쓰다 만 대화상자 글', buttons: ['종료', '취소'] });
    assert.deepEqual(dlg.closeWindowText({ terminals: 1 }), { message: '창을 닫으면 아래 내용이 사라져요. 창을 닫을까요?', detail: '• 실행 중인 터미널 1개', buttons: ['창 닫기', '취소'] });
    const busy = dlg.busyQuitText([{ roomId: 3, title: '배포', running: '조사 중', edits: 2, queued: 1 }], 'update');
    assert.equal(busy.message, '봇·에이전트가 1곳에서 일하는 중이에요. 업데이트할까요?');
    assert.equal(busy.detail, '• 배포: 조사 중 · 고친 파일 2개 · 대기 중인 요청 1개\n\n끝나면 업데이트: 하던 일이 끝나면 업데이트해요.\n멈추고 업데이트: 지금 멈추고 대기 중인 요청은 보내지 않아요.');
    assert.deepEqual(busy.buttons, ['끝나면 업데이트', '멈추고 업데이트', '취소']);
    assert.equal(busy.waiting, '하던 일이 끝나면 업데이트해요.');
    const job = dlg.busyQuitText([{ title: '', running: '', manage: { action: 'archive', done: 1234, total: 5000 } }], 'quit');
    assert.equal(job.message, '작업을 보관하는 중이에요. 앱을 끌까요?');
    assert.ok(job.detail.startsWith('• 작업 보관: 1,234/5,000개'));
    assert.deepEqual(dlg.quitAskText([], {}), { message: '봇·에이전트가 일하는 중이에요. 그래도 끝낼까요?', detail: '\n끝내면 하던 일은 멈추고 기록에 남겨요.', buttons: ['끝내기', '취소'] });
    assert.equal(dlg.saveErrorText({ code: 'ENOSPC' }), '디스크 공간이 부족해 파일을 저장하지 못했어요. 공간을 비운 뒤 다시 시도해 주세요.');
    const close = dlg.workspaceCloseText({ mode: 'worktree', dirty: 7, files: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ahead: 2, branch: 'feat/x' });
    assert.equal(close.message, '작업 공간을 닫을까요?\n• 지워져요: 작업 폴더, 작업 기억(WORK.md), 작업 공간 일지와 이어 가던 작업 정보\n• 커밋하지 않은 변경 7개도 지워져요: a, b, c, d, e 외\n• 남아요: 원래 저장소, 커밋 2개가 있는 브랜치(feat/x), 패널의 지난 기록\n지운 것은 되돌릴 수 없어요.');
    assert.deepEqual(close.buttons, ['작업 공간 닫기', '취소']);
    assert.equal(dlg.workspaceDiscardText(null).message, '남은 작업 공간 폴더를 지울까요?\n• 정보를 읽지 못한 작업 공간 폴더예요. 안의 파일이 모두 지워지고 되돌릴 수 없어요.');
    assert.ok(dlg.workspaceDiscardText({ mode: 'direct' }).message.startsWith('남은 작업 폴더를 지울까요?\n'));
    // 코어 문구(폰이 같이 쓰는 WS_TEXT)와 같은 글
    const take = dlg.workspaceTakeoverText({ name: '내 맥' });
    assert.equal(take.message, `${WS_TEXT.takeoverAsk}\n• ${WS_TEXT.takeoverWhere('내 맥')}\n• ${WS_TEXT.takeoverNote}`);
    assert.deepEqual(take.buttons, [WS_TEXT.takeoverButton, '취소']);
    assert.equal(dlg.workspaceDiscardText({ mode: 'direct' }).approve, WS_TEXT.leftDiscard);
    assert.equal(dlg.leftoversDiscardAllText(3).approve, WS_TEXT.leftDiscardAll);
    assert.equal(dlg.leftoversDiscardAllText(3).message, '남은 작업 폴더 3개를 모두 지울까요?\n• 작업 폴더와 그 안의 커밋하지 않은 변경, git이 무시하는 파일이 모두 지워져요.\n• 커밋이 있는 브랜치와 원래 저장소는 남아요.\n지운 것은 되돌릴 수 없어요.');
  });
});

test('대화상자: 영어에는 한글이 없어요(사용자가 쓴 이름은 예외)', () => {
  withLocale('en', () => {
    const all = [
      dlg.keyAskText({ name: 'Ann', reason: 'changed' }), dlg.keyAskText({ name: 'Ann', kind: 'room', targetName: 'Launch' }), dlg.keyAskText({ name: '', kind: 'space' }),
      dlg.keyChangedNotice('Ann'), dlg.keyChangedNotice(''), dlg.trustBrokenText({ local: true }), dlg.trustBrokenText({}),
      dlg.folderConfirmText('/a/Docs', { level: 'ok' }, { dm: true }), dlg.folderConfirmText('/a/Docs', { level: 'ok' }, null),
      dlg.folderConfirmText('/Volumes/X', { level: 'warn', reason: '디스크 전체예요. 모든 파일이 답으로 공유될 수 있어요.' }, false),
      dlg.folderConfirmText('/Users/a/Documents', { level: 'warn', reason: '~/Documents 전체예요. 개인 파일도 답으로 공유될 수 있어요.' }, false),
      dlg.leftoverQuitText({ files: 1, uploads: 2, dialogs: 3, terminals: 1 }, 'update'), dlg.leftoverQuitText({ dialogs: 1 }, 'quit'), dlg.closeWindowText({ files: 2 }),
      dlg.busyQuitText([{ roomId: 3, title: 'Launch', running: 'Researching', edits: 2, queued: 1, tasks: 1 }], 'quit', { files: 1 }),
      dlg.busyQuitText([{ roomId: 'solo:1', title: 'Task', running: '', edits: 0, queued: 0 }], 'update'),
      dlg.busyQuitText([{ title: '', running: '', manage: { action: 'delete', done: 1234, total: 5000 } }], 'quit'),
      dlg.busyQuitText(Array.from({ length: 8 }, (_, i) => ({ roomId: i + 1, title: `Room ${i}`, running: 'Working', edits: 0, queued: 0 })), 'update'),
      dlg.quitAskText([{ title: '', running: 'Working', edits: 1, queued: 2, tasks: 3 }], { terminals: 1 }),
      dlg.saveErrorText({ code: 'ENOSPC' }), dlg.saveErrorText({ code: 'EROFS' }), dlg.saveErrorText({ code: 'EACCES' }), dlg.saveErrorText({ message: 'x' }),
      dlg.workspaceCloseText({ mode: 'worktree', missing: true, dirty: 1, files: ['a.js'], ignored: 2, ignoredNames: ['b', 'c'], submodules: ['s'], linkChanged: true, ahead: 1, branch: 'feat/x' }),
      dlg.workspaceCloseText({ mode: 'worktree', unknown: true }), dlg.workspaceCloseText({ mode: 'direct', folder: '/a/Docs' }), dlg.workspaceCloseText({}),
      dlg.workspaceDiscardText(null), dlg.workspaceDiscardText({ mode: 'direct' }),
      dlg.workspaceTakeoverText({ name: 'My Mac', at: '2026-11-17T01:00:00Z' }), dlg.leftoversDiscardAllText(1), dlg.leftoversDiscardAllText(4),
    ];
    for (const item of all) noHangul(JSON.stringify(item), 'dialog');
    assert.equal(dlg.keyAskText({ name: 'Ann', kind: 'room', targetName: 'Launch' }).message, `Let Ann view messages in "Launch"? They'll also see earlier messages.`);
    // 이름·곳을 모를 때도 문장이 자연스러워요(기본 이름을 문장 가운데에 넣지 않고, 기본 대상에는 따옴표를 붙이지 않음)
    assert.equal(dlg.keyAskText({ name: '', kind: 'room', targetName: '' }).title, 'Let someone view messages in this channel?');
    assert.equal(dlg.keyAskText({ name: 'Ann', kind: 'space', targetName: '' }).title, 'Let Ann view messages in this workspace?');
    assert.equal(dlg.keyAskText({ name: '', reason: 'seen' }).message, 'This is handled automatically once they finish verifying their account.');
    assert.equal(dlg.keyAskText({ name: '', reason: 'seen' }).title, 'Someone signed in again on a new device.');
    assert.equal(dlg.keyChangedNotice(''), 'A member signed in again on a new device.\nYou can see earlier messages again once they finish verifying on the device they used before.');
    assert.equal(dlg.folderConfirmText('/a/Docs', { level: 'ok' }, null).message, `Connect "Docs" as the working folder? The folder's contents may be shared in answers.`);
    assert.equal(dlg.leftoverQuitText({ files: 1 }, 'quit').detail, '• 1 unsent attachment');
    assert.equal(dlg.leftoverQuitText({ files: 2 }, 'quit').detail, '• 2 unsent attachments');
    assert.equal(dlg.folderConfirmText('/a/Docs', { level: 'ok' }, { dm: true }).message, `Connect "Docs" as the working folder for this direct message? The folder's contents may be shared in answers in this direct message.`);
    assert.equal(dlg.workspaceDiscardText({ mode: 'direct' }).message.split('\n')[0], 'Delete the leftover working folder?');
    assert.equal(dlg.busyQuitText([{ title: '', running: '', manage: { action: 'delete', done: 1234, total: 5000 } }], 'quit').detail.split('\n')[0], '• Deleting tasks: 1,234/5,000');
  });
});

// ---- 알림
test('알림 제목: 한국어는 옛 글 그대로, 영어에는 한글이 없어요', () => {
  const koSub = (m) => ({ ...m, from: m.from });
  withLocale('ko', () => {
    assert.equal(NOTIFY_TITLE.question(koSub({ from: '가온' })), '가온 님이 질문했어요.');
    assert.equal(NOTIFY_TITLE.question({ from: '나나님의 봇', fromBot: true }), '나나님의 봇이 질문했어요.');
    assert.equal(NOTIFY_TITLE.mention({ from: 'CI', fromSvc: true }), '서비스 봇 ‘CI’가 나를 멘션했어요.');
    assert.equal(NOTIFY_TITLE.decision_request(), '내 판정을 기다리고 있어요.');
    assert.equal(NOTIFY_TITLE.decision({ from: '가온' }), '가온 님이 판정했어요.');
    assert.equal(NOTIFY_TITLE.answer({ from: '가온' }), '가온 님이 답했어요.');
    assert.equal(NOTIFY_TITLE.reply({ from: '가온' }), '가온 님이 내 메시지에 답장했어요.');
    assert.equal(NOTIFY_TITLE.invited({ from: '가온' }), '가온 님이 채널에 초대했어요.');
    assert.equal(NOTIFY_TITLE.thread({ from: '가온' }), '가온 님이 스레드에 답글을 달았어요.');
    assert.equal(NOTIFY_TITLE.due({ phase: 'over' }), '판정 기한이 지났어요.');
    assert.equal(NOTIFY_TITLE.due({}), '판정 기한이 하루 안 남았어요.');
    assert.equal(NOTIFY_TITLE.pending({ name: '가온' }), '가온 님이 가입을 신청했어요.');
    assert.equal(NOTIFY_TITLE.org_pending({ name: '가온' }), '가온 님이 회사 가입을 신청했어요.');
    assert.equal(NOTIFY_TITLE.org_pending({}), '회사 가입 승인을 기다리는 사람이 있어요.');
    assert.equal(NOTIFY_TITLE.chat({ from: '가온' }), '가온 님이 새 메시지를 보냈어요.');
    assert.equal(NOTIFY_TITLE.chat({ from: '가온', keyword: '배포' }), '가온 님의 메시지에 ‘배포’ 키워드가 있어요.');
    assert.equal(NOTIFY_TITLE.space_added({ from: '가온' }), '가온 님이 워크스페이스에 추가했어요.');
    assert.equal(NOTIFY_TITLE.turn({ roomTitle: '배포', stageLabel: '검토' }), '배포 채널이 검토 단계가 됐어요. 내 차례예요.');
    assert.equal(NOTIFY_TITLE.game_turn({ gameType: 'omok' }), `${coreGameName('omok')} · 내 차례예요.`);
    assert.equal(NOTIFY_TITLE.assign({ from: '가온' }), '가온 님이 분담을 요청했어요.');
    assert.equal(NOTIFY_TITLE.assign({ from: '가온', taskTitle: '로그인' }), '가온 님이 ‘로그인’ 분담을 요청했어요.');
    assert.equal(NOTIFY_TITLE.returned({ from: '가온' }), '가온 님이 분담 요청을 돌려보냈어요.');
    assert.equal(NOTIFY_TITLE.returned({ from: '가온', taskTitle: '로그인' }), '가온 님이 ‘로그인’을 돌려보냈어요.');
    assert.equal(NOTIFY_TITLE.returned({ from: '가온', taskTitle: '배포' }), '가온 님이 ‘배포’를 돌려보냈어요.');
  });
  withLocale('en', () => {
    for (const [kind, fn] of Object.entries(NOTIFY_TITLE)) {
      for (const m of [{ from: 'Ann', name: 'Ann', roomTitle: 'Launch', stageLabel: 'Review', gameType: 'omok', taskTitle: 'Login' }, { from: "Ann's bot", fromBot: true }, { from: 'CI', fromSvc: true, keyword: 'deploy' }, { phase: 'over' }, {}]) noHangul(fn(m), kind);
    }
    assert.equal(NOTIFY_TITLE.question({ from: 'Ann' }), 'Ann asked a question.');
    assert.equal(NOTIFY_TITLE.question({ from: "Ann's bot", fromBot: true }), "Ann's bot asked a question.");
    assert.equal(NOTIFY_TITLE.mention({ from: 'CI', fromSvc: true }), 'Service bot "CI" mentioned you.');
    assert.equal(NOTIFY_TITLE.returned({ from: 'Ann', taskTitle: 'Login' }), 'Ann sent back "Login".');
    assert.equal(NOTIFY_TITLE.chat({ from: "Ann's bot", fromBot: true }), "Ann's bot sent a new message.");
  });
});

test('새 메시지 알림: 봇 보낸이는 한 문장 키로(○○님의 봇 → Ann’s bot)', () => {
  const room = { id: 1, title: 'Room', joined: true };
  const botMsg = { authorId: 2, authorName: 'Ann', authorIsAi: true, body: 'hello' };
  withLocale('ko', () => {
    assert.equal(shouldTellMain(botMsg, room, { id: 9 }).from, 'Ann님의 봇');
    assert.equal(shouldTellMain({ ...botMsg, authorName: ' ' }, room, { id: 9 }).from, '알 수 없음님의 봇');
    assert.equal(shouldTellMain({ ...botMsg, authorBotAlias: ' 도우미 ' }, room, { id: 9 }).from, '도우미');
  });
  withLocale('en', () => {
    const tell = shouldTellMain(botMsg, room, { id: 9 });
    assert.equal(tell.from, "Ann's bot");
    assert.equal(shouldTellMain({ ...botMsg, authorName: ' ' }, room, { id: 9 }).from, "Someone's bot");
    assert.equal(shouldTellMain({ ...botMsg, authorBotAlias: 'Helper' }, room, { id: 9 }).from, 'Helper');
    // 알림 제목: 이름이 이미 bot 으로 끝나면 꼬리를 또 붙이지 않아요
    const alert = messageAlert({ kind: 'chat', ...tell }, t);
    assert.deepEqual(alert, { title: "Ann's bot", body: 'hello' });
    assert.equal(senderName('Helper', true, false, t), 'Helper (bot)');
    assert.equal(senderName('CI', true, true, t), 'Service bot "CI"');
    assert.equal(messageAlert({ kind: 'mention', from: 'Ann', body: 'x' }, t).title, 'Ann · Mentioned you');
    assert.equal(messageAlert({ kind: 'chat', from: 'Ann', keyword: 'deploy', body: 'x' }, t).title, 'Ann · Keyword "deploy"');
    assert.equal(NOTIFY_TITLE.chat({ from: 'Helper', fromBot: true }), 'Helper (bot) sent a new message.');
    for (const k of ['chat', 'mention', 'thread', 'reply', 'question', 'answer']) noHangul(messageAlert({ kind: k, from: 'Ann', fromBot: true, body: 'x' }, t).title, k);
  });
  withLocale('ko', () => {
    assert.equal(messageAlert({ kind: 'thread', from: '가온', body: 'x' }).title, '가온 · 스레드 답글');
    assert.equal(messageAlert({ kind: 'chat', from: '도우미', fromBot: true, body: 'x' }).title, '도우미 · 봇');
    assert.equal(messageAlert({ kind: 'chat', from: '나나님의 봇', fromBot: true, body: 'x' }).title, '나나님의 봇');
    assert.equal(messageAlert({ kind: 'chat', from: 'CI', fromSvc: true, keyword: '배포', body: 'x' }).title, "서비스 봇 ‘CI’ · ‘배포’ 키워드");
  });
});

test('알림 본문 미리보기: 사진·첨부 개수', () => {
  withLocale('ko', () => {
    assert.equal(messagePreview({ meta: { files: [{ mime: 'image/png' }, { mime: 'image/jpeg' }] } }), '사진 2장');
    assert.equal(messagePreview({ meta: { files: [{ mime: 'image/png' }, { mime: 'text/plain' }] } }), '첨부 파일 2개');
  });
  withLocale('en', () => {
    assert.equal(messagePreview({ meta: { files: [{ mime: 'image/png' }] } }), '1 photo');
    assert.equal(messagePreview({ meta: { files: [{ mime: 'image/png' }, { mime: 'image/png' }] } }), '2 photos');
    assert.equal(messagePreview({ meta: { files: [{ mime: 'text/plain' }] } }), '1 attachment');
    assert.equal(messagePreview({ meta: { files: [{ mime: 'text/plain' }, { mime: 'text/plain' }, { mime: 'text/plain' }] } }), '3 attachments');
  });
});

test('그 밖의 알림 글: 한국어는 옛 글, 영어에는 한글이 없어요', () => {
  const ko = createI18n('ko').t;
  const en = createI18n('en').t;
  const cases = [
    ['desktop.notify.remindMany', {}, '다시 볼 것이 있어요'], ['desktop.notify.remindManyBody', { n: 3 }, '다시 알림 3개가 시각이 됐어요. 내 차례에서 확인해 주세요.'],
    ['desktop.notify.remindOne', {}, '다시 알림'], ['desktop.notify.remindOneFallback', {}, '알림을 건 메시지를 확인해 주세요.'],
    ['desktop.notify.isolationTitle', {}, '봇 플랫폼 로그인을 확인해 주세요'],
    ['desktop.notify.aiDoneSolo', {}, '답했어요'], ['desktop.notify.aiDoneSoloBodyNamed', { name: '정리' }, '‘정리’ 작업에 답이 왔어요.'], ['desktop.notify.aiDoneSoloBody', {}, '에이전트 작업에 답이 왔어요.'],
    ['desktop.notify.aiDoneArea', {}, '내 에이전트가 답했어요'], ['desktop.notify.aiDoneAreaBody', { where: '‘배포’ 채널에서', title: '배포', kind: 'channel' }, '‘배포’ 채널에서 내 에이전트가 답했어요.'],
    ['desktop.notify.aiDoneAreaBodyPlain', {}, '작업 공간 창에서 확인해 주세요.'], ['desktop.notify.draftTitle', {}, '작업 공간 초안을 확인해 주세요'],
    ['desktop.notify.flowBrief', {}, '내 에이전트가 이해한 내용을 확인해 주세요'], ['desktop.notify.flowPlan', {}, '내 에이전트가 할 일을 제안했어요'],
    ['desktop.notify.flowBlocked', {}, '내 에이전트가 물어볼 것을 확인해 주세요'], ['desktop.notify.flowAsk', {}, '내 에이전트가 내 답을 기다려요'], ['desktop.notify.flowDone', {}, '내 에이전트가 끝낸 일을 확인해 주세요'],
    ['desktop.notify.flowIncoming', {}, FLOW_START_TEXT.incomingTitle], ['desktop.notify.flowWhyNew', {}, FLOW_START_TEXT.why.new], ['desktop.notify.flowWhyAnswers', {}, FLOW_START_TEXT.why.answers], ['desktop.notify.flowWhyResume', {}, FLOW_START_TEXT.why.resume],
    ['desktop.notify.flowIncomingBody', { title: '로그인', why: FLOW_START_TEXT.why.new }, `「로그인」 ${FLOW_START_TEXT.why.new}`],
    ['desktop.notify.flowRemindTitle', {}, '확인할 것이 기다리고 있어요'], ['desktop.notify.flowRemindBody', { room: '배포' }, '‘배포’ 채널에서 확인할 것이 기다리고 있어요.'],
    ['desktop.notify.heldTitle', {}, '알림 받는 시간이 됐어요'], ['desktop.notify.heldBody', { n: 2 }, '알림 받는 시간 밖에 온 알림 2개가 있어요.'],
    ['desktop.notify.terminalWait.permission', {}, '승인을 기다려요'], ['desktop.notify.terminalWait.question', {}, '내 답을 기다려요'], ['desktop.notify.terminalWait.auth', {}, '로그인이 필요해요'], ['desktop.notify.terminalWait.turn', {}, '내 차례예요'],
    ['desktop.notify.terminalDone', {}, '일을 마쳤어요'], ['desktop.notify.terminalStopped', {}, '멈췄어요'], ['desktop.notify.terminalBody', { where: '앱' }, '‘앱’ 터미널'], ['desktop.notify.terminal', {}, '터미널'],
    ['desktop.notify.withWho', { who: 'Cursor', what: '답했어요' }, 'Cursor · 답했어요'], ['desktop.notify.agent', {}, '에이전트'],
    ['desktop.notify.approvalWait', {}, '확인을 기다려요'], ['desktop.notify.approvalWaitArea', {}, '내 에이전트가 확인을 기다리고 있어요'], ['desktop.notify.askWait', {}, '내 답을 기다려요'], ['desktop.notify.askWaitArea', {}, '내 에이전트가 물어보고 있어요'],
    ['desktop.notify.formWaitArea', {}, '내 에이전트가 입력을 기다리고 있어요'], ['desktop.notify.formTool', { server: 'Slack' }, 'Slack 입력 요청'],
    ['desktop.notify.botReadTitle', { caller: '가온' }, '가온님의 봇 요청 · 파일 읽기'], ['desktop.notify.botRunTitle', { caller: '가온' }, '가온님이 봇을 불렀어요'], ['desktop.notify.svcAskTitle', { bot: 'CI' }, 'CI · 서비스 봇이 확인을 기다려요'],
    ['desktop.notify.memberFallback', {}, '구성원'], ['desktop.notify.svcFallback', {}, '서비스 봇'],
    ['desktop.notify.testTitle', {}, '시험 알림'], ['desktop.notify.testBody', {}, '알림이 이렇게 보여요.'], ['desktop.notify.setupBody', {}, '이렇게 알려 드릴게요.'],
    ['desktop.dialog.startFailTitle', {}, 'Oh! About을 시작하지 못했어요'], ['desktop.dialog.startFailHint', {}, '디스크 공간과 폴더 권한을 확인해 주세요.'],
    ['desktop.dialog.confirm.importOld', {}, '예전 자료를 가져오고 앱을 다시 열까요?'], ['desktop.dialog.confirm.switchAsk', {}, '내 에이전트가 일하는 중이에요. 계정을 바꾸면 멈춰요. 바꿀까요?'],
    ['desktop.dialog.confirm.logoutPurge', {}, '로그아웃해도 이 Mac에 남는 메시지와 작업 공간 기록을 삭제할까요? 작업 공간 기록은 되살릴 수 없어요.'],
    ['desktop.dialog.confirm.extraFolders', { names: '‘a’' }, '추가 폴더를 연결할까요?\n‘a’\n내용이 답으로 공유될 수 있어요.'],
    ['desktop.dialog.confirm.reviewOff', { where: '이 채널에서', kind: 'channel' }, '이 채널에서 작업 공간의 답을 확인 없이 바로 공유하게 바꿀까요?'],
    ['desktop.dialog.confirm.reviewCheckbox', { where: '이 채널에서는', kind: 'channel' }, '이 채널에서는 답을 올리기 전에 내가 먼저 확인하기'],
    ['desktop.dialog.confirm.saveFile', { name: 'a.sh', kind: 'sh' }, '‘a.sh’ 파일을 저장할까요? 열면 프로그램이 실행될 수 있어요(.sh).'],
    ['desktop.dialog.confirm.adoptFolder', { where: '이 채널의', folder: '배포', reason: '내용이 답으로 공유될 수 있어요.', kind: 'channel' }, '이 채널의 참고 폴더를 ‘배포’ 폴더로 바꿀까요? 이 작업을 쓰던 폴더예요. 내용이 답으로 공유될 수 있어요.'],
    ['desktop.dialog.confirm.defaultFolder', { path: '/a', reason: '디스크 전체예요. 모든 파일이 답으로 공유될 수 있어요.' }, '‘/a’을 이 Mac의 기본 작업 폴더로 쓸까요? 디스크 전체예요. 모든 파일이 답으로 공유될 수 있어요.'],
    ['desktop.dialog.confirm.deviceApprove', {}, '새 기기의 로그인을 승인할까요?'], ['desktop.dialog.confirm.deviceUnknown', {}, '알 수 없는 기기'], ['desktop.dialog.confirm.deviceHint', {}, '직접 시작한 요청인 경우에만 승인해 주세요.'],
    ['desktop.dialog.pick.terminalFolder', {}, '터미널에서 사용할 폴더를 선택해 주세요.'], ['desktop.dialog.pick.referenceFolder', {}, '작업 공간의 참고 폴더를 선택해 주세요.'],
    ['desktop.dialog.pick.undoFolder', {}, '편집 전 파일의 사본을 저장할 폴더를 선택해 주세요.'], ['desktop.dialog.pick.roomFiles', { where: '채널에', kind: 'channel' }, '채널에 올릴 파일을 선택해 주세요. 하나에 20MB까지 올릴 수 있어요.'],
    ['desktop.dialog.pick.workAreaFiles', {}, '작업 공간에 보여 줄 파일을 선택해 주세요(하나에 20MB).'], ['desktop.dialog.pick.agentFiles', {}, '에이전트에게 보여 줄 파일을 선택해 주세요(하나에 20MB).'],
    ['desktop.dialog.screenFail.message', {}, '화면을 다시 표시하지 못했어요.'], ['desktop.dialog.screenFail.detail', {}, '앱을 끈 뒤 다시 열어 주세요.'],
  ];
  for (const [key, params, expected] of cases) {
    assert.equal(ko(key, params), expected, key);
    noHangul(en(key, { ...params, where: undefined, name: params.name && 'x', title: params.title && 'x', folder: params.folder && 'x', room: params.room && 'x', caller: params.caller && 'x', names: params.names && 'x', reason: params.reason && 'x', who: params.who && 'x', what: params.what && 'x', why: params.why && 'x' }), key);
  }
});

test('main.mjs: 대화상자·알림 호출에 한글이 남지 않아요', () => {
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8').split('\n');
  // 한국어 조사 인자('에서' 등)는 한국어 문장을 만드는 값이라 빼고 봐요.
  const bad = src.map((line, i) => [i + 1, line]).filter(([, line]) => !line.trim().startsWith('//') && /new Notification\(|dialog\.show(?:MessageBox|OpenDialog|SaveDialog|ErrorBox)|confirmBox\(/.test(line) && HANGUL.test(line.replace(/\/\/.*$/, '').replace(/'(?:에서는|에서|에는|에|의)'/g, '')));
  // 3.3b 에서 두 곳도 main 영역 사전으로 옮겼어요(koSettingName 이 주는 ACP 설정 이름은 3.3c 가 옮겨요).
  assert.equal(bad.length, 0, bad.map(([n, l]) => `${n}: ${l.trim().slice(0, 80)}`).join('\n'));
});

// ---- 내보내기·인용
test('대화 내보내기: 한국어는 옛 모양 그대로, 영어에는 한글이 없어요', () => {
  const entries = [
    { type: 'me', text: 'Hello', at: '2026-11-17T01:00:00Z', files: [{ name: 'a.png' }], quotes: [{ text: 'quoted', author: 'Ann', ai: false }, { text: 'bot', author: 'Bo', ai: true }, { text: 'x', author: '', ai: false }] },
    { type: 'ai', text: 'Done', at: '2026-11-17T01:00:05Z', parts: [{ kind: 'tool', label: 'Bash', target: 'ls', status: 'denied' }, { kind: 'tool', tool: 'Edit', status: 'error' }, { kind: 'diff', path: 'a.js', created: true, added: 3, removed: 1 }, { kind: 'diff', path: 'b.js', added: 1 }] },
  ];
  const opts = { title: '', ai: 'codex', exportedAt: '2026-11-17T02:03:00Z', localOnly: true };
  const koMd = withLocale('ko', () => chatMarkdown(entries, opts));
  assert.ok(koMd.startsWith('# 작업 공간 기록\n\n- 플랫폼: Codex\n- 내보낸 때: 2026. 11. 17.'));
  for (const piece of ['> 이 Mac에 남아 있는 현재 작업 기록으로 저장했어요.', '첨부 파일\n- a.png', '> Ann 님\n> quoted', '> Bo님의 봇\n> bot', '> 구성원 님\n> x', '## 나 · ', ' (거절함)', ' (실패)', '- 파일 만듦: a.js (+3 −1)', '- 파일 수정: b.js (+1 −0)']) assert.ok(koMd.includes(piece), piece);
  assert.ok(withLocale('ko', () => chatMarkdown([], {})).includes('_아직 기록이 없어요._'));
  assert.equal(withLocale('ko', () => exportFileName('', new Date(2026, 10, 17))), '작업 공간 기록-2026-11-17.md');
  withLocale('en', () => {
    const md = chatMarkdown(entries, opts);
    noHangul(md, 'export');
    for (const piece of ['# Work area history\n\n- Platform: Codex\n- Exported: 11/17/2026, ', '> Saved from the current work history on this Mac.', 'Attached files\n- a.png', '> Ann\n> quoted', "> Bo's bot\n> bot", '> Member\n> x', '## Me · ', ' (denied)', ' (failed)', '- File created: a.js (+3 −1)', '- File edited: b.js (+1 −0)']) assert.ok(md.includes(piece), piece);
    assert.ok(chatMarkdown([], {}).includes('_No history yet._'));
    assert.equal(exportFileName('', new Date(2026, 10, 17)), 'Work area history-2026-11-17.md');
  });
});

test('인용 글쓴이(quoteWho): ko 는 옛 글, en 은 영어, 기기 밖으로 나가는 글은 ko 로 고정할 수 있어요', () => {
  const koT = createI18n('ko').t;
  withLocale('ko', () => {
    assert.equal(quoteWho({ author: '가온' }), '가온 님');
    assert.equal(quoteWho({ author: '' }), '구성원 님');
    assert.equal(quoteWho({ author: '나나', ai: true }), '나나님의 봇');
    assert.equal(quoteWho({ author: 'x', ai: true, svcName: 'CI 지킴이' }), 'CI 지킴이');
  });
  withLocale('en', () => {
    assert.equal(quoteWho({ author: 'Ann' }), 'Ann');
    assert.equal(quoteWho({ author: '' }), 'Member');
    assert.equal(quoteWho({ author: 'Ann', ai: true }), "Ann's bot");
    assert.equal(quoteWho({ author: 'x', ai: true, svcName: 'CI' }), 'CI');
    assert.equal(quoteWho({ author: '가온' }, koT), '가온 님');
    assert.equal(quoteWho({ author: '', ai: true }, koT), '구성원님의 봇');
    assert.ok(quotesText([{ author: 'Ann', at: '2026-11-17T01:00:00Z', text: 'hi' }]).startsWith('Ann · '));
  });
  // 프롬프트에 들어가는 글은 지금 언어와 상관없이 한국어로 고정
  const guard = readFileSync(new URL('../electron/prompts.mjs', import.meta.url), 'utf8') + readFileSync(new URL('../electron/serviceBots/runner.mjs', import.meta.url), 'utf8');
  assert.equal((guard.match(/quoteWho\([^)]*koT\)/g) || []).length, 2);
  assert.ok(!/quoteWho\((?:q|metadata)\)/.test(guard));
});

// ---- 검토 1차 수정
test('봇 보낸이: 한국어 별칭 "Ann\'s bot" 은 예전처럼 " · 봇" 이 붙고, 영어에서만 "\'s bot" 이름에 (bot) 을 붙이지 않아요', () => {
  withLocale('ko', () => {
    assert.equal(senderName('Ann\'s bot', true), 'Ann\'s bot · 봇');
    assert.equal(senderName('도우미', true), '도우미 · 봇');
    assert.equal(senderName('도우미봇', true), '도우미봇');
  });
  withLocale('en', () => {
    assert.equal(senderName('Ann\'s bot', true, false, t), 'Ann\'s bot');
    assert.equal(senderName('Helper', true, false, t), 'Helper (bot)');
  });
});

test('폴더 경고: ipcGuard 가 실제로 돌려주는 까닭을 ko 는 그대로, en 은 영어 문장으로', async () => {
  const { folderRisk } = await import('../electron/ipcGuard.mjs');
  const vol = folderRisk('/Volumes/X', '/Users/me', { fold: false });
  const docs = folderRisk('/Users/me/Documents', '/Users/me', { fold: false });
  assert.equal(vol.level, 'warn');
  assert.equal(docs.level, 'warn');
  withLocale('ko', () => { assert.equal(dlg.folderWarnText(vol.reason), vol.reason); assert.equal(dlg.folderWarnText(docs.reason), docs.reason); });
  withLocale('en', () => {
    assert.equal(dlg.folderWarnText(vol.reason), 'This is an entire disk. Every file on it could be shared in answers.');
    assert.equal(dlg.folderWarnText(docs.reason), 'This is all of ~/Documents. Personal files could be shared in answers.');
  });
});

test('내보내기 시각: ko 는 손으로 만든 "2026. 12. 7. 오후 10:05" 꼴, en 은 Intl', () => {
  const at = new Date(2026, 11, 7, 22, 5).toISOString();
  withLocale('ko', () => assert.ok(chatMarkdown([], { exportedAt: at }).includes('- 내보낸 때: 2026. 12. 7. 오후 10:05\n')));
  withLocale('en', () => assert.ok(chatMarkdown([], { exportedAt: at }).includes('- Exported: 12/7/2026, 10:05 PM\n')));
  withLocale('ko', () => assert.ok(chatMarkdown([], { exportedAt: new Date(2026, 0, 3, 0, 7).toISOString() }).includes('- 내보낸 때: 2026. 1. 3. 오전 12:07\n')));
});

test('승인 폼의 item.tool 은 폰·기록으로 가므로 한국어로 고정하고, Mac 알림 본문만 지금 언어', () => {
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(src, /tool: createI18n\('ko'\)\.t\('desktop\.notify\.formTool', \{ server \}\)/);
  assert.match(src, /`\$\{item\.roomTitle\} · \$\{t\('desktop\.notify\.formTool', \{ server \}\)\}`/);
});
