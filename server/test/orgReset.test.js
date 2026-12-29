// 회사 관리자가 자기 회사 사람의 임시 비밀번호를 만들어 줘요(소유자 결정 D-28).
// 누가 누구에게 할 수 있는지는 서버가 정하고(canResetPassword), 임시 비밀번호만으로는 들어올 수 없고, 막힌 하루는 거절한 뒤에 만든 것만 풀어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import WebSocket from 'ws';
import { appClient, e2ee, openSocket, PROTO_HEADER, TEST_KDF_N } from './support/client.js';

const OLD = 'old-org-reset-fixture', NEXT = 'new-org-reset-fixture';
const DAY = 24 * 3600e3;
// 주소의 앞부분이 이름이에요. guest 는 공개 메일이라 회사가 없고, rival·theirs 는 다른 회사예요.
const EMAILS = {
  root: 'root@example.com', guest: 'guest@example.com', rep: 'rep@acme.invalid', sub: 'sub@acme.invalid', sub2: 'sub2@acme.invalid', mate: 'mate@acme.invalid', ops: 'ops@acme.invalid',
  rival: 'rival@other.invalid', theirs: 'theirs@other.invalid',
};

async function setup(t, keys = Object.keys(EMAILS), { rateLimit = false } = {}) {
  const mails = [];
  let time = Date.now();
  const srv = createRoomServer({ rateLimit, signupCode: false, backupDir: '', publicEmailDomains: ['example.com'], clock: () => time, accountRecoveryEnabled: true, mailer: { send: async (mail) => mails.push(mail) } });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await srv.close(); srv.db.close(); });
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const call = appClient(raw);
  const set = (key, column, value) => srv.db.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).run(value, s.people[key].id);
  const s = {
    db: srv.db, base, mails, raw, call, set, people: {},
    later: (ms) => { time += ms; },
    login: async (key, password = OLD) => (s.people[key].token = (await call('POST', '/api/login', { email: EMAILS[key], password })).token),
    add: async (key, email = EMAILS[key]) => {
      const { user } = await call('POST', '/api/signup', { email, name: key, password: OLD });
      s.people[key] = { id: user.id, email: user.email };
      if (key !== 'root') set(key, 'status', 'active');
      await s.login(key);
    },
    reset: (by, whom, body = {}) => call('POST', `/api/admin/users/${s.people[whom].id}/reset-password`, body, s.people[by].token),
    code: (key) => mails.filter((m) => m.to === s.people[key].email && /[0-9]{8}$/.test(m.subject)).at(-1).subject.match(/[0-9]{8}$/)[0],
    start: async (key) => { time += 61e3; assert.equal((await raw('POST', '/api/password/recovery/start', { email: s.people[key].email })).status, 200); return s.code(key); },
    // 메일 번호를 받은 뒤 로그인된 기기에서 거절해, 하루 동안 막힌 사람을 만들어요
    reject: async (key) => { await s.start(key); assert.equal((await raw('POST', '/api/me/key-replacement-reject', {}, s.people[key].token)).status, 200); time += 1000; },
    check: async (key, code) => { const r = await raw('POST', '/api/password/recovery/check', { email: s.people[key].email, code }); return r.status === 200 ? 200 : [r.error.code, r.error.detail]; },
    byMail: async (key, code) => { const r = await raw('POST', '/api/password/recovery/finish', { email: s.people[key].email, code, ...(await e2ee.passwordBundle(NEXT, { N: TEST_KDF_N })).upload }); return r.status === 200 ? 200 : [r.error.code, r.error.detail]; },
    byTemp: async (key, temp, code) => {
      const { kdfSalt } = await raw('POST', '/api/prelogin', { email: s.people[key].email });
      const { loginKey } = await e2ee.derivePasswordKeys(temp, kdfSalt, TEST_KDF_N);
      const r = await raw('POST', '/api/password/reset-finish', { email: s.people[key].email, tempLoginKey: loginKey, ...(code ? { code } : {}), ...(await e2ee.passwordBundle(NEXT, { N: TEST_KDF_N })).upload });
      return r.status === 200 ? 200 : [r.error.code, r.error.detail];
    },
    members: async (key) => Object.fromEntries(((await raw('GET', '/api/org', undefined, s.people[key].token)).members || []).map((m) => [m.name, m.canResetPassword])),
    users: async (key) => (await raw('GET', '/api/admin/users', undefined, s.people[key].token)).users,
  };
  for (const key of keys) await s.add(key);
  const role = { rep: ['org_admin', 1], sub: ['org_admin', 2], sub2: ['org_admin', 2], ops: ['is_admin', 1], rival: ['org_admin', 1] };
  for (const key of keys) if (role[key]) set(key, ...role[key]);
  return s;
}
const codeOf = (r) => (r.status === 200 ? 200 : r.error.code);

test('누가 누구에게: 대표는 자기 회사 사람(앱 관리자 계정은 빼고), 서브 관리자는 일반 구성원만, 앱 관리자는 회사가 없는 계정만', async (t) => {
  const s = await setup(t);
  const expected = {
    root: { root: 'self', guest: 200, rep: 'org_owned', sub: 'org_owned', mate: 'org_owned', ops: 'org_owned', rival: 'org_owned', theirs: 'org_owned' },
    ops: { guest: 200, rep: 'org_owned', sub: 'org_owned', mate: 'org_owned', ops: 'self', rival: 'org_owned' },
    rep: { rep: 'self', sub: 200, sub2: 200, mate: 200, ops: 'org_reset_denied', rival: 'no_user', theirs: 'no_user', guest: 'no_user', root: 'no_user' },
    sub: { sub: 'self', rep: 'org_reset_denied', sub2: 'org_reset_denied', ops: 'org_reset_denied', mate: 200, theirs: 'no_user', guest: 'no_user', root: 'no_user' },
    rival: { rival: 'self', theirs: 200, rep: 'no_user', sub: 'no_user', mate: 'no_user', guest: 'no_user' },
    mate: { mate: 'not_admin', sub: 'not_admin', rep: 'not_admin', theirs: 'not_admin', guest: 'not_admin' },
    guest: { guest: 'not_admin', root: 'not_admin', mate: 'not_admin' },
  };
  const marks = {};
  for (const by of ['rep', 'sub', 'rival']) marks[by] = await s.members(by);
  for (const by of ['root', 'ops']) marks[by] = Object.fromEntries((await s.users(by)).map((u) => [u.name, u.canResetPassword]));
  // 안 되는 것은 아무것도 바꾸지 않아서 먼저 모두 봐요
  for (const [by, row] of Object.entries(expected)) for (const [whom, want] of Object.entries(row)) if (want !== 200) assert.equal(codeOf(await s.reset(by, whom)), want, `${by} → ${whom}`);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM users WHERE must_change = 1').get().n, 0);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'user.reset_password'").get().n, 0);
  // 되는 것: 로그아웃되니 한 번씩 되돌려요
  for (const [by, row] of Object.entries(expected)) for (const [whom, want] of Object.entries(row)) {
    if (want !== 200) continue;
    const before = s.db.prepare('SELECT * FROM users WHERE id = ?').get(s.people[whom].id);
    const r = await s.reset(by, whom);
    assert.equal(codeOf(r), 200, `${by} → ${whom} ${JSON.stringify(r.error)}`);
    assert.ok(r.tempPassword && r.expiresAt && r.codeBy === 'mail');
    s.db.prepare('UPDATE users SET login_hash = ?, kdf_salt = ?, kdf_n = ?, must_change = 0, reset_at = NULL, reset_by = NULL WHERE id = ?').run(before.login_hash, before.kdf_salt, before.kdf_n, before.id);
    await s.login(whom);
  }
  // 목록의 표시는 실제로 되는지와 언제나 같아요
  for (const by of Object.keys(marks)) for (const [whom, mark] of Object.entries(marks[by])) if (expected[by][whom] !== undefined) assert.equal(mark, expected[by][whom] === 200, `표시 ${by} → ${whom}`);
  assert.deepEqual(marks.rep, { mate: true, ops: false, rep: false, sub: true, sub2: true });
  assert.deepEqual(marks.sub, { mate: true, ops: false, rep: false, sub: false, sub2: false });
  assert.equal((await s.raw('GET', '/api/org', undefined, s.people.mate.token)).members, undefined, '일반 구성원에게는 목록도 표시도 없어요');
});

test('앱 관리자이면서 회사 관리자인 사람은 자기 회사 사람도 만들 수 있고, 다른 회사 사람은 그대로 안 된다', async (t) => {
  const s = await setup(t, ['root', 'guest', 'ops', 'rep', 'mate', 'theirs']);
  s.set('ops', 'org_admin', 2);
  const mark = Object.fromEntries((await s.users('ops')).map((u) => [u.name, u.canResetPassword]));
  assert.deepEqual(mark, { guest: true, mate: true, ops: false, rep: false, root: true, theirs: false });
  assert.deepEqual(await s.members('ops'), { mate: true, ops: false, rep: false });
  assert.equal(codeOf(await s.reset('ops', 'rep')), 'org_reset_denied');
  assert.equal(codeOf(await s.reset('ops', 'theirs')), 'org_owned');
  assert.equal(codeOf(await s.reset('ops', 'mate')), 200);
});

test('앱 관리자 계정: 대표가 앱 관리자이기도 할 때만 만들 수 있고, 아니면 까닭을 드러내지 않고 거절하고 막힌 본인에게도 부탁하라고 하지 않는다', async (t) => {
  const s = await setup(t, ['root', 'rep', 'sub', 'ops']);
  const denied = await s.reset('rep', 'ops');
  assert.deepEqual([codeOf(denied), denied.error.message], ['org_reset_denied', '이 계정의 비밀번호는 재설정할 수 없어요.']);
  await s.reject('ops');
  const code = await s.start('ops');
  assert.equal((await s.check('ops', code))[1].orgCanReset, undefined);
  s.set('rep', 'is_admin', 1);
  assert.equal((await s.members('rep')).ops, true);
  assert.equal((await s.check('ops', code))[1].orgCanReset, true);
  assert.equal(codeOf(await s.reset('rep', 'ops')), 200);
  // 서브 관리자는 앱 관리자이기도 해도 다른 앱 관리자 계정에는 만들 수 없어요
  s.set('rep', 'is_admin', 0); s.set('sub', 'is_admin', 1);
  assert.equal(codeOf(await s.reset('sub', 'ops')), 'org_reset_denied');
});

test('저장이 중간에 실패하면 아무것도 바뀌지 않는다: 예전 비밀번호와 로그인이 그대로고, 기록도 메일도 없다', async (t) => {
  const s = await setup(t, ['root', 'rep', 'mate']);
  const row = () => s.db.prepare('SELECT login_hash, kdf_salt, kdf_n, must_change, reset_at, reset_by FROM users WHERE id = ?').get(s.people.mate.id);
  const before = row(), mails = s.mails.length;
  const failures = { reset: 'UPDATE OF must_change ON users', audit: 'INSERT ON audit', sessions: 'DELETE ON sessions' };
  for (const [name, when] of Object.entries(failures)) {
    s.db.exec(`CREATE TRIGGER fail_${name} BEFORE ${when} BEGIN SELECT RAISE(ABORT, 'disk full fixture'); END`);
    const { status } = await s.reset('rep', 'mate');
    s.db.exec(`DROP TRIGGER fail_${name}`);
    assert.ok(status >= 500, `${name} ${status}`);
    assert.deepEqual(row(), before, name);
    assert.equal((await s.raw('GET', '/api/me', undefined, s.people.mate.token)).status, 200, `${name}: 로그인이 그대로예요`);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'user.reset_password'").get().n, 0, name);
    assert.equal(s.mails.length, mails, name);
  }
  await s.login('mate'); // 예전 비밀번호로 로그인돼요
  assert.ok(s.people.mate.token);
  const { tempPassword } = await s.reset('rep', 'mate');
  assert.equal(await s.byTemp('mate', tempPassword, await s.start('mate')), 200, '실패한 뒤에 다시 만들면 그대로 돼요');
});

test('비밀번호를 정하는 중이라는 것은 회사 관리자와 앱 관리자가 받는 다른 답에도 없다(D-20)', async (t) => {
  const s = await setup(t, ['root', 'guest', 'rep', 'sub', 'mate']);
  for (const key of ['sub', 'mate']) assert.equal(codeOf(await s.reset('rep', key)), 200);
  const { rep, root } = s.people, at = (key) => s.people[key].id;
  const answers = {
    '서브 관리자 지정': await s.raw('PATCH', `/api/org/admins/${at('mate')}`, { sub: true }, rep.token),
    '바뀌는 것이 없는 지정': await s.raw('PATCH', `/api/org/admins/${at('sub')}`, { sub: true }, rep.token),
    '앱 관리자의 사용자 고치기': await s.raw('POST', `/api/admin/users/${at('mate')}`, { hidden: true }, root.token),
    '대표 넘기기': await s.raw('PATCH', `/api/org/admins/main/${at('mate')}`, {}, rep.token),
  };
  for (const [name, r] of Object.entries(answers)) assert.deepEqual([r.status, r.user.mustChange], [200, false], name);
  // 회사가 없는 계정은 앱 관리자가 만들어 준 사람이라 전처럼 알려요
  assert.equal(codeOf(await s.reset('root', 'guest')), 200);
  assert.equal((await s.raw('POST', `/api/admin/users/${at('guest')}`, { hidden: true }, root.token)).user.mustChange, true);
});

test('쓰고 있는 계정에만: 승인 대기·사용 중지·탈퇴한 계정과 공개 메일의 회사 관리자는 안 된다', async (t) => {
  const s = await setup(t, ['root', 'guest', 'rep', 'mate', 'sub']);
  s.set('mate', 'status', 'pending');
  const pending = await s.reset('rep', 'mate');
  assert.deepEqual([codeOf(pending), pending.error.message], ['not_active', '먼저 승인해야 하는 계정이에요.']);
  s.set('mate', 'status', 'disabled');
  const stopped = await s.reset('rep', 'mate');
  assert.deepEqual([codeOf(stopped), stopped.error.message], ['not_active', '사용이 중지된 계정이에요.']);
  s.set('mate', 'status', 'deleted');
  assert.equal(codeOf(await s.reset('rep', 'mate')), 'no_user');
  // 공개 메일에는 회사가 없어요. 관리자 표시가 남아 있어도 같은 공개 메일을 쓰는 남에게 쓸 수 없어요.
  await s.add('other', 'other@example.com');
  s.set('guest', 'org_admin', 1);
  assert.equal(codeOf(await s.reset('guest', 'other')), 'not_admin');
  assert.deepEqual(await s.members('guest'), {});
});

test('관리자에서 내려오거나 중지되면 이미 로그인해 있어도 바로 안 된다', async (t) => {
  const s = await setup(t, ['root', 'rep', 'sub', 'mate']);
  assert.equal((await s.raw('PATCH', `/api/org/admins/${s.people.sub.id}`, { sub: false }, s.people.rep.token)).status, 200);
  assert.equal(codeOf(await s.reset('sub', 'mate')), 'not_admin');
  assert.deepEqual(await s.members('sub'), {});
  // 대표를 넘기면 넘긴 사람은 서브 관리자예요: 새 대표에게는 쓸 수 없어요
  assert.equal((await s.raw('PATCH', `/api/org/admins/main/${s.people.mate.id}`, {}, s.people.rep.token)).status, 200);
  assert.notEqual(codeOf(await s.reset('rep', 'mate')), 200);
  assert.equal((await s.raw('POST', `/api/admin/users/${s.people.mate.id}`, { orgAdmin: false }, s.people.root.token)).status, 200);
  assert.equal(codeOf(await s.reset('mate', 'sub')), 'not_admin');
  s.set('sub', 'org_admin', 1);
  s.set('sub', 'status', 'disabled');
  assert.equal((await s.reset('sub', 'rep')).status, 401);
});

test('회사는 서버가 저장한 메일 도메인으로만 정한다: 요청에 적은 값은 보지 않고, 대소문자는 가리지 않는다', async (t) => {
  const s = await setup(t, ['root', 'rep', 'rival', 'theirs']);
  await s.add('big', 'Big@ACME.Invalid');
  assert.equal((await s.members('rep')).big, true);
  assert.equal(codeOf(await s.reset('rep', 'big')), 200);
  // 이메일의 앞부분이나 뒤에 회사 이름을 붙인 다른 도메인
  await s.add('near', 'near@acme.invalid.other.invalid');
  await s.add('low', 'low@sub.acme.invalid');
  for (const key of ['near', 'low']) assert.equal(codeOf(await s.reset('rep', key)), 'no_user', key);
  for (const spoof of [{ org: 'other.invalid' }, { domain: 'other.invalid', email: 'theirs@acme.invalid' }, { orgAdmin: true, isAdmin: true }]) assert.equal(codeOf(await s.reset('rep', 'theirs', spoof)), 'no_user', JSON.stringify(spoof));
});

test('임시 비밀번호만으로는 들어올 수 없고, 알림은 본인에게만 가고, 기록이 남고, 관리자에게 주는 답에는 계정의 다른 사정이 없다', async (t) => {
  const s = await setup(t, ['root', 'rep', 'sub', 'mate']);
  const before = s.mails.length, r = await s.reset('rep', 'mate');
  assert.equal((await s.raw('GET', '/api/me', undefined, s.people.mate.token)).status, 401, '모든 기기에서 로그아웃');
  assert.deepEqual(s.mails.slice(before).map((m) => [m.to, m.subject]), [[EMAILS.mate, 'Oh! About 임시 비밀번호가 만들어졌어요']]);
  assert.ok(!JSON.stringify(s.mails).includes(r.tempPassword) && !JSON.stringify(s.db.prepare('SELECT * FROM users').all()).includes(r.tempPassword), '서버는 임시 비밀번호를 몰라요');
  const log = s.db.prepare("SELECT actor_id, target_id, detail FROM audit WHERE action = 'user.reset_password'").all();
  assert.deepEqual(log.map((x) => [x.actor_id, x.target_id, x.detail]), [[s.people.rep.id, s.people.mate.id, 'acme.invalid']]);
  assert.ok(Math.abs(Date.parse(r.expiresAt) - Date.now() - DAY) < 10 * 60e3);
  for (const key of ['mustChange', 'status', 'approvalBy', 'selfHidden']) assert.ok(!(key in r.user), key);
  // 앱 관리자의 사용자 목록에도 회사 사람이 비밀번호를 다시 정하는 중이라는 표시를 하지 않아요(D-20)
  assert.equal((await s.users('root')).find((u) => u.name === 'mate').mustChange, false);
  assert.equal(codeOf(await s.call('POST', '/api/login', { email: EMAILS.mate, password: r.tempPassword })), 'must_change');
  assert.equal((await s.byTemp('mate', r.tempPassword))[0], 'reset_code_required');
  assert.equal((await s.byTemp('mate', r.tempPassword, '00000000'))[0], 'bad_recovery_code');
  const code = await s.start('mate');
  s.set('mate', 'reset_at', new Date(Date.now() - DAY - 1000).toISOString());
  assert.equal((await s.byTemp('mate', r.tempPassword, code))[0], 'reset_expired');
});

test('막힌 하루: 거절한 뒤에 회사 관리자가 만든 임시 비밀번호로는 바로 들어오고, 메일 번호만으로는 그대로 막혀 있다', async (t) => {
  const s = await setup(t, ['root', 'rep', 'sub', 'mate']);
  const early = (await s.reset('sub', 'mate')).tempPassword; // 거절하기 전에 만든 것은 막힌 하루를 풀지 못해요
  s.set('mate', 'recovery_rejected_at', new Date(Date.now() + 1000).toISOString());
  s.later(2000);
  const code = await s.start('mate');
  assert.equal((await s.byTemp('mate', early, code))[0], 'recovery_rejected');
  assert.deepEqual((await s.members('sub')).mate, true, '막혔다고 표시가 달라지지 않아요');
  const temp = (await s.reset('sub', 'mate')).tempPassword;
  const next = await s.start('mate');
  assert.equal((await s.byMail('mate', next))[0], 'recovery_rejected');
  assert.equal(await s.byTemp('mate', temp, next), 200);
});

test('막힌 사람에게는 번호가 맞은 뒤에만, 회사 관리자에게 부탁할 수 있는지까지 알린다', async (t) => {
  const s = await setup(t, ['root', 'guest', 'rep', 'sub', 'mate']);
  for (const key of ['guest', 'rep', 'sub', 'mate']) await s.reject(key);
  const asked = {};
  for (const key of ['guest', 'rep', 'sub', 'mate']) {
    const code = await s.start(key);
    assert.deepEqual(await s.check(key, '00000000'), ['bad_recovery_code', undefined]);
    const [why, detail] = await s.check(key, code);
    assert.equal(why, 'recovery_rejected');
    assert.ok(detail.until);
    assert.deepEqual((await s.byMail(key, code))[1], detail);
    asked[key] = detail.orgCanReset;
  }
  // 대표 자신은 부탁할 사람이 없고, 공개 메일은 회사가 없어요
  assert.deepEqual(asked, { guest: undefined, rep: undefined, sub: true, mate: true });
  // 대표가 중지됐고 서브 관리자만 있으면 일반 구성원만 부탁할 수 있어요
  s.set('rep', 'status', 'disabled');
  assert.equal((await s.check('mate', await s.start('mate')))[1].orgCanReset, true);
  assert.equal((await s.check('sub', await s.start('sub')))[1].orgCanReset, undefined);
});

test('대표가 막혔을 때 남는 길: 앱 관리자가 대표를 다른 사람으로 바꾸면 새 대표가 만들어 줄 수 있다', async (t) => {
  const s = await setup(t, ['root', 'rep', 'mate']);
  await s.reject('rep');
  assert.equal(codeOf(await s.reset('root', 'rep')), 'org_owned');
  assert.equal((await s.raw('POST', `/api/admin/users/${s.people.rep.id}`, { orgAdmin: false }, s.people.root.token)).status, 200);
  assert.equal((await s.raw('POST', `/api/admin/users/${s.people.mate.id}`, { orgAdmin: true }, s.people.root.token)).status, 200);
  const code = await s.start('rep');
  assert.equal((await s.check('rep', code))[1].orgCanReset, true);
  const { tempPassword } = await s.reset('mate', 'rep');
  assert.equal(await s.byTemp('rep', tempPassword, await s.start('rep')), 200);
});

test('만들 때마다 메일이 나가므로 한 관리자가 1분에 만들 수 있는 수를 막는다', async (t) => {
  const s = await setup(t, ['root', 'rep'], { rateLimit: true });
  const tries = [];
  for (let i = 0; i < 21; i++) tries.push((await s.raw('POST', '/api/admin/users/999/reset-password', {}, s.people.rep.token)).status);
  assert.deepEqual([...new Set(tries.slice(0, 20)), tries[20]], [404, 429]);
});

test('같은 사람에게는 한 관리자가 1시간에 다섯 번까지만 만들 수 있고, 다른 사람과 다른 관리자는 막지 않는다', async (t) => {
  const s = await setup(t, ['root', 'rep', 'sub', 'mate', 'sub2'], { rateLimit: true });
  const mailsTo = (key) => s.mails.filter((m) => m.to === EMAILS[key]).length;
  const before = mailsTo('mate');
  for (let i = 0; i < 5; i++) assert.equal(codeOf(await s.reset('rep', 'mate')), 200, String(i));
  const over = await s.reset('rep', 'mate');
  assert.deepEqual([over.status, over.error.code, over.error.message], [429, 'too_fast', '비밀번호를 여러 번 재설정했어요. 1시간 뒤에 다시 시도해 주세요.']);
  assert.equal(mailsTo('mate') - before, 5);
  assert.equal(codeOf(await s.reset('rep', 'sub2')), 200);
  assert.equal(codeOf(await s.reset('sub', 'mate')), 200);
});

test('사용자 관리를 열어 둔 앱 관리자: 회사가 없는 사람이 새 비밀번호를 정하면(임시 비밀번호로도, 메일 번호로도) "재설정 중"이 남지 않게 목록을 다시 받고, 회사 사람의 것은 알리지 않아요', async (t) => {
  const s = await setup(t, ['root', 'guest', 'rep', 'mate']);
  const sock = await openSocket(WebSocket, s.base, s.people.root.token);
  t.after(() => sock.close());
  const told = async (ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) if (sock.events.some((e) => e.type === 'users.changed')) return true; return false; };
  const badge = async () => (await s.users('root')).find((u) => u.name === 'guest').mustChange;
  for (const finish of [(temp) => s.start('guest').then((code) => s.byTemp('guest', temp, code)), () => s.start('guest').then((code) => s.byMail('guest', code))]) {
    const { tempPassword } = await s.reset('root', 'guest');
    assert.equal(await badge(), true);
    await told();
    sock.events.length = 0;
    assert.equal(await finish(tempPassword), 200);
    assert.ok(await told());
    assert.equal(await badge(), false);
    s.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(s.people.guest.id);
  }
  sock.events.length = 0;
  const { tempPassword } = await s.reset('rep', 'mate');
  assert.equal(await s.byTemp('mate', tempPassword, await s.start('mate')), 200);
  assert.equal(await told(200), false, '앱 관리자에게는 회사 사람의 재설정이 보이지 않아요');
});
