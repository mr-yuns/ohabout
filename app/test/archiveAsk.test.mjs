// 하던 일이 멈추는 보관은 플랫폼과 상관없이 먼저 물어요: 일하는 중 · 답이 끝난 뒤에도 도는 명령 · 뒤에서 도는 보조 에이전트.
// Mac 홈을 그려 줄 메뉴의 [보관]을 실제로 눌러 봐요(폰은 mobile/test/archive-ask.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { loadMac, mac } from './support/macScreen.mjs';

globalThis.React = React; // 묶을 때 React 를 따로 들이지 않는 파일(TerminalWorkspace)
const mods = await loadMac({ Home: 'src/components/Home.jsx', Desk: 'src/components/TerminalWorkspace.jsx', useSessionDesk: 'src/lib/useSessionDesk.js#useSessionDesk' });
const row = (n, over = {}) => ({ key: `solo:codex:c${n}`, id: `c${n}`, ai: 'codex', name: `일 ${n}`, title: `일 ${n}`, cwd: '/work/shop', at: Date.now() - n * 1000, ...over });

async function home(t, rows) {
  const sent = [];
  const room = {
    soloList: async () => ({ rows, errors: {}, folders: [], folderCounts: {}, home: '/home', partial: false }),
    checkAi: async () => ({ claude: { available: true }, codex: { available: true } }),
    soloManageState: async () => null, soloScopeRepeats: async () => 0,
    soloManageScope: async (action, scope) => { sent.push([action, scope]); return { action, total: 3, done: 3, ok: 3, keys: [], skipped: {}, failed: 0 }; },
    soloManage: async (action, keys) => { sent.push([action, keys]); return { action, total: keys.length, done: keys.length, ok: keys.length, keys, skipped: {}, failed: 0 }; },
  };
  const v = await mac(t, mods, { room });
  const App = (props) => {
    const [state, dispatch] = mods.useSessionDesk('desk');
    return v.h(mods.Desk, { state, dispatch, scope: null, visible: true, onHome() {}, onToast() {} }, v.h(mods.Home, props));
  };
  await v.open(App, { active: true, activity: {}, draftKeyOf: (k) => k, onSel() {}, onToast() {}, onOpenAi() {}, onSettings() {} });
  await v.settle();
  const line = (name) => v.all('[data-vid]').find((x) => x.textContent.includes(name));
  const archive = async (name) => {
    const el = line(name);
    assert.ok(el, `줄 없음: ${name} · ${v.text()}`);
    const at = [el, ...el.querySelectorAll('div'), ...el.querySelectorAll('button')].find((x) => v.propsOf(x).onContextMenu);
    await v.on(at, 'onContextMenu', { clientX: 1, clientY: 1 });
    await v.press('보관');
  };
  const answer = () => v.press(/^보관⌘/); // 확인 창의 [보관]
  return { ...v, sent, line, archive, answer };
}

for (const [what, over, ASK] of [
  ['일하는 중인 답이', { busy: true }, /하던 일이 멈춰요\./],
  ['답이 끝난 뒤에도 도는 Codex 명령이', { commands: true, bgTasks: 2 }, /백그라운드 작업 2개가 멈춰요\./],
  ['몇 개인지 모르는 Codex 명령이', { commands: true }, /백그라운드 작업이나 되풀이가 멈출 수 있어요\./],
  ['뒤에서 도는 보조 에이전트가', { bgTasks: 1 }, /백그라운드 작업 1개가 멈춰요\./],
  ['Claude 의 백그라운드 작업이', { ai: 'claude', key: 'solo:claude:c1', busy: true, bgOnly: true, bgTasks: 1 }, /백그라운드 작업 1개가 멈춰요\./],
]) {
  test(`[보관]: ${what} 있으면 묻고, 답한 뒤에만 보관해요`, async (t) => {
    const v = await home(t, [row(1, over)]);
    await v.archive('일 1');
    assert.deepEqual(v.sent, []);
    assert.match(v.text(), ASK);
    assert.equal(/하던 일/.test(v.text()), !!over.busy && !over.bgOnly, '답이 끝났으면 하던 일이 있다고 하지 않음');
    await v.answer();
    assert.deepEqual(v.sent.map(([action, keys]) => [action, keys.length]), [['archive', 1]]);
  });
}

test('[보관]: 멈출 일이 없으면 묻지 않고 바로 보관해요', async (t) => {
  const v = await home(t, [row(1)]);
  await v.archive('일 1');
  assert.deepEqual(v.sent, [['archive', ['solo:codex:c1']]]);
});

test('여럿을 골라 [보관]해도 같은 셈으로, 멈추는 것의 수를 말해요', async (t) => {
  const v = await home(t, [row(1, { commands: true, bgTasks: 1 }), row(2, { bgTasks: 2 }), row(3)]);
  const more = v.line('일 1').querySelectorAll('div').find((x) => v.propsOf(x).onContextMenu);
  await v.on(more, 'onContextMenu', { clientX: 1, clientY: 1 });
  await v.press('선택');
  for (const name of ['일 2', '일 3']) await v.on(v.line(name).querySelectorAll('button').find((x) => x.getAttribute('role') === 'checkbox'), 'onClick');
  await v.on(v.all('.pick-actions')[0].querySelectorAll('button')[0], 'onClick');
  await v.settle();
  assert.deepEqual(v.sent, []);
  assert.match(v.text(), /작업 3개를 보관할까요/);
  assert.match(v.text(), /백그라운드 작업 3개가 멈춰요/);
  await v.answer();
  assert.deepEqual(v.sent.map(([action]) => action), ['archive']);
});
