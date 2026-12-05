// 신호(SIGTERM 등)로 끌 때: 떠 있는 "끄기 전 확인" 창을 닫고 기다림을 풀어 정리 뒤 끄며, 끝나지 않으면 10초 뒤 app.exit(0).
// Chromium 이 시작하며 신호 처리기를 덮어 놓으므로 준비된 뒤 다시 겁니다. ⌘Q 는 일하는 중일 때만 끝내기·취소를 묻습니다(main.mjs 는 Electron 이라 소스로 봄).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');

test('끄기 전 확인 창은 닫을 수 있게 열고(signal), 신호로 끌 때 닫음', () => {
  assert.match(main, /busyAsk = new AbortController\(\);\n\s*const opts = \{ type: 'warning', message: text\.message, detail: text\.detail, buttons: text\.buttons, defaultId: 0, cancelId: 2, noLink: true, signal: busyAsk\.signal \};/);
  assert.match(main, /function onQuitSignal\(\{ abortAsk = \(\) => busyAsk\?\.abort\(\), release = \(\) => quitNow\?\.\(\), quit = \(\) => app\.quit\(\), exit = \(code\) => app\.exit\(code\), kill = killAll, waitMs = SIGNAL_EXIT_MS \} = \{\}\) \{/);
  assert.match(main, /quitDecided = true;\n\s*try \{ kill\(\); \} catch \{\}\n\s*try \{ abortAsk\(\); \} catch \{\}\n\s*try \{ release\(\); \} catch \{\}\n\s*quit\(\);/);
  assert.match(main, /const SIGNAL_EXIT_MS = 10e3;/);
  assert.match(main, /signalExit = setTimeout\(\(\) => \{[^\n]*exit\(0\); \}, waitMs\);/);
});

test('신호 처리기는 처음과 준비된 뒤에 다시 걸고, 확인 창이 닫혀도(취소) 신호로 정한 끄기는 이어 감', () => {
  assert.match(main, /const listenQuitSignals = \(\) => \{ for \(const sig of QUIT_SIGNALS\) \{ process\.removeAllListeners\(sig\); process\.on\(sig, \(\) => onQuitSignal\(\)\); \} \};\nlistenQuitSignals\(\);/);
  assert.match(main, /app\.whenReady\(\)\.then\(\(\) => setTimeout\(listenQuitSignals, 0\)\);/);
  assert.match(main, /if \(!go && !quitDecided\) return;/);
  assert.match(main, /if \(quitChecking\) return; \/\/ 묻는 중이거나 이미 끄는 중/);
});
