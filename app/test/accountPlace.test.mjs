// 한 자리(서버 주소와 사용자 번호)의 주인: 번호가 같은 다른 사람이 앞사람의 것을 잇지 않고, 계정 빼기는 한 번 묻고, 닿지 못한 화면의 로그아웃도 이 Mac 에서 바로 끝나요.
// main.mjs 는 그대로 읽어 올 수 없어 그 글을 꺼내 진짜 모듈들과 돌려요. 여기서 보지 않는 것(색인·대화 보관소 등)은 아무 일도 하지 않는 것으로 채워요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import * as scope from '../electron/accountScope.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { SEALED_HEAD, isSealed } from '../electron/configSecrets.mjs';
import { generateKeyPair, generateSignKeyPair } from '../electron/e2ee.mjs';
import * as heldMod from '../electron/heldLogins.mjs';
import { KeyStore, restoreSaved } from '../electron/keyStore.mjs';
import { LeftLogins } from '../electron/leftLogins.mjs';
import { LimitWaits } from '../electron/limitWait.mjs';
import { runLogout } from '../electron/logoutAsk.mjs';
import { plainStorage } from '../electron/plainStorage.mjs';
import * as plog from '../electron/privateLog.mjs';
import * as saved from '../electron/savedAccounts.mjs';
import { seatOwners } from '../electron/seatOwners.mjs';
import { removeAll, wipeNotes } from '../electron/wipeNotes.mjs';
import ko from '../core/i18n/ko/index.mjs';
import { t } from '../core/i18n/index.mjs';
import { cardName, cardTitle } from '../core/myName.mjs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (from, to) => { const i = main.indexOf(from); const j = main.indexOf(to, i); assert.ok(i > 0 && j > i, from); return main.slice(i, j); };
const code = [
  cut('let sessionBase = null;', 'const accountIdOf'),
  cut('function dropAccount(', '// 만료를 안 뒤에'),
  cut('async function forgetLoginOf(', '// 로그인한 사람 없이'),
  cut('async function startSession(', '// 이 Mac 에서 Claude'),
  cut('let resuming = null;', '// 비밀번호는 방 서버로'),
  cut("handle('auth:forget'", "handle('conn:state'"),
  cut("handle('account:owners'", '// 저장된 계정마다'),
  cut("handle('account:remove'", "handle('auth:logout'"),
  cut('function dropSeat(', 'async function endDeletedAccount('),
  cut('async function leavingWork(', '// 업데이트하기 전에 내 AI 가'),
  'handlers.in = { startSession, endAccount, wipeAccountDisk, finishWipes, sweep: () => seats.sweep(), relink: () => relinkLeft() };',
].join('\n');
const HOME = 'https://one.test', NEW = 'ohabout-server:NEW';
const SEALED = `${SEALED_HEAD}AAAA`;
const fold = (v) => String(v).replace(/\s+/g, ' ');
const nothing = new Proxy(function () {}, { get: (_t, k) => (k === 'then' || typeof k === 'symbol' ? undefined : nothing), apply: () => nothing });
const row = (userId, own = {}) => ({ id: `${HOME}\n${userId}`, base: HOME, serverUrl: HOME, userId, email: `u${userId}@one.test`, name: `이름${userId}`, token: `tok-${userId}`, ...own });
const keysFor = () => { const box = generateKeyPair(), sign = generateSignKeyPair(); return { publicKey: box.publicKey, privateKey: Buffer.from(box.privateKey), signPublicKey: sign.signPublicKey ?? sign.publicKey, signKey: Buffer.from(sign.signKey ?? sign.privateKey) }; };
const tick = () => new Promise((done) => setTimeout(done, 5));

async function mac({ rows = [], held = [], token = '', base = HOME, me = null, after = null, chats = null, dir = after?.dir || mkdtempSync(join(tmpdir(), 'ohabout-place-')) } = {}) {
  const safeStorage = plainStorage();
  plog.configure({ dir: join(dir, 'private'), safeStorage });
  const m = { dir, base, up: true, ok: true, asked: [], ended: [], events: [], wiped: [], hold: null, live: new Map(), wrote: [], closed: 0, opened: [] };
  const data = { token, serverUrl: HOME, accounts: rows, held, left: [], ...Object.fromEntries(['seatOwners', 'leftPaths', 'leftTrees', 'googleGone', 'wipes'].filter((k) => after?.data[k]).map((k) => [k, after.data[k]])) }; // after: 앞 실행(설정 파일이 남아 있음)
  const open = (v) => (isSealed(v) ? '' : v);
  const store = { unread: () => false, lostAccounts: () => false, dropAside: () => [], raw: (k) => data[k], set: (k, v) => { data[k] = v; m.wrote.push(k); return true; }, setNow: (k, v) => { if (m.full) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC', syscall: 'write' }); store.set(k, v); }, flush: () => !m.full, get: (k) => (k === 'token' ? open(data.token) : k === 'accounts' ? data.accounts.map((a) => ({ ...a, token: open(a.token) })) : data[k]), setScopeBase() {}, migrateLegacyPrefs() {}, consumeLegacyPrefs() {} };
  const accountKeys = (id) => new KeyStore({ file: join(dir, `account-${createHash('sha256').update(id).digest('hex').slice(0, 24)}.key`), safeStorage });
  const keyStore = new KeyStore({ file: join(dir, 'session-key.bin'), safeStorage });
  const conn = { token: '', configure(o) { Object.assign(this, o); }, connect() {}, async api(_m, path) {
    if (m.hold) await m.hold;
    if (!m.up) throw Object.assign(new Error('network'), { code: 'network' });
    const who = m.live.get(this.token);
    if (!who) throw Object.assign(new Error('401'), { status: 401 });
    return path === '/api/me' ? { user: who.user } : { publicKey: who.keys.publicKey, signPublicKey: who.keys.signPublicKey };
  } };
  const limitWait = new LimitWaits({ load: () => m.waits || [], save: (v) => { m.waits = v; }, setTimer: () => 0, clearTimer() {}, fire: async () => {} });
  const orchestrator = { limitWait, me, epoch: 1, busyNow: async () => [], setUser(u) { this.me = u; }, handledKey: () => 'h' };
  const leftLogins = new LeftLogins({ read: () => data.left, write: (v) => store.set('left', v), post: async (l) => { if (!m.up) throw new Error('network'); m.ended.push(`${l.token} ${l.serverUrl}`); return 200; }, later: () => ({ failed() {}, done() {} }) });
  const accounts = saved.savedAccounts(store, { left: (a) => void leftLogins.end(a) });
  const heldList = heldMod.heldLogins(store);
  const handlers = {};
  const record = (key) => join(dir, 'agent-chats', key.replace(':', '-'));
  const env = {
    cardName, cardTitle, ...scope, ...saved, ...heldMod, ...plog, runLogout, restoreSaved, store, accountKeys, keyStore, conn, orchestrator, leftLogins, accounts, held: heldList, handlers, t, seats: seatOwners(store, dir), wipes: wipeNotes(store, dir), removeAll, basename, agentChats: chats || { path: record, has: (key) => existsSync(record(key)), remove: (key) => rmSync(record(key), { force: true }) }, chatKey: (ai, id) => `${ai}:${id}`, cleared: heldMod.clearedEnds(store, { post: async () => {}, unsent: () => false }),
    accountList: accounts.list, putAccount: accounts.put, accountIdOf: (b, id) => `${b}\n${id}`, activeAccountId: () => (orchestrator.me ? `${m.base}\n${orchestrator.me.id}` : null),
    handle: (k, f) => { handlers[k] = f; }, send: (k) => m.events.push(k), app: { getPath: () => dir }, localError: (x) => new Error(x), openServerScope: async () => { await m.opening?.(); return m.base; }, scopeBaseFor: () => m.base,
    confirmBox: async (q) => { m.asked.push(q); await m.answer?.(); return { ok: m.ok }; }, lateSignIn: { idle: async () => {} }, logoutParked: (a) => leftLogins.end(a),
    endSession: async () => { m.closed += 1; orchestrator.me = null; store.set('token', ''); }, search: { open() {}, wipeExcept: (l) => m.wiped.push(l.map((a) => a.userId)), stop() {} },
    chats: { open: async () => {} }, googleStore: { update: async (key) => { if (m.shut) throw new Error('키체인'); m.google = [...(m.google || []), key]; } }, workspaces: { relink: async (rec) => { m.relinked = [...(m.relinked || []), rec]; if (m.noGit) throw new Error('git'); } }, resolveKeep: () => true, setScope: async () => {}, setAiStoreScope: async () => {}, soloStore: { all: () => [], setScope() {} }, scheduled: { open: async (_b, id) => { m.opened.push(id); return true; } },
    vault: { open() {}, unlocked: false }, startKeys: null, keepPurge: { purgeOnStart: async () => {} }, later() {}, accountDeletion: { peek: async () => [] }, shouldCheckOnStart: () => false, oldKeys: false,
  };
  const inside = new Proxy(env, { has: (o, k) => typeof k === 'string' && (k in o || !(k in globalThis)), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : nothing), set: (o, k, v) => { o[k] = v; return true; } });
  new Function('env', `with (env) { ${code} }`)(inside);
  /** 그 계정이 이 Mac 에 남기는 자리마다 하나씩 적어 둬요 */
  const fill = (b, id) => { for (const at of scope.accountScopeFiles(dir, b, id)) { if (at.endsWith('.json')) { mkdirSync(join(at, '..'), { recursive: true }); writeFileSync(at, '{}'); } else { mkdirSync(at, { recursive: true }); writeFileSync(join(at, 'x'), 'x'); } } };
  const filled = (b, id) => scope.accountScopeFiles(dir, b, id).filter((at) => existsSync(at)).length;
  const unsent = (b, id) => { const at = scope.accountScopeFiles(dir, b, id).find((x) => x.includes('/private/')); mkdirSync(join(at, 'files'), { recursive: true }); writeFileSync(join(at, 'files', 'list.bin'), 'x'); };
  return Object.assign(m, { data, leftLogins, h: handlers, in: handlers.in, orchestrator, keyStore, fill, filled, unsent, hasKeys: () => existsSync(join(dir, 'session-key.bin')),
    signIn: (user, tok, o) => handlers.in.startSession(tok, user, keysFor(), o), owners: () => handlers['account:owners']().map((a) => `${a.userId} ${a.email}`) });
}

test('서버를 새로 시작한 뒤 번호가 같은 새 사람이 로그인하면 옛 줄을 빼고 그 로그인을 끝내, 한 자리의 주인은 늘 하나', async () => {
  const away = row(1, { id: 'https://two.test\n1', base: 'https://two.test', serverUrl: 'https://two.test', email: 'u1@two.test' });
  const m = await mac({ rows: [row(1), row(2), away], base: NEW });
  await m.signIn({ id: 1, email: 'c@one.test', name: 'C' }, 'tok-c');
  await tick();
  assert.deepEqual(m.data.accounts.map((a) => a.email), ['u2@one.test', 'u1@two.test', 'c@one.test'], '번호만 같은 다른 서버의 계정은 그대로');
  assert.deepEqual(m.owners(), ['2 u2@one.test', '1 u1@two.test', '1 c@one.test']);
  assert.deepEqual(m.ended, [`tok-1 ${HOME}`]);
});

test('같은 로그인이 옛 기준의 줄에 있던 것이면 줄만 옮기고 로그인은 끝내지 않음', async () => {
  const m = await mac({ rows: [row(1)], token: 'tok-1', base: NEW });
  await m.signIn({ id: 1, email: 'u1@one.test', name: 'A' }, 'tok-1', { remember: false });
  await tick();
  assert.deepEqual([m.data.accounts.map((a) => a.id), m.ended, m.data.token], [[`${NEW}\n1`], [], 'tok-1']);
});

test('예전 판이 한 자리에 두 줄을 남겼으면 나중에 로그인한 쪽만 주인으로 알려 줌(만료된 줄보다 로그인한 줄)', async () => {
  const old = { ...row(1), at: Date.now(), end: '', listed: true, token: undefined };
  assert.deepEqual((await mac({ rows: [row(1), row(1, { id: `${NEW}\n1`, base: NEW, email: 'c@one.test' })] })).owners(), ['1 c@one.test']);
  assert.deepEqual((await mac({ rows: [row(1, { id: `${NEW}\n1`, base: NEW, email: 'c@one.test' })], held: [old] })).owners(), ['1 c@one.test']);
});

for (const [name, was] of [['세워 둔', { rows: [row(1), row(2)] }], ['만료된', { rows: [row(2)], held: [{ ...row(1), token: undefined, at: Date.now(), end: '', listed: true }] }]]) {
  test(`번호만 같은 다른 사람이 로그인하면 ${name} 앞사람의 예약·내 AI 기록·파일을 하나도 잇지 않음. 같은 사람이면 그대로`, async () => {
    const all = scope.accountScopeFiles('/x', HOME, 1).length;
    const m = await mac(structuredClone(was)); m.fill(HOME, 1); m.fill(HOME, 2);
    await m.signIn({ id: 1, email: 'other@one.test', name: 'O' }, 'tok-o');
    await tick();
    assert.deepEqual([m.filled(HOME, 1), m.filled(HOME, 2)], [0, all]);
    assert.deepEqual(m.ended, was.held ? [] : [`tok-1 ${HOME}`], '줄이 없어지기 전에 그 로그인도 끝냄');
    assert.deepEqual(m.owners().sort(), ['1 other@one.test', '2 u2@one.test']);
    const same = await mac(structuredClone(was)); same.fill(HOME, 1);
    await same.signIn({ id: 1, email: 'u1@one.test', name: 'A' }, 'tok-new');
    assert.equal(same.filled(HOME, 1), all);
  });
}

test('다른 사람이 로그인해 빠진 만료 계정은 지웠다고 서버에 알릴 것으로 적음. 줄로 남은 계정과 돌아온 같은 사람은 적지 않음', async () => {
  const gone = (id, listed) => ({ ...row(id), token: undefined, at: Date.now(), end: `h${id}`, listed });
  const m = await mac({ held: [gone(5, false), gone(6, true), gone(1, false)] });
  await m.signIn({ id: 1, email: 'u1@one.test', name: 'A' }, 'tok-1'); await tick();
  assert.deepEqual([m.data.held.map((x) => x.userId), (m.data.clearedEnds || []).map((x) => x.end)], [[6], ['h5']]);
});

const other = { id: 1, email: 'other@one.test', name: 'O' }, mine = { id: 1, email: 'u1@one.test', name: 'A' };
const all = scope.accountScopeFiles('/x', HOME, 1).length;

test('앞사람이 로그아웃해 줄이 없어도: 번호만 같은 다른 사람이면 남은 것을 모두 지우고, 같은 사람(이메일의 대소문자만 다름)이면 그대로', async () => {
  const first = await mac(); await first.signIn(mine, 'tok-1'); await tick();
  assert.deepEqual([Object.keys(first.data.seatOwners).length, /^[0-9a-f]{64}$/.test(Object.values(first.data.seatOwners)[0])], [1, true], '이메일을 그대로 적지 않아요');
  for (const [who, left] of [[mine, all], [{ ...mine, email: 'U1@One.test' }, all], [other, 0]]) {
    const m = await mac({ after: first }); m.fill(HOME, 1); // 줄도 만료 기록도 없는 새 실행
    await m.signIn(who, 'tok-x'); await tick();
    assert.equal(m.filled(HOME, 1), left, who.email);
    if (who === other) { const o = await mac({ after: m }); o.fill(HOME, 1); await o.signIn(other, 'tok-o'); await tick(); assert.equal(o.filled(HOME, 1), all, '새 사람이 주인이 된 뒤에는 그 사람의 것을 지우지 않아요'); }
  }
  for (const was of [{ rows: [row(1, { email: 'U1@one.test' })] }, { held: [{ ...row(1, { email: 'U1@one.test' }), token: undefined, at: Date.now(), end: '', listed: true }] }]) { const m = await mac(was); m.fill(HOME, 1); await m.signIn(mine, 'tok-1'); assert.equal(m.filled(HOME, 1), all); }
});

test('번호만 같은 다른 사람은 앞사람의 한도 기다림도 잇지 않음', async () => {
  const m = await mac({ rows: [row(1), row(2)] });
  m.waits = [1, 2].map((id) => ({ scope: 6 + id, platform: 'claude', account: scope.scopeKeyOf(HOME, id), state: 'scheduled', resetAt: Date.now() + 3600e3, n: 0 }));
  await m.signIn(other, 'tok-o'); await tick();
  assert.deepEqual(m.waits.map((w) => w.scope), [8]);
});

test('주인 표시가 없는 옛 폴더는 지우지 않고 지금 사람을 적음. 깨진 표시도 다른 사람으로 보지 않음', async () => {
  for (const broken of [null, 'x', { a: 1 }, 'mark']) {
    const m = await mac(); await m.signIn(mine, 'tok-1'); m.fill(HOME, 1); await tick();
    m.data.seatOwners = broken === 'mark' ? Object.fromEntries(Object.keys(m.data.seatOwners).map((k) => [k, 'x'])) : broken;
    const n = await mac({ after: m }); await n.signIn(other, 'tok-o'); await tick();
    assert.equal(n.filled(HOME, 1), all, String(broken));
    const back = await mac({ after: n }); await back.signIn(mine, 'tok-2'); await tick();
    assert.equal(back.filled(HOME, 1), 0, '이제 주인이 적혀 있어요');
  }
});

test('계정 목록의 줄이 있으면 표시보다 줄을 믿음: 표시가 옛 사람 것으로 남았어도 지금 사람의 것을 지우지 않고 표시를 고침', async () => {
  const stale = await mac(); await stale.signIn(other, 'tok-o'); await tick();
  const m = await mac({ rows: [row(1)], after: stale }); m.fill(HOME, 1); await m.signIn(mine, 'tok-1', { remember: false }); await tick();
  assert.equal(m.filled(HOME, 1), all);
  const next = await mac({ after: m }); await next.signIn(mine, 'tok-2'); await tick(); assert.equal(next.filled(HOME, 1), all, '줄이 없어져도');
});

const stuckAt = (dir, part) => { const at = scope.accountScopeFiles(dir, HOME, 1).find((x) => x.includes(`/${part}/`)); chmodSync(at, 0o500); return at; };
const heal = (dir) => { for (const x of readdirSync(dir, { recursive: true, withFileTypes: true })) if (x.isDirectory()) chmodSync(join(x.parentPath, x.name), 0o700); };

test('앞사람의 것을 지우지 못해도 새 사람의 자리에는 하나도 없고, 다음에는 적어 둔 그것만 지움. 새 사람이 쓴 것은 켤 때마다 그대로', async () => {
  for (const part of ['scheduled', 'private', 'search']) {
    let m = await mac({ rows: [row(1)] }); m.fill(HOME, 1); stuckAt(m.dir, part);
    try {
      await m.signIn(other, 'tok-o'); await tick();
      assert.deepEqual([m.filled(HOME, 1), m.opened, m.owners(), m.data.leftPaths.length], [0, [1], ['1 other@one.test'], 1], '앞사람의 예약·지시·파일을 읽지 않으니 바로 열어요');
      for (let i = 0; i < 2; i += 1) { m = await mac({ after: m, rows: structuredClone(m.data.accounts) }); m.fill(HOME, 1); await m.signIn(other, 'tok-o', { remember: false }); m.in.sweep(); await tick(); assert.deepEqual([m.filled(HOME, 1), m.data.leftPaths.length, m.ended], [all, 1, []], `${part} ${i}`); }
    } finally { heal(m.dir); }
    m.in.sweep(); assert.deepEqual([m.data.leftPaths, m.filled(HOME, 1), readdirSync(m.dir, { recursive: true }).filter((x) => /left-/.test(x))], [[], all, []]);
  }
});

test('떼어 내지도 못하면 로그인하지 않고(앞사람의 것이 보이지 않게) 아무것도 잃지 않으며, 되면 처음부터 다시 함', async () => {
  const m = await mac({ rows: [row(1)] }); m.fill(HOME, 1);
  const parent = join(scope.accountScopeFiles(m.dir, HOME, 1).find((x) => x.includes('/private/')), '..'); chmodSync(parent, 0o500);
  try {
    await assert.rejects(m.signIn(other, 'tok-kept', { remember: false }), (e) => e.message === ko.main.app.seatNotCleared); await tick();
    assert.deepEqual(m.ended, [], '전부터 있던 로그인은 끝내지 않아요');
    m.up = false; await assert.rejects(m.signIn(other, 'tok-off')); await tick(); assert.deepEqual(m.data.left.map((x) => x.token), ['tok-off'], '닿지 못하면 이어질 때 끝내게 적어 둬요');
    m.up = true; const write = m.leftLogins.write; m.leftLogins.write = () => { throw new Error('ENOSPC'); };
    await assert.rejects(m.signIn(other, 'tok-full')); await tick(); m.leftLogins.write = write; assert.ok(m.ended.includes(`tok-full ${HOME}`), '디스크가 가득 차 적지 못해도 서버에는 보내요');
    await assert.rejects(m.signIn(other, 'tok-o'), (e) => e.message === ko.main.app.seatNotCleared); await tick();
    assert.ok(m.ended.includes(`tok-o ${HOME}`), '방금 만든 로그인이 서버와 기기 목록에 남지 않게');
    assert.deepEqual([m.orchestrator.me, m.data.token, m.opened, m.data.accounts.map((a) => [a.email, a.token])], [null, '', [], [['u1@one.test', 'tok-1']]]);
  } finally { chmodSync(parent, 0o700); }
  const n = await mac({ after: m, rows: structuredClone(m.data.accounts) }); await n.signIn(other, 'tok-o'); await tick(); n.in.sweep();
  assert.deepEqual([n.filled(HOME, 1), n.owners(), n.data.leftPaths], [0, ['1 other@one.test'], []]);
});

test('세워 둔 계정으로 바꾸다 거절되면(주인을 적지 못함) 전부터 쓰던 그 로그인은 끝내지 않아, 다시 고르면 이어짐. 방금 만든 로그인만 끝냄', async () => {
  for (const [rows, base] of [[[row(1), row(2)], HOME], [[row(1), row(2)], NEW]]) { // NEW: 같은 주소에서 서버 번호가 바뀌어 줄의 이름이 달라요
    const m = await mac({ rows, base });
    Object.defineProperty(m.data, 'seatOwners', { configurable: true, enumerable: true, get: () => undefined, set() { throw new Error('ENOSPC'); } });
    await assert.rejects(m.signIn(mine, 'tok-1'), /ENOSPC/); await tick();
    assert.deepEqual([m.ended, m.data.left, m.data.accounts.map((a) => a.token)], [[], [], ['tok-1', 'tok-2']], base);
    await assert.rejects(m.signIn(mine, 'tok-new'), /ENOSPC/); await tick(); assert.deepEqual(m.ended, [`tok-new ${HOME}`], base);
    Object.defineProperty(m.data, 'seatOwners', { configurable: true, enumerable: true, writable: true, value: {} });
    await m.signIn(mine, 'tok-1'); await tick(); assert.deepEqual([m.orchestrator.me.id, m.data.token, m.ended.length], [1, 'tok-1', 1], base);
  }
});

test('디스크가 가득 차도 이미 적힌 로그인은 이어 가고, 새 로그인은 적지 못하면 들어가지 않음. 계정을 지울 때 설정에서 지운 것이 적히지 않았으면 끝난 것으로 보지 않음', async () => {
  const m = await mac({ rows: [row(1)], token: 'tok-1' }); await m.signIn(mine, 'tok-1', { remember: false }); m.full = true; m.data.seatOwners = {}; // 주인 표시를 적기 전 판에서 올라온 Mac
  await m.signIn(mine, 'tok-1', { remember: false }); await tick();
  assert.deepEqual([m.orchestrator.me.id, m.data.token], [1, 'tok-1']);
  await assert.rejects(m.signIn(mine, 'tok-new'), { code: 'ENOSPC' }); assert.deepEqual([m.data.token, m.data.accounts[0].token], ['tok-1', 'tok-1']);
  await assert.rejects(m.in.wipeAccountDisk(HOME, 1), { code: 'deletion_cleanup' }); assert.equal(Object.keys(m.data.seatOwners).length, 1);
  m.full = false; await m.in.wipeAccountDisk(HOME, 1); assert.deepEqual([m.data.seatOwners, m.data.accounts], [{}, []]);
});

test('적어 둔 경로가 상해도 떼어 낸 것 밖은 지우지 않음', async () => {
  const m = await mac(); m.fill(HOME, 1); writeFileSync(join(m.dir, 'config.json'), '{}'); mkdirSync(join(m.dir, 'chats', 'left-1-1'), { recursive: true });
  m.data.leftPaths = ['..', '.', '', 'chats', 'config.json', '/tmp/left-1-x', '../left-1-x', 'chats/left-1-1/../../private', 'chats/left-1-1/../..', null, { a: 1 }, 'chats/left-1-1'];
  m.in.sweep(); assert.deepEqual([m.filled(HOME, 1), existsSync(join(m.dir, 'config.json')), existsSync(join(m.dir, 'chats', 'left-1-1')), m.data.leftPaths], [all, true, false, []]);
});

test('에이전트와 나눈 대화 기록도 떼어 내고, 닫힌 키체인의 Google 연결은 열리면 읽기 전에 지우게 적어 둠', async () => {
  const m = await mac({ rows: [row(1)] }); m.fill(HOME, 1); m.shut = true;
  const solo = scope.accountScopeFiles(m.dir, HOME, 1).find((x) => x.endsWith('.json')); writeFileSync(solo, JSON.stringify({ sessions: { a: { ai: 'cursor', sessionId: 's1' } } }));
  mkdirSync(join(m.dir, 'agent-chats')); for (const n of ['cursor-s1', 'cursor-s2']) writeFileSync(join(m.dir, 'agent-chats', n), 'x');
  await m.signIn(other, 'tok-o'); await tick();
  assert.deepEqual([readdirSync(join(m.dir, 'agent-chats')), m.data.googleGone], [['cursor-s2'], [scope.googleKeyOf(HOME, 1)]]);
});

test('계정을 삭제하면 주인 표시도 지우고, 다 지우지 못했으면 남겨 둠', async () => {
  const m = await mac(); await m.signIn(mine, 'tok-1'); m.fill(HOME, 1); await tick();
  const marks = () => Object.keys(m.data.seatOwners).length;
  const stuck = scope.accountScopeFiles(m.dir, HOME, 1).find((x) => x.includes('/chats/'));
  chmodSync(stuck, 0o500);
  try { await assert.rejects(m.in.wipeAccountDisk(HOME, 1)); assert.equal(marks(), 1); } finally { chmodSync(stuck, 0o700); }
  await m.in.wipeAccountDisk(HOME, 1);
  assert.equal(marks(), 0);
});

test('계정을 삭제할 때 지우지 못한 대화 기록은 다시 확인하면 찾아 지우고, 다른 계정에도 있는 기록은 남김', async () => {
  const m = await mac(); m.fill(HOME, 1);
  const list = (id) => scope.accountScopeFiles(m.dir, HOME, id).find((x) => x.endsWith('.json')), chats = join(m.dir, 'agent-chats');
  const write = (id, ...sids) => { mkdirSync(join(list(id), '..'), { recursive: true }); writeFileSync(list(id), JSON.stringify({ sessions: Object.fromEntries(sids.map((sessionId) => [`solo:cursor:${sessionId}`, { ai: 'cursor', sessionId }])) })); };
  write(1, 's1', 's2'); write(2, 's2');
  mkdirSync(chats); for (const n of ['cursor-s1', 'cursor-s2']) writeFileSync(join(chats, n), 'x');
  chmodSync(chats, 0o500);
  try { await assert.rejects(m.in.wipeAccountDisk(HOME, 1), { code: 'deletion_cleanup' }); } finally { chmodSync(chats, 0o700); }
  assert.deepEqual([existsSync(list(1)), readdirSync(chats)], [false, ['cursor-s1', 'cursor-s2']]);
  await m.in.wipeAccountDisk(HOME, 1);
  assert.deepEqual([readdirSync(chats), m.filled(HOME, 1), existsSync(list(2))], [['cursor-s2'], 0, true]);
});

test('계정을 삭제할 때 다른 계정의 목록을 읽지 못해 모르는 기록만 남았으면 이름을 적어 두고 끝냄. 지우지 못한 것도 있으면 다시 확인하게 남김', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-place-')), folder = join(dir, 'agent-chats'), records = new AgentChats(folder);
  const m = await mac({ dir, chats: records }); await m.signIn(mine, 'tok-1'); m.fill(HOME, 1); await tick();
  const list = (id) => scope.accountScopeFiles(m.dir, HOME, id).find((x) => x.endsWith('.json')), solo = join(list(1), '..');
  const kept = () => readdirSync(solo).filter((x) => x.includes('.kept-')).flatMap((x) => Object.values(JSON.parse(readFileSync(join(solo, x), 'utf8')).sessions).map((s) => s.sessionId)).sort();
  const say = (sid, at) => records.append(`cursor:${sid}`, { type: 'me', text: 'x', at: new Date(at).toISOString() });
  const here = () => ['s1', 's2'].filter((sid) => records.has(`cursor:${sid}`));
  mkdirSync(solo, { recursive: true });
  writeFileSync(list(1), JSON.stringify({ sessions: Object.fromEntries(['s1', 's2'].map((sessionId) => [`solo:cursor:${sessionId}`, { ai: 'cursor', sessionId }])) }));
  const at = new Date(Date.now() - 30e3);
  symlinkSync(list(2), list(2)); lutimesSync(list(2), at, at); // 읽을 길이 없는 다른 계정의 목록
  say('s1', Date.now() - 60e3); // 그 목록에 있을 수도 있음
  say('s2', Date.now()); // 그 목록을 적은 뒤에 시작해 내 것
  chmodSync(folder, 0o500);
  try { await assert.rejects(m.in.wipeAccountDisk(HOME, 1), { code: 'deletion_cleanup' }); } finally { chmodSync(folder, 0o700); }
  assert.deepEqual([here(), kept(), Object.keys(m.data.seatOwners).length], [['s1', 's2'], ['s1', 's2'], 1]);
  for (let i = 0; i < 2; i += 1) {
    await m.in.wipeAccountDisk(HOME, 1); // 지울 수 있는 것은 지우고, 모르는 것만 남아 끝남
    assert.deepEqual([here(), kept(), Object.keys(m.data.seatOwners)], [['s1'], ['s1'], []]);
  }
  rmSync(list(2)); // 그 목록이 없어지면 적어 둔 이름으로 찾아 지움
  await m.in.wipeAccountDisk(HOME, 1);
  assert.deepEqual([here(), kept()], [[], []]);
});

test('작업 공간: 번호만 같은 다른 사람은 앞사람이 정한 폴더와 기록을 잇지 않고, 작업 폴더와 사람이 둔 파일은 옮긴 자리에 그대로 남음', async () => {
  const { Workspaces, workspaceDir } = await import('../electron/workspace.mjs');
  const { WorkspaceMemory } = await import('../electron/workspaceMemory.mjs');
  const m = await mac({ rows: [row(1)] }), root = join(m.dir, 'workspaces');
  const at = (room, id = 1) => workspaceDir(root, HOME, id, room);
  const mineDir = mkdtempSync(join(tmpdir(), 'ohabout-real-')); writeFileSync(join(mineDir, 'a.txt'), '사용자 파일');
  const tree = (room) => ({ mode: 'worktree', top: mineDir, common: join(mineDir, '.git'), gitdir: join(mineDir, '.git', 'worktrees', 'repo'), dir: join(at(room), 'repo'), branch: `ohabout/r${room}-x`, cwd: join(at(room), 'repo') });
  const put = (room, rec, files, id) => { const d = at(room, id); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'workspace.json'), JSON.stringify({ roomId: room, folder: mineDir, cwd: mineDir, mode: 'direct', sessions: {}, ...rec })); for (const f of files) writeFileSync(join(d, f), f); };
  put(3, {}, ['journal.bin', 'journal.bin.tmp', 'workspace.json.0a1b2c3d.tmp', '.WORK.md.0a1b2c3d.tmp']); put(4, tree(4), ['WORK.md', '메모.txt', 'WORK.md.bak', 'NOTES.md']); put(3, {}, [], 2);
  mkdirSync(join(at(4), 'repo')); writeFileSync(join(at(4), 'repo', 'b.txt'), '커밋하지 않은 일'); symlinkSync(mineDir, join(at(4), '바로가기'));
  const memory = new WorkspaceMemory({ gitRun: async () => '' }); await memory.prepare({ ...JSON.parse(readFileSync(join(at(4), 'workspace.json'), 'utf8')), home: at(4) }, 'claude'); assert.ok(existsSync(join(at(4), 'CLAUDE.md')), '앱이 만든 진입 파일');
  m.noGit = true; // 원래 저장소에 알리지 못해도 로그인은 됨
  const ws = new Workspaces({ root: () => root, server: () => HOME, userId: () => 1 });
  assert.deepEqual(ws.rooms(), [3, 4]);
  await m.signIn(other, 'tok-o'); await tick();
  assert.deepEqual([ws.read(3).state, ws.read(4).state, ws.leftovers(), ws.roomDirs()], ['none', 'none', [], []], '새로 열 수 있고, 남은 폴더로도 보이지 않아요');
  assert.equal(readFileSync(join(mineDir, 'a.txt'), 'utf8'), '사용자 파일');
  const kept = readdirSync(join(at(4), '..')); assert.match(kept.join(), /^left-\d+-room-4$/, '작업 폴더가 없던 방은 폴더째 없어져요');
  assert.deepEqual(readdirSync(join(at(4), '..', kept[0])).sort(), ['NOTES.md', 'WORK.md.bak', 'repo', '메모.txt', '바로가기'].sort());
  assert.deepEqual(m.relinked, [{ dir: join(at(4), '..', kept[0], 'repo'), top: mineDir, common: join(mineDir, '.git'), from: join(at(4), 'repo') }]);
  assert.ok(existsSync(join(at(3, 2), 'workspace.json')), '다른 계정의 작업 공간은 그대로');
  const rec = await ws.open(3, { folder: mineDir, platform: 'claude' });
  assert.deepEqual([rec.mode, rec.sessions], ['direct', {}]);
  const n = await mac({ after: m, rows: structuredClone(m.data.accounts) }); await n.signIn(other, 'tok-o', { remember: false }); n.in.sweep(); await tick();
  assert.deepEqual([ws.rooms(), readdirSync(join(at(4), '..')).length], [[3], 2], '새 사람이 연 작업 공간은 다음에 켜도 옮기지 않아요');
  n.noGit = true; await n.in.relink(); assert.deepEqual(n.relinked, m.relinked, '알리지 못했으면 다음에 켤 때 다시 알려요');
  const again = await mac({ after: n }); await again.in.relink(); await again.in.relink(); assert.deepEqual(again.relinked, m.relinked, '한 번 알렸으면 다시 하지 않아요');
  const last = await mac({ after: again }); await last.in.relink(); assert.equal(last.relinked, undefined);
});

test('작업 공간을 옮기는 사이 어디에서 꺼져도, 옮긴 작업 폴더는 다음에 켤 때 모두 원래 저장소에 알림', async () => {
  const { workspaceDir } = await import('../electron/workspace.mjs');
  for (let stop = 1; stop < 5; stop += 1) {
    const dir = mkdtempSync(join(tmpdir(), 'ohabout-trees-')), at = (room) => workspaceDir(join(dir, 'workspaces'), HOME, 1, room);
    for (const room of [4, 5]) { mkdirSync(join(at(room), 'repo'), { recursive: true }); writeFileSync(join(at(room), 'workspace.json'), JSON.stringify({ roomId: room, folder: '/src', cwd: join(at(room), 'repo'), dir: join(at(room), 'repo'), mode: 'worktree', top: '/src', common: '/src/.git', branch: `ohabout/r${room}-x`, sessions: {} })); }
    // 꺼짐: 설정을 stop 번째로 적는 때부터 디스크에 남지 않아요
    const disk = {}, live = {}; let n = 0;
    const off = { get: (k) => live[k], set(k, v) { n += 1; if (n >= stop) throw new Error('꺼짐'); live[k] = v; disk[k] = structuredClone(v); } };
    try { seatOwners(off, dir).setAside(HOME, 1); } catch { /* 꺼짐 */ }
    const seats = seatOwners({ get: (k) => disk[k], set: (k, v) => { disk[k] = v; }, setNow: (k, v) => { disk[k] = v; } }, dir), told = [];
    await seats.relink(async (rec) => { told.push(rec.dir); }); seats.setAside(HOME, 1, [], Date.now() + 5); await seats.relink(async (rec) => { told.push(rec.dir); });
    assert.deepEqual([told.length, told.every((x) => existsSync(x)), disk.leftTrees], [2, true, []], `${stop}`);
  }
});

test('적어 둔 작업 폴더: 상한 것과 없어진 것은 알리지 않고 빼고, 알리지 못한 것만 남김', async () => {
  const m = await mac(), dir = (n) => join(m.dir, 'workspaces', 'left-1-room-' + n, 'repo');
  for (const n of [1, 2, 3]) mkdirSync(dir(n), { recursive: true });
  const tree = (n, own) => ({ dir: dir(n), top: '/src', common: '/src/.git', ...own });
  m.data.leftTrees = [null, 'x', {}, tree(1, { dir: m.dir }), tree(1, { dir: '/tmp/left-1-room-1/repo' }), tree(3, { top: 3 }), tree(9), tree(1), tree(2)];
  const seats = seatOwners({ get: (k) => m.data[k], set: (k, v) => { m.data[k] = v; }, setNow: (k, v) => { m.data[k] = v; } }, m.dir), told = [];
  const failed = await seats.relink(async (rec) => { told.push(rec.dir); if (rec.dir === dir(1)) throw new Error('git'); });
  assert.deepEqual([told, failed.map((e) => e.message), m.data.leftTrees], [[dir(1), dir(2)], ['git'], [tree(1)]]);
});

/** 원래 저장소와 떼어 낸 작업 폴더를 손으로 만듦(git 없이). 관리 폴더 repo 는 옛 자리를 가리켜요. git: 부른 것을 적고, worktree add 는 git 처럼 폴더와 관리 폴더를 만듦 */
async function treePair() {
  const { Workspaces, workspaceDir } = await import('../electron/workspace.mjs');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-relink-'))), top = join(dir, 'src'), common = join(top, '.git'), root = join(dir, 'workspaces');
  const from = join(workspaceDir(root, HOME, 1, 4), 'repo'), left = join(from, '..', '..', 'left-1-room-4', 'repo'), admin = join(common, 'worktrees', 'repo');
  mkdirSync(admin, { recursive: true }); mkdirSync(left, { recursive: true });
  writeFileSync(join(left, '.git'), `gitdir: ${admin}\n`); writeFileSync(join(admin, 'gitdir'), `${join(from, '.git')}\n`); writeFileSync(join(left, 'b.txt'), '커밋하지 않은 일');
  const x = { dir, top, common, root, from, left, admin, ran: [], tree: { dir: left, top, common }, at: () => readFileSync(join(admin, 'gitdir'), 'utf8').trim() };
  x.data = { leftTrees: [x.tree] }; x.seats = seatOwners({ get: (k) => x.data[k], set: (k, v) => { x.data[k] = v; }, setNow: (k, v) => { x.data[k] = v; } }, dir);
  x.relink = () => x.seats.relink((rec) => x.ws.relink(rec));
  const gitRun = async (args, o) => {
    if (args.includes('--list')) return '';
    if (args.includes('--show-toplevel')) return top; if (args.includes('--git-common-dir')) return '.git'; if (args.includes('show-ref')) throw new Error('없음'); if (args.includes('rev-parse')) return 'a'.repeat(40);
    x.ran.push([args, o.cwd, o.sandbox, o.env.GIT_CONFIG_COUNT > 0]); await x.slow?.(args);
    const to = args.at(-1);
    if (args.includes('repair')) writeFileSync(join(admin, 'gitdir'), `${join(to, '.git')}\n`);
    if (args.includes('add')) { const at = args[args.indexOf('--') + 1], made = existsSync(admin) ? `${admin}1` : admin; mkdirSync(at); mkdirSync(made); writeFileSync(join(at, '.git'), `gitdir: ${made}\n`); writeFileSync(join(made, 'gitdir'), `${join(at, '.git')}\n`); }
    return '';
  };
  x.ws = new Workspaces({ root: () => root, server: () => HOME, userId: () => 1, gitRun, beforeOpen: () => x.opening?.() });
  x.did = () => x.ran.map(([args]) => args.find((a) => ['repair', 'add', 'remove', 'prune'].includes(a))).filter(Boolean);
  return x;
}

test('옮긴 작업 폴더는 원래 저장소의 보호된 통로로 git worktree repair 를 부름', async () => {
  const x = await treePair();
  assert.deepEqual([await x.relink(), x.ran, x.data.leftTrees], [[], [[['--git-dir', x.common, 'worktree', 'repair', x.left], x.top, true, true]], []]);
});

test('늦게 알릴 때 그 연결이 이미 새 사람의 작업 폴더나 다른 곳의 것이면 부르지 않고 줄만 뺌. 앞사람의 폴더는 그대로이고, 저장소가 없으면 다음에 다시', async () => {
  const cases = {
    '새 사람이 같은 자리에 열었음': (x) => mkdirSync(x.from, { recursive: true }),
    '다른 폴더의 연결': (x) => writeFileSync(join(x.admin, 'gitdir'), join(x.dir, 'elsewhere', '.git')),
    '이미 알렸음': (x) => writeFileSync(join(x.admin, 'gitdir'), join(x.left, '.git')),
    '연결이 지워짐': (x) => rmSync(x.admin, { recursive: true }),
    '작업 폴더의 연결 글이 저장소 밖을 가리킴': (x) => { const out = join(x.dir, 'out'); mkdirSync(out); writeFileSync(join(out, 'gitdir'), join(x.from, '.git')); writeFileSync(join(x.left, '.git'), `gitdir: ${out}`); },
    '작업 폴더의 연결 글이 없음': (x) => rmSync(join(x.left, '.git')),
  };
  for (const [name, change] of Object.entries(cases)) {
    const x = await treePair(); change(x);
    assert.deepEqual([await x.relink(), x.ran, x.data.leftTrees, readFileSync(join(x.left, 'b.txt'), 'utf8')], [[], [], [], '커밋하지 않은 일'], name);
  }
  const x = await treePair(); renameSync(x.common, `${x.common}-빼 둠`);
  assert.deepEqual([(await x.relink()).map((e) => e.code), x.data.leftTrees], [['no_repo'], [x.tree]]);
  renameSync(`${x.common}-빼 둠`, x.common); await x.relink(); assert.deepEqual([x.did(), x.data.leftTrees], [['repair'], []]);
});

test('작업 공간을 열기 전에 앞사람의 것을 먼저 알리고, 같은 저장소의 알리기와 열기는 겹치지 않음', async () => {
  const x = await treePair(); x.opening = () => x.relink();
  const rec = await x.ws.open(4, { folder: x.top, platform: 'claude' });
  assert.deepEqual([x.did(), x.at(), rec.gitdir, rec.dir], [['repair', 'add'], join(x.left, '.git'), `${x.admin}1`, x.from]);

  for (const first of ['repair', 'add']) { // 먼저 부른 것이 끝날 때까지 다른 것은 보지도 부르지도 않아요
    const y = await treePair(); let go; const gate = new Promise((r) => { go = r; });
    y.slow = async (args) => { if (args.includes(first)) await gate; };
    if (first === 'add') rmSync(y.admin, { recursive: true }); // 지난번에 열다 연결이 지워져, 새 작업 폴더가 같은 이름을 받아요
    const start = { repair: () => y.relink(), add: () => y.ws.open(4, { folder: y.top }) };
    const a = start[first](); await tick(); await tick(); const b = start[first === 'repair' ? 'add' : 'repair'](); await tick(); await tick();
    assert.deepEqual(y.did(), [first]); go(); await Promise.all([a, b]);
    assert.deepEqual([y.did(), y.at(), y.data.leftTrees], first === 'repair' ? [['repair', 'add'], join(y.left, '.git'), []] : [['add'], join(y.from, '.git'), []], '새 사람의 연결을 가로채지 않아요');
  }

  const z = await treePair(); rmSync(z.admin, { recursive: true }); z.slow = async (args) => { if (args.includes('add')) throw new Error('못 만듦'); }; // 열다 실패해도 다음 차례가 막히지 않아요
  await assert.rejects(z.ws.open(4, { folder: z.top }), /못 만듦/); z.slow = null; assert.equal((await z.ws.open(4, { folder: z.top })).mode, 'worktree');
});

test('[로그아웃]이 열쇠 파일을 읽는 사이 이어졌거나 이어 가기가 둘 겹쳐도, 로그아웃한 뒤 다시 들어가 있지 않음', async () => {
  const keys = keysFor(), user = { id: 1, email: 'u1@one.test', name: 'A' };
  const start = async () => { const m = await mac({ rows: [row(1)], token: 'tok-1' }); await m.keyStore.save({ serverUrl: HOME, userId: 1, ...keys, privateKey: Buffer.from(keys.privateKey), signKey: Buffer.from(keys.signKey) }); m.live.set('tok-1', { user, keys }); return m; };
  const m = await start(); // 파일을 읽는 사이 이어짐
  const owner = m.keyStore.owner.bind(m.keyStore); let slow = true;
  m.keyStore.owner = async () => { if (slow) { slow = false; await m.h['auth:restore']({ sender: {} }); } return owner(); };
  assert.equal(await m.h['auth:forget'](), true);
  assert.deepEqual([slow, m.closed, m.orchestrator.me, m.data.token], [false, 1, null, '']);
  const two = await start(); // 이어 가기 둘이 겹침: 뒤의 것이 세션을 또 열지 않음
  let opens = 0; two.opening = async () => { opens += 1; await tick(); };
  const both = await Promise.all([two.h['auth:restore']({ sender: {} }), two.h['auth:restore']({ sender: {} })]);
  assert.deepEqual([both.map((r) => [r.status, r.user?.id]), opens], [[['ok', 1], ['ok', 1]], 1]);
});

test('계정 빼기는 한 번 물음: 취소하면 그대로, 남은 글·파일이 있을 때만 그것도 지워진다고 말함', async () => {
  const heldRow = { ...row(3), token: undefined, at: Date.now(), end: '', listed: true };
  const m = await mac({ rows: [row(1), row(2)], held: [heldRow] });
  m.unsent(HOME, 2);
  m.ok = false;
  const ask = async (id, opts) => { m.asked.length = 0; const r = await m.h['account:remove'](id, opts); return [r, m.asked.map((q) => q.message)]; };
  const short = (n) => ko.auth.saved.removeAsk.replace('{name}', `이름${n}`), long = (n) => ko.auth.saved.removeAskUnsent.replace('{name}', `이름${n}`);
  assert.deepEqual(await ask(row(1).id), [false, [short(1)]]);
  assert.deepEqual(await ask(row(1).id, { drafts: true }), [false, [long(1)]], '화면에 쓰던 글이 있음');
  assert.deepEqual(await ask(row(2).id), [false, [long(2)]], '붙여 둔 파일이 있음');
  assert.deepEqual(await ask(heldRow.id), [false, [short(3)]], '만료된 줄도');
  assert.deepEqual([m.data.accounts.length, m.data.held.length, m.ended, plog.hasUnsent(HOME, 2)], [2, 1, [], true], '취소하면 아무것도 지우지 않아요');
  assert.deepEqual([m.asked[0].approve, m.asked[0].danger], [ko.auth.saved.remove, true]);
  m.ok = true;
  assert.deepEqual([(await ask(row(2).id))[0], (await ask(heldRow.id))[0]], [true, true]);
  assert.deepEqual([m.data.accounts.map((a) => a.userId), m.data.held, m.ended, plog.hasUnsent(HOME, 2)], [[1], [], [`tok-2 ${HOME}`], false]);
  assert.deepEqual(await ask('없는 줄'), [false, []]);
});

test('서버에 닿지 못한 화면의 [로그아웃]: 한 번 묻고, 이 Mac 에서는 바로 끝나고, 서버의 로그인은 이어지면 끝냄', async () => {
  const m = await mac({ rows: [row(1), row(2)], token: 'tok-1' });
  await m.keyStore.save({ serverUrl: HOME, userId: 1, ...keysFor() });
  m.unsent(HOME, 1); m.up = false; m.ok = false;
  assert.equal(await m.h['auth:forget'](), false);
  assert.deepEqual([m.asked.length, m.data.token, m.data.accounts.length, m.hasKeys()], [1, 'tok-1', 2, true], '취소하면 그대로');
  m.ok = true; m.wrote.length = 0;
  assert.equal(await m.h['auth:forget'](), true);
  await tick();
  assert.deepEqual([m.data.token, m.data.accounts.map((a) => a.userId), m.hasKeys(), plog.hasUnsent(HOME, 1)], ['', [2], false, false]);
  assert.ok(m.wrote.indexOf('left') >= 0 && m.wrote.indexOf('left') < m.wrote.indexOf('token'), '지우기 전에 적어, 사이에 꺼져도 서버의 로그인을 끝내요');
  assert.deepEqual([m.data.left, m.ended, m.wiped.at(-1)], [[{ serverUrl: HOME, token: 'tok-1' }], [], [2]], '다른 계정의 색인은 그대로');
  assert.ok(m.events.includes('accounts:changed'), '쓰던 글도 화면이 지우게');
});

test('풀지 못한 로그인도 열쇠 파일의 주인을 보고 그 줄까지 로그아웃함', async () => {
  const m = await mac({ rows: [row(1, { token: `${SEALED}1` }), row(2)], token: SEALED });
  await m.keyStore.save({ serverUrl: HOME, userId: 1, ...keysFor() });
  await m.h['auth:forget']();
  assert.deepEqual([m.data.token, m.data.accounts.map((a) => a.userId), m.ended], ['', [2], []]);
  assert.deepEqual(m.data.left.map((x) => x.token).sort(), [SEALED, `${SEALED}1`].sort(), '풀리면 끝내요');
});

test('이어 가기를 묻는 사이 로그아웃하면 늦게 온 답으로 다시 들어가지 않고, 이미 이어졌으면 보통 로그아웃으로 끝냄', async () => {
  const keys = keysFor(), user = { id: 1, email: 'u1@one.test', name: 'A' };
  const start = async () => { const m = await mac({ rows: [row(1)], token: 'tok-1' }); await m.keyStore.save({ serverUrl: HOME, userId: 1, ...keys, privateKey: Buffer.from(keys.privateKey), signKey: Buffer.from(keys.signKey) }); m.live.set('tok-1', { user, keys }); return m; };
  const plain = await start();
  assert.deepEqual([(await plain.h['auth:restore']({ sender: {} })).status, plain.orchestrator.me?.id], ['ok', 1]);
  const m = await start();
  let go; m.hold = new Promise((done) => { go = done; });
  const late = m.h['auth:restore']({ sender: {} });
  await tick();
  assert.equal(await m.h['auth:forget'](), true);
  go(); m.hold = null;
  assert.deepEqual([await late, m.orchestrator.me, m.data.token, m.data.accounts], [{ status: 'left' }, null, '', []]);
  assert.deepEqual(m.ended, [`tok-1 ${HOME}`], '이어져 있으면 서버의 로그인도 바로 끝냄');
  const half = await start(); // 답은 왔고 세션을 여는 중
  let open; half.opening = () => new Promise((done) => { open = done; });
  const opened = half.h['auth:restore']({ sender: {} });
  while (!open) await tick();
  const out = half.h['auth:forget'](); await tick(); open(); await opened;
  assert.deepEqual([await out, half.closed, half.orchestrator.me, half.data.token], [true, 1, null, ''], '다 열린 뒤에 끝내, 로그인이 남지 않아요');
  const on = await start(); // 확인 창이 떠 있는 동안 이어짐
  on.answer = () => on.h['auth:restore']({ sender: {} });
  assert.deepEqual([await on.h['auth:forget'](), on.closed, on.orchestrator.me], [true, 1, null]);
});

test('로그인이 만료됐거나 다른 계정이 삭제된 것을 알면 화면에 알려, 줄의 표시와 쓰던 글을 바로 맞춤', async () => {
  const m = await mac({ rows: [row(1), row(2)] });
  m.in.endAccount(row(1).id, 'expired');
  assert.deepEqual(m.events, ['accounts:changed']);
  m.events.length = 0;
  await m.in.wipeAccountDisk(HOME, 2);
  assert.deepEqual([m.events, m.data.accounts], [['accounts:changed'], []]);
});

test('화면: 닿지 못한 화면의 [로그아웃]은 취소하면 그대로 있고, 로그아웃했으면 그 계정의 글을 지운 뒤 로그인 화면으로', async () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const from = app.indexOf('const signOutStored = '), body = app.slice(from, app.indexOf('\n  };', from) + 5);
  const press = async (answer) => { const log = []; const env = { window: { room: { forgetLogin: async () => answer } }, clearSessionKeys: () => log.push('지움'), dropStrayDrafts: async () => log.push('글') }; await new Function(...Object.keys(env), `${body}; return signOutStored;`)(...Object.values(env))(() => log.push('화면')); return log; };
  assert.deepEqual([await press(false), await press(true)], [[], ['지움', '글', '화면']]);
  assert.match(fold(app), /<ConnectScreen [^>]*onRetry=\{tryRestore\} onSignOut=\{\(\) => signOutStored\(/);
  assert.match(app, /onSignOut=\{boot === 'offline' \? \(\) => signOutStored\(leave\) : null\}/);
  assert.match(app, /if \(r\.status === 'left'\) return setBoot\('ready'\);/, '시작 화면에 멈추지 않게');
});
