// 있는 파일을 잠깐 읽지 못해도(권한·열린 파일이 너무 많음·디스크 오류) 빈 것으로 보고 그 위에 쓰지 않아요: 다시 읽히면 앞의 자료가 그대로 있어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import * as e2ee from '../core/e2ee.mjs';
import { liveLines } from '../core/botMemoryMerge.mjs';
import { AskLedger } from '../electron/askLedger.mjs';
import { BotMemory } from '../electron/botMemory.mjs';
import { ChatStore } from '../electron/chatStore.mjs';
import { MyStyle } from '../electron/myStyle.mjs';
import { StyleCandidates } from '../electron/myStyleCandidates.mjs';
import { savedAccounts } from '../electron/savedAccounts.mjs';
import { seatOwners } from '../electron/seatOwners.mjs';
import { GoogleStore } from '../electron/serviceBots/google/store.mjs';
import { TrustStore } from '../electron/trustStore.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { configureAiStore, keepText, readText, setAiStoreScope } from '../electron/ai/aiStore.mjs';
import { unreadable } from './support/unreadable.mjs';

const temp = () => mkdtempSync(join(tmpdir(), 'ohabout-kept-'));
const flip = (bytes) => Buffer.from(bytes).map((b) => b ^ 0x5a);
const safe = (o = {}) => ({
  isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'keychain',
  encryptStringAsync: async (text) => flip(Buffer.from(text, 'utf8')),
  decryptStringAsync: async (raw) => { if (o.deny) throw new Error('denied'); return { result: flip(raw).toString('utf8') }; },
});
const find = (dir, name) => readdirSync(dir, { recursive: true }).map((n) => join(dir, n)).find((p) => basename(p) === name);
const pair = e2ee.generateKeyPair();
const me = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey };
const offline = async () => { throw Object.assign(new Error('off'), { code: 'offline' }); };
function server() {
  const rows = new Map();
  return async (method, path, body) => {
    const key = path.split('/').pop(), row = rows.get(key) || { rev: 0, body: null };
    if (path.includes('sealed?')) return { items: [...rows].map(([k, v]) => ({ key: k, rev: v.rev })) };
    if (method === 'GET') return { key, ...row };
    if (body.baseRev !== row.rev) throw Object.assign(new Error('stale'), { code: 'stale', detail: { key, ...row } });
    rows.set(key, { rev: body.baseRev + 1, body: body.body });
    return { key, rev: body.baseRev + 1 };
  };
}

// ---------- 설정 파일(config.json)
const dir = { now: '' };
globalThis.__keptDir = () => dir.now;
registerHooks({
  resolve: (s, c, next) => (s === 'electron' ? { url: 'ohabout-test:electron-kept', shortCircuit: true } : next(s, c)),
  load: (url, c, next) => (url === 'ohabout-test:electron-kept'
    ? { format: 'module', shortCircuit: true, source: 'export const app = { getPath: () => globalThis.__keptDir(), isPackaged: false, whenReady: async () => {} }; export const safeStorage = null; export default { app, safeStorage };' }
    : next(url, c)),
});
let runs = 0;
const started = async () => { const { store } = await import(`../electron/store.mjs?kept${runs += 1}`); store.setScope('s:1'); return store; };
async function config() {
  dir.now = temp();
  const store = await started();
  store.set('token', 'tok'); store.set('deviceId', 'd1'); store.setRoom(7, { folder: '/work' }); await store.settled();
  return join(dir.now, 'config.json');
}
const state = (store) => [store.get('token') || '', store.get('deviceId'), store.room(7).folder];
const kept = () => readdirSync(dir.now).filter((f) => f.includes('.kept-'));

test('설정: 켤 때 읽지 못하면 아무것도 덮지 않고, 다시 읽히면 로그인·폴더가 그대로 돌아와요', async () => {
  const file = await config(), before = readFileSync(file, 'utf8');
  let store = await started();
  const back = unreadable(file);
  try {
    assert.equal(store.get('token') || '', '');
    store.set('deviceId', 'd2'); store.setRoom(8, { folder: '/other' }); store.setScopedPrefs({ defaultAi: 'codex' });
  } finally { back(); }
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual(state(store), ['tok', 'd1', '/work'], '같은 실행에서도 읽히면 돌아옴');
  store.set('deviceId', 'd1b');
  store = await started();
  assert.deepEqual([state(store), kept()], [['tok', 'd1b', '/work'], []]);
});

test('설정: 끝내 읽지 못한 채 다시 로그인하면 옆에 남기고 새로 적으며, 내 자료 지우기는 남긴 것도 지워요', async () => {
  const file = await config(), before = readFileSync(file, 'utf8');
  let store = await started();
  const back = unreadable(file);
  try {
    store.set('lastLanguage', 'ko');
    assert.deepEqual(kept(), [], '로그인하기 전에는 그대로 둠');
    store.set('token', 'new');
    await store.settled();
  } finally { back(); }
  assert.equal(kept().length, 1);
  assert.equal(readFileSync(join(dir.now, kept()[0]), 'utf8'), before);
  store = await started();
  assert.equal(store.get('token'), 'new');
  store.clearScope();
  assert.deepEqual(kept(), []);
});

test('설정: 깨진 파일은 옆에 남기고(두 개까지) 새로 시작해요. 권한이 없으면 나만 읽게 바꿔 그대로 읽어요', async () => {
  const file = await config(), whole = readFileSync(file, 'utf8');
  chmodSync(file, 0o000);
  assert.deepEqual(state(await started()), ['tok', 'd1', '/work']);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  for (const broken of [whole.slice(0, 40), 'null', '[1]']) {
    writeFileSync(file, broken);
    const store = await started();
    assert.equal(store.get('token') || '', '');
    store.set('lastLanguage', 'ko');
    assert.ok(kept().some((f) => readFileSync(join(dir.now, f), 'utf8') === broken), broken);
    await new Promise((r) => setTimeout(r, 2));
  }
  assert.equal(kept().length, 2);
  for (const blank of ['', '\0\0\0']) { // 적힌 것이 없으면 남길 것도 없음
    writeFileSync(file, blank);
    (await started()).set('lastLanguage', 'ko');
    assert.equal(kept().length, 2);
  }
});

/** fs 의 한 함수를 bad(경로, 새 경로) 인 때만 실패하게 하고, 되돌리는 함수를 돌려줘요 */
const failing = (name, code, bad) => {
  const real = fs[name];
  fs[name] = (...a) => { if (bad(...a.map(String))) throw Object.assign(new Error(code), { code }); return real(...a); };
  syncBuiltinESMExports();
  return () => { fs[name] = real; syncBuiltinESMExports(); };
};

test('설정: 읽지 못한 채 다시 로그인하는데 디스크까지 가득 차거나 이름을 바꾸지 못해도 설정 파일은 늘 그 자리에 있어요', async () => {
  for (const [name, code, bad] of [['writeFileSync', 'ENOSPC', (p) => p.endsWith('.tmp')], ['renameSync', 'EIO', (p) => p.endsWith('.tmp')]]) {
    const file = await config(), before = readFileSync(file, 'utf8');
    const back = unreadable(file);
    try {
      const store = await started(), fixed = failing(name, code, bad);
      try { assert.throws(() => store.setNow('token', 'new'), { code }, name); } finally { fixed(); }
      assert.ok(existsSync(file), name);
    } finally { back(); }
    assert.equal(readFileSync(file, 'utf8'), before, name);
    assert.deepEqual([state(await started()), kept()], [['tok', 'd1', '/work'], []], name);
  }
});

test('설정: 로그인하는 사이 다시 읽히면 새 계정이 목록에 남고 앞의 계정도 그대로예요', async () => {
  const file = await config();
  const first = await started(); first.set('accounts', [{ id: 'A', userId: 1 }]); await first.settled(); // 앞 실행의 쓰기가 끝난 뒤에 다시 켬
  const store = await started(), back = unreadable(file);
  try { store.set('accounts', [{ id: 'B', userId: 2 }]); } finally { back(); }
  store.set('token', 'tokB'); await store.settled();
  for (const s of [store, await started()]) assert.deepEqual([s.get('token'), s.get('accounts').map((a) => a.id), s.room(7).folder, kept()], ['tokB', ['A', 'B'], '/work', []]);
});

test('설정: 옆으로 옮기지도 못한 채 로그인했다가 로그아웃하면 앞의 로그인이 되살아나지 않고, 내 자료 지우기는 그때 남긴 것도 지워요', async () => {
  const stuck = () => failing('renameSync', 'EACCES', (_from, to) => to.includes('.kept-'));
  const file = await config();
  let store = await started(), back = unreadable(file), fixed = stuck();
  try { store.set('token', 'tokB'); assert.equal(store.get('token'), 'tokB'); store.set('token', ''); } finally { back(); fixed(); }
  assert.deepEqual([store.get('token'), store.get('deviceId'), store.room(7).folder], ['', 'd1', '/work'], '로그인만 비우고 나머지는 앞의 것');
  assert.equal((await started()).get('token'), '');
  await config();
  store = await started(); back = unreadable(join(dir.now, 'config.json')); fixed = stuck();
  try {
    store.set('token', 'tokB'); fixed();
    store.clearScope();
    assert.deepEqual(kept(), []);
  } finally { back(); }
});

test('설정: 읽지 못하는 동안에는 적었다고 하지 않고, 비밀번호 로그인은 막히지 않아요. 못 읽은 파일은 옆에 남아요', async () => {
  const file = await config(), before = readFileSync(file, 'utf8'), store = await started(), back = unreadable(file), B = 'https://one.test';
  try {
    assert.deepEqual([store.set('deviceId', 'd2'), store.saved(), store.flush()], [false, false, false]);
    // main.mjs startSession 의 차례: 자리 주인 → 계정 목록 → 토큰
    seatOwners(store, dir.now).put(B, { id: 9, email: 'x@one.test' });
    savedAccounts(store).put({ id: 'a9', userId: 9, base: B, serverUrl: B, token: 'tok-9' });
    assert.deepEqual([statSync(file).size, kept()], [Buffer.byteLength(before), []], '토큰을 적기 전에는 그대로');
    store.setNow('token', 'tok-9'); await store.settled();
    assert.deepEqual([store.saved(), store.flush()], [true, true]);
  } finally { back(); }
  assert.deepEqual(kept().map((f) => readFileSync(join(dir.now, f), 'utf8')), [before]);
  const next = await started();
  assert.deepEqual([next.get('token'), next.get('accounts').map((a) => a.id), next.lostAccounts()], ['tok-9', ['a9'], true]);
  assert.equal(seatOwners(next, dir.now).taken(B, { id: 9, email: 'y@one.test' }), true, '자리 주인도 적힘');
});

test('설정: 옆에 남긴 파일을 지워도 빠진 계정이 있을 수 있다는 것만은 껐다 켜도 남고, 이름이나 메일은 남지 않아요(정함 202)', async () => {
  const file = await config(); writeFileSync(file, '{"accounts":[{"email":"gone@one.test"'); // 깨진 파일
  let store = await started(); store.set('token', 'new'); await store.settled();
  assert.deepEqual([kept().length, store.lostAccounts()], [1, true]);
  chmodSync(dir.now, 0o500);
  try { assert.deepEqual(store.dropAside(), kept().map((f) => join(dir.now, f)), '지우지 못한 것을 알려 줌'); } finally { chmodSync(dir.now, 0o700); }
  assert.deepEqual([store.dropAside(), kept(), store.lostAccounts()], [[], [], true]);
  store = await started();
  assert.equal(store.lostAccounts(), true);
  const saved = readFileSync(file, 'utf8'); assert.equal(JSON.parse(saved).accountsLost, true); assert.doesNotMatch(saved, /gone@/);
  // 디스크가 가득 차 표시를 먼저 적지 못해도, 지우고 나면 다시 적음
  const two = await config(); writeFileSync(two, '{'); store = await started(); store.get('token');
  let full = 1; const fixed = failing('writeFileSync', 'ENOSPC', (p) => p.endsWith('.tmp') && full-- > 0);
  try { assert.deepEqual(store.dropAside(), []); } finally { fixed(); }
  assert.deepEqual([JSON.parse(readFileSync(two, 'utf8')).accountsLost, store.saved()], [true, true]);
  // 남긴 것이 없으면 표시도 쓰기도 없음
  const same = await config(), was = readFileSync(same, 'utf8'); store = await started();
  assert.deepEqual([store.dropAside(), store.lostAccounts(), readFileSync(same, 'utf8')], [[], false, was]);
});

test('설정: 적는 함수는 덮지 못했으면 말없이 돌아가지 않고 던져요(부르는 쪽이 메모리에만 둠)', () => {
  const src = readFileSync(new URL('../electron/store.mjs', import.meta.url), 'utf8');
  const save = src.slice(src.indexOf('function save() {'), src.indexOf('\n}\n', src.indexOf('function save() {')));
  assert.doesNotMatch(save, /return;/);
  assert.match(save, /if \(unread && !cache\.token\) throw notRead\(\);/);
});

// ---------- 그 밖의 저장소: 읽지 못한 채 켜서 새로 적은 뒤, 다시 켜면 앞의 것이 남아 있는지
const same = { seal: (_r, _k, b) => flip(b), open: (_r, _k, b) => flip(b) };
const spaces = (at) => new Workspaces({ root: () => at, server: () => 's', userId: () => 1, ...same });
const chatText = (n) => ({ by: 1, mid: `m${n}`, rev: 0, text: `글 ${n}` });
const memoryAt = (at, api) => new BotMemory({ api, me: () => me, root: () => at, server: () => 's' });
const styleAt = (at, api) => new MyStyle({ api, me: () => me, root: () => at, server: () => 's', candidatesDir: () => '', seal: () => null, open: () => null });
const CASES = {
  '대화 보관소': {
    file: 'chats.log',
    open: async (at) => { const s = new ChatStore({ dir: at, safeStorage: safe() }); await s.open('s', 1); return s; },
    async seed(at) { const s = await this.open(at); s.put(7, 1, chatText(1)); s.flush(); s.close(); },
    async use(at) { const s = await this.open(at); assert.deepEqual([s.state.persistent, s.state.problem, s.state.code], [false, 'read', 'EMFILE']); s.put(7, 2, chatText(2)); assert.equal(s.get(7, 2).text, '글 2'); s.flush(); s.close(); },
    async left(at) { const s = await this.open(at); const got = [s.persistent, s.get(7, 1)?.text]; s.close(); return got; }, want: [true, '글 1'],
  },
  '작업 공간 일지': {
    file: 'journal.bin',
    async seed(at) { const w = spaces(at); mkdirSync(w.dirOf(7), { recursive: true }); w.journal(7, { kind: 'turn', request: '앞 일' }); },
    async use(at) { const w = spaces(at); assert.equal(w.journal(7, { kind: 'turn', request: '새 일' }), null); assert.equal(w.markShared(7, [1]), false); assert.deepEqual(w.readJournal(7), []); },
    async left(at) { const w = spaces(at); return [w.readJournal(7).map((e) => [e.seq, e.request]), w.journal(7, { kind: 'turn', request: '다음 일' }).seq]; }, want: [[[1, '앞 일']], 2],
  },
  '열쇠 기억': {
    file: 'trust.bin',
    open: async (at) => { const s = new TrustStore({ dir: at, safeStorage: safe() }).scope('s', 1); s.had = await s.load(); return s; },
    async seed(at) { assert.equal((await this.open(at)).save({ version: 9, publicKey: 'k', trust: { users: { 2: 1 } } }), true); },
    async use(at) { const s = await this.open(at); assert.equal(s.had, null); assert.equal(s.save({ version: 3, publicKey: 'k', trust: {} }), false); },
    async left(at) { return (await this.open(at)).had?.version; }, want: 9,
  },
  '받은 지시 번호': {
    file: 'asks.bin',
    open: (at) => new AskLedger({ dir: () => at, seal: flip, open: flip, warn() {} }),
    async seed(at) { this.open(at).add(1, 'one'); },
    async use(at) { this.live = this.open(at); this.live.add(1, 'two'); assert.equal(this.live.has(1, 'two'), true); },
    async left(at) { return [this.live.list(1), this.open(at).list(1)]; }, want: [['one', 'two'], ['one', 'two']], first(at) { return this.open(at).list(1); }, firstWant: ['one'], // 읽히면 그동안 받은 것과 합쳐 적음
  },
  '방 기억의 못 올린 고침': {
    file: 'room-7.json',
    async seed(at) { await memoryAt(at, offline).edit(7, { op: 'add', text: '못 올린 줄' }); },
    async use(at) { const m = memoryAt(at, server()); await m.load(7); await m.edit(7, { op: 'add', text: '새 줄' }); },
    async left(at) { return liveLines((await memoryAt(at, offline).load(7)).doc).map((l) => l.text); }, want: ['못 올린 줄'],
  },
  '내 말투의 못 올린 고침': {
    file: 'style-mine.json',
    async seed(at) { await styleAt(at, offline).update((doc) => ({ ...doc, learn: { on: false, at: new Date().toISOString() } })).catch(() => {}); },
    async use(at) { await styleAt(at, server()).load(); },
    async left(at) { return (await styleAt(at, offline).load()).doc.learn.on; }, want: false,
  },
  '내 말투 세기': {
    file: 'style-candidates.bin',
    open: (at) => new StyleCandidates({ dir: () => at, ...same }),
    async seed(at) { this.open(at).note(7, ['a'.repeat(16)]); },
    async use(at) { this.live = this.open(at); this.live.note(8, ['b'.repeat(16)]); },
    async left(at) { return [this.live.note(9, ['a'.repeat(16)]), this.open(at).note(9, ['a'.repeat(16)])]; }, want: [['a'.repeat(16)], ['a'.repeat(16)]], first(at) { return this.open(at).note(9, ['a'.repeat(16)]); }, firstWant: ['a'.repeat(16)], // 채널 둘에서 봤다는 것을 앎
  },
  '에이전트의 큰 출력': {
    file: 'key.bin',
    async open(at) { configureAiStore(at, { safeStorage: safe() }); await setAiStoreScope('s', 1); },
    async seed(at) { await this.open(at); this.ref = keepText('긴 출력'); },
    async use(at) { await this.open(at); assert.ok(keepText('다른 출력')); },
    async left(at) { await this.open(at); const got = readText(this.ref); await setAiStoreScope(null); return got; }, want: '긴 출력',
  },
  'Google 연결': {
    file: 'google.bin',
    open: (at) => new GoogleStore({ file: join(at, 'google.bin'), safeStorage: safe() }),
    async seed(at) { await this.open(at).update('a', () => ({ connId: 1 })); },
    async use(at) { const g = this.open(at); for (const run of [() => g.get('a'), () => g.update('b', () => ({ connId: 2 }))]) await assert.rejects(run(), { code: 'keychain' }); },
    async left(at) { return (await this.open(at).get('a'))?.connId; }, want: 1,
  },
};
for (const [name, c] of Object.entries(CASES)) {
  test(`${name}: 읽지 못한 채 새로 적어도 앞의 것이 남고, 한 번 읽지 못한 것은 다시 읽어요`, async () => {
    const at = temp();
    await c.seed(at);
    const file = find(at, c.file);
    const back = unreadable(file);
    try { await c.use(at); } finally { back(); }
    assert.ok(existsSync(file));
    assert.deepEqual(await c.left(at), c.want);
    const again = temp();
    await c.seed(again);
    const once = unreadable(find(again, c.file), 1);
    try { assert.deepEqual(await (c.first ? c.first(again) : c.left(again)), c.firstWant ?? c.want); } finally { once(); }
  });
}

test('Google 연결: 키체인이 이번에 풀어 주지 않아도 파일을 덮지 않고, 지우라는 것은 풀리면 읽기 전에 지워요. 다시 로그인하면 새로 적어요', async () => {
  const at = temp(), o = {}, file = join(at, 'google.bin');
  let gone = [];
  const start = () => new GoogleStore({ file, safeStorage: safe(o), gone: { get: () => gone, set: (v) => { gone = v; } } });
  await start().update('a', () => ({ connId: 1 })); await start().update('b', () => ({ connId: 2 }));
  o.deny = true;
  const g = start();
  assert.equal(await g.get('a'), null);
  assert.equal(await g.update('a', (cur) => (cur ? { ...cur, relogin: true } : cur)), null); // 1분마다 도는 확인이 하는 일
  assert.equal(await g.update('b', () => null), null); // 계정을 지움
  assert.deepEqual(gone, ['b']);
  o.deny = false;
  assert.deepEqual([(await g.get('a')).connId, await g.get('b')], [1, null], '같은 실행에서도 풀리면 돌아옴');
  o.deny = true;
  await start().update('c', () => ({ connId: 3 }));
  o.deny = false;
  assert.deepEqual([(await start().get('c')).connId, await start().get('a'), gone], [3, null, []]);
});
