// 업데이트를 묻는 중의 끄기, 한 Codex 대화를 함께 쓰는 작업의 옮기기·보관·삭제, 같은 항목 번호가 다시 온 명령. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatAccess } from '../electron/ai/codex.mjs';
import { slimRow } from '../electron/remoteAi.mjs';
import { t } from '../core/i18n/index.mjs';
import { manageAsk, stopsOf, stopsWork } from '../src/lib/soloList.js';
import { until } from './support/until.mjs';
import { WORK, codex, folder, gate, live, quitKit, said, soon, states, tick } from './support/stopsKit.mjs';

const open = (k) => [...k.shown, ...k.boxes].filter((x) => x.open).map((x) => x.message);

test('업데이트를 묻는 창에서 ⌘Q: 하는 일이 없으면 묻지 않고 바로 꺼지고, [앱 다시 열기]는 취소되지 않음', async () => {
  for (const [what, left] of [['앱 안의 확인', {}], ['남은 것만 있는 창', { terminals: 1, dialogs: ['새 채널'] }]]) {
    const k = quitKit(async () => {}, [], { left });
    const update = k.askBusy('update', { plainConfirm: '업데이트할까요?' }); await tick();
    assert.equal(open(k).length, 1, what);
    k.quit(); await tick(20);
    assert.deepEqual([await soon(update), open(k), k.log], ['cancel', [], ['꺼짐']], what);
  }
});

test('업데이트 창이 늦게 닫혀도: 끄기 창은 그 뒤에 하나만 뜨고, 떠 있는 끄기 창을 신호가 닫을 수 있음', async () => {
  const k = quitKit(async () => {}, WORK, { closing: () => tick(30) });
  void k.askBusy('update'); await tick();
  k.quit(); await tick(10);
  assert.equal(k.shown.length, 1, '닫히기 전에는 띄우지 않음');
  await until(() => k.shown.length + k.boxes.length > 1, '끄기 창');
  assert.deepEqual(open(k), [t('desktop.dialog.quitAsk.message')]);
  clearTimeout(k.onQuitSignal({ waitMs: 5000, kill() {} })); await until(() => k.log.includes('꺼짐'), '꺼짐');
  assert.deepEqual([open(k), k.log.at(-1)], [[], '꺼짐']);
});

test('업데이트 창이 닫히지 않아도 끄기는 막히지 않음', async () => {
  const k = quitKit(async () => {}, WORK, { closing: () => new Promise(() => {}) });
  void k.askBusy('update'); await tick();
  k.quit(); await tick(1100);
  k.shown.at(-1).answer(0); await tick(20);
  assert.deepEqual([k.shown.length, k.log.at(-1)], [2, '꺼짐']);
});

test('신호로 끌 때는 닫히지 않는 업데이트 창을 기다리지 않음(자식을 끝내기 전에 하던 일을 기록)', async () => {
  const k = quitKit(async () => {}, WORK, { closing: () => new Promise(() => {}) });
  void k.askBusy('update'); await tick();
  clearTimeout(k.onQuitSignal({ killMs: 900, kill: () => k.log.push('자식 끝냄') }));
  await until(() => k.log.length > 0, '꺼짐');
  assert.equal(k.log[0], '꺼짐');
});

test('가려 둔 앱(⌘H)을 끌 때: 앱을 보이게 한 뒤 물음', async () => {
  let hidden = true;
  const k = quitKit(async () => {}, WORK, { app: { isHidden: () => hidden, show: () => { hidden = false; } }, visible: () => !hidden });
  void k.askBusy('update'); await tick();
  k.quit(); await tick();
  assert.deepEqual([hidden, open(k).length, k.shown.at(-1).sheet], [false, 1, true]);
});

// ---------- 옮기기

const WIDE = { access: chatAccess('full-access', {}), own: {}, plan: false };
const pair = async (orch, store) => {
  const a = await orch.solo.create('codex', folder()), b = await orch.solo.create('codex', folder());
  for (const key of [a, b]) store.put(key, { sessionId: 'th', submitted: true });
  orch.ownModeOf = async () => '';
  orch.chatSet(1, { aiOptions: { codex: { approval: 'read-only' } } });
  return [a, b];
};

live('채널로 옮길 때: 그 대화에서 다른 작업이 띄운 명령도 세고, 옮겨도 멈추지 않는 다른 대화의 것은 세지 않음', async ({ orch, store }) => {
  const [a, b] = await pair(orch, store), c = codex(orch);
  c.start('th', 'x', b, WIDE);
  assert.deepEqual(await orch.moveStops(1, a), { jobs: 1 });
  c.start('th', 'y', a, WIDE); c.start('other', 'z', a, WIDE); c.start('th', 'narrow', b, { ...WIDE, access: chatAccess('read-only', {}) });
  await orch.terminals(a);
  assert.deepEqual(await orch.moveStops(1, a), { jobs: 2 });
  orch.chatSet(1, { codexThreadId: 'th' }); orch.codexMoved('th', 1);
  orch.codexApi.narrow = async (tid, pick) => (await c.host.narrow(c.host.idle((id) => id === tid), pick)).map(({ threadId, row }) => ({ id: `${threadId}.${row.processId}`, title: '', item: row.itemId }));
  await orch.codexNarrow(1);
  assert.deepEqual([...c.run.keys()], ['z', 'narrow'], '말한 수만큼 멈춤');
});

live('채널로 옮길 때: Codex 가 답하지 않거나 읽지 못하면 1.5초 안에 모른다고 하고, 멈출 것이 없으면 읽지도 기다리지도 않음', async ({ orch, store }) => {
  const [a, b] = await pair(orch, store), c = codex(orch); let reads = 0;
  c.read = () => { reads += 1; return new Promise(() => {}); };
  assert.deepEqual([await soon(orch.moveStops(1, a)), reads], [{ jobs: 0 }, 0]);
  c.start('th', 'same', a, { ...WIDE, access: chatAccess('read-only', {}) });
  assert.deepEqual([await soon(orch.moveStops(1, a)), reads], [{ jobs: 0 }, 0], '좁혀도 이어 도는 명령뿐');
  c.start('th', 'x', b, WIDE);
  const at = Date.now();
  assert.deepEqual(await soon(orch.moveStops(1, a), 2500), { jobs: 0, unsure: true });
  assert.ok(Date.now() - at < 2000);
  c.read = async () => { throw new Error('timed out'); };
  assert.deepEqual(await soon(orch.moveStops(1, a)), { jobs: 0, unsure: true });
});

// ---------- 삭제·보관

live('삭제 창: 목록이 답하지 않아도 기다림은 모두 합쳐 1.5초이고, 다른 작업의 명령도 모른다고 함', async ({ orch, store }) => {
  const [a, b] = await pair(orch, store), c = codex(orch);
  c.start('th', 'x', b); c.start('th', 'y', a); c.read = () => new Promise(() => {});
  const at = Date.now(), stops = await soon(orch.solo.deleteStops([a]), 4000);
  assert.equal(stops.unsure, true);
  assert.ok(Date.now() - at < 2200, `${Date.now() - at}ms`);
  c.end('th', 'x'); c.end('th', 'y');
  assert.equal((await orch.solo.deleteStops([a])).unsure, undefined, '모두 끝났다고 들었으면 모른다고 하지 않음');
});

live('함께 쓰는 대화의 보관(Mac·폰)과 폰의 삭제: 다른 작업이 띄운 명령까지 말하고, 함께 고르면 한 번만 셈', async ({ orch, store }) => {
  const [a, b] = await pair(orch, store), c = codex(orch);
  const rows = () => { const all = orch.solo.rowsOf({ claude: [], codex: [{ id: 'th', name: '작업', at: 1 }], codexArchived: [], elsewhere: new Set(), errors: {} }); return [a, b].map((key) => all.find((r) => r.key === key) || { key, id: 'th', ai: 'codex', ...(orch.commandShares?.(key)?.length ? { shares: orch.commandShares(key) } : {}), bgTasks: orch.bgJobs(key) }); };
  c.start('th', 'x', b); c.start('th', 'x2', b); c.start('other', 'z', b); await orch.terminals(b);
  const [ra, rb] = rows();
  assert.deepEqual([stopsWork(ra, 'archive'), stopsWork(ra, 'delete')], [true, true], '묻지 않고 지나가지 않음');
  for (const action of ['archive', 'delete']) for (const row of [ra, slimRow({ name: '작업', ...ra })]) assert.match(manageAsk(action, [row], { name: '일' }), /백그라운드 작업 2개가 멈춰요\.$/, action);
  assert.deepEqual([stopsOf([rb], 'archive').jobs, stopsOf([ra, rb], 'archive').jobs], [3, 3]);
  await orch.closeCodex(a, { whole: true });
  assert.deepEqual([...c.run.keys()], ['z']);
});

// ---------- 같은 항목 번호

live('한 대화에서 끝난 명령의 항목 번호가 다시 옴: 새 명령은 보이고 세어지며, 끝나면 끝남이 한 번씩', async ({ orch }) => {
  const c = codex(orch); orch.chatSet(1, { codexThreadId: 'now' });
  c.start('now', 'call_0'); await orch.terminals(1); c.end('now', 'call_0'); await orch.terminals(1);
  c.start('now', 'call_0'); assert.deepEqual(orch.codexApi.unfinished('now', () => true), ['call_0']);
  await orch.terminals(1);
  assert.deepEqual([states(orch), (await orch.platformStops('codex')).jobs], [{ 'now.1': 'done', 'now.2': 'running' }, 1]);
  c.end('now', 'call_0'); await orch.terminals(1);
  assert.deepEqual([states(orch), said(orch).length], [{ 'now.1': 'done', 'now.2': 'done' }, 2]);
});

live('같은 항목 번호로 다시 띄운 뒤에 온 옛 목록: 끝난 명령을 되살리지 않고, 새 명령을 잊지도 않음', async ({ orch }) => {
  const c = codex(orch), g = gate(); orch.chatSet(1, { codexThreadId: 'now' });
  c.start('now', 'call_0'); c.read = () => g.p;
  const late = orch.terminals(1); await tick();
  c.end('now', 'call_0'); c.start('now', 'call_0');
  c.read = async () => {}; g.open(); await late;
  assert.deepEqual(Object.values(states(orch)).filter((x) => x === 'running'), []);
  await orch.terminals(1);
  assert.deepEqual([states(orch), orch.leftNow(1).jobs], [{ 'now.2': 'running' }, 1]);
  const old = gate(); c.end('now', 'call_0'); c.read = () => old.p;
  const empty = orch.terminals(1); await tick();
  c.start('now', 'call_0'); c.read = async () => {}; old.open(); await empty;
  assert.deepEqual(orch.codexApi.unfinished('now', () => true), ['call_0'], '비어 있던 옛 답이 새 명령을 지우지 않음');
});

live('끝난 줄이 보이는 동안 같은 번호로 새 명령을 띄우고 Codex 가 답하지 않으면: 남은 것이 있을 수 있다고 하고 끄기도 물음', async ({ orch }) => {
  const c = codex(orch); orch.chatSet(1, { codexThreadId: 'now' });
  c.start('now', 'call_0'); await orch.terminals(1); c.end('now', 'call_0');
  c.read = async () => { throw new Error('timed out'); };
  assert.deepEqual([(await orch.platformStops('codex')).unsure, (await orch.busyNow()).length], [undefined, 0], '끝난 것만 있으면 묻지 않음');
  c.start('now', 'call_0');
  assert.deepEqual([(await orch.platformStops('codex')).unsure, (await orch.busyNow()).length], [true, 1]);
});

live('이미 없는 작업이 띄운 명령은 그 대화를 함께 쓰는 작업이 여럿이어도 보관 창이 한 번만 셈', async ({ orch, store }) => {
  const c = codex(orch), [a, b, d] = [await orch.solo.create('codex', folder()), await orch.solo.create('codex', folder()), await orch.solo.create('codex', folder())];
  for (const key of [a, b, d]) store.put(key, { sessionId: 'th', submitted: true });
  c.start('th', 'x', d); store.remove(d); await orch.terminals(a); await orch.terminals(b);
  assert.deepEqual([orch.leftNow(a).jobs, orch.commandShares(a), orch.commandShares(b)], [1, [], []]);
  c.start('th', 'y', b); await orch.terminals(b);
  assert.deepEqual(orch.commandShares(a), [{ by: b, n: 1 }], '다른 작업이 띄운 것은 그대로 셈');
});
