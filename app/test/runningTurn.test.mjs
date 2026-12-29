// 차례가 도는 동안 화면이 보는 것: 계획을 진행하며 고른 승인 방식이 그 순간 칩에 보이고(S2A-59), 채널을 떠나면 하던 일도 멈춘다고 셈(S2A-62).
// 진짜 조정부(orchestrator)에 실행부만 흉내 내, 차례가 끝나지 않은 채로 봐요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createI18n } from '../core/i18n/index.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { stopsLine } from '../src/lib/roomExit.js';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const root = mkdtempSync(join(tmpdir(), 'running-turn-'));
after(() => rmSync(root, { recursive: true, force: true }));
const me = { id: 1, name: '나' };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const until = async (ok) => { for (let i = 0; i < 6000; i++) { if (ok()) return; await new Promise((r) => { setTimeout(r, 5); }); } assert.fail('기다리던 일이 없음'); };

/** turn(실행부가 받은 것): 차례가 도는 동안 할 일. 돌려준 약속이 풀릴 때까지 차례가 끝나지 않아요 */
function world(t, ai, turn) {
  const dir = mkdtempSync(join(root, 'w-')), folder = join(dir, 'work'); mkdirSync(folder);
  const run = async (o) => { const sid = o.sessionId || o.threadId || 'S1'; o.onSession?.(sid); const r = await turn(o); return { ...(r?.modes ? { modes: r.modes } : {}), text: '답', sessionId: sid, threadId: sid, parts: [], refs: [] }; };
  const store = new SoloStore(join(dir, 'solo-meta')); store.setScope('http://test.local', me.id);
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai }], flow: false, title: '결제' });
  const disk = fakeDisk({ folder });
  const orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, undoDir: join(dir, 'undo'), askApproval: async () => 'deny',
    deps: {
      store: disk.store, logs: disk.logs, codexOwn: async () => '', claudeUserMode: () => '', ownAccess: { codex: async () => ({}) }, codexApi: { terminals: async () => [], running: () => [], clean: async () => ({ ended: [], all: true }) },
      workspaces: new Workspaces({ root: () => join(dir, 'app'), server: () => 'http://test.local', userId: () => me.id }), runners: { claude: run, codex: run, acp: run },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, chats: new AgentChats(join(dir, 'chats')), api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [] }, home: dir, confirm: async () => ({ ok: true }) },
    },
  });
  orch.on('error', () => {});
  orch.checkConsent = async () => {};
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, kiro: { available: true, connected: true, login: 'local' }, ...(PLAN[ai] ? {} : { [ai]: { available: true, connected: true, login: 'local' } }) });
  orch.localAgentAllowed = () => true;
  orch.roomAi.set(1, ai);
  server.attach(me.id, orch);
  t.after(() => orch.stop());
  return { orch, folder, server };
}

const PLAN = { claude: { permission: 'plan' }, codex: { approval: 'auto', collab: 'plan' }, kiro: { approval: '', config: { mode: 'plan' } } };
/** 계획 카드의 [진행하기]가 실행부에서 부르는 길: Claude 는 claudeLive.planned, Codex 는 onMode({ picked }), ACP 는 onModes */
const GO = {
  claude: (orch, scope) => orch.claudeLive.onPlan(scope, 'acceptEdits'),
  codex: (orch, scope, o) => o.onMode({ access: { sandbox: 'workspace-write', approvalPolicy: 'on-request' }, plan: false, picked: { approval: 'auto', collab: '' } }),
  kiro: (orch, scope, o) => o.onModes({ mode: 'default' }),
};
const NOW = { claude: (x) => x.permission === 'acceptEdits', codex: (x) => x.collab === '' && x.approval === 'auto', kiro: (x) => x.config?.mode === 'default' };

for (const ai of ['claude', 'codex', 'kiro']) for (const where of ['에이전트 작업', '채널 작업 공간']) {
  test(`${ai} ${where}: [진행하기]를 누른 순간 고른 방식이 적히고 칩을 다시 읽으라고 알림(차례는 아직 도는 중)`, async (t) => {
    let end, scope = 1, seen = 0; const hold = new Promise((ok) => { end = ok; });
    const w = world(t, ai, async (o) => { seen += 1; GO[ai](w.orch, scope, o); await hold; });
    const told = [];
    w.orch.on('options', (...a) => told.push(a));
    let done;
    if (where === '에이전트 작업') {
      scope = await w.orch.solo.create(ai, w.folder);
      await w.orch.solo.keepOptions(scope, PLAN[ai]);
      done = w.orch.solo.chat(await w.orch.solo.prepare(scope), '계획을 세워 줘');
    } else {
      await w.orch.openWorkspace(1);
      w.orch.pickRoomOptions(1, ai, PLAN[ai]);
      done = w.orch.chat(1, '계획을 세워 줘');
    }
    await until(() => seen > 0);
    assert.ok(w.orch.running.has(scope), '아직 도는 중');
    assert.deepEqual(told, [[scope, ai]]);
    assert.ok(NOW[ai](w.orch.pickedOptions(scope, ai)), JSON.stringify(w.orch.pickedOptions(scope, ai)));
    // 이어 도는 사이 다시 고르면 그것이 마지막이에요: 차례가 끝나며 [진행하기] 때의 방식으로 되돌리지 않음
    if (where === '에이전트 작업') await w.orch.solo.keepOptions(scope, PLAN[ai]); else w.orch.pickRoomOptions(1, ai, PLAN[ai]);
    const picked = w.orch.pickedOptions(scope, ai);
    end(); await done;
    assert.deepEqual(w.orch.pickedOptions(scope, ai), picked, '끝난 뒤에도 그대로');
  });
}

test('ACP: 사람이 허용한 모드 바꾸기는 차례가 끝나기 전에 알리고, 거절하면 알리지 않음', async () => {
  const fake = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [fake], { cwd, env: { ...process.env, FAKE_ACP_SHAPE: 'opencode2' }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  try {
    for (const [answer, want] of [['deny', []], ['once', [{ mode: 'vibe' }]]]) {
      const told = []; let over = false;
      const r = await pool.run({ agent: 'opencode2', cwd: root, prompt: '모드 바꾸기', scope: `m-${answer}`, askApproval: async () => answer, onModes: (m) => { assert.equal(over, false); told.push(m); } });
      over = true;
      assert.deepEqual(told, want, answer);
      assert.equal(r.modes, undefined, '이미 알린 것은 답에 다시 싣지 않음');
    }
  } finally { pool.closeAll(); }
});

const fakeAcp = (t) => {
  const fake = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [fake], { cwd, env: { ...process.env, FAKE_ACP_SHAPE: 'opencode2' }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  t.after(() => pool.closeAll());
  return pool;
};
// [에이전트가 이어 바꾼 것, 알린 것(차례대로), 마지막 모드]. 처음 모드는 build, 허용하면 vibe
const BACK = [
  ['build', [{ mode: 'vibe' }, { mode: 'build' }], 'build'],
  ['plan,build', [{ mode: 'vibe' }, { mode: 'plan' }, { mode: 'build' }], 'build'],
  ['build,vibe,build', [{ mode: 'vibe' }, { mode: 'build' }, { mode: 'vibe' }, { mode: 'build' }], 'build'],
  ['build,vibe', [{ mode: 'vibe' }, { mode: 'build' }, { mode: 'vibe' }], 'vibe'],
  ['모델=anthropic/claude-sonnet-4-5,build', [{ mode: 'vibe' }, { mode: 'build' }], 'build'], // 모델은 사람이 허용한 모드 바꾸기가 아니라 적지 않음
];

test('ACP: 허용한 뒤 같은 차례에서 원래 모드로 돌아오면 돌아온 값을 다시 알림(두 번 오가도, 중간에 끊겨도, 다른 설정이 바뀌어도)', async (t) => {
  const pool = fakeAcp(t);
  for (const [steps, want, last] of BACK) for (const cut of [false, true]) {
    const told = [], stop = new AbortController(), why = `${steps} ${cut ? '끊김' : '끝까지'}`;
    const run = pool.run({ agent: 'opencode2', cwd: root, prompt: `모드 바꾸기 모드 차례:${steps} ${cut ? '끊길 때까지' : ''}`, scope: `b-${why}`, askApproval: async () => 'once', signal: stop.signal, onModes: (m) => told.push(m), onPart: () => { if (cut && told.length === want.length) stop.abort(); } });
    if (cut) await assert.rejects(run, (e) => e.code === 'stopped', why);
    else assert.equal((await run).modes, undefined, why);
    assert.deepEqual(told, want, why);
    assert.deepEqual(told.at(-1), { mode: last }, why);
  }
});

for (const where of ['에이전트 작업', '채널 작업 공간']) {
  test(`ACP ${where}: 원래 모드로 돌아온 차례 뒤에 넓은 모드가 적힌 채 남지 않음(끝까지·끊김)`, async (t) => {
    const pool = fakeAcp(t);
    for (const cut of [false, true]) {
      let modes = 0, stop;
      const w = world(t, 'kiro', (o) => pool.run({ ...o, agent: 'opencode2', scope: `${where}-${cut}`, sessionId: '', askApproval: async () => 'once', onModes: (m) => { o.onModes(m); modes += 1; if (cut && modes === 2) setTimeout(stop, 50); } }));
      const said = `모드 바꾸기 모드 차례:build ${cut ? '끊길 때까지' : ''}`;
      let scope = 1;
      if (where === '에이전트 작업') {
        scope = await w.orch.solo.create('kiro', w.folder);
        stop = () => w.orch.cancel(scope);
        await w.orch.solo.chat(await w.orch.solo.prepare(scope), said).catch(() => {});
      } else {
        await w.orch.openWorkspace(1);
        stop = () => w.orch.cancel(1);
        await w.orch.chat(1, said).catch(() => {});
      }
      assert.equal(modes, 2);
      assert.equal(w.orch.pickedOptions(scope, 'kiro').config?.mode, 'build', cut ? '끊김' : '끝까지');
    }
  });
}

// ── 도는 중에 사람이 칩에서 모드를 고름: 차례가 끝나도, 에이전트가 늦게 답해도, 적힌 값은 마지막에 고른 것 ──
// [처음, 허용하고 바뀌는 모드, 사람이 고르는 모드]. 좁은 데서 시작한 것과 넓은 데서 시작한 것
const KINDS = { cursor: ['modes', ['plan', 'agent', 'ask'], ['agent', 'plan', 'ask']], copilot: ['config', ['plan', 'agent', 'standard'], ['agent', 'plan', 'standard']], gemini: ['modes', ['plan', 'autoEdit', 'default'], ['autoEdit', 'plan', 'default']], kiro: ['both', ['plan', 'vibe', 'spec'], ['vibe', 'plan', 'spec']] };
const PLACES = ['에이전트 작업', '채널 작업 공간', '가져온 작업이 있는 채널'];
/** 사람이 고르는 길은 main.mjs 와 같아요: 먼저 적고, 그다음 도는 세션에 넣음. → { stored, real, run } */
async function pickWhile(t, ai, where, { modes, only, sets, steps, picks, stop = false }) {
  let child;
  const pool = new AcpPool({ allowRisky: () => true, spawnAgent: (_a, cwd) => (child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/fake-acp-modes.mjs', import.meta.url))], { cwd, env: { ...process.env, FAKE_MODES: modes.join(','), FAKE_ONLY: only, FAKE_SETS: sets }, stdio: ['pipe', 'pipe', 'pipe'] })) });
  t.after(() => pool.closeAll());
  let said = false, key = '', scope = 1;
  const w = world(t, ai, (o) => { key = o.scope; return pool.run({ ...o, agent: ai, sessionId: '', askApproval: async () => 'once', onPart: (...x) => { said ||= JSON.stringify(x).includes('고르세요'); o.onPart?.(...x); } }); });
  if (where === '에이전트 작업') scope = await w.orch.solo.create(ai, w.folder); else await w.orch.openWorkspace(1);
  const save = async (o) => { if (where === '에이전트 작업') await w.orch.solo.keepOptions(scope, o); else w.orch.pickRoomOptions(1, ai, o); };
  if (where === '가져온 작업이 있는 채널') w.orch.holdRoomMode(1, ai, { config: { mode: modes[0] } }); else await save({ config: { mode: modes[0] } });
  const ask = `차례:${JSON.stringify(steps)}`;
  const run = (where === '에이전트 작업' ? w.orch.solo.chat(await w.orch.solo.prepare(scope), ask) : w.orch.chat(1, ask)).catch((e) => e);
  await until(() => said);
  for (const pick of picks) {
    const now = w.orch.pickedOptions(scope, ai), o = pick.model ? { ...now, model: pick.model } : { ...now, config: { ...now.config, mode: pick } };
    await save(o);
    await pool.apply(key, o);
  }
  if (stop) w.orch.cancel(scope);
  await run;
  const agent = () => pool.map.get(key)?.a.settings().find((x) => x.id === 'mode')?.current;
  return { stored: () => w.orch.pickedOptions(scope, ai).config?.mode, agent, answer: () => child.stdin.write('{"jsonrpc":"2.0","method":"late/answer"}\n') };
}
const SAY = { say: '고르세요' };
/** 가짜 에이전트를 띄우는 일은 여섯씩 함께 */
const six = async (list, fn) => { const left = list.values(); await Promise.all(Array.from({ length: 6 }, async () => { for (const x of left) await fn(...x); })); };

for (const [ai, [only, ...ways]] of Object.entries(KINDS)) {
  test(`ACP ${ai}: 도는 중에 고른 모드는 에이전트가 차례가 끝난 뒤에야 답해도 그대로(돌아온 뒤·바뀐 채·두 번 고름·멈춤)`, async (t) => {
    const all = PLACES.flatMap((where) => ways.flatMap(([first, wide, pick]) => [
      ['돌아온 뒤', [{ ask: 1 }, { set: wide }, { set: first }, SAY, { sets: 1 }], [pick]],
      ['바뀐 채', [{ ask: 1 }, { set: wide }, SAY, { sets: 1 }], [pick]],
      ['두 번 고름', [{ ask: 1 }, { set: wide }, SAY, { sets: 1 }], [pick, first]],
      ['멈춤', [{ ask: 1 }, { set: wide }, SAY, { sets: 1 }, { hold: 1 }], [pick], true],
    ].map((how) => [where, [first, wide, pick], ...how])));
    await six(all, async (where, modes, name, steps, picks, stop) => {
      const why = `${where} · ${modes} · ${name}`, last = picks.at(-1);
      const r = await pickWhile(t, ai, where, { modes, only, sets: 'late', steps, picks, stop });
      assert.equal(r.stored(), last, why);
      if (stop) return;
      r.answer();
      await until(() => r.agent() === last);
      assert.equal(r.stored(), last, `${why}: 늦은 답이 온 뒤`);
    });
  });
}

test('ACP: 도는 중에 고른 모드를 에이전트가 거절하면 실제 값이 적히고, 실제 값이 더 넓으면 고른 값이 남음. 쉬는 때에 받아 주면 고른 값', async (t) => {
  await six(PLACES.map((x) => [x]), async (where) => {
    const go = (ai, modes, sets) => pickWhile(t, ai, where, { modes, only: KINDS[ai][0], sets, steps: [{ ask: 1 }, { set: modes[1] }, SAY, { sets: 1 }], picks: [modes[2]] });
    assert.equal((await go('cursor', ['plan', 'agent', 'ask'], 'refuse')).stored(), 'agent', where);
    assert.equal((await go('kiro', ['vibe', 'plan', 'spec'], 'refuse')).stored(), 'plan', where);
    assert.equal((await go('gemini', ['plan', 'yolo', 'default'], 'refuse')).stored(), 'default', `${where}: 묻지 않는 모드로 되돌리지 않음`);
    const r = await go('cursor', ['plan', 'agent', 'ask'], 'refuse-busy');
    assert.deepEqual([r.stored(), r.agent()], ['ask', 'ask'], where);
  });
});

test('ACP: 사람이 고른 뒤 에이전트가 허용한 바꾸기를 늦게 하거나 스스로 바꾸면 차례가 도는 동안에도 고른 모드로 되돌림', { timeout: 60_000 }, async (t) => {
  await six(PLACES.flatMap((where) => Object.entries(KINDS).map(([ai, [only, modes]]) => [where, ai, only, modes])), async (where, ai, only, [first, wide, pick]) => {
    const go = (steps) => pickWhile(t, ai, where, { modes: [first, wide, pick], only, sets: 'ok', steps, picks: [pick] });
    // sets: 2 는 그 차례 안에 고른 값이 다시 왔을 때만 지나가요
    for (const [name, steps] of [['허용한 바꾸기가 늦음', [{ ask: 1 }, SAY, { sets: 1 }, { set: wide }, { sets: 2 }]], ['스스로 바꿈', [SAY, { sets: 1 }, { set: wide }, { sets: 2 }]]]) {
      const r = await go(steps);
      assert.deepEqual([r.stored(), r.agent()], [pick, pick], `${ai} ${where}: ${name}`);
    }
  });
});

test('ACP: 고른 뒤 모드 바꾸기를 다시 허용하면 에이전트의 모드가 적히고, 모델만 고치면 에이전트가 바꾼 모드가 되돌아가지 않음', async (t) => {
  await six(PLACES.flatMap((where) => Object.entries(KINDS).map(([ai, [only, modes]]) => [where, ai, only, modes])), async (where, ai, only, [first, wide, pick]) => {
    const base = { modes: [first, wide, pick], only, sets: 'ok' };
    const again = await pickWhile(t, ai, where, { ...base, steps: [{ ask: 1 }, { set: wide }, SAY, { sets: 1 }, { ask: 1 }, { set: wide }], picks: [pick] });
    assert.equal(again.stored(), wide, `${ai} ${where}: 다시 허용`);
    // 고른 것이 거절된 뒤 다시 허용함: 에이전트는 이미 그 모드라 바뀌었다는 알림이 없어도 실제 값이 적힘
    const refused = await pickWhile(t, ai, where, { ...base, sets: 'refuse', steps: [{ ask: 1 }, { set: wide }, SAY, { sets: 1 }, { ask: 1 }], picks: [pick] });
    assert.deepEqual([refused.stored(), refused.agent()], [wide, wide], `${ai} ${where}: 거절된 뒤 다시 허용`);
    const alone = await pickWhile(t, ai, where, { ...base, steps: [{ ask: 1 }, { set: wide }, SAY, { sets: 1 }, { set: first }, { set: wide }], picks: [pick] });
    assert.equal(alone.stored(), pick, `${ai} ${where}: 고른 뒤 허용 없이 스스로 바꾼 것은 적지 않음`);
    if (only === 'modes') return; // 모델 설정이 없는 모양
    const model = await pickWhile(t, ai, where, { ...base, steps: [{ ask: 1 }, SAY, { ask: 1 }, { set: wide }], picks: [{ model: 'big' }] });
    await until(() => model.agent() === wide);
    assert.equal(model.stored(), wide, `${ai} ${where}: 모델만 고침`);
  });
});

test('앱(main.mjs)이 그 알림을 Mac 창과 보고 있는 폰에 이음(에이전트 작업은 key, 채널은 roomId)', () => {
  const main = read('electron/main.mjs');
  assert.match(main, /orchestrator\.on\('options', \(scope, ai\) => \{ send\('ai:options', \{ ai, \.\.\.\(isSolo\(scope\) \? \{ key: scope \} : \{ roomId: scope \}\) \}\); remoteAi\.optionsChanged\(scope\); \}\);/);
  assert.match(main, /if \(scope && scope\.use !== 'bot'\) remoteAi\.optionsChanged\(scope\.key \|\| scope\.roomId\);/, 'Mac 에서 직접 바꿔도 폰의 칩이 따라옴');
  const phone = main.split('async function remoteScopeOptions(')[1].split('\n}\n')[0];
  const at = ['await saveScopeOptions(', "send('ai:options', { ai, ...where });", 'remoteAi.optionsChanged(where.key || where.roomId);', 'await applyPicked('].map((x) => phone.indexOf(x));
  assert.ok(at[0] > 0); assert.deepEqual(at, [...at].sort((a, b) => a - b), '폰에서 바꾸면 적은 바로 뒤에 다른 폰에도');
});

for (const ai of ['claude', 'codex', 'kiro']) {
  test(`${ai}: 답하는 중에 채널을 떠나면 하던 일도 멈춘다고 셈. 워크스페이스째로 떠나면 일하는 중인 수로`, async (t) => {
    let end, seen = 0; const hold = new Promise((ok) => { end = ok; });
    const w = world(t, ai, async () => { seen += 1; await hold; });
    await w.orch.openWorkspace(1);
    const conn = w.orch.conn, api = conn.api.bind(conn);
    conn.api = async (...a) => (/^\/api\/rooms\?ids=/.test(a[1]) ? { rooms: [{ id: 1, spaceId: 9 }] } : api(...a));
    assert.deepEqual(await w.orch.leaveStops([1]), { jobs: 0, repeats: 0 });
    const done = w.orch.chat(1, '고쳐 줘');
    await until(() => seen > 0);
    const cut = await w.orch.leaveStops([1]);
    assert.deepEqual(cut, { work: true, jobs: 0, repeats: 0 });
    assert.equal(stopsLine(cut), '하던 일이 멈춰요.');
    assert.deepEqual(await w.orch.leaveStops([1, 2]), { work: 1, jobs: 0, repeats: 0 });
    const space = await w.orch.spaceStops(9);
    assert.deepEqual(space, { work: 1, jobs: 0, repeats: 0 });
    assert.equal(stopsLine({ ...space, jobs: 2 }), '일하는 중인 작업 1개와 백그라운드 작업 2개가 멈춰요.');
    assert.deepEqual(await w.orch.spaceStops(4), { jobs: 0, repeats: 0 }, '다른 워크스페이스');
    assert.deepEqual(await w.orch.stopsIn([1]), { jobs: 0, repeats: 0 }, '새 작업·플랫폼 바꾸기 창은 일하는 중에 열리지 않아 그대로');
    end(); await done;
    assert.deepEqual(await w.orch.leaveStops([1]), { jobs: 0, repeats: 0 });
  });
}

test('Codex: 답하는 차례가 기다리는 명령은 하던 일이라 백그라운드 작업으로 또 세지 않고, 앞 차례가 남긴 명령만 셈', async (t) => {
  let end, seen = 0; const hold = new Promise((ok) => { end = ok; });
  const w = world(t, 'codex', async () => { seen += 1; await hold; });
  await w.orch.openWorkspace(1);
  const done = w.orch.chat(1, '빌드해 줘');
  await until(() => seen > 0);
  w.orch.codexApi.turns = () => ['turn-now'];
  w.orch.termRuns = new Map([['c1', { turn: 'turn-now' }], ['c2', { turn: 'turn-old' }]]);
  w.orch.termBoards.set(1, [{ id: 'c1', kind: 'terminal', state: 'running' }, { id: 'c2', kind: 'terminal', state: 'running' }]);
  const cut = await w.orch.leaveStops([1]);
  assert.deepEqual(cut, { work: true, jobs: 1, repeats: 0 });
  assert.equal(stopsLine(cut), '하던 일과 백그라운드 작업 1개가 멈춰요.');
  end(); await done;
});
