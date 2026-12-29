// 채널 화면의 작은 문제들(전체 QA MA3a·MA3b): 알림 한 번만, 까닭이 있는 단추, 버리기 전에 묻기, 찾기 단축키, 차단한 사람과의 대화
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachNotice } from '../src/lib/attachNotice.js';
import { createAiGate } from '../src/lib/aiFirst.js';
import { roomFindKey } from '../src/lib/roomNav.js';
import ko from '../core/i18n/ko/chat.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../src/App.jsx');
const room = read('../src/components/Room.jsx');
const css = read('../src/styles.css');

test('MA3a-06 개수를 넘은 첨부 안내: 이름은 둘까지, 나머지는 외 n개', () => {
  const over = ['가.txt', '나.txt', '다.txt', '라.txt'];
  assert.equal(attachNotice({ maxBytes: 1, maxFiles: 5, over }), '한 번에 5개까지라 가.txt, 나.txt 외 2개 파일은 첨부하지 못했어요.');
  assert.equal(attachNotice({ maxBytes: 1, maxFiles: 5, over: over.slice(0, 2) }), '한 번에 5개까지라 가.txt, 나.txt 파일은 첨부하지 못했어요.');
});

test('MA3a-03 ⌘F: 채널·스레드·터미널이 받지 않은 것만 창에서 받아 채널 안 찾기를 열어요', () => {
  const key = (x = {}) => ({ metaKey: true, code: 'KeyF', ...x });
  const at = (sel) => ({ closest: (s) => (s === sel ? {} : null) });
  assert.equal(roomFindKey(key()), true);
  assert.equal(roomFindKey(key(), at('.sidebar')), true, '옆 목록에 초점');
  assert.equal(roomFindKey(key(), at('.terminal-view')), false);
  for (const x of [{ defaultPrevented: true }, { isComposing: true }, { shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: false }, { code: 'KeyG' }]) assert.equal(roomFindKey(key(x)), false, JSON.stringify(x));
  assert.match(app, /if \(!roomFindRef\.current \|\| !roomFindKey\(e, document\.activeElement\) \|\| document\.querySelector\('\.overlay:not\(\.ghost\), \.menu:not\(\.ghost\)'\)\) return;/);
  assert.match(app, /roomFindRef\.current = snap\?\.me && !overlay && !approval && \(config\.windowRoomId \|\| \(chatShown && !homeShown && snap\.room\.id === currentId\)\)/);
});

test('MA3a-04 채널을 열지 못하면 그 자리에서 한 번만 알려요: 보던 화면이 있으면 그 화면의 줄, 없으면 빈 화면(알림 줄은 채널이 없어졌을 때만)', () => {
  const fn = app.slice(app.indexOf('const roomLoadFailed = useCallback'), app.indexOf('const rereadRoom ='));
  assert.equal(fn.split('notify(').length - 1, 1);
  assert.ok(fn.indexOf('notify(') < fn.indexOf('return;'), '없어진 채널');
  assert.match(fn, /setRoomWait\(\{ roomId: id, waiting, kept: snapRef\.current\?\.room\.id === id, error: failure\(e\) \}\);/);
});

test('MA3a-05·18 다시 검토: 첫 검토가 없으면 막고 무엇이 왜 안 되는지 말하며, 실패하면 고른 메시지를 되돌려요', () => {
  assert.match(room, /!flowBasis\(room\) \|\| !hasReview \? t\('flow\.review\.pickBlocked'\) : ''/);
  assert.match(app, /hasReview=\{!!flowNow\?\.brief\}/);
  assert.match(room, /setPick\(\(now\) => now \|\| picked\);/);
});

test('MA3a-09 봇이 쉬는 채널의 문장 다듬기·요약: 선택 창을 열며 까닭을 한 줄로', () => {
  const said = [];
  let opened = 0;
  let snap = { room: { id: 1 }, me: { userId: 1, ai: 'none' } };
  const gate = createAiGate({ snap: () => snap, local: () => null, notify: (x) => said.push(`막힘 ${x}`), hint: (x) => said.push(x), openSetup: () => { opened += 1; }, closeSetup() {} });
  gate.withAi('ai', () => {}, undefined, '봇을 골라 주세요');
  assert.equal(opened, 1);
  assert.deepEqual(said, ['봇을 골라 주세요']);
  gate.withAi('ai', () => {});
  assert.deepEqual(said, ['봇을 골라 주세요'], '까닭을 주지 않은 동작은 예전 그대로');
  assert.match(read('../src/components/Composer.jsx'), /onNeedAi\?\.\('ai', \(\) => setRewriteOpen\(true\), undefined, t\('composer\.polishNeedsBot'\)\)/);
});

test('MA3a-12 작업 공간이 아직 없을 때 채울 글이 있으면 그렇게 말해요', () => {
  const ws = read('../src/components/WorkspacePanel.jsx');
  assert.match(ws, /todoWaiting \? \(prefill\?\.roomId === room\.id \? <p className="hint ws-todo-next">\{t\('workspace\.core\.room\.startToOpenFill'\)\}<\/p> : <span hidden \/>\)/);
  assert.match(ws, /const held = directedText\(prefill, room\.id, t\) \|\| \(prefill\?\.roomId === room\.id \? t\('workspace\.core\.room\.fillAfterOpen'\) : ''\);/);
});

test('MA3a-13 채널 이름 화면: 고친 것이 없으면 Esc 로 돌아가고, 있으면 물어요', () => {
  assert.match(read('../src/components/RoomSettingsPane.jsx'), /if \(e\.key !== 'Escape' \|\| e\.nativeEvent\.isComposing\) return; e\.stopPropagation\(\); if \(edited\) onLeave\(\); else onDone\(\);/);
});

test('MA3a-16·17 지침을 저장하지 못한 띠: 저장하지 못한 것만 말하고, ×는 묻고 나서 버려요', () => {
  assert.equal(new Set(Object.values(ko.room.guideSaveFailed)).size, 3);
  assert.doesNotMatch(ko.room.guideSaveFailed.guide, /링크/);
  assert.match(room, /guideRetry\.text && guideRetry\.link \? 'both' : guideRetry\.link \? 'link' : 'guide'/);
  assert.match(app, /onGuideRetryDismiss=\{\(\) => setOverlay\(\{ type: 'guideDrop', roomId: snap\.room\.id \}\)\}/);
  assert.match(app, /overlay\?\.type === 'guideDrop' && \(\s*<Confirm [^>]*danger/);
});

test('MA3b-02 내가 나간 채널은 "구성원이 아니어서 닫았어요"도, 이미 보이는 일을 또 말하는 "나갔어요"도 없이 닫아요', () => {
  assert.match(app, /if \(!removed && leavingRoom\.current !== id && !leftSpaces\.current\.has\(gone\?\.spaceId\)\) \{\s+const text = tNow\('nav\.app\.notMember'/);
  const leave = app.slice(app.indexOf("leavingRoom.current = leaving.id;"));
  assert.ok(leave.indexOf('`/api/rooms/${leaving.id}/leave`') > 0 && leave.indexOf('leavingRoom.current = null;\n              // 그사이') > 0);
  assert.ok(!leave.includes("notify(tNow('nav.app.left'"));
});

test('MA3b-03 신고 접수 안내: 번호 없이 한 문장(번호 뒤 조사가 틀리던 곳)', () => {
  assert.equal(ko.report.received, '신고를 접수했어요.');
});

test('모양: 이모지 여덟 칸이 폭에 맞고(MA3a-15), 스레드 줄은 꺾이지 않고(MA3a-19), 접힌 코드에서도 복사가 눌리고(MA3b-08), 창은 안내 띠 아래에서 시작(MA3a-07)', () => {
  assert.match(css, /\n\.emoji-grid \{ display: grid; grid-template-columns: repeat\(8, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.thread-link \{[^}]*white-space: nowrap;/);
  assert.match(css, /\.code-tools \{ position: absolute; z-index: 1;/);
  assert.match(read('../src/shell.css'), /padding-top: max\(24px, 10vh, calc\(var\(--note-h\) \+ 8px\)\);/);
});

test('MA3a-08 채널 둘러보기: 읽는 동안 불러오는 중', () => {
  assert.match(read('../src/dialogs/RoomDialogs.jsx'), /\{!result && <li className="user-empty" role="status"><LoadingText \/><\/li>\}/);
});

test('PA3b-08 이어진 차단한 글은 맨 앞 한 줄로 모으고, 날짜 줄·답글이 달린 글에서 나눠요(Mac·폰 같은 함수)', async () => {
  const { blockedRuns } = await import('../src/lib/blockedRuns.js');
  const b = (id, extra = {}) => ({ id, concealed: true, ...extra });
  const say = (id) => ({ id });
  assert.deepEqual([...blockedRuns([b(1), b(2), b(3), say(4), b(5)])], [[2, -1], [3, -1], [1, 3]]);
  assert.deepEqual([...blockedRuns([b(1), say(2), b(3)])], [], '하나씩이면 그대로');
  assert.deepEqual([...blockedRuns([b(1), b(2, { thread: { count: 2 } }), b(3)])], [], '답글이 달린 글은 그 답글로 가는 줄이 있어 남김');
  assert.deepEqual([...blockedRuns([b(1), b(2), b(3), b(4)], { breaks: (m) => m.id === 3 })], [[2, -1], [1, 2], [4, -3], [3, 2]], '날짜 줄에서 나눔');
  const rows = [{ type: 'msg', m: b(1) }, { type: 'day' }, { type: 'msg', m: b(2) }, { type: 'msg', m: b(3) }];
  assert.deepEqual([...blockedRuns(rows, { of: (it) => it.m })], [[3, -2], [2, 2]], '글이 아닌 줄에서도 나눔');
  assert.equal(ko.msg.blockedN.replace('{n}', 6), '차단한 사용자의 메시지 6개');
  for (const f of ['Room', 'ThreadPanel', 'ChatPreview']) assert.match(read(`../src/components/${f}.jsx`), /inBlockedRun\(blocked, it\.m\.id\)/, f);
});

test('묶여서 그리지 않는 차단한 글로 옮기면(답장의 원문·검색·알림) 그것을 모은 줄로 가요(Mac·폰)', async () => {
  const { blockedRuns, inBlockedRun, shownMessageId } = await import('../src/lib/blockedRuns.js');
  const b = (id) => ({ id, concealed: true });
  const runs = blockedRuns([b(7), b(8), b(9), { id: 10 }, b(11)]);
  assert.deepEqual([7, 8, 9, 10, 11].map((id) => shownMessageId(runs, id)), [7, 7, 7, 10, 11]);
  assert.equal(shownMessageId(runs, '9'), 7, '화면이 글자로 넘기는 번호도');
  assert.deepEqual([7, 8, 9, 10, 11].map((id) => inBlockedRun(runs, id)), [false, true, true, false, false]);
  const room = read('../src/components/Room.jsx');
  assert.match(room, /const row = shownMessageId\(blockedRef\.current, id\);[^\n]*\n\s*const el = thread\.current\?\.querySelector\(`\[data-mid="\$\{row\}"\]`\);/);
  assert.match(read('../src/components/ThreadPanel.jsx'), /shownMessageId\(blocked, thread\.focusId\)/);
  const phone = read('../../mobile/src/ui/RoomScreen.jsx');
  for (const at of ['pendingJump.current', 'Number(focusId)', 'Number(id)']) assert.ok(phone.includes(`shownMessageId(blocked, ${at})`), at);
});

test('PA3a-09 미리보기 글: 그림 문법은 설명만 남기고, 설명도 없으면 "그림"', async () => {
  const { plainPreview } = await import('../core/notificationPreview.mjs');
  assert.equal(plainPreview('![화면 갈무리](ohabout-file:12) 확인해 주세요'), '화면 갈무리 확인해 주세요');
  assert.equal(plainPreview('![](https://example.com/a.png)').trim(), '');
  assert.match(read('../src/components/Message.jsx'), /const snippet = \(text, t, n = 80\) => plainPreview\(/);
});

test('PA3b-05·07 그룹·즐겨찾기를 올리지 못하면 알림 없이 스스로 다시 올리고, 다이렉트 메시지 나가기는 빨간 단추(폰과 같음)', () => {
  // 움직임(다시 올리기·한 번 알리기·되돌리기·합치기)은 settingsTwoMacs·settingsManyMacs 와 mobile/test/channel-fixes 에서 돌려 봐요
  const shared = read('../src/lib/sharedPrefs.js');
  assert.match(shared, /const retry = createRetry\(load\);/);
  assert.match(app, /tell: \(e\) => notify\(\/\^\(errors\|nav\)\\\.\/\.test\(e\.key\) \? tNow\(e\.key\) : e\.message, null, 'error'\)/);
  assert.match(app, /<Confirm title=\{leaveDmAsk\(overlay\.name\)\} danger/);
});

test('PA3b-13 신고 양식: 이름표와 (선택) 사이를 띄워요(영어 "More details (optional)")', () => {
  assert.equal((read('../src/components/ReportForm.jsx').match(/\{' '\}<span className="optional">/g) || []).length, 2);
});

test('MA3b-02 목록에서 고른 채널을 나가면 채널에서 나갔다고 알려요(다이렉트 메시지까지 묶어 말하지 않아요)', async () => {
  const { roomWord } = await import('../core/roomTerms.mjs');
  assert.equal(roomWord(false, '에서'), '채널에서');
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /nav\.app\.left', \{ where: roomWord\(null/);
});

test('채널 정보의 링크를 고칠 때 [삭제]로 지울 수 있어요: 넣은 링크가 있을 때만 보이고, 묻고 나서 지워요', () => {
  const link = read('../src/components/RoomLink.jsx');
  assert.match(link, /\{\(room\.link \|\| room\.linkLocked\) && <button type="button" className="btn text danger-text sm" [^\n]*setRemoving\(true\); \}\}>\{t\('common\.delete'\)\}<\/button>\}/);
  assert.match(link, /<Confirm title=\{t\('chat\.roomLink\.deleteAsk'\)\} confirmLabel=\{t\('common\.delete'\)\} danger [^\n]*await save\(''\);/);
  assert.doesNotMatch(link, /<span className="hint" \/>/);
});
