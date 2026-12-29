// 폰의 에이전트 목록(S2A-58): 폰은 Mac 이 읽어 둔 사본을 받아요. 읽기가 늦어도 다 읽었을 때 달라졌으면 한 번 더 알려 폰이 다시 받아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned, sealSigned } from '../core/remote.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';
import { SessionSource } from '../electron/soloSessions.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const root = mkdtempSync(join(tmpdir(), 'ohabout-phone-list-'));
after(() => rmSync(root, { recursive: true, force: true }));
const pair = e2ee.generateKeyPair();
const ME = { userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);
const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const claude = (n, name) => ({ sessionId: id(n), summary: name, customTitle: name, cwd: root, lastModified: 1000 + n, turnAt: 1000 + n });
const codex = (n, name) => ({ id: id(n), name, preview: name, cwd: root, updatedAt: 1000 + n, recencyAt: 1000 + n, source: 'cli' });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => { setImmediate(ok); }); };

/** 진짜 목록 읽기(SoloRunner)와 진짜 폰 쪽(RemoteAi)을 main.mjs 처럼 이음. gate: 목록 읽기를 붙잡아 두는 것 */
function mac(t) {
  const home = mkdtempSync(join(root, 'home-')); mkdirSync(join(home, 'w'));
  const disk = { claude: [claude(1, '하던 일')], codex: [codex(2, '코덱스 일')] };
  const reads = []; let gate = null;
  const read = (ai) => async () => { reads.push(ai); const rows = [...disk[ai]]; await gate; return rows; };
  const store = new SoloStore(join(home, 'meta')); store.setScope('http://test.local', 1);
  const world = fakeDisk({});
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: 1, name: '나', ai: 'claude' }], flow: false, title: '채널' });
  const orch = new Orchestrator({ connection: server.connect({ id: 1, name: '나' }), deviceId: 'd', undoDir: join(home, 'undo'),
    deps: { store: world.store, logs: world.logs, runners: {}, solo: { store, home, api: { listClaude: read('claude'), listCodex: read('codex'), claudeElsewhere: async () => [] } } } });
  orch.setUser({ id: 1, name: '나' }); orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  const sent = [], pending = []; let now = 1e6;
  orch.solo.source.now = () => now;
  const phone = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), log: { info() {}, warn() {}, error() {} },
    timers: { set: (fn) => { pending.push(fn); return fn; }, clear() {} },
    deps: { aiConsents: async () => ({ grants: [] }), aiProvider: () => 'claude', soloFresh: () => orch.solo.freshList?.(),
      soloList: (again) => orch.solo.phoneList(again) } });
  orch.on('soloList', () => phone.soloChanged());
  orch.on('soloRead', () => phone.soloChanged());
  t.after(() => orch.setUser(null));
  const open = (m) => openSigned(m.body, ME, { id: m.id, dir: 'm2p' }).value;
  return {
    disk, reads, orch, pass: (ms) => { now += ms; },
    hold() { let go; gate = new Promise((ok) => { go = ok; }); return async () => { gate = null; go(); await settle(); }; },
    /** 모아 둔 알림(1초)이 나감 → 폰이 받은 '목록이 바뀜' 수 */
    async told() { await settle(); const was = sent.length; for (const fn of pending.splice(0)) fn(); return sent.slice(was).map(open).filter((x) => x.ev === 'solo').length; },
    async list() {
      const { id: re, body } = sealSigned({ op: 'solo.list', args: {} }, ME, { dir: 'p2m' });
      await phone.onMessage({ type: 'remote', id: re, fromSid: PHONE, body });
      const r = sent.map(open).find((x) => x.t === 'result' && x.re === re);
      assert.ok(r?.value, JSON.stringify(r?.error));
      return r.value.rows.map((x) => x.name);
    },
  };
}

for (const ai of ['claude', 'codex']) {
  test(`${ai}: Mac 의 목록 읽기가 늦으면 폰은 먼저 옛 사본을 받고, 다 읽은 뒤 다시 알림을 받아 새 작업이 보임`, async (t) => {
    const m = mac(t);
    await m.list(); await m.told(); await m.told();
    const go = m.hold();
    m.disk[ai].push(ai === 'claude' ? claude(5, '새 작업') : codex(5, '새 작업'));
    m.orch.emit('soloList'); // 새 작업이 시작됨
    assert.equal(await m.told(), 1);
    assert.ok(!(await m.list()).includes('새 작업'), '아직 읽는 중이라 옛 사본');
    assert.equal(await m.told(), 0);
    await go();
    assert.equal(await m.told(), 1, '다 읽고 달라졌으니 한 번 더');
    assert.ok((await m.list()).includes('새 작업'));
    const n = m.reads.length;
    assert.equal(await m.told(), 0, '그대로면 알리지 않아 되풀이되지 않음');
    await m.list(); await settle();
    assert.equal(m.reads.length, n, '방금 읽었으면 다시 읽지 않음');
  });
}

test('Mac 화면이 목록을 새로 읽어 달라져도 폰에 알리고, 그대로면 알리지 않음', async (t) => {
  const m = mac(t);
  await m.list(); await m.told(); await m.told();
  await m.orch.solo.list();
  assert.equal(await m.told(), 0);
  m.disk.claude[0] = { ...m.disk.claude[0], customTitle: '이름이 바뀜', summary: '이름이 바뀜' };
  await m.orch.solo.list();
  assert.equal(await m.told(), 1);
  assert.ok((await m.list()).includes('이름이 바뀜'));
  m.disk.claude.length = 0; // 다른 앱에서 지움
  await m.orch.solo.list();
  assert.equal(await m.told(), 1);
});

test('Mac 이 에이전트 화면을 보고 있지 않아도 폰이 열면 새로 읽음: 1분에 한 번, 다른 앱에서 만든 작업도 보임', async (t) => {
  const m = mac(t);
  await m.list(); await m.told(); await m.told();
  m.disk.codex.push(codex(6, '다른 앱의 작업'));
  m.pass(61e3);
  assert.ok(!(await m.list()).includes('다른 앱의 작업'));
  assert.equal(await m.told(), 1);
  assert.ok((await m.list()).includes('다른 앱의 작업'));
});

test('읽는 동안 또 바뀌면 그 뒤의 것까지 읽고, 읽는 사이 로그아웃하면 알리지 않음', async () => {
  let rows = [claude(1, '하나')], gate = null, told = 0;
  const src = new SessionSource({ api: { listClaude: async () => { const r = [...rows]; await gate; return r; }, listCodex: async () => [], claudeElsewhere: async () => [] } });
  src.onRead = () => { told += 1; };
  let go; gate = new Promise((ok) => { go = ok; });
  const first = src.refresh();
  await settle();
  rows = [...rows, claude(2, '둘')]; src.marks += 1; // 시작한 뒤에 바뀜
  const later = src.freshen();
  gate = null; go(); await first; await later;
  assert.deepEqual(src.snapshot().claude.map((r) => r.name).sort(), ['둘', '하나']);
  assert.equal(told, 2);
  gate = new Promise((ok) => { go = ok; });
  const old = src.refresh(); await settle();
  src.reset(); gate = null; go(); await old;
  assert.equal(told, 2);
});

test('앱(main.mjs)이 다 읽은 알림과 폰의 새로 읽기를 이음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /orchestrator\.on\('soloRead', \(\) => remoteAi\.soloChanged\(\)\)/);
  assert.match(main, /soloFresh: \(\) => orchestrator\.solo\.freshList\(\)/);
});
