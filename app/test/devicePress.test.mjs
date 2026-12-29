// 새 기기 로그인의 승인으로 셀 입력(electron/devicePress.mjs): 주 창에서 물음이 뜬 뒤 마우스로 누르거나 Enter·Space 를 누른 것만 세요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAskAgain, isPress, mayApprove } from '../electron/devicePress.mjs';

test('마우스 왼쪽 누름과 Enter·Space 만 누름이에요. 다른 글쇠·떼기·되풀이·움직임은 아니에요', () => {
  for (const input of [{ type: 'mouseDown', button: 'left' }, { type: 'mouseDown' }, { type: 'rawKeyDown', key: 'Enter' }, { type: 'keyDown', key: ' ' }]) assert.equal(isPress(input), true, JSON.stringify(input));
  for (const input of [undefined, { type: 'mouseDown', button: 'right' }, { type: 'mouseUp', button: 'left' }, { type: 'mouseMove' }, { type: 'rawKeyDown', key: 'Tab' }, { type: 'keyDown', key: 'a' }, { type: 'rawKeyDown', key: 'Control' },
    { type: 'keyUp', key: 'Enter' }, { type: 'char', key: 'Enter' }, { type: 'rawKeyDown', key: 'Enter', isAutoRepeat: true }]) assert.equal(isPress(input), false, JSON.stringify(input));
});

test('물음이 뜬 뒤에 누른 것만 승인이에요. 화면 읽기 프로그램의 누름은 입력으로 남지 않아 메인이 macOS 창으로 다시 물어요', async () => {
  const asked = [];
  const askAgain = (yes) => async () => { asked.push(yes); return yes; };
  const may = (o) => mayApprove({ pressedAt: 0, shownAt: 1000, now: 3000, windowMs: 4000, reader: false, askAgain: askAgain(true), ...o });
  assert.equal(await may({ pressedAt: 2000 }), 'yes');
  assert.equal(await may({ pressedAt: 1000 }), 'no', '뜨기 전에 누름');
  assert.equal(await may({ pressedAt: 1500, now: 9000 }), 'no', '오래된 누름');
  assert.equal(await may({}), 'no');
  assert.deepEqual(asked, [], '화면 읽기를 쓰지 않으면 다시 묻지 않아요');
  assert.equal(await may({ reader: true }), 'yes');
  assert.equal(await may({ reader: true, askAgain: askAgain(false) }), 'cancel');
  assert.deepEqual(asked, [true, false]);
  for (const reader of [true, false]) assert.equal(await may({ pressedAt: 2000, reader, restUntil: 60e3 }), 'cancel', '쉬는 동안에는 진짜 누름이 있어도 받지 않아요');
  assert.deepEqual(asked, [true, false], '쉬는 동안에는 창도 띄우지 않아요');
});

test('화면 읽기용 macOS 창은 한 번에 하나만 뜨고, 취소하면 그 물음도 닫혀 되풀이해 뜨지 않아요', async () => {
  let ask = { id: 1, requestId: 'a', state: 'ask' }; const shown = []; let answer;
  const again = createAskAgain({ current: () => ask, close: (id) => { if (ask?.id === id) ask = null; }, show: (a) => { shown.push(a.id); return new Promise((r) => { answer = r; }); } });
  const first = again();
  assert.equal(await again(), false, '떠 있는 동안 또 부탁해도 하나뿐이에요');
  answer(false);
  assert.equal(await first, false);
  assert.equal(ask, null);
  assert.equal(await again(), false);
  assert.deepEqual(shown, [1]);
  ask = { id: 2, state: 'ask' };
  const yes = again(); answer(true);
  assert.equal(await yes, true);
  const late = again(); ask = { id: 2, state: 'partial' }; answer(true);
  assert.equal(await late, false, '그사이 물음이 바뀌었으면 승인이 아니에요');
  assert.equal(ask.state, 'partial', '바뀐 물음은 그대로 남아요');
});

test('같은 요청을 다시 열어 연달아 두 번 취소하면 1분 동안은 macOS 창을 띄우지 않고 물음은 그대로 둬요. 다른 요청은 바로 물어요', async () => {
  let ask = null; let at = 1e6; let opened = 0; const shown = []; let yes = false;
  const again = createAskAgain({ current: () => ask, close: () => { ask = null; }, show: async (a) => { shown.push(a.requestId); return yes; }, clock: () => at });
  const press = async (requestId) => { ask = { id: (opened += 1), requestId, state: 'ask' }; return again(); }; // 띠나 설정에서 다시 연 것(물음의 번호는 새로 생겨요)
  assert.deepEqual([await press('a'), await press('a'), await press('a')], [false, false, false]);
  assert.deepEqual(shown, ['a', 'a'], '세 번째는 뜨지 않아요');
  assert.equal(ask?.requestId, 'a', '말없이 닫지 않아요');
  assert.equal(again.restUntil('a'), 1e6 + 60e3, '그때까지 승인 단추를 꺼 둬요');
  assert.equal(again.restUntil('b'), 0);
  await press('b');
  assert.deepEqual(shown, ['a', 'a', 'b']);
  await press('b');
  at += 59e3;
  await press('b');
  assert.equal(shown.length, 4);
  at += 2e3; yes = true;
  assert.equal(again.restUntil('b'), 0);
  assert.equal(await press('b'), true, '1분이 지나면 다시 물어요');
});

test('메인은 이 누름을 새 기기 물음에만 쓰고, 다른 승인은 그대로예요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(isPress\(input\)\) devicePress\.set\(contents, Date\.now\(\)\);/);
  assert.match(main, /reader: app\.isAccessibilitySupportEnabled\(\)/);
  assert.equal((main.match(/devicePress\.get\(/g) || []).length, 1);
  assert.match(main, /restUntil: \(requestId\) => askDeviceAgain\.restUntil\(requestId\)/);
  assert.match(main, /mayApprove\(\{[^}]*restUntil: askDeviceAgain\.restUntil\(deviceAsk\.ask\?\.requestId\)/);
  assert.match(main, /handle\('approval:respond', [\s\S]{0,900}const pressed = Date\.now\(\) - \(windowInput\.get\(e\.sender\) \|\| 0\) <= INPUT_WINDOW_MS;/);
});
