// 작업 정리(보관·삭제)의 화면 배선: 되돌리기, Delete 키, 확인 전 진행 줄(전체 QA MA5a-05·10·19)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource } from './koSource.mjs';
import React, { act } from 'react';
import { mountMini } from './support/miniDom.mjs';
import { loadMac, mac } from './support/macScreen.mjs';
import { manageResult } from '../src/lib/soloList.js';
import { useManagedTabs, useSessionDesk } from '../src/lib/useSessionDesk.js';

const read = (path) => readKoSource(new URL(path, import.meta.url), 'utf8');

test('보관은 묻지 않고 하므로 알림에서 되돌림: Mac 은 처리한 번호 모두, 폰은 되돌리기를 받는 Mac 일 때만', () => {
  const home = read('../src/components/Home.jsx');
  const run = home.slice(home.indexOf('async function run(action, list'), home.indexOf('const stopJob') > 0 ? home.indexOf('const stopJob') : undefined);
  assert.match(run, /const keys = action === 'archive' && Array\.isArray\(res\?\.keys\)/);
  assert.match(run, /if \(owner !== memo\) return;/, '그사이 계정이 바뀌었으면 하지 않음');
  assert.match(run, /const left = undoResult\(await window\.room\.soloManage\('unarchive', keys, undefined, idsOf\(list\), true\)\); if \(left\) onToast\(left\.text/, '건너뛴 것도 까닭을 알림');
  const phone = read('../../mobile/src/ui/RowActions.jsx');
  assert.match(phone, /res\?\.undo && res\.ok > 0 \? \(\) => \{ remote\.solo\.manage\('unarchive', row\.key, false, 0, true\)/);
  assert.match(phone, /const left = undoResult\(back\); if \(left\) say\(left\.text/);
  const skipped = (why) => manageResult({ action: 'unarchive', total: 1, done: 1, ok: 0, skipped: { [why]: 1 }, failed: 0 }).text;
  for (const why of ['busy', 'unavailable', 'elsewhere']) assert.match(skipped(why), /보관 해제하지 못했어요\.$/, why);
});

test('작업을 보관하면 그 탭도 닫고 옆 탭으로: 홈·폰 어디서 보관해도 메인이 끝 알림으로 알려 준 작업만, 보관 해제·진행 알림은 닫지 않음', async (t) => {
  const hear = new Set();
  let desk, dispatch;
  const mini = await mountMini(t, act);
  window.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  window.room = { onSoloManage: (fn) => { hear.add(fn); return () => hear.delete(fn); } };
  const send = (p) => act(async () => { for (const fn of hear) fn(p); });
  const Probe = () => { [desk, dispatch] = useSessionDesk('desk'); useManagedTabs(dispatch); return null; };
  await mini.render(React.createElement(Probe));
  await act(async () => { for (const id of ['solo:1', 'solo:2', 'solo:3']) dispatch({ type: 'open', tab: { id, kind: 'chat' } }); });
  await act(async () => dispatch({ type: 'select', id: 'solo:2' }));
  await send({ action: 'archive', done: 1, total: 1, stopping: false });
  await send({ end: true });
  assert.equal(desk.tabs.length, 3, '진행·아무것도 치우지 않은 끝 알림에는 그대로');
  await send({ end: true, closed: ['solo:2', 'solo:9'] });
  assert.deepEqual(desk.tabs.map((x) => x.id), ['solo:1', 'solo:3']);
  assert.deepEqual(desk.panes, ['solo:3'], '보던 탭이면 옆 탭으로');
  await send({ end: true, closed: ['solo:1'] });
  assert.deepEqual(desk.panes, ['solo:3'], '보고 있지 않던 탭을 닫아도 보던 것은 그대로');
  // 메인: 보관·삭제로 실제 치운 작업만 알림. 화면: 앱이 떠 있는 동안 늘 듣는 곳에서
  const main = read('../electron/main.mjs');
  const run = main.slice(main.indexOf('async function runManage(job')).split('\nhandle(')[0];
  assert.match(run, /if \(out\?\.keys\?\.length\) moved = out\.action === 'unarchive' \? \{ back: out\.keys, undo \} : \{ closed: out\.keys, gone: out\.action === 'delete' \};/);
  assert.match(run, /send\('solo:manage', \{ end: true, \.\.\.moved \}\)/);
  assert.match(read('../src/App.jsx'), /useManagedTabs\(dispatchDesk\)/);
});

test('삭제는 확인 창에 답하기 전에 "삭제하는 중"을 보이지 않음', () => {
  const home = read('../src/components/Home.jsx');
  assert.match(home, /if \(action !== 'delete'\) setJob\(\{ action, done: 0/);
});

test('에이전트 하나의 연결을 끊으면 비운 기억을 읽지 않고 목록을 다시 읽음(다른 에이전트의 작업이 사라져 보이지 않게, MA5a-27)', () => {
  const main = read('../electron/main.mjs');
  const h = main.slice(main.indexOf("handle('ai:disconnectLocal'")).split('\nhandle(')[0];
  assert.match(h, /source\?\.reset\(\)/);
  assert.match(h, /emit\('soloList', \{ cached: false \}\)/);
});

test('작업 줄에서 Delete·⌘⌫ 는 메뉴의 삭제와 같은 길(확인 창)', () => {
  const home = read('../src/components/Home.jsx');
  assert.match(home, /kind === 'row' && \(e\.key === 'Delete' \|\| \(e\.key === 'Backspace' && e\.metaKey\)\)/);
  assert.match(home, /if \(picking\) pickAction\('delete'\); else act\('delete', row\);/);
});

test('승인·질문·입력 요청에 싣는 작업 이름은 목록과 같은 이름(처음 보낸 글이 아님), 채널은 받은 이름 그대로', () => {
  const main = read('../electron/main.mjs');
  const line = main.match(/^const askTitleOf = (.+);$/m)?.[1];
  assert.ok(line, 'askTitleOf');
  const make = (name) => new Function('stripBidi', 'isSolo', 'soloSessionTitle', `return ${line}`)((x) => String(x), (id) => typeof id === 'string', () => name);
  assert.equal(make('메모 태그 기능')({ roomId: 'claude:1', roomTitle: '에이전트 · 메모에 태그를 붙이는' }), '메모 태그 기능');
  assert.equal(make('')({ roomId: 'claude:1', roomTitle: '에이전트 · 새 작업' }), '에이전트 · 새 작업', '이름을 아직 모르면 받은 이름');
  assert.equal(make('메모 태그 기능')({ roomId: 3, roomTitle: '배포' }), '배포');
  assert.equal((main.match(/roomTitle: askTitleOf\(req\)/g) || []).length, 3, '승인·질문·입력 셋 모두');
});

/** 책상 하나와 메인의 끝 알림. order: 탭 차례, seen: 칸마다 보이는 탭과 초점 */
async function deskWith(t, ids = ['solo:claude:task-0001', 'solo:claude:task-0002', 'solo:claude:task-0003']) {
  const hear = new Set(), at = {};
  const mini = await mountMini(t, act);
  window.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  window.room = { onSoloManage: (fn) => { hear.add(fn); return () => hear.delete(fn); } };
  const Probe = () => { [at.desk, at.dispatch, at.last] = useSessionDesk('desk'); useManagedTabs(at.dispatch); return null; };
  await mini.render(React.createElement(Probe));
  const act1 = (...list) => act(async () => { for (const a of list) at.dispatch(a); });
  await act1(...ids.map((id) => ({ type: 'open', tab: { id, kind: 'chat' } })));
  return { do: act1, say: (p) => act(async () => { for (const fn of hear) fn({ end: true, ...p }); }), order: () => at.desk.tabs.map((x) => x.id), seen: () => [at.desk.panes, at.desk.activePane], last: () => at.last?.at(-1)?.tab.id ?? null, closed: () => at.last };
}
const open = (id) => ({ type: 'open', tab: { id, kind: 'chat' } });

test('보관을 [되돌리기]하면 닫힌 탭을 제자리에 다시 엶: 보던 탭이면 다시 보이고, 그사이 다른 것을 열었으면 보던 것은 그대로', async (t) => {
  await t.test('보던 탭', async (t) => {
    const d = await deskWith(t); await d.do({ type: 'select', id: 'solo:claude:task-0002' });
    await d.say({ closed: ['solo:claude:task-0002'], gone: false });
    assert.deepEqual([d.order(), d.seen()], [['solo:claude:task-0001', 'solo:claude:task-0003'], [['solo:claude:task-0003'], 0]]);
    await d.say({ back: ['solo:claude:task-0002'], undo: true });
    assert.deepEqual([d.order(), d.seen()], [['solo:claude:task-0001', 'solo:claude:task-0002', 'solo:claude:task-0003'], [['solo:claude:task-0002'], 0]]);
    await d.say({ back: ['solo:claude:task-0002'], undo: true });
    assert.equal(d.order().length, 3, '한 번만');
  });
  await t.test('뒤에 있던 탭', async (t) => {
    const d = await deskWith(t);
    await d.say({ closed: ['solo:claude:task-0001'] }); await d.say({ back: ['solo:claude:task-0001'], undo: true });
    assert.deepEqual([d.order(), d.seen()], [['solo:claude:task-0001', 'solo:claude:task-0002', 'solo:claude:task-0003'], [['solo:claude:task-0003'], 0]]);
  });
  for (const [name, move] of [['그사이 다른 작업을 엶', open('solo:claude:task-0009')], ['그사이 다른 탭으로 감', { type: 'select', id: 'solo:claude:task-0001' }]]) await t.test(name, async (t) => {
    const d = await deskWith(t); await d.do({ type: 'select', id: 'solo:claude:task-0002' });
    await d.say({ closed: ['solo:claude:task-0002'] }); await d.do(move);
    const seen = d.seen(); await d.say({ back: ['solo:claude:task-0002'], undo: true });
    assert.deepEqual([d.order().slice(0, 3), d.seen()], [['solo:claude:task-0001', 'solo:claude:task-0002', 'solo:claude:task-0003'], seen]);
  });
  await t.test('나눠 보던 칸(초점이 없던 칸)도 그 칸으로, 초점은 그대로', async (t) => {
    const d = await deskWith(t, ['solo:claude:task-0001', 'solo:claude:task-0002']);
    await d.do({ type: 'split', direction: 'columns' }, { type: 'focus', pane: 0 });
    const seen = d.seen(), other = seen[0][1];
    await d.say({ closed: [other] }); assert.equal(d.seen()[0].length, 1);
    await d.say({ back: [other], undo: true });
    assert.deepEqual(d.seen(), seen);
  });
  const ids = ['solo:claude:task-0001', 'solo:claude:task-0002', 'solo:claude:task-0003', 'solo:claude:task-0004'];
  await t.test('여럿을 한꺼번에: 모두 제자리에, 보던 것은 다시 보임', async (t) => {
    const all = await deskWith(t, ids); await all.do({ type: 'select', id: 'solo:claude:task-0002' });
    await all.say({ closed: ids }); assert.deepEqual(all.order(), []);
    await all.say({ back: ids, undo: true });
    assert.deepEqual([all.order(), all.seen()], [ids, [['solo:claude:task-0002'], 0]]);
  });
  await t.test('여럿을 보관하고 하나를 목록에서 해제한 뒤에도, 나머지는 [되돌리기]로 제자리에 돌아옴', async (t) => {
    const d = await deskWith(t, ids);
    await d.say({ closed: ids.slice(0, 3) }); await d.say({ back: [ids[1]], undo: false });
    assert.deepEqual(d.order(), [ids[3]], '목록에서 해제한 것은 탭을 열지 않음');
    await d.say({ back: ids.slice(0, 3), undo: true });
    assert.deepEqual(d.order(), [ids[0], ids[2], ids[3]]);
  });
  await t.test('여럿 가운데 건너뛴 것은 열지 않음', async (t) => {
    const some = await deskWith(t, ids); await some.do({ type: 'select', id: 'solo:claude:task-0002' });
    await some.say({ closed: ['solo:claude:task-0002', 'solo:claude:task-0003'] }); await some.say({ back: ['solo:claude:task-0002'], undo: true });
    assert.deepEqual([some.order(), some.seen()], [['solo:claude:task-0001', 'solo:claude:task-0002', 'solo:claude:task-0004'], [['solo:claude:task-0002'], 0]]);
  });
});

test('삭제한 작업의 탭·목록에서 보관을 해제한 작업의 탭은 다시 열지 않음. ⌘⇧T 로는 보관하며 닫힌 탭도 사람이 닫은 탭과 같음', async (t) => {
  const d = await deskWith(t);
  await d.say({ closed: ['solo:claude:task-0001'], gone: true });
  assert.equal(d.last(), null, '삭제한 것은 ⌘⇧T 로도 돌아오지 않음');
  await d.say({ back: ['solo:claude:task-0001'], undo: true });
  assert.deepEqual(d.order(), ['solo:claude:task-0002', 'solo:claude:task-0003']);
  await d.say({ closed: ['solo:claude:task-0002'], gone: false });
  assert.equal(d.last(), 'solo:claude:task-0002', '⌘⇧T 가 여는 것(아직 보관 중이면 건너뜀)');
  await d.say({ back: ['solo:claude:task-0002'], undo: false });
  assert.deepEqual([d.order(), d.last()], [['solo:claude:task-0003'], 'solo:claude:task-0002'], '목록에서 해제하면 탭은 열지 않고 ⌘⇧T 로 열 수 있음');
  await d.say({ back: ['solo:claude:task-0002'], undo: true });
  assert.deepEqual(d.order(), ['solo:claude:task-0003'], '지난 보관의 자리는 잊음');
  await d.do(open('solo:claude:task-0002')); await d.say({ closed: ['solo:claude:task-0002'] }); await d.say({ closed: ['solo:claude:task-0002'], gone: true });
  assert.equal(d.last(), null, '보관한 뒤 삭제함');
  await d.do(open('solo:claude:task-0005')); await d.say({ closed: ['solo:claude:task-0005'] }); await d.say({ back: ['solo:claude:task-0005'], undo: true });
  assert.notEqual(d.last(), 'solo:claude:task-0005', '다시 열린 탭은 닫은 탭에서 빠짐');
});

test('⌘⇧T: 뒤에 닫은 것을 건너뛰고 그 앞의 탭을 열어도, 건너뛴 것은 남아 보관을 해제한 뒤 열림', async (t) => {
  const d = await deskWith(t), [a, b] = ['solo:claude:task-0001', 'solo:claude:task-0002'];
  await d.do({ type: 'close', id: a, remember: true }); const first = d.closed().at(-1);
  await d.say({ closed: [b] });
  await d.do({ type: 'restoreClosed', record: first });
  assert.deepEqual([d.order().includes(a), d.last()], [true, b]);
  await d.say({ back: [b], undo: false });
  await d.do({ type: 'restoreClosed', record: d.closed().at(-1) });
  assert.deepEqual([d.order().includes(b), d.last()], [true, null]);
});

test('⌘⇧T: 보관한 작업은 알림 없이 건너뛰고 그 앞에 닫은 탭을 엶. 열 것이 없을 때만 알림', async (t) => {
  globalThis.React = React;
  const mods = await loadMac({ TerminalWorkspace: 'src/components/TerminalWorkspace.jsx', TerminalContext: 'src/components/TerminalWorkspace.jsx#TerminalContext' });
  const asked = [], sent = [], said = [];
  const m = await mac(t, mods, { room: { soloInfo: async (id) => { asked.push(id); if (id.startsWith('unreadable')) throw new Error('작업을 찾을 수 없어요.'); return { archived: id.startsWith('archived') }; } } });
  let desk;
  const Probe = () => { desk = React.useContext(mods.TerminalContext); return null; };
  const record = (id) => ({ tab: { id, kind: 'chat' } });
  const show = (closed) => m.open(mods.TerminalWorkspace, { state: { tabs: [], panes: [], activePane: 0 }, closed, dispatch: (a) => sent.push(a), visible: true, onToast: (text) => said.push(text), onHome() {}, children: React.createElement(Probe) });
  const closed = [record('older'), record('open'), record('archived-1'), record('unreadable-1'), record('archived-2')];
  await show(closed);
  await act(async () => { await desk.reopenClosed(); });
  assert.deepEqual(asked, ['archived-2', 'unreadable-1', 'archived-1', 'open']);
  assert.deepEqual(sent, [{ type: 'restoreClosed', record: closed[1] }], '건너뛴 것은 잊지 않아 보관을 해제하면 다시 열림');
  assert.deepEqual(said, []);
  sent.length = 0;
  await show([record('archived-3')]);
  await act(async () => { await desk.reopenClosed(); });
  assert.deepEqual([sent.map((a) => a.type), said], [[], ['다시 열 탭이 없어요.']]);
  await show([record('archived-3'), record('unreadable-2')]); said.length = 0;
  await act(async () => { await desk.reopenClosed(); });
  assert.deepEqual([sent, said], [[], ['작업을 찾을 수 없어요.']], '열 것이 없고 읽지 못한 것이 있으면 그 까닭');
});

test('⌘⇧T 를 빨리 여러 번: 보관한 작업이 섞여 읽는 데 걸려도 누른 수만큼 열고, 건너뛴 것은 다시 읽지 않음', async (t) => {
  globalThis.React = React;
  const mods = await loadMac({ TerminalWorkspace: 'src/components/TerminalWorkspace.jsx', TerminalContext: 'src/components/TerminalWorkspace.jsx#TerminalContext' });
  const asked = [], sent = [], said = [];
  const m = await mac(t, mods, { room: { soloInfo: async (id) => { asked.push(id); await new Promise((r) => setTimeout(r, 5)); return { archived: id.startsWith('archived') }; } } });
  let desk;
  const Probe = () => { desk = React.useContext(mods.TerminalContext); return null; };
  const closed = ['one', 'two', 'three', 'archived-1', 'archived-2'].map((id) => ({ tab: { id, kind: 'chat' } }));
  await m.open(mods.TerminalWorkspace, { state: { tabs: [], panes: [], activePane: 0 }, closed, dispatch: (a) => sent.push(a.record.tab.id), visible: true, onToast: (text) => said.push(text), onHome() {}, children: React.createElement(Probe) });
  await act(async () => { await Promise.all([desk.reopenClosed(), desk.reopenClosed(), desk.reopenClosed()]); });
  assert.deepEqual([sent, asked, said], [['three', 'two', 'one'], ['archived-2', 'archived-1', 'three', 'two', 'one'], []]);
  sent.length = 0;
  await act(async () => { await Promise.all([1, 2, 3, 4, 5, 6].map(() => desk.reopenClosed())); });
  assert.deepEqual([sent, said], [['three', 'two', 'one'], ['다시 열 탭이 없어요.']], '더 열 것이 없으면 한 번만 알림');
  await new Promise((r) => setTimeout(r, 50)); // 초점을 옮기는 화면 프레임까지
});

test('폰의 보관 알림에서 [되돌리기]해도 Mac 이 되돌린 것으로 알고 탭을 다시 엶', () => {
  assert.match(read('../../mobile/src/ui/RowActions.jsx'), /remote\.solo\.manage\('unarchive', row\.key, false, 0, true\)/);
  assert.match(read('../../mobile/src/bridge/remote.js'), /\.\.\.\(undo \? \{ undo: true \} : \{\}\)/);
  assert.match(read('../electron/remoteAi.mjs'), /d\.soloManage\(a\.action, soloKeyArg\(a\.key\), a\.busy === true, stopArg\(a\), id, a\.undo === true, a\.held === true\)/);
  assert.equal(read('../electron/main.mjs').match(/\{ undo: undo === true \}/g).length, 2, 'Mac 과 폰');
});

test('확인 창에서 [취소]해 하지 않은 [지시 더하기]는 적은 글을 지우지 않음(Mac·폰)', () => {
  assert.match(read('../src/components/FlowStartRow.jsx'), /if \(r && r\.how !== 'cancelled' && now\.value === mine\.value\) keptTexts\.delete\(noteId\);/);
  assert.match(read('../../mobile/src/ui/WorkspaceScreen.jsx'), /if \(r\.how === 'cancelled'\) return;[^\n]*\n\s+setNote\(''\);/);
});
