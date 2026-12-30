// 이 Mac 에서 내 자료 지우기와 계정 삭제가 실제로 지우는 것(electron/wipeNotes.mjs, accountScope.mjs myFiles·undoOf, main.mjs wipeLocalData·wipeAccountDisk·finishWipes):
// 되돌리기 보관·도구 결과·작업 공간 일지·방 기억까지 지우고, 다른 계정의 것은 한 바이트도 줄지 않으며, 도중에 꺼지거나 잠긴 파일이 있으면 다음에 켤 때 이어서 지워요.
// main.mjs 는 그대로 읽어 올 수 없어 그 글을 꺼내 진짜 모듈들과 돌려요. 여기서 보지 않는 것은 아무 일도 하지 않는 것으로 채워요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import * as scope from '../electron/accountScope.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { LimitWaits } from '../electron/limitWait.mjs';
import { Orchestrator } from '../electron/orchestrator.mjs';
import { plainStorage } from '../electron/plainStorage.mjs';
import * as plog from '../electron/privateLog.mjs';
import { seatOwners } from '../electron/seatOwners.mjs';
import { chatKey } from '../electron/soloRunner.mjs';
import { undoKeeper, undoRestore } from '../electron/undo.mjs';
import { removeAll, wipeNotes } from '../electron/wipeNotes.mjs';

const A = 'ohabout-server:aaaa', B = 'ohabout-server:bbbb';
const sha1 = (v) => createHash('sha1').update(v).digest('hex').slice(0, 10), sha256 = (v) => createHash('sha256').update(v).digest('hex').slice(0, 16);
const temp = () => mkdtempSync(join(tmpdir(), 'ohabout-wipe-'));
const write = (file, text = 'x') => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text)); return file; };
/** 폴더 안의 파일 모두 → { 경로: 내용 } */
const files = (dir, at = '') => Object.fromEntries((existsSync(join(dir, at)) ? readdirSync(join(dir, at)) : []).sort().flatMap((name) => {
  const path = at ? `${at}/${name}` : name;
  return statSync(join(dir, path)).isDirectory() ? Object.entries(files(dir, path)) : [[path, readFileSync(join(dir, path), 'utf8')]];
}));
const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (from, to) => { const i = main.indexOf(from), j = main.indexOf(to, i); assert.ok(i > 0 && j > i, from); return main.slice(i, j); };
const code = [
  cut('function dropSeat(', 'async function endDeletedAccount('),
  cut('async function wipeLiveAccount(', '// 내 방식에서 이 Mac 에만'),
  cut('const TEMP_COPIES = ', '// 이 Mac 에서 내 자료 지우기: 위를'),
  /async function wipeLocalData\(\) \{[\s\S]*?\n\}\n/.exec(main)[0],
  'return { wipeLocalData, wipeAccountDisk, finishWipes, wipedSeats };',
].join('\n');
const nothing = () => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : k === Symbol.toPrimitive ? () => '' : nothing()), apply: () => nothing() });
const soft = (own) => new Proxy(own, { has: () => true, get: (t, k) => (k === Symbol.unscopables ? undefined : Object.hasOwn(t, k) ? t[k] : k in globalThis ? globalThis[k] : nothing()) });

/** 앱을 한 번 켠 것. data: 설정 파일(껐다 켜도 남음), me: 로그인한 사용자 번호(없으면 로그인 전) */
function mac(ud, data, { me = null, ...more } = {}) {
  const store = soft({ get: (k) => data[k], set: (k, v) => { data[k] = structuredClone(v); }, scopeBase: () => A, flush: () => !more.full, dropAside: () => [] });
  const waits = scope.limitWaitsFile(ud);
  const limitWait = new LimitWaits({ load: () => (existsSync(waits) ? JSON.parse(readFileSync(waits, 'utf8')) : []), save: (list) => { try { writeFileSync(waits, JSON.stringify(list)); } catch { /* 앱도 기록만 남김 */ } }, account: () => (me ? scope.scopeKeyOf(A, me) : ''), setTimer: () => 0, clearTimer() {} });
  const orchestrator = soft({ epoch: 1, limitWait, me: me && { id: me }, handledKey: () => scope.scopeKeyOf(A, me), dropMyWork: async () => {}, sync: async () => {}, ...more.orchestrator });
  const env = {
    ...scope, ...plog, wipes: wipeNotes(store, ud), removeAll, basename, join, chatKey, store, seats: seatOwners(store, ud), agentChats: new AgentChats(join(ud, 'agent-chats')), quitDecided: false,
    app: { getPath: () => ud }, accountIdOf: (base, id) => `${base}\n${id}`, localError: (x) => new Error(x), t: (k) => k, conn: { connected: false }, googleStore: { update: async () => {} }, chats: soft({ open: async () => {} }), setAiStoreScope: async () => {},
    ...more, orchestrator,
  };
  return { env, ...new Function('env', `with (env) { ${code} }`)(soft(env)) };
}
const row = (path, own = {}) => ({ path, parent: dirname(path), existed: true, content: Buffer.from('전').toString('base64'), mode: 0o644, after: 'aa', ...own }); // 1.0.97 이 적던 줄. 지금은 account 도
const undoFile = (ud, name, paths, account) => write(join(ud, 'undo', `${name}.json`), paths.map((p) => row(p, account ? { account } : {})));
/** 그 계정이 이 Mac 에 남기는 자리마다 하나씩 */
function fill(ud, data, base, id) {
  const user = String(id), seat = scope.scopeKeyOf(base, id);
  for (const dir of ['chats', 'search', 'trust']) write(join(ud, dir, sha256(base), user, 'x'), seat);
  write(join(ud, 'scheduled', sha256(base), user, 'scheduled.bin'), seat); write(join(ud, 'scheduled', sha256(base), user, 'key.bin'), seat);
  write(join(ud, 'botmem', sha256(base), user, 'room-1.json'), { rev: 1, body: seat, mine: null });
  for (const dir of ['ai-files', 'solo-files', 'svcbots', 'ai-store']) write(join(ud, dir, sha1(base), user, 'x'), seat);
  write(join(ud, 'private', sha1(base), user, `room-${id}.log`), seat);
  write(join(ud, 'solo', `${sha1(base)}-${user}.json`), { sessions: { a: { ai: 'cursor', sessionId: `s-${seat.slice(0, 4)}-${id}`, cwd: `/Users/me/${base === A ? '' : 'b'}${id}` } } });
  for (const name of ['journal.bin', 'repo/a.txt', 'workspace.json']) write(join(ud, 'workspaces', sha1(base), user, 'room-3', name), seat);
  undoFile(ud, `room3-${sha1(seat)}`, [`/w/${id}.txt`], seat);
  new AgentChats(join(ud, 'agent-chats')).append(chatKey('cursor', `s-${seat.slice(0, 4)}-${id}`), { type: 'me', text: seat });
  const waits = join(ud, 'limit-waits.json');
  write(waits, [...(existsSync(waits) ? JSON.parse(readFileSync(waits, 'utf8')) : []), { scope: `solo:codex:${seat}`, platform: 'codex', account: seat, kind: 'five_hour', resetAt: Date.now() + 3600e3, state: 'scheduled', n: 0, hitAt: 1, usedAt: 1, title: seat }]);
  for (const key of ['handled', 'prefsByScope', 'rooms']) data[key] = { ...data[key], [seat]: { mark: seat } };
}
/** 폴더·이름·내용에 그 계정이 적힌 파일들. 함께 쓰는 한도 기다림은 그 줄만 */
const of = (ud, base, id) => {
  const seat = scope.scopeKeyOf(base, id), named = new RegExp(`${seat}(?!\\d)`); // 7 이 77 을 제 것으로 세지 않게
  return Object.fromEntries(Object.entries(files(ud)).flatMap(([path, text]) => (path === 'limit-waits.json' ? JSON.parse(text).filter((w) => w.account === seat).map((w) => [path, w.title])
    : named.test(text) || [`/${sha1(base)}/${id}/`, `/${sha256(base)}/${id}/`, `/${sha1(base)}-${id}.`].some((p) => `/${path}`.includes(p)) ? [[path, text]] : [])));
};
/** 지운 뒤에도 남아야 하는 것: 계속 쓰는 계정의 서비스 봇 폴더와 예약 열쇠, 사용자의 작업 폴더 */
const STAY = [`scheduled/${sha256(A)}/7/key.bin`, `svcbots/${sha1(A)}/7/x`, `workspaces/${sha1(A)}/7/room-3/repo/a.txt`, `workspaces/${sha1(A)}/7/room-3/workspace.json`];
const OTHERS = [[A, 8], [B, 7], [A, 77]];
function world() {
  const ud = temp(), data = {};
  for (const [base, id] of [[A, 7], ...OTHERS]) fill(ud, data, base, id);
  return { ud, data, others: () => [...OTHERS.map((x) => of(ud, ...x)), ['handled', 'prefsByScope', 'rooms'].map((k) => OTHERS.map((x) => data[k][scope.scopeKeyOf(...x)]))] };
}

test('이 Mac 에서 내 자료 지우기: 되돌리기 보관·도구 결과·작업 공간 일지·방 기억까지 지우고, 다른 계정의 것은 한 바이트도 줄지 않음', async () => {
  const { ud, data, others } = world(), before = structuredClone(others());
  assert.ok(before.slice(0, 3).every((x) => Object.keys(x).length === 18), '자리마다 하나씩'); // 자리를 늘리면 여기도
  const m = mac(ud, data, { me: 7 });
  assert.deepEqual(await m.wipeLocalData(), { wiped: true });
  assert.deepEqual(Object.keys(of(ud, A, 7)).sort(), STAY);
  assert.deepEqual(others(), before);
  assert.deepEqual(data.wipes, [], '표시도 남지 않음');
});

test('계정 삭제: 작업 폴더만 남기고 서비스 봇·열쇠까지 지움. 다른 계정의 것은 그대로', async () => {
  const { ud, data, others } = world(), before = structuredClone(others());
  await mac(ud, data).wipeAccountDisk(A, 7);
  assert.deepEqual(Object.keys(of(ud, A, 7)).sort(), STAY.filter((x) => x.startsWith('workspaces/')));
  assert.deepEqual([others(), data.wipes], [before, []]);
});

test('한도 기다림을 고쳐 적지 못하면 내 자료 지우기도 계정 삭제도 다 지웠다고 하지 않음', async () => {
  for (const live of [true, false]) {
    const { ud, data, others } = world(), before = structuredClone(others()), waits = scope.limitWaitsFile(ud);
    chmodSync(waits, 0o400);
    const m = mac(ud, data, { me: live ? 7 : null });
    if (live) assert.equal((await m.wipeLocalData()).wiped, false);
    else await assert.rejects(m.wipeAccountDisk(A, 7), { code: 'deletion_cleanup' });
    assert.deepEqual([others(), data.wipes[0].left.map((x) => x.path)], [before, ['limit-waits.json']]);
    chmodSync(waits, 0o600);
    mac(ud, data).finishWipes();
    assert.deepEqual([of(ud, A, 7)['limit-waits.json'], others(), data.wipes], [undefined, before, []], '켤 때 그 줄만 이어서 뺌');
  }
});

for (const [name, stop] of [
  ['하던 일이 멈추기를 기다리다', { orchestrator: { dropMyWork: () => new Promise(() => {}) } }],
  ['내 기록을 지운 뒤에', { wipeLogs: () => new Promise(() => {}) }],
]) test(`내 자료 지우기: ${name} 앱이 꺼지면 다음에 켤 때 로그인하기 전에 이어서 지우고, 다른 계정의 것은 그대로`, async () => {
  const { ud, data, others } = world(), before = structuredClone(others());
  void mac(ud, data, { me: 7, ...stop }).wipeLocalData();
  await new Promise((ok) => setTimeout(ok, 20));
  assert.ok(Object.keys(of(ud, A, 7)).length > STAY.length, '아직 남아 있음');
  assert.equal(data.wipes.length, 1);
  const next = mac(ud, data);
  next.finishWipes();
  assert.deepEqual([Object.keys(of(ud, A, 7)).sort(), others(), data.wipes, [...next.wipedSeats]], [STAY, before, [], [`${A}\n7`]]);
});

test('계정 삭제: 지우다 꺼지면 다음에 켤 때 이어서 지우고, Google 연결은 키체인이 열리면 지우게 적어 둠', async () => {
  const { ud, data, others } = world(), before = structuredClone(others());
  wipeNotes({ get: (k) => data[k], set: (k, v) => { data[k] = v; } }, ud).begin(A, 7, { account: true });
  mac(ud, data).finishWipes();
  await new Promise((ok) => setTimeout(ok, 5));
  assert.deepEqual([Object.keys(of(ud, A, 7)).sort(), others(), data.wipes, data.googleGone], [STAY.filter((x) => x.startsWith('workspaces/')), before, [], [scope.googleKeyOf(A, 7)]]);
});

test('잠긴 파일이 있으면 나머지를 다 지우고 다 지웠다고 하지 않음. 켤 때 그 파일만 이어 지우고, 그 뒤에 적은 것과 다시 적은 것은 새 자료라 남김', async () => {
  const { ud, data, others } = world(), before = structuredClone(others());
  const held = join(ud, 'ai-store', sha1(A), '7'), chats = join(ud, 'chats', sha256(A), '7');
  chmodSync(held, 0o500); chmodSync(chats, 0o500);
  try {
    assert.deepEqual(await mac(ud, data, { me: 7 }).wipeLocalData(), { wiped: false, left: 'mobile.bridge.deleteCleanup' });
    assert.deepEqual(Object.keys(of(ud, A, 7)).sort(), [...STAY, `ai-store/${sha1(A)}/7/x`, `chats/${sha256(A)}/7/x`].sort());
    const kept = structuredClone(data.wipes);
    mac(ud, data).finishWipes();
    assert.deepEqual(data.wipes, kept, '아직 잠겨 있으면 적어 둔 채로');
  } finally { chmodSync(held, 0o700); chmodSync(chats, 0o700); }
  write(join(held, 'new'), `${scope.scopeKeyOf(A, 7)} 지운 뒤`);
  await new Promise((ok) => setTimeout(ok, 5));
  write(join(chats, 'x'), `${scope.scopeKeyOf(A, 7)} 다시 받음`);
  mac(ud, data).finishWipes();
  assert.deepEqual(Object.keys(of(ud, A, 7)).sort(), [...STAY, `ai-store/${sha1(A)}/7/new`, `chats/${sha256(A)}/7/x`].sort());
  assert.deepEqual([others(), data.wipes], [before, []]);
});

test('지우지 못한 열쇠로 그 뒤에 적은 기록이 있으면, 다음에 켤 때 열쇠를 지우지 않아 그 기록이 그대로 열림. 적은 것이 없으면 열쇠도 지움', async () => {
  for (const after of [true, false]) {
    const ud = temp(), data = {}, dir = join(ud, 'private', sha1(A), '7');
    plog.configure({ dir: join(ud, 'private'), safeStorage: plainStorage() });
    await plog.setScope(A, 7);
    plog.appendLog(3, { type: 'me', text: '지우기 전' }); plog.flushLogs();
    chmodSync(dir, 0o500);
    try { assert.equal((await mac(ud, data, { me: 7 }).wipeLocalData()).wiped, false); } finally { chmodSync(dir, 0o700); }
    assert.ok(data.wipes[0].left.some((x) => basename(x.path) === 'key.bin'));
    if (after) { plog.appendLog(4, { type: 'me', text: '지운 뒤에 한 말' }); plog.flushLogs(); }
    await plog.setScope(null, null);
    mac(ud, data).finishWipes();
    assert.deepEqual([existsSync(join(dir, 'key.bin')), data.wipes], [after, []]);
    if (!after) continue;
    await plog.setScope(A, 7);
    assert.deepEqual(plog.readLog(4).map((x) => x.text), ['지운 뒤에 한 말']);
    await plog.setScope(null, null);
  }
});

test('저장 공간이 가득 차 표시를 적지 못해도 내 자료 지우기와 계정 삭제는 지움', async () => {
  for (const live of [true, false]) {
    const { ud, data, others } = world(), before = structuredClone(others());
    let full = true;
    const m = mac(ud, data, { me: live ? 7 : null }), set = m.env.store.set;
    m.env.store.set = (k, v) => { set(k, v); if (full && k === 'wipes' && v.length) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); }; // store.mjs 처럼 메모리에는 남고 파일에만 못 적음
    if (live) assert.deepEqual(await m.wipeLocalData(), { wiped: true }); else await m.wipeAccountDisk(A, 7);
    full = false;
    assert.deepEqual(Object.keys(of(ud, A, 7)).sort(), live ? STAY : STAY.filter((x) => x.startsWith('workspaces/')));
    assert.deepEqual([others(), data.wipes], [before, []]);
  }
});

test('멈추기를 기다리는 사이 다른 계정으로 바뀌면 아무것도 지우지 않고 표시도 거둠. 끄느라 바뀐 것이면 표시를 남겨 다음에 켤 때 지움', async () => {
  for (const quitDecided of [false, true]) {
    const { ud, data, others } = world(), before = structuredClone([others(), of(ud, A, 7)]);
    const m = mac(ud, data, { me: 7, quitDecided });
    m.env.orchestrator.dropMyWork = async () => { m.env.orchestrator.epoch = 2; };
    await assert.rejects(m.wipeLocalData(), /accountChangedSoPrevious/);
    assert.deepEqual([[others(), of(ud, A, 7)], data.wipes.length], [before, quitDecided ? 1 : 0]);
    mac(ud, data).finishWipes();
    assert.deepEqual([others(), Object.keys(of(ud, A, 7)).length], [before[0], quitDecided ? STAY.length : 18]);
  }
});

test('방 기억·내 방식: 올리지 못한 고침은 먼저 올려 보고, 못 올렸으면 그 파일만 남기고 다 지웠다고 하지 않음', async () => {
  for (const sent of [true, false]) {
    const { ud, data } = world(), file = write(join(ud, 'botmem', sha256(A), '7', 'room-2.json'), { rev: 1, body: 'x', mine: { doc: '내 고침' } });
    const left = write(join(ud, 'botmem', sha256(A), '7', 'room-9.json'), { rev: 1, mine: { doc: 'x' }, left: true }); // 나간 방: 서버가 받지 않는다고 답한 것
    let asked = 0;
    const m = mac(ud, data, { me: 7, conn: { connected: sent }, botMemory: soft({ sendAll: async () => { asked += 1; write(file, { rev: 2, body: 'y', mine: null }); } }), myStyle: soft({ flush: async () => {} }) });
    assert.deepEqual([(await m.wipeLocalData()).wiped, asked, existsSync(file), existsSync(left), existsSync(join(dirname(file), 'room-1.json'))], [sent, sent ? 1 : 0, !sent, false, false]);
    if (!sent) assert.match(readFileSync(file, 'utf8'), /내 고침/);
  }
});

test('올리기가 답하지 않아도 지우기는 오래 기다리지 않음', async () => {
  const { ud, data } = world();
  const m = mac(ud, data, { me: 7, conn: { connected: true }, botMemory: soft({ sendAll: () => new Promise(() => {}) }), myStyle: soft({ flush: async () => {} }), setTimeout: (fn, ms) => { assert.ok(ms <= 5000); return setTimeout(fn, 1); } });
  assert.deepEqual(await m.wipeLocalData(), { wiped: true });
});

test('1.0.97 이 남긴 되돌리기 보관(계정이 적히지 않음): 이 Mac 에 나뿐이면 모두, 다른 계정이 있으면 내 것이 분명한 것만 지우고 나머지는 남겨 셈', async () => {
  const alone = temp(), one = {};
  fill(alone, one, A, 7);
  for (const name of ['room3-old', 'solo-old', 'ai-old']) undoFile(alone, name, ['/어디/a.txt']);
  assert.deepEqual(await mac(alone, one, { me: 7 }).wipeLocalData(), { wiped: true });
  assert.deepEqual(readdirSync(join(alone, 'undo')), []);

  const ud = temp(), data = {}, work = join(ud, 'workspaces', sha1(A), '7');
  for (const [base, id] of [[A, 7], ...OTHERS]) fill(ud, data, base, id);
  write(join(ud, 'private', sha1(A), '7', 'room-20.log')); write(join(ud, 'private', sha1(A), '7', 'room-21.log')); write(join(ud, 'private', sha1(A), '8', 'room-21.log'));
  const mine = [
    ['room3-work', [join(work, 'room-3', 'repo', 'a.txt')]], // 내 작업 공간 안
    ['room20-only', ['/w/a.txt']], // 그 방의 기록이 나에게만 있음
    ['solo-folder', ['/Users/me/7/a.txt', '/Users/me/7/b/c.txt']], // 내 홈 작업의 폴더 안
  ], unknown = [
    ['room21-both', ['/w/a.txt']], ['room22-none', ['/w/a.txt']], // 같은 방에 다른 계정도 있음, 기록이 없음
    ['solo-other', ['/Users/me/8/a.txt']], ['solo-mixed', ['/Users/me/7/a.txt', '/Users/me/8/a.txt']], ['solo-prefix', ['/Users/me/77/a.txt']],
    ['ai-tagless', ['/Users/me/7/a.txt']], ['room3-theirs', [join(ud, 'workspaces', sha1(A), '77', 'room-3', 'a.txt')]],
  ];
  for (const [name, paths] of [...mine, ...unknown]) undoFile(ud, name, paths);
  write(join(ud, 'undo', 'room22-broken.json'), '깨짐');
  const got = scope.undoOf(ud, A, 7);
  assert.deepEqual([got.files.map((f) => basename(f)).sort(), got.unsure], [[...mine.map(([n]) => `${n}.json`), `room3-${sha1(scope.scopeKeyOf(A, 7))}.json`].sort(), unknown.length + 1]);
  assert.deepEqual(scope.undoOf(ud, A, 7, { said: (room, id) => room === 21 && id === 'room21-both' }).files.map((f) => basename(f)).filter((n) => /both/.test(n)), ['room21-both.json'], '내 기록의 답에 그 번호가 있으면 내 것');
  const before = OTHERS.map((x) => of(ud, ...x));
  assert.deepEqual(await mac(ud, data, { me: 7 }).wipeLocalData(), { wiped: true });
  assert.deepEqual(readdirSync(join(ud, 'undo')).sort(), [...unknown.map(([n]) => `${n}.json`), 'room22-broken.json', ...OTHERS.map((x) => `room3-${sha1(scope.scopeKeyOf(...x))}.json`)].sort());
  assert.deepEqual(OTHERS.map((x) => of(ud, ...x)), before);
});

test('다른 계정의 흔적을 읽지 못하면 나뿐이라고 보지 않고, 다른 계정의 홈 목록이 깨졌으면 폴더로 가리지 않음', () => {
  const ud = temp(), data = {}, store = { get: (k) => data[k] };
  fill(ud, data, A, 7);
  assert.equal(scope.onlyAccount(ud, store, A, 7), true);
  for (const [key, value] of [['accounts', [{ base: A, userId: 8 }]], ['seatOwners', { [`${sha256(A)}/8`]: { id: 8 } }], ['rooms', { [scope.scopeKeyOf(B, 7)]: {} }]]) assert.equal(scope.onlyAccount(ud, { get: (k) => (k === key ? value : data[k]) }, A, 7), false, key);
  for (const dir of ['chats', 'private', 'workspaces']) { const at = join(ud, dir, dir === 'chats' ? sha256(B) : sha1(B), '7'); mkdirSync(at, { recursive: true }); assert.equal(scope.onlyAccount(ud, store, A, 7), false, dir); rmSync(dirname(at), { recursive: true }); }
  assert.equal(scope.onlyAccount(ud, store, A, 7), true);
  chmodSync(join(ud, 'trust'), 0);
  try { assert.equal(scope.onlyAccount(ud, store, A, 7), false); } finally { chmodSync(join(ud, 'trust'), 0o700); }
  undoFile(ud, 'solo-mine', ['/Users/me/7/a.txt']);
  write(join(ud, 'solo', `${sha1(A)}-8.json`), '{ 깨짐');
  assert.deepEqual([scope.undoOf(ud, A, 7).files.length, scope.undoOf(ud, A, 7).unsure], [1, 1]);
});

test('되돌리기 보관에는 그 차례를 돌린 계정이 적히고 되돌리기는 그대로 됨. 자료를 지운 뒤 늦게 끝난 차례는 새로 남기지 않음', () => {
  const dir = temp(), undo = join(dir, 'undo'), file = write(join(dir, 'a.txt'), '전');
  const orch = { me: { id: 7 }, handledKey() { return scope.scopeKeyOf(A, this.me.id); }, undoOwner: Orchestrator.prototype.undoOwner, dropUndo: Orchestrator.prototype.dropUndo };
  const turn = (text) => { const k = undoKeeper(undo, 'room3', { owner: orch.undoOwner() }); k.keep(file); writeFileSync(file, text); return k; };
  const saved = turn('뒤').save();
  assert.deepEqual(JSON.parse(readFileSync(join(undo, `${saved.id}.json`), 'utf8')).map((r) => r.account), [scope.scopeKeyOf(A, 7)]);
  assert.equal(undoRestore(undo, saved.id), 1);
  assert.equal(readFileSync(file, 'utf8'), '전');
  const late = turn('늦게');
  orch.dropUndo();
  assert.equal(late.save(), null);
  assert.ok(turn('지운 뒤의 새 차례').save().id);
  orch.me = { id: 8 };
  const other = turn('다른 계정').save();
  assert.equal(JSON.parse(readFileSync(join(undo, `${other.id}.json`), 'utf8'))[0].account, scope.scopeKeyOf(A, 8));
});

test('내 자료를 지울 때는 답이 끝난 뒤에도 도는 백그라운드(Claude·Codex 가 띄운 명령)와 모아 둔 고침 기록도 멈추고 기다림', async () => {
  const done = [], timer = setTimeout(() => done.push('늦은 저장'), 30);
  const fake = { dropWaiting() {}, wordsDrop() {}, running: new Map(), jobs: new Map(), bgEdits: new Map([[1, { timer }]]), claudeLive: { closeAll: (why) => done.push(`claude ${why}`) }, codexLate: { closeAll: async () => { await new Promise((ok) => setTimeout(ok, 60)); done.push('codex 늦은 일'); } }, codexApi: { running: () => ['명령'] }, endCodexCommands: async (list) => { done.push(...list); }, stuckGraceMs: 1000 };
  await Orchestrator.prototype.dropMyWork.call(fake);
  assert.deepEqual([done, fake.bgEdits.size], [['claude wipe', '명령', 'codex 늦은 일'], 0]);
  fake.codexLate.closeAll = () => new Promise(() => {});
  const from = Date.now();
  await Orchestrator.prototype.dropMyWork.call(fake, 100);
  assert.ok(Date.now() - from < 5000, '끝나지 않아도 정한 시간까지만');
});

test('파일마다 지우기: 잠긴 폴더가 있어도 나머지는 지우고, 링크는 링크만 지우며, 없는 것은 지운 것으로 셈', () => {
  const dir = temp(), away = write(join(dir, 'away', 'keep.txt'));
  write(join(dir, 'in', 'a')); write(join(dir, 'in', 'locked', 'b')); write(join(dir, 'in', 'z', 'c'));
  symlinkSync(join(dir, 'away'), join(dir, 'in', 'link'));
  chmodSync(join(dir, 'in', 'locked'), 0o500);
  try { assert.deepEqual(removeAll([join(dir, 'in'), join(dir, '없음'), join(away, 'x')]), [join(dir, 'in', 'locked', 'b')]); } finally { chmodSync(join(dir, 'in', 'locked'), 0o700); }
  assert.deepEqual([Object.keys(files(join(dir, 'in'))), existsSync(away)], [['locked/b'], true]);
  assert.deepEqual([removeAll([join(dir, 'in')]), existsSync(join(dir, 'in'))], [[], false]);
});

test('적어 둔 표시: 앱 데이터 폴더 밖의 경로는 지우지 않고, 지우는 중이던 표시를 거두면 앞서 남은 파일만 다시 남으며, 상한 줄은 무시함', () => {
  const ud = join(temp(), 'ud'), data = {}, store = { get: (k) => data[k], set: (k, v) => { data[k] = structuredClone(v); } }, w = wipeNotes(store, ud);
  const mine = write(join(ud, 'chats', 'a')), out = write(join(ud, '..', 'out.txt'));
  w.begin(A, 7, { undo: ['a.json'] }); w.begin(A, 7, { undo: ['b.json'], all: true });
  assert.deepEqual([w.rows()[0].undo, w.rows()[0].all], [['a.json', 'b.json'], true]);
  w.end(A, 7, [mine, out, ud]);
  assert.deepEqual(w.rows()[0].left.map((x) => x.path), ['chats/a']);
  w.begin(A, 7); assert.equal(w.rows()[0].left, undefined);
  w.stop(A, 7); assert.deepEqual(w.rows()[0].left.map((x) => x.path), ['chats/a']);
  w.stop(A, 7); assert.equal(w.rows().length, 1, '지우지 못한 파일은 거두지 않음');
  const mark = (p) => { const st = statSync(p, { bigint: true }); return `${st.ino}:${st.mtimeNs}`; };
  data.wipes[0].left.push({ path: '../out.txt', mark: mark(out) }, { path: out, mark: mark(out) }, null, {});
  assert.equal(w.retry(w.rows()[0]), 0);
  assert.deepEqual([existsSync(mine), existsSync(out), w.rows()], [false, true, []]);
  data.wipes = [null, { base: '', userId: 7 }, { base: A, userId: '7' }, 3];
  assert.deepEqual(w.rows(), []);
  data.wipes = '상함';
  assert.deepEqual(w.rows(), []);
});
