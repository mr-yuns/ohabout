// 계정 바꾸기 확인(fix-review): 일하는 중이라 묻는 창이 떠 있는 동안은 서비스 봇 화면·메모를 그대로 두고,
// 사용자가 바꾸기로 한 뒤에야 "바꾸는 중"(svc 끔·메모 가림)으로 표시해요. 취소하면 고치던 글이 남아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('App: 묻기(switchAccountAsk)를 먼저, 바꾸기로 한 뒤에만 setSwitchingAccount(true)', () => {
  const app = read('src/App.jsx');
  const fn = app.slice(app.indexOf('async function switchAccount(id'), app.indexOf('async function logout()'));
  const ask = fn.indexOf('await window.room.switchAccountAsk(id)');
  const mark = fn.indexOf('setSwitchingAccount(true)');
  const go = fn.indexOf('await window.room.switchAccount(id, { asked: true');
  assert.ok(ask > 0 && mark > ask && go > mark, '묻기 → 표시 → 바꾸기 차례');
  assert.match(fn, /if \(!go\) return;\n\s+switchingRef\.current = true;\n\s+connectedRef\.current = false;\n\s+setSwitchingAccount\(true\);/, '표시를 그리기 전에 먼저 막아, 앞 계정의 글이 새 계정으로 가지 않게');
  assert.match(fn, /finally \{ switchingRef\.current = false; setSwitchingAccount\(false\); if \(!moved\) \{ sendLine\.release\(\); void shared\.release\(\); \} \}/);
  // svc 는 바꾸는 중에만 꺼져요(묻는 동안은 그대로)
  assert.match(app, /useServiceBots\(config\.windowRoomId \|\| switchingAccount \? null : user, config\.serverUrl, sessionGen, /);
});

test('메인: account:switchAsk 는 일하는 중이거나 남길 수 없는 요청이 있을 때만 묻고, asked 로 부른 account:switch 는 다시 묻지 않아요', async () => {
  const main = read('electron/main.mjs');
  const askFn = main.slice(main.indexOf("handle('account:switchAsk'"), main.indexOf("handle('account:switch', "));
  let ask = null, work = null, answer = false;
  const asked = [];
  new Function('handle', 'accountList', 'activeAccountId', 'leavingWork', 'confirmBox', 'switchAsk', askFn)((_name, fn) => { ask = fn; }, () => [{ id: 'a' }, { id: 'b' }], () => 'a',
    async () => work, async (x) => { asked.push(x); return { ok: answer }; }, (_id, x) => x);
  const idle = { n: 0, unsure: false, held: false, lost: false };
  for (const x of [idle, { ...idle, held: true }]) { work = x; assert.equal(await ask('b'), true); } // 보류된 요청은 그 계정에 남아 다시 돌아오면 입력칸에
  assert.equal(asked.length, 0);
  for (const x of [{ ...idle, n: 1 }, { ...idle, unsure: true }, { ...idle, held: true, lost: true }]) {
    work = x;
    for (answer of [false, true]) assert.equal(await ask('b'), answer);
  }
  assert.equal(asked.length, 6);
  assert.equal(await ask('a'), true, '지금 계정이면 묻지 않음');
  assert.equal(asked.length, 6);
  const sw = main.slice(main.indexOf("handle('account:switch', "), main.indexOf("handle('account:remove'"));
  assert.match(sw, /const asked = opts\?\.asked === true;/);
  assert.match(sw, /if \(!asked\) \{\n    const work = await leavingWork\(\);\n    if \(\(work\.n \|\| work\.unsure \|\| work\.lost\) && !\(await confirmBox\(switchAsk\(id, work\)\)\)\.ok\) return \{ status: 'cancelled' \};/);
  const pre = read('electron/preload.cjs');
  assert.match(pre, /switchAccountAsk: \(id\) => call\('account:switchAsk', id\),/);
  assert.match(pre, /switchAccount: \(id, opts\) => call\('account:switch', id, opts\),/);
});
