// 멈추는 것을 세고 묻는 창의 겹침: 목록을 기다리는 사이 다시 눌러도 창은 하나인지, 늦게 온 목록이 끝난 명령을 되살리지 않는지(무작위 순서),
// 말한 수와 실제로 끝나는 수가 같은지, 모르는 곳을 아는 것처럼 세지 않는지. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { CodexCommands } from '../electron/ai/codexCommands.mjs';
import { ConfirmGate } from '../electron/confirmGate.mjs';
import * as dialogs from '../electron/dialogText.mjs';
import { runLogout } from '../electron/logoutAsk.mjs';
import { setLocale, t } from '../core/i18n/index.mjs';
import { addConfirm, dropConfirm, nextConfirm } from '../src/lib/confirmQueue.js';
import { loadMac, mac } from './support/macScreen.mjs';
import { WORK, codex, cut, folder, gate, live, quitKit, rng, said, soon, states, tick } from './support/stopsKit.mjs';

globalThis.React = React;
const screens = await loadMac({ Rail: 'src/components/Rail.jsx' }); // 시험을 걸기 전에: 앞의 시험이 먼저 끝나면 묶음이 지워져요
// ---------- 묻는 사이 다시 누름(main.mjs 의 그 조각을 떼어 돌림)

test('업데이트를 묻는 창(또는 그 전의 기다림)에서 ⌘Q: 그 창은 취소로 닫히고 끄기 창 하나만 뜨며, 끄기를 묻는 중의 업데이트는 창을 더 띄우지 않음', async () => {
  for (const when of ['기다리는 중', '창이 뜬 뒤']) {
    const g = gate(), k = quitKit(() => g.p), open = () => k.shown.filter((x) => x.open).length;
    const update = k.askBusy('update');
    assert.equal(await soon(k.askBusy('update')), 'cancel', '업데이트를 다시 눌러도');
    if (when === '창이 뜬 뒤') { g.open(); await tick(); assert.equal(open(), 1); }
    k.quit(); k.quit();
    assert.equal(await soon(update), 'cancel', when);
    g.open(); await tick(); k.quit(); await tick();
    assert.deepEqual([open(), k.shown.at(-1).message], [1, '앱을 끄면 하던 일이 멈춰요.'], when);
    assert.equal(await soon(k.askBusy('update')), 'cancel', '끄기를 묻는 중의 업데이트');
    k.shown.at(-1).answer(1); await tick();
    k.quit(); await tick();
    assert.equal(open(), 1, '취소한 뒤의 ⌘Q 는 다시 물음');
    k.shown.at(-1).answer(0); await tick(20);
    assert.equal(k.log.at(-1), '꺼짐');
  }
});

test('업데이트: 목록을 기다리는 사이 종료 신호가 오면 묻지 않고 꺼지고, "끝나면 업데이트"로 기다리는 동안의 ⌘Q 는 물음', async () => {
  const g = gate(), k = quitKit(() => g.p);
  const update = k.askBusy('update');
  clearTimeout(k.onQuitSignal({ waitMs: 50, kill() {} }));
  g.open();
  assert.equal(await soon(update), 'cancel');
  await tick(20);
  assert.deepEqual([k.shown.length, k.log.at(-1)], [0, '꺼짐']);
  const w = quitKit(async () => {});
  const waiting = w.askBusy('update'); await tick();
  w.shown[0].answer(0); await tick();
  assert.equal(await soon(w.askBusy('update')), 'cancel', '기다리는 중에 업데이트를 또 누름');
  w.quit(); await tick();
  assert.equal(w.shown.length, 2);
  w.shown[1].answer(0);
  assert.equal(await soon(waiting), 'cancel');
});

test('끄기·업데이트 확인: 저장하고 곧 닫히는 창에는 붙이지 않는다(창과 함께 사라지면 답을 받지 못해 앱이 남아요)', async () => {
  for (const [what, ask] of [['끄기', (k) => k.quit()], ['업데이트', (k) => void k.askBusy('update')]]) for (const closing of [false, true]) {
    const k = quitKit(async () => {});
    if (closing) k.closingWindows.add(k.win);
    ask(k); await tick();
    assert.deepEqual([k.shown.length, k.shown[0].sheet], [1, !closing], `${what} ${closing}`);
  }
});

function logoutKit(wait) {
  let queue = [];
  const box = new ConfirmGate(), log = [], handlers = {};
  const contents = { isDestroyed: () => false, send: (ch, p) => { if (ch === 'ui:confirm') queue = addConfirm(queue, p); if (ch === 'ui:confirmCancel') queue = dropConfirm(queue, p.id); } };
  box.bind(contents); box.markReady(contents);
  const orch = { epoch: 1, me: { id: 1 }, busyNow: () => wait().then(() => WORK) };
  const env = { orchestrator: orch, handle: (n, f) => { handlers[n] = f; }, runLogout, confirmBox: (o) => box.ask(o), endSession: async () => { log.push(orch.me?.id ?? null); orch.me = null; orch.epoch += 1; } };
  new Function(...Object.keys(env), `${cut('async function leavingWork()', '// 업데이트하기 전에')}\n${cut("handle('auth:logout'", '// 계정 삭제(설정')}`)(...Object.values(env));
  const answer = async (ok) => { const req = nextConfirm(queue, false); assert.ok(req); box.answer(contents, { id: req.id, ok }); queue = dropConfirm(queue, req.id); await tick(); };
  return { call: handlers['auth:logout'], answer, log, orch, windows: () => queue.length, swap: () => { orch.me = { id: 2 }; orch.epoch += 1; } };
}

test('[로그아웃]: 기다리는 사이 다시 눌러도 창은 하나이고, 그 뒤에는 다시 물을 수 있음', async () => {
  const g = gate(), k = logoutKit(() => g.p);
  const first = k.call(); await tick();
  assert.equal(await soon(k.call()), false);
  g.open(); await tick();
  assert.equal(k.windows(), 1);
  assert.equal(await soon(k.call()), false, '창이 떠 있을 때도');
  await k.answer(false);
  assert.equal(await soon(first), false);
  const again = k.call(); await tick();
  await k.answer(true);
  assert.deepEqual([await soon(again), k.log, k.windows()], [true, [1], 0]);
});

test('[로그아웃]: 기다리는 사이나 창이 떠 있는 사이 계정이 바뀌었으면 그 계정을 로그아웃하지 않음', async () => {
  const g = gate(), k = logoutKit(() => g.p);
  const first = k.call(); await tick();
  k.swap(); g.open(); await tick();
  assert.deepEqual([await soon(first), k.windows()], [false, 0], '묻지도 않음');
  const second = k.call(); await tick();
  k.swap();
  await k.answer(true);
  assert.deepEqual([await soon(second), k.log, k.orch.me.id], [false, [], 2]);
});

test('[연결 끊기]: 기다리는 사이 다시 눌러도 한 번만 묻고 한 번만 끊으며, 다른 에이전트는 따로 물음', async () => {
  const g = gate(), asked = [], log = [], handlers = {};
  const orch = { epoch: 1, platformStops: () => g.p.then(() => ({ jobs: 2, repeats: 0 })), platformWorks: () => false, disconnectPlatform: (id) => log.push(id), solo: {}, emit() {}, defaultAgentChanged: async () => {} };
  const env = { handle: (n, f) => { handlers[n] = f; }, needUser() {}, LOCAL_AGENTS: ['codex', 'claude'], localError: (m) => new Error(m), t, orchestrator: orch, svcRunner: { worksOn: () => false, disconnect() {} }, askRuns: new Map(), platformName: (id) => id,
    confirmStops: (_what, { name }) => () => new Promise((r) => { asked.push([name, r]); }), store: { scopedPrefs: () => ({}), setScopedPrefs() {} }, localAgentIds: () => [], codexToolList: { forget() {} }, acpPool: { closeAgent() {} }, checkAi: async () => {}, send() {}, prefsNow: () => ({}) };
  new Function(...Object.keys(env), `${cut('async function leavingWork()', '// 업데이트하기 전에')}\n${cut("handle('ai:disconnectLocal'", "handle('ai:stop'")}`)(...Object.values(env));
  const cutOff = handlers['ai:disconnectLocal'];
  const a = cutOff('codex'), b = cutOff('codex'), c = cutOff('claude');
  g.open(); await tick();
  assert.deepEqual(asked.map(([name]) => name).sort(), ['claude', 'codex']);
  for (const [, yes] of asked) yes(true);
  assert.deepEqual([await soon(a), await soon(b), await soon(c), log.sort()], [true, false, true, ['claude', 'codex']]);
});

test('[연결 끊기]: 뒷정리 하나가 잘못돼도 나머지를 마치고 화면에 알림(끊었는데 연결됨으로 남지 않게)', async () => {
  const log = [], warned = [], sent = [], handlers = {}; let saved = ['codex', 'claude'];
  const boom = (name) => () => { log.push(name); throw new Error(name); };
  const orch = { epoch: 1, platformStops: async () => ({ jobs: 0, repeats: 0 }), platformWorks: () => false, disconnectPlatform: boom('일'), solo: { source: { reset: boom('목록') }, content: { clear: () => log.push('기억') } }, emit: (n) => sent.push(n), defaultAgentChanged: async () => {} };
  const env = { handle: (n, f) => { handlers[n] = f; }, needUser() {}, LOCAL_AGENTS: ['codex', 'claude'], localError: (m) => new Error(m), t, orchestrator: orch, svcRunner: { worksOn: () => false, disconnect: () => log.push('서비스 봇') }, askRuns: new Map(), platformName: (id) => id,
    confirmStops: () => async () => true, store: { scopedPrefs: () => ({ localAgents: saved }), setScopedPrefs: (p) => { saved = p.localAgents; } }, localAgentIds: (x) => x, codexToolList: { forget: () => log.push('도구') }, acpPool: { closeAgent: () => log.push('세션') },
    checkAi: async () => { throw new Error('확인'); }, aiCheckCache: {}, send: (n) => sent.push(n), prefsNow: () => ({}), appLog: { warn: (_a, _b, e) => warned.push(e.message) } };
  new Function(...Object.keys(env), `${cut('async function leavingWork()', '// 업데이트하기 전에')}\n${cut("handle('ai:disconnectLocal'", "handle('ai:stop'")}`)(...Object.values(env));
  assert.equal(await soon(handlers['ai:disconnectLocal']('codex')), true);
  assert.deepEqual([saved, log, warned, sent], [['claude'], ['일', '서비스 봇', '도구', '세션', '목록', '기억'], ['일', '목록', '확인'], ['soloList', 'prefs:changed', 'ai:changed']]);
});

test('기다리는 동안 누른 자리가 처리 중으로 보임: 계정 단추(메뉴는 닫힘)', async (tt) => {
  const g = gate(); let calls = 0;
  const v = await mac(tt, screens, { room: { savedAccounts: async () => [] } });
  await v.open(screens.Rail, { user: { id: 1, name: '나주인' }, onList() {}, onSettings() {}, onFeedback() {}, onLogout: () => { calls += 1; return g.p; } });
  const me = () => v.all('button').find((b) => /rail-me/.test(v.propsOf(b).className || ''));
  const spins = () => me().querySelectorAll('i').filter((x) => /\bspin\b/.test(v.propsOf(x).className || '')).length;
  await v.on(me(), 'onClick', { currentTarget: me() });
  const out = v.all('button').find((b) => /로그아웃/.test(b.textContent));
  await v.run(() => { void v.propsOf(out).onClick({ currentTarget: out }); });
  assert.deepEqual([calls, v.propsOf(me())['aria-busy']], [1, true]);
  assert.equal(spins(), 1);
  await v.run(() => g.open(false));
  assert.deepEqual([v.propsOf(me())['aria-busy'], spins()], [undefined, 0]);
});
test('기다리는 동안 누른 자리가 처리 중으로 보임: 설정의 에이전트 메뉴 단추, 처음 화면의 [연결됨](다시 눌러도 부르지 않음)', () => {
  const settings = readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8'), first = readFileSync(new URL('../src/components/Onboarding.jsx', import.meta.url), 'utf8');
  assert.match(settings, /if \(leaving\) return;[\s\S]{0,120}setLeaving\(true\);[^\n]*\n[^\n]*disconnectLocalAgent\(agent\.id\)[^\n]*finally \{ setLeaving\(false\); \}/);
  assert.match(settings, /aria-busy=\{leaving \|\| undefined\}[^\n]*\{leaving \? <i className="spin md"/);
  assert.match(first, /\[id\]: 'cut' \}[^\n]*\n[^\n]*\n[^\n]*disconnectLocalAgent\(id\)[^\n]*\n[^\n]*\n\s*patch\(\(c\) => \(\{ busy: \{ \.\.\.c\.busy, \[id\]: false \}/);
  assert.match(first, /if \(busy !== 'cut'\) disconnect\(a\.id\);/);
});

// ---------- 창의 글

test('업데이트·끄기 창: 모르는 곳은 수에 넣지 않고, 모를 때도 기다리지 않는다고 말하며, 같은 말을 두 번 하지 않음(ko·en)', () => {
  const on = { roomId: 1, title: '결제', running: '처리하는 중', edits: 0, queued: 0, tasks: 0, repeats: 0, jobs: ['j'] };
  const maybe = { ...on, roomId: 'solo:codex:a', title: '점검', running: '', jobs: [], unsure: true, maybe: true };
  const job = { roomId: null, title: '', manage: { action: 'delete', done: 1, total: 3 }, jobs: ['m'] };
  const text = (...busy) => dialogs.busyQuitText(busy, 'update');
  assert.equal(text(on, maybe).message, text(on).message, '한 곳');
  assert.equal(text(maybe, job).message, text(job).message);
  assert.equal(text(maybe, job).waiting, text(job).waiting);
  assert.match(text(maybe).detail, /백그라운드 작업이나 되풀이가 멈출 수 있어요\.\n백그라운드 작업은 기다리지 않고 멈춰요\.$/);
  assert.doesNotMatch(text(on).detail, /기다리지 않고/);
  for (const [lang, only, more] of [['ko', '앱을 끄면 백그라운드 작업이나 되풀이가 멈출 수 있어요.', /더 있을 수 있어요\.$/], ['en', 'Quitting may stop background tasks or repeats.', /There may be more\.$/]]) {
    setLocale(lang);
    try {
      const q = dialogs.quitAskText([maybe]);
      assert.deepEqual([q.message, q.detail], [only, '• 점검']);
      assert.match(dialogs.quitAskText([{ ...on, tasks: 1, unsure: true }, maybe]).detail, more);
    } finally { setLocale('ko'); }
  }
});

// ---------- 작업판과 셈(실제 조정부 + 실제 CodexCommands, 가짜 app-server)

/** 띄움·끝남·읽기·멈춤·차례를 무작위로 섞어, 줄이 사실과 어긋난 것을 모음 */
async function play({ orch }, seed, { tellAll = true, inOrder = false } = {}) {
  const r = rng(seed), c = codex(orch), bad = [], waits = [], over = new Set(), was = said(orch).length; let n = 0, turn = false, slow = false;
  orch.chatSet(1, { codexThreadId: 'now' });
  c.read = async () => { if (slow) { const g = gate(); waits.push(g); await g.p; } };
  const read = orch.codexApi.terminals;
  orch.codexApi.terminals = (...a) => { slow = true; try { return read(...a); } finally { slow = false; } };
  const stopped = new Set(), seen = new Set();
  const check = (what) => {
    const on = new Set((orch.termBoards.get(1) || []).filter((x) => x.state === 'running').map((x) => x.toolUseId));
    for (const id of on) { if (over.has(id)) bad.push(`${seed} ${what}: 끝난 ${id} 가 도는 중`); seen.add(id); }
    for (const id of [...seen]) if (!on.has(id)) { if (c.run.has(id)) bad.push(`${seed} ${what}: 도는 ${id} 가 사라짐`); seen.delete(id); }
  };
  for (let i = 0; i < 45; i += 1) {
    const x = r(), now = [...c.run.keys()];
    if (x < 0.22) c.start(r() < 0.7 ? 'now' : 'before', `s${seed}-${n += 1}`);
    else if (x < 0.42 && now.length) { const id = now[Math.floor(r() * now.length)], tell = tellAll || r() < 0.8; if (tell) over.add(id); c.end(c.run.get(id).tid, id, tell); }
    else if (x < 0.64) void orch.terminals(1);
    else if (x < 0.86 && waits.length) { waits.splice(inOrder ? 0 : Math.floor(r() * waits.length), 1)[0].open(); await tick(0); await tick(0); }
    else if (x < 0.92 && now.length) { const row = (orch.termBoards.get(1) || []).find((y) => y.state === 'running' && c.run.has(y.toolUseId)); if (row) { over.add(row.toolUseId); stopped.add(row.toolUseId); await orch.stopTask(1, row.id); } }
    else if (x < 0.95 && now.length) { for (const id of now) { over.add(id); stopped.add(id); } await orch.endCodexCommands([...c.host.threads.keys()]); }
    else if (x < 0.98) { turn = !turn; c.host.note(turn ? 'turn/started' : 'turn/completed', { threadId: 'now', turn: { id: `t${i}` } }); if (!turn) orch.commandsLeft(1); }
    check(i);
  }
  if (turn) c.host.note('turn/completed', { threadId: 'now' });
  for (const g of waits.splice(0)) { g.open(); await tick(0); }
  check('남은 읽기');
  c.read = async () => {}; await orch.terminals(1); check('새로 읽음');
  const on = (orch.termBoards.get(1) || []).filter((x) => x.state === 'running').map((x) => x.toolUseId).sort();
  if (String(on) !== String([...c.run.keys()].sort())) bad.push(`${seed}: 끝에 ${on} / ${[...c.run.keys()]}`);
  const told = said(orch).slice(was);
  if (new Set(told).size !== told.length) bad.push(`${seed}: 끝남이 두 번`);
  for (const x of told) if (stopped.has(x.replace('run ', ''))) bad.push(`${seed}: 멈춘 ${x} 를 끝남으로`);
  await orch.endCodexCommands([...c.host.threads.keys()]); orch.termBoards.clear(); orch.termRuns?.clear();
  return bad;
}
for (const [name, opts] of [['읽기가 뒤섞여 옴', {}], ['읽기는 떠난 순서대로', { inOrder: true }], ['끝남 알림이 가끔 빠짐', { tellAll: false }]]) live(`작업판 무작위 40판: ${name}`, async (s) => {
  const bad = [];
  for (let i = 1; i <= 40; i += 1) bad.push(...await play(s, i * 7919, opts));
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length}건`);
});

live('작업판에 오르기 전에 끝난 명령은 늦은 목록이 와도 도는 중으로 나타나지 않음', async ({ orch }) => {
  const c = codex(orch), g = gate(); orch.chatSet(1, { codexThreadId: 'now' });
  c.start('now', 'a'); c.start('now', 'b'); c.read = () => g.p;
  const read = orch.terminals(1); await tick();
  c.end('now', 'a'); g.open(); await read;
  assert.deepEqual([Object.values(states(orch)), orch.leftNow(1).jobs, said(orch)], [['running'], 1, []]);
});

live('좁혀서 멈춘 명령: 작업판에 아직 없던 것도 늦은 목록이 되살리지 않고 까닭이 남으며, 도는 줄이 많아도 빠지지 않음', async ({ orch }) => {
  const c = codex(orch), g = gate(); orch.chatSet(1, { codexThreadId: 'now' });
  const id = c.start('now', 'wide');
  for (let i = 0; i < 24; i += 1) c.start('now', `ok${i}`);
  await orch.terminals(1);
  orch.termBoards.delete(1); orch.termRuns.clear();
  let first = true; c.read = () => { if (first) { first = false; return g.p; } return undefined; };
  const late = orch.terminals(1);
  orch.codexApi.narrow = async (tid) => { const row = { processId: id.split('.')[1], itemId: 'wide' }; return tid === 'now' && await c.host.end('now', row) ? [{ id, kind: 'shell', title: 'run wide', note: '', item: 'wide' }] : []; };
  await orch.codexNarrow(1);
  g.open(); await late;
  const row = orch.termBoards.get(1).find((x) => x.id === id);
  assert.deepEqual([row.state, !!row.error, orch.leftNow(1).jobs], ['stopped', true, 24]);
  c.start('now', 'wide2');
  await orch.terminals(1);
  orch.codexApi.narrow = async () => [{ id, kind: 'shell', title: 'run wide', note: '', item: 'wide' }];
  await orch.codexNarrow(1);
  assert.equal(orch.leftNow(1).jobs, 25, '좁힌 바로 뒤에도 도는 줄은 그대로');
});

live('로그아웃한 뒤 늦게 온 목록은 다음 계정의 작업판에 오르지 않음', async ({ orch }) => {
  const c = codex(orch), g = gate(); orch.chatSet(1, { codexThreadId: 'now' });
  c.start('now', 'a'); c.read = () => g.p;
  const late = orch.terminals(1); await tick();
  c.read = async () => {}; // 로그아웃하며 멈추는 쪽의 읽기는 바로 답해, 늦은 목록이 정리가 끝난 뒤에 옴
  orch.setUser(null); await tick(20);
  orch.setUser({ id: 2, name: '다른 사람', email: 'b@test.local' });
  g.open(); await late;
  assert.deepEqual([orch.termBoards.size, orch.busyRooms()], [0, []]);
});

live('app-server 가 갑자기 죽으면 바로 줄을 닫아 세지 않고, 멈췄다고 한 번 적음', async ({ orch }) => {
  const c = codex(orch); orch.chatSet(1, { codexThreadId: 'now' });
  c.start('now', 'a'); c.start('now', 'b'); await orch.terminals(1);
  c.run.clear(); c.host.clear('lost');
  assert.deepEqual([Object.values(states(orch)), orch.leftNow(1).jobs, await orch.platformStops('codex')], [['stopped', 'stopped'], 0, { jobs: 0, repeats: 0 }]);
  await orch.terminals(1);
  assert.deepEqual([orch.logs.readLog(1).filter((e) => e.stopped).length, said(orch)], [2, []]);
});

live('없어진 작업이 띄운 명령: 그 대화를 이어 쓰는 채널에서 한 번만 셈', async ({ orch, store }) => {
  const a = await orch.solo.create('codex', folder()); store.put(a, { sessionId: 'th', submitted: true });
  const c = codex(orch); c.start('th', 'x', a);
  store.remove(a);
  assert.equal((await orch.platformStops('codex')).jobs, 1, '이어 쓰는 곳이 없어도 셈');
  orch.chatSet(1, { codexThreadId: 'th' }); await orch.terminals(1);
  assert.deepEqual([(await orch.platformStops('codex')).jobs, (await orch.busyNow()).map((b) => [b.roomId, b.tasks])], [1, [[1, 1]]]);
});

live('한 대화를 두 작업이 함께 쓸 때의 삭제: 다른 작업이 띄운 것까지 말하고, 말한 수만큼 끝남', async ({ orch, store }) => {
  const a = await orch.solo.create('codex', folder()), b = await orch.solo.create('codex', folder());
  for (const key of [a, b]) store.put(key, { sessionId: 'th', submitted: true });
  const c = codex(orch); c.start('th', 'x', b); c.start('th', 'y', a); c.start('other', 'z', b);
  assert.deepEqual([await orch.solo.deleteStops([a]), await orch.solo.deleteStops([a, b])].map((x) => x.jobs), [2, 3]);
  const had = c.run.size;
  c.read = async () => { throw new Error('timed out'); };
  assert.equal((await orch.solo.deleteStops([a])).unsure, true);
  c.read = async () => {};
  await orch.closeCodex(a, { whole: true });
  assert.equal(had - c.run.size, 2);
});

live('채널로 옮길 때: 작업판에 아직 없는 명령도 셈', async ({ orch, store }) => {
  const a = await orch.solo.create('codex', folder()); store.put(a, { sessionId: 'th', submitted: true });
  const c = codex(orch);
  orch.codexApi.wouldStop = async (tid) => (tid === 'th' ? c.run.size : 0); // 좁은지의 판정은 codexLate.test.mjs
  orch.ownModeOf = async () => '';
  assert.deepEqual(await orch.moveStops(1, a), { jobs: 0 });
  c.start('th', 'x', a);
  assert.deepEqual(await orch.moveStops(1, a), { jobs: 1 });
});

live('무작위 40판: 말한 수와 실제로 도는 수가 같고, 읽지 못해 모자라면 모른다고 함', async ({ orch, store }) => {
  const a = await orch.solo.create('codex', folder()); store.put(a, { sessionId: 'th', submitted: true }); orch.chatSet(1, { codexThreadId: 'now' });
  const c = codex(orch), r = rng(11), bad = [];
  for (let i = 0; i < 40; i += 1) {
    const fail = r() < 0.4; let k = 0;
    for (const [tid, scope] of [['now', 1], ['before', 1], ['th', a], ['now', a]]) for (let j = Math.floor(r() * 3); j > 0; j -= 1) { const id = `m${i}-${k += 1}`; c.start(tid, id, scope); if (r() < 0.25) c.end(tid, id, r() < 0.8); }
    if (r() < 0.5) await orch.terminals(1);
    if (r() < 0.4) c.start('now', `m${i}-late`);
    c.read = async (tid) => { if (fail && (tid !== 'th' || i % 2)) throw new Error('timed out'); };
    const had = c.run.size, one = await orch.platformStops('codex'), busy = await orch.busyNow(); c.read = async () => {};
    const all = { jobs: busy.reduce((n, b) => n + b.tasks, 0), unsure: busy.some((b) => b.unsure) };
    for (const x of [one, all]) if (x.jobs > had || (x.jobs < had && !x.unsure) || (!fail && x.unsure)) bad.push([i, had, x]);
    orch.disconnectPlatform('codex'); await tick(8);
    if (c.run.size) bad.push([i, '남음']);
  }
  assert.deepEqual(bad, []);
});

test('보조 에이전트가 새 차례를 돌아도 앞 차례가 띄운 명령은 남은 것으로 보고, 모두 멈출 때 새 차례의 것은 두어요', async () => {
  const run = new Map([['1', 'old'], ['2', 'new']]);
  const host = new CodexCommands(async (method, p) => (/list$/.test(method) ? { data: [...run].map(([processId, itemId]) => ({ processId, itemId })) } : { terminated: run.delete(p.processId) }));
  const start = (id) => host.note('item/started', { threadId: 'kid', item: { id, type: 'commandExecution' } });
  host.note('turn/started', { threadId: 'kid', turn: { id: '1' } }); start('old'); host.note('turn/completed', { threadId: 'kid' });
  host.note('turn/started', { threadId: 'kid', turn: { id: '2' } }); start('new');
  assert.deepEqual([host.used(() => true), host.idle(() => true), ['old', 'new'].map((id) => host.inTurn('kid', id))], [['kid'], [], [false, true]]);
  const rows = () => ['old', 'new'].map((id) => host.inRow('kid', id));
  assert.deepEqual(rows(), [false, true], '도는 차례의 것만 제 줄에 보임');
  host.ending.set('kid', host.turning.get('kid')); host.note('turn/completed', { threadId: 'kid' });
  assert.deepEqual([rows(), host.used(() => true), host.idle(() => true)], [[false, true], ['kid'], []], '멈추는 사이에도 앞 차례의 것은 남은 것으로');
  host.ending.delete('kid'); assert.deepEqual(rows(), [false, false], '차례만 멈추고 남은 명령은 다시 목록에');
  host.note('turn/started', { threadId: 'kid', turn: { id: '2' } });
  assert.equal(await host.endAll('kid', { past: true }), true);
  assert.deepEqual([...run.values()], ['new']);
  const src = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(src, /usedKids\(s, threadId\)\]\.map\(async \(id\) => \(await s\.commands\.list\(id\)\)\.filter\(\(x\) => mine\([^\n]+ && \(id === String\(threadId\) \|\| !s\.commands\.inRow\(id, x\.itemId\)\)\)\.flatMap/);
  assert.match(src, /codexTerminalRows\(\[row\], id\)\.map\(\(x\) => \(\{ \.\.\.x, item: row\.itemId \}\)\)/);
});

test('한 대화의 명령이 50개를 넘어도 목록에서 빠지지 않음', async () => {
  const { codexTerminalRows } = await import('../electron/ai/codex.mjs');
  assert.equal(codexTerminalRows(Array.from({ length: 64 }, (_, i) => ({ processId: String(i), command: 'x' })), 't').length, 64);
});
