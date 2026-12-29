// 앱 켜기·처음 설정·홈·메모·북마크·검색·알림의 작은 고장(2026-12-22 전체 QA, 문제 번호는 각 시험 이름에).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Bookmarks } from '../electron/bookmarks.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const cssFiles = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith('.css') ? [p] : []; });
/** [선택자, 내용] 목록(중첩 규칙은 안쪽만) */
const rules = (css) => [...bare(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);

test('MA2-02·03·14: 단추를 누르는 효과는 자리 맞춤(transform)을 덮어쓰지 않아요', () => {
  // 여러 화면이 함께 쓰는 단추 종류. 이 종류의 누름 규칙에 transform 이 있으면, 세로 가운데 맞춤을 transform 으로 하는 단추가 누르는 순간 내려가 클릭이 빗나가요.
  const shared = /\.(btn|icon-btn|side-label-add|toast-x|modal-x|tone-pick|menu-row-x|room-more|seg-item|choice)(?![\w-])[^,]*:active/;
  const bad = [];
  for (const f of cssFiles(new URL('../src', import.meta.url).pathname)) {
    for (const [sel, body] of rules(readFileSync(f, 'utf8'))) if (/(^|;|\s)transform\s*:/.test(body) && sel.split(',').some((s) => shared.test(s))) bad.push(`${f.split('/src/')[1]}: ${sel}`);
  }
  assert.deepEqual(bad, []);
  assert.match(read('src/motion.css'), /\.icon-btn:not\(:disabled\):active[^{]*\.room-more:active \{ scale: \.9;/);
  assert.match(read('src/motion.css'), /transition-property:[^;]*\bscale;/);
});

test('MA2-01: 메모를 고치는 칸도 글에 맞춰 늘어나요(세로로 쌓인 칸 안에서 눌리지 않음)', () => {
  assert.match(bare(read('src/homeBoard.css')), /\.memo-edit \.memo-input \{ flex: none;/);
  assert.match(read('src/components/HomeMemo.jsx'), /scrollHeight, 8 \* 20 \+ 16\) \+ el\.offsetHeight - el\.clientHeight/);
});

test('PA2-01(Mac 도 같음): 북마크 글을 서버 오류로 못 받으면 지워진 글로 보이지 않아요', async () => {
  const data = { bookmarkRefs: { [JSON.stringify(['one', 1])]: [{ roomId: 2, messageId: 3 }, { roomId: 4, messageId: 4 }, { roomId: 2, messageId: 5 }] } };
  const b = new Bookmarks({
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, session: () => ({ serverUrl: 'one', userId: 1 }),
    request: async (_m, path) => {
      if (path === '/api/rooms') return { rooms: [{ id: 2, title: '주문', joined: true }, { id: 4, title: '배포', joined: true }] };
      if (path === '/api/rooms?archived=1') return { rooms: [] };
      if (path === '/api/rooms/2/quote-originals?ids=3,5') return { messages: [{ id: 3, roomId: 2, body: '**배포** `release/1`', createdAt: '2026-12-01' }] }; // 5 는 지워져 오지 않음
      throw Object.assign(new Error('x'), { status: 503, code: 'http_error' });
    },
  });
  const list = await b.list();
  assert.deepEqual(list.map((x) => [!!x.failed, !!x.unavailable]), [[false, false], [true, false], [false, true]]);
  const ui = read('src/dialogs/BookmarksDialog.jsx');
  assert.match(ui, /\(error \|\| items\?\.some\(\(x\) => x\.failed\)\) && \(items\?\.length \? <FailRow later onRetry=\{load\} \/>/, '글 몇 개만 못 받아도 스스로 다시 읽고, 그래도 안 되면 한 줄');
  assert.match(ui, /plainPreview\(cardLine\(item, messageText\(item, t\)\)\)/, 'MA2-16: 굵게·코드 기호를 빼고 보여요');
});

test('MA7-18·19: 에이전트를 확인하지 못한 것과 연결 안 됨·설치 필요를 갈라요', async () => {
  const { AI_CHECK_FAILED, aiInfoOf, aiCheckLabel } = await import('../src/lib/format.js');
  assert.equal(aiInfoOf(null, 'claude'), null, '아직 확인 전');
  assert.equal(aiInfoOf(AI_CHECK_FAILED, 'claude').failed, true, '확인 실패는 모두 모름');
  assert.deepEqual(aiInfoOf({ codex: { available: true } }, 'claude'), { available: false }, '확인했는데 없으면 설치 필요');
  const failed = aiCheckLabel(AI_CHECK_FAILED, 'Claude');
  assert.equal(failed.failed, true);
  assert.notEqual(failed.text, aiCheckLabel({ available: false }, 'Claude').text);
  const ob = read('src/components/Onboarding.jsx');
  const step = ob.slice(ob.indexOf('function AgentsStep('), ob.indexOf('function HowPop('));
  assert.match(step, /if \(!st\.check && st\.scanFail\) return \([\s\S]*?scanFailTitle[\s\S]*?<RetryButton onClick=\{onRescan\}>/, '찾지 못함 대신 확인하지 못함과 ↻');
});

test('MA1-17: 설치 방법 말풍선의 [다시 확인]은 목록을 처음부터 다시 찾지 않고 결과를 그 자리에서 말해요', () => {
  const ob = read('src/components/Onboarding.jsx');
  const how = ob.slice(ob.indexOf('function HowPop('), ob.indexOf('\nfunction ', ob.indexOf('function HowPop(') + 10));
  assert.match(how, /const found = await onRecheck\(\);/);
  assert.doesNotMatch(how, /onRescan/);
});

test('MA1-14·15·16: 처음 설정의 Esc 는 앱 공용 차례로 받고, 그만두기 창에서는 ⌘↵ 가 그만두기', () => {
  const ob = read('src/components/Onboarding.jsx');
  assert.match(ob, /useEscape\(\(\) => \{ if \(document\.activeElement\?\.dataset\?\.o === 'q' && st\.q\)/);
  const key = ob.slice(ob.indexOf('const onKey = (e) =>'), ob.indexOf('};', ob.indexOf('const onKey = (e) =>')));
  assert.doesNotMatch(key, /Escape/);
  assert.ok(key.indexOf('if (st.quit)') < key.indexOf('contains(e.target)'), '확인 창은 이 화면 밖에 그려지므로 먼저 봐요');
});

test('MA1-10·11·12: 나중에 선택하기도 저장하고, 꺼진 동안 시험 알림은 흐리고, 받는 시간은 설정과 같은 30분 고르기', async () => {
  const ob = read('src/components/Onboarding.jsx');
  assert.match(ob, /api\('PUT', '\/api\/me\/bot', \{ platform: id \}\); onPrefs\?\.\(\{ defaultAi: id \}\);/);
  assert.match(ob, /className="btn sm ob-test-btn" disabled=\{!st\.notify\} onClick=\{test\}/);
  assert.doesNotMatch(ob, /nudge/);
  assert.match(ob, /st\.hours !== 'off' && <div className="ob-hours"><TimeSelect/);
  assert.match(read('src/dialogs/Settings.jsx'), /import \{ timeOptions \} from '\.\.\/lib\/timeOptions\.js';/);
  const { timeOptions } = await import('../src/lib/timeOptions.js');
  assert.equal(timeOptions('09:00').length, 48);
  assert.deepEqual(timeOptions('09:10').slice(18, 21), ['09:00', '09:10', '09:30'], '저장된 어중간한 시각도 보여요');
});

test('MA1-13·22: 껐다 켜면 멈춘 단계부터, 마지막 확인 화면에서 그만두면 단계는 다 마친 것', async () => {
  const { resumeProgress, MAC_FLOWS } = await import('../core/onboarding.mjs');
  const flow = Object.keys(MAC_FLOWS)[0];
  const end = resumeProgress(flow, 'done');
  assert.equal(end.done, end.total);
  assert.equal(end.next, '');
  assert.match(read('src/App.jsx'), /setupMac\?\.flow === setupDecision\.flow && steps\.includes\(setupMac\.step\) \? setupMac\.step : steps\[0\]/);
  assert.match(read('src/components/OnboardingCards.jsx'), /done >= total \? t\('onboarding\.resume\.last'\)/);
});

test('MA1-01·02: 시작 목록과 미리보기 글은 내 자료에 없는 것을 약속하지 않아요', async () => {
  const ko = readFileSync(new URL('../core/i18n/ko/onboarding.mjs', import.meta.url), 'utf8');
  const start = ko.slice(ko.indexOf('startList: {'));
  assert.doesNotMatch(start, /주말 모임/);
  assert.doesNotMatch(ko, /이 모습 그대로 열려요/);
});

test('MA1-05·DM-42: 계정 삭제는 비밀번호만 비우고 확인란은 두고, 넘겨야 할 줄마다 넘기러 가는 단추가 있어요', () => {
  const dlg = read('src/dialogs/AccountDelete.jsx');
  assert.doesNotMatch(dlg, /setConfirmed\(false\)/);
  assert.match(dlg, /item\.kind === 'workspace' && item\.spaceId && onOpenSpace \? \(\) => onOpenSpace\(item\.spaceId\)/);
  assert.match(read('src/App.jsx'), /onOpenSpace=\{\(spaceId\) => setOverlay\(\{ type: 'spaceSettings', spaceId \}\)\}/);
  assert.doesNotMatch(read('src/accountDelete.css').match(/\.account-delete-block \{[^}]*\}/)[0], /danger/);
});

test('MA1-19·DM-36: 계정이 안 맞는 초대는 [로그아웃하고 계정 바꾸기]가 주 단추이고 지금 계정을 알려 줘요', async () => {
  assert.match(read('src/App.jsx'), /inviteError\?\.account && !inviteBusy\s*\? <BusyButton className="btn primary" onClick=\{\(\) => logout\(true\)\}>/);
  const { createI18n } = await import('../core/i18n/index.mjs');
  for (const lang of ['ko', 'en']) assert.match(createI18n(lang).t('nav.app.inviteBadAccount', { email: 'me@example.com' }), /me@example\.com/);
});

test('S2M-01: 끝난 초대 링크는 계정 탓을 하지 않고 [초대 닫기]만 두고, 받아 둔 링크도 버려요', async () => {
  const { inviteProblem } = await import('../core/inviteLinks.mjs');
  const refused = (reason) => inviteProblem({ code: 'invalid_invite', status: 404, ...(reason ? { detail: { reason } } : {}) });
  assert.deepEqual([refused('ended'), refused('account'), refused(), refused('새 까닭')], ['ended', 'account', 'unknown', 'unknown']);
  assert.equal(inviteProblem({ code: 'org_only_space', status: 403 }), 'refused');
  assert.equal(inviteProblem({ status: 500 }), 'retry');
  assert.equal(inviteProblem({ code: 'cross_site', status: 403 }), 'retry', '초대와 상관없는 403');
  assert.equal(inviteProblem(new TypeError('offline')), 'retry');
  assert.match(read('src/App.jsx'), /inviteError\?\.over \? null : inviteError\?\.account/);
  assert.match(read('electron/main.mjs'), /inviteProblem\(e\) === 'ended' && store\.get\('pendingInvite'\) === invite\) store\.set\('pendingInvite', null\)/);
  const { createI18n } = await import('../core/i18n/index.mjs');
  for (const lang of ['ko', 'en']) assert.doesNotMatch(createI18n(lang).t('nav.app.inviteEnded'), /계정|account/i);
});

test('MA1-24: 회사 기본 워크스페이스는 다시 고르면 옛 오류를 지우고, 저장에 실패하면 미룰 수 있어요', () => {
  const dlg = read('src/dialogs/OrgHomeDialog.jsx');
  assert.equal((dlg.match(/setError\(''\)/g) || []).length, 4);
  assert.match(dlg, /required && error && onLater/);
});

test('MA1-06·DM-07: 창이 열려 있으면 알림 줄은 창 제목을 덮지 않게 맨 위로', () => {
  assert.match(read('src/shell.css'), /:root:has\(\.overlay:not\(\.ghost\)\) \{ --note-top: 8px; [^}]*--toast-top: calc\(8px \+ var\(--note-h\)\); \}/);
});

test('MA2-04: 입력칸과 고른 글에서 오른쪽 클릭하면 오려두기·복사하기·붙여넣기, 그 밖에는 메뉴를 띄우지 않아요', async () => {
  const { editMenuTemplate } = await import('../electron/editMenu.mjs');
  const t = (k) => k.split('.').at(-1);
  assert.equal(editMenuTemplate({ t, params: { isEditable: false, selectionText: '  ' } }), null);
  assert.deepEqual(editMenuTemplate({ t, params: { isEditable: false, selectionText: '배포' } }).map((x) => x.role), ['copy']);
  const edit = editMenuTemplate({ t, params: { isEditable: true, editFlags: { canPaste: true, canUndo: true } } });
  assert.deepEqual(edit.filter((x) => x.role).map((x) => [x.role, x.label, x.enabled]), [['undo', 'undo', true], ['redo', 'redo', false], ['cut', 'cut', false], ['copy', 'copy', false], ['paste', 'paste', true], ['selectAll', 'selectAll', undefined]]);
  assert.match(read('electron/main.mjs'), /contents\.on\('context-menu',[\s\S]{0,120}editMenuTemplate\(\{ t, params \}\)/);
});

test('MA2-05·DM-56: 단축키와 사용법은 하는 일별로 묶고, 메뉴 막대의 단축키가 빠지지 않아요', async () => {
  const { menuTemplate } = await import('../electron/menuTemplate.mjs');
  const ui = read('src/dialogs/RoomDialogs.jsx');
  const help = ui.slice(ui.indexOf('export function HelpDialog'));
  assert.match(help, /\['go', \[[\s\S]*\['write', \[[\s\S]*\['tabs', \[[\s\S]*\['view', \[[\s\S]*\['agent', SESSION_SHORTCUTS/);
  const sign = (a) => a.replace(/CmdOrCtrl|Command|Cmd/, '⌘').replace('Shift', '⇧').replace('Alt', '⌥').replaceAll('+', '');
  const items = menuTemplate({ t: (k) => k, appName: 'x', isPackaged: true, send() {}, changeChatFont() {}, appWindows: () => [] }).flatMap((m) => m.submenu || []);
  const { CHAT_TAB_SHORTCUTS } = await import('../src/lib/sessionKeys.js');
  const { roomKeys } = await import('../src/lib/roomNav.js');
  const shown = `${help} ${[...CHAT_TAB_SHORTCUTS, ...roomKeys()].map(([k]) => k).join(' ')}`;
  const missing = items.filter((x) => x.accelerator && x.visible !== false).map((x) => sign(x.accelerator)).filter((k) => /^⌘/.test(k) && !shown.includes(k) && !['⌘Plus', '⌘-', '⌘=', '⌘/'].includes(k));
  assert.deepEqual(missing, []);
});

test('MA2-07: 끊긴 동안에도 검색 창의 거르기 칩이 안내 띠에 가리지 않아요', () => {
  assert.match(bare(read('src/shell.css')), /:root:has\(\.overlay\.top\.pinned\) \.app > \.app-notice \{ z-index: 49; \}/);
});

test('MA2-08: 홈 숫자 카드는 아직 모르는 수를 0·모두 읽음이라고 하지 않아요', () => {
  const ui = read('src/components/HomeBoard.jsx');
  assert.match(ui, /unread: loadingRooms \? 'loading' : failedRooms \? 'failed' : 'ready'/);
  assert.match(ui, /\{off \? '—' : <Odometer value=\{n\} \/>\}/);
  assert.match(ui, /className=\{off && unknown\[key\] === 'failed' \? 'sr-only' : undefined\}/, '같은 실패를 숫자 카드마다 되풀이해 말하지 않음(화면 읽기에는 남김)');
  assert.match(ui, /agents\.failed && !agentItems\.length && !terms\.length \? <div className="board-fail"><FailRow local onRetry=\{reloadAgents\}/);
});

test('MA2-12·13: 목록 메뉴의 보관·나가기는 보던 화면을 떠나지 않고, 내가 나간 채널은 "나갔어요"라고 말해요', async () => {
  const app = read('src/App.jsx');
  assert.match(app, /if \(type === 'archive' \|\| type === 'unarchive' \|\| type === 'leave'\) return setOverlay\(\{ type, roomId: id/);
  assert.match(app, /if \(!removed && leavingRoom\.current !== id && !leftSpaces\.current\.has\(gone\?\.spaceId\)\) \{\s+const text = tNow\('nav\.app\.notMember'/);
  assert.match(app, /closeRoomView\(leaving\.id\);[^\n]*\n\s*notify\(tNow\('nav\.app\.leftRoom', \{ title: leaving\.title \}\)\)/);
});

test('MA2-11·17·DM-51: 워크스페이스 설정은 뺄 수 없는 사람을 미리 알리고, 바로 저장하는 값을 두고 "사라져요"라고 묻지 않아요', () => {
  const ui = read('src/dialogs/SpaceDialogs.jsx');
  assert.match(ui, /disabled=\{!!kickBlock\(rowOf\)\} hint=\{kickBlock\(rowOf\) \|\| undefined\}/);
  assert.match(ui, /const unsaved = adds\.length > 0 \|\| \(!saving && \(conflicts\.length > 0/);
  assert.doesNotMatch(ui, /space-row-actions/);
  assert.match(bare(read('src/styles.css')), /\.quiet-row\.boxed \{ flex: none;/);
  assert.match(bare(read('src/styles.css')), /\.space-members \{ flex: none; max-height: none;/);
});

test('MA2-40: 창의 ×와 [취소]도 Esc·바깥 누르기처럼 쓴 내용이 있으면 물어요', () => {
  const ui = read('src/ui.jsx');
  assert.match(ui, /modal-x"[^>]*onClick=\{closeOrAsk\}/);
  assert.match(ui, /typeof foot === 'function' \? foot\(closeOrAsk\) : foot/);
  for (const f of ['dialogs/FeedbackDialog.jsx', 'dialogs/SpaceDialogs.jsx', 'dialogs/RoomDialogs.jsx', 'dialogs/OrgHomeDialog.jsx', 'components/Poll.jsx', 'components/Ladder.jsx', 'components/WorkspacePanel.jsx']) {
    assert.match(read(`src/${f}`), /onClick=\{cancel\}>\{t\('common\.cancel'\)\}/, f);
  }
});

test('MA2-41: 권한을 주거나 폴더를 쓰는 확인 창의 단추는 "확인"이 아니라 하는 일을 적어요', async () => {
  const { confirmAction } = await import('../src/lib/confirmText.js');
  const { setLocale, t } = await import('../core/i18n/index.mjs');
  const p = { name: 'Docs', platformName: 'Gemini', platformName2: 'Gemini', join: 'x', warn: '', dir: '' };
  const keys = ['main.aiOptions.giveCodexFullAccess', 'main.app.useRunEditWithout', 'notes.local.solo.homeAsk', 'notes.local.solo.folderAsk'];
  try {
    for (const [l, want] of [['ko', ['바꾸기', '사용', '사용', '사용']], ['en', ['Allow', 'Use', 'Use', 'Use']]]) {
      await setLocale(l);
      assert.deepEqual(keys.map((k) => confirmAction(t(k, p)).label), want, l);
      assert.equal(confirmAction(t('notes.local.solo.folderAsk', { ...p, terminal: true })).label, l === 'ko' ? '열기' : 'Open');
    }
  } finally { await setLocale('ko'); }
  assert.equal(confirmAction('‘보고서’를 덮어쓸까요?').label, '덮어쓰기');
});

test('MA2-42·43·50: 초안 알림은 그 채널로 가고, 켜기 실패 글과 영어 이름은 그 언어로', async () => {
  const main = read('electron/main.mjs');
  const review = main.slice(main.indexOf("orchestrator.on('review'"), main.indexOf("orchestrator.on('flow',"));
  assert.match(review, /subtitle: stripBidi\(knownRoomTitle\(roomId\)\)/);
  assert.match(review, /n\.on\('click', \(\) => \{ showPrimaryWindow\(\); send\('ui:openRoom', \{ roomId, ai: true \}\); \}\)/);
  assert.ok(main.indexOf("setLocale(resolveLocale({ setting: 'auto'") < main.indexOf('prepareDataDir(app.getPath'), '실패 글을 만들기 전에 언어부터');
  const { setLocale, t } = await import('../core/i18n/index.mjs');
  try {
    await setLocale('en');
    assert.equal(t('chat.turn.asked', { who: '이동료 님이', name: '이동료' }), '이동료 asked.');
    assert.equal(t('chat.turn.asked', { who: '', name: 'CI', svc: true }), 'Service bot "CI" asked.');
  } finally { await setLocale('ko'); }
});

test('MA2-06: 창 아래에 새로 뜬 오류 글은 잘리지 않게 그 자리로 굴려요', async () => {
  const { showError } = await import('../src/lib/modal.js');
  let got; showError({ scrollIntoView: (o) => { got = o; } }); showError(null);
  assert.deepEqual(got, { block: 'nearest' });
  assert.equal(read('src/dialogs/SpaceDialogs.jsx').split('ref={showError}').length - 1, 3);
});

test('DM-55·MA3a-21: 날짜와 시각을 나눠 고르고, 내일 오전 9:00 이 채워져 있어요', async () => {
  const { dayChoices, timeChoices, tomorrowNine, withDay } = await import('../src/lib/whenDays.js');
  const { setLocale } = await import('../core/i18n/index.mjs');
  const now = new Date(2026, 11, 23, 17, 10);
  assert.equal(tomorrowNine(now), '2026-12-24T09:00');
  assert.equal(tomorrowNine(new Date(2026, 11, 31, 10)), '2027-01-01T09:00');
  const days = dayChoices(now);
  assert.equal(days[0].value, '2026-12-23');
  assert.match(days[0].label, /^오늘 · 12월 23일/);
  assert.match(days[1].label, /^내일 · 12월 24일/);
  assert.equal(days.length, 7, '한 주만 보여 [다른 날짜]까지 내리지 않아도 돼요');
  assert.equal(dayChoices(new Date(2026, 11, 23, 23, 40))[0].value, '2026-12-24', '남은 시각이 없는 오늘은 빼요');
  assert.deepEqual(timeChoices('2026-12-23', '', now).slice(0, 2), [{ value: '17:30', label: '오후 5:30' }, { value: '18:00', label: '오후 6:00' }], '오늘이면 지난 시각은 없어요');
  assert.equal(timeChoices('2026-12-24', '09:10', now).some((x) => x.value === '09:10'), true, '저장된 값이 30분 사이여도 보여요');
  assert.equal(withDay('2026-12-24T09:00', '2026-12-23', now), '2026-12-23T17:30', '오늘로 바꾸면 남은 첫 시각으로');
  assert.equal(withDay('2026-12-24T18:00', '2026-12-25', now), '2026-12-25T18:00');
  setLocale('en');
  try { assert.match(dayChoices(now)[1].label, /^Tomorrow · /); assert.doesNotMatch(dayChoices(now).map((d) => d.label).join(), /[가-힣]/); assert.doesNotMatch(timeChoices('2026-12-24', '', now).map((x) => x.label).join(), /[가-힣]/); } finally { setLocale('ko'); }
  for (const f of ['src/dialogs/RemindDialog.jsx', 'src/dialogs/ScheduleDialog.jsx', 'src/components/Poll.jsx']) assert.doesNotMatch(read(f), /datetime-local/, f);
});

test('영어에서 내 메모는 홈·폰·겹침 안내 모두 note 라고 불러요(한 화면에 note 와 memo 가 섞이지 않게)', async () => {
  const { default: home } = await import('../core/i18n/en/home.mjs');
  const { default: chat } = await import('../core/i18n/en/chat.mjs');
  const { default: misc } = await import('../core/i18n/en/misc.mjs');
  const { default: mobile } = await import('../core/i18n/en/mobile.mjs');
  for (const part of [home.memo, chat.memo, misc.memo, mobile.memo]) for (const v of Object.values(part)) if (typeof v === 'string') assert.doesNotMatch(v, /\bmemos?\b/i);
});

test('메모를 고치는 줄은 회색으로 칠하지 않고, 칸의 테두리로 구분해요', () => {
  const css = bare(read('src/homeBoard.css'));
  assert.match(css, /\.memo-row\.editing, \.memo-row\.editing:hover \{ background: transparent; \}/);
  assert.match(css, /\.memo-edit \.memo-input \{[^}]*border: 1px solid var\(--field-line\)/);
  assert.doesNotMatch(read('src/ui/memoConflict.css'), /var\(--panel\)/, '겹친 글 칸도 같아요');
});

test('DM-54: 메모가 겹치면 두 글을 보여 주고 어느 쪽을 남길지 두 단추로 골라요', () => {
  const box = read('src/components/MemoConflict.jsx');
  assert.match(box, /onClick=\{\(\) => onOther\(latest\)\}>\{t\('chat\.memo\.useOther'\)\}[\s\S]*primary" busy=\{busy\} onClick=\{\(\) => onMine\(latest\)\}>\{t\('chat\.memo\.saveMine'\)\}/);
  const mac = read('src/components/HomeMemo.jsx');
  assert.match(mac, /await onEdit\(from, draft\); setBase\(null\);/);
  assert.match(mac, /onMine=\{save\} onOther=\{\(\) => setBase\(null\)\}/);
  // 겹쳤을 때 고르는 단추는 한 줄에([취소] [다른 기기의 글 쓰기] [내 글로 저장]). [취소]만 아랫줄에 따로 떨어져 있던 것
  assert.match(mac, /\{!removed && !stale && \(\s*<div className="memo-edit-foot">/, '겹쳤을 때는 아래 단추 줄이 따로 없어요');
  assert.match(mac, /<DeletedMemoDraft text=\{draft\} onClose=\{\(\) => setBase\(null\)\} \/>/);
  assert.match(mac, /<MemoConflict base=\{base\} latest=\{m\} busy=\{busy\} onCancel=\{\(\) => setBase\(null\)\}/);
  assert.match(box, /memo-conflict-acts">\s*\{onCancel && <button type="button" className="btn sm text" disabled=\{busy\} onClick=\{onCancel\}>\{t\('common\.cancel'\)\}<\/button>\}\s*<button type="button" className="btn sm"/);
  assert.match(read('src/ui/memoConflict.css'), /\.memo-conflict-other \{[^}]*box-shadow: inset 0 0 0 1px var\(--line\)/, '바탕이 같은 색이어도 다른 기기의 글 칸이 보여요');
  const phone = readFileSync(new URL('../../mobile/src/ui/HomeMemo.jsx', import.meta.url), 'utf8');
  assert.match(phone, /onMine=\{\(m\) => saveEdit\(\{ \.\.\.edit, m \}\)\} onOther=\{\(\) => setEdit\(null\)\}/);
  assert.match(phone, /\{latest && !edit\.stale && <SheetFooter>/);
});

test('DM-49·50: 내 에이전트가 기다리는 줄은 작업 이름이 먼저, 승인은 주황 방패·질문은 파랑 물음표, 새 것이 위', async () => {
  const { localTurn, newestFirst } = await import('../src/lib/myTurn.js');
  const at = (m) => new Date(Date.UTC(2026, 11, 23, 3, m)).toISOString();
  const { asks } = localTurn({ approvals: [
    { id: 1, roomId: 'solo:a', roomTitle: '에이전트 · 장바구니 합계 고치기', createdAt: at(1) },
    { id: 2, roomId: 'solo:b', roomTitle: '에이전트 · 로그인 시험', choice: true, createdAt: at(5) },
    { id: 3, roomId: 'solo:a', roomTitle: '에이전트 · 장바구니 합계 고치기', createdAt: at(9) },
  ] });
  assert.deepEqual(asks.map((x) => [x.roomId, x.n, x.createdAt]), [['solo:a', 2, at(9)], ['solo:b', 1, at(5)]]);
  assert.deepEqual(newestFirst([{ id: 1 }, { id: 2 }]).map((x) => x.id), [1, 2], '때를 모르면 받은 차례 그대로');
  const dayAt = (id, day) => ({ id, ...(day ? { createdAt: `2026-12-${day}T00:00:00Z` } : {}) });
  assert.deepEqual(newestFirst([dayAt(1, '10'), dayAt(2), dayAt(3, '12'), dayAt(4), dayAt(5, '11')]).map((x) => x.id), [3, 2, 5, 4, 1], '때를 모르는 것이 섞여도 아는 것끼리는 새것이 위');
  const ui = read('src/dialogs/MyTurnDialog.jsx');
  assert.match(ui, /icon: asks \? 'Question' : 'Shield', tone: asks \? 'accent' : 'warn', title: approvalRoomName\(item\.request\)/);
  assert.match(ui, /const p = turnRowParts\(item\);[\s\S]*className=\{`turn-icon\$\{p\.tone/, '창과 알림 판이 같은 자료를 써요');
  assert.doesNotMatch(bare(read('src/styles.css')) + bare(read('src/flow.css')), /\.turn-icon\.(decision|question|stage|flow|game)/);
  const list = read('src/components/AlertsList.jsx');
  assert.match(list, /newestFirst\(svcAsks\)/);
  assert.match(list, /newestFirst\(svcExtAsks\)/);
  assert.equal((read('electron/main.mjs').match(/(choice|form): true, createdAt: new Date\(\)\.toISOString\(\)/g) || []).length, 2, '질문·입력도 언제 왔는지 알아요');
});

test('DM-53: 이름의 앞부분이 맞으면 그 채널·사람·작업이 맨 위, 묻는 말이면 AI 줄이 먼저', async () => {
  const { leadGroup } = await import('../src/lib/paletteGroups.js');
  const name = (h) => h.t;
  const groups = () => [{ id: 'channel', hits: [{ t: '오늘 배포' }, { t: '배포 준비' }], nameOf: name }, { id: 'dm', hits: [{ t: '배포라' }], nameOf: name }, { id: 'agent', hits: [], nameOf: name }];
  const a = leadGroup(groups(), '배포');
  assert.equal(a.lead, 'channel');
  assert.deepEqual(a.groups[0].hits.map(name), ['배포 준비', '오늘 배포'], '앞부분이 맞는 줄이 묶음 안에서도 먼저');
  assert.equal(leadGroup(groups(), 'ㅂㅍ').lead, 'channel', '초성도');
  assert.equal(leadGroup(groups(), '배포라').lead, 'dm');
  assert.equal(leadGroup([{ id: 'channel', hits: [{ t: '# 배포 준비' }], nameOf: name }], '#배포').lead, 'channel');
  assert.equal(leadGroup(groups(), '포').lead, '', '가운데가 맞는 것은 올리지 않아요');
  for (const q of ['배포?', '배포 언제 해', '']) assert.equal(leadGroup(groups(), q).lead, '', q);
  const ui = read('src/dialogs/SearchPalette.jsx');
  assert.match(ui, /\.\.\.order\.flatMap\(itemsOf\)/);
  assert.match(ui, /\{order\.map\(\(id\) => \(id === 'ask' \? drawAsk\(\)/, '화면 차례와 ↑↓ 차례가 같아요');
});

test('DM-52: 찾기 창의 거르기 칩은 늘 한 줄(결과가 많아도 위아래로 눌리지 않게 flex: none)', () => {
  assert.match(bare(read('src/shell.css')), /\.palette-more\.chip-choice \{ flex: none; flex-wrap: nowrap; gap: 6px;[^}]*overflow-x: auto;/);
});

test('MR-19: 다른 Mac 에 열려 있는지 두 번 물어도 확인하지 못하면 모른다고 하고, 옛 서버(404)는 아니라고 봐요', async () => {
  const { WorkspaceSync } = await import('../electron/workspaceSync.mjs');
  let calls = 0;
  const make = (api) => new WorkspaceSync({ api, me: () => ({ userId: 1 }), record: () => null, enabled: () => true, device: () => 'mac-a' });
  const fail = (status) => async () => { calls += 1; throw Object.assign(new Error('x'), { status }); };
  assert.deepEqual(await make(fail(503)).owner(3), { unknown: true });
  assert.equal(calls, 2, '한 번 더 읽어 봐요');
  assert.equal(await make(fail(404)).owner(3), null);
  assert.match(read('electron/orchestrator.mjs'), /other\?\.unknown && \(typeof confirmTakeover !== 'function' \|\| this\.blindOpens\.has\(blind\)\)\) other = null;[\s\S]{0,700}takeover: ok && !other\.unknown \? other : null \}/, '사람이 보는 길에서만 묻고, 확인하지 못한 줄은 넘겨받기로 적지 않아요');
});

test('DM-221: 지키는 힘을 하나만 낮추면 그 스위치의 이름으로 묻고, 여럿이면 묶어서 물어요', async () => {
  const { cleanPrefs, loweredAsk, loweredSecurity } = await import('../electron/ipcGuard.mjs');
  const { splitConfirmTitle } = await import('../src/lib/confirmText.js');
  const ask = (before, patch) => { const c = cleanPrefs(patch); return loweredAsk(c, loweredSecurity(before, c)); };
  const one = ask({ reviewBeforeShare: true }, { reviewBeforeShare: false });
  assert.equal(splitConfirmTitle(one.message).q, '확인 없이 바로 공유할까요?');
  assert.equal(one.approve, '확인 끄기');
  assert.equal(ask({}, { investigateWithMySettings: true }).approve, '켜기');
  assert.match(ask({ reviewBeforeShare: true }, { reviewBeforeShare: false, investigateWithMySettings: true }).message, /^보호를 낮추는 설정으로 바꿀까요\?/);
  assert.match(read('electron/main.mjs'), /confirmBox\(loweredAsk\(clean, lowered\)\)/);
});

test('MA2-52: 메뉴를 연 채 다른 창이 새로 열리면 메뉴를 닫아요', () => {
  const ui = read('src/ui.jsx');
  const menu = ui.slice(ui.indexOf('export function Menu({'), ui.indexOf('export function MenuItem'));
  assert.match(menu, /if \(openDialogs\.n > n\) closeRef\.current\?\.\(\); n = openDialogs\.n;/);
});

test('MR-16: 영어의 로그아웃·계정 바꾸기 확인은 메뉴와 같은 말, 단추는 하는 일 이름', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const { t } = createI18n('en');
  assert.match(t('main.logoutAsk.logOutWorkArea'), /^Sign out\?/);
  assert.equal(t('main.logoutAsk.logOut'), 'Sign out');
  assert.equal(t('desktop.dialog.confirm.switchGo'), 'Switch');
  assert.equal(t('desktop.dialog.confirm.switchAsk', { n: 1 }), 'Switch accounts?\nYour agent that is working now will stop.');
  assert.match(t('desktop.dialog.confirm.addAsk', { n: 2 }), /your 2 agents that are working now will stop/);
});

test('DM-221: 다른 Mac 에도 열린 작업 공간은 빨간 글이 아니라 주황 띠와 [이 Mac에서 끝내기]', async () => {
  const { headNotes } = await import('../core/workspaceText.mjs');
  assert.deepEqual(headNotes({ elsewhere: '집 Mac' }).map((n) => [n.other, n.text.includes('사용하지 않는 Mac에서는 끝내 주세요')]), [[true, true]]);
  const parts = read('src/components/WorkspaceParts.jsx');
  assert.match(parts, /notes\.filter\(\(n\) => !n\.other\)/);
  assert.match(parts, /className="ws-fail" role="status">[\s\S]{0,160}onClose && <button[^>]*onClick=\{onClose\}>\{wsText\(t\)\.closeHere\}/);
});

test('MR-26: 자리가 모자라 앱이 접은 목록은 저장하지 않고, 자리가 생기면 다시 펴요', async () => {
  const { fitWindow } = await import('../src/lib/windowNeed.js');
  // 넓힐 수 없는 창에서 본문과 목록이 함께 들어가지 않으면 접고, 접혀 있던 목록도 창이 넓어지면 바로 펴요.
  const fold = (win, folded) => fitWindow({ win, max: win, rail: 76, list: 236, needs: [630], folded }).fold;
  assert.equal(fold(76 + 236 + 630 - 1, false), true);
  assert.equal(fold(76 + 236 + 630, true), false);
  // 앱이 접은 값(tight)은 사람이 접은 값(sideHidden)과 따로 두고, 저장은 사람이 누를 때만 해요.
  const app = read('src/App.jsx');
  assert.match(app, /const nowTight = !config\.windowRoomId && \(sideHidden \? !listRoom\(\) : fit\.fold\);\n\s+if \(tight !== nowTight\) setTight\(nowTight\);/);
  assert.equal(app.match(/writeSidebarHidden\(localStorage/g).length, 2, '목록 단추와 두 화면이 함께 쓰는 값만 저장');
  assert.match(app, /if \(sideTight\) \{ openTightList\(\); return; \}/, '접힌 것을 눌러도 접은 선택으로 남지 않음');
});

test('MR-05: 따로 저장한 이전 파일 폴더 이름은 보는 사람 언어', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, basename } = await import('node:path');
  const { setLocale } = await import('../core/i18n/index.mjs');
  const { copyUndoFiles } = await import('../electron/undoCopy.mjs');
  const root = mkdtempSync(join(tmpdir(), 'undo-name-'));
  const rec = [{ path: '/a/x.txt', existed: true, content: Buffer.from('x').toString('base64') }];
  try {
    assert.match(basename(copyUndoFiles(root, rec).folder), /^OhAbout 이전 파일-/);
    setLocale('en');
    assert.match(basename(copyUndoFiles(root, rec).folder), /^OhAbout previous files-/);
  } finally { setLocale('ko'); rmSync(root, { recursive: true, force: true }); }
});

test('DM-58: 앱 오류 화면은 제목과 단추 하나(새로고침·Refresh)만 보인다', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  assert.match(read('src/ErrorBoundary.jsx'), /window\.location\.reload\(\)\}>\{t\('ui\.crashReload'\)\}/);
  for (const [locale, word] of [['ko', '새로고침'], ['en', 'Refresh']]) {
    const { t } = createI18n(locale);
    assert.equal(t('ui.crashReload'), word);
  }
});

test('알림 판에서 안 읽은 것만 볼 때 비면 "처리할 일이 없어요"가 아니라 안 읽은 것이 없다고 해요(전체 QA 끝까지 써 보기)', () => {
  assert.match(readFileSync(new URL('../src/components/AlertsList.jsx', import.meta.url), 'utf8'), /<b>\{unreadOnly \? t\('nav\.sort\.noUnread'\) : t\('alerts\.list\.emptyTitle'\)\}<\/b>/);
});

test('DM-31·PA2-17: 서버가 옛 앱을 받지 않으면(426·4401 update_required) 연결이 알리고, 글은 없는 단추를 가리키지 않아요', async () => {
  const { Connection } = await import('../core/connection.mjs');
  const conn = new Connection({ fetch: async () => new Response(JSON.stringify({ error: { code: 'update_required', message: 'x' } }), { status: 426 }) });
  conn.configure({ serverUrl: 'http://127.0.0.1:1', token: 't' });
  let n = 0;
  conn.on('outdated', () => { n += 1; });
  await assert.rejects(conn.api('GET', '/api/me'), (e) => e.code === 'update_required');
  assert.equal(n, 1);
  for (const l of ['ko', 'en']) {
    const d = (await import(`../core/i18n/${l}/errors.mjs`)).default;
    assert.doesNotMatch(d.update_required, /왼쪽 아래|bottom left/, l);
  }
  const app = read('src/App.jsx');
  assert.match(app, /if \(!user && update\?\.required && update\.required !== needLeft\) \{/);
  assert.ok(app.indexOf('!user && update?.required') < app.indexOf("if (boot === 'offline') {"), '연결 화면보다 먼저');
  assert.match(read('electron/main.mjs'), /conn\.on\('outdated', \(\) => setOutdated\(true\)\);/);
});

test('맨 위 안내 띠: 새로고침 실패는 조용히 다시 읽어, 서버가 돌아오면 저절로 내려가요(숨어 있으면 읽지 않음)', async (t) => {
  const n = await import('../src/lib/appNotice.js');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Math, 'random', () => 0.5); // 사이를 흩뜨리지 않고(×1) 재요
  const had = globalThis.document;
  globalThis.document = { hidden: false };
  t.after(() => { n.resetFails(); if (had === undefined) delete globalThis.document; else globalThis.document = had; });
  const settle = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
  n.resetFails();
  let ok = false; let reads = 0;
  const key = {};
  const report = () => n.reportFail(key, { retry: () => {}, again: async () => { reads += 1; if (!ok) throw new Error('500'); } });
  report();
  t.mock.timers.tick(n.AGAIN_MS[0] - 1); await settle();
  assert.equal(reads, 0, '바로 되풀이하지 않음');
  t.mock.timers.tick(1); await settle();
  assert.equal(reads, 1);
  assert.ok(n.currentFail(), '아직 실패면 그대로');
  t.mock.timers.tick(n.AGAIN_MS[0]); await settle();
  assert.equal(reads, 1, '다음은 더 뜸하게');
  document.hidden = true;
  t.mock.timers.tick(n.AGAIN_MS[1]); await settle();
  assert.equal(reads, 1, '앱이 뒤에 있으면 읽지 않음');
  document.hidden = false; ok = true;
  t.mock.timers.tick(n.AGAIN_MS[1]); await settle();
  assert.equal(reads, 2);
  assert.equal(n.currentFail(), null, '읽었으면 띠를 내림');
  t.mock.timers.tick(600_000); await settle();
  assert.equal(reads, 2, '내려간 뒤에는 더 읽지 않음');
  // 사람이 먼저 고쳤거나 화면이 사라지면 멈춤
  report(); n.clearFail(key);
  t.mock.timers.tick(600_000); await settle();
  assert.equal(reads, 2);
  // Mac 의 당기기는 던지지 않고 false 를 줌
  let mac = 0;
  n.reportFail(key, { again: async () => { mac += 1; return mac > 1; } });
  t.mock.timers.tick(n.AGAIN_MS[0]); await settle();
  assert.ok(n.currentFail(), 'false 도 실패');
  t.mock.timers.tick(n.AGAIN_MS[1]); await settle();
  assert.equal(n.currentFail(), null);
});

test('당겨서 새로고침(Mac·폰)은 조용히 다시 읽을 길을 함께 넘겨요', () => {
  // 실패는 짧은 알림 줄로 한 번만 말하고(notePullFail) 띠에는 올리지 않아요(hush)
  assert.match(read('src/lib/usePullRefresh.js'), /reportFail\(ctlRef, \{ again: \(\) => ctlRef\.current\?\.refresh\(\{ silent: true \}\), hush: true \}\)/);
  assert.match(read('../mobile/src/ui/parts.jsx'), /notePullFail\(\); reportFail\(failKey\.current, \{ again: \(\) => refreshRef\.current\?\.\(\), hush: true \}\)/);
});

test('사진으로 본 어색한 곳: 레일의 내 동그라미 접속 점, 메모 칸 높이, 처음 설정 마지막 화면(전체 QA 끝까지 써 보기)', async () => {
  assert.match(bare(read('src/chatFidelity.css')), /\.rail-me \.presence \{ width: 7px; height: 7px; right: -3px; bottom: -3px;/, '점이 이름 글자를 덮지 않게');
  assert.match(read('src/components/HomeMemo.jsx'), /new ResizeObserver\(\(\) => \{ if \(el\.offsetWidth !== width\)/, '창 너비가 바뀌면 다시 재요');
  assert.match(bare(read('src/shell.css')), /\.tb-bell \.rail-badge \{ top: 1px; right: 0; \}/, '두 자리 알림 수가 종을 덮지 않음');
  const { createI18n } = await import('../core/i18n/index.mjs');
  const en = createI18n('en');
  assert.equal(en.t('onboarding.done.agents', { list: 'Claude Code, Codex, Cursor', more: 2 }), 'Claude Code, Codex, Cursor +2');
});

test('DM-59: 홈의 빨간 점은 네 가지(myTurnCount)로 켜고, 받은 판정·질문은 Mac·iPhone 이 같은 함수(turnAsks)로 고르고, Dock 배지의 합은 그대로예요', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const homeTurn = myTurnCount\(\{ approvals: turnLocal\.approvals\.length, decisions: asked\.decisions\.length, questions: asked\.questions\.length, asks: keyAsks \}\) > 0;/);
  assert.match(app, /const asked = turnAsks\(turn\);/);
  assert.match(read('../mobile/src/ui/MobileApp.jsx'), /const list = turnAsks\(t\);/);
  assert.match(app, /homeTurn=\{homeTurn\}/);
  assert.match(app, /window\.room\.setBadge\(liveHome != null \? \(badgeAllowed\(prefs\) \? liveHome : 0\) : badgeCount\(rooms, prefs\)\)/, 'Dock 배지는 안 읽은 글의 합');
  assert.match(bare(read('src/ui/glass.css')), /\.new-dot\.red \{ background: var\(--badge\); \}/);
});

test('채널 목록을 처음부터 못 받았을 때: 홈의 "나에게 온 질문"도 모르는 값으로, 안내는 그 자리 하나만, 서버가 돌아오면 저절로 다시 받아요', async () => {
  const board = read('src/components/HomeBoard.jsx');
  assert.match(board, /ask: askN \? 'ready' : loadingRooms \? 'loading' : failedRooms \? 'failed' : asksLoad/, '질문은 채널 목록으로 걸러 세니 목록을 모르면 0 이라고 하지 않음');
  const app = read('src/App.jsx');
  assert.match(board, /if \(failedRooms\) return <div className="board-fail"><FailRow onRetry=\{onRetryRooms\} \/><\/div>;/, '줄이 있는 동안 스스로 다시 읽음(useFailSpot)');
  assert.match(app, /function retryRooms\(\) \{\n\s*return Promise\.all\(\[loadRooms\(undefined, true\), loadSpaces\(\)\]\)\.then\(\(\) => setNavigationReady\(true\)\)\.catch\(\(\) => \{\}\);/, '다시 읽는 동안 실패 글을 지우지도, 또 실패했다고 알림을 띄우지도 않음');
  assert.match(app, /const roomsRead = loadRooms\(undefined, true\);\n\s*Promise\.all\(\[roomsRead, loadSpaces\(\)\]\)/);
  assert.match(app, /if \(!config\.windowRoomId\) return roomsRead\.then\(\(\) => notify\(e\.message, null, 'error'\), \(\) => \{\}\);/, '그 자리에 나온 실패를 빨간 알림으로 또 말하지 않음(워크스페이스 읽기가 먼저 실패해도)');
  const n = read('src/lib/appNotice.js');
  assert.match(n, /export function useScreenFail\(failed, retry = null, text = '', again = null\)/);
  assert.match(read('src/components/HomeMemo.jsx'), /failed \? \(quiet \? null : <div className="memo-fail"><FailRow onRetry=\{memos\.reload\} \/><\/div>\)/, '안 읽은 메시지 카드가 이미 알리면 메모는 조용히');
});
