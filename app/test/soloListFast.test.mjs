// 작업 목록을 가볍고 빠르게 읽기(S2A-42·S2A-81): Codex 는 색인만 읽고 기록 파일을 훑는 읽기는 드물게 뒤에서, 늦는 플랫폼은 기다리지 않고,
// 한 줄만 바뀐 것은 그 줄만 다시 읽고, /private 가 붙은 폴더를 다른 폴더로 가르지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setLocation } from '../electron/ai/locate.mjs';
import { SessionSource } from '../electron/soloSessions.mjs';
import { SoloRunner } from '../electron/soloRunner.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { plainFolder, scopeRows } from '../electron/soloRange.mjs';
import { groupSessions, listLoading } from '../src/lib/soloList.js';
import { onFakeTime } from './support/fakeTime.mjs';

const id = (n) => `019b0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (ok, what) => { for (let i = 0; i < 200; i++) { if (ok()) return; await wait(10); } assert.fail(what); };
const thread = (n, more = {}) => ({ id: id(n), name: `작업 ${n}`, cwd: '/w', updatedAt: n, ...more });
const MIN = 60e3;

/** 실제 0.180 처럼: 색인(quick)은 바로, 보통 읽기는 기록 파일을 훑어 색인을 고침 */
function codexHome({ indexed = true } = {}) {
  const home = { index: [], archived: [], files: [], began: {}, calls: [], gate: null };
  const answer = (list) => (indexed ? Object.assign(list, { indexed: true }) : list);
  home.api = {
    listClaude: async () => [], claudeElsewhere: async () => [],
    listCodex: async ({ quick } = {}) => {
      home.calls.push(quick ? 'quick' : 'whole');
      if (quick && indexed) return answer([...home.index]);
      await home.gate;
      home.index.push(...home.files.splice(0));
      return home.index.map((t) => ({ ...t, cwd: home.began[t.id] || t.cwd }));
    },
    listCodexArchived: async ({ quick } = {}) => { home.calls.push(quick ? 'quick-archived' : 'whole-archived'); return answer([...home.archived]); },
    codexThread: async (x) => { home.calls.push(`one ${x}`); return [...home.index, ...home.archived].find((t) => t.id === x) || null; },
  };
  home.count = (kind) => home.calls.filter((c) => c === kind).length;
  return home;
}

test('Codex 목록은 색인만 읽어 바로 보이고, 기록 파일을 훑는 읽기는 처음·직접 새로 고침·10분마다 앞에 있을 때만', async () => {
  const home = codexHome();
  home.index = [thread(1)];
  home.files = [thread(2)]; // 색인을 거치지 않고 생긴 대화
  let open, now = 1e9, front = true, told = 0;
  home.gate = new Promise((ok) => { open = ok; });
  const src = new SessionSource({ api: home.api, now: () => now, front: () => front, onChange: () => { told++; } });
  assert.deepEqual((await src.refresh()).codex.map((r) => r.id), [id(1)], '훑는 동안에도 색인의 목록을 보임');
  assert.equal(home.count('whole'), 1, '처음에는 한 번 훑음');
  assert.equal(told, 0);
  await src.refresh();
  await src.refresh({ force: true });
  assert.equal(home.count('whole'), 1, '훑는 중에는 겹쳐 훑지 않음');
  open();
  await until(() => told === 1, '다 훑으면 알림');
  assert.deepEqual(src.snapshot().codex.map((r) => r.id), [id(2), id(1)], '훑어 색인에 들어간 대화가 보임');

  for (let i = 0; i < 9; i++) { now += MIN; await src.refresh(); }
  assert.equal(home.count('whole'), 1, '10분 안에는 색인만');
  now += 2 * MIN;
  front = false;
  await src.refresh();
  assert.equal(home.count('whole'), 1, '뒤에 있으면 10분이 지나도 훑지 않음');
  front = true;
  await src.refresh();
  await until(() => told === 2, '10분이 지나 앞에 있으면 한 번');
  assert.equal(home.count('whole'), 2);
  await src.refresh();
  assert.equal(home.count('whole'), 2);
  await src.refresh({ force: true });
  await until(() => told === 3, '직접 새로 고치면 한 번');
  assert.equal(home.count('whole'), 3);
});

test('색인만 읽지 못하는 옛 Codex: 전처럼 한 번만 읽고 뒤에서 또 훑지 않음', async () => {
  const home = codexHome({ indexed: false });
  home.index = [thread(1)];
  const src = new SessionSource({ api: home.api });
  assert.equal((await src.refresh()).codex.length, 1);
  await src.refresh({ force: true });
  await wait(20);
  assert.equal(home.calls.filter((c) => c === 'quick' || c === 'whole').length, 2, '읽을 때마다 한 번씩만');
});

test('app-server 에 보내는 목록 요청: 0.124 부터 색인만, 그 앞 판과 보통 읽기는 전과 같음', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-list-codex-'));
  const log = join(dir, 'asked.txt'), fake = join(dir, 'codex');
  writeFileSync(join(dir, 'fake.cjs'), `const fs = require('fs');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return;
  if (m.method === 'thread/list') fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(m.params) + '\\n');
  process.stdout.write(JSON.stringify({ id: m.id, result: m.method === 'initialize' ? { userAgent: process.env.FAKE_CODEX_AGENT } : { data: [], nextCursor: null } }) + '\\n'); });\n`);
  writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(dir, 'fake.cjs'))}\n`);
  chmodSync(fake, 0o755);
  const { listCodexThreads, stopCodex } = await import('../electron/ai/codex.mjs');
  setLocation('codex', fake);
  try {
    const ask = async (agent, opts) => {
      process.env.FAKE_CODEX_AGENT = agent;
      writeFileSync(log, '');
      const list = await listCodexThreads(opts);
      return { indexed: list.indexed === true, only: JSON.parse(readFileSync(log, 'utf8').trim()).useStateDbOnly };
    };
    assert.deepEqual(await ask('ohabout/0.180.0 (test)', { quick: true }), { indexed: true, only: true });
    assert.deepEqual(await ask('ohabout/0.180.0 (test)', { quick: true, archived: true }), { indexed: true, only: true });
    assert.deepEqual(await ask('ohabout/0.180.0 (test)', {}), { indexed: false, only: undefined });
    stopCodex();
    assert.deepEqual(await ask('ohabout/0.123.0 (test)', { quick: true }), { indexed: false, only: undefined });
    stopCodex();
    assert.deepEqual(await ask('', { quick: true }), { indexed: false, only: undefined }, '판을 모르면 전처럼');
  } finally {
    stopCodex();
    delete process.env.FAKE_CODEX_AGENT;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('마지막 차례의 폴더가 지워진 Codex 작업은 처음 연 폴더로, 있는 폴더면 마지막 차례의 폴더로', async () => {
  const home = codexHome();
  home.index = [thread(1, { cwd: '/gone/copy' }), thread(2, { cwd: '/now' }), thread(3, { cwd: '/gone/both' })];
  home.archived = [thread(4, { cwd: '/gone/copy' })];
  home.began = { [id(1)]: '/first', [id(2)]: '/first', [id(3)]: '/gone/too' };
  let told = 0;
  const src = new SessionSource({ api: home.api, exists: (p) => !p.startsWith('/gone'), onChange: () => { told++; } });
  await src.refresh();
  await until(() => told, '훑기');
  const cwd = (n) => src.find('codex', id(n)).cwd;
  assert.deepEqual([cwd(1), cwd(2), cwd(3), cwd(4)], ['/first', '/now', '/gone/both', '/gone/copy']);
  await src.refresh();
  assert.equal(cwd(1), '/first', '색인을 다시 읽어도 그대로');
  await src.reread('codex', id(1));
  assert.equal(cwd(1), '/first', '그 줄만 다시 읽어도 그대로');
});

test('/private 가 붙은 폴더와 붙지 않은 폴더는 한 묶음이고, 묶음의 범위도 함께 들어감', () => {
  assert.deepEqual(['/private/tmp/a', '/private/var/x', '/private/etc', '/private/tmpx', '/private/other', '/Users/a/private/tmp', '', null].map(plainFolder),
    ['/tmp/a', '/var/x', '/etc', '/private/tmpx', '/private/other', '/Users/a/private/tmp', '', '']);
  const rows = [{ key: 'solo:codex:1', ai: 'codex', cwd: '/private/tmp/a', at: 2 }, { key: 'solo:claude:2', ai: 'claude', cwd: '/tmp/a', at: 1 }, { key: 'solo:codex:3', ai: 'codex', cwd: '/w', at: 3 }];
  const groups = groupSessions(rows);
  assert.deepEqual(groups.map((g) => [g.cwd, g.rows.length]), [['/w', 1], ['/tmp/a', 2]]);
  for (const folder of ['/tmp/a', '/private/tmp/a']) assert.deepEqual(scopeRows(rows, { folder }).map((r) => r.key), ['solo:codex:1', 'solo:claude:2']);
  assert.deepEqual(scopeRows([{ key: 'k', ai: 'codex', at: 1 }], { folder: '' }).map((r) => r.key), ['k'], '폴더를 모르는 묶음');
});

test('늦는 플랫폼을 기다리지 않음: 아는 줄부터 돌려주고, 늦은 쪽은 읽는 대로 알림', async () => {
  const home = codexHome();
  home.index = [thread(1)];
  let open;
  const slow = new Promise((ok) => { open = ok; });
  let told = 0;
  const api = { ...home.api, listClaude: async () => [{ sessionId: id(9), summary: '클로드', cwd: '/w', lastModified: 5 }], listCodex: async (o) => { await slow; return home.api.listCodex(o); } };
  const src = new SessionSource({ api, onChange: () => { told++; } });
  const first = await Promise.race([src.latest(), wait(3000)]);
  assert.ok(first, 'Codex 를 끝까지 기다리지 않음');
  assert.deepEqual([first.claude.length, first.codex.length, first.waiting], [1, 0, ['codex']]);
  assert.equal(told, 0);
  open();
  await until(() => told >= 1, '늦은 쪽을 읽으면 알림');
  assert.deepEqual([src.snapshot().codex.length, src.snapshot().waiting], [1, []]);
});

test('줄이 하나도 없으면 첫 줄이 생길 때까지 기다리고, 못 읽은 플랫폼은 읽는 중으로 남지 않음', async () => {
  const home = codexHome();
  home.index = [thread(1)];
  const api = { ...home.api, listCodex: async (o) => { await wait(600); return home.api.listCodex(o); } };
  const src = new SessionSource({ api });
  assert.deepEqual(src.snapshot().waiting, ['claude', 'codex'], '아직 읽지 않음');
  assert.equal((await src.latest()).codex.length, 1, 'Claude 가 비었으면 Codex 를 기다림');
  const broken = new SessionSource({ api: { ...home.api, listCodex: async () => { throw new Error('답하지 않아요'); } } });
  const r = await broken.latest();
  assert.deepEqual([r.waiting, r.errors.codex], [[], '답하지 않아요']);
  assert.equal(listLoading({ rows: [], waiting: ['codex'] }), true);
  assert.equal(listLoading({ rows: [], waiting: [] }), false);
  assert.equal(listLoading({ rows: [{}], waiting: ['codex'] }), false);
});

function runner(api, { inUse = new Map(), front, allowed } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-list-'));
  mkdirSync(join(home, 'w'));
  const store = new SoloStore(join(home, 'meta'));
  store.setScope('http://test.local', 1);
  const told = [];
  const orch = { me: { id: 1 }, aiOk: {}, running: new Map(), waiting: new Map(), titles: new Map(), inUse, store: { rooms: () => [] }, emit: (name, detail) => { if (name === 'soloList') told.push(detail || {}); } };
  return { solo: new SoloRunner(orch, { store, api, home, exists: () => true, front, ...(allowed ? { localAgentAllowed: allowed } : {}) }), told, orch, store };
}

test('한 세션만 바뀌면 그 줄만 다시 읽고, 잇달아 온 것은 한 번에 알림', async () => {
  const home = codexHome();
  home.index = [thread(1), thread(2)];
  const { solo, told } = runner(home.api);
  await solo.list();
  await until(() => told.length === 1, '처음 훑기');
  assert.deepEqual(told, [{ cached: true }], '읽어 둔 것이 바뀌었다는 알림은 다시 읽게 하지 않음');
  told.length = 0;
  home.calls.length = 0;
  home.index = [thread(1, { name: '새 이름', updatedAt: 50 }), thread(2)];
  for (let i = 0; i < 5; i++) solo.rowSoon('codex', id(1));
  solo.rowSoon('codex', id(2));
  await until(() => told.length, '한 줄 읽고 알림');
  await wait(50);
  assert.deepEqual(home.calls.sort(), [`one ${id(1)}`, `one ${id(2)}`], '목록은 읽지 않고 한 줄씩 한 번만');
  assert.deepEqual(told, [{ cached: true }]);
  const rows = (await solo.list({ cached: true })).rows;
  assert.deepEqual([rows[0].id, rows[0].name, rows[0].at], [id(1), '새 이름', 50000]);
  told.length = 0;
  solo.rowSoon('codex', id(1));
  await wait(400);
  assert.deepEqual(told, [], '바뀐 것이 없으면 알리지 않음');
  home.calls.length = 0;
  home.api.codexThread = async () => { throw new Error('못 읽음'); };
  home.index.push(thread(3));
  solo.rowSoon('codex', id(3));
  await until(() => told.length, '하나만 읽지 못하면 그 플랫폼의 목록을 읽음');
  assert.deepEqual(home.calls, ['quick', 'quick-archived']);
  assert.ok((await solo.list({ cached: true })).rows.some((r) => r.id === id(3)));
});

test('다시 읽는 사이 삭제한 세션은 목록에 되살아나지 않음', async () => {
  const home = codexHome();
  home.index = [thread(1)];
  const src = new SessionSource({ api: home.api });
  await src.refresh();
  await until(() => !src.loading.codexFull, '처음 훑기');
  let give;
  home.api.codexThread = () => new Promise((ok) => { give = ok; });
  const read = src.reread('codex', id(1));
  await until(() => give, '읽기 시작');
  src.forget('codex', id(1));
  give(thread(1, { name: '늦게 온 줄' }));
  assert.equal(await read, false);
  assert.equal(src.find('codex', id(1)), null);
});

test('채널로 가져올 작업: 그 플랫폼만 읽고, 다른 플랫폼이 늦어도 바로 나옴', async () => {
  const home = codexHome();
  const api = { ...home.api, listClaude: async () => [{ sessionId: id(9), summary: '클로드', cwd: '/w', lastModified: 5 }], listCodex: () => new Promise(() => {}) };
  const { solo } = runner(api);
  const rows = await Promise.race([solo.adoptable('claude'), wait(3000)]);
  assert.deepEqual(rows?.map((r) => r.key), [`solo:claude:${id(9)}`]);
  assert.deepEqual(await Promise.race([solo.adoptable('codex', { cached: true }), wait(300)]), [], '읽어 둔 것만');
});

/** 답을 붙잡아 두었다가 놓는 읽기 */
const held = () => { let open, no; const gate = new Promise((ok, bad) => { open = ok; no = bad; }); return { gate, open, no }; };

test('목록을 읽기 시작한 뒤 지우거나 보관하거나 이름을 바꾼 줄은 늦게 온 답이 덮지 않음(Codex 색인·훑기, Claude 최근·전체)', async () => {
  const home = codexHome();
  home.index = [thread(1), thread(2), thread(3), thread(4)];
  const src = new SessionSource({ api: home.api });
  await src.refresh();
  await until(() => !src.loading.codexFull, '처음 훑기');
  const seen = () => [src.snapshot().codex.map((r) => r.name).sort(), src.snapshot().codexArchived.map((r) => r.name)];
  const edit = async () => { // 읽는 동안 앱에서 1 은 지우고 2 는 보관하고 3 은 이름을 바꿈
    src.forget('codex', id(1));
    src.moveCodex(id(2), true);
    home.api.codexThread = async () => thread(3, { name: '새 이름' });
    assert.equal(await src.reread('codex', id(3)), true);
  };
  const late = held(), quick = home.api.listCodex;
  home.api.listCodex = async (o) => { const list = await quick(o); if (o.quick) await late.gate; return list; };
  const before = home.count('quick');
  src.scanCodex(); // 훑은 뒤의 마지막 색인 읽기가 늦음
  await until(() => home.count('quick') > before, '마지막 색인 읽기');
  await edit();
  late.open();
  await until(() => !src.loading.codexFull, '늦은 답');
  assert.deepEqual(seen(), [['새 이름', '작업 4'], ['작업 2']]);
  home.index = [thread(3, { name: '새 이름' }), thread(4)];
  home.archived = [thread(2)];
  await src.refresh();
  assert.deepEqual(seen(), [['새 이름', '작업 4'], ['작업 2']], '그 뒤에 시작한 읽기는 그대로 받음');
  home.index.push(thread(2));
  home.archived = [];
  await src.refresh();
  assert.deepEqual(seen(), [['새 이름', '작업 2', '작업 4'], []], '다른 곳에서 꺼낸 것도 받음');

  const many = Array.from({ length: 201 }, (_, i) => ({ sessionId: id(i + 1), summary: `클로드 ${i + 1}`, cwd: '/w', lastModified: 1000 - i }));
  const recent = held(), whole = held();
  const api = { ...home.api, listCodex: async () => [], claudeInfo: async (x) => ({ ...many.find((c) => c.sessionId === x), summary: '새 제목' }), listClaude: async ({ limit }) => { const list = many.slice(0, limit || many.length); await (limit ? recent : whole).gate; return list; } };
  const claude = new SessionSource({ api });
  const first = claude.refresh({ only: 'claude' });
  await wait(5);
  many.shift(); // 1 을 지움
  claude.forget('claude', id(1));
  recent.open();
  await first;
  assert.equal(claude.find('claude', id(1)), null, '최근 것 읽기');
  claude.forget('claude', id(2));
  assert.equal(await claude.reread('claude', id(3)), true, '전체를 읽는 동안에도 그 줄은 바로');
  whole.open();
  await until(() => !claude.loading.claudeFull, '전체 읽기');
  assert.deepEqual([claude.find('claude', id(1)), claude.find('claude', id(2)), claude.find('claude', id(3)).name, claude.snapshot().claude.length], [null, null, '새 제목', 199]);
});

test('목록이 아직 모르는 작업을 보관하면, 그 줄을 처음 알게 될 때 보관한 쪽에 있음(한 줄 읽기·먼저 시작한 목록)', async () => {
  const home = codexHome();
  const src = new SessionSource({ api: home.api });
  await src.refresh();
  await until(() => !src.loading.codexFull, '처음 훑기');
  const at = () => [src.snapshot().codex.map((r) => r.id), src.snapshot().codexArchived.map((r) => r.id)];
  src.moveCodex(id(1), true); // 방금 만든 작업을 줄이 읽히기 전에 보관함
  home.api.codexThread = async () => thread(1);
  assert.equal(await src.reread('codex', id(1)), true);
  assert.deepEqual(at(), [[], [id(1)]], '한 줄 읽기');
  src.moveCodex(id(1), false);
  assert.deepEqual(at(), [[id(1)], []], '꺼냄');

  const late = held(), quick = home.api.listCodex;
  home.index = [thread(1), thread(2)];
  home.api.listCodex = async (o) => { const list = await quick(o); await late.gate; return list; };
  const read = src.refresh();
  await wait(5);
  src.moveCodex(id(2), true);
  late.open();
  await read;
  assert.deepEqual(at(), [[id(1)], [id(2)]], '먼저 시작한 목록의 늦은 답');
  await src.refresh();
  assert.deepEqual(at(), [[id(2), id(1)], []], '다른 곳에서 꺼냈으면 그 뒤에 읽은 목록대로');
});

test('한 줄을 읽는 사이 더 나중에 시작한 목록이 먼저 오면 그 목록이 맞음', async () => {
  const home = codexHome();
  home.index = [thread(1)];
  const src = new SessionSource({ api: home.api });
  await src.refresh();
  const one = held();
  home.api.codexThread = async () => { await one.gate; return thread(1, { name: '옛 이름' }); };
  const read = src.reread('codex', id(1));
  await wait(5);
  home.index = [thread(1, { name: '새 이름', updatedAt: 9 })];
  await src.refresh();
  one.open();
  assert.equal(await read, true, '바뀌었다고 알림');
  assert.equal(src.find('codex', id(1)).name, '새 이름');
});

test('더 나중에 시작한 목록이 먼저 오면, 앞서 시작한 답에만 있는 작업(그사이 앱 밖에서 지움)은 되살아나지 않음', async () => {
  const home = codexHome();
  home.index = [thread(1), thread(9)];
  const src = new SessionSource({ api: home.api }), late = held(), quick = home.api.listCodex;
  let first = true;
  home.api.listCodex = async (o) => { const list = await quick(o); if (first) { first = false; await late.gate; } return list; };
  const old = src.readCodex(true);
  await wait(5);
  home.index = [thread(1)];
  src.takeCodex(await src.readCodex(true));
  late.open();
  src.takeCodex(await old);
  assert.deepEqual(src.snapshot().codex.map((r) => r.id), [id(1)]);
});

test('다시 읽는 사이 보관하고 바로 꺼내도 바뀐 이름을 잃지 않고, 있는 자리는 옮긴 대로', async () => {
  const home = codexHome();
  home.index = [thread(1)];
  const src = new SessionSource({ api: home.api });
  await src.refresh();
  await until(() => !src.loading.codexFull, '처음 훑기');
  const at = () => [src.snapshot().codex, src.snapshot().codexArchived].map((l) => l.map((r) => r.name));
  const during = async (read, work) => { const late = held(), was = { one: home.api.codexThread, list: home.api.listCodex }; home.api.codexThread = async (x) => { const v = await was.one(x); await late.gate; return v; }; home.api.listCodex = async (o) => { const v = await was.list(o); await late.gate; return v; }; const p = read(); await wait(5); work(); late.open(); await p; home.api.codexThread = was.one; home.api.listCodex = was.list; };
  home.index = [thread(1, { name: '한 줄' })];
  await during(() => src.reread('codex', id(1)), () => { src.moveCodex(id(1), true); src.moveCodex(id(1), false); });
  assert.deepEqual(at(), [['한 줄'], []], '한 줄 읽기');
  home.index = [thread(1, { name: '목록' })];
  await during(() => src.refresh(), () => src.moveCodex(id(1), true));
  assert.deepEqual(at(), [[], ['목록']], '목록 읽기: 이름은 새로, 자리는 보관');
  home.index = [];
  home.archived = [thread(1, { name: '목록' })];
  await src.refresh();
  assert.deepEqual(at(), [[], ['목록']]);
  home.index = home.archived.splice(0);
  await src.refresh();
  assert.deepEqual(at(), [['목록'], []], '옮긴 뒤에 읽은 목록은 그대로 받음');
});

test('한 줄도 목록도 읽지 못했으면 바뀐 줄을 잃지 않고 저절로 다시 읽고, 끝없이 되풀이하지는 않음', async (t) => {
  const home = codexHome();
  home.index = [thread(1)];
  const { solo } = codexOnly(home), quick = home.api.listCodex;
  await solo.list();
  await until(() => !solo.source.loading.codexFull, '처음 훑기');
  let bad = true;
  home.api.codexThread = async () => { throw new Error('늦음'); };
  home.api.listCodex = async (o) => { if (bad) { home.calls.push('못 읽음'); throw new Error('늦음'); } return quick(o); };
  home.index = [thread(1, { name: '새 이름', updatedAt: 9 })];
  solo.rowSoon('codex', id(1));
  await until(() => home.count('못 읽음') === 1, '목록도 실패');
  bad = false;
  await until(() => solo.source.find('codex', id(1)).name === '새 이름', '저절로 다시 읽음');
  const n = home.calls.length;
  await wait(1500);
  assert.equal(home.calls.length, n, '읽은 뒤에는 그만둠');

  bad = true;
  const waits = [], real = globalThis.setTimeout;
  t.after(() => { globalThis.setTimeout = real; });
  globalThis.setTimeout = (f, ms, ...a) => { waits.push(ms); return real(f, ms === 300 || ms >= 1000 ? 1 : ms, ...a); };
  solo.rowSoon('codex', id(1));
  await new Promise((ok) => real(ok, 300));
  globalThis.setTimeout = real;
  assert.deepEqual(waits.filter((ms) => ms >= 1000), [1000, 10000, 30000]);
});

test('보관한 작업을 꺼내는 사이에 읽어 어느 목록에도 없던 작업은, 자리만 지키고 바뀐 이름은 다시 읽음', async () => {
  const home = codexHome();
  home.index = [thread(1)];
  home.archived = [thread(2)];
  const { solo } = codexOnly(home), { codexThread, listCodex } = home.api, src = solo.source;
  await solo.list();
  await until(() => !src.loading.codexFull, '처음 훑기');
  const after = thread(2, { name: '새 이름', updatedAt: 9 });
  home.api.codexThread = async () => { home.api.codexThread = codexThread; throw new Error('늦음'); };
  home.api.listCodex = async (o) => { // 보통 목록은 꺼내기 전, 보관 목록은 꺼낸 뒤의 것
    home.api.listCodex = listCodex;
    const list = await listCodex(o);
    src.moveCodex(id(2), false);
    home.archived = [];
    home.index = [thread(1), after];
    return list;
  };
  solo.rowSoon('codex', id(2));
  await until(() => src.snapshot().codex.length === 2, '꺼낸 자리');
  await until(() => src.find('codex', id(2)).name === '새 이름', '바뀐 이름');
});

test('연결·계정이 바뀌면 앞서 하던 읽기의 실패를 새 읽기에 적지 않고, 겹쳐 읽지도 않음', async () => {
  const old = held(), now = held();
  let n = 0;
  const home = codexHome();
  const src = new SessionSource({ api: { ...home.api, listCodex: async () => { n += 1; await (n === 1 ? old : now).gate; return Object.assign([thread(1)], { indexed: true }); } } });
  void src.refresh();
  await wait(5);
  src.reset();
  void src.refresh();
  await wait(5);
  old.no(new Error('옛 연결'));
  await wait(5);
  assert.deepEqual([src.snapshot().errors.codex, src.waiting()], ['', ['codex']], '읽는 중 그대로');
  const more = src.refresh();
  await wait(5);
  assert.equal(n, 2, '도는 읽기에 합침');
  now.open();
  assert.equal((await more).codex.length, 1);
});

test('폰이 물을 때: 한 번도 읽지 못한 플랫폼은 실패했어도 다시 읽되, 저절로 묻는 것은 30초에 한 번, 사람이 다시 시도하면 바로', async () => {
  let now = 1e9, bad = true, reads = 0;
  const src = new SessionSource({ now: () => now, connected: (ai) => ai === 'codex', api: { listCodex: async () => { reads += 1; if (bad) throw new Error('늦음'); return Object.assign([thread(1)], { indexed: true }); } } });
  const phone = async (again) => { if (src.owed(again).length) await src.latest(); return src.snapshot().codex.length; };
  assert.equal(await phone(), 0);
  assert.deepEqual([src.unread(), src.waiting()], [['codex'], []], '읽지 못함(읽는 중이 아님)');
  for (let i = 0; i < 5; i++) { now += 5000; await phone(); }
  assert.equal(reads, 1, '잦은 요청이 읽기를 되풀이하지 않음');
  await phone(true);
  assert.equal(reads, 2);
  now += 30e3;
  bad = false;
  assert.equal(await phone(), 1, '나으면 폰에도 보임');
  assert.deepEqual(src.owed(true), [], '읽은 뒤에는 읽어 둔 것');
});

/** 폰이 받는 답: main.mjs 의 soloList 함수를 그대로 꺼내 씀 */
function phoneOf(solo) {
  const code = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8').match(/\n    soloList: (async \(again\) => \{[\s\S]*?\n    \}),\n/)[1];
  return new Function('needUser', 'orchestrator', 'localError', 't', `return ${code}`)(() => {}, { solo }, (m) => Object.assign(new Error(m), { local: true }), (k) => k);
}
const codexOnly = (home, more = {}) => runner(home.api, { allowed: (ai) => ai === 'codex', ...more });

test('첫 읽기가 실패한 뒤 작업 하나만 다시 읽혀도, 그 하나가 다인 것처럼 보이지 않고 다시 시도하면 모두 읽음', async () => {
  const home = codexHome();
  home.index = [thread(1), thread(2), thread(3), thread(4)];
  const read = home.api.listCodex;
  home.api.listCodex = async () => { throw new Error('늦음'); };
  const { solo, told } = codexOnly(home), ask = phoneOf(solo);
  await assert.rejects(ask(), { local: true });
  solo.rowSoon('codex', id(4)); // 그 작업의 차례가 끝남
  await until(() => solo.source.find('codex', id(4)), '그 줄');
  const some = await ask();
  assert.deepEqual([some.rows.map((r) => r.id), some.failed, some.waiting], [[id(4)], ['codex'], []], '폰: 그 줄과 함께 읽지 못했다고 알림');
  await assert.rejects(solo.adoptable('codex', { cached: true }), { message: '목록을 읽지 못했어요.' }, '채널로 가져오는 창');
  assert.equal((await solo.list({ cached: true })).errors.codex, '늦음', 'Mac: 까닭이 남음');
  home.api.listCodex = read;
  told.length = 0;
  const all = await ask(true);
  assert.deepEqual([all.rows.length, all.failed, all.waiting], [4, [], []]);
  assert.ok(told.length, '실패로 보이던 다른 화면에도 알림');
});

test('목록을 읽지 못한 플랫폼은 작업이 끝날 때 목록도 다시 읽어, 나은 뒤에는 누르지 않아도 모두 보임', async () => {
  const home = codexHome(), read = home.api.listCodex;
  home.index = [thread(1), thread(2), thread(3)];
  let bad = 2;
  home.api.listCodex = async (o) => { if (bad-- > 0) throw new Error('늦음'); return read(o); };
  const { solo, told } = codexOnly(home);
  await solo.list();
  solo.rowSoon('codex', id(3)); // 이때도 목록은 실패: 1초 뒤 저절로 다시
  await until(() => solo.source.find('codex', id(3)), '그 줄');
  told.length = 0;
  await until(() => solo.source.snapshot().codex.length === 3, '모두');
  await until(() => told.length, '알림');
  assert.deepEqual([solo.source.unread(), solo.source.snapshot().errors.codex], [[], '']);
});

test('첫 읽기를 하는 사이 끝난 작업이 있어도 아직 읽는 중이고, 목록이 없는 작업 하나만 보이지 않음', async () => {
  const home = codexHome(), late = held(), read = home.api.listCodex;
  home.index = [thread(1), thread(2)];
  home.api.listCodex = async (o) => { await late.gate; return read(o); };
  const { solo } = codexOnly(home);
  const list = solo.list();
  solo.rowSoon('codex', id(2));
  await wait(450);
  assert.deepEqual([solo.source.snapshot().codex.length, solo.source.waiting()], [0, ['codex']]);
  late.open();
  assert.equal((await list).rows.length, 2);
});

test('쓸 수 없게 되어 비운 목록은 다시 쓸 수 있을 때 처음처럼: 그 읽기가 실패하면 없음이 아니라 실패, Claude 는 최근 것만이 아니라 전체', async () => {
  const home = codexHome();
  home.index = [thread(1), thread(2)];
  const { solo, orch } = codexOnly(home), ask = phoneOf(solo), read = home.api.listCodex;
  assert.equal((await solo.list()).rows.length, 2);
  await until(() => !solo.source.loading.codexFull, '처음 훑기');
  orch.aiOk = { codex: false }; // 로그아웃됨
  await solo.list();
  orch.aiOk = {};
  home.api.listCodex = async () => { throw new Error('늦음'); };
  await solo.list();
  await assert.rejects(ask(), { local: true });
  home.api.listCodex = read;
  assert.equal((await ask(true)).rows.length, 2, '다시 시도가 들음');

  const late = held(); // 훑는 사이 로그아웃됨
  home.api.listCodex = async (o) => { if (!o?.quick) await late.gate; return read(o); };
  await solo.list({ force: true });
  orch.aiOk = { codex: false };
  await solo.list();
  late.open();
  await until(() => !solo.source.loading.codexFull, '늦은 훑기');
  assert.equal(solo.source.snapshot().codex.length, 0, '비운 목록을 늦은 답이 채우지 않음');

  const many = Array.from({ length: 230 }, (_, i) => ({ sessionId: id(i + 1), summary: `클로드 ${i + 1}`, cwd: '/w', lastModified: 1000 - i }));
  let ok = true;
  const src = new SessionSource({ api: { listClaude: async ({ limit }) => many.slice(0, limit || many.length), claudeElsewhere: async () => [] }, connected: (ai) => ai === 'claude', available: () => ok });
  const all = async () => { await src.refresh(); await until(() => !src.loading.claudeFull, '전체 읽기'); return src.snapshot().claude.length; };
  assert.equal(await all(), 230);
  ok = false;
  await src.refresh();
  assert.equal(src.snapshot().claude.length, 0);
  ok = true;
  assert.equal(await all(), 230);
});

test('폰이 물을 때 멀쩡한 플랫폼은 다시 읽지 않고, 사람이 다시 시도하면 답이 올 때까지 실패가 아니라 읽는 중', async () => {
  let n = 0;
  const home = codexHome(), slow = held();
  home.api.listClaude = async () => { n += 1; return [{ sessionId: id(9), summary: '클로드', cwd: '/w', lastModified: 5 }]; };
  home.api.listCodex = async () => { throw new Error('늦음'); };
  const { solo } = runner(home.api), ask = phoneOf(solo);
  let now = 1e9;
  solo.source.now = () => now;
  assert.deepEqual((await ask()).failed, ['codex']);
  for (let i = 0; i < 10; i++) { now += 30e3; await ask(); }
  assert.equal(n, 1, 'Claude 는 처음 한 번만');
  home.api.listCodex = async () => { await slow.gate; throw new Error('늦음'); };
  const state = async (again) => { const r = await ask(again); return [r.rows.length, r.failed, r.waiting]; };
  now += 30e3;
  assert.deepEqual(await state(), [1, ['codex'], []], '저절로 다시 읽는 동안에는 보이던 실패 그대로(화면이 오가지 않게)');
  assert.deepEqual(await state(true), [1, [], ['codex']], '도는 읽기에 합쳐도 읽는 중');
  slow.open();
  await until(() => solo.source.errors.codex, '답');
  assert.deepEqual(await state(), [1, ['codex'], []]);
});

test('폰의 작업 목록 답: 보일 것이 없는데 읽지 못했으면 실패, 다른 작업이 있으면 못 읽은 플랫폼을 함께 알림', async () => {
  const home = codexHome();
  home.api.listCodex = async () => { throw new Error('늦음'); };
  const { solo, store } = runner(home.api);
  const ask = phoneOf(solo);
  await assert.rejects(ask(), { local: true, message: 'main.soloSessions.couldntReadList' });
  await assert.rejects(ask(), { local: true }, '읽어 둔 것을 줄 때도');
  store.put('solo:cursor:c1', { ai: 'cursor', cwd: '/w', sessionId: 'c1', name: '커서 작업', at: Date.now() });
  const r = await ask();
  assert.deepEqual([r.rows.map((x) => x.ai), r.failed, r.waiting], [['cursor'], ['codex'], []]);
  home.api.listCodex = async () => Object.assign([thread(1)], { indexed: true });
  const fixed = await ask(true);
  assert.deepEqual([fixed.rows.map((x) => x.ai).sort(), fixed.failed], [['codex', 'cursor'], []]);
});

test('Claude·Codex 를 읽는 동안에도 이미 아는 ACP 작업은 바로 보이고, 보관한 것만 있으면 불러오는 중', async () => {
  const { solo, store } = runner({ ...codexHome().api, listCodex: () => new Promise(() => {}) });
  store.put('solo:cursor:c1', { ai: 'cursor', cwd: '/w', sessionId: 'c1', name: '커서 작업', at: Date.now() });
  const r = await Promise.race([solo.list(), wait(3000)]);
  assert.deepEqual([r?.rows.map((x) => x.name), r?.waiting], [['커서 작업'], ['codex']]);
  assert.equal(listLoading({ rows: [{ archived: true }], waiting: ['codex'] }), true);
  assert.equal(listLoading({ rows: [{ archived: true }], waiting: [] }), false);
  assert.equal(listLoading({ rows: [{ archived: true }, {}], waiting: ['codex'] }), false);
});

test('한 플랫폼의 줄이 늦어도 다른 플랫폼의 바뀐 줄은 바로 알림', async () => {
  const home = codexHome();
  home.index = [thread(1)];
  const claude = { sessionId: id(9), summary: '클로드', cwd: '/w', lastModified: 5 };
  const { solo, told } = runner({ ...home.api, listClaude: async () => [claude], claudeInfo: async () => ({ ...claude, summary: '새 제목' }), codexThread: () => new Promise(() => {}) });
  await solo.list();
  await until(() => told.length === 1, '처음 훑기');
  told.length = 0;
  solo.rowSoon('codex', id(1));
  solo.rowSoon('claude', id(9));
  await until(() => told.length, 'Claude 줄은 알림');
  assert.equal((await solo.list({ cached: true })).rows.find((r) => r.ai === 'claude').name, '새 제목');
});

test('가져올 작업을 읽지 못하면 "없음"이 아니라 실패', async () => {
  const home = codexHome();
  const read = home.api.listCodex;
  home.api.listCodex = async () => { throw new Error('늦음'); };
  const { solo } = runner(home.api);
  await assert.rejects(solo.adoptable('codex'), { message: '목록을 읽지 못했어요.' });
  await assert.rejects(solo.adoptable('codex', { cached: true }));
  assert.deepEqual(await solo.adoptable('claude'), [], '읽었는데 없는 것은 없음');
  home.api.listCodex = read;
  home.index = [thread(1)];
  assert.equal((await solo.adoptable('codex')).length, 1);
});

test('쓸 수 없던 Codex 를 쓸 수 있게 되면 목록을 한 번 읽어 알림', async () => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const asked = [], told = [];
  const orch = { aiCheck: null, aiOk: { claude: true, codex: false }, roomAi: new Map(), workspaces: null, mentionReady: new Set(), refreshStatus() {}, flowRooms: () => [], emit: (name, d) => { if (name === 'soloList') told.push(d); }, solo: { source: { refresh: async (o) => { asked.push(o.only); } } } };
  const check = (login) => Orchestrator.prototype.setAiAvailability.call(orch, { claude: { available: true, login: 'local' }, codex: { available: true, login } });
  check('needed');
  await wait(1);
  assert.deepEqual([asked, told], [[], []]);
  check('local');
  check('local');
  await wait(1);
  assert.deepEqual([asked, told], [['codex'], [{ cached: true }]]);
});

test('다시 켠 뒤 목록을 읽기 전에도 저장해 둔 이름을 앎: 마지막으로 보인 플랫폼의 제목', async () => {
  const claude = { sessionId: id(9), summary: '첫 요청 그대로', cwd: '/w', lastModified: 5 };
  const api = { ...codexHome().api, listClaude: async () => [claude], claudeInfo: async () => claude };
  const { solo, store, told } = runner(api);
  const key = 'solo:claude:new-11111111-1111-4111-8111-111111111111';
  store.put(key, { ai: 'claude', cwd: '/w', sessionId: id(9), name: '첫 요청 그대로', at: Date.now() });
  await solo.list();
  await until(() => !solo.source.loading.codexFull, '처음 훑기');
  claude.summary = 'Claude 가 지은 제목';
  told.length = 0;
  solo.rowSoon('claude', id(9));
  await until(() => told.length, '차례 끝');
  assert.equal(new SoloRunner(solo.orch, { store, api, home: '/', exists: () => true }).titleOf(key), 'Claude 가 지은 제목');
  store.put(key, { name: '내 이름', custom: true });
  solo.rowSoon('claude', id(9));
  await wait(400);
  assert.equal(solo.titleOf(key), '내 이름', '내가 붙인 이름은 바꾸지 않음');
  assert.equal(solo.titleOf(`solo:codex:${id(1)}`), '', '모르면 빈 값');
});

test('못 읽는 동안 작업이 잇달아 끝나도 저절로 다시 읽기를 1초·10초·30초 뒤에 세 번 하고, 로그아웃하면 새 계정은 처음부터 셈', () => onFakeTime(async () => {
  const home = codexHome(), at = [];
  const { solo } = codexOnly(home);
  const fail = async () => { throw new Error('늦음'); };
  home.api.codexThread = fail;
  home.api.listCodex = async () => { at.push(Date.now()); return fail(); };
  await solo.list();
  for (let i = 1; i <= 4; i++) { solo.rowSoon('codex', id(i)); await wait(400); }
  const last = Date.now(), after = () => at.filter((x) => x > last).map((x) => Math.round((x - last) / 1000));
  await wait(120e3);
  assert.deepEqual(after(), [1, 12, 42]);

  solo.stop();
  await solo.list();
  solo.rowSoon('codex', id(1));
  await wait(400);
  at.length = 0;
  await wait(1500);
  assert.equal(at.length, 1);
}));

for (const [what, slow] of [['한 줄', 'codexThread'], ['목록', 'listCodex']]) {
  test(`${what}을 읽는 사이 로그아웃하면 앞 계정의 작업을 다시 읽지 않음`, () => onFakeTime(async () => {
    const home = codexHome(), { solo } = codexOnly(home);
    let reads = 0;
    for (const k of ['codexThread', 'listCodex']) home.api[k] = async () => { reads += 1; await wait(k === slow ? 200 : 0); throw new Error('늦음'); };
    await solo.list();
    solo.rowSoon('codex', id(1));
    await wait(400);
    solo.stop();
    reads = 0;
    await wait(60e3);
    assert.deepEqual([reads, solo.stale.size], [0, 0]);
  }));
}

test('폰에서 다시 시도한 것이 바로 실패해도, 그사이 목록을 본 다른 화면이 읽는 중으로 남지 않음', () => onFakeTime(async () => {
  const home = codexHome(), { solo, told, orch } = codexOnly(home);
  let reads = 0;
  home.api.listCodex = async () => { reads += 1; await wait(150); throw new Error('늦음'); };
  await solo.list();
  const { emit } = orch, shown = [];
  orch.emit = (name, detail) => { emit(name, detail); if (name === 'soloList') void solo.phoneList().then((r) => shown.push(r.failed)); }; // 다른 폰도 알림마다 다시 물음
  told.length = reads = 0;
  const phone = solo.phoneList(true);
  await wait(50);
  assert.deepEqual((await solo.list({ cached: true })).waiting, ['codex'], 'Mac 이 그사이 봄');
  assert.deepEqual((await phone).failed, ['codex']);
  await wait(5000);
  assert.deepEqual([told, shown, reads], [[{ cached: true }], [['codex']], 1], '한 번 알리고, 알림이 읽기를 되풀이하지 않음');
}));

for (const [ai, how] of [['claude', '이어 가던 이름'], ['codex', '이어 가던 이름'], ['codex', '첫 요청으로 지은 이름']]) {
  test(`${ai}: ${how}을 적는 사이 사람이 이름을 바꾸면 플랫폼에도 바꾼 이름이 남고, 거기서 그만둠`, () => onFakeTime(async () => {
    const writes = [];
    let title = '';
    const put = async (_id, name) => { writes.push(name); await wait(writes.length === 1 ? 700 : 10); title = name; };
    const { solo, store, orch } = runner(codexHome().api);
    orch.sessionApi = { claudeRename: put, codexName: put };
    const key = `solo:${ai}:${id(1)}`, first = how.startsWith('첫');
    store.put(key, { ai, cwd: '/w', sessionId: id(1), at: 1, ...(first ? {} : { name: '앞 이름', pending: true }) });
    solo.afterRun(key, ai, {}, { nameHint: '앞 이름', cwd: '/w', started: first });
    await wait(100);
    await solo.rename(key, '바꾼 이름');
    await wait(5000);
    assert.deepEqual([title, writes, solo.titleOf(key), store.get(key).pending], ['바꾼 이름', ['앞 이름', '바꾼 이름', '바꾼 이름'], '바꾼 이름', undefined]);
  }));
}
