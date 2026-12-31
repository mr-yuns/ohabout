// 옛 "내 AI에게 맡기기" 항목(3b 에서 새로 맡기기는 없앰, docs/ACP.md "봇 → 작업 공간 넘기기"): 옛 카드의 이름·판정 초안·내 파일 도우미,
// 맡기기 진입이 없다는 화면 연결, 옛 항목 → 넘긴 항목(handoff) 옮기기. 맡기기·다시 쓰기·보내기 실행 시험은 그 길을 없애며(3b 검토 F8) 함께 지웠어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs'; // 번역 키를 한국어 원문으로 풀어 읽음
import { taskTitle, originLabel, rangeText, taskLegacyKey } from '../electron/taskDest.mjs';
import { decisionDrafts, taskFiles } from '../src/lib/aiTask.js';
import { messageActions } from '../src/lib/msgActions.js';

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ME = 7;

test('옛 카드의 이름·글: 보낼 곳마다 제목, 맡긴 메시지 이름, 기간 글, 옛 결과 제안 번호', () => {
  assert.equal(taskTitle({ dest: 'answer', origin: { authorName: '최유나' } }), '최유나의 질문에 보낼 답');
  assert.equal(taskTitle({ dest: 'reply', origin: { authorName: '박지민' } }), '박지민 메시지에 보낼 답장');
  assert.equal(taskTitle({ dest: 'decision', origin: {} }), '판정 초안');
  assert.equal(originLabel({ kind: 'ai_draft', authorName: '나래', authorIsAi: true }), '나래님의 봇의 봇 답');
  assert.equal(originLabel({ composer: true, threadId: 3 }), '이 스레드');
  // 올해면 월·일만, 다른 해면 연도까지(해가 바뀌어도 맞게 올해와 지난해를 셈해서 봄)
  const year = new Date().getFullYear();
  const range = (y) => rangeText({ from: `${y}-06-10T00:00:00.000Z`, to: `${y}-06-11T09:30:00.000Z` });
  assert.match(range(year), /^6월 \d+일 오[전후] \d+:\d\d ~ 6월 11일 오[전후] \d+:\d\d$/);
  assert.match(range(year - 1), new RegExp(`^${year - 1}년 6월 \\d+일 오[전후] \\d+:\\d\\d ~ ${year - 1}년 6월 11일 오[전후] \\d+:\\d\\d$`));
  assert.equal(rangeText({ from: 'x', to: 'y' }), '');
  assert.equal(taskLegacyKey('3f2a-9c1e'), 'l3f2a9c1e');
});

test('화면 도우미: 판정 초안은 요청마다 가장 최근의 살아 있는 것만 / 맡긴 일의 내 파일 / 메시지 메뉴의 맡기기', () => {
  const entries = [
    { id: 'a', type: 'aitask', dest: 'decision', status: 'discarded', origin: { id: 5 }, at: '2026-11-24T01:00:00Z' },
    { id: 'b', type: 'aitask', dest: 'decision', status: 'pending', origin: { id: 5 }, at: '2026-11-24T02:00:00Z' },
    { id: 'c', type: 'aitask', dest: 'answer', status: 'pending', origin: { id: 6 }, at: '2026-11-24T02:00:00Z' },
    { id: 'd', type: 'aitask', dest: 'decision', status: 'running', origin: { id: 7 }, at: '2026-11-24T03:00:00Z' },
  ];
  const drafts = decisionDrafts(entries);
  assert.deepEqual([...drafts].map(([k, v]) => [k, v.id]), [[5, 'b'], [7, 'd']]);
  assert.deepEqual(taskFiles({ rounds: [{ batch: 'B1', files: [{ name: '일정표.png', file: '01-일정표.png' }] }, { note: 'x' }] }).map((f) => f.ref), ['B1/01-일정표.png']);
  // 3b: "작업 맡기기"(옛 내 AI에게 요청)는 없앴어요. 옛 값을 넘겨도 아이콘 줄·⋯ 메뉴·오른쪽 클릭 메뉴 어디에도 없어요.
  for (const list of ['bar', 'more', 'list']) assert.ok(!messageActions({ canPost: true, aiTask: true })[list].some((a) => a.id === 'aiTask' || /맡기기/.test(a.label)), list);
  assert.ok(!messageActions({ canPost: true }).list.some((a) => a.id === 'aiTask'));
});

test('화면 연결: 3b 에 작업 맡기기 진입(질문·판정 카드·메뉴·IPC)과 보내기는 없어지고, 옛 항목을 끝내는 길(그만두기·옛 판정 초안)과 이어 하기만 남음', () => {
  const claude = src('electron/ai/claude.mjs');
  // 그림 블록은 내 대화에서만(옛 맡긴 일의 imageInput 갈래는 3b 검토 G4 에서 없앰)
  assert.match(claude, /const pictures = mode === 'chat' \? claudeImageBlocks\(images\)/);
  const orch = src('electron/orchestrator.mjs');
  assert.match(orch, /images: mode === 'chat' \? images : \[\], promptUuid:/);
  assert.doesNotMatch(orch, /taskImages|imageInput/);
  const message = src('src/components/Message.jsx');
  assert.ok(!/'내 AI로 조사'/.test(message), '예전 단추 없음');
  assert.doesNotMatch(message, /TaskButton|TaskContextMenu|onAiTask|aiTask:/, '질문·판정 카드·메뉴의 작업 맡기기 없음');
  // 판정 카드: [다시 조사](봇이 답을 다시 씀)은 그대로
  assert.match(message, /<RetryButton className="btn text" onClick=\{\(\) => quiet\(ctx\.onRedraft\(m\)\)\}>다시 조사<\/RetryButton>\}/);
  // "질문에 답"으로 맡긴 일의 검토 카드가 있으면 질문 카드가 "확인 중"으로 보임(옛 기록도 그대로)
  assert.match(src('src/App.jsx'), /const pendingQuestions = useMemo\(\(\) => pendingQuestionsOf\(log\.entries\), \[log\.entries\]\);/); // 맡긴 일의 답도 셈: questionStates.test.mjs
  const main = src('electron/main.mjs');
  // 3b 검토(F8): 보내기(ai:taskSend)·승인 방식 안내(ai:taskMode)도 부르는 곳이 없어 없앴어요
  for (const ch of ['ai:task', 'ai:taskRewrite', 'ai:taskSend', 'ai:taskMode']) assert.ok(!main.includes(`handle('${ch}'`), `${ch} 없음`);
  for (const ch of ['ai:taskCancel', 'ai:taskEdit', 'ai:taskClose', 'ai:taskUpload', 'ws:taskCarry']) assert.ok(main.includes(`handle('${ch}'`), ch);
  const preload = src('electron/preload.cjs');
  assert.doesNotMatch(preload, /aiTask: \(roomId, input\)|aiTaskRewrite:|aiTaskSend:|aiTaskMode:/);
  assert.match(preload, /wsTaskCarry: \(roomId, entryId, carry = null\) => call\('ws:taskCarry', roomId, entryId, carry\)/);
  // 옛 기록 카드는 "일하는 중"을 받아야 15초 넘게 도는 일을 멈춤으로 보이지 않음(AiTaskCard 의 stale)
  assert.match(src('src/components/AiChat.jsx'), /const uses = \(e, i\) => e\.type === 'task' \|\| e\.type === 'aitask' \|\|/);
  assert.match(src('src/components/AiTaskCard.jsx'), /const stale = live && !working && !fresh;/);
});

test('3b: 맡기기 창과 그 "참고할 메시지" 고르기는 없고, 고르기 줄은 작업 공간에 묻기·사람에게 질문·복사만', () => {
  const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  assert.throws(() => read('components/AiTaskDialog.jsx'), /ENOENT/);
  const room = read('components/Room.jsx');
  const app = read('App.jsx');
  assert.doesNotMatch(room, /taskPick|finishTaskPick|참고할 메시지 선택/);
  assert.doesNotMatch(app, /taskPick=|<AiTaskDialog|components\/AiTaskDialog\.jsx'\)|type: 'aiTask'/);
  // 고른 글로 묻기는 작업 공간 패널 입력칸에 고른 글을 붙임(맡기기 창으로 가지 않음)
  assert.match(room, /onAskAi\?\.\(quotes, null, null, files\); endPick\('composer'\)/); // 고른 메시지에 달린 채널 파일도 함께 넘겨요
  const ask = app.slice(app.indexOf('    askAi:'), app.indexOf('    exportDecisions:'));
  assert.match(ask, /if \(!quotes\?\.length && !decisionMessageId && !postedFile\) return/);
  assert.match(ask, /setAiPrefill\(\{ roomId, \.\.\.\(postedFile \? \{ postedFile \} : decisionMessageId \? \{ decisionMessageId \} : \{ quotes, \.\.\.\(postedFiles\?\.length && \{ postedFiles \}\) \}\)/);
});

test('3b 입력칸·옛 기록 카드: 입력칸에는 [작업 맡기기]가 없고(질문 · 문장 다듬기), 옛 맡긴 일 카드는 읽기 전용 + [작업 공간에서 이어 하기]', () => {
  const composer = src('src/components/Composer.jsx');
  const card = src('src/components/AiTaskCard.jsx');
  const ask = composer.indexOf('onClick={toggleAsking}');
  const rewrite = composer.indexOf("{rewriteBusy ? '다듬는 중' : '문장 다듬기'}");
  assert.ok(ask > 0 && rewrite > ask, '질문 · 문장 다듬기 순서');
  assert.doesNotMatch(composer, /delegate\(|onAiTask|aiTaskBlock|composerTaskLeftover/);
  assert.doesNotMatch(src('src/components/Room.jsx'), /onAiTask|aiTaskBlock|onComposerTask/);
  assert.doesNotMatch(src('src/components/ThreadPanel.jsx'), /onAiTask|aiTaskBlock|onComposerTask/);
  // 옛 기록 카드: 고쳐 보내기·다시 쓰기·버리기 없이 읽기만, 이어 하기는 넘기기와 같은 길(작업 공간 열기·확인 카드)
  assert.doesNotMatch(card, /window\.room\.(?:aiTaskSend|aiTaskRewrite|aiTaskClose|aiTaskEdit)\(/);
  assert.match(card, /window\.room\.wsTaskCarry\(roomId, e\.id, carryChoice\)/);
  assert.match(card, /\{handoffText\(t\)\.carryButton\}<\/BusyButton>/);
  assert.match(card, /if \(err\?\.code === 'ws_choose'\) \{ setChoose\(true\); return; \}/);
});

test('옛 맡긴 일 → handoff: 맡긴 글은 인용으로, 내 지시는 요청으로, 결과는 이전 결과로, 글 번호만 refs 에(남의 글이면 flow_input 펜스)', async () => {
  const { taskHandoffEntry, handoffPrompt } = await import('../electron/workspaceHandoff.mjs');
  const { hasFlowInput } = await import('../electron/flowGate.mjs');
  const e = { id: 'x', type: 'aitask', status: 'pending', dest: 'reply', title: '배포 일정 정리', origin: { id: 31, authorId: 3, authorName: '최유나', text: '배포는 금요일 어때요?' }, rounds: [{ note: '정리해서 답장 써 줘' }, { note: '더 짧게' }], result: { body: '금요일 배포로 정리했어요.', refs: [{ id: 29 }, { id: 31 }] } };
  const h = taskHandoffEntry(e, { meId: ME, shared: true });
  assert.deepEqual([h.kind, h.title, h.fromTask, h.card, h.requestMine], ['handoff', '배포 일정 정리', true, null, true]);
  assert.equal(h.request, '정리해서 답장 써 줘\n\n더 짧게');
  assert.deepEqual(h.quotes.map((q) => [q.id, q.text, q.mine]), [[31, '배포는 금요일 어때요?', false]]);
  assert.equal(h.summary, '금요일 배포로 정리했어요.');
  assert.deepEqual(h.refs, [31, 29]);
  assert.equal(h.foreign, 'members');
  const p = handoffPrompt(h);
  assert.ok(hasFlowInput(p));
  assert.match(p, /\[이어 하는 요청\] 예전에 "작업 맡기기"로 맡긴 일을/);
  assert.match(p, /이전 결과:/);
  // 입력칸에서 맡긴 일(맡긴 글 없음)·혼자 쓴 방이면 남의 글이 아님
  const own = taskHandoffEntry({ id: 'y', type: 'aitask', origin: { composer: true }, rounds: [{ note: '이 대화 요약해 줘' }] }, { meId: ME, shared: false });
  assert.deepEqual([own.quotes, own.foreign, own.title], [[], '', '이 대화 요약해 줘']);
  assert.ok(!hasFlowInput(handoffPrompt(own)));
  // 결과가 고쳐져 있으면 고친 글을 넘김
  assert.equal(taskHandoffEntry({ ...e, edited: { body: '고친 결과' } }, { meId: ME }).summary, '고친 결과');
});
