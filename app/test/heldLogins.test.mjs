// 로그인이 만료된 계정의 줄과 쓰던 글을 지키기(electron/heldLogins.mjs). main.mjs 는 그대로 읽어 올 수 없어 그 함수들의 글만 꺼내 진짜 모듈과 함께 돌려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SEALED_HEAD } from '../electron/configSecrets.mjs';
import * as H from '../electron/heldLogins.mjs';
import { lateLogin, savedAccounts } from '../electron/savedAccounts.mjs';
import { claimDrafts, dropDraftsOf } from '../src/lib/draftKey.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const main = read('../electron/main.mjs');
const cut = (a, b) => { const i = main.indexOf(a); assert.ok(i > 0, a); const j = main.indexOf(b, i); assert.ok(j > i, b); return main.slice(i, j); };
const code = cut('const held = heldLogins(store);', '// 목록에서 뺄 계정이 저장된 지금 로그인의');
const S = 'https://s.test';
const sha = (t) => createHash('sha256').update(t).digest('hex');
const acc = (n, own = {}) => ({ id: `${S}\n${n}`, base: S, serverUrl: S, userId: n, email: `u${n}@s.test`, name: `이름${n}`, title: '', tone: n, token: `tok-${n}`, keep: true, ...own });
const storeOf = (data) => ({ data, get: (k) => data[k], raw: (k) => data[k], set: (k, v) => { data[k] = v; }, setNow: (k, v) => { data[k] = v; } });

/** accounts 를 로그인해 둔 Mac. me: 지금 쓰는 사람(번호), ends: 서버가 아는 까닭({ 토큰: 까닭 }) */
function mac({ accounts = [acc(1), acc(2)], me = 1, ends = {}, reach = async () => {} } = {}) {
  const store = storeOf({ accounts, token: me ? `tok-${me}` : '' });
  const did = { unsent: [], keys: [], sent: [], posts: [], login: 0 };
  const orchestrator = { me: me ? { id: me } : null };
  const saved = savedAccounts(store);
  const env = {
    ...H, store, accounts: saved, accountList: saved.list, orchestrator, lateSignIn: lateLogin({ waiting: () => false, resume() {} }),
    accountKeys: (id) => ({ clear: () => did.keys.push(id) }), keyStore: { clear: () => { did.login += 1; } }, conn: { configure() {} },
    activeAccountId: () => (orchestrator.me ? `${S}\n${orchestrator.me.id}` : null), sameServer: () => true, dropUnsent: (_base, id) => { did.unsent.push(id); did.files?.delete(id); }, hasUnsent: (_base, id) => !!did.files?.has(id), send: (k) => did.sent.push(k), appLog: { warn() {} },
    Connection: class { configure(o) { this.o = o; } async api(...call) { did.posts.push([this.o, ...call]); await reach(); return { reasons: Object.fromEntries(Object.entries(ends).map(([t, r]) => [sha(t), r])) }; } },
  };
  const fns = new Function(...Object.keys(env), `${code}\nreturn { held, cleared, endAccount, endStoredLogin, forgetAccount, dropAccount, checkEnds };`)(...Object.values(env));
  return { ...fns, did, store, orchestrator, saved, lateSignIn: env.lateSignIn, ids: () => [saved.list().map((a) => a.userId), fns.held.list().map((a) => a.userId)] };
}

test('만료와 비밀번호 바꿈은 주인만 적어 남기고, 로그아웃·내보냄·사용 중지·삭제는 줄과 파일까지 지움', () => {
  for (const reason of ['expired', 'password_changed', 'password_recovered', 'password_reset', undefined, '모르는 까닭']) {
    const m = mac(); m.endAccount(acc(1).id, reason);
    assert.deepEqual([m.ids(), m.did.unsent, m.did.keys], [[[2], [1]], [], [acc(1).id]], reason);
  }
  for (const reason of ['logout', 'device_removed', 'disabled', 'account_deleted']) {
    const m = mac(); m.endAccount(acc(1).id, reason);
    assert.deepEqual([m.ids(), m.did.unsent, m.did.sent], [[[2], []], [1], ['accounts:changed']], reason);
  }
});

test('남긴 것에는 토큰도 열쇠도 없고, 토큰의 해시와 누구인지만 있음', () => {
  const m = mac(); m.endAccount(acc(1).id, 'expired');
  const [{ at, ...row }] = m.store.data.held;
  assert.ok(Date.now() - at < 5000);
  const { token, ...rest } = acc(1);
  assert.deepEqual(row, { ...rest, end: sha(token), listed: true });
  assert.equal(H.endOf('ss1:잠긴 값'), '', '풀지 못한 값은 토큰이 아님');
});

test('계정이 하나뿐이면 목록에 줄을 만들지 않고, 만료된 줄이라도 다른 계정이 있으면 만듦', () => {
  const one = mac({ accounts: [acc(1)] }); one.endAccount(acc(1).id, 'expired');
  assert.equal(one.held.list()[0].listed, false);
  const two = mac(); two.endAccount(acc(2).id, 'expired'); two.endAccount(acc(1).id, 'expired');
  assert.deepEqual(two.held.list().map((x) => [x.userId, x.listed]), [[2, true], [1, true]]);
});

test('다시 로그인하면 그 사람의 줄은 빠지고, 목록에 없던 다른 사람의 것만 함께 빠짐', () => {
  const store = storeOf({}); const held = H.heldLogins(store);
  held.put(acc(1), true); held.put(acc(2), false); held.put(acc(3), true);
  held.signedIn({ id: '서버 번호를 안 뒤의 새 자리', serverUrl: S, userId: 1 });
  assert.deepEqual(held.list().map((x) => x.userId), [3]);
});

test('켤 때 끝난 것을 안 로그인: 그 토큰의 계정을 까닭대로 처리하고 토큰과 열쇠를 지움', () => {
  const m = mac({ me: null }); m.store.data.token = 'tok-2'; m.endStoredLogin('expired');
  assert.deepEqual([m.ids(), m.store.data.token, m.did.login], [[[1], [2]], '', 1]);
  const gone = mac({ me: null }); gone.store.data.token = 'tok-2'; gone.endStoredLogin('disabled');
  assert.deepEqual([gone.ids(), gone.did.unsent], [[[1], []], [2]]);
});

test('끝난 뒤에 까닭을 물음: 토큰 대신 해시를 보내고, 내보냄·사용 중지·삭제만 지움', async () => {
  const m = mac({ accounts: [acc(1), acc(2), acc(3), acc(4), acc(5), acc(6)], ends: { 'tok-1': 'device_removed', 'tok-2': 'device_removed', 'tok-3': 'disabled', 'tok-4': 'logout', 'tok-5': 'expired' } });
  m.endAccount(acc(3).id, 'expired'); m.endAccount(acc(4).id, undefined); m.endAccount(acc(5).id, 'expired');
  await m.checkEnds();
  assert.deepEqual(m.did.posts, [[{ serverUrl: S, token: '' }, 'POST', '/api/session-ends', { sessions: [3, 4, 5, 2, 6].map((n) => sha(`tok-${n}`)) }, { timeout: 8000 }]]);
  assert.deepEqual([m.ids(), m.did.unsent], [[[1, 6], [4, 5]], [3, 2]], '쓰는 중인 계정은 묻지도 지우지도 않음');
  await m.checkEnds(); assert.equal(m.did.posts.length, 1, '창을 오갈 때마다 묻지 않음');
  await m.checkEnds({ now: true }); assert.equal(m.did.posts.length, 2);
});

test('끝난 로그인이 남긴 것을 지우면 해시로 서버에 알림: 화면이 쓰던 글까지 치운 뒤에만, 닿지 못하면 다음에 다시. 남아 있는 동안과 스스로 뺀 산 계정은 알리지 않음', async () => {
  const wiped = (m) => m.did.posts.flatMap(([, , , b]) => b.wiped || []), owners = (m) => [...m.held.list(), ...m.saved.list()].map((a) => ({ serverUrl: a.serverUrl, userId: a.userId }));
  let up = true;
  const m = mac({ ends: { 'tok-2': 'device_removed' }, reach: async () => { if (!up) throw new Error('끊김'); } });
  m.endAccount(acc(2).id, 'password_changed');
  await m.cleared.swept(owners(m)); assert.deepEqual(wiped(m), [], '글을 남겨 둔 동안');
  const before = owners(m);
  await m.checkEnds(); assert.deepEqual([m.ids(), wiped(m)], [[[1], []], []], '파일은 지웠지만 화면의 글은 아직');
  await m.cleared.swept(before); assert.deepEqual(wiped(m), [], '지우기 전에 본 주인 목록이면 아직');
  up = false; await m.cleared.swept(owners(m)); m.did.posts.length = 0; up = true;
  await m.checkEnds({ now: true }); assert.deepEqual(wiped(m), [sha('tok-2')], '화면이 다시 말하지 않아도 다음에 물을 때 알림');
  await m.checkEnds({ now: true }); await m.cleared.swept(owners(m)); assert.deepEqual([...new Set(wiped(m))], [sha('tok-2')]);
  m.did.posts.length = 0; await m.checkEnds({ now: true }); assert.deepEqual(wiped(m), [sha('tok-2')], '그 사이 본인이 그 줄을 또 눌렀어도 남은 것 없음으로 돌아오게 30일 동안 물을 때마다 다시 알림');
  m.store.data.clearedEnds[0].at = Date.now() - H.HELD_MS - 1; m.did.posts.length = 0; await m.checkEnds({ now: true }); assert.deepEqual(wiped(m), []);
  assert.ok(m.did.posts.every(([side]) => side.token === ''), '로그인 값은 보내지 않음');
  const on = mac(); on.endAccount(acc(1).id, 'device_removed'); await on.cleared.swept(owners(on)); assert.deepEqual(wiped(on), [sha('tok-1')], '쓰는 중에 내보내진 때');
  const files = mac(); files.did.files = new Set([1]); files.endAccount(acc(1).id, 'device_removed'); files.did.files = new Set([1]); await files.cleared.swept(owners(files)); assert.deepEqual(wiped(files), [], '파일을 지우지 못했으면');
  const out = mac(); out.forgetAccount(acc(2)); await out.cleared.swept(owners(out)); assert.deepEqual(wiped(out), []);
});

test('닿지 못하면 그대로 두고, 묻는 사이 다시 로그인한 계정도 건드리지 않음', async () => {
  const off = mac({ ends: { 'tok-2': 'device_removed' }, reach: async () => { throw new Error('끊김'); } });
  off.endAccount(acc(2).id, 'expired'); await off.checkEnds();
  assert.deepEqual([off.ids(), off.did.unsent], [[[1], [2]], []]);
  let go; const answer = new Promise((r) => { go = r; });
  const m = mac({ ends: { 'tok-2': 'device_removed' }, reach: () => answer });
  m.endAccount(acc(2).id, 'expired');
  const asking = m.checkEnds();
  let typed; const typing = new Promise((r) => { typed = r; });
  const signing = m.lateSignIn.during(async () => { await typing; m.saved.put(acc(2, { token: '새 로그인' })); m.held.signedIn(acc(2)); });
  go(); await new Promise((r) => setTimeout(r, 5)); typed(); await signing; await asking;
  assert.deepEqual([m.ids(), m.did.unsent], [[[1, 2], []], []]);
});

test('로그인할 때 보낼 이 Mac 의 옛 로그인: 그 서버의 것만, 풀지 못한 것은 빼고. 백업에서 옮겨 온 새 Mac 이면 그때 있던 것은 하나도 보내지 않음', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ends-')), data = {}, store = storeOf(data);
  const rows = [{ serverUrl: S, token: 'a' }, { serverUrl: S, end: sha('b') }, { serverUrl: S, token: 'a' }, { serverUrl: 'https://two.test', token: 'c' }, null, { serverUrl: S, token: `${SEALED_HEAD}AA` }, { serverUrl: S, token: '' }];
  H.ownEnds(store, dir, () => [])(S); assert.ok(data.endsPlace); // 이 Mac 에서 처음 로그인할 때 적음
  assert.deepEqual(H.ownEnds(store, dir, () => rows)(S), [sha('a'), sha('b')]);
  const old = storeOf({}), was = [{ serverUrl: S, token: 'a' }], first = H.ownEnds(old, dir, () => was); // 자리를 적기 전 판의 설정: 옮겨 온 것인지 알 수 없어요
  assert.deepEqual(first(S), [], '옛 Mac 의 것일 수 있는 로그인은 보내지 않음');
  was.push({ serverUrl: S, token: 'new' }); assert.deepEqual(first(S), [sha('new')]);
  data.endsPlace = '다른 자리'; // 설정 파일만 옮겨 옴
  const moved = H.ownEnds(store, dir, () => rows); assert.deepEqual(moved(S), [], '잠긴 줄은 무엇인지 몰라 모두 보내지 않음');
  rows.splice(5, 1); assert.deepEqual(moved(S), []);
  rows.push({ serverUrl: S, token: 'new' }); assert.deepEqual([moved(S), H.ownEnds(store, dir, () => rows)(S)], [[sha('new')], [sha('new')]], '이 Mac 에서 한 로그인만');
});

test('자리를 적기 전 판에서 앱 안 업데이트로 올라왔으면 같은 Mac 임을 알아 옛 줄도 보냄. 표시 파일이 옮겨 온 사본이거나, 없거나, 상했으면 보내지 않음', () => {
  const T = Date.now(), mark = (at) => JSON.stringify({ from: '1.0.97', to: '1.0.98', bundle: '/Applications/OhAbout.app', at: new Date(at).toISOString() }); // 1.0.97 이 적는 모양 그대로
  for (const [name, text, want] of [
    ['방금 이 Mac 이 적음', mark(T), [sha('a')]],
    ['적힌 때와 파일이 이 디스크에 생긴 때가 다름(옮겨 온 사본)', mark(T - 3600e3), []],
    ['적힌 때가 앞날', mark(T + 3600e3), []],
    ['없음', null, []], ['상함', '{', []], ['때가 없음', '{"to":"1.0.98"}', []], ['모양이 다름', 'null', []],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'ends-')), data = {}, rows = [{ serverUrl: S, token: 'a' }], file = join(dir, 'update-pending.json');
    if (text !== null) writeFileSync(file, text);
    if (name.includes('사본')) utimesSync(file, new Date(T - 3600e3), new Date(T - 3600e3)); // 옮길 때 고친 때는 그대로 따라와요
    const ends = H.ownEnds(storeOf(data), dir, () => rows);
    rmSync(file, { force: true }); // 새 판이 켜진 것을 확인하면 지워요(로그인은 그 뒤)
    assert.deepEqual(ends(S), want, name);
  }
  const dir = mkdtempSync(join(tmpdir(), 'ends-')); writeFileSync(join(dir, 'update-pending.json'), mark(T)); // 자리를 적은 판의 설정이 옮겨 왔으면 표시보다 자리를 믿음
  assert.deepEqual(H.ownEnds(storeOf({ endsPlace: '다른 자리' }), dir, () => [{ serverUrl: S, token: 'a' }])(S), []);
});

test('30일이 지나면 줄과 파일을 지움', async () => {
  const m = mac(); m.endAccount(acc(2).id, 'expired');
  const age = (ms) => { m.store.data.held[0].at = Date.now() - ms; };
  age(H.HELD_MS - 60e3); await m.checkEnds({ now: true }); assert.deepEqual(m.ids(), [[1], [2]]);
  age(H.HELD_MS + 60e3); await m.checkEnds({ now: true }); assert.deepEqual([m.ids(), m.did.unsent], [[[1], []], [2]]);
});

test('401 의 까닭을 버리지 않고 넘기며, 모르면 바로 물음', () => {
  assert.equal(H.reasonOf({ status: 401, detail: { reason: 'device_removed' } }), 'device_removed');
  for (const e of [undefined, {}, { detail: {} }, { detail: { reason: '' } }, { detail: { reason: 3 } }]) assert.equal(H.reasonOf(e), undefined);
  assert.doesNotMatch(main, /expireSession\('expired'\)/);
  assert.equal(main.match(/&& e\.code === 'unauthorized' && store\.get\('token'\)\) expireSession\(reasonOf\(e\)\);/g).length, 2, '예약 메시지와 화면의 요청');
  assert.match(main, /if \(orchestrator\.me\) await expireSession\(reasonOf\(e\)\);\n\s*else \{ endStoredLogin\(reasonOf\(e\)\);/);
  const expire = cut('async function expireSession(', "conn.on('unauthorized'");
  assert.match(expire, /const reason = why \|\| 'expired';[\s\S]*endAccount\(activeAccountId\(\), reason\);[\s\S]*send\('auth:expired', \{ reason \}\);\n\s*if \(!why\) lookEnds\(\{ now: true \}\);/);
});

test('이 Mac 을 먼저 정리한 뒤 서버의 로그인을 끝냄(사이에 꺼져도 로그아웃한 것으로 보고 글을 지우지 않게)', () => {
  const start = cut("handle('auth:restore'", '// 비밀번호는 방 서버로');
  assert.match(start, /endStoredLogin\(r\.reason\);\n\s*if \(r\.status === 'locked'\) void logoutParked\(login\);/);
});

test('주인을 먼저 적은 뒤 줄을 뺌(사이에 꺼져도 글의 주인을 잃지 않게)', () => {
  const m = mac(); const wrote = []; const set = m.store.set; m.store.set = (k, v) => { wrote.push(k); set(k, v); };
  m.endAccount(acc(1).id, 'expired');
  assert.deepEqual(wrote, ['held', 'accounts']);
});

test('만료된 줄: 고르면 묻지 않고 비밀번호를 받고, 빼면 남긴 것을 지우고, 로그인 유지를 끈 계정이면 앱을 끌 때도 지움', () => {
  const sw = cut("handle('account:switch', ", "handle('account:remove'");
  assert.match(sw, /const ended = id && !target \? held\.find\(id\) : null;/);
  assert.match(sw, /const again = ended \|\| \([\s\S]*await parkSession\(\);[\s\S]*store\.set\('lastEmail', email\);\n\s*return \{ status: 'none', email,/);
  assert.match(cut("handle('account:remove'", "handle('auth:logout'"), /const old = held\.find\(id\);\n\s*if \(old\) forgetAccount\(old\);/);
  assert.match(main, /list: \(\) => \[\.\.\.accounts\.kept\(\), \.\.\.held\.list\(\)\],/);
});

test('다시 로그인해 덮이는 옛 로그인은 적어 두고, 같은 로그인을 다시 적을 때는 아님', () => {
  const left = []; const store = storeOf({ accounts: [acc(1), acc(2)] });
  const saved = savedAccounts(store, { left: (a) => left.push(a.token) });
  saved.put(acc(1, { name: '새 이름' })); assert.deepEqual(left, []);
  saved.put(acc(1, { token: 'tok-new' })); assert.deepEqual(left, ['tok-1']);
  saved.put(acc(3)); assert.deepEqual([left, saved.list().map((a) => a.token)], [['tok-1'], ['tok-2', 'tok-new', 'tok-3']]);
});

test('번호는 같은데 이메일이 다르면 다른 사람: 파일과 글을 잇지 않음. 이메일을 모르면 같은 사람으로 봄', () => {
  assert.deepEqual([[{ email: 'a' }, { email: 'b' }], [{ email: 'a' }, { email: 'a' }], [{ email: '' }, { email: 'b' }], [undefined, { email: 'b' }], [{ email: 'A@s.test' }, { email: 'a@S.test' }]].map(([a, b]) => H.otherPerson(a, b)), [true, false, false, false, false]);
  const start = cut('async function startSession(', 'async function platformProbe(');
  assert.ok(start.indexOf('await takeSeat(') > 0 && start.indexOf('await takeSeat(') < start.indexOf('putAccount({') && start.indexOf('putAccount({') < start.indexOf('fileKeep.load('), '줄을 덮기 전, 파일을 열기 전에 봐요');
  const kept = new Map(); const storage = new Proxy({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
  const me = { serverUrl: S, userId: 1, email: 'a@s.test' };
  kept.set(`draft:${S}:1:7`, '글'); kept.set(`draft:${S}:2:7`, '남의 글');
  claimDrafts(storage, { ...me, email: '' }); claimDrafts(storage, me); claimDrafts(storage, me);
  assert.deepEqual([...kept], [[`draft:${S}:1:7`, '글'], [`draft:${S}:2:7`, '남의 글'], [`draft:${S}:1:owner`, 'a@s.test']]);
  claimDrafts(storage, { ...me, email: 'A@S.test' }); assert.equal(kept.get(`draft:${S}:1:7`), '글', '대소문자만 다르면 같은 사람');
  claimDrafts(storage, { ...me, email: 'z@s.test' });
  assert.deepEqual([...kept], [[`draft:${S}:2:7`, '남의 글'], [`draft:${S}:1:owner`, 'z@s.test']]);
  dropDraftsOf(storage, me); assert.deepEqual([...kept.keys()], [`draft:${S}:2:7`], '주인 표시도 글과 함께 지움');
});

test('앱 안 업데이트 뒤 처음 켤 때 디스크가 가득 차 자리를 적지 못해도 멈추지 않아요(앱이 켜져요)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ends-'));
  writeFileSync(join(dir, 'update-pending.json'), JSON.stringify({ at: new Date().toISOString() }));
  const full = { get: () => undefined, set: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } };
  assert.equal(typeof H.ownEnds(full, dir, () => []), 'function');
});
