// 앱이 켜지고 꺼지는 흐름(업데이트·종료·로그인)의 결함(실제 함수 + 소스 확인)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import * as updater from '../electron/update.mjs';
import { updateLine } from '../src/lib/updateProgress.js';
import { busyQuitText, cleanLeftovers, addLeftovers, hasLeftovers, leftoverLines, leftoverQuitText, closeWindowText } from '../electron/dialogText.mjs';
import { terminalBusy } from '../electron/terminal.mjs';
import { editedDialogs, leftoverKey, leftoverSummary } from '../src/lib/leftovers.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { sidebarAttention } from '../src/lib/sidebarPref.js';
import { osNotifyAllowed, shouldNotifyAiDone } from '../electron/notifyRules.mjs';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const main = src('electron/main.mjs');
const app = src('src/App.jsx');
const preload = src('electron/preload.cjs');
const MB = 1024 * 1024;

// 진짜 HTTP 서버로 응답을 흘려보냅니다(Node 의 fetch 가 본문을 받는 그대로).
async function serve(handler) {
  const server = createServer(handler);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${server.address().port}/download/x.zip`,
    close: () => { server.closeAllConnections(); return new Promise((ok) => server.close(ok)); },
  };
}
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------- 1. 업데이트 다운로드: 전체 시간 대신 무수신 시간 제한, 시간 초과·끊김은 연결 문구

test('다운로드: 데이터가 정해진 시간 동안 오지 않으면 끊고 "연결이 느려" 문구로 알림(설치 실패 문구가 아님)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const seen = [];
  let downloadSignal;
  const fetchImpl = async (_url, { signal }) => {
    downloadSignal = signal;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(100));
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    }), { headers: { 'content-length': '1000' } });
  };
  const err = await updater.fetchCapped('http://127.0.0.1/download/x.zip', {
    fetchImpl, maxBytes: 1000, idleMs: 150,
    onChunk(n) {
      seen.push(n);
      t.mock.timers.tick(149);
      assert.equal(downloadSignal.aborted, false);
      t.mock.timers.tick(1);
    },
  }).then(() => null, (e) => e);
  assert.ok(err, '끊겨야 함');
  assert.equal(err.code, 'slow');
  assert.equal(err.message, updater.slowText());
  assert.deepEqual(seen, [100]);
  const reason = updater.friendlyUpdateError(err);
  assert.equal(reason, updater.slowText());
  assert.doesNotMatch(reason, /설치하지 못했어요/);
  assert.equal(updateLine({ stage: 'failed', reason }).detail, '연결이 느려 새 버전을 받지 못했어요.');
});

test('다운로드: 느려도 데이터가 계속 오면 제한 시간보다 오래 걸려도 끝까지 받음', async () => {
  const s = await serve(async (_req, res) => {
    res.writeHead(200, { 'content-length': '1000' });
    for (let i = 0; i < 10; i++) { res.write(Buffer.alloc(100, i)); await wait(60); }
    res.end();
  });
  try {
    const started = Date.now();
    const buf = await updater.fetchCapped(s.url, { maxBytes: 1000, idleMs: 200 });
    assert.equal(buf.length, 1000);
    assert.ok(Date.now() - started > 400, '제한 시간(200ms)보다 오래 걸린 다운로드');
  } finally { await s.close(); }
});

test('다운로드: 받다가 연결이 끊기면 끊김 문구, 없는 파일은 null', async () => {
  const s = await serve((req, res) => {
    if (req.url.endsWith('missing')) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-length': '1000' });
    res.write(Buffer.alloc(100));
    setTimeout(() => res.socket.destroy(), 30);
  });
  try {
    const err = await updater.fetchCapped(s.url, { maxBytes: 1000, idleMs: 2000 }).then(() => null, (e) => e);
    assert.equal(err?.code, 'dropped');
    assert.equal(updater.friendlyUpdateError(err), updater.droppedText());
    assert.equal(await updater.fetchCapped(s.url.replace('x.zip', 'missing'), { maxBytes: 1000, idleMs: 2000 }), null);
  } finally { await s.close(); }
});

test('업데이트 실패 문구: 시간 초과(DOMException TimeoutError, code 23)를 "설치하지 못했어요"로 알리지 않음', () => {
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  assert.equal(timeout.code, 23);
  assert.equal(updater.friendlyUpdateError(timeout), updater.slowText());
  // 메인은 전체 시간 제한(AbortSignal.timeout) 대신 무수신 제한으로 받습니다.
  assert.doesNotMatch(main, /AbortSignal\.timeout\(timeout\)/);
  assert.match(main, /fetchCapped\(`\$\{store\.get\('serverUrl'\)\}\/download\/\$\{encodeURIComponent\(name\)\}`, \{ maxBytes, idleMs, onChunk \}\)/);
  assert.match(main, /fetchDownload\(rel\.file, Math\.min\(MAX_ZIP_BYTES, rel\.size\), IDLE_TIMEOUT_MS, onChunk\)/);
  assert.ok(!('DOWNLOAD_TIMEOUT_MS' in updater), '5분 전체 제한이 남아 있음');
});

test('진행 줄: 충분히 잰 속도로도 아주 오래 걸리면 "연결이 느려요"를 보임', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0, chunk, finish;
  const states = [];
  const pending = updater.downloadWithProgress(600 * MB, (onBytes) => { chunk = onBytes; return new Promise((ok) => { finish = ok; }); }, (p) => states.push(p), () => now);
  // 1초에 100KB 씩: 몇 초 동안은 아직 판단하지 않음
  for (let n = 1; n <= 4; n++) { now += 1000; chunk(n * 100 * 1024); t.mock.timers.tick(1000); }
  assert.equal(states.at(-1).slow, false);
  assert.match(updateLine(states.at(-1)).title, /시간 계산 중/);
  for (let n = 5; n <= 11; n++) { now += 1000; chunk(n * 100 * 1024); t.mock.timers.tick(1000); }
  const last = states.at(-1);
  assert.equal(last.slow, true);
  assert.equal(updateLine(last).title, '다운로드 중 0% · 연결이 느려요');
  finish();
  await pending;
});

// ---------- 2. 끄기·업데이트·창 닫기 전에 사라질 것을 묻기

test('남은 것: 화면이 알린 수는 정해진 값만 받고, 창마다 더해 확인 창 줄로 보임', () => {
  assert.deepEqual(cleanLeftovers({ files: 2, uploads: -1, dialogs: 1.5, evil: 'x' }), { files: 2, uploads: 0, dialogs: 0 });
  const sum = addLeftovers([{ files: 2, uploads: 1, dialogs: 0 }, { files: 1, uploads: 0, dialogs: 1 }], 1);
  assert.deepEqual(sum, { files: 3, uploads: 1, dialogs: 1, terminals: 1 });
  assert.equal(hasLeftovers(addLeftovers([], 0)), false);
  assert.deepEqual(leftoverLines(sum), ['• 보내지 않은 첨부 3개', '• 올리는 중인 파일 1개', '• 쓰다 만 대화상자 글', '• 실행 중인 터미널 1개']);
  const quit = leftoverQuitText(sum, 'quit');
  assert.equal(quit.message, '앱을 끄면 아래 내용이 사라져요. 앱을 끌까요?');
  assert.deepEqual(quit.buttons, ['종료', '취소']);
  assert.deepEqual(leftoverQuitText(sum, 'update').buttons, ['업데이트', '취소']);
  assert.deepEqual(closeWindowText({ terminals: 2 }), { message: '창을 닫으면 아래 내용이 사라져요. 창을 닫을까요?', detail: '• 실행 중인 터미널 2개', buttons: ['창 닫기', '취소'] });
  // 내 AI 가 일하는 중이면 같은 확인 창에 덧붙임
  const busy = busyQuitText([{ roomId: 1, title: '주문', running: '답 쓰는 중', edits: 0, queued: 0 }], 'quit', { files: 1, terminals: 0 });
  assert.match(busy.detail, /끄면 함께 사라져요:\n• 보내지 않은 첨부 1개/);
  assert.doesNotMatch(busyQuitText([{ roomId: 1, title: '주문', running: '답 쓰는 중', edits: 0, queued: 0 }], 'quit').detail, /사라져요/);
});

test('실행 중인 터미널: 프롬프트에서 기다리는 셸은 세지 않고, 명령이 돌거나 AI CLI 면 셈', () => {
  const shell = (front) => ({ child: { process: front }, exited: false, launch: { label: '셸', file: '/bin/zsh' } });
  assert.equal(terminalBusy(shell('zsh')), false);
  assert.equal(terminalBusy(shell('-zsh')), false);
  assert.equal(terminalBusy(shell('npm')), true);
  assert.equal(terminalBusy(shell('')), true, '이름을 읽지 못하면 도는 것으로 봄');
  assert.equal(terminalBusy({ child: { get process() { throw new Error('x'); } }, exited: false, launch: { label: '셸', file: '/bin/zsh' } }), true);
  assert.equal(terminalBusy({ child: {}, exited: false, launch: { label: 'Claude Code', file: '/x/claude' }, lastOutputAt: 1000 }, 5000), true, '방금 출력 중인 AI CLI 는 셈');
  assert.equal(terminalBusy({ child: {}, exited: false, launch: { label: 'Claude Code', file: '/x/claude' }, lastOutputAt: 1000 }, 60000), false, '쉬고 있는 AI CLI 는 세지 않음(⌘Q·macOS 재시작을 막지 않게)');
  assert.equal(terminalBusy({ child: {}, exited: true, launch: { label: 'Codex' } }), false);
  assert.equal(terminalBusy({ child: null, exited: false, launch: { label: 'Codex' } }), false);
});

test('화면의 남은 것: 입력칸 첨부·올리는 중·쓰다 만 대화상자를 세어 바뀔 때만 알림', () => {
  const memo = createDraftMemo();
  assert.deepEqual(memo.summary(), { files: 0, uploads: 0 });
  const t1 = memo.begin('a', { uploadId: 'u1', name: 'a.png' });
  memo.begin('b', { uploadId: 'u2', name: 'b.png' });
  assert.deepEqual(memo.summary(), { files: 0, uploads: 2 });
  memo.end(t1, [{ id: 7, name: 'a.png' }]);
  assert.deepEqual(memo.summary(), { files: 1, uploads: 1 });
  memo.drop();
  assert.deepEqual(memo.summary(), { files: 0, uploads: 0 });
  // 대화상자: 사람이 입력한 적이 있고 글이 남은 것만
  const field = (value) => ({ value });
  const modal = (fields) => ({ querySelectorAll: () => fields });
  const typed = modal([field('쓰던 글')]), cleared = modal([field('  ')]), prefilled = modal([field('원래 이름')]);
  const root = { querySelectorAll: () => [typed, cleared, prefilled] };
  assert.equal(editedDialogs(root, new Set([typed, cleared])), 1);
  assert.equal(editedDialogs(null, new Set()), 0);
  const s = leftoverSummary({ files: 1, uploads: 0 }, 1);
  assert.deepEqual(s, { files: 1, uploads: 0, dialogs: 1 });
  assert.equal(leftoverKey(s), '1:0:1');
});

test('남은 것 통로: 화면 → ui:dirty → 끄기·업데이트 확인과 창 닫기 확인', () => {
  assert.match(preload, /setLeftovers: \(summary\) => call\('ui:dirty', summary\)/);
  assert.match(app, /window\.room\.setLeftovers\(now\)/);
  assert.match(app, /leftoverSummary\(composerMemo\.summary\(\), editedDialogs\(document, watch\.edited\)\)/);
  assert.match(main, /handle\('ui:dirty', \(e, raw\) => \{[\s\S]*?dirtyBy\.set\(contents, cleanLeftovers\(raw\)\);/);
  const ask = main.slice(main.indexOf('async function askBusy('), main.indexOf('let quitReady = false;'));
  assert.match(ask, /const left = leftovers\(\);/);
  assert.match(ask, /if \(!busy\.length && hasLeftovers\(left\)\) \{[\s\S]*?leftoverQuitText\(left, action\)/);
  assert.match(ask, /busyQuitText\(busy, action, left\)/);
  // ⌘⇧W·빨간 닫기 단추(창의 close 이벤트): 그 창의 남은 것이 있으면 묻고, 앱이 스스로 닫거나 끄는 중이면 묻지 않음
  assert.match(main, /const left = leftovers\(contents\);\n    if \(!hasLeftovers\(left\)\) return;\n    event\.preventDefault\(\);/);
  assert.match(main, /if \(closeAllowed \|\| closingByApp\.has\(window\) \|\| quitReady \|\| quitDecided/);
  assert.match(main, /const text = closeWindowText\(left\);/);
  assert.match(src('electron/menuTemplate.mjs'), /\{ role: 'close', label: '창 닫기', accelerator: 'Command\+Shift\+W' \}/);
  assert.equal((main.match(/closingByApp\.add\(w\); w\.close\(\);/g) || []).length, 2, '로그아웃·방 정리로 닫는 창은 묻지 않음');
});

// ---------- 3. 사이드바를 숨겨도 업데이트·가입 승인·구성원 확인·릴리스 노트 신호를 알림

test('사이드바 숨김 신호: 업데이트·가입 승인 대기·메시지 보기 요청·릴리스 노트도 점으로 알림', () => {
  const rooms = [{ id: 1, joined: true, unread: 0 }];
  assert.equal(sidebarAttention({ rooms }), '');
  assert.equal(sidebarAttention({ rooms, update: { version: '1.0.50' } }), '새 버전이 있어요.');
  assert.equal(sidebarAttention({ rooms, updateStage: 'download' }), '업데이트하고 있어요.');
  assert.equal(sidebarAttention({ rooms, updateStage: 'failed', turnCount: 1 }), '업데이트하지 못했어요.');
  assert.equal(sidebarAttention({ rooms, pendingUsers: 2 }), '가입 승인을 기다리는 사람이 있어요.');
  assert.equal(sidebarAttention({ rooms, keyAsks: 1, pendingUsers: 2 }), '메시지 보기 요청이 있어요.');
  assert.equal(sidebarAttention({ rooms, whatsNew: true }), '새 릴리스 노트가 있어요.');
  assert.equal(sidebarAttention({ rooms, approvals: 1, updateStage: 'failed' }), '승인을 기다리는 요청이 있어요.');
  assert.match(app, /update, updateStage: updateProg\?\.stage \|\| '', pendingUsers: \(user\.isAdmin \? pendingUsers : 0\) \+ orgPending, keyAsks, whatsNew: !!NOTES && whatsNewDot \}\) : '';/);
});

test('사이드바를 숨기면 업데이트 진행·실패·다시 시작 카운트다운을 위쪽 알림 줄에 보임', () => {
  assert.match(app, /const hiddenUpdateLine = !config\.windowRoomId && sideHidden \? updateLine\(updateProg\) : null;/);
  assert.match(app, /<UpdateStrip line=\{hiddenUpdateLine\} onRetry=\{retryUpdate\} \/>/);
  // 폴더를 바꿀 수 없어 멈춘 실패(no_write)는 [다시 시도]가 같은 실패를 되풀이하지 않고 설치 명령 복사 창을 엶
  assert.match(app, /function retryUpdate\(\) \{\s*if \(updateProgRef\.current\?\.code === 'no_write' && update\?\.version\) return setOverlay\(\{ type: 'update' \}\);\s*startUpdate\(\);/);
  assert.match(app, /const topStrip = quitStrip \|\| storeStrip \|\| approvalStrip \|\| manageStrip \|\| updateStrip \|\| lateStrip \?/); // 예약 메시지를 늦게 보낸 알림 줄이 뒤에 붙음
  const strips = src('src/components/AppStrips.jsx');
  assert.match(strips, /\[line\.title, line\.detail\]\.filter\(Boolean\)\.join\(' · '\)/);
  assert.match(strips, /line\.retry && onRetry && <button type="button" className="btn sm" onClick=\{onRetry\}>다시 시도<\/button>/);
  assert.deepEqual([updateLine({ stage: 'restart', seconds: 2 }).title, updateLine({ stage: 'restart', seconds: 2 }).detail], ['다시 시작을 준비하고 있어요', '2초 뒤 다시 시작해요.']);
});

// ---------- 4. 바꿔 넣다 실패해 옛 버전이 다시 열리면 알림

test('업데이트 되돌림: 옛 버전이 켜지면 진행 줄에 실패와 이유를 보냄', () => {
  assert.equal(updater.rollbackReason({ to: '1.0.50' }, '1.0.49', true), '새 버전(1.0.50)이 켜지지 않아 지금 버전(1.0.49)으로 되돌렸어요. 다시 시도해 주세요.');
  assert.equal(updater.rollbackReason({ to: '1.0.50' }, '1.0.49', false), '새 버전(1.0.50)으로 바꿔 넣지 못해 지금 버전(1.0.49)을 다시 열었어요. 다시 시도해 주세요.');
  assert.match(updater.rollbackReason({ to: '$(x)' }, '1.0.49'), /^새 버전으로 바꿔 넣지 못해/);
  const fail = updateLine({ stage: 'failed', reason: updater.rollbackReason({ to: '1.0.50' }, '1.0.49', true) });
  assert.deepEqual([fail.title, fail.detail, fail.retry], ['업데이트하지 못했어요.', '새 버전(1.0.50)이 켜지지 않아 지금 버전(1.0.49)으로 되돌렸어요.', true]);
  const confirm = main.slice(main.indexOf('function confirmUpdateStarted()'), main.indexOf('async function runUpdate('));
  assert.match(confirm, /const failedStart = resolve\(mark\.bundle\) === bundle && existsSync\(`\$\{bundle\}\.failed`\);/);
  assert.match(confirm, /setUpdateState\(\{ stage: 'failed', code: 'rolled_back', reason: rollbackReason\(mark, app\.getVersion\(\), failedStart\) \}\)/);
  // 첫 화면이 준비된 뒤(did-finish-load + 10초) 확인합니다.
  assert.match(main, /window\.webContents\.once\('did-finish-load', \(\) => setTimeout\(confirmUpdateStarted, 10e3\)/);
  // 이름이 바뀐 배포본도 표시를 남겨, 바꿔 넣지 못하면 알림
  assert.doesNotMatch(main, /if \(target === bundle\) writeFileSync\(updateMark\(\)/);
});

// ---------- 5. "끝나면 종료·업데이트" 대기를 늘 보이고 취소할 수 있게

test('끄기·업데이트 대기: 위쪽 알림 줄로 늘 보이고 [지금 …]·[취소]를 받음', () => {
  const ask = main.slice(main.indexOf('async function askBusy('), main.indexOf('let quitReady = false;'));
  assert.match(ask, /setQuitWait\(\{ action, text: text\.waiting \}\);/);
  assert.match(ask, /quitNow = \(v = 'now'\) => ok\(v\);/);
  assert.match(ask, /if \(how === 'cancel'\) return 'cancel';\n    if \(how === 'now'\) pick = 1;/);
  assert.doesNotMatch(ask, /send\('ai:notice', \{ roomId: null, text: text\.waiting \}\)/, '사라지는 알림 대신 늘 보이는 줄');
  assert.match(main, /handle\('app:quitWaitAct', \(act\) => \{\n  if \(!quitWait \|\| !quitNow \|\| !\['now', 'cancel'\]\.includes\(act\)\) return false;\n  quitNow\(act\);/);
  assert.match(preload, /onQuitWait: \(fn\) => on\('app:quitWait', fn\)/);
  assert.match(preload, /quitWaitAct: \(act\) => call\('app:quitWaitAct', act\)/);
  assert.match(app, /<QuitWaitStrip wait=\{quitWait\} onAct=\{\(act\) => window\.room\.quitWaitAct\(act\)/);
  const strips = src('src/components/AppStrips.jsx');
  assert.match(strips, /wait\.action === 'update' \? '지금 업데이트' : '지금 끄기'/);
  assert.match(strips, /onClick=\{\(\) => onAct\('cancel'\)\}>취소<\/button>/);
  // ⌘Q 로 끄면 "끝나면 업데이트" 기다림은 그만두고 끔(신호면 onQuitSignal 이 기다림을 풀고 끔)
  assert.match(main, /quitNow\?\.\('cancel'\); \/\/ "끝나면 업데이트"로 기다리던 것이 있으면 그만둡니다/);
});

// ---------- 6. 기본 AI 고르기에서 폴더 확인을 거절해도 AI는 저장

test('기본 폴더 확인 거절: 폴더만 빼고 저장하고 거절로 알림, 실패는 메인의 이유를 한 번만', () => {
  const set = main.slice(main.indexOf("handle('prefs:set'"), main.indexOf("handle('room:applyDefaultFolder'"));
  assert.match(set, /if \(answer\.ok\) personal\.defaultFolderApproval = \{ real: details\.real \};\n        else folderDeclined = true;/);
  assert.match(set, /if \(folderDeclined\) delete personal\.defaultFolder;/);
  assert.doesNotMatch(set, /if \(!answer\.ok\) return prefsNow\(\);\n        if \(orchestrator\.epoch !== prefsEpoch[^\n]*\n        personal\.defaultFolderApproval/);
  assert.ok(set.indexOf("send('prefs:changed', next);") < set.indexOf("code: 'folder_declined'"), '나머지를 저장·알린 뒤 거절을 알림');
  assert.match(app, /if \('defaultFolder' in patch\) throw e;\n\s*notify\(e\.message \|\| '설정을 저장하지 못했어요\. 다시 시도해 주세요\.', null, 'error'\);/);
  assert.doesNotMatch(app, /catch \{ notify\('설정을 저장하지 못했어요\. 다시 시도해 주세요\.', null, 'error'\); return undefined; \}/);
});

// ---------- 7. "알림"을 끄면 내 AI 의 macOS 알림도 끔

test('알림 끄기: 승인 요청·초안 확인·작업 흐름 알림도 같은 판정(알림 끄기·방해 금지)', () => {
  assert.equal(osNotifyAllowed({}), true);
  assert.equal(osNotifyAllowed({ notifications: false }), false);
  assert.equal(osNotifyAllowed({ dnd: true }), false);
  assert.equal(shouldNotifyAiDone({ notifications: false }, { appFocused: false }), false);
  assert.doesNotMatch(main, /\bdnd\(\)/, '방해 금지만 보던 곳이 남아 있음');
  // 알림 받는 시간: 승인 요청은 10분 뒤 끝나서 일정 밖에도 알리고(approval), 나머지 다섯은 일정을 따릅니다. 알림 끄기·방해 금지는 여섯 곳 모두 따릅니다.
  assert.equal((main.match(/(?<!function )osNotifyOff\(\)/g) || []).length, 6, '초안 확인·흐름 확인·할 일 도착(3a-2)·흐름 다시 알림·메시지 다시 알림·봇 플랫폼 로그인 알림(안전 실행 뒤)');
  assert.equal((main.match(/osNotifyOff\(\{ approval: true \}\)/g) || []).length, 1, '승인 요청');
  assert.match(main, /function osNotifyOff\(\{ approval = false \} = \{\}\) \{\n  return !allowedNow\(\(prefs\) => osNotifyAllowed\(prefs, new Date\(\), \{ approval \}\)\);/);
});

// ---------- 8. 가입 직후 로그인이 실패하면 로그인 화면으로

test('가입은 됐는데 로그인만 실패: 로그인 화면으로 바꾸고 "가입은 됐어요. 로그인해 주세요"', () => {
  const auth = src('src/components/Auth.jsx');
  const submit = auth.slice(auth.indexOf('async function submit('), auth.indexOf('async function finishReset('));
  assert.ok(submit.indexOf('signedUp = true;') > submit.indexOf('await window.room.signup('), '가입 응답을 받은 뒤 표시');
  assert.match(submit, /else if \(signedUp\) \{ setMode\('login'\); setCodeSent\(null\); setError\(\{ message: '가입은 됐어요\. 로그인해 주세요\.', code: err\.code \}\); \}/);
  // 승인 대기·임시 비밀번호는 그대로 먼저 처리
  assert.ok(submit.indexOf("err.code === 'pending'") < submit.indexOf('else if (signedUp)'));
  assert.ok(submit.indexOf("err.code === 'must_change'") < submit.indexOf('else if (signedUp)'));
});
