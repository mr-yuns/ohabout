// 계정 바꾸기 확인(fix-review): 일하는 중이라 묻는 창이 떠 있는 동안은 서비스 봇 화면·메모를 그대로 두고,
// 사용자가 바꾸기로 한 뒤에야 "바꾸는 중"(svc 끔·메모 가림)으로 표시해요. 취소하면 고치던 글이 남아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('App: 묻기(switchAccountAsk)를 먼저, 바꾸기로 한 뒤에만 setSwitchingAccount(true)', () => {
  const app = read('src/App.jsx');
  const fn = app.slice(app.indexOf('async function switchAccount(id) {'), app.indexOf('async function logout()'));
  const ask = fn.indexOf('await window.room.switchAccountAsk(id)');
  const mark = fn.indexOf('setSwitchingAccount(true)');
  const go = fn.indexOf('await window.room.switchAccount(id, { asked: true })');
  assert.ok(ask > 0 && mark > ask && go > mark, '묻기 → 표시 → 바꾸기 차례');
  assert.match(fn, /if \(!go\) return;\n\s+setSwitchingAccount\(true\);/);
  // svc 는 바꾸는 중에만 꺼져요(묻는 동안은 그대로)
  assert.match(app, /useServiceBots\(config\.windowRoomId \|\| switchingAccount \? null : user, config\.serverUrl, sessionGen, /);
});

test('메인: account:switchAsk 는 일하는 중일 때만 묻고, asked 로 부른 account:switch 는 다시 묻지 않아요', () => {
  const main = read('electron/main.mjs');
  const askFn = main.slice(main.indexOf("handle('account:switchAsk'"), main.indexOf("handle('account:switch', "));
  assert.match(askFn, /if \(!orchestrator\.busyRooms\(\)\.length\) return true;/);
  assert.match(askFn, /return !!\(await confirmBox\(\{ message: switchAsk\(\) \}\)\)\.ok;/);
  const sw = main.slice(main.indexOf("handle('account:switch', "), main.indexOf("handle('account:remove'"));
  assert.match(sw, /const asked = opts\?\.asked === true;/);
  assert.match(sw, /if \(!asked && orchestrator\.busyRooms\(\)\.length\) \{/);
  const pre = read('electron/preload.cjs');
  assert.match(pre, /switchAccountAsk: \(id\) => call\('account:switchAsk', id\),/);
  assert.match(pre, /switchAccount: \(id, opts\) => call\('account:switch', id, opts\),/);
});
