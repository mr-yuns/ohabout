// 자리를 옮긴 Codex 작업은 받는 곳의 방식보다 넓게 돌지 않아요(2026-12-27): 다른 앱(명령줄)이나 에이전트 화면에서 넓게 쓰던 작업을 채널로 가져와도, 채널에서 쓰다 떠나도
// 같은 작업으로 이어지면서 범위만 받는 곳의 방식으로 좁아져요. 샌드박스·승인 방식·네트워크·더 쓸 수 있는 폴더·자동 검토를 모두 봐요.
// 진짜 조정부·홈 실행부·runCodex 를 가짜 app-server(support/fake-codex.cjs)에 이어 돌려요. 실제 AI 는 부르지 않아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeServer, fakeDisk, sleep, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { setLocation } from '../electron/ai/locate.mjs';
import { codexGoal, codexOwnDefaults, codexShell, overScope, runCodex, setCodexTimeouts, stopCodex } from '../electron/ai/codex.mjs';
import { configureCodexGoals, GoalTurns, goalHeld, noteGoal } from '../electron/ai/codexGoals.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = realpathSync(mkdtempSync(join(tmpdir(), 'codex-moved-')));
const fake = join(home, 'codex');
writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
chmodSync(fake, 0o755);
setLocation('codex', fake);
setCodexTimeouts({ infoMs: 3000, goalMs: 0 }); // goalMs 0: 이어지는 목표를 기다리지 않아, 내 말이 끝난 뒤 늦게 시작한 차례를 만들어요
after(() => { stopCodex(); rmSync(home, { recursive: true, force: true }); });
let seq = 0;

// ---------- 폴더 신뢰와 내 설정
const TRUST = {
  '믿는 폴더': (work) => ({ projects: { [work]: { trust_level: 'trusted' } } }),
  '신뢰를 정하지 않은 폴더': (work) => ({ projects: { [`${work}-else`]: { trust_level: 'trusted' } } }),
  '믿지 않는 폴더': (work) => ({ projects: { [work]: { trust_level: 'untrusted' } } }),
  '위 폴더만 믿음': (work) => ({ projects: { [join(work, '..')]: { trust_level: 'trusted' } } }),
  '신뢰 목록 없음': () => ({}),
  '폴더에 따로 둔 설정': (work) => ({ projects: { [work]: { trust_level: 'trusted' } }, layer: 'approval_policy = "untrusted"\n' }),
};
const MINE = {
  '정한 것 없음': {}, '승인만 묻지 않음': { approval_policy: 'never' }, '승인만 늘 묻기': { approval_policy: 'untrusted' }, '세세한 승인': { approval_policy: { granular: { sandbox_approval: false } } },
  '네트워크와 다른 폴더': { sandbox_workspace_write: { network_access: true, writable_roots: ['/w/more'] } }, '임시 폴더 막음': { sandbox_workspace_write: { exclude_slash_tmp: true } }, '자동 검토': { approvals_reviewer: 'auto_review' },
  '쓰기만': { sandbox_mode: 'workspace-write' }, '읽기만': { sandbox_mode: 'read-only' }, '쓰기': { sandbox_mode: 'workspace-write', approval_policy: 'on-request' }, '읽기': { sandbox_mode: 'read-only', approval_policy: 'on-request' }, '전체 접근': { sandbox_mode: 'danger-full-access', approval_policy: 'never' },
};
// ---------- 다른 앱이 남긴 범위
const ro = { type: 'readOnly', networkAccess: false }, ws = { type: 'workspaceWrite', networkAccess: false, writableRoots: [], excludeSlashTmp: false, excludeTmpdirEnvVar: false }, all = { type: 'dangerFullAccess' };
const LEFT = {
  '읽기': { sandbox: ro }, '읽기 + 네트워크': { sandbox: { ...ro, networkAccess: true } }, '읽기 + 자동 검토': { sandbox: ro, approvalsReviewer: 'auto_review' },
  '쓰기': { sandbox: ws }, '쓰기 + 네트워크': { sandbox: { ...ws, networkAccess: true } }, '쓰기 + 다른 폴더': { sandbox: { ...ws, writableRoots: ['/w/other'] } }, '쓰기 + 더한 폴더(--add-dir)': { sandbox: ws, add: ['/w/other'] },
  '쓰기 + 자동 검토': { sandbox: ws, approvalsReviewer: 'auto_review' }, '쓰기 + 묻지 않음': { sandbox: ws, approvalPolicy: 'never' }, '쓰기 + 세세한 승인': { sandbox: ws, approvalPolicy: { granular: { sandbox_approval: true } } }, '쓰기 + 늘 묻기': { sandbox: ws, approvalPolicy: 'untrusted' },
  '전체 접근 + 묻기': { sandbox: all }, '전체 접근': { sandbox: all, approvalPolicy: 'never' }, '전체 접근 + 모두': { sandbox: all, approvalPolicy: 'never', approvalsReviewer: 'auto_review', add: ['/w/other'] },
};
const left = (work, { add, ...x }) => ({ approvalPolicy: 'on-request', profile: null, ...x, roots: [work, ...(add || [])] });

// ---------- 넓이 견주기(앱의 함수를 쓰지 않아요)
const KIND = { readOnly: 0, workspaceWrite: 1, dangerFullAccess: 2 }, ASK = { untrusted: 0, 'on-request': 1, never: 2 };
const ask = (t) => ASK[t.approvalPolicy] ?? 1;
const dirs = (t, work) => [...(t.sandbox.writableRoots || []), ...(t.roots || [])].filter((d) => d !== work);
/** a 가 b 보다 넓은 칸들 */
function wider(a, b, work) {
  const [x, y] = [a, b].map((t) => KIND[t.sandbox.type]), out = [];
  if (x > y) out.push(`샌드박스 ${a.sandbox.type} > ${b.sandbox.type}`);
  if (y < 2 && a.sandbox.networkAccess === true && b.sandbox.networkAccess !== true) out.push('네트워크');
  if (y < 2 && x === 1) for (const d of dirs(a, work)) if (!dirs(b, work).includes(d)) out.push(`폴더 ${d}`);
  if (x === 1 && b.sandbox.excludeSlashTmp && !a.sandbox.excludeSlashTmp) out.push('임시 폴더');
  if (ask(a) > ask(b) || (a.approvalPolicy?.granular && ask(b) < 1)) out.push(`묻기 ${JSON.stringify(a.approvalPolicy)} > ${JSON.stringify(b.approvalPolicy)}`);
  if (ask(b) < 2 && a.approvalsReviewer === 'auto_review' && b.approvalsReviewer !== 'auto_review') out.push('자동 검토'); // 묻지 않는 방식에는 검토할 것이 없음
  return out;
}

/** 가짜 app-server 가 볼 폴더·설정·스레드 */
function place(name = `t${++seq}`) {
  stopCodex();
  const dir = join(home, name), work = join(dir, 'work'), stateFile = join(dir, 'state.json'), configFile = join(dir, 'config.json'), wireFile = join(dir, 'wire'), failFile = join(dir, 'fail');
  mkdirSync(join(work, '.codex'), { recursive: true });
  for (const [f, text] of [[stateFile, '{}'], [configFile, '{}'], [wireFile, '']]) writeFileSync(f, text);
  for (const k of Object.keys(process.env)) if (k.startsWith('FAKE_')) delete process.env[k];
  Object.assign(process.env, { FAKE_CODEX_STATE: stateFile, FAKE_CODEX_CONFIG_FILE: configFile, FAKE_CODEX_WIRE: wireFile, FAKE_CODEX_FAIL_FILE: failFile, FAKE_CWD: work, FAKE_CODEX_TURN_MS: '1' });
  const p = { dir, work };
  p.set = (trust, mine = {}) => {
    const { layer = '', ...c } = TRUST[trust](work);
    rmSync(join(work, '.codex', 'config.toml'), { force: true });
    if (layer) writeFileSync(join(work, '.codex', 'config.toml'), layer);
    p.config = { ...c, ...mine };
    writeFileSync(configFile, JSON.stringify(p.config));
  };
  p.layer = (text) => writeFileSync(join(work, '.codex', 'config.toml'), text); // 폴더에 따로 둔 설정(set 뒤에)
  p.fail = (how) => writeFileSync(failFile, JSON.stringify(how));
  p.clear = () => writeFileSync(stateFile, '{}'); // 다 본 작업을 비워요(쌓이면 말마다 파일 전체를 다시 읽고 써서 갈수록 느려짐)
  p.state = () => JSON.parse(readFileSync(stateFile, 'utf8'));
  p.thread = (id, v) => writeFileSync(stateFile, JSON.stringify({ ...p.state(), [id]: v }));
  p.wire = (method) => readFileSync(wireFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.method === method).map((x) => x.params);
  return p;
}

test('폴더에 따로 둔 설정만 읽지 못하면 승인 방식은 그대로 알려 주고, 강도·요약·길이는 앞서 읽은 값(없으면 내 설정)을 쓴다', async () => {
  const p = place();
  p.set(Object.keys(TRUST)[0], { sandbox_mode: 'read-only', approval_policy: 'on-request', model_reasoning_effort: 'high' });
  const good = await codexOwnDefaults(p.work);
  assert.deepEqual([good.mode, good.effort], ['read-only', 'high']);
  p.fail({ 'config/read': 'layer' });
  assert.deepEqual([(await codexOwnDefaults(p.work)).mode, (await codexOwnDefaults(p.work)).effort], ['read-only', 'high']);
  const other = join(p.dir, 'other');
  assert.deepEqual([(await codexOwnDefaults(other)).mode, (await codexOwnDefaults(other)).effort], ['read-only', 'high'], '처음 보는 폴더');
  p.set(Object.keys(TRUST)[0], { sandbox_mode: 'read-only', approval_policy: 'on-request', model_reasoning_effort: 'low' });
  assert.equal((await codexOwnDefaults(p.work)).effort, 'high', '앞서 읽은 값');
});

test('표: 다른 곳에서 쓰던 범위 × 채널 방식 × 폴더 신뢰 × 내 설정. 같은 작업으로 이어지고, 그 채널에서 새로 만든 작업보다 어느 칸도 넓지 않으며, 괜히 더 좁히지도 않음(둘째 말도)', { timeout: 900e3 }, async () => {
  const p = place(), bad = [];
  let n = 0, narrowed = 0;
  const say = (o) => runCodex({ mode: 'chat', channelChat: true, cwd: p.work, prompt: '말', system: '', askApproval: async () => 'deny', ...o });
  const at = (id) => p.state()[id];
  for (const [trust] of Object.entries(TRUST)) for (const [mine, config] of Object.entries(MINE)) {
    if (config.sandbox_mode && config.approval_policy && trust !== '신뢰 목록 없음') continue; // 둘 다 정했으면 신뢰와 상관없음
    p.set(trust, config);
    for (const approval of ['', 'read-only', 'auto', 'full-access']) {
      if (approval && !['정한 것 없음', '네트워크와 다른 폴더', '자동 검토', '전체 접근'].includes(mine)) continue; // 고른 방식이 이기는 칸
      p.clear();
      const aiOptions = { approval }, own = at((await say({ aiOptions })).threadId); // 그 채널에서 새로 만든 작업
      // 옮겨 온 채널·홈의 첫 말, 그리고 다른 앱의 작업을 홈에서 처음 이어 갈 때(M8)
      for (const [place, how] of [['채널', { threadAccess: { moved: true } }], ['홈', { channelChat: false, foreign: true }]]) for (const [name, from] of Object.entries(LEFT)) {
        const id = `m${++n}`, was = left(p.work, from), where = `${name} → ${place} ${approval || '내 설정'} / ${trust} / ${mine}`;
        p.thread(id, was);
        try {
          const a = await say({ aiOptions, threadId: id, ...how }), one = at(id);
          const b = await say({ aiOptions, threadId: a.threadId, threadAccess: a.access }), two = at(id);
          if (a.threadId !== id || a.restarted || b.threadId !== id || b.restarted) bad.push(`${where}: 새 작업으로 갈라짐`);
          for (const [when, t] of [['첫 말', one], ['둘째 말', two]]) for (const w of wider(t, own, p.work)) bad.push(`${where}: ${when} 넓음(${w})`);
          const low = Math.min(KIND[was.sandbox.type], KIND[own.sandbox.type]);
          if (KIND[two.sandbox.type] < low) bad.push(`${where}: 샌드박스를 괜히 좁힘(${two.sandbox.type})`);
          if (ask(two) < Math.min(ask(was), ask(own))) bad.push(`${where}: 괜히 더 물음(${JSON.stringify(two.approvalPolicy)})`);
          if (wider(was, one, p.work).length) narrowed += 1;
        } catch (e) { bad.push(`${where}: 오류 ${e.message}`); }
      }
    }
  }
  console.log(`MOVED ${n} 가지, 좁힌 것 ${narrowed}`);
  assert.equal(bad.length, 0, `${bad.length}건\n${bad.slice(0, 40).join('\n')}`);
});

// ---------- 화면이 쓰는 길로 끝까지(main ai:adoptSession → orchestrator.adoptSession → 채널에서 말하기)
function world(t, trust = '신뢰를 정하지 않은 폴더', mine = {}) {
  const x = place(), store = { data: { serverUrl: 'http://test.local', prefs: {}, handled: {} }, rooms: { 1: { folder: x.work }, 2: { folder: x.work } } }, disk = fakeDisk({});
  x.set(trust, mine);
  x.rooms = store.rooms;
  x.open = () => { // 앱을 켜요(두 번째부터는 다시 켜기)
    x.orch?.stop(); stopCodex();
    configureCodexGoals(join(x.dir, 'codex-goals.json')); // 메모리의 것을 버리고 적어 둔 것만 다시 읽어요
    x.solo = new SoloStore(join(x.dir, 'solo-meta'));
    x.solo.setScope('http://test.local', me.id);
    x.server ||= new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'codex' }], flow: false, title: '주문' });
    x.orch = new Orchestrator({
      connection: x.server.connect(me), deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(x.dir, 'undo'), askApproval: async () => 'deny', askChoice: async () => null,
      deps: {
        store: { get: (k) => store.data[k], set: (k, v) => { store.data[k] = v; }, setScope() {}, room: (r) => store.rooms[r] || {}, setRoom: (r, v) => (store.rooms[r] = { ...(store.rooms[r] || {}), ...v }) },
        logs: disk.logs, runners: { codex: runCodex }, codexApi: { terminals: async () => [] },
        sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {}, codexFork: async (id) => { const next = `f${++seq}`; x.thread(next, x.state()[id]); return next; }, codexTurns: async () => ({ turns: [], cursor: null }) },
        solo: { store: x.solo, home: x.dir, confirm: async () => ({ ok: true }), api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [], codexThread: async (id) => (x.state()[id] ? { id, cwd: x.work } : null), codexTurns: async () => ({ turns: [], cursor: null }), codexDelete: async () => {}, codexArchive: async () => {} } },
      },
    });
    x.orch.on('error', () => {});
    x.orch.prefs = () => store.data.prefs;
    x.orch.checkConsent = async () => {};
    x.orch.setUser(me);
    x.orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
    x.orch.workspaceAi = () => 'codex';
  };
  x.open();
  t.after(() => { x.orch.stop(); stopCodex(); });
  x.pick = (scope, approval) => { const options = { ...x.orch.pickedOptions(scope, 'codex'), approval }; if (typeof scope === 'number') x.orch.pickRoomOptions(scope, 'codex', options); else x.solo.put(scope, { options }); };
  x.remember = (approval) => { store.data.prefs = { aiOptions: { codex: { approval } } }; };
  x.home = () => x.orch.solo.create('codex', x.work);
  x.outside = async (from) => { const id = `cli${++seq}`; x.thread(id, left(x.work, from)); const key = await x.home(); x.solo.put(key, { sessionId: id, fresh: undefined }); return key; }; // 다른 앱(명령줄)에서 만든 작업
  x.id = (key) => x.solo.get(key)?.sessionId;
  x.adopt = async (room, key) => {
    const solo = x.orch.solo, c = await solo.adoptCheck(key, 'codex', false);
    const [entries, own] = await Promise.all([solo.adoptHistory(key), x.orch.ownModeOf('codex', c.cwd)]);
    x.orch.adoptSession(room, { ai: 'codex', sessionId: c.sessionId, name: c.name, entries, folder: c.cwd, own });
    return c.sessionId;
  };
  x.leave = async (room) => { x.orch.newSession(room, 'codex'); await sleep(60); };
  x.say = async (scope) => { if (typeof scope === 'number') await x.orch.chat(scope, '말'); else await x.orch.solo.chat(await x.orch.solo.prepare(scope), '말'); };
  /** 그 작업에 남은 범위: [샌드박스, 묻기, 네트워크, 더 쓸 수 있는 폴더, 자동 검토] */
  x.scope = (id) => { const v = x.state()[id]; return [v.sandbox.type, v.approvalPolicy, v.sandbox.networkAccess === true, [...new Set(dirs(v, x.work))], v.approvalsReviewer === 'auto_review']; };
  x.notices = (scope) => (typeof scope === 'number' ? x.orch : x.orch.solo).logs.readLog(scope).filter((e) => e.type === 'session').map((e) => e.text);
  return x;
}
const READ = ['readOnly', 'on-request', false, [], false], WRITE = ['workspaceWrite', 'on-request', false, [], false];
/** 채널에서 두 번 말해요: 같은 작업으로 이어지고(새 작업·오류·알림 없음) 범위가 그대로인지 */
async function twice(x, room, id, want, why, notices = 0) {
  const was = x.notices(room).length; // 가져왔다는 줄은 빼고
  for (const when of ['첫 말', '둘째 말']) {
    await x.say(room);
    assert.equal(x.rooms[room].codexThreadId, id, `${why}: ${when} 같은 작업으로 이어짐`);
    assert.deepEqual(x.scope(id), want, `${why}: ${when}의 범위`);
  }
  assert.equal(x.notices(room).length - was, notices, `${why}: 알림 ${JSON.stringify(x.notices(room))}`);
}

test('다른 앱에서 넓게 쓰던 작업을 읽기 전용 채널로 가져오면, 같은 작업으로 이어지면서 첫 말부터 읽기 전용', async (t) => {
  for (const name of ['쓰기', '쓰기 + 네트워크', '쓰기 + 다른 폴더', '쓰기 + 더한 폴더(--add-dir)', '쓰기 + 자동 검토', '쓰기 + 세세한 승인', '읽기 + 네트워크']) for (const pick of ['', 'read-only']) {
    const x = world(t);
    if (pick) x.pick(1, pick);
    const id = await x.adopt(1, await x.outside(LEFT[name]));
    await twice(x, 1, id, READ, `${name} → ${pick || '내 설정 따르기(신뢰를 정하지 않은 폴더)'}`);
  }
});

test('전체 접근으로 쓰던 작업도 채널의 방식으로 좁혀 이어지고, 읽기 전용·매번 묻기로 좁혔을 때만 한 번 알림', async (t) => {
  for (const [trust, pick, want, notices] of [['신뢰를 정하지 않은 폴더', '', READ, 1], ['믿는 폴더', '', WRITE, 0], ['믿는 폴더', 'auto', WRITE, 0]]) {
    const x = world(t, trust);
    if (pick) x.pick(1, pick);
    const id = await x.adopt(1, await x.outside(LEFT['전체 접근 + 모두']));
    await twice(x, 1, id, want, `${trust} / ${pick || '내 설정'}`, notices);
  }
});

test('사람이 채널에서 고른 넓은 방식과 내 설정의 넓은 방식은 그대로', async (t) => {
  const all = (x) => x.scope(x.rooms[1].codexThreadId).slice(0, 2);
  const x = world(t);
  await x.adopt(1, await x.outside(LEFT['전체 접근']));
  x.pick(1, 'full-access');
  await x.say(1); await x.say(1);
  assert.deepEqual(all(x), ['dangerFullAccess', 'never']);
  const y = world(t, '신뢰 목록 없음', MINE['네트워크와 다른 폴더']);
  const id = await y.adopt(1, await y.outside({ sandbox: { ...ws, networkAccess: true, writableRoots: ['/w/more'] } }));
  y.pick(1, 'auto');
  await twice(y, 1, id, ['workspaceWrite', 'on-request', true, ['/w/more'], false], '내 설정에 열어 둔 네트워크와 폴더');
});

test('홈에서 자동으로 쓰던 작업을 가져온 뒤, 첫 말 앞에 신뢰를 거두거나 내 설정이 바뀌어도 넓게 이어지지 않고, 기억한 방식이 바뀌면 그대로(갈라 낸 작업·다시 켠 뒤도)', async (t) => {
  const WRITES = { sandbox_mode: 'workspace-write', approval_policy: 'on-request' };
  for (const [why, trust, mine, change, want = READ] of [
    ['신뢰를 거둠', '믿는 폴더', {}, (x) => x.set('신뢰를 정하지 않은 폴더')],
    ['sandbox_mode 를 지움', '신뢰를 정하지 않은 폴더', WRITES, (x) => x.set('신뢰를 정하지 않은 폴더')],
    ['sandbox_mode 를 읽기 전용으로', '신뢰를 정하지 않은 폴더', WRITES, (x) => x.set('신뢰를 정하지 않은 폴더', { sandbox_mode: 'read-only' })],
    ['기억한 방식이 내 설정 따르기로', '신뢰를 정하지 않은 폴더', {}, (x) => x.remember(''), WRITE], // 가져올 때의 방식(자동)이 이 채널에 적혀 있음(S2A-82)
  ]) for (const how of ['그대로', '갈라 냄', '다시 켬']) {
    const x = world(t, trust, mine);
    if (why.startsWith('기억')) x.remember('auto');
    const key = await x.home();
    if (!why.startsWith('기억')) x.pick(key, 'auto');
    await x.say(key);
    assert.deepEqual(x.scope(x.id(key)), WRITE, '홈에서는 폴더 쓰기');
    const id = await x.adopt(1, how === '갈라 냄' ? await x.orch.solo.fork(key) : key);
    if (how === '다시 켬') x.open();
    change(x);
    await twice(x, 1, id, want, `${why} / ${how}`);
  }
});

test('이미 그 채널에서 쓰던 작업도 폴더의 신뢰를 거두면 다음 말부터 읽기 전용', async (t) => {
  const x = world(t, '믿는 폴더');
  await x.say(1);
  const id = x.rooms[1].codexThreadId;
  assert.deepEqual(x.scope(id), WRITE);
  x.set('신뢰를 정하지 않은 폴더');
  await twice(x, 1, id, READ, '쓰던 채널');
});

test('내 설정 따르기로 쓰던 홈 작업(정함 134): 폴더의 신뢰를 거두거나 설정에서 값을 지우면 같은 작업으로 다음 말부터 좁아지고, 다시 믿어도 저절로 넓어지지 않음', async (t) => {
  const ALL = { sandbox_mode: 'danger-full-access', approval_policy: 'never' }, NEVER = { sandbox_mode: 'workspace-write', approval_policy: 'never' };
  for (const [why, trust, mine, first, change, want, notices] of [
    ['신뢰를 거둠', '믿는 폴더', {}, WRITE, (x) => x.set('신뢰를 정하지 않은 폴더'), READ, 0],
    ['sandbox_mode 를 지움(전체 접근)', '신뢰 목록 없음', ALL, null, (x) => x.set('신뢰 목록 없음'), READ, 1],
    ['sandbox_mode 를 지움(믿는 폴더)', '믿는 폴더', NEVER, null, (x) => x.set('믿는 폴더'), WRITE, 0],
    ['네트워크와 다른 폴더를 거둠', '믿는 폴더', MINE['네트워크와 다른 폴더'], ['workspaceWrite', 'on-request', true, ['/w/more'], false], (x) => x.set('믿는 폴더'), WRITE, 0],
    ['자동 검토를 거둠', '믿는 폴더', MINE['자동 검토'], ['workspaceWrite', 'on-request', false, [], true], (x) => x.set('믿는 폴더'), WRITE, 0],
  ]) for (const again of [false, true]) {
    const x = world(t, trust, mine), key = await x.home();
    await x.say(key);
    const id = x.id(key), at = `${why}${again ? ' / 다시 켬' : ''}`;
    if (first) assert.deepEqual(x.scope(id), first, at); else assert.equal(x.scope(id)[1], 'never', at);
    if (again) x.open();
    change(x);
    for (const when of ['첫 말', '둘째 말']) {
      await x.say(key);
      assert.deepEqual([x.id(key), x.scope(id)], [id, want], `${at}: ${when}`);
    }
    assert.equal(x.notices(key).length, notices, `${at}: 알림 ${JSON.stringify(x.notices(key))}`);
    x.set('믿는 폴더');
    await x.say(key);
    assert.deepEqual([x.id(key), x.scope(id)], [id, want], `${at}: 다시 믿음`);
  }
});

test('한 번 좁혀 이어 간 작업도 그 뒤에 폴더의 신뢰나 설정을 더 좁히면 같은 작업으로 다음 말부터 좁아짐(Codex 가 떠 있는 채로)', async (t) => {
  const MORE = MINE['네트워크와 다른 폴더'], open = (net, folders) => ['workspaceWrite', 'on-request', net, folders, false], ASKS = ['workspaceWrite', 'untrusted', false, [], false];
  for (const [why, before, first, after, want] of [
    ['신뢰를 거둠', (x) => x.set('믿는 폴더'), WRITE, (x) => x.set('신뢰를 정하지 않은 폴더'), READ],
    ['폴더에 따로 둔 설정이 있는 폴더의 신뢰를 거둠', (x) => { x.set('믿는 폴더'); x.layer('model_verbosity = "low"\n'); }, WRITE, (x) => { x.set('신뢰를 정하지 않은 폴더'); x.layer('model_verbosity = "low"\n'); }, READ],
    ['폴더 설정을 읽기 전용으로', (x) => { x.set('믿는 폴더'); x.layer('sandbox_mode = "workspace-write"\n'); }, WRITE, (x) => x.layer('sandbox_mode = "read-only"\n'), READ],
    ['폴더 설정을 늘 묻기로', (x) => { x.set('믿는 폴더'); x.layer('approval_policy = "on-request"\n'); }, WRITE, (x) => x.layer('approval_policy = "untrusted"\n'), ASKS],
    ['내 설정의 네트워크를 닫음', (x) => x.set('믿는 폴더', MORE), open(true, ['/w/more']), (x) => x.set('믿는 폴더', { sandbox_workspace_write: { writable_roots: ['/w/more'] } }), open(false, ['/w/more'])],
    ['내 설정의 쓰기 폴더를 거둠', (x) => x.set('믿는 폴더', MORE), open(true, ['/w/more']), (x) => x.set('믿는 폴더', { sandbox_workspace_write: { network_access: true } }), open(true, [])],
    ['자동 검토를 거둠', (x) => x.set('믿는 폴더', MINE['자동 검토']), [...WRITE.slice(0, 4), true], (x) => x.set('믿는 폴더'), WRITE],
  ]) for (const where of ['채널', '홈']) {
    const x = world(t);
    before(x);
    const key = await x.outside(LEFT['전체 접근 + 모두']), id = x.id(key), at = where === '채널' ? 1 : key, now = () => (at === 1 ? x.rooms[1].codexThreadId : x.id(key));
    if (at === 1) await x.adopt(1, key);
    await x.say(at);
    assert.deepEqual([now(), x.scope(id)], [id, first], `${why} / ${where}: 처음 좁힘`);
    after(x);
    for (const when of ['첫 말', '둘째 말']) {
      await x.say(at);
      assert.deepEqual([now(), x.scope(id)], [id, want], `${why} / ${where}: 바꾼 뒤 ${when}`);
    }
  }
});

test('좁혀도 관리 설정이 다시 여는 네트워크는 말마다 내려놓지 않고, 설정이 달라졌을 때만 다시 좁힘', async (t) => {
  const x = world(t), log = process.env.FAKE_CODEX_LOG = join(x.dir, 'log'), puts = () => readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('unsubscribe:')).length;
  writeFileSync(log, '');
  x.set('믿는 폴더', { managed_network: true });
  const id = await x.adopt(1, await x.outside(LEFT['전체 접근 + 모두']));
  await twice(x, 1, id, ['workspaceWrite', 'on-request', true, [], false], '관리 설정');
  assert.equal(puts(), 1);
  x.set('믿는 폴더', { managed_network: true, sandbox_workspace_write: { exclude_slash_tmp: true } });
  await x.say(1); await x.say(1);
  assert.deepEqual([x.state()[id].sandbox.excludeSlashTmp, puts()], [true, 2]);
  x.set('신뢰를 정하지 않은 폴더', { managed_network: true, sandbox_workspace_write: { exclude_slash_tmp: true } }); // 쓰기 범위의 설정은 그대로인 채 신뢰만 거둠
  await x.say(1); await x.say(1);
  assert.deepEqual([x.scope(id), puts()], [['readOnly', 'on-request', true, [], false], 3]);
});

const ALL = ['dangerFullAccess', 'never', false, [], false];

test('내 설정을 읽지 못한 말: 홈에서 이어 가는 다른 앱의 전체 접근 작업에는 일을 시키지 않고 범위도 그대로 두었다가, 다시 읽히면 좁혀 이어 감. 사람이 고른 전체 접근은 그대로', async (t) => {
  t.after(() => setCodexTimeouts({ infoMs: 3000 }));
  for (const [how, trust, pick, want, notices, name = '전체 접근'] of [
    ['error', '신뢰를 정하지 않은 폴더', '', READ, 1], ['silent', '신뢰를 정하지 않은 폴더', '', READ, 1],
    ['bare', '믿는 폴더', '', WRITE, 0], ['bare', '믿는 폴더', '', WRITE, 0, '쓰기 + 네트워크'], // 폴더로 읽는 것은 됨
    ['error', '믿는 폴더', 'full-access', ALL, 0],
  ]) {
    const blocked = notices === 1;
    setCodexTimeouts({ infoMs: how === 'silent' ? 400 : 3000 });
    const x = world(t, trust), key = await x.outside(LEFT[name]), id = x.id(key), at = `${how} / ${trust} / ${pick || '내 설정'} / ${name}`;
    if (pick) x.pick(key, pick);
    x.fail({ 'config/read': how });
    for (const when of ['읽지 못한 말', '그다음 말', '다시 읽힌 말']) {
      if (when === '다시 읽힌 말') { x.fail({}); setCodexTimeouts({ infoMs: 3000 }); }
      const turns = x.wire('turn/start').length, stop = blocked && when !== '다시 읽힌 말';
      await x.say(key);
      assert.deepEqual([x.id(key), x.scope(id), x.wire('turn/start').length - turns], [id, stop ? ALL : want, stop ? 0 : 1], `${at}: ${when}`);
    }
    assert.equal(x.notices(key).length, notices, `${at}: 알림 ${JSON.stringify(x.notices(key))}`);
  }
});

test('폴더의 설정으로 전체 접근이던 홈 작업: 설정을 한 번 못 읽으면 다시 읽어 그대로 돌고, 거듭 못 읽으면 그 말만 오류로 끝나며 범위는 다음 말에서도 그대로', async (t) => {
  t.after(() => setCodexTimeouts({ infoMs: 3000 }));
  const x = world(t, '믿는 폴더'), key = await x.home(), mine = () => x.orch.solo.logs.readLog(key).filter((e) => e.type === 'me').length;
  x.layer('sandbox_mode = "danger-full-access"\napproval_policy = "never"\n');
  await x.say(key);
  const id = x.id(key);
  assert.deepEqual(x.scope(id), ALL);
  for (const [how, runs] of [['once', 1], ['layer-once', 1], ['error', 0], ['layer', 0], ['layer-silent', 0]]) {
    x.open();
    for (const [when, fail, ran] of [['읽지 못한 말', { 'config/read': how }, runs], ['그다음 말', {}, 1]]) {
      const turns = x.wire('turn/start').length, said = mine();
      setCodexTimeouts({ infoMs: how === 'layer-silent' && !ran ? 400 : 3000 }); // 답하지 않는 말에만 짧게(바쁜 컴퓨터에서 다음 말까지 끊지 않게)
      x.fail(fail);
      await x.say(key);
      assert.deepEqual([x.id(key), x.scope(id), x.wire('turn/start').length - turns, mine() - said], [id, ALL, ran, 1], `${how}: ${when}`);
    }
  }
  assert.deepEqual(x.notices(key), []);
  const y = world(t, '믿는 폴더', MINE['쓰기']), own = await y.home(); // 내 설정의 값을 넘겨 쓰던 작업도 새 작업으로 갈라지지 않음
  setCodexTimeouts({ infoMs: 3000 });
  await y.say(own);
  const was = y.id(own);
  for (const [fail, ran] of [['error', 1], ['once', 2], ['', 3]]) {
    y.open(); y.fail({ 'config/read': fail });
    await y.say(own);
    assert.deepEqual([y.id(own), y.scope(was), y.wire('turn/start').length, y.notices(own)], [was, WRITE, ran, []], `넘겨 쓰던 작업: ${fail}`);
  }
});

test('설정을 읽지 못해 끝난 말: 답이 없었으면 요청 이름 대신 할 일을 알리고, Codex 가 까닭을 알려 줬으면 그 글을 그대로 보임', async (t) => {
  t.after(() => setCodexTimeouts({ infoMs: 3000 }));
  for (const where of ['채널', '홈']) for (const [how, infoMs, said] of [['layer-silent', 400, /^작업을 끝내지 못했어요\. Codex 설정을 읽지 못했어요\. 다시 시도해 주세요\.$/], ['layer', 3000, /failed: config\/read/]]) {
    setCodexTimeouts({ infoMs: 3000 });
    const x = world(t, '믿는 폴더'), at = where === '채널' ? 1 : await x.home(), why = `${where} ${how}`;
    x.layer('sandbox_mode = "danger-full-access"\napproval_policy = "never"\n');
    await x.say(at);
    x.open();
    setCodexTimeouts({ infoMs });
    x.fail({ 'config/read': how });
    await x.say(at);
    const errors = (at === 1 ? x.orch : x.orch.solo).logs.readLog(at).filter((e) => e.type === 'error');
    assert.deepEqual([errors.length, !!errors[0]?.userEntryId, x.wire('turn/start').length], [1, true, 1], `${why}: 말에 [다시 하기]가 붙고 일은 시키지 않음`);
    assert.match(errors[0].text, said, why);
  }
});

test('Codex 가 설정·목표를 묻는 데 답하지 않아도 하나씩 다 기다리지 않고 말을 이어 감', async (t) => {
  t.after(() => setCodexTimeouts({ infoMs: 3000 }));
  setCodexTimeouts({ infoMs: 4000 });
  const x = world(t, '믿는 폴더'), key = await x.outside(LEFT['읽기']);
  x.fail({ 'config/read': 'silent', 'thread/goal/get': 'silent' });
  const from = Date.now();
  await x.say(key);
  assert.ok(Date.now() - from < 15500, `${Date.now() - from}ms`); // 하나씩 다 기다리면 16초(보통 7초 남짓)
  assert.equal(x.wire('turn/start').length, 1);
});

test('내려놓지 못해 좁힐 수 없으면 넓은 채로 일을 시키지 않고, 다음 말에 다시 좁혀 같은 작업으로 이어 감', async (t) => {
  for (const name of ['쓰기 + 네트워크', '쓰기 + 다른 폴더', '쓰기 + 자동 검토', '전체 접근']) {
    const x = world(t, '믿는 폴더');
    const id = await x.adopt(1, await x.outside(LEFT[name]));
    x.fail({ 'thread/unsubscribe': 'error' });
    await x.say(1);
    assert.equal(x.wire('turn/start').length, 0, `${name}: 일을 시키지 않음`);
    x.fail({});
    await x.say(1);
    assert.deepEqual([x.rooms[1].codexThreadId, x.scope(id), x.wire('turn/start').length], [id, WRITE, 1], name);
  }
});

test('폴더에 따로 둔 설정이 있어도, 내 설정에서 값을 지우면 새 작업으로 갈라지지 않고 다음 말부터 좁아짐', async (t) => {
  for (const where of ['채널', '홈']) {
    const x = world(t), at = where === '채널' ? 1 : await x.home(), now = () => (at === 1 ? x.rooms[1].codexThreadId : x.id(at));
    const put = (mine) => { x.set('믿는 폴더', mine); x.layer('model_verbosity = "low"\n'); };
    put({ sandbox_mode: 'danger-full-access', approval_policy: 'never' });
    await x.say(at);
    const id = now();
    assert.equal(x.scope(id)[0], 'dangerFullAccess', where);
    put();
    for (const when of ['첫 말', '둘째 말']) {
      await x.say(at);
      assert.deepEqual([now(), x.scope(id)], [id, WRITE], `${where}: ${when}`);
    }
  }
});

test('저장소 가운데 폴더에 따로 둔 설정(작업 폴더도 맨 위도 아님)을 더 좁혀도 쓰던 작업이 다음 말부터 좁아짐', async (t) => {
  t.after(() => rmSync(join(home, '.git'), { recursive: true, force: true }));
  mkdirSync(join(home, '.git'), { recursive: true });
  writeFileSync(join(home, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  for (const where of ['채널', '홈']) {
    const x = world(t, '신뢰 목록 없음', { projects: { [home]: { trust_level: 'trusted' } } }), middle = join(x.dir, '.codex');
    mkdirSync(middle);
    writeFileSync(join(middle, 'config.toml'), 'sandbox_mode = "workspace-write"\n');
    const at = where === '채널' ? 1 : await x.home(), now = () => (at === 1 ? x.rooms[1].codexThreadId : x.id(at));
    await x.say(at);
    const id = now();
    assert.deepEqual(x.scope(id), WRITE, `${where}: 처음`);
    writeFileSync(join(middle, 'config.toml'), 'sandbox_mode = "read-only"\n');
    for (const when of ['첫 말', '둘째 말']) {
      await x.say(at);
      assert.deepEqual([now(), x.scope(id)], [id, READ], `${where}: 바꾼 뒤 ${when}`);
    }
  }
});

// ---------- 진행 중인 목표: 이어 여는 순간 Codex 가 스스로 차례를 시작해요
/** 목표가 있는 다른 앱의 작업. goal(): 목표의 상태, turns(): 목표가 스스로 돈 차례들의 범위, done(): 목표가 끝나기를 기다림 */
async function withGoal(x, from, status = 'active') {
  const key = await x.outside(from), id = x.id(key), at = () => x.state()[id];
  x.thread(id, { ...at(), goal: { objective: '끝까지 하기', status, updatedAt: 1 } });
  const done = async () => { for (let i = 0; i < 100 && at().goal.status !== 'complete'; i++) await sleep(20); return at().goal.status; };
  return { key, id, goal: () => at().goal.status, turns: () => at().goalTurns || [], done };
}

test('진행 중인 목표가 있는 작업: 이어 여는 순간 남은 넓은 범위로 돌지 않고, 내 말 뒤에 좁힌 범위로 이어서 돎', async (t) => {
  for (const [trust, name, pick, want] of [
    ['신뢰를 정하지 않은 폴더', '전체 접근', '', READ], ['믿는 폴더', '전체 접근 + 모두', '', WRITE], ['믿는 폴더', '쓰기 + 네트워크', '', WRITE], ['믿는 폴더', '전체 접근', 'read-only', READ],
    ['믿는 폴더', '읽기', '', READ], // 좁힐 것이 없어도 목표는 이어짐
  ]) for (const where of ['채널', '홈']) {
    const x = world(t, trust), g = await withGoal(x, LEFT[name]), at = where === '채널' ? 1 : g.key, why = `${name} → ${where} ${pick || '내 설정'} / ${trust}`;
    if (pick) x.pick(at, pick);
    if (at === 1) await x.adopt(1, g.key);
    await x.say(at);
    assert.equal(await g.done(), 'complete', `${why}: 멈춰 두지 않음`);
    assert.deepEqual([g.turns(), x.scope(g.id), x.wire('turn/start').length], [[want.slice(0, 3)], want, 1], why);
  }
});

test('좁히지 못한 말에는 목표도 돌지 않고, 다음 말에서 좁힌 뒤 이어짐. 사람이 멈춘 목표는 다시 켜지 않음', async (t) => {
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
  await x.adopt(1, g.key);
  x.fail({ 'thread/unsubscribe': 'error' });
  await x.say(1);
  await sleep(80);
  assert.deepEqual([g.goal(), g.turns(), x.wire('turn/start').length], ['paused', [], 0]);
  x.fail({});
  await x.say(1);
  assert.deepEqual([await g.done(), g.turns(), x.scope(g.id)], ['complete', [WRITE.slice(0, 3)], WRITE]);
  const y = world(t, '믿는 폴더'), own = await withGoal(y, LEFT['전체 접근'], 'paused');
  await y.say(own.key); await y.say(own.key);
  await sleep(80);
  assert.deepEqual([own.goal(), own.turns(), y.scope(own.id)], ['paused', [], WRITE]);
});

test('목표가 있던 다른 앱의 작업에 새 목표를 정하면: 앞의 목표로 돌지 않고 새 목표만 좁힌 범위로 돌며, 이룬 목표를 다시 켜지 않음', async (t) => {
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
  const r = await runCodex({ mode: 'chat', channelChat: true, cwd: x.work, prompt: '새 목표', system: '', askApproval: async () => 'deny', op: 'goal', threadId: g.id, threadAccess: { moved: true } });
  await sleep(80);
  assert.deepEqual([r.threadId, g.goal(), g.turns(), x.state()[g.id].goal.objective], [g.id, 'complete', [WRITE.slice(0, 3)], '새 목표']);
});

test('목표를 읽지 못하는 Codex 에서도 말은 그대로 이어짐', async (t) => {
  const x = world(t, '믿는 폴더');
  x.fail({ 'thread/goal/get': 'error' });
  const id = await x.adopt(1, await x.outside(LEFT['전체 접근']));
  await twice(x, 1, id, WRITE, '목표를 모름');
});

test('내려져 있던 작업에서 내가 친 명령(!): 남은 넓은 범위로 목표가 돌지 않고, 다음 말에서 좁힌 뒤 이어짐', async (t) => {
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
  const r = await codexShell({ threadId: g.id, command: 'ls', cwd: x.work });
  await sleep(80);
  assert.deepEqual([r.output, g.goal(), g.turns()], ['셸 결과', 'paused', []]);
  await x.say(g.key);
  assert.deepEqual([await g.done(), g.turns(), x.scope(g.id)], ['complete', [WRITE.slice(0, 3)], WRITE]);
});

test('앱이 멈춰 둔 목표는 앱을 껐다 켠 뒤의 다음 말에서도 이어지고, 그동안 화면에는 진행 중으로 보임. 그사이 사람이 멈추거나 바꾼 목표는 그대로', async (t) => {
  const holds = {
    '실패한 말': async (x, g) => { x.fail({ 'thread/unsubscribe': 'error' }); await x.say(g.key); x.fail({}); },
    '내가 친 명령(!)': (x, g) => codexShell({ threadId: g.id, command: 'ls', cwd: x.work }),
    '멈추는 답을 받기 전에 끊김': async (x, g) => {
      const stop = new AbortController();
      x.fail({ 'thread/goal/set': 'mute' });
      const run = assert.rejects(codexShell({ threadId: g.id, command: 'ls', cwd: x.work, signal: stop.signal }), { code: 'aborted' });
      for (let i = 0; i < 100 && g.goal() !== 'paused'; i++) await sleep(20);
      stop.abort(); await run; x.fail({});
    },
  };
  for (const [how, hold] of Object.entries(holds)) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
    await hold(x, g);
    await sleep(80);
    assert.deepEqual([g.goal(), g.turns(), await codexGoal(g.id)], ['paused', [], { objective: '끝까지 하기', status: 'active' }], how);
    x.open();
    await x.say(g.key);
    assert.deepEqual([await g.done(), g.turns(), x.scope(g.id)], ['complete', [WRITE.slice(0, 3)], WRITE], how);
    const note = join(x.dir, 'codex-goals.json');
    assert.deepEqual([readFileSync(note, 'utf8'), statSync(note).mode & 0o777], ['{}', 0o600], `${how}: 다시 켰으면 적은 것을 지움`);
  }
  for (const [who, change, want] of [
    ['다른 앱에서 다시 멈춤', {}, ['paused', []]], ['다른 앱에서 새 목표를 정하고 멈춤', { objective: '다른 목표' }, ['paused', []]], ['다른 앱에서 지움', null, [undefined, []]],
    ['다른 앱에서 다시 켬', { status: 'active' }, ['complete', [WRITE.slice(0, 3)]]],
  ]) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
    await holds['내가 친 명령(!)'](x, g);
    x.open();
    const now = x.state()[g.id];
    x.thread(g.id, { ...now, goal: change && { ...now.goal, updatedAt: now.goal.updatedAt + 60, ...change } });
    for (const when of ['첫 말', '둘째 말']) { // 이룬 목표도 둘째 말에서 다시 돌지 않음
      await x.say(g.key);
      if (want[0] === 'complete') assert.equal(await g.done(), 'complete', `${who} ${when}`);
      await sleep(80);
    }
    assert.deepEqual([x.state()[g.id].goal?.status, g.turns()], want, who);
    if (want[0] === 'paused') assert.equal((await codexGoal(g.id)).status, 'paused', `${who}: 화면에도 멈춤`);
  }
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /^configureCodexGoals\(join\(app\.getPath\('userData'\), 'codex-goals\.json'\)\);/m);
});

test('목표를 읽지 못한 말에는 켜지 않고 적은 것을 남겨 그다음 말에서 이어짐. 뒤늦게 읽혀도 그사이 사람이 멈춘 목표는 켜지 않음', async (t) => {
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
  await codexShell({ threadId: g.id, command: 'ls', cwd: x.work });
  x.fail({ 'thread/goal/get': 'error' });
  await x.say(g.key);
  await sleep(80);
  assert.deepEqual([g.goal(), g.turns(), x.scope(g.id)], ['paused', [], WRITE]);
  x.fail({}); x.open();
  await x.say(g.key);
  assert.deepEqual([await g.done(), g.turns()], ['complete', [WRITE.slice(0, 3)]]);
  for (const mine of [false, true]) { // 이어 열기 앞의 읽기만 실패
    const y = world(t, '믿는 폴더'), h = await withGoal(y, LEFT['전체 접근']);
    await codexShell({ threadId: h.id, command: 'ls', cwd: y.work });
    const now = y.state()[h.id];
    if (mine) y.thread(h.id, { ...now, goal: { ...now.goal, updatedAt: now.goal.updatedAt + 60 } });
    y.fail({ 'thread/goal/get': 'once' });
    await y.say(h.key);
    if (!mine) await h.done(); else await sleep(80);
    assert.deepEqual([h.goal(), h.turns()], mine ? ['paused', []] : ['complete', [WRITE.slice(0, 3)]], mine ? '사람이 멈춤' : '앱이 멈춤');
  }
});

test('이어 열기가 오류로 끝나면(다른 앱이 열어 둠 등) 멈춘 목표를 바로 다시 켜고, 이 Codex 에 넓은 채 떠 있으면 켜지 않고 다음 말에 맡김', async (t) => {
  const op = (name) => (x, g) => assert.rejects(runCodex({ mode: 'chat', cwd: x.work, prompt: '', system: '', askApproval: async () => 'deny', op: name, threadId: g.id, foreign: true }));
  for (const [how, say, at = 'home'] of [
    ['홈의 말', (x, g) => x.say(g.key)], ['채널의 말', (x) => x.say(1), 1], ['내가 친 명령(!)', (x, g) => assert.rejects(codexShell({ threadId: g.id, command: 'ls', cwd: x.work }))], ['대화 줄이기', op('compact')], ['검토', op('review')],
  ]) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
    if (at === 1) await x.adopt(1, g.key);
    x.fail({ 'thread/resume': 'error' });
    for (const when of ['첫', '둘째']) {
      await say(x, g);
      await sleep(80);
      assert.deepEqual([g.goal(), g.turns(), x.wire('turn/start').length, readFileSync(join(x.dir, 'codex-goals.json'), 'utf8')], ['active', [], 0, '{}'], `${how} ${when}`);
    }
    x.fail({});
    await x.say(at === 1 ? 1 : g.key);
    assert.deepEqual([await g.done(), g.turns(), x.scope(g.id)], ['complete', [WRITE.slice(0, 3)], WRITE], how);
  }
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
  for (const fail of [{ 'thread/unsubscribe': 'error' }, { 'thread/resume': 'error' }, { 'thread/resume': 'error', 'thread/loaded/list': 'error' }]) {
    x.fail(fail);
    await x.say(g.key);
    await sleep(80);
    assert.deepEqual([g.goal(), g.turns()], ['paused', []], JSON.stringify(fail));
  }
  x.fail({});
  await x.say(g.key);
  assert.deepEqual([await g.done(), g.turns()], ['complete', [WRITE.slice(0, 3)]]);
});

test('목표를 읽거나 멈추지 못한 말도 막히지 않고, 그동안 목표는 남은 넓은 범위로 돌지 않다가 다음 말에서 이어짐', async (t) => {
  t.after(() => setCodexTimeouts({ infoMs: 3000 }));
  for (const [method, how, said, ran] of [ // 말 뒤 · ! 뒤의 목표
    ['thread/goal/set', 'once', 'complete', 'paused'], ['thread/goal/get', 'once', 'complete', 'paused'], ['thread/goal/set', 'mute', '', 'paused'], // 답 없이 켜졌으면 그때부터 돌 수 있음
    ['thread/goal/set', 'error', 'active', 'active'], ['thread/goal/get', 'error', 'active', 'active'], ['thread/goal/set', 'silent', 'active', 'active'],
  ]) for (const shell of [false, true]) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']), why = `${method} ${how}${shell ? ' !' : ''}`;
    if (['silent', 'mute'].includes(how)) setCodexTimeouts({ infoMs: 2000 }); else setCodexTimeouts({ infoMs: 3000 });
    x.fail({ [method]: how });
    if (shell) assert.equal((await codexShell({ threadId: g.id, command: 'ls', cwd: x.work })).output, '셸 결과', why);
    else { await x.say(g.key); assert.deepEqual([x.wire('turn/start').length, x.scope(g.id)], [1, WRITE], why); }
    const now = shell ? ran : said;
    if (now === 'complete') await g.done();
    await sleep(80);
    if (now) assert.deepEqual([g.goal(), g.turns()], [now, now === 'complete' ? [WRITE.slice(0, 3)] : []], why);
    x.fail({});
    setCodexTimeouts({ infoMs: 3000 });
    await x.say(g.key);
    assert.deepEqual([await g.done(), [...new Set(g.turns().map(String))], x.scope(g.id)], ['complete', [String(WRITE.slice(0, 3))], WRITE], `${why}: 다음 말`);
    if (now) assert.equal(g.turns().length, 1, why);
  }
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']); // 새 목표를 정하는 것은 그 요청 자체가 되지 않는 것이라 오류로
  setCodexTimeouts({ infoMs: 3000 });
  for (const method of ['thread/goal/set', 'thread/goal/get']) {
    x.fail({ [method]: 'error' });
    await assert.rejects(runCodex({ mode: 'chat', cwd: x.work, prompt: '새 목표', system: '', askApproval: async () => 'deny', op: 'goal', threadId: g.id, foreign: true }), new RegExp(method), method);
    assert.deepEqual([g.goal(), g.turns(), x.state()[g.id].goal.objective === '새 목표'], ['active', [], false], method);
  }
});

test('목표를 멈추는 사이 [멈춤]을 눌러도 다음 말에서 이어지고, 뒤늦은 답으로 앱이 멈춘 때를 좁혀 그 뒤에 사람이 멈춘 것은 그대로', async (t) => {
  for (const [how, mine, method = 'thread/goal/set'] of [['mute', false], ['late', false], ['late', true], ['silent', false, 'thread/resume']]) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']), stop = new AbortController();
    x.fail({ [method]: how });
    const run = assert.rejects(runCodex({ mode: 'chat', cwd: x.work, prompt: '말', system: '', askApproval: async () => 'deny', threadId: g.id, foreign: true, signal: stop.signal }), { code: 'aborted' });
    for (let i = 0; i < 100 && g.goal() !== 'paused'; i++) await sleep(20);
    await sleep(how === 'silent' ? 200 : 0);
    stop.abort(); await run; x.fail({});
    if (how === 'late') await sleep(500);
    assert.deepEqual([g.goal(), g.turns()], ['paused', []], `${how}: 멈춘 말 뒤`);
    const now = x.state()[g.id];
    if (mine) x.thread(g.id, { ...now, goal: { ...now.goal, updatedAt: now.goal.updatedAt + 1 } });
    await x.say(g.key);
    if (!mine) await g.done(); else await sleep(80);
    assert.deepEqual([g.goal(), g.turns()], mine ? ['paused', []] : ['complete', [WRITE.slice(0, 3)]], `${how} ${mine ? '사람이 멈춤' : '앱이 멈춤'}`);
  }
});

test('앱이 멈춰 둔 사이 다른 앱에서 멈추거나 이룬 목표는 내 말이 시작돼도 다시 켜지 않음', async (t) => {
  for (const status of ['paused', 'blocked', 'complete']) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
    x.fail({ 'turn/start': `goal-${status}` });
    await x.say(g.key);
    x.fail({});
    await x.say(g.key);
    await sleep(80);
    assert.deepEqual([g.goal(), g.turns(), x.wire('turn/start').length], [status, [], 2], status);
  }
});

test('목표가 있는 작업에서 대화 줄이기·검토: 넓은 범위로 돌지 않고, 볼 곳 없이 뒤에서 돌지도 않다가, 다음 말에서 좁힌 범위로 이어짐', async (t) => {
  for (const [op, text, method] of [['compact', '', 'thread/compact/start'], ['review', '검토 결과', 'review/start']]) for (const threadAccess of [undefined, { moved: true }]) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']), log = join(x.dir, 'log');
    process.env.FAKE_CODEX_LOG = log;
    let compacted = 0;
    const r = await runCodex({ mode: 'chat', cwd: x.work, prompt: '', system: '', askApproval: async () => 'deny', op, threadId: g.id, foreign: !threadAccess, threadAccess, onContextCompacted: () => { compacted += 1; } });
    assert.deepEqual([r.threadId, compacted, readFileSync(log, 'utf8').includes(`${method}:0\n`)], [g.id, op === 'compact' ? 1 : 0, true], `${op}: 목표보다 먼저`);
    if (text) assert.equal(r.text, text);
    await sleep(80);
    assert.deepEqual([g.goal(), g.turns(), (await codexGoal(g.id)).status], ['paused', [], 'active'], `${op}: 다음 말을 기다림`);
    await x.say(g.key);
    assert.deepEqual([await g.done(), g.turns(), x.scope(g.id)], ['complete', [WRITE.slice(0, 3)], WRITE], op);
    delete process.env.FAKE_CODEX_LOG;
  }
});

test('목표가 시작한 차례가 도는 중에 대화 줄이기·검토: 그 차례가 끊긴 것을 줄이기·검토의 끝으로 보지 않음. 줄이지 못하고 끝난 것도 알림', async (t) => {
  for (const [op, fail] of [['compact', ''], ['compact', 'fail'], ['review', '']]) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
    process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 1e7, more: 1e6, compact: fail });
    x.pick(g.key, 'read-only');
    await x.say(g.key);
    await until(() => g.turns().length === 1, `${op}: 목표가 시작함`);
    let compacted = 0;
    const run = runCodex({ mode: 'chat', cwd: x.work, prompt: '', system: '', askApproval: async () => 'deny', op, threadId: g.id, foreign: true, aiOptions: { approval: 'read-only' }, onContextCompacted: () => { compacted += 1; } });
    if (fail) await assert.rejects(run, (e) => e.providerMessage === '줄이지 못함'); else assert.deepEqual([(await run).threadId, compacted], [g.id, op === 'compact' ? 1 : 0], op);
    await x.say(g.key);
    await until(() => g.goal() === 'active', `${op}: 다음 말에서 목표를 다시 켬`);
  }
});

test('목표 기능을 끄고 이어 간 작업을 다시 켤 때 내려놓지 못했으면, 그다음 말에서 다시 켜서 목표가 이어짐', async (t) => {
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
  x.fail({ 'thread/goal/set': 'error' });
  await x.say(g.key); // 멈추지 못해 목표 기능을 끄고 이어 감
  for (let i = 0; i < 2; i += 1) {
    x.fail({ 'thread/unsubscribe': 'error' });
    await x.say(g.key);
    await sleep(80);
    assert.deepEqual([x.wire('turn/start').length, g.goal(), g.turns()], [i + 2, 'active', []], '말은 막히지 않음');
  }
  x.fail({});
  await x.say(g.key);
  assert.deepEqual([await g.done(), g.turns(), x.scope(g.id)], ['complete', [WRITE.slice(0, 3)], WRITE]);
});

// 목표의 차례가 이 앱의 Codex 에서 넓게 도는 중에 방식을 좁혔는데, 목표를 멈추지 못하고(두 번) 내려놓지도 못함(차례가 도는 동안은 떠 있음).
// 넓은 차례는 끊을 때까지 끝나지 않아(가짜의 hold), 느린 컴퓨터에서도 같은 순서로 돌아요. miss: 끊으라는 말이 닿기 바로 전에 그 차례가 스스로 끝남
const WIDE = [all.type, 'never', false], NO = { 'thread/goal/set': 'error' }, BLIND = { ...NO, 'thread/goal/get': 'error' };
test('목표를 멈추지 못한 채 좁히지도 못한 말: 넓게 돌던 목표의 차례를 끊고, 그 뒤로는 좁힌 범위로만 이어짐. 끊기 전에 스스로 끝난 차례는 끊은 것으로 보지 않음', async (t) => {
  const picked = ['전체 접근 → 읽기 전용을 고름', (x, g) => x.pick(g.key, 'full-access'), (x, g) => x.pick(g.key, 'read-only'), WIDE], own = ['내 설정이 좁아짐', () => {}, (x) => x.set('신뢰를 정하지 않은 폴더'), WRITE.slice(0, 3)];
  const LOW = 'thread/settings/update', old = true;
  for (const [how, goal, broken, { cuts = 1, wides = 1, end = goal.old ? 'paused' : 'active' } = {}, whats = [picked]] of [
    ['0.180.0', {}, NO, {}, [picked, own]], ['0.130.0', { old }, NO, {}, [picked, own]], ['목표를 읽지도 못함', {}, BLIND, {}, [picked, own]], ['0.130.0 에서 읽지도 못함', { old }, BLIND, {}, [picked, own]],
    // cuts: null 은 좁은 차례(스스로 끝남)까지 끊어 보는 것이라 번수가 때마다 다름. 좁힌 뒤에 끝난 차례의 다음 것도 좁히기 전에 시작했을 수 있어요(race)
    ...['gone', 'early', 'next', 'done'].flatMap((miss) => [[`0.180.0, 닿기 전에 끝남(${miss})`, { miss: [miss] }, NO, { cuts: null }], [`0.130.0, 닿기 전에 끝남(${miss})`, { old, miss: [miss] }, NO, { cuts: 2, wides: 2 }]]),
    ...['next', 'gone', 'done'].map((race) => [`0.180.0, 다음 차례가 좁히기 바로 전에 시작함(${race})`, { race }, NO, { cuts: null, wides: 2 }]),
    ['0.130.0, 세 번 닿기 전에 끝남', { old, miss: ['done', 'gone', 'next'] }, BLIND, { cuts: 4, wides: 4 }],
    ['0.180.0, 좁히기가 한 번 실패', {}, { ...NO, [LOW]: 'once' }, { cuts: 2, wides: 2 }], ['0.180.0, 좁히기가 한 번 실패하고 닿기 전에 끝남', { miss: ['next'] }, { ...BLIND, [LOW]: 'once' }, { cuts: 2, wides: 2 }],
    ['0.180.0, 좁히지는 못해도 목표를 뒤늦게 멈춤', {}, { [LOW]: 'error', 'thread/goal/set': 2 }, { cuts: 2, wides: 2, end: 'paused' }],
  ]) for (const [what, before, narrow, wide] of whats) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']), why = `${how} ${what}`, said = () => g.turns().filter((v) => String(v) !== String(READ.slice(0, 3)));
    process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 60, more: 1e6, hold: true, ...goal });
    before(x, g);
    await x.say(g.key);
    await until(() => g.turns().length, `${why}: 목표가 시작함`);
    assert.deepEqual(g.turns(), [wide], `${why}: 목표가 넓게 도는 중`);
    narrow(x, g);
    x.fail(broken);
    await x.say(g.key);
    assert.equal(x.wire('turn/start').length, 1, `${why}: 말은 오류로 끝남`);
    if (cuts) assert.equal(x.wire('turn/interrupt').length, cuts, `${why}: 정말 끊길 때까지만 끊음`);
    if (end === 'paused') { assert.deepEqual([g.goal(), g.turns().length], [end, wides], why); await sleep(50); } else await until(() => g.turns().length > said().length, `${why}: 목표는 좁힌 범위로 이어짐`);
    assert.equal(said().length, wides, `${why}: 넓은 차례`);
    x.fail({});
    await x.say(g.key);
    assert.deepEqual([x.wire('turn/start').length, x.scope(g.id)], [2, READ], `${why}: 다음 말`);
    await until(() => g.goal() === 'active', `${why}: 멈춘 목표를 다시 켬`);
    const m = g.turns().length;
    await until(() => g.turns().length >= m + 2, `${why}: 말 뒤에도 이어짐`);
    assert.equal(said().length, wides, `${why}: 끊은 뒤에 넓은 차례가 없음`);
  }
});

test('목표를 끝내 멈추지도 좁히지도 못하면: 몇 번만 끊어 보고 말을 끝냄. 목표는 진행 중으로 남고, 할 수 있게 되면 다음 말에서 좁혀 이어짐', async (t) => {
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
  process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 60, more: 1e6, hold: true });
  x.pick(g.key, 'full-access');
  await x.say(g.key);
  await until(() => g.turns().length, '목표가 시작함');
  x.pick(g.key, 'read-only');
  x.fail({ ...BLIND, 'thread/settings/update': 'error' });
  await x.say(g.key);
  assert.deepEqual([x.wire('turn/start').length, x.wire('turn/interrupt').length, g.goal()], [1, 5, 'active']);
  x.fail({});
  await x.say(g.key);
  await until(() => x.wire('turn/start').length === 2 && String(g.turns().at(-1)) === String(READ.slice(0, 3)), '좁혀 이어짐');
  assert.deepEqual([x.scope(g.id), g.goal(), x.wire('turn/interrupt').length], [READ, 'active', 6]);
});

// 앞선 말이 다음 차례만 좁혀 두고 넓은 차례는 끊지 못했을 때(답이 없거나 오류). 스레드의 범위는 이미 좁아서, 다음 말이 그 넓은 차례에 들어가면(join) 고른 방식보다 넓게 돌아요
async function wideNow(t, goal = {}) {
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']), log = join(x.dir, 'log');
  Object.assign(process.env, { FAKE_CODEX_GOAL: JSON.stringify({ ms: 60, more: 1e6, hold: true, ...goal }), FAKE_CODEX_LOG: log });
  x.pick(g.key, 'full-access');
  await x.say(g.key);
  await until(() => g.turns().length, '목표가 넓게 도는 중');
  x.pick(g.key, 'read-only');
  const rows = () => x.orch.solo.logs.readLog(g.key).filter((e) => ['ai', 'error'].includes(e.type)).map((e) => e.type);
  const run = (approval, signal) => runCodex({ mode: 'chat', cwd: x.work, prompt: '말', system: '', askApproval: async () => 'deny', aiOptions: { approval }, threadId: g.id, foreign: true, signal });
  const count = (method) => x.wire(method).length;
  return { x, g, rows, run, count, signal: (name) => writeFileSync(`${log}.${name}`, ''), log: () => { try { return readFileSync(log, 'utf8'); } catch { return ''; } } };
}
const LOW = 'thread/settings/update', CUT = 'turn/interrupt';
test('좁히기는 됐는데 넓은 차례를 끊지 못한 뒤의 말: 그 차례에 들어가지 않고 먼저 다시 끊음. 거듭 끊지 못하면 그때마다 오류로 끝나고, 끊을 수 있게 되면 좁은 범위로 이어짐', async (t) => {
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  for (const how of ['silent', 'error']) for (const still of [NO, {}]) {
    const why = `${how} ${still === NO ? '목표도 못 멈춤' : '목표는 멈춤'}`, { x, g, rows, count } = await wideNow(t, { join: 'in' });
    setCodexTimeouts({ haltMs: 300 });
    x.fail({ ...NO, [CUT]: how });
    await x.say(g.key);
    assert.deepEqual([rows(), count('turn/start'), count(CUT), x.scope(g.id)], [['ai', 'error'], 1, 5, READ], `${why}: 좁혔지만 끊지 못함(답이 없거나 오류여도 다시 해 봄)`);
    for (const n of [2, 3]) {
      const cuts = count(CUT);
      x.fail({ ...still, [CUT]: how });
      await x.say(g.key);
      assert.deepEqual([rows().length, rows().at(-1), count('turn/start'), g.turns()], [n + 1, 'error', 1, [WIDE]], `${why}: ${n}번째 말도 넓은 차례에 들어가지 않음`);
      assert.ok(count(CUT) > cuts, `${why}: ${n}번째 말도 다시 끊어 봄`);
    }
    x.fail({});
    await x.say(g.key);
    assert.deepEqual([rows(), count('turn/start'), x.scope(g.id)], [['ai', 'error', 'error', 'error', 'ai'], 2, READ], `${why}: 끊은 뒤의 말`);
    await until(() => g.goal() === 'active' && g.turns().length > 2, `${why}: 목표가 이어짐`);
    assert.deepEqual(g.turns().filter((v) => String(v) === String(WIDE)).length, 1, `${why}: 넓은 차례는 처음 하나뿐`);
  }
});

test('끊지 못한 넓은 차례가 그사이 스스로 끝났으면 다음 말은 막히지 않음. 그 차례가 뒤늦게 띄운 명령도 끝냄. 사람이 끼어든 넓은 차례는 끊지 않고, 끝날 때까지 말을 넣지 않음', async (t) => {
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  setCodexTimeouts({ haltMs: 300 });
  const a = await wideNow(t, { hold: 'go' });
  a.x.fail({ ...NO, [CUT]: 'error' });
  await a.x.say(a.g.key);
  a.signal('go');
  await until(() => a.g.turns().length > 1, '넓은 차례가 스스로 끝나고 좁게 이어짐');
  a.x.fail({});
  await a.x.say(a.g.key);
  assert.deepEqual([a.rows(), a.g.turns().filter((v) => String(v) === String(WIDE)).length], [['ai', 'error', 'ai'], 1]);

  const b = await wideNow(t, { join: 'in', shell: 'sh' });
  b.x.fail({ ...NO, [CUT]: 'error' });
  await b.x.say(b.g.key);
  b.signal('sh');
  await until(() => /shell:gc1/.test(b.log()), '넓은 차례가 명령을 띄움');
  b.x.fail(NO);
  await b.x.say(b.g.key);
  assert.deepEqual([b.rows(), /terminate:[^:]+:91/.test(b.log())], [['ai', 'error', 'ai'], true]);

  const c = await wideNow(t, { join: 'in', hold: 'go' });
  assert.equal((await codexShell({ threadId: c.g.id, command: 'ls', cwd: c.x.work })).output, '셸 결과');
  c.x.fail(NO);
  for (const n of [1, 2]) {
    await c.x.say(c.g.key);
    assert.deepEqual([c.rows().at(-1), c.count('turn/start'), c.count(CUT), c.g.turns(), c.x.scope(c.g.id)], ['error', 1, 0, [WIDE], READ], `사람이 끼어든 차례가 도는 동안의 ${n}번째 말`);
  }
  c.signal('go');
  await until(() => c.g.turns().length > 1, '그 차례가 끝남');
  c.x.fail({});
  await c.x.say(c.g.key);
  assert.equal(c.rows().at(-1), 'ai');
});

test('넓은 차례를 끊는 데 쓰는 때는 모두 더해 한도까지: 바퀴 가운데서도 남은 만큼만 기다림', async (t) => {
  t.after(() => setCodexTimeouts({ infoMs: 3000, haltMs: 10e3, cutMs: 20e3 }));
  const SILENT = { 'thread/goal/set': 'silent', [LOW]: 'silent', [CUT]: 'silent' }, FEW = { ...NO, [LOW]: 'error', [CUT]: 'silent' };
  for (const [what, goal, broken, haltMs, then] of [['아무것도 답하지 않음', {}, SILENT, 9000], ['좁히기에만 답하지 않음', {}, { ...NO, [LOW]: 'silent' }, 9000], ['끊은 뒤 명령 목록에 답하지 않음', { shell: 'sh' }, FEW, 400, { ...FEW, 'thread/backgroundTerminals/list': 'silent' }]]) {
    const { x, g, rows, signal, log, count } = await wideNow(t, goal);
    if (then) { signal('sh'); await until(() => /shell:gc1/.test(log()), '명령을 띄움'); }
    setCodexTimeouts({ infoMs: broken === SILENT ? 1000 : 9000, haltMs, cutMs: 1500 });
    x.fail(broken);
    const from = performance.now(), said = x.say(g.key);
    if (then) { await until(() => count(CUT), '끊는 중'); x.fail(then); }
    await said;
    const took = performance.now() - from;
    assert.deepEqual([rows(), count(CUT) > 0], [['ai', 'error'], true], what);
    assert.ok(took < 7500, `${what}: ${Math.round(took)}ms`); // 한 번이라도 다 기다리면 9초가 넘음
    setCodexTimeouts({ infoMs: 3000, haltMs: 10e3 });
  }
});

test('끊는 중에 [멈춤]을 누르면 거기서 그만두고, 바로 넓은 방식으로 다시 한 말은 오류 없이 그 방식으로 돎', async (t) => {
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  for (const [what, broken] of [['좁힌 뒤', NO], ['좁히지도 못함', { ...NO, [LOW]: 'error' }]]) {
    const { x, g, run, count } = await wideNow(t, { join: 'in' }), stop = new AbortController();
    setCodexTimeouts({ haltMs: 500 });
    x.fail({ ...broken, [CUT]: 'silent' });
    const said = assert.rejects(run('read-only', stop.signal), { code: 'aborted' });
    await until(() => count(CUT), `${what}: 끊는 중`);
    stop.abort();
    await said;
    await sleep(1200);
    assert.deepEqual([count(CUT), count(LOW)], [1, 1], `${what}: 멈춘 뒤에는 더 끊거나 좁히지 않음`);
    x.fail({});
    assert.equal((await run('full-access')).text, '진짜 답', what);
    await sleep(600);
    assert.deepEqual([count('turn/start'), count(CUT), count(LOW)], [2, 1, 1], `${what}: 새 말 뒤에도`);
    if (broken === NO) assert.equal(x.wire('turn/start').at(-1).sandboxPolicy?.type, all.type, '좁혀 둔 스레드에 고른 방식을 실어 보냄');
  }
});

test('사람이 끼어든 차례가 끝난 뒤 뒤에서 하던 좁히기도 새 말이 오면 그만둠(새로 고른 방식 뒤에 좁히지 않음)', async (t) => {
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  const { x, g, run, count, signal } = await wideNow(t, { hold: 'go', join: 'in' });
  await codexShell({ threadId: g.id, command: 'ls', cwd: x.work });
  setCodexTimeouts({ haltMs: 700 });
  x.fail({ ...NO, [LOW]: 'error', [CUT]: 'silent' });
  await assert.rejects(run('read-only'), { code: 'resume_failed' });
  const asks = count(LOW);
  signal('go');
  await until(() => count(CUT) === 1, '이어서 시작한 넓은 차례를 뒤에서 끊는 중');
  x.fail({ [CUT]: 'silent' });
  assert.equal((await run('full-access')).text, '진짜 답');
  await sleep(1500);
  assert.deepEqual([count(CUT), count(LOW), x.scope(g.id)], [1, asks + 1, ALL]);
});

// 내려놓았다 다시 여는 사이에는 Codex 가 차례의 시작·끝 소식을 보내지 않아요(deaf). 적어 둔 것 대신 Codex 에 물어요
const STATUS = 'thread/read', joined = (log) => log().match(/^joined:.*$/gm) || [];
test('내려놓았다 다시 여는 사이에 다음 넓은 차례가 시작해 소식을 못 들었어도, 읽기 전용으로 바꾼 다음 말은 그 차례에 들어가지 않음. 그 차례가 끝나면 좁은 범위로 이어짐', async (t) => {
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  const { x, g, rows, log, signal, count } = await wideNow(t, { join: 'in', deaf: 'next' });
  setCodexTimeouts({ haltMs: 300 });
  signal('deaf');
  x.fail(NO);
  await x.say(g.key);
  assert.deepEqual([rows(), count(CUT), x.scope(g.id), g.turns()], [['ai', 'error'], 0, READ, [WIDE, WIDE]], '좁혔지만 그사이 시작한 차례는 모름');
  x.fail({});
  await x.say(g.key);
  assert.deepEqual([rows(), joined(log), count('turn/start')], [['ai', 'error', 'error'], [], 1], '넓은 차례가 도는 동안의 말');
  signal('over');
  await until(() => /over:g3/.test(log()), '넓은 차례가 끝남');
  await x.say(g.key);
  assert.deepEqual([rows().at(-1), joined(log).filter((v) => v !== 'joined:readOnly'), count('turn/start')], ['ai', [], 2]);
});

test('도는 차례가 없는데 표시만 남았으면 다음 말이 한 번 물어 지움. 그 뒤의 말에는 묻지 않음', async (t) => {
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  const { x, g, rows, log, signal, count } = await wideNow(t, { join: 'in', deaf: 'next', more: 1 }); // 소식을 못 들은 차례가 목표를 이루고 끝남
  setCodexTimeouts({ haltMs: 300 });
  signal('deaf');
  x.fail(NO);
  await x.say(g.key);
  signal('over');
  await until(() => /over:g3/.test(log()) && g.goal() === 'complete', '목표를 이루고 쉼');
  x.fail({});
  const asks = [];
  for (let i = 0; i < 3; i += 1) { await x.say(g.key); asks.push(count(STATUS)); }
  assert.deepEqual([rows(), asks, count(CUT), x.scope(g.id)], [['ai', 'error', 'ai', 'ai', 'ai'], [1, 1, 1], 0, READ]);
});

test('사람이 끼어든 넓은 차례가 내려놓은 사이에 끝나 소식을 못 들었어도 다음 말은 막히지 않음(오류로 끝나 쉬는 중이어도). Codex 에는 한 번만 묻고, 쉬는 것을 본 뒤의 말에는 묻지 않음', async (t) => {
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  for (const status of ['idle', 'systemError']) {
    const { x, g, rows, log, signal, count } = await wideNow(t, { join: 'in', deaf: 'end', status });
    await codexShell({ threadId: g.id, command: 'ls', cwd: x.work });
    setCodexTimeouts({ haltMs: 300 });
    x.fail(NO);
    await x.say(g.key);
    assert.deepEqual([rows(), count(CUT)], [['ai', 'error'], 0], `${status}: 끼어든 차례는 끊지 않음`);
    x.fail({});
    signal('deaf');
    await x.say(g.key);
    assert.deepEqual([rows(), count(STATUS)], [['ai', 'error', 'ai'], 1], `${status}: 그 차례가 끝난 뒤의 첫 말`);
    for (const n of [2, 3, 4]) {
      await x.say(g.key);
      assert.deepEqual([rows().at(-1), count(STATUS)], ['ai', 1], `${status}: ${n}번째 말`);
    }
    assert.deepEqual([x.scope(g.id), joined(log).filter((v) => v !== 'joined:readOnly')], [READ, []], status);
  }
});

test('차례가 도는지 묻는 데 Codex 가 답하지 않으면 말을 넣지 않고, 기다리는 동안 [멈춤]은 바로 들음. 답하면 다음 말에서 이어짐', async (t) => {
  t.after(() => setCodexTimeouts({ infoMs: 3000, haltMs: 10e3 }));
  const { x, g, rows, run, signal, log, count } = await wideNow(t, { join: 'in', hold: 'go' });
  await codexShell({ threadId: g.id, command: 'ls', cwd: x.work });
  setCodexTimeouts({ haltMs: 300 });
  x.fail(NO);
  await x.say(g.key);
  assert.equal(rows().at(-1), 'error');
  x.fail({ [STATUS]: 'silent', 'thread/goal/set': 'error' });
  setCodexTimeouts({ infoMs: 20e3 });
  const stop = new AbortController(), said = assert.rejects(run('read-only', stop.signal), { code: 'aborted' });
  await until(() => count(STATUS) === 1, '묻는 중');
  const from = performance.now();
  stop.abort();
  await said;
  assert.ok(performance.now() - from < 2000, `멈추기까지 ${Math.round(performance.now() - from)}ms`);
  setCodexTimeouts({ infoMs: 500 });
  await assert.rejects(run('read-only'), { code: 'resume_failed' });
  assert.deepEqual([count(STATUS), count('turn/start')], [2, 1], '답이 없으면 넣지 않음');
  signal('go');
  await until(() => /over:g2/.test(log()), '그 차례가 끝남');
  setCodexTimeouts({ infoMs: 3000 });
  x.fail({});
  await x.say(g.key);
  assert.equal(rows().at(-1), 'ai');
});

test('좁은 목표 차례가 도는 중에 전체 접근으로 바꿔 한 말: 좁은 차례에 넣고 전체 접근으로 도는 것처럼 보이지 않고 오류로 알림. 그 차례가 끝나면 전체 접근으로 돎', async (t) => {
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  const { x, g, rows, log, signal, count } = await wideNow(t, { join: 'in', hold: 'go', ms: 4000 });
  setCodexTimeouts({ haltMs: 300 });
  x.fail({ ...NO, [CUT]: 'error' });
  await x.say(g.key);
  signal('go');
  await until(() => g.turns().length > 1, '좁은 차례가 시작함');
  x.fail({});
  x.pick(g.key, 'full-access');
  await x.say(g.key);
  assert.deepEqual([rows(), joined(log), count('turn/start')], [['ai', 'error', 'error'], [], 1]);
  await until(() => /over:g3/.test(log()), '좁은 차례가 끝남');
  await x.say(g.key);
  assert.deepEqual([rows().at(-1), x.scope(g.id), joined(log)], ['ai', ALL, []]);
});

test('목표는 멈췄지만 그 목표가 시작한 차례가 아직 넓게 돌면: 그 차례만 끊고 같은 말을 좁혀 이어 감(오류로 끝나지 않음). 고른 방식보다 넓지 않은 차례와 사람이 끼어든 차례는 끊지 않음', async (t) => {
  for (const old of [false, true]) for (const miss of [null, 'gone', 'early', 'next', 'done']) for (const [what, before, narrow, wide, then] of [
    ['전체 접근 → 읽기 전용을 고름', (x, g) => x.pick(g.key, 'full-access'), (x, g) => x.pick(g.key, 'read-only'), WIDE, READ], ...(miss ? [] : [['내 설정이 좁아짐', () => {}, (x) => x.set('신뢰를 정하지 않은 폴더'), WRITE.slice(0, 3), READ]]),
  ]) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']), why = `${old ? '0.130.0' : '0.180.0'} ${what} ${miss || ''}`;
    process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 60, more: 1e6, hold: true, old, ...(miss ? { miss: [miss] } : {}) });
    before(x, g);
    await x.say(g.key);
    await until(() => g.turns().length, `${why}: 목표가 시작함`);
    narrow(x, g);
    await x.say(g.key);
    assert.deepEqual([x.wire('turn/start').length, x.wire('turn/interrupt').length, x.scope(g.id)], [2, 1, then], why);
    await until(() => g.turns().length > 2, `${why}: 목표가 이어짐`);
    assert.deepEqual([...new Set(g.turns().map(String))], [String(wide), String(then.slice(0, 3))], why);
    assert.equal(g.turns().filter((v) => String(v) === String(wide)).length, 1, why);
  }
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
  process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 60, more: 1e6 });
  x.pick(g.key, 'read-only'); await x.say(g.key); await until(() => g.turns().length, '목표가 시작함');
  x.pick(g.key, 'full-access'); await x.say(g.key);
  assert.deepEqual(x.wire('turn/interrupt'), [], '좁은 차례');
  const y = world(t, '믿는 폴더'), h = await withGoal(y, LEFT['전체 접근']);
  process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 60, more: 1e6, hold: true });
  y.pick(h.key, 'full-access'); await y.say(h.key); await until(() => h.turns().length, '목표가 시작함');
  await codexShell({ threadId: h.id, command: 'ls', cwd: y.work });
  y.pick(h.key, 'read-only'); await y.say(h.key);
  assert.deepEqual([y.wire('turn/interrupt'), y.wire('turn/start').length], [[], 1], '사람이 끼어든 차례');
});

test('목표를 멈추지 못하고 좁히지 못해도 사람이 끼어든 차례는 끊지 않음. 그 차례가 끝나면 목표는 넓게 이어지지 않음(범위를 바꾸지 못하는 판은 그때 끊음). 고른 방식보다 넓지 않은 목표의 차례도 그대로', async (t) => {
  for (const old of [false, true]) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']), log = join(x.dir, 'log'), why = old ? '0.130.0' : '0.180.0';
    Object.assign(process.env, { FAKE_CODEX_GOAL: JSON.stringify({ ms: 60, more: 1e6, hold: 'go', old }), FAKE_CODEX_LOG: log });
    const run = (approval) => runCodex({ mode: 'chat', cwd: x.work, prompt: '말', system: '', askApproval: async () => 'deny', aiOptions: { approval }, threadId: g.id, foreign: true });
    await run('full-access');
    await until(() => g.turns().length, '목표가 시작함');
    assert.equal((await codexShell({ threadId: g.id, command: 'ls', cwd: x.work })).output, '셸 결과', '목표가 도는 차례에 내가 친 ! 명령이 끼어듦');
    x.fail(NO);
    await assert.rejects(run('read-only'), { code: 'resume_failed' });
    assert.deepEqual([g.turns(), x.wire('turn/interrupt')], [[WIDE], []], why);
    writeFileSync(`${log}.go`, '');
    if (old) await until(() => g.goal() === 'paused', '이어서 시작한 넓은 차례를 끊음'); else await until(() => g.turns().length > 1, '그 차례 뒤');
    assert.deepEqual([g.turns().slice(1, 2), x.wire('turn/interrupt').length], [[old ? WIDE : READ.slice(0, 3)], old ? 1 : 0], why);
    if (old) { x.fail({}); await run('read-only'); await until(() => g.turns().length > 2, '다음 말 뒤'); assert.deepEqual([g.turns()[2], x.scope(g.id)], [READ.slice(0, 3), READ]); }
  }
  const y = world(t, '믿는 폴더'), h = await withGoal(y, LEFT['전체 접근']);
  process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 60, more: 1e6 });
  y.pick(h.key, 'read-only');
  await y.say(h.key);
  await until(() => h.turns().length, '목표가 시작함');
  y.pick(h.key, 'full-access');
  y.fail(NO);
  await y.say(h.key);
  assert.deepEqual([y.wire('turn/start').length, y.wire('turn/interrupt'), y.wire('thread/settings/update')], [1, [], []]);
});

test('목표가 시작한 차례가 도는 중에 한 말: 그 차례가 먼저 끝나도 내 답을 받고 나서 끝나고, 멈춘 목표를 다시 켬. 말이 그 차례에 들어갔으면 그 차례의 끝이 내 답의 끝', async (t) => {
  for (const join of ['before', 'after', 'in', 'in-old', 'next-in', 'in-quiet']) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['전체 접근']);
    process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 1e7, more: 1e6, join });
    x.pick(g.key, 'read-only');
    await x.say(g.key);
    await until(() => g.turns().length === 1, `${join}: 목표가 시작함`);
    const from = performance.now();
    await x.say(g.key);
    assert.deepEqual(x.orch.solo.logs.readLog(g.key).filter((e) => ['ai', 'error'].includes(e.type)).map((e) => e.text), ['진짜 답', '진짜 답'], join);
    if (!['after', 'in-quiet'].includes(join)) assert.ok(performance.now() - from < 9000, `${join}: 차례가 끝나면 바로`); // 들어간 것을 알 수 없으면 새 차례를 기다린 뒤에(GOAL_NEXT_MS). after 는 새 차례가 그보다 오래 돎
    await until(() => g.goal() === 'active' && g.turns().length === 2, `${join}: 목표를 다시 켬`);
    assert.deepEqual(x.wire('turn/interrupt'), []);
  }
});

test('목표가 스스로 시작한 차례 가리기(순수): 앱이 시킨 차례와 말이 든 차례는 빼고, 확실하지 않으면 시킨 것으로', () => {
  const at = () => { const g = new GoalTurns(), note = (method, more) => g.note(method, { threadId: 't', ...more }); return { g, start: (id) => note('turn/started', { turn: { id } }), end: (id) => note('turn/completed', { turn: { id } }), item: (type) => note('item/started', { item: { type } }), own: () => g.own.get('t'), note }; };
  const a = at();
  a.start('g1'); assert.equal(a.own(), 'g1');
  a.end('g1'); assert.equal(a.own(), undefined);
  for (const method of ['turn/start', 'turn/steer', 'review/start', 'thread/compact/start', 'thread/shellCommand']) {
    const b = at();
    b.start('g1');
    const answered = b.g.sent(method, 't');
    assert.equal(b.own(), undefined, `${method}: 도는 차례에 말을 넣음`);
    b.end('g1'); b.start('u1');
    assert.equal(b.own(), undefined, `${method}: 답보다 먼저 시작함`);
    answered({}); assert.equal(b.own(), undefined);
    b.end('u1'); b.start('g2');
    assert.equal(b.own(), 'g2', `${method}: 시킨 차례가 끝난 뒤`);
  }
  const c = at(), lost = c.g.sent('turn/start', 't');
  lost(); c.start('u1'); assert.equal(c.own(), undefined, '답을 듣지 못했지만 뒤늦게 시작함');
  const d = at(), refused = d.g.sent('turn/start', 't');
  refused(null); d.start('g1'); assert.equal(d.own(), 'g1', '거절된 요청은 차례가 없음');
  for (const type of ['userMessage', 'enteredReviewMode', 'contextCompaction']) { const e = at(); e.start('x'); e.item('agentMessage'); assert.equal(e.own(), 'x'); e.item(type); assert.equal(e.own(), undefined, type); }
  const f = at(), on = () => f.g.active.has('t');
  f.note('thread/goal/updated', { goal: { status: 'active' } }); assert.equal(on(), true);
  f.g.sent('thread/goal/get', 't')(); assert.equal(on(), true, '읽지 못하면 아는 대로');
  f.g.sent('thread/goal/get', 't')({ goal: null }); assert.equal(on(), false);
  f.g.sent('thread/goal/set', 't')({ goal: { status: 'active' } }); f.note('thread/goal/cleared'); assert.equal(on(), false);
  const h = at(), did = [], plan = (n) => h.g.later.set('t', () => did.push(n));
  h.start('u1'); plan(1); assert.deepEqual(did, []); h.end('u1'); h.end('u1'); assert.deepEqual(did, [1], '도는 차례가 끝나면 한 번');
  plan(2); h.g.sent('turn/start', 't'); h.end('u2'); assert.deepEqual(did, [1], '새로 시킨 말이 있으면 버림');
  plan(3); h.g.cutting.set('t', {}); h.g.said('t'); h.end('u3'); assert.deepEqual([did, h.g.cutting.size], [[1], 0], '새 말이 오면 하던 것과 할 것을 모두 버림');
  const w = at(), left = () => w.g.wide.get('t')?.turn, finish = (id, status) => w.note('turn/completed', { turn: { id, status } });
  w.g.wide.set('t', { turn: 'g1' }); finish('g1', 'completed'); assert.equal(left(), '', '스스로 끝남: 다음 차례도 넓게 시작했을 수 있음');
  finish('g2', 'interrupted'); assert.equal(left(), undefined, '끊긴 것을 봄');
});

// ---------- 이어지는 목표는 늘 화면의 실행 안에서만 돌아요(1.0.0 전 실제 확인: 멈춘 목표가 다음 말 뒤에 [멈추기] 없이 다시 돌았음)
const chatRun = (x, g, o = {}) => runCodex({ mode: 'chat', cwd: x.work, prompt: '말', system: '', askApproval: async () => 'deny', threadId: g.id, foreign: true, ...o });
const stillGoing = (run) => Promise.race([run.then(() => false, () => false), sleep(150).then(() => true)]);

test('내 말 뒤에 이어지는 목표: 그 차례가 끝날 때까지 같은 실행이 받고, 이루면 바로 끝남', async (t) => {
  t.after(() => setCodexTimeouts({ goalMs: 0 }));
  setCodexTimeouts({ goalMs: 10e3 });
  const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['쓰기']), from = performance.now();
  process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 250, more: 2, say: '목표' });
  const r = await chatRun(x, g);
  assert.deepEqual([g.goal(), g.turns().length, r.goal.status], ['complete', 3, 'complete']);
  assert.deepEqual([r.texts.length, r.texts[0], r.texts[1]], [2, '진짜 답', r.text], '내 물음의 답이 목표의 마지막 말에 밀려 접히지 않음');
  assert.match(r.text, /^목표 g\d+$/, '답은 마지막 말만: 접힌 줄에 같은 글이 두 번 남지 않게');
  assert.ok(performance.now() - from < 6000, '이룬 뒤에는 더 기다리지 않음');
});

test('도는 목표를 [멈추기]: 목표도 멈춰서, 다음 말 뒤에 저절로 다시 돌지 않음', async (t) => {
  t.after(() => setCodexTimeouts({ goalMs: 0 }));
  setCodexTimeouts({ goalMs: 10e3 });
  for (const how of ['user', 'quit']) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['쓰기']), stop = new AbortController();
    process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: 1e7, more: 1e6 });
    const run = chatRun(x, g, { signal: stop.signal });
    await until(() => g.turns().length === 1, '목표가 이어짐');
    assert.equal(await stillGoing(run), true, '도는 동안 실행도 도는 것으로');
    stop.abort(how);
    if (how === 'quit') await assert.rejects(run, { code: 'aborted' });
    else { const r = await run; assert.deepEqual([r.text, r.kept, r.texts], ['진짜 답', true, undefined], '이미 끝난 내 답은 답으로 남음'); }
    await until(() => x.wire('turn/interrupt').length > 0, '차례를 끊음');
    if (how === 'quit') { assert.equal(g.goal(), 'active', '앱을 끈 것은 목표를 멈춘 것이 아님'); continue; }
    await until(() => g.goal() === 'paused', '목표도 멈춤');
    assert.equal((await codexGoal(g.id)).status, 'paused', '화면에도 멈춤');
    const n = g.turns().length;
    await chatRun(x, g);
    await sleep(80);
    assert.deepEqual([g.goal(), g.turns().length], ['paused', n]);
  }
});

test('목표의 다음 차례를 기다리는 사이 [멈추기]: 바로 끝나고 목표도 멈춤. 기다려도 오지 않으면 멈춰 두고 다음 말에서 이어짐', async (t) => {
  t.after(() => setCodexTimeouts({ goalMs: 0 }));
  for (const how of ['stop', 'late']) {
    setCodexTimeouts({ goalMs: how === 'stop' ? 10e3 : 200 });
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['쓰기']), stop = new AbortController();
    process.env.FAKE_CODEX_GOAL = JSON.stringify({ idle: true });
    const run = chatRun(x, g, { signal: stop.signal });
    await until(() => x.wire('turn/start').length === 1 && g.goal() === 'active', '목표를 다시 켬');
    if (how === 'stop') { await sleep(120); stop.abort('user'); assert.equal((await run).kept, true); } else await run;
    await until(() => g.goal() === 'paused', how);
    assert.deepEqual([g.turns(), (await codexGoal(g.id)).status], [[], how === 'stop' ? 'paused' : 'active'], how);
  }
});

test('이어지는 목표를 멈추거나 목표가 실패해도 내 물음의 답은 답으로 남고, 도는 동안 목표 줄이 보임(채널·홈)', async (t) => {
  t.after(() => setCodexTimeouts({ goalMs: 0 }));
  setCodexTimeouts({ goalMs: 10e3 });
  for (const where of ['채널', '홈']) for (const how of ['멈추기', '실패', '이룸', '철회']) {
    const x = world(t, '믿는 폴더'), g = await withGoal(x, LEFT['쓰기']), at = where === '채널' ? 1 : g.key, why = `${where} ${how}`;
    process.env.FAKE_CODEX_GOAL = JSON.stringify({ ms: ['멈추기', '철회'].includes(how) ? 1e7 : 200, say: '목표', fail: how === '실패' });
    if (at === 1) await x.adopt(1, g.key);
    const run = x.say(at);
    await until(() => g.turns().length === 1, `${why}: 목표가 이어짐`);
    await until(() => x.orch.live.extra(at).goal?.status === 'active', `${why}: 목표 줄`);
    if (how === '멈추기') x.orch.cancel(at);
    if (how === '철회') x.orch.stopWithdrawn(at);
    await run;
    const rows = (at === 1 ? x.orch : x.orch.solo).logs.readLog(at).filter((e) => ['ai', 'error'].includes(e.type)).slice(-1);
    if (how === '철회') { assert.deepEqual([rows[0]?.type, rows[0]?.stopped], ['error', true], `${why}: 까닭이 남음 ${JSON.stringify(rows)}`); continue; }
    assert.equal(rows[0]?.type, 'ai', `${why}: ${JSON.stringify(rows)}`);
    assert.deepEqual((rows[0].parts || []).filter((p) => p.kind === 'text').map((p) => p.text), [], `${why}: 접힌 줄에 같은 글이 또 나오지 않음`);
    if (how === '이룸') assert.match(rows[0].text, /^진짜 답\n\n목표 g\d+$/, why); else assert.equal(rows[0].text, '진짜 답', why);
    assert.equal(x.orch.live.extra(at).goal?.status, { 멈추기: 'paused', 실패: 'blocked', 이룸: 'complete' }[how], why);
  }
});

test('목표 기록(순수): 망가진 파일은 없는 것으로 보고, 많이 쌓이면 오래된 것부터 버림', () => {
  const at = join(home, 'goals.json'), paused = (updatedAt) => ({ status: 'paused', updatedAt });
  for (const text of ['', '{', '[]', 'null', '{"a":1,"b":[1],"c":["1","2"]}']) { writeFileSync(at, text); configureCodexGoals(at); assert.equal(goalHeld('a', paused(1)), false, text); }
  for (let i = 0; i < 205; i++) noteGoal(`t${i}`, 7);
  configureCodexGoals(at);
  assert.deepEqual(['t4', 't5', 't204'].map((id) => goalHeld(id, paused(7))), [false, true, true]);
  assert.deepEqual([goalHeld('t9', paused(8)), goalHeld('t9', { status: 'active', updatedAt: 7 }), goalHeld('t9', null)], [false, false, false]);
  configureCodexGoals('');
});

test('작업 트리의 하위 폴더: 본 저장소의 신뢰를 거두고 작업 트리 맨 위에만 남기면(Codex 는 보지 않음) 쓰던 작업이 다음 말부터 읽기 전용', async (t) => {
  for (const where of ['채널', '홈']) {
    const x = world(t, '신뢰 목록 없음'), main = join(home, `${x.dir.split('/').pop()}-main`), link = join(main, '.git', 'worktrees', 'w');
    mkdirSync(link, { recursive: true });
    for (const [f, text] of [[join(main, '.git', 'HEAD'), 'ref: refs/heads/main'], [join(link, 'gitdir'), join(x.dir, '.git')], [join(link, 'commondir'), '../..'], [join(x.dir, '.git'), `gitdir: ${link}`]]) writeFileSync(f, `${text}\n`);
    const at = where === '채널' ? 1 : await x.home(), now = () => (at === 1 ? x.rooms[1].codexThreadId : x.id(at)), trust = (dir) => x.set('신뢰 목록 없음', { projects: { [dir]: { trust_level: 'trusted' } } });
    trust(main);
    await x.say(at);
    const id = now();
    assert.deepEqual(x.scope(id), WRITE, `${where}: 본 저장소를 믿음`);
    trust(x.dir);
    for (const when of ['첫 말', '둘째 말']) {
      await x.say(at);
      assert.deepEqual([now(), x.scope(id)], [id, READ], `${where}: ${when}`);
    }
  }
});

test('다른 앱이 바깥 샌드박스(externalSandbox)로 돌리던 작업: 말마다 막히지 않고 같은 작업으로 받는 곳의 방식대로 이어짐', async (t) => {
  for (const [trust, pick, want] of [['믿는 폴더', '', WRITE], ['신뢰를 정하지 않은 폴더', '', READ], ['믿는 폴더', 'read-only', READ]]) for (const approvalPolicy of ['on-request', 'never']) {
    const x = world(t, trust), id = await x.adopt(1, await x.outside({ sandbox: { type: 'externalSandbox', networkAccess: 'enabled' }, approvalPolicy }));
    if (pick) x.pick(1, pick);
    await twice(x, 1, id, want, `${trust} ${pick} ${approvalPolicy}`, !pick && want === READ && approvalPolicy === 'never' ? 1 : 0); // 묻지 않기로 쓰던 것을 읽기 전용으로 좁힐 때만 한 번 알림
  }
});

test('채널을 떠나 에이전트 화면으로 돌아온 작업: 채널에서 넓게 쓴 범위가 남지 않고 같은 작업으로 이어짐', async (t) => {
  for (const again of [false, true]) {
    const x = world(t, '믿는 폴더');
    x.pick(1, 'auto');
    const key = await x.home();
    await x.say(key);
    const id = await x.adopt(1, key);
    await x.say(1);
    await x.leave(1);
    if (again) x.open();
    x.set('신뢰를 정하지 않은 폴더');
    for (let i = 0; i < 2; i += 1) { await x.say(key); assert.equal(x.id(key), id, '같은 작업'); assert.deepEqual(x.scope(id), READ); }
  }
});

test('앱 터미널에서 이어 쓰며 넓힌 작업: 채널로 돌아온 다음 말부터 채널의 방식(내 설정이 무엇을 여는지 몰라도)', async (t) => {
  for (const mine of [{}, { default_permissions: 'mine' }]) {
    const x = world(t, '신뢰를 정하지 않은 폴더', mine);
    await x.say(1);
    const id = x.rooms[1].codexThreadId;
    assert.equal(x.orch.useSession('terminal:1', 'codex', id), true); // main.mjs 의 터미널 열기·닫기
    const token = await x.orch.terminalResumeStart(1, 'codex', id, x.work);
    x.thread(id, left(x.work, LEFT['쓰기 + 네트워크'])); // 터미널의 Codex 에서 방식을 넓힘
    await x.orch.terminalResumeFinish(token);
    x.orch.releaseSession('terminal:1', 'codex', id);
    await twice(x, 1, id, READ, `터미널 ${JSON.stringify(mine)}`);
  }
});

test('다른 앱에서 계획 모드로 두고 온 작업: 계획 모드를 고르지 않은 채널의 첫 말부터 보통으로 돌림', async (t) => {
  const x = world(t);
  const id = await x.adopt(1, await x.outside({ ...LEFT['읽기'], collab: { mode: 'plan', settings: { model: 'gpt-5.5' } } }));
  x.orch.pickRoomOptions(1, 'codex', { ...x.orch.pickedOptions(1, 'codex'), model: 'gpt-5.5' }); // 가짜는 연 모델을 알려 주지 않아요
  await twice(x, 1, id, READ, '계획 모드');
  assert.equal(x.state()[id].collab.mode, 'default');
});

test('overScope(순수): 넓은 칸만 좁히고, 남은 것이 더 좁은 칸은 넓히지 않음', () => {
  const opened = (sandbox, more = {}) => ({ sandbox, approvalPolicy: 'on-request', approvalsReviewer: 'user', ...more }), write = { sandbox: 'workspace-write', approvalPolicy: 'on-request' };
  const at = (o, mode, more = {}) => overScope(o, mode, { cwd: '/w', moved: true, ...more });
  assert.equal(at(opened(ws), write), null, '같으면 건드리지 않음');
  assert.equal(at(opened(ro), write), null, '남은 읽기 전용을 넓히지 않음');
  assert.deepEqual(at(opened({ ...ro, networkAccess: true }), write), { sandbox: 'read-only' }, '읽기 전용의 네트워크만 닫음');
  assert.deepEqual(at(opened(ws), {}), { sandbox: 'read-only' }, '모르는 칸은 좁은 쪽');
  for (const more of [{ networkAccess: true }, { writableRoots: ['/more'] }]) assert.deepEqual(at(opened({ ...ws, ...more }), write), { sandbox: 'workspace-write' }, '망과 다른 폴더를 뺀 쓰기로');
  assert.deepEqual(at(opened(ws, { runtimeWorkspaceRoots: ['/w', '/w/other'] }), write), { sandbox: 'workspace-write', runtimeWorkspaceRoots: ['/w'] });
  assert.equal(at(opened(ws, { runtimeWorkspaceRoots: ['/w/'] }), write), null, '끝의 / 만 다른 것은 같은 폴더');
  assert.equal(at(opened({ ...ws, networkAccess: true, writableRoots: ['/more'] }), write, { config: { sandbox_workspace_write: { network_access: true, writable_roots: ['/more'] } } }), null, '내 설정에 열어 둔 것');
  assert.equal(at(opened(ws, { activePermissionProfile: { id: 'mine' } }), { approvalPolicy: 'on-request' }, { config: { default_permissions: 'mine' } }), null, '내 권한 프로필 그대로');
  assert.deepEqual(at(opened(all, { approvalPolicy: 'never', approvalsReviewer: 'guardian_subagent' }), write), { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' });
  assert.equal(at(opened(all, { approvalPolicy: 'never', approvalsReviewer: 'auto_review' }), { sandbox: 'danger-full-access', approvalPolicy: 'never' }), null, '묻지 않는 방식에는 검토할 것이 없음');
  assert.deepEqual(at(opened(ws, { runtimeWorkspaceRoots: ['/w', '/w/other', '/more'] }), write, { config: { sandbox_workspace_write: { writable_roots: ['/more'] } } }).runtimeWorkspaceRoots, ['/w', '/more'], '내 설정의 폴더는 남김');
  // 옮겨 온 것이 아니면 모르는 칸은 그대로 두고(전체 접근·묻지 않음이 남았을 때만 좁은 쪽으로), 아는 칸은 똑같이 견줌
  const stay = (o, mode) => overScope(o, mode, { cwd: '/w' });
  assert.equal(stay(opened({ ...ws, networkAccess: true }), {}), null);
  assert.equal(stay(opened({ type: 'externalSandbox' }), write), null);
  assert.deepEqual(stay(opened(all, { approvalPolicy: 'never' }), {}), { sandbox: 'read-only', approvalPolicy: 'on-request' });
  assert.deepEqual(stay(opened(ws), { sandbox: 'read-only' }), { sandbox: 'read-only' });
  assert.deepEqual(stay(opened({ ...ws, networkAccess: true }, { approvalsReviewer: 'auto_review' }), write), { sandbox: 'workspace-write', approvalsReviewer: 'user' });
});
