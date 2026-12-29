// 신호(SIGTERM 등)로 끌 때: 떠 있는 "끄기 전 확인" 창을 닫고 기다림을 풀어 정리 뒤 끄며, 끝나지 않으면 10초 뒤 app.exit(0).
// Chromium 이 시작하며 신호 처리기를 덮어 놓으므로 준비된 뒤 다시 겁니다. ⌘Q 는 일하는 중일 때만 끝내기·취소를 묻습니다(main.mjs 는 Electron 이라 소스로 봄).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');

test('끄기 전 확인 창은 닫을 수 있게 열고(signal), 신호로 끌 때 닫음', () => {
  assert.match(main, /busyAsk = new AbortController\(\);\n[\s\S]{0,500}?const opts = \{ type: 'warning', message: text\.message, detail: text\.detail, buttons: text\.buttons, defaultId: 0, cancelId: 1, noLink: true, signal: busyAsk\.signal \};/);
  assert.match(main, /cancelId: 2, noLink: true, signal \};/);
  assert.match(main, /updateAsk\?\.stop\.abort\(\);/, '업데이트 창은 끄기 쪽이 닫음(stopsShared.test.mjs)');
  assert.match(main, /function onQuitSignal\(\{ abortAsk = \(\) => busyAsk\?\.abort\(\), release = \(\) => quitNow\?\.\(\), quit = \(\) => app\.quit\(\), exit = \(code\) => app\.exit\(code\), kill = killAll, killMs = SIGNAL_KILL_MS, waitMs = SIGNAL_EXIT_MS \} = \{\}\) \{/);
  assert.match(main, /setTimeout\(end, killMs\);[^\n]*\n\s*try \{ abortAsk\(\); \} catch \{\}\n\s*try \{ release\(\); \} catch \{\}\n\s*quit\(\);/);
  assert.match(main, /const SIGNAL_EXIT_MS = 10e3;/);
  assert.match(main, /signalExit = setTimeout\(\(\) => \{[^\n]*exit\(0\); \}, waitMs\);/);
});

// main.mjs 는 Electron 이라 그 함수만 떼어 돌려요
const signal = () => new Function('appLog', 'busyAsk', 'quitNow', 'app', 'killAll', 'SIGNAL_KILL_MS', 'SIGNAL_EXIT_MS',
  `let quitDecided = false, signalExit = null;\n${/function onQuitSignal[\s\S]*?\n\}\n/.exec(main)[0]}\nreturn onQuitSignal;`)({ info() {}, warn() {} }, null, null, null, null, 1000, 10e3);

test('신호로 끌 때 멈춘 작업을 기록에 남긴 뒤 자식 프로세스를 끝냄: 1초를 넘기거나 신호를 또 받으면 바로', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = signal(), steps = [];
  const deps = { abortAsk: () => steps.push('창 닫기'), release: () => {}, quit: () => steps.push('끄기(stopForQuit)'), exit: () => steps.push('바로 끝내기'), kill: () => steps.push('자식 끝내기') };
  run(deps);
  assert.deepEqual(steps, ['창 닫기', '끄기(stopForQuit)']);
  t.mock.timers.tick(1000);
  assert.deepEqual(steps.slice(2), ['자식 끝내기']);
  t.mock.timers.tick(9000);
  assert.deepEqual(steps.slice(3), ['바로 끝내기'], '전처럼 10초가 마지막');
  const again = signal();
  steps.length = 0;
  again(deps);
  again(deps);
  assert.equal(steps.filter((x) => x === '자식 끝내기').length, 1, '두 번째 신호');
});

test('신호 처리기는 처음과 준비된 뒤에 다시 걸고, 확인 창이 닫혀도(취소) 신호로 정한 끄기는 이어 감', () => {
  assert.match(main, /const listenQuitSignals = \(\) => \{ for \(const sig of QUIT_SIGNALS\) \{ process\.removeAllListeners\(sig\); process\.on\(sig, \(\) => onQuitSignal\(\)\); \} \};\nlistenQuitSignals\(\);/);
  assert.match(main, /app\.whenReady\(\)\.then\(\(\) => setTimeout\(listenQuitSignals, 0\)\);/);
  assert.match(main, /if \(!go && !quitDecided\) return reopen\.cancel\(\);/);
  assert.match(main, /if \(quitChecking\) return; \/\/ 묻는 중이거나 이미 끄는 중/);
});
