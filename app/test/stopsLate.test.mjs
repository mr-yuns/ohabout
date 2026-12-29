// 끊기는 것을 세고 말하는 창의 남은 것: 늦게 온 목록이 끝난 Codex 명령을 되살리지 않는지, 연결 끊기·끄기·로그아웃이 아직 읽지 않은 명령을 말하는지,
// 같은 항목 번호의 다른 작업을 건드리지 않는지, 멈춘다는 말이 한 번뿐인지, 답이 끝난 작업을 일하는 중이라고 하지 않는지. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as dialogs from '../electron/dialogText.mjs';
import { CodexCommands } from '../electron/ai/codexCommands.mjs';
import { logoutAskText } from '../electron/logoutAsk.mjs';
import { slimRow } from '../electron/remoteAi.mjs';
import { deleteAsk } from '../electron/soloRunner.mjs';
import { soloKey } from '../electron/soloScope.mjs';
import { setLocale, t } from '../core/i18n/index.mjs';
import { STOP_ASKS, stopsLine, withStops } from '../src/lib/roomExit.js';
import { manageAsk, stopsOf } from '../src/lib/soloList.js';
import { onFakeTime } from './support/fakeTime.mjs';
import { startLoop } from './support/loopHarness.mjs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const live = (name, fn) => test(name, async () => {
  const s = startLoop({ desk: true, crons: [] });
  try { await s.openDesk(); await fn(s); } finally { for (const x of s.orch.termTimers.values()) clearTimeout(x); s.done(); }
});
const row = (id, item = `i-${id}`, turn = 'old') => ({ id, title: `npm run ${id}`, item, turn });
const states = (orch, scope = 1) => Object.fromEntries((orch.termBoards.get(scope) || []).map((x) => [x.id, x.state]));
const lines = (orch, scope = 1) => orch.logs.readLog(scope).filter((e) => e.auto && e.type === 'session').length;
const finish = (item, threadId = 't1') => {
  const host = new CodexCommands(async () => ({ data: [] }));
  for (const method of ['item/started', 'item/completed']) host.note(method, { threadId, item: { id: item, type: 'commandExecution' } });
};
/** 가짜 Codex: 조정부가 실제 CodexCommands 로 읽고 끝내요. read(tid): 목록 읽기를 늦추거나 던지게 */
function codex(orch) {
  const run = new Map(), x = { read: async () => {}, reads: 0 };
  const host = new CodexCommands(async (method, p) => {
    if (/list$/.test(method)) { x.reads += 1; await x.read(p.threadId); return { data: [...run].filter(([, tid]) => tid === p.threadId).map(([id]) => ({ processId: id, itemId: id, command: `run ${id}` })) }; }
    if (/terminate$/.test(method)) return { terminated: run.delete(p.processId) };
    return {};
  });
  Object.assign(orch.codexApi, {
    running: () => [...host.threads.keys()], owners: (tid) => host.owners(tid), turns: () => [...host.turning.values()], give: (tid, by) => host.give(tid, by), wasCut: (i) => host.cut.get(i), unfinished: (tid, mine) => host.unfinished(tid, mine),
    terminals: async (tid, mine = () => true) => { try { return (await host.list(tid)).filter((r) => mine(host.owner(tid, r.itemId))).map((r) => ({ id: `${tid}.${r.processId}`, title: r.command, item: r.itemId, turn: host.threads.get(tid)?.get(r.itemId)?.turn })); } catch { return null; } },
    clean: async (tid, mine) => { const ended = [], all = await host.endAll(tid, { ended, mine }); return { ended: ended.map((r) => ({ id: `${tid}.${r.processId}`, title: r.command, scope: r.scope, turn: r.turn, item: r.itemId })), all }; },
  });
  return Object.assign(x, { host, run,
    start: (tid, id, scope = 1) => { host.note('item/started', { threadId: tid, item: { id, type: 'commandExecution' } }); host.from(tid, id, { access: {}, scope: orch.codexBy(scope) }); run.set(id, tid); },
    end: (tid, id) => { run.delete(id); host.note('item/completed', { threadId: tid, item: { id, type: 'commandExecution' } }); } });
}

live('끝난 Codex 명령: 끝나기 전에 읽은 목록이 몇 번을 늦게 와도 도는 중으로 돌아가지 않고, 끝남은 한 번', async ({ orch }) => {
  orch.terminalBoard(1, [row('build'), row('dev')]);
  finish('i-build');
  for (let i = 0; i < 3; i += 1) {
    orch.terminalBoard(1, [row('build'), row('dev')]);
    assert.equal(states(orch).build, 'done', `${i + 1}번째`);
  }
  orch.terminalBoard(1, [row('dev')]);
  orch.terminalBoard(1, [row('build'), row('dev')]);
  assert.deepEqual([states(orch), lines(orch)], [{ build: 'done', dev: 'running' }, 1]);
  // 같은 번호를 새 명령이 쓰면 새 줄
  orch.terminalBoard(1, [row('build', 'i-build-2'), row('dev')]);
  assert.equal(states(orch).build, 'running');
});

live('함께 떠난 목록 읽기 셋 사이에 끝남(알림이 있을 때도, 순서가 뒤바뀌어 올 때도)', async ({ orch }) => {
  orch.codexThreadsOf = () => ['t1'];
  let now = [row('build'), row('dev')];
  const gates = [];
  orch.codexApi.terminals = () => { const seen = now; return new Promise((r) => { gates.push(() => r(seen)); }); };
  orch.terminalBoard(1, now);
  const reads = [1, 2, 3].map(() => orch.terminals(1));
  finish('i-build');
  now = [row('dev')];
  for (const [i, open] of gates.splice(0).entries()) { open(); await reads[i]; assert.equal(states(orch).build, 'done'); }
  const old = orch.terminals(1);
  now = [];
  const fresh = orch.terminals(1); // 나중에 떠난 읽기가 먼저 옴(끝났다는 알림은 못 받음)
  gates[1](); await fresh;
  gates[0](); await old;
  assert.deepEqual([states(orch), lines(orch)], [{ build: 'done', dev: 'done' }, 2]);
});

live('앱이 끝낸 Codex 명령도 늦은 목록이 되살리지 않음(하나씩 멈춤·모두 끝냄)', async ({ orch }) => {
  orch.terminalBoard(1, [row('t1.a', 'a'), row('t1.b', 'b')]);
  orch.terminalStopped(1, 't1.a');
  for (let i = 0; i < 2; i += 1) orch.terminalBoard(1, [row('t1.a', 'a'), row('t1.b', 'b')]);
  assert.deepEqual(states(orch), { 't1.a': 'stopped', 't1.b': 'running' });
  orch.codexApi.clean = async () => ({ ended: [{ ...row('t1.b', 'b'), scope: orch.codexBy(1) }], all: true });
  await orch.endCodexCommands(['t1']);
  orch.terminalBoard(1, [row('t1.a', 'a'), row('t1.b', 'b')]);
  assert.deepEqual([states(orch), orch.leftNow(1).jobs, lines(orch)], [{ 't1.a': 'stopped' }, 0, 0]);
});

live('같은 항목 번호가 두 작업에 있으면 끝난 스레드의 줄만 닫힘', async ({ orch }) => {
  orch.terminalBoard('solo:codex:a', [row('t1.7', 'call_1')]);
  orch.terminalBoard('solo:codex:b', [row('t2.9', 'call_1')]);
  finish('call_1', 't2');
  assert.deepEqual([states(orch, 'solo:codex:a'), states(orch, 'solo:codex:b')], [{ 't1.7': 'running' }, { 't2.9': 'done' }]);
});

live('Codex 연결 끊기·끄기: 작업판에 아직 없는 명령도 읽고 세어, 말한 수와 끝낸 수가 같음', async ({ orch, store }) => {
  const home = await orch.solo.create('codex', mkdtempSync(join(tmpdir(), 'late-')));
  store.put(home, { sessionId: 'th', submitted: true });
  orch.chatSet(1, { codexThreadId: 'now' });
  const c = codex(orch);
  for (let round = 0; round < 8; round += 1) {
    const plan = [['now', 1, round % 3], ['before', 1, round % 2], ['th', home, (round >> 1) % 3], ['now', home, (round >> 2) % 2]];
    for (const [tid, scope, n] of plan) for (let i = 0; i < n; i += 1) c.start(tid, `r${round}-${tid}-${scope === 1 ? 'c' : 'h'}${i}`, scope);
    if (round % 4 === 3) await orch.terminals(1); // 일부만 읽은 때
    const had = c.run.size, busy = await orch.busyNow(), cut = await orch.platformStops('codex');
    assert.deepEqual([cut, busy.reduce((n, b) => n + b.tasks, 0), busy.some((b) => b.unsure)], [{ jobs: had, repeats: 0 }, had, false], `${round}`);
    orch.disconnectPlatform('codex');
    await new Promise((r) => { setTimeout(r, 20); });
    assert.equal(c.run.size, 0);
  }
  const reads = c.reads;
  assert.deepEqual([await orch.platformStops('claude'), await orch.busyNow(), c.reads - reads], [{ jobs: 0, repeats: 0 }, [], 0], '띄운 것이 없으면 읽지 않음');
});

live('읽지 못하면 모른다고 말하고, 끝난 것을 아는 명령뿐이면 묻지 않으며, 답이 없어도 창이 늦지 않음', async ({ orch }) => {
  orch.chatSet(1, { codexThreadId: 'now' });
  const c = codex(orch);
  c.start('now', 'a');
  c.read = async () => { throw new Error('timed out'); };
  assert.deepEqual(await orch.platformStops('codex'), { jobs: 0, repeats: 0, unsure: true });
  assert.deepEqual(await orch.platformStops('claude'), { jobs: 0, repeats: 0 });
  const [only] = await orch.busyNow();
  assert.deepEqual([only.roomId, only.tasks, only.unsure, only.maybe, only.quiet], [1, 0, true, true, true]);
  assert.deepEqual(orch.busyRooms(), [], '읽지 않고 볼 때는 그대로');
  c.read = async () => {};
  await orch.terminals(1);
  c.read = async () => { throw new Error('timed out'); };
  assert.deepEqual(await orch.platformStops('codex'), { jobs: 1, repeats: 0 }, '남은 것이 모두 작업판에 있으면 읽지 못해도 앎');
  c.start('now', 'b');
  assert.deepEqual(await orch.platformStops('codex'), { jobs: 1, repeats: 0, unsure: true });
  c.read = () => new Promise(() => {});
  await onFakeTime(async () => {
    const from = Date.now();
    assert.equal((await orch.busyNow())[0].unsure, true);
    const ms = Date.now() - from;
    assert.ok(ms >= 1500 && ms <= 1520, `다른 창과 같은 기다림(1.5초, ${ms}ms)`);
  });
  c.end('now', 'a'); c.end('now', 'b');
  c.read = async () => { throw new Error('timed out'); };
  assert.deepEqual([await orch.platformStops('codex'), await orch.busyNow()], [{ jobs: 0, repeats: 0 }, []]);
  // 도는 차례가 띄운 명령은 그 차례의 일
  c.host.note('turn/started', { threadId: 'now', turn: { id: 'x' } });
  c.start('now', 'd');
  assert.deepEqual(await orch.platformStops('codex'), { jobs: 0, repeats: 0 });
});

test('읽지 못했을 때의 말: 끊기·끄기·업데이트·로그아웃·계정 바꾸기(ko·en)', () => {
  const maybe = [{ roomId: 1, title: '결제', running: '', edits: 0, queued: 0, tasks: 0, repeats: 0, jobs: [], unsure: true, maybe: true }], more = [{ ...maybe[0], tasks: 2, maybe: undefined }];
  assert.equal(dialogs.repeatsStopText('disconnect', { name: 'Codex', unsure: true }).message, 'Codex 연결을 끊을까요? 백그라운드 작업이나 되풀이가 멈출 수 있어요.');
  assert.equal(dialogs.repeatsStopText('disconnect', { name: 'Codex', jobs: 1, unsure: true }).message, 'Codex 연결을 끊을까요? 백그라운드 작업 1개가 멈춰요. 더 있을 수 있어요.');
  assert.deepEqual([dialogs.quitAskText(maybe).message, dialogs.quitAskText(maybe).detail], ['앱을 끄면 백그라운드 작업이나 되풀이가 멈출 수 있어요.', '• 결제']);
  assert.deepEqual([dialogs.quitAskText(more).message, dialogs.quitAskText(more).detail], ['앱을 끄면 하던 일이 멈춰요.', '• 결제: 백그라운드 작업 2개\n\n더 있을 수 있어요.']);
  assert.deepEqual([dialogs.busyQuitText(maybe, 'update').message, dialogs.busyQuitText(maybe, 'update').detail], ['업데이트할까요?', '• 결제\n\n백그라운드 작업이나 되풀이가 멈출 수 있어요.\n백그라운드 작업은 기다리지 않고 멈춰요.']);
  assert.equal(logoutAskText(false, true), '로그아웃할까요? 이 Mac에서 쓰던 글은 삭제돼요. 백그라운드 작업이나 되풀이가 멈출 수 있어요.');
  assert.equal(logoutAskText(false), '로그아웃할까요? 이 Mac에서 쓰던 글은 삭제돼요.');
  const at = main.indexOf('const switchAsk = '), ask = new Function('t', 'stopsLine', `${main.slice(at, main.indexOf('\n};', at) + 3)} return switchAsk;`)(t, stopsLine);
  assert.equal(ask('b', { n: 0, unsure: true }).message, '계정을 바꿀까요?\n백그라운드 작업이나 되풀이가 멈출 수 있어요.');
  assert.equal(ask('b', { n: 2, unsure: true }).message, '계정을 바꿀까요?\n지금 일하는 내 에이전트 2개가 멈춰요. 더 있을 수 있어요.');
  assert.equal(ask('b', { n: 0, lost: true }).message, '계정을 바꿀까요?\n대기 중인 요청이 있어요.', '이 Mac 에 남길 수 없는 보류된 요청');
  assert.equal(ask('b', { n: 1, held: true }).message, '계정을 바꿀까요?\n지금 일하는 내 에이전트 1개가 멈춰요.', '남는 요청은 말하지 않음');
  assert.equal(ask(null, { n: 1 }).message, '계정을 추가할까요?\n추가하면 그 계정으로 바뀌고, 지금 일하는 내 에이전트 1개가 멈춰요.');
  setLocale('en');
  try {
    assert.equal(ask('b', { n: 0, unsure: true }).message, 'Switch accounts?\nBackground tasks or repeats may stop.');
    assert.equal(ask(null, { n: 0, unsure: true }).message, "Add an account?\nYou'll switch to it. Background tasks or repeats may stop.");
    assert.deepEqual([dialogs.quitAskText(maybe).message, dialogs.quitAskText(maybe).detail], ['Quitting may stop background tasks or repeats.', '• 결제']);
  } finally { setLocale('ko'); }
  // 묻는 자리마다 읽고 센 것을 씀(남은 busyRooms 는 기록 지우기의 바로 보기뿐)
  assert.equal(main.match(/orchestrator\.busyRooms\(\)/g).length, 1);
});

test('멈춘다는 말은 한 문장: 답하는 중이어도, 열다섯 가지 물음과 삭제·보관·나가기·작업 공간 끝내기 모두(ko·en)', () => {
  assert.equal(dialogs.repeatsStopText('disconnect', { name: 'Claude Code', n: 1, jobs: 2, working: true }).message, 'Claude Code 연결을 끊을까요? 하던 일과 백그라운드 작업 2개, 되풀이 1개가 멈춰요.');
  assert.deepEqual([{ work: true }, { work: true, jobs: 1 }, { work: true, repeats: 1 }, { work: 3, jobs: 2 }, { work: 2 }, { jobs: 2, repeats: 1 }].map(stopsLine),
    ['하던 일이 멈춰요.', '하던 일과 백그라운드 작업 1개가 멈춰요.', '하던 일과 되풀이 1개가 멈춰요.', '일하는 중인 작업 3개와 백그라운드 작업 2개가 멈춰요.', '일하는 중인 작업 2개가 멈춰요.', '백그라운드 작업 2개와 되풀이 1개가 멈춰요.']);
  for (const [lang, stop] of [['ko', /멈춰요|멈추고/g], ['en', /\bstop/g]]) {
    setLocale(lang);
    try {
      const all = STOP_ASKS.flatMap((what) => [false, true].map((working) => dialogs.repeatsStopText(what, { n: 1, jobs: 2, name: 'Codex', count: 3, working }).message));
      const stops = { jobs: 2, repeats: 1 }, busy = { key: soloKey('claude', 'x1'), ai: 'claude', busy: true, bgTasks: 2, repeats: 1 };
      all.push(...['archive', 'delete', 'unarchive'].flatMap((a) => [manageAsk(a, [busy], { name: '결제' }), manageAsk(a, [busy, busy])]));
      all.push(deleteAsk([busy.key], { stops: { ...stops, work: true } }), withStops(t('space.dlg.askLeave', { name: '기획' }), stops), withStops(t('room.delete.ask', { title: '기획' }), stops));
      all.push(dialogs.workspaceCloseText({ stops }), dialogs.workspaceCloseText({ stops }, { adopt: { name: '결제', jobs: 1 } }));
      for (const x of all.map((y) => y.message || y)) assert.equal(x.match(stop)?.length, 1, `${lang}: ${x}`);
    } finally { setLocale('ko'); }
  }
  assert.match(dialogs.workspaceCloseText({ stops: { jobs: 2, repeats: 0 } }, { adopt: { name: '결제', jobs: 1 } }).message, /백그라운드 작업 3개가 멈춰요\./);
});

live('작업 삭제·보관: 답은 끝나고 백그라운드 작업만 남았으면 그것만 말하고, 일하는 중이면 하던 일도(Mac·폰)', async ({ orch, talk }) => {
  const key = await talk(), host = orch.claudeLive.get(key);
  host.setTasks([{ id: 'a', kind: 'shell' }, { id: 'b', kind: 'shell' }]);
  const line = () => slimRow(orch.solo.rowsOf({ claude: [], codex: [], codexArchived: [], elsewhere: new Set() }).find((r) => r.key === key));
  const asked = [];
  orch.solo.confirm = async ({ message }) => { asked.push(message); return { ok: false }; };
  const ask = async () => { await orch.solo.manage('delete', [key]); return asked.pop().split('삭제할까요? ')[1]; };
  assert.deepEqual([line().busy, line().bgOnly], [true, true]);
  const rest = '되돌릴 수 없어요. 백그라운드 작업 2개가 멈춰요.';
  assert.deepEqual([await ask(), manageAsk('delete', [line()], { name: '결제' }).split('삭제할까요? ')[1]], [rest, rest]);
  assert.match(manageAsk('archive', [line()]), / 백그라운드 작업 2개가 멈춰요\.$/);
  orch.running.set(key, { id: 'j', label: '일' });
  const both = '되돌릴 수 없어요. 하던 일과 백그라운드 작업 2개가 멈춰요.';
  assert.deepEqual([line().bgOnly, await ask(), manageAsk('delete', [line()], { name: '결제' }).split('삭제할까요? ')[1]], [undefined, both, both]);
  orch.running.delete(key);
});

live('작업 삭제: 작업판에 아직 없는 Codex 명령을 읽고 말하고, 읽지 못하면 모른다고 말함', async ({ orch, store }) => {
  const key = await orch.solo.create('codex', mkdtempSync(join(tmpdir(), 'late-')));
  store.put(key, { sessionId: 'th', submitted: true });
  const c = codex(orch), asked = [];
  orch.solo.confirm = async ({ message }) => { asked.push(message); return { ok: false }; };
  c.start('th', 'a', key);
  c.read = async () => { throw new Error('timed out'); };
  await orch.solo.manage('delete', [key]);
  c.read = async () => {};
  await orch.solo.manage('delete', [key]);
  assert.deepEqual(asked.map((x) => x.split('되돌릴 수 없어요. ')[1]), ['백그라운드 작업이나 되풀이가 멈출 수 있어요.', '백그라운드 작업 1개가 멈춰요.']);
});

test('여러 작업의 멈추는 것: 옛 Mac 이 수 없이 보낸 줄은 모른다고, 보관은 ACP 의 뒷일을 세지 않음', () => {
  const rows = [{ busy: true, bgTasks: 1 }, { busy: true, bgOnly: true, bgTasks: 2, repeats: 1 }, { deleteStops: { jobs: 1, repeats: 2 } }, {}];
  assert.deepEqual([stopsOf(rows, 'delete'), stopsOf(rows, 'archive')], [{ work: 1, jobs: 4, repeats: 3 }, { work: 1, jobs: 3, repeats: 1 }]);
  assert.deepEqual([stopsOf([{ deleteStops: true }], 'delete'), stopsOf([{ commands: true }], 'archive'), stopsOf([{ busy: true, commands: true }], 'delete')],
    [{ work: false, jobs: 0, repeats: 0, unsure: true }, { work: false, jobs: 0, repeats: 0, unsure: true }, { work: true, jobs: 0, repeats: 0 }]);
});
