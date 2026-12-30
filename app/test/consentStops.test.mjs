// [모두 철회]의 확인 창이 말하는 수가 실제로 멈추는 것과 같은지: 진짜 방 서버의 철회 기록(aiConsent.mjs)을 진짜 읽기(sendConsent.mjs)로 받아,
// 진짜 조정부·서비스 봇 실행기에서 멈춘 것을 세어 견줘요. 에이전트는 가짜예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../../server/src/server.js';
import { appClient, PROTO_HEADER } from '../../server/test/support/client.js';
import { botOff, hasGrant } from '../core/aiGrant.mjs';
import { clearedConsents, createSendConsent, workGrants } from '../electron/sendConsent.mjs';
import { SvcRunner } from '../electron/serviceBots/runner.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const PATH = '/api/me/ai-consents';

/** 새 서버에 가입한 사람 하나와 그 사람의 채널 둘 */
async function person(t) {
  const srv = createRoomServer({ dbPath: ':memory:', rateLimit: false, backupDir: '' });
  t.after(() => srv.close());
  await new Promise((ok) => { srv.server.listen(0, '127.0.0.1', ok); });
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
    return { status: res.status, ...await res.json() };
  };
  const client = appClient(raw), who = { email: 'me@example.com', password: 'password-test-1' };
  await client('POST', '/api/signup', { ...who, name: '윤시험' });
  const { token } = await client('POST', '/api/login', who);
  const made = [];
  for (const title of ['하나', '둘']) made.push((await client('POST', '/api/rooms', { title, visibility: 'private', ai: 'claude', invite: [] }, token)).room);
  const put = async (body) => { const r = await raw('PUT', PATH, body, token); assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  return { rooms: made.map((r) => r.id), space: made[0].spaceId, put, read: () => raw('GET', PATH, undefined, token),
    set: (scope, at, allowed = true, provider = 'claude') => put({ provider, scope, version: 1, ...(at && typeof at === 'object' ? at : { roomId: at }), allowed }) };
}

/** 멈출 때까지 일하는 에이전트를 붙인 Mac. left: 범위 → 답이 끝난 뒤 남은 { jobs, repeats }(Claude 의 열린 세션) */
function mac(p, answer = p.read) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-stops-')), work = join(home, 'shop');
  mkdirSync(work, { recursive: true });
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', 1);
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }) };
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const conns = new Map(p.rooms.map((roomId) => [roomId, new FakeServer({ roomId, stages: [{ id: 's', label: '개발' }], members: [{ userId: 1, name: me.name, ai: 'claude' }], flow: false }).connect(me)]));
  const conn = conns.get(p.rooms[0]), first = conn.api.bind(conn);
  conn.api = (m, path, b) => { const other = conns.get(Number(/^\/api\/rooms\/(\d+)/.exec(path)?.[1])); return other && other !== conn ? other.api(m, path, b) : first(m, path, b); };
  const runs = [];
  const run = (ai) => (args) => new Promise((ok, no) => {
    const x = { ai, stopped: false };
    runs.push(x);
    args.signal.addEventListener('abort', () => { x.stopped = true; no(Object.assign(new Error('aborted'), { code: 'aborted' })); }, { once: true });
  });
  const disk = fakeDisk({ roomId: p.rooms[0] });
  for (const id of p.rooms) disk.store.setRoom(id, { folder: mkdtempSync(join(home, 'room-')) });
  const orch = new Orchestrator({ connection: conn, askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5,
    deps: { store: disk.store, logs: disk.logs, runners: { claude: run('claude'), codex: run('codex'), claudeSide: run('claude') }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, api, home, confirm: async () => ({ ok: true }), roomTitle: () => '' } } });
  orch.on('error', () => {});
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  const left = new Map(), closed = [];
  Object.assign(orch.claudeLive, { hosts: left, openScopes: () => [...left.keys()], tasks: (k) => Array.from({ length: left.get(k)?.jobs || 0 }, (_, i) => ({ id: `t${i}` })), board: () => [],
    repeats: (k) => left.get(k)?.repeats || 0, stopRepeats() {}, close: (k) => { if (left.has(k)) closed.push(left.get(k)); left.delete(k); } });
  const svc = new SvcRunner({ api: async () => ({}), me: () => ({ userId: 1 }), device: () => 'mac-a', home: {}, execute: async () => ({}), askApproval: async () => 'deny' });
  const bot = (roomId, provider = 'claude', extra = {}) => {
    const job = { platform: provider, item: { kind: 'schedule', roomId, runId: svc.jobs.size + 1, askerId: null }, ac: new AbortController(), ...extra };
    svc.jobs.set(job.item.runId, job);
    return job;
  };
  let prefs = {};
  const consent = createSendConsent({ store: { scopedPrefs: () => prefs, setScopedPrefs: (x) => { prefs = { ...prefs, ...x }; } }, consents: answer, who: () => 'me', online: () => true,
    changed: (now) => { orch.withdraw(now); svc.withdraw(now.grants, now.off); told += 1; } });
  let told = 0;
  return {
    orch, runs, left, closed, svc, bot,
    async home(ai) { const key = await orch.solo.create(ai, work); const before = runs.length; void orch.solo.chat(await orch.solo.prepare(key), '하던 일').catch(() => {}); await until(() => runs.length > before, `${ai} 홈`); return key; },
    async room(id) { const before = runs.length; void orch.chat(id, '하던 일').catch(() => {}); await until(() => runs.length > before, `채널 ${id}`); },
    /** 확인 창이 말할 수(main.mjs consentStops 와 같은 순서) */
    async count() { let now; const cut = await orch.consentStops(async (rooms) => (now = await consent.afterClear(rooms))); return { ...cut, work: cut.work + svc.hitBy(now.grants, now.off).length }; },
    /** 서버에서 모두 철회하고, 그 알림으로 실제로 멈춘 수 */
    async clear() {
      await p.put({ clear: true });
      const at = told;
      consent.refresh();
      await until(() => told > at, '철회를 읽음');
      await new Promise((ok) => { setTimeout(ok, 20); }); // 도는 차례가 끝난 뒤에 닫는 세션까지
      const sum = (k) => closed.reduce((s, x) => s + (x[k] || 0), 0);
      return { work: runs.filter((x) => x.stopped).length + [...svc.jobs.values()].filter((j) => j.ac.signal.aborted).length, jobs: sum('jobs'), repeats: sum('repeats') };
    },
  };
}

const CASES = [
  ['허용한 적이 없음: 채널의 일만 멈추고 홈의 작업은 이어짐', { work: 1, jobs: 0, repeats: 0 }, async (p, m) => { await m.home('claude'); await m.room(p.rooms[0]); }],
  ['홈의 작업만 돎: 멈추는 것이 없음', { work: 0, jobs: 0, repeats: 0 }, async (p, m) => { const key = await m.home('claude'); m.left.set(key, { jobs: 2, repeats: 1 }); }],
  ['Claude 만 허용: 홈의 Claude 는 멈추고 Codex 는 이어짐', { work: 1, jobs: 1, repeats: 0 }, async (p, m) => {
    await p.set('private', null);
    m.left.set(await m.home('claude'), { jobs: 1 });
    await m.home('codex');
  }],
  ['여러 채널: 도는 일과, 답이 끝난 뒤 남은 백그라운드 작업·되풀이', { work: 2, jobs: 3, repeats: 1 }, async (p, m) => {
    for (const id of p.rooms) await m.room(id);
    m.left.set(p.rooms[0], { jobs: 1 });
    m.left.set(p.rooms[1], { jobs: 2, repeats: 1 });
    m.left.set(await m.home('claude'), { jobs: 5, repeats: 5 });
  }],
  ['서비스 봇: 허용한 곳의 것과 개인 것은 멈추고, 허용한 적 없는 플랫폼의 것은 이어짐', { work: 2, jobs: 0, repeats: 0 }, async (p, m) => {
    await p.set('service', p.rooms[0]);
    m.bot(p.rooms[0]); m.bot(null); m.bot(p.rooms[1]); m.bot(null, 'codex');
    m.bot(p.rooms[0], 'claude', { saved: { data: { turn: 'x' } } }); // 답을 다 받아 올리기만 남음
  }],
  ['서비스 봇: 워크스페이스째 허용', { work: 2, jobs: 0, repeats: 0 }, async (p, m) => { await p.set('service', { spaceId: p.space }); for (const id of p.rooms) m.bot(id); m.bot(p.rooms[0], 'codex'); }],
  ['동료가 부른 서비스 봇: 허용한 적 없는 채널·플랫폼의 것도 멈춤', { work: 3, jobs: 0, repeats: 0 }, async (p, m) => {
    await p.set('service', p.rooms[0]);
    const asked = (kind) => ({ item: { kind, roomId: p.rooms[1], runId: m.svc.jobs.size + 1, askerId: 2 } });
    m.bot(p.rooms[0], 'claude', { item: { ...asked('mention').item, roomId: p.rooms[0] } });
    m.bot(p.rooms[1], 'claude', asked('mention'));
    m.bot(p.rooms[1], 'codex', asked('mention'));
    m.bot(p.rooms[1], 'codex'); // 스스로 시작해 아직 허용을 기다리는 일
  }],
  ['꺼진 채널: 이미 멈춘 곳은 세지 않고 켜진 채널의 것만', { work: 1, jobs: 0, repeats: 0 }, async (p, m) => { await p.set('workspace', p.rooms[0], false); await m.room(p.rooms[1]); await m.home('claude'); }],
  ['전에 거둔 홈의 허용: 그 뒤 도는 것이 있으면 그것도', { work: 2, jobs: 0, repeats: 0 }, async (p, m) => { await p.set('private', null); await p.set('private', null, false); await p.set('service', p.rooms[1]); await m.home('claude'); await m.room(p.rooms[0]); }],
];
for (const [name, want, start] of CASES) {
  test(`모두 철회: 센 것 = 멈춘 것 · ${name}`, async (t) => {
    const p = await person(t), m = mac(p);
    await start(p, m);
    const said = await m.count();
    assert.deepEqual(said, want);
    assert.equal(m.runs.some((x) => x.stopped), false, '세는 동안에는 멈추지 않음');
    assert.deepEqual(await m.clear(), said);
  });
}

test('모두 철회: 미리 만든 거둔 것이 서버가 알려 주는 것과 같은 곳을 막음(다이렉트 메시지·전에 거둔 것·워크스페이스 허용 포함)', async (t) => {
  const p = await person(t);
  await p.set('private', null, true, 'codex');
  await p.set('images', null);
  await p.set('service', { spaceId: p.space });
  await p.set('service', p.rooms[0], false);
  await p.set('workspace', p.rooms[1]);
  await p.set('context', p.rooms[0]);
  await p.set('bot', p.rooms[0]);
  await p.set('ask', null);
  const guess = clearedConsents(await p.read(), p.rooms);
  await p.put({ clear: true });
  const now = await p.read();
  assert.deepEqual(now.grants, []);
  for (const provider of ['claude', 'codex', 'cursor']) for (const roomId of [null, ...p.rooms]) for (const scope of ['private', 'images', 'files', 'rewrite', 'workspace', 'service']) {
    const g = { provider, scope, roomId, version: 1 };
    assert.equal(hasGrant(guess.off, g), hasGrant(now.revoked, g), JSON.stringify(g));
  }
  // 봇은 허용한 적 없는 채널에서도(앞으로 참여할 채널까지) 거둔 것이 돼요
  const real = await seen(p);
  for (const provider of ['claude', 'codex', 'cursor']) for (const scope of ['bot', 'service']) for (const roomId of [...p.rooms, 999]) {
    const g = { provider, scope, roomId, version: 1 };
    assert.deepEqual([botOff(guess.off, g), botOff(real.off, g)], [true, true], JSON.stringify(g));
  }
});

/** 진짜 서버의 지금 기록을 앱이 읽은 꼴 { grants, off } */
async function seen(p) {
  let now;
  const consent = createSendConsent({ store: { scopedPrefs: () => ({}), setScopedPrefs() {} }, consents: p.read, who: () => 'me', online: () => true, changed: (x) => { now = x; } });
  consent.refresh();
  await until(() => now, '읽음');
  return now;
}

test('봇 홈의 철회와 모두 철회는 지금 허용한 채널만 빼고 막고, 채널 하나의 철회는 그 채널만 막음(진짜 서버)', async (t) => {
  const p = await person(t);
  const [a, b] = p.rooms;
  const off = async (scope, provider = 'claude') => { const { off: rows } = await seen(p); return [a, b].map((roomId) => botOff(rows, { provider, scope, roomId, version: 1 })); };
  assert.deepEqual([await off('bot'), await off('service')], [[false, false], [false, false]], '정한 적 없음');
  for (const scope of ['bot', 'service']) {
    await p.set(scope, a);
    await p.set(scope, a, false);
    assert.deepEqual(await off(scope), [true, false], `${scope}: 마지막 하나를 거둬도 그 채널만`);
    await p.set(scope, a);
    assert.deepEqual(await off(scope), [false, false], `${scope}: 다시 허용`);
  }
  await p.set('service', null);
  await p.set('service', null, false);
  assert.deepEqual([await off('service'), await off('service', 'codex'), await off('bot')], [[false, true], [false, false], [false, false]], '봇 홈: 그 플랫폼의 서비스 봇만, 허용이 살아 있는 채널은 빼고');
  await p.set('service', null);
  assert.deepEqual(await off('service'), [false, false]);
  await p.put({ clear: true });
  assert.deepEqual([await off('bot'), await off('service'), await off('bot', 'codex')], [[true, true], [true, true], [true, true]]);
  await p.set('bot', b);
  assert.deepEqual([await off('bot'), await off('service')], [[true, false], [true, true]], '한 채널만 다시 허용');
  await p.set('bot', { spaceId: p.space });
  assert.deepEqual(await off('bot'), [false, false], '워크스페이스째 다시 허용');
  await p.set('service', null);
  assert.deepEqual(await off('service'), [true, false], '봇 홈을 다시 허용하면 따로 거둔 채널만 남음');
});

test('모두 철회: 동료가 부른 채널 봇도 미리 센 것과 멈추는 것이 같고, 거둔 봇을 적지 않는 옛 서버면 세지 않음', async (t) => {
  const p = await person(t), m = mac(p);
  const stopped = [];
  const called = (roomId, provider) => m.orch.whileSending([], () => stopped.push(`${roomId}/${provider}`), true, null, { provider, scope: 'bot', roomId, version: 1 });
  await p.set('bot', p.rooms[0]);
  called(p.rooms[0], 'claude'); called(p.rooms[1], 'codex');
  const read = await p.read();
  const count = (answer) => m.orch.hitBy(clearedConsents(answer, p.rooms)).rows.length;
  assert.equal(count(read), 2);
  const { everywhere, ...old } = read;
  assert.equal(count(old), 0);
  await m.clear();
  assert.equal(stopped.length, 2);
});

test('모두 철회: 바뀐 것을 알리지 않는 옛 서버면 도는 일이 멈추지 않으니 세지 않고, 읽지 못하면 수를 말하지 않음', async (t) => {
  const p = await person(t);
  const old = mac(p, async () => ({ grants: [{ provider: 'claude', scope: 'private', roomId: null, version: 1 }] }));
  await old.home('claude');
  assert.deepEqual(await old.count(), { work: 0, jobs: 0, repeats: 0 });
  const cut = mac(p, async () => { throw new Error('끊김'); });
  await assert.rejects(cut.count(), /끊김/);
});

test('곁질문은 도는 작업으로 세지 않고, 줄에 선 봇 부름도 세지 않음: 도는 차례를 멈추는 것만', async (t) => {
  const p = await person(t), m = mac(p);
  await m.room(p.rooms[0]);
  void m.orch.side(p.rooms[0], '곁질문', async () => ({ ai: 'claude', cwd: tmpdir() })).catch(() => {});
  await until(() => m.runs.length === 2, '곁질문');
  const done = m.orch.whileSending(workGrants('claude', { roomId: p.rooms[1] }), () => {}, false, () => null);
  assert.equal((await m.count()).work, 1);
  done();
});

test('Mac 과 폰의 확인 창은 같은 셈을 써요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /orchestrator\.consentStops\(async \(rooms\) => \(now = await sendConsent\.afterClear\(rooms\)\)\);\n  return \{ \.\.\.cut, work: cut\.work \+ svcRunner\.hitBy\(now\.grants, now\.off\)\.length \};/);
  assert.match(main, /handle\('ai:consentStops', \(\) => \{ needUser\(\); return consentStops\(\); \}\);/);
  assert.match(main, /consentStops: \(\) => \{ needUser\(\); return consentStops\(\); \},/);
});
