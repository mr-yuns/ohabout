// [에이전트 작업 가져오기] 창과 다시 켠 뒤의 작업 탭: 목록을 늦게 읽는 동안에도 누르려던 작업만 옮기고, 읽지 못한 것과 없는 것을 가르고, 탭은 아는 이름으로 보여요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { loadMac, mac } from './support/macScreen.mjs';

globalThis.React = React; // TerminalWorkspace 는 React 를 따로 불러오지 않아요(앱은 빌드가 넣어 줌)
const mods = await loadMac({ Picker: 'src/components/WorkspacePanel.jsx#HomeSessionPicker', Workspace: 'src/components/TerminalWorkspace.jsx', TerminalContext: 'src/components/TerminalWorkspace.jsx#TerminalContext', SessionDesk: 'src/components/SessionDesk.jsx', sessionDesk: 'src/lib/sessionDesk.js#sessionDesk', initialDesk: 'src/lib/sessionDesk.js#initialDesk' });
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const row = (key, at) => ({ key, name: `작업 ${key}`, cwd: '/w/shop', at, why: '' });

/** 가져오기 창 하나. lists: 플랫폼 → 지금 메인이 줄 답(함수) */
async function picker(t, lists) {
  const moved = [], heard = {};
  const v = await mac(t, mods, { room: {
    aiHomeSessions: (_room, ai, cached) => lists[ai](cached), onSoloList: (fn) => { heard.list = fn; return () => {}; },
    aiAdoptSession: async (_room, ai, key) => { moved.push(`${ai} ${key}`); return {}; },
  } });
  await v.open(mods.Picker, { roomId: 3, ai: 'claude', ais: ['claude', 'codex'], onClose() {}, onDone() {}, onToast() {} });
  return { ...v, moved, names: () => v.all('.adopt-name').map((x) => x.textContent), change: () => v.run(async () => { heard.list({ cached: true }); await wait(350); }) };
}

test('늦게 읽은 작업이 위에 끼어든 직후의 누름은 받지 않고, 잠깐 뒤에는 받아요', async (t) => {
  let late;
  const codex = [row('x1', 9)];
  const v = await picker(t, { claude: async () => [row('c1', 5), row('c2', 4)], codex: () => (late ? Promise.resolve(codex) : new Promise((ok) => { late = ok; })) });
  assert.deepEqual(v.names(), ['작업 c1', '작업 c2'], '먼저 읽은 플랫폼부터');
  await v.run(() => late(codex));
  assert.deepEqual(v.names(), ['작업 x1', '작업 c1', '작업 c2'], '차례는 최근순 그대로');
  await v.press(/작업 x1/);
  assert.deepEqual(v.moved, [], '맨 위를 누르려던 손에 끼어든 작업');
  await wait(450);
  await v.press(/작업 c1/);
  assert.deepEqual(v.moved, ['claude c1']);
  codex.unshift(row('x2', 10)); // 창을 연 동안 다시 읽어 줄이 옮겨짐
  await v.change();
  assert.deepEqual(v.names()[0], '작업 x2');
  await v.press(/작업 x2/);
  assert.deepEqual(v.moved, ['claude c1']);
  await wait(450);
  await v.change(); // 바뀐 것이 없으면 막지 않음
  await v.press(/작업 x2/);
  assert.deepEqual(v.moved, ['claude c1', 'codex x2']);
});

test('받지 않은 누름에는 줄을 잠깐 흐리게 하고, 누르지 않으면 줄이 아무리 옮겨져도 흐려지지 않아요', async (t) => {
  let n = 9;
  const codex = [row('x1', 9)];
  const v = await picker(t, { claude: async () => [row('c1', 5)], codex: async () => [...codex] });
  await wait(450);
  const dim = () => v.all('.adopt-list')[0].className.includes('held');
  const looks = [];
  for (let i = 0; i < 4; i++) { codex.unshift(row(`y${i}`, n += 1)); await v.change(); looks.push(dim()); }
  assert.deepEqual(looks, [false, false, false, false]);
  await v.press(/작업 c1/);
  assert.deepEqual([v.moved, dim()], [[], true]);
  await v.run(() => wait(450));
  assert.equal(dim(), false);
  await v.press(/작업 c1/);
  assert.deepEqual(v.moved, ['claude c1']);
});

test('보고 있는 칸의 누를 수 있는 줄이 옮겨졌을 때만 막아요: 다른 플랫폼·찾는 말에 맞지 않는 줄·이어 갈 수 없는 줄은 세지 않고, 칸을 바꾼 직후에도 눌려요', async (t) => {
  const claude = [row('c1', 5), row('c2', 4)], codex = [row('x1', 9)];
  const v = await picker(t, { claude: async () => [...claude], codex: async () => [...codex] });
  await wait(450);
  const chip = (name) => v.on(v.all('.solo-chip').find((x) => x.textContent.includes(name)), 'onClick');
  await chip('Claude');
  codex.unshift(row('x2', 10));
  await v.change();
  await v.press(/작업 c1/);
  assert.deepEqual(v.moved, ['claude c1'], '보이지 않는 Codex 에 새 줄');
  claude.push({ ...row('c3', 8), why: '일하는 중이에요.' });
  await v.change();
  await v.press(/작업 c2/);
  assert.deepEqual(v.moved, ['claude c1', 'claude c2'], '아래 묶음의 줄');
  claude.unshift(row('c4', 11));
  await v.change();
  await v.press(/작업 c1/);
  assert.equal(v.moved.length, 2, '보이는 줄이 옮겨짐');
  await chip('Codex');
  await v.press(/작업 x2/);
  assert.deepEqual(v.moved.at(-1), 'codex x2', '내가 바꾼 칸');
});

test('글쇠로 고르던 줄이 "일하는 중" 묶음으로 옮겨져도 초점은 그 작업을 따라가고, 눌러도 옮기지 않아요', async (t) => {
  const claude = [row('c1', 5), row('c2', 4)];
  const v = await picker(t, { claude: async () => claude.map((r) => ({ ...r })), codex: async () => [] });
  const button = (name) => v.all('.adopt-row').find((x) => x.textContent.includes(name));
  const focused = () => v.doc.activeElement;
  await wait(450);
  await v.run(() => button('c1').focus());
  await v.on(button('c1'), 'onFocus');
  claude[0].why = '일하는 중이에요.';
  await v.change();
  assert.equal(button('c1').getAttribute('aria-disabled'), 'true');
  assert.equal(focused(), button('c1'));
  await v.press(/작업 c1/);
  assert.deepEqual(v.moved, []);
  claude[0].why = '';
  await v.change();
  assert.equal(focused(), button('c1'), '다시 이어 갈 수 있게 되어도');
});

test('처음 보인 줄과 내가 찾아 거른 줄은 바로 눌려요', async (t) => {
  const v = await picker(t, { claude: async () => [row('c1', 5), row('c2', 4)], codex: async () => [] });
  await wait(450);
  await v.type('.adopt-search input', 'c2');
  await v.press(/작업 c2/);
  assert.deepEqual(v.moved, ['claude c2']);
});

test('읽지 못한 플랫폼은 실패로 보이고, 뒤에서 다시 읽히면 실패가 사라져요', async (t) => {
  let bad = true;
  const v = await picker(t, { claude: async () => [], codex: async () => { if (bad) throw new Error('목록을 읽지 못했어요.'); return [row('x1', 9)]; } });
  assert.ok(v.text().includes('불러오지 못했어요'), v.text());
  assert.ok(!/이어 갈 .*없어요/.test(v.text()), v.text());
  bad = false;
  await v.change();
  assert.deepEqual(v.names(), ['작업 x1']);
  assert.ok(!v.text().includes('불러오지 못했어요'), v.text());
});

test('앱을 다시 켜면 목록을 읽기 전에도 작업 탭이 저장해 둔 이름으로 보여요', async (t) => {
  const A = 'solo:claude:new-11111111-1111-4111-8111-111111111111', B = 'solo:codex:22222222-2222-4222-8222-222222222222';
  const asked = [], seen = {};
  const v = await mac(t, mods, { room: { soloNames: async (keys) => { asked.push(keys); return { [A]: '결제 오류 고치기', [B]: '' }; } } });
  const Desk = () => React.createElement(mods.SessionDesk, { rows: seen.rows || [], activity: new Map(), agents: ['claude'], listOpen: true, onShowList() {}, onNewChat() {}, onNewTerminal() {}, renderChat: () => null });
  const nothing = () => {};
  const App = () => {
    const [state, dispatch] = React.useReducer(mods.sessionDesk, null, () => ({ ...mods.initialDesk(), tabs: [A, B].map((id) => ({ id, kind: 'chat' })), panes: [A] }));
    [, seen.draw] = React.useState(0);
    return React.createElement(mods.Workspace, { state, dispatch, visible: true, onHome: nothing, onToast: nothing, onNextRequest: nothing, onNextUnread: nothing }, React.createElement(Desk));
  };
  await v.open(App, {});
  const tabs = () => v.all('[role="tab"]').map((x) => x.textContent.trim());
  assert.deepEqual(asked[0], [A, B]);
  assert.ok(tabs()[0].includes('결제 오류 고치기'), tabs().join(' | '));
  assert.ok(!tabs()[0].includes('Claude Code'));
  seen.rows = [{ key: A, ai: 'claude', id: '1', name: 'Claude 가 지은 제목', at: 2 }, { key: B, ai: 'codex', id: '2', name: '배포 점검', at: 1 }];
  await v.run(() => seen.draw(1));
  assert.ok(tabs()[0].includes('Claude 가 지은 제목') && tabs()[1].includes('배포 점검'), '목록을 읽으면 목록의 이름');
});
