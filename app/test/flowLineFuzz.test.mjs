// 걸어 둔 [시작]의 줄(flowRunner)을 무작위 차례로: 걸기·지시 더하기·취소·멈추기·끝남·확인, 실행 자리가 꽉 참, 끄기·끄기를 그만둠·갑자기 죽음·저장 바로 뒤에 죽음,
// 로그아웃, 확인 카드, 보내기 전에 멈춘 차례, 서버 읽기 실패, 다시 켜자마자 온 [시작].
// 할 일이 남에게 넘어감·안 함이 됨, 꺼진 사이 카드를 띄울 까닭이 없어짐.
// 규칙: 원하지 않는 시작 0 · 답하지 않은 카드의 일이 저절로 시작 0 · 한 번 건 것이 두 번 시작 0 · 말없이 사라짐 0 · 영영 기다림 0 · 지시를 잃거나 두 번 보냄 0 · 메모리와 파일의 줄이 어긋남 0.
// 더 많이 돌리기: LINE_FROM=1 LINE_N=500 node --import ../ci/test-tmpdir.mjs --test test/flowLineFuzz.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer } from './support/flowHarness.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { queuedStarts } from '../core/flowStart.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const ME = { id: 1, name: '김담당', email: 'me@test.local' };
const DONE = '[상태] 완료\n[결과] 끝냈어요.\n[넘길 내용] 없음\n[질문] 없음\n[증거] 없음\n[메모] 없음';
const IDS = [10, 11, 12, 13, 14, 15];
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };

/** data 를 통째로 떠 두면 그때 갑자기 죽은 앱의 파일이 돼요. 로그아웃하면(setScope('')) 읽지도 쓰지도 못해요. wrote: 저장할 때마다 부름 */
function diskOf(data, wrote) {
  let on = true;
  return {
    store: {
      setScope(k) { on = !!k; }, get: (k) => data.top[k], set: (k, v) => { data.top[k] = v; }, room: (id) => (on && data.rooms[id]) || {},
      setRoom: (id, p) => { if (!on) return {}; data.rooms[id] = structuredClone({ ...data.rooms[id], ...p }); wrote(); return data.rooms[id]; },
      rooms: () => (on ? Object.entries(data.rooms).map(([id, v]) => [Number(id), v]) : []), dropRoom: (id) => { delete data.rooms[id]; },
    },
    logs: {
      readLog: () => (on ? data.log.map((x) => ({ ...x })) : []), acknowledgeContext() {},
      appendLog: (_r, e) => { const row = { id: randomUUID(), at: new Date().toISOString(), ...e }; if (on) { data.log.push(row); wrote(); } return { ...row }; },
      updateLog: (_r, id, p) => { const row = data.log.find((x) => x.id === id); if (!row) return null; Object.assign(row, p); wrote(); return { ...row }; },
    },
  };
}

async function play(seed, steps = 24) {
  const rand = random(seed), pick = (list) => list[Math.floor(rand() * list.length)], trace = [], bad = [];
  const cards = rand() < 0.35, gates = rand() < 0.5, fails = rand() < 0.4; // 확인 카드가 뜨는 채널 · 보내기 전에 멈추는 에이전트 · 가끔 실패하는 서버 읽기
  const server = new FakeServer({ stages: [{ id: 's1', label: '개발', roles: [] }, { id: 's2', label: '검토', roles: [] }], members: [{ userId: 1, name: ME.name, ai: 'kiro' }, { userId: 2, name: '박동료', ai: 'kiro' }], guide: '로그인 화면을 고친다.', createdBy: 1, flow: rand() < 0.5 }); // 자동 진행을 켠 채널과 꺼 둔 채널(새 채널의 기본)을 섞어요
  for (const id of IDS) server.tasks.push({ id, roomId: 1, stageId: 's1', ownerId: 1, ownerName: ME.name, createdBy: 1, title: `할일${id}번`, note: '', status: 'todo', byAi: false, questionId: null, order: id, doneAt: null, stageSeq: 1, revision: 1, authors: { title: 2 } });
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-linefuzz-'))), dir = join(base, 'ref'); mkdirSync(dir);
  let data = { top: { serverUrl: 'http://test.local', prefs: { aiAutoAnswer: true } }, rooms: { 1: { folder: dir, flowAuto: true, aiOptions: { kiro: { approval: cards ? 'bypassPermissions' : 'acceptEdits' } } } }, log: [] };
  let app = null, boot = 0, made = 0, runs = 0;
  // 사람이 걸어 두고 아직 시작하지 않은 것. main: { boot, rev, sure, maybe } | 없음(sure: 앱이 받았다고 답함, maybe: 잃어도 시작해도 됨), more: 하는 중에 더한 지시로 할 차례 수, may: 한 번 더 해도 됨
  const want = new Map(IDS.map((id) => [id, {}])), notes = [], told = [];
  const task = (id) => server.tasks.find((x) => x.id === id), alive = (id) => task(id).ownerId === 1 && ['todo', 'doing', 'waiting'].includes(task(id).status);
  let plain = false; // 꺼진 사이 카드를 띄울 까닭이 없어짐(링크를 지움)
  const state = () => app.orch.flowState(1), file = () => data.rooms[1].flow || {};
  const lineIds = () => queuedStarts(state()).map((x) => x.taskId), heldIds = () => (state().lineHeld || []).map((x) => x.taskId);

  async function start(early = null) {
    const me = { boot: ++boot, dead: false, runs: [], hogs: [], cards: [], quitting: false, leaving: false, calm: false, fuse: 0, snap: null };
    const runner = async (o) => {
      if (me.dead) return new Promise(() => {});
      if (o.mode && o.mode !== 'chat') return { text: '[할 일]\n없음\n[질문]\n없음', sessionId: null, threadId: null, parts: [] };
      const id = me.orch.flow.active.get(1)?.taskId, w = want.get(id);
      o.onSession?.('S1', false); if (me.dead) return new Promise(() => {}); // 세션 번호를 적다가 죽음: 아직 보내지 않았어요
      if (gates && o.guardWide && rand() < 0.5) { trace.push(`gate ${id}`); await nap(rand() * 4); if (me.dead) return new Promise(() => {}); throw Object.assign(new Error('묻지 않고 실행해요'), { friendly: true, code: 'flow_gate', acpWide: true, notSent: true }); }
      runs += 1; trace.push(`run ${id}`);
      if (w?.asking) bad.push(`답하지 않은 카드의 일이 저절로 시작 ${id}`);
      if (w?.main) { if (w.main.boot !== me.boot && w.main.rev !== task(id).fixed) bad.push(`달라졌는데 혼자 시작 ${id}`); w.main = null; } else if (w?.more) w.more -= 1; else if (w?.may) w.may = false; else bad.push(`원하지 않는 시작 ${id}`);
      for (const n of notes) { const times = o.prompt.split(n.text).length - 1; if (times && n.id !== id) bad.push(`다른 할 일의 지시가 섞임 ${n.text}`); n.seen += times; }
      o.onSession?.('S1');
      const row = { id }; me.runs.push(row);
      try { await new Promise((ok, no) => { row.end = ok; o.signal?.addEventListener('abort', () => no(new Error('aborted'))); }); } finally { me.runs.splice(me.runs.indexOf(row), 1); }
      if (me.dead) return new Promise(() => {});
      return { text: DONE, sessionId: 'S1', threadId: 'S1', parts: [], refs: [] };
    };
    const conn = server.connect(ME), api = conn.api;
    conn.api = async (...a) => { if (rand() < 0.4) await nap(rand() * 5); if (me.dead) return new Promise(() => {}); if (fails && me.ready && !me.calm && a[0] === 'GET' && a[1] === '/api/rooms/1' && rand() < 0.1) { trace.push('읽기 실패'); throw Object.assign(new Error('offline'), { code: 'offline', status: 0 }); } return api(...a); };
    const own = data, disk = diskOf(own, () => { if (me.fuse > 0 && --me.fuse === 0) { me.snap = structuredClone(own); died(me.snap); me.dead = true; me.blown?.(); } });
    const askApproval = (req) => (req.kind !== 'flowForeign' ? 'deny' : new Promise((ok) => {
      const card = { id: me.orch.flow.cards.get(1)?.taskId, say: (v) => {
        if (!me.cards.includes(card)) return;
        me.cards.splice(me.cards.indexOf(card), 1); trace.push(`card ${card.id} ${v}`);
        if (!me.dead && !me.leaving && w) w.asking = false;
        if (!me.dead && !me.leaving && v === 'deny') Object.assign(want.get(card.id) || {}, { main: null, more: 0 }); // 사람이 [취소]함
        ok(v);
      } };
      const w = want.get(card.id); if (w) w.asking = true;
      me.cards.push(card); req.signal?.addEventListener('abort', () => card.say('deny')); if (req.signal?.aborted) card.say('deny');
    }));
    const orch = me.orch = new Orchestrator({ connection: conn, deviceId: 'dev-1', liveDelay: 5, flowDelay: 1, askApproval,
      deps: { store: disk.store, logs: disk.logs, workspaces: new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => 1 }), claudeUserMode: () => '', ownAccess: { codex: async () => ({}) },
        sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} }, runners: { claude: runner, codex: runner, acp: runner }, askReadyTest: () => ({ ready: 'ok', reason: '', assist: false }) } });
    orch.on('notice', (_r, text) => told.push(String(text)));
    orch.on('error', () => {});
    orch.localAgentAllowed = () => true;
    const foreign = orch.flowForeignKind.bind(orch); orch.flowForeignKind = (...a) => (plain ? '' : foreign(...a));
    orch.setUser(ME);
    orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true }])));
    server.attach(1, orch); server.member(1).online = true;
    app = me;
    if (boot === 1) await orch.openWorkspace(1);
    me.ready = true;
    if (early) press(...early); // 방을 읽기 전에 온 [시작]
    await orch.sync().catch(() => {});
  }
  const kill = () => { app.dead = true; app.fuse = 0; data = app.snap || structuredClone(data); server.detach(1); app.orch.conn.connected = false; free(); };
  /** 앱이 받았다고 답하기 전에 꺼진 [시작]은 잃어도, 시작해도 돼요 */
  const unsure = () => { for (const w of want.values()) if (w.main && !w.main.sure) w.main.maybe = true; };
  /** 하던 할 일은 끊겨 [시작]을 기다려요. 아직 보내지 않았으면(main 이 남음) 이어서 해도 돼요 */
  const cutOne = (w) => { if (w?.main) Object.assign(w.main, { maybe: true, sure: false }); if (w?.more) Object.assign(w, { more: 0, may: true }); };
  const cut = () => { const a = app.orch.flow.active.get(1); if (a?.started && a.kind === 'work') cutOne(want.get(a.taskId)); };
  /** 갑자기 죽는 순간의 파일로 봄 */
  const died = (d) => { trace.push('죽음'); unsure(); cutOne(want.get(d.rooms[1].flow?.doing)); for (const w of want.values()) if (w.more) Object.assign(w, { more: 0, may: true }); };
  function press(id, text = '') {
    const w = want.get(id), was = app.orch.flow.active.get(1), mine = app;
    if (!alive(id) || (!text && state().results.some((r) => r.taskId === id)) || app.cards.length) return null;
    const n = text ? { id, text, seen: 0, ok: false } : null;
    if (n) notes.push(n);
    w.asking = false;
    if (was?.taskId === id) { if (!text) return null; w.more = (w.more || 0) + 1; } else {
      if (text && app.orch.flow.starting.get(1)?.taskId === id) w.may = true; // 준비하는 사이 더한 지시는 그 뒤 차례로 이어서 할 수 있어요
      w.main = { boot, rev: task(id).fixed, sure: !!w.main?.sure };
    }
    const main = was?.taskId === id ? null : w.main; trace.push(`누름 ${id}${text && ` ${text}`}`);
    // 'cancelled': 거둔 지시는 쓴 글이 입력칸에 그대로 남아요
    return (text ? app.orch.flowNote(1, id, text) : app.orch.flowStart(1, id)).then((r) => {
      if (mine.dead || mine.leaving) return; // 꺼지는 앱의 답은 사람에게 닿지 않아요
      if (main) main.sure = true;
      trace.push(`답 ${id} ${r?.how || (r?.cancelled ? 'cancelled' : 'ok')}`);
      if ((r?.cancelled || r?.how === 'cancelled') && w.main === main && !lineIds().includes(id)) w.main = null;
      if (n) n.ok = r.how !== 'cancelled';
    }, (e) => {
      if (mine.dead || mine.leaving) return;
      trace.push(`refused ${id} ${e.code}`);
      if (main && w.main === main && !lineIds().includes(id)) w.main = null; // 까닭을 화면에 돌려줌
    });
  }
  const drop = (id) => { want.set(id, {}); };
  const some = () => (rand() < 0.4 ? [pick(IDS), rand() < 0.5 ? `지시-${++made}-끝` : ''] : null);
  const free = () => { for (const go of app.hogs.splice(0)) go(); };
  const ops = {
    start: [9, async () => { const id = pick(IDS), p = press(id); if (p && rand() < 0.5) await Promise.race([p, nap(12)]); return p && id; }],
    note: [4, async () => { const id = pick(IDS), p = press(id, `지시-${++made}-끝`); if (p && rand() < 0.5) await Promise.race([p, nap(12)]); return p && id; }],
    noteLive: [4, async () => { const id = app.orch.flow.active.get(1)?.taskId, p = id && press(id, `지시-${++made}-끝`); return p && id; }],
    answer: [5, async () => { const c = app.cards[0]; c?.say(pick(['run', 'ask', 'run', 'deny'])); return c?.id; }],
    unqueue: [1, async () => { const id = pick(lineIds()); if (!id) return null; app.orch.flowUnqueue(1, id); drop(id); return id; }],
    stop: [0.3, async () => { app.orch.flowStop(1); IDS.forEach(drop); return 1; }],
    finish: [8, async () => { const r = app.runs[0]; r?.end(); return r?.id; }],
    approve: [8, async () => { const r = state().results[0]; if (r) await app.orch.resolveResult(1, r.id, 'approve', {}).catch((e) => trace.push(`approve ${e.code}`)); return r?.taskId; }],
    hog: [3, async () => { if (app.hogs.length) return null; for (let i = app.orch.limits().concurrent; i > 0; i--) void app.orch.workSlots.run(() => (app.quitting ? null : new Promise((r) => app.hogs.push(r)))).catch(() => {}); return 1; }], // 다른 채널의 일이 실행 자리를 채움
    free: [3, async () => { if (!app.hogs.length) return null; free(); return 1; }],
    regret: [3, async () => {
      app.quitting = true; const p = app.orch.stopForQuit(150); cut();
      const e = some(); if (e) press(...e);
      if (rand() < 0.8) free();
      if (rand() < 0.6) await p; else await nap(rand() * 5);
      app.orch.resumeAfterQuit(); app.quitting = false; await p; return 1;
    }],
    quit: [2, async () => {
      const me = app; me.quitting = true; const p = me.orch.stopForQuit(150); cut();
      const e = some(); if (e) press(...e);
      if (rand() < 0.7) free();
      await p; unsure();
      for (const w of want.values()) if (w.more) Object.assign(w, { more: 0, may: true });
      for (const c of me.cards) cutOne(want.get(c.id));
      me.leaving = true; me.orch.stop(); for (let i = 0; i < 50; i++) await null;
      kill(); away(); await start(some()); return 1;
    }],
    crash: [1.5, async () => { app.snap = structuredClone(data); died(app.snap); kill(); away(); await start(some()); return 1; }],
    fuse: [4, async () => { // 앞으로 k 번째 저장 바로 뒤에 죽음. 저장이 일어나게 여러 일을 함께 함
      const me = app, k = me.fuse = 1 + Math.floor(rand() * 14), blown = new Promise((r) => { me.blown = r; });
      for (let i = 0; i < 4 && !me.dead; i++) {
        await Promise.race([ops[pick(['start', 'note', 'noteLive', 'finish', 'approve', 'answer', 'free', 'regret'])][1]().catch(() => {}), blown]);
        await Promise.race([nap(rand() * 8), blown]);
      }
      if (!me.dead) { me.snap = structuredClone(data); died(me.snap); }
      kill(); away(); await start(some()); return k;
    }],
    gone: [0.8, async () => { // 남에게 넘어감(가끔 곧 돌아옴)·안 함. 남은 지시는 말하고 기록에 남겨야 해요
      const id = pick(IDS); if (!alive(id)) return null;
      const x = task(id), w = want.get(id), off = rand() < 0.4; if (w.main) w.main.maybe = true; if (w.more) Object.assign(w, { more: 0, may: true });
      Object.assign(x, off ? { status: 'dropped' } : { ownerId: 2, ownerName: '박동료', ownerAt: new Date().toISOString() }, { revision: x.revision + 1 }); server.tasksChanged();
      if (!off && rand() < 0.6) { await nap(rand() * 12); Object.assign(x, { ownerId: 1, ownerName: ME.name, ownerAt: new Date().toISOString(), revision: x.revision + 1 }); server.tasksChanged(); }
      return `${id}${off ? ' 안 함' : alive(id) ? ' 갔다 옴' : ' 넘어감'}`;
    }],
    auto: [0.5, async () => { server.room.flow = !server.room.flow; server.broadcast('room.changed', server.room); return server.room.flow ? '켬' : '끔'; }],
    relogin: [0.6, async () => { // 걸어 둔 줄은 거두고, 지시는 남겨요
      app.orch.setUser(null); IDS.forEach(drop); await nap(rand() * 5); app.orch.setUser(ME);
      app.orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true }])));
      await app.orch.sync().catch(() => {}); return 1;
    }],
  };
  /** 꺼져 있는 사이 다른 사람이 할 일을 고침 */
  function away() { if (cards && rand() < 0.3) { plain = !plain; trace.push(`카드 까닭 ${plain ? '없음' : '있음'}`); } const id = pick(IDS); if (rand() < 0.3 && task(id).status === 'todo') { task(id).note = `고침${made}`; task(id).revision += 1; task(id).fixed = task(id).revision; trace.push(`edit ${id}`); } }
  function same(when) { // 메모리의 줄(실행 자리를 기다리는 것도)과 파일의 줄
    if (!app.orch.flow.loaded.has(1)) return; // 다시 켠 뒤 채널을 아직 읽지 못함
    const a = app.orch.flow.active.get(1), ahead = a?.kind === 'work' && a.asked && !a.started && !a.cancelled ? [a.taskId] : [];
    const mem = JSON.stringify([...ahead, ...(app.orch.flow.queued.get(1) || []).map((q) => q.taskId)]), disk = JSON.stringify((file().line || []).map((q) => q.taskId));
    if (mem !== disk) bad.push(`메모리와 파일의 줄이 어긋남(${when}) ${mem} ${disk}`);
  }
  const total = Object.values(ops).reduce((n, [k]) => n + k, 0);
  try {
    await start();
    for (let i = 0; i < steps && !bad.length; i++) {
      let at = rand() * total; const [name, [, run]] = Object.entries(ops).find(([, [k]]) => (at -= k) < 0);
      trace.push(`> ${name}`); const r = await run(); if (r == null) trace.pop(); else trace.push(String(r));
      await nap(rand() < 0.4 ? rand() * 3 : 6 + rand() * 10);
      same(name);
    }
    trace.push('> drain'); app.calm = true; if (!app.orch.flow.loaded.has(1)) await app.orch.sync();
    for (let i = 0, calm = 0; i < 120 && calm < 3 && !bad.length; i++) {
      await app.orch.flow.sweep(); // 읽지 못한 채널은 앱이 때마다 다시 봐요
      free(); app.cards[0]?.say('run'); await ops.finish[1](); await nap(8); await ops.approve[1](); await nap(12);
      const f = app.orch.flow; calm = !app.runs.length && !app.cards.length && !state().results.length && !f.starting.has(1) && !f.active.has(1) && !lineIds().length ? calm + 1 : 0;
    }
    same('끝');
    if (lineIds().length) bad.push(`영영 기다림 ${lineIds()}`);
    if (file().doing) bad.push('낡은 doing');
    const why = (id) => heldIds().includes(id) || told.some((x) => x.includes(`할일${id}번`)) || data.log.some((e) => ['error', 'session'].includes(e.type) && (e.flowTaskId === id || String(e.text).includes('offline'))) || told.some((x) => /시작하지 못했/.test(x));
    for (const [id, w] of want) if (w.main && !w.main.maybe && alive(id) && !why(id)) bad.push(`말없이 사라짐 ${id}`);
    for (const id of IDS) if (!alive(id) && file().carried?.[id]) bad.push(`할 수 없는 할 일에 지시가 남음 ${id}`);
    for (const id of state().noted) if (!alive(id)) bad.push(`할 수 없는 할 일에 다시 시작한다고 함 ${id}`);
    for (const n of notes) {
      const left = (file().carried?.[n.id] || []).some((x) => (x.text || x).includes(n.text)), lost = data.log.some((e) => e.type === 'session' && String(e.text).includes(n.text));
      if (n.ok && !n.seen && !left && !lost) bad.push(`지시를 잃음 ${n.id} ${n.text}`);
      if (n.seen && lost) bad.push(`실행하지 못했다고 하고 보냄 ${n.id} ${n.text}`);
      if (n.seen > 1) bad.push(`지시를 두 번 함 ${n.id} ${n.text}`);
      if (data.log.filter((e) => e.type === 'me' && String(e.text) === n.text).length > 1) bad.push(`지시가 기록에 두 줄 ${n.text}`);
    }
  } finally { app?.orch.stop(); if (app) kill(); rmSync(base, { recursive: true, force: true }); }
  return { bad, trace, runs };
}

const FROM = Number(process.env.LINE_FROM || 1), N = Number(process.env.LINE_N || 24);
test(`무작위 차례 ${N}번: 걸어 둔 할 일이 원하지 않게·두 번 시작하거나, 말없이 사라지거나, 영영 기다리지 않음`, async (ctx) => {
  const found = new Map(); let runs = 0;
  for (let seed = FROM; seed < FROM + N; seed++) {
    const r = await play(seed); runs += r.runs;
    for (const b of r.bad) { const key = b.replace(/\d+/g, '#'); const x = found.get(key) || { n: 0, seeds: [] }; x.n += 1; x.seeds.push(seed); if (!x.trace || r.trace.length < x.trace.length) Object.assign(x, { b, seed, trace: r.trace }); found.set(key, x); }
  }
  ctx.diagnostic(`시작 ${runs}번`);
  assert.ok(runs > N, '정말 시작함');
  assert.equal(found.size, 0, [...found.values()].map((x) => `${x.b} (${x.n}번, seed ${x.seeds.slice(0, 5)}, 아래는 ${x.seed})\n  ${x.trace.join(' ')}`).join('\n'));
});
