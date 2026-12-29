// ⌘Q 로 끄기: 내 AI 가 일하는 중일 때만 한 번 묻고(끝내기·취소), 아니면 바로 끕니다. 끄기로 정한 뒤에는 늦어져도 반드시 끝냅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { QUIT_EXIT_MS, aiBusy, quitPlan } from '../electron/quitPlan.mjs';
import { quitAskText } from '../electron/dialogText.mjs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const room = (over = {}) => ({ roomId: 1, title: '주문 취소 개선', running: '내 요청을 처리하고 있어요', edits: 0, queued: 0, jobs: ['j1'], ...over });
const manage = { roomId: null, title: '', running: '', edits: 0, queued: 0, jobs: ['m'], manage: { action: 'archive', done: 1, total: 9 } };

test('⌘Q 판단: 일이 없으면 바로 끄고, 내 AI 가 일하는 중이면 묻고, 이미 정해진 끄기는 묻지 않음', () => {
  assert.equal(quitPlan(), 'quit');
  assert.equal(quitPlan({ busy: [] }), 'quit');
  assert.equal(quitPlan({ busy: [room()] }), 'ask');
  assert.equal(quitPlan({ busy: [room({ running: '', jobs: [], tasks: 1 })] }), 'ask'); // 백그라운드 작업만 돌아도 끄면 멈추므로 물음
  assert.equal(quitPlan({ busy: [room()], decided: true }), 'quit'); // 업데이트로 다시 열기·종료 신호
  assert.equal(quitPlan({ busy: [manage] }), 'quit', '홈 세션 일괄 보관·삭제만 돌면 묻지 않음(시작한 것만 마치고 멈춤)');
  assert.deepEqual(aiBusy([manage, room()]).map((b) => b.roomId), [1]);
  assert.deepEqual(aiBusy(null), []);
  assert.ok(QUIT_EXIT_MS > 8000, '내 AI 의 일을 멈추는 정리(최대 8초)보다 길게 기다림');
});

test('⌘Q 확인 창 글: 한 문장과 종료·취소, 일하는 곳과 함께 사라지는 것을 보임', () => {
  const t = quitAskText([room({ edits: 2, queued: 1 }), room({ roomId: 2, title: '결제', running: '', tasks: 1 })], { dialogs: 1, terminals: 2 });
  assert.equal(t.message, '앱을 끄면 하던 일이 멈춰요.');
  assert.deepEqual(t.buttons, ['종료', '취소']);
  assert.match(t.detail, /• 주문 취소 개선: 내 요청을 처리하고 있어요 · 고친 파일 2개 · 대기 중인 요청 1개/);
  assert.match(t.detail, /• 결제: 백그라운드 작업 1개/);
  assert.match(t.detail, /\n앱을 끄면 실행 중인 터미널 2개, 열어 둔 창에 쓰던 글이 사라져요\.$/);
  const many = quitAskText(Array.from({ length: 9 }, (_, i) => room({ roomId: i + 1, title: `방${i}` })));
  assert.equal(many.detail.split('\n').filter((l) => l.startsWith('•')).length, 7);
  assert.match(many.detail, /• 그 밖에 3곳/);
  assert.doesNotMatch(quitAskText([room()]).detail, /사라져요/);
  assert.match(quitAskText([room({ title: '가'.repeat(40) })]).detail, /• 가{29}…:/);
});

test('⌘Q 흐름: 한 번만 묻고(끝내기 = 0, 취소 = 1), 끄기로 하면 마감 시간을 걸고 정리 뒤 끄며, 남은 것만으로는 묻지 않음', () => {
  const confirm = main.slice(main.indexOf('async function confirmQuit()'), main.indexOf('let quitDeadline = null;'));
  assert.match(confirm, /const busy = quitDecided \? \[\] : aiBusy\(await orchestrator\.busyNow\(\)\);\n  if \(quitPlan\(\{ busy, decided: quitDecided \}\) === 'quit'\) return true;/);
  assert.match(confirm, /const text = quitAskText\(busy, leftovers\(\)\);/);
  assert.match(confirm, /buttons: text\.buttons, defaultId: 0, cancelId: 1, noLink: true, signal: busyAsk\.signal/);
  assert.doesNotMatch(confirm, /hasLeftovers|leftoverQuitText|whenIdle/, '남은 것만 있을 때 따로 묻거나 일이 끝나기를 기다리지 않음');
  const quit = main.slice(main.indexOf("app.on('before-quit'"), main.indexOf('// 메인 프로세스가 다른 길로 끝날 때'));
  assert.match(quit, /if \(quitChecking\) return;/);
  assert.match(quit, /if \(!go && !quitDecided\) return reopen\.cancel\(\);[^\n]*\n\s*quitDecided = true;\n\s*quitNow\?\.\('cancel'\);[^\n]*\n\s*armQuitDeadline\(\);\n\s*await Promise\.all\(\[usageUpload\.flush\(\), orchestrator\.stopForQuit\(\), keepsDone\(\)\]\);\n\s*await keepPurge\.logoutAll\(\)[^\n]*\n\s*quitReady = true;\n\s*quitAgain\(\);/);
  assert.match(quit, /\.catch\(\(e\) => \{[^\n]*armQuitDeadline\(\); quitReady = true; quitAgain\(\); \}\)/);
  // 실제 ⌘Q 는 macOS 의 끝내기 확인 중에 before-quit 이 불리므로, 다시 끄기는 그 호출이 끝난 다음 차례에(겹친 끄기가 무시되지 않게)
  assert.match(main, /function quitAgain\(\) \{\n  setTimeout\(\(\) => app\.quit\(\), 0\);\n\}/);
  assert.match(quit, /\n  finishQuit\(\);\n\}\);/);
  // 마감 시간이 지나면 정리를 마치고 프로세스를 바로 끝냄. 정리는 한 번만이고 자식 프로세스(터미널·AI)까지 끝냄
  assert.match(main, /quitDeadline = setTimeout\(\(\) => \{[\s\S]*?try \{ finishQuit\(\); \} catch \{\}\n\s*reopen\.relaunch\(\);[^\n]*\n\s*app\.exit\(0\);\n\s*\}, QUIT_EXIT_MS\);/);
  const finish = main.slice(main.indexOf('function finishQuit()'), main.indexOf("app.on('before-quit'"));
  assert.match(finish, /if \(quitFinished\) return;\n  quitFinished = true;/);
  // 연결한 모델의 MCP 서버(llmMcp)는 없앴습니다. 남은 자식 프로세스는 터미널·Codex·AI 입니다.
  for (const step of ['closeTerminals({ notify: false });', 'stopCodex();', 'killAll();', 'chats.close();']) assert.ok(finish.includes(step), step);
  // 창을 닫을 때의 "남은 것" 확인은 끄는 중에는 묻지 않음(빨간 닫기 단추는 예전처럼 창만 닫고 앱은 남음)
  assert.match(main, /if \(closeAllowed \|\| closingByApp\.has\(window\) \|\| quitReady \|\| quitDecided/);
  assert.match(main, /app\.on\('window-all-closed', \(\) => \{\n  if \(process\.platform !== 'darwin'\) app\.quit\(\);/);
});
