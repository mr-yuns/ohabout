// 회사 관리자가 보는 바꾼 기록(GET /api/org/audit): 자기 회사 것만, 정한 일만, 회사 밖 사람은 누구인지 싣지 않고.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRoomServer } from '../src/server.js';
import { eraseAccountData, openDb } from '../src/db.js';
import { appClient, PROTO_HEADER } from './support/client.js';

const PW = 'fixture-password';
const PATH = '/api/org/audit';

// 앱 관리자(operator.invalid) + 회사 둘(alpha·beta: 대표 하나, 구성원 하나씩)
async function fixture(t, options = {}) {
  const server = createRoomServer({ allowedDomain: 'operator.invalid,alpha.invalid,beta.invalid', rateLimit: false, backupDir: '', ...options });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined || body === null ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw, { approve: 'grant' });
  const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  const signup = async (email, name) => ok(await app('POST', '/api/signup', { email, name, password: PW })).user;
  const login = async (email) => ok(await app('POST', '/api/login', { email, password: PW })).token;
  const root = { ...await signup('root@operator.invalid', '운영하는이'), token: await login('root@operator.invalid') };
  const company = async (domain, boss, member) => {
    const b = await signup(`boss@${domain}`, boss);
    ok(await app('POST', `/api/admin/users/${b.id}`, { status: 'active' }, root.token));
    b.token = await login(b.email);
    const m = await signup(`member@${domain}`, member);
    ok(await raw('PATCH', `/api/org/users/${m.id}`, { status: 'active' }, b.token));
    m.token = await login(m.email);
    return { boss: b, member: m };
  };
  const alpha = await company('alpha.invalid', '가온', '나래');
  const beta = await company('beta.invalid', '다솜', '라온');
  const list = async (token, query = '', headers) => ok(await raw('GET', PATH + query, undefined, token, headers));
  return { server, raw, app, ok, signup, login, root, alpha, beta, list };
}
const actions = (r) => r.entries.map((e) => e.action);

test('대표와 서브 관리자만 자기 회사의 기록을 보고, 다른 회사 것은 한 줄도 보이지 않아요', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.raw('GET', PATH)).status, 401);
  assert.equal((await f.raw('GET', PATH, undefined, f.alpha.member.token)).error.code, 'not_org_admin');
  assert.equal((await f.raw('GET', PATH, undefined, f.root.token)).error.code, 'not_org_admin', '회사 관리자가 아닌 앱 관리자도 회사 기록은 보지 못함');
  assert.equal((await f.raw('GET', '/api/org', undefined, f.alpha.member.token)).audit, undefined);
  assert.equal((await f.raw('GET', '/api/org', undefined, f.alpha.boss.token)).audit, true);

  f.ok(await f.raw('PATCH', `/api/org/admins/${f.alpha.member.id}`, { sub: true }, f.alpha.boss.token));
  f.ok(await f.raw('PATCH', `/api/org/users/${f.beta.member.id}/hidden`, { hidden: true }, f.beta.boss.token));
  const main = await f.list(f.alpha.boss.token);
  const sub = await f.list(f.alpha.member.token);
  assert.deepEqual(sub, main, '대표와 서브 관리자가 같은 것을 봄');
  assert.deepEqual(actions(main), ['org.sub_grant', 'org.approve', 'org.admin_grant', 'user.approve']);
  assert.equal(main.next, null);
  const beta = await f.list(f.beta.boss.token);
  assert.deepEqual(actions(beta), ['org.directory_hide', 'org.approve', 'org.admin_grant', 'user.approve']);
  assert.doesNotMatch(JSON.stringify(main), /beta\.invalid|다솜|라온/);
  assert.doesNotMatch(JSON.stringify(beta), /alpha\.invalid|가온|나래/);
  // 어느 회사인지는 보낸 값으로 바꿀 수 없음
  for (const q of ['?org=beta.invalid', '?domain=beta.invalid&org=beta.invalid', '?before=999999&org=beta.invalid']) assert.deepEqual(await f.list(f.alpha.boss.token, q), main);
  // 해제되면 바로 못 봄
  f.ok(await f.raw('PATCH', `/api/org/admins/${f.alpha.member.id}`, { sub: false }, f.alpha.boss.token));
  assert.equal((await f.raw('GET', PATH, undefined, f.alpha.member.token)).status, 403);
});

test('앱 관리자가 한 일은 "앱 관리자"로만 보이고, 앱 전체 설정·앱 관리자 지정·채널 이름·로그인 일은 보이지 않아요', async (t) => {
  const f = await fixture(t);
  const { boss, member } = f.alpha;
  const user = (body) => f.raw('POST', `/api/admin/users/${member.id}`, body, f.root.token).then(f.ok);
  await user({ status: 'disabled' });
  await user({ status: 'active' });
  await user({ isAdmin: true });
  await user({ isAdmin: false });
  await user({ hidden: true });
  f.ok(await f.raw('PATCH', '/api/admin/settings', { signupApproval: false }, f.root.token));
  f.ok(await f.raw('PATCH', '/api/admin/settings', { signupApproval: true }, f.root.token));
  const space = f.ok(await f.app('POST', '/api/spaces', { name: '알파 팀' }, boss.token)).space;
  const room = f.ok(await f.app('POST', '/api/rooms', { title: '비밀 채널 이름', kind: 'discussion', spaceId: space.id }, boss.token)).room;
  f.ok(await f.app('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '메시지 내용' }, boss.token));
  f.ok(await f.raw('DELETE', `/api/rooms/${room.id}`, undefined, boss.token));
  f.ok(await f.raw('POST', `/api/spaces/${space.id}/delete`, { confirm: true }, boss.token));
  f.server.db.prepare("INSERT INTO audit (at, actor_id, action, target_id, target_name, detail, target_email, org) VALUES ('2026-12-01T00:00:00Z', NULL, 'login.account_locked', ?, '나래', ?, ?, 'alpha.invalid')").run(member.id, member.email, member.email);
  assert.ok(f.server.db.prepare("SELECT 1 FROM audit WHERE action = 'room.delete' AND org = 'alpha.invalid'").get(), '채널 일도 적히기는 함');

  const seen = await f.list(boss.token);
  assert.deepEqual(actions(seen), ['space.delete', 'user.directory_hide', 'user.enable', 'user.disable', 'org.approve', 'org.admin_grant', 'user.approve']);
  const all = JSON.stringify(seen);
  assert.doesNotMatch(all, /operator\.invalid|운영하는이|비밀 채널 이름|메시지 내용/);
  const line = seen.entries.find((e) => e.action === 'user.disable');
  assert.deepEqual(Object.keys(line).sort(), ['action', 'actorEmail', 'at', 'id', 'targetEmail', 'text'], '내부 번호·detail·워크스페이스 번호는 싣지 않음');
  assert.equal(line.text, '앱 관리자가 나래님의 사용을 중지했어요.');
  assert.equal(line.actorEmail, '');
  assert.equal(line.targetEmail, member.email);
  assert.equal((await f.list(boss.token, '', { 'content-language': 'en' })).entries.find((e) => e.action === 'user.disable').text, 'An app admin deactivated 나래.');
  // 앱 관리자가 이름을 '삭제된 계정'으로 바꿔도 메일이 새지 않음
  f.server.db.prepare("UPDATE audit SET actor_name = '삭제된 계정' WHERE actor_id = ?").run(f.root.id);
  assert.doesNotMatch(JSON.stringify(await f.list(boss.token)), /operator\.invalid/);
});

test('회사를 옮긴 사람: 앞 회사의 기록은 앞 회사에, 옮긴 뒤의 기록은 새 회사에만 보여요', async (t) => {
  const f = await fixture(t);
  const { member } = f.alpha;
  // 메일을 바꾸는 화면은 없어서, 운영자가 계정의 메일을 고친 때를 흉내 내요
  f.server.db.prepare("UPDATE users SET email = 'moved@beta.invalid', name = '나래새이름', org_admin = 0 WHERE id = ?").run(member.id);
  f.ok(await f.raw('POST', `/api/admin/users/${member.id}`, { status: 'disabled' }, f.root.token));
  const alpha = JSON.stringify(await f.list(f.alpha.boss.token));
  const beta = await f.list(f.beta.boss.token);
  assert.match(alpha, /member@alpha\.invalid/);
  assert.doesNotMatch(alpha, /moved@beta\.invalid|나래새이름|user\.disable/);
  assert.equal(beta.entries[0].action, 'user.disable');
  assert.equal(beta.entries[0].targetEmail, 'moved@beta.invalid');
  assert.doesNotMatch(JSON.stringify(beta), /alpha\.invalid/);
});

test('삭제된 계정: 줄은 남고 이름과 메일은 남지 않아요. 회사에 아무도 없으면 적어 둔 회사도 지워요', async (t) => {
  const f = await fixture(t);
  const gone = (who) => eraseAccountData(f.server.db, who.id, '2026-12-24T00:00:00Z', 'fixture-proof-key');
  const kept = () => f.server.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE org = 'alpha.invalid'").get().n;
  gone(f.alpha.member);
  const seen = await f.list(f.alpha.boss.token);
  assert.deepEqual(actions(seen), ['org.approve', 'org.admin_grant', 'user.approve']);
  assert.equal(seen.entries[0].text, '회사 관리자 가온 님이 삭제된 계정의 가입을 승인했어요.');
  assert.equal(seen.entries[0].targetEmail, '');
  assert.doesNotMatch(JSON.stringify(seen), /나래|member@alpha/);
  assert.equal(kept(), 3);
  gone(f.alpha.boss);
  assert.equal(kept(), 0);
  assert.equal((await f.list(f.beta.boss.token)).entries.length, 3, '다른 회사의 기록은 그대로');
});

test('커서로 이어 읽어요: 빠지거나 겹치는 줄이 없고, 잘못된 커서는 거절해요', async (t) => {
  const f = await fixture(t);
  const add = f.server.db.prepare("INSERT INTO audit (at, actor_name, action, target_name, actor_email, target_email, org) VALUES ('2026-12-01T00:00:00Z', '가온', ?, '나래', 'boss@alpha.invalid', 'member@alpha.invalid', ?)");
  for (let i = 0; i < 120; i++) { add.run('org.directory_hide', 'alpha.invalid'); add.run('org.directory_show', 'beta.invalid'); add.run('room.delete', 'alpha.invalid'); }
  const ids = [];
  let before = '';
  let pages = 0;
  do {
    const page = await f.list(f.alpha.boss.token, before && `?before=${before}`);
    assert.ok(page.entries.length <= 50);
    ids.push(...page.entries.map((e) => e.id));
    before = page.next;
    pages += 1;
  } while (before);
  assert.equal(pages, 3);
  assert.equal(ids.length, 123);
  assert.deepEqual(ids, [...new Set(ids)].sort((a, b) => b - a));
  for (const bad of ['0', '-1', '1.5', 'x', '1e99', '']) assert.equal((await f.raw('GET', `${PATH}?before=${bad}`, undefined, f.alpha.boss.token)).status, 400, bad);
  // 앱 관리자의 목록도 같은 방법으로 이어요
  const first = f.ok(await f.raw('GET', '/api/admin/audit?limit=2', undefined, f.root.token));
  assert.equal(first.entries.length, 2);
  const second = f.ok(await f.raw('GET', `/api/admin/audit?limit=2&before=${first.next}`, undefined, f.root.token));
  assert.ok(second.entries.every((e) => e.id < first.next));
});

const OLD_COLS = 'at, actor_id, actor_name, action, target_id, target_name, space_id, space_name, detail, actor_email, target_email';
// 앞 판의 DB: 회사 열이 없고, 지금도 쓰는 사람은 boss@alpha·moved@beta 뿐
function oldDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'org-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'room.db');
  openDb(file).close();
  const db = new DatabaseSync(file);
  db.exec('DROP INDEX IF EXISTS audit_org');
  db.exec('ALTER TABLE audit DROP COLUMN org');
  const user = db.prepare("INSERT INTO users (id, email, name, title, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at) VALUES (?, ?, '이름', '', '', '', 0, '', '', '', '', ?, 0, '2026-01-01')");
  user.run(1, 'boss@alpha.invalid', 'active');
  user.run(2, 'moved@beta.invalid', 'active');
  user.run(3, '#deleted:3', 'deleted');
  const add = (d, action, { target = null, detail = '', by = 'boss@alpha.invalid', to = '' }) => d.prepare(`INSERT INTO audit (${OLD_COLS}) VALUES ('2026-01-01T00:00:00Z', 1, '가온', ?, ?, '나래', NULL, '', ?, ?, ?)`).run(action, target, detail, by, to);
  return { file, db, add, orgs: (d) => d.prepare('SELECT org FROM audit ORDER BY id').all().map((r) => r.org) };
}

test('앞서 적은 기록: 열이 없던 DB를 열면 회사를 채우고, 알 수 없는 것은 짐작하지 않고 비워 두어요', async (t) => {
  const f = oldDb(t);
  const rows = [
    ['org.approve', { target: 2, to: 'Member@Alpha.invalid' }, 'alpha.invalid'],
    ['org.auto_approve_on', { detail: 'alpha.invalid' }, 'alpha.invalid'],
    ['signup.org_auto', { detail: 'new@alpha.invalid', by: 'new@alpha.invalid' }, 'alpha.invalid'],
    ['user.approve', { target: 9, by: 'root@operator.invalid' }, ''],
    ['settings.approval_off', { by: 'root@alpha.invalid' }, ''],
    ['org.sub_grant', { target: 9, detail: 'alpha.invalid' }, 'alpha.invalid'],
    ['user.disable', { target: 2 }, ''], // 대상의 메일이 없는 아주 옛 줄: 지금 회사(beta)로 짐작하지 않아요(L3)
    ['org.admin_grant', { target: 3, detail: 'solo.invalid' }, ''], // 쓰는 사람이 없는 도메인은 채우지 않아요(L2)
    ['user.approve', { target: 3, to: 'solo@solo.invalid' }, ''],
  ];
  for (const [action, over] of rows) f.add(f.db, action, over);
  f.db.close();
  const db = openDb(f.file);
  t.after(() => db.close());
  assert.deepEqual(db.prepare('SELECT action, org FROM audit ORDER BY id').all().map((r) => [r.action, r.org]), rows.map(([action, , org]) => [action, org]));
});

test('채우다 끊기면 다음에 켤 때 처음부터 다시 채워요(반쯤 채운 채 남지 않음)', async (t) => {
  const f = oldDb(t);
  for (let i = 0; i < 40; i++) f.add(f.db, 'user.approve', { target: 2, to: `m${i}@alpha.invalid` });
  // 열만 생기고 끊긴 때 + 채우는 가운데(30번째 줄)서 끊긴 때
  f.db.exec('ALTER TABLE audit ADD COLUMN org TEXT');
  f.db.exec("CREATE TRIGGER cut BEFORE UPDATE OF org ON audit WHEN NEW.id = 30 BEGIN SELECT RAISE(ABORT, 'fixture cut'); END");
  f.db.close();
  assert.throws(() => openDb(f.file), /fixture cut/);
  const mid = new DatabaseSync(f.file);
  assert.deepEqual(new Set(f.orgs(mid)), new Set([null]), '한 줄도 남지 않음');
  mid.exec('DROP TRIGGER cut');
  mid.close();
  const db = openDb(f.file);
  t.after(() => db.close());
  assert.deepEqual(new Set(f.orgs(db)), new Set(['alpha.invalid']));
});

test('옛 서버로 되돌렸다가 오면 그사이 적힌 줄만 채우고, 앞서 비워 둔 줄은 되살리지 않아요', async (t) => {
  const f = oldDb(t);
  f.add(f.db, 'user.approve', { target: 2, to: 'a@alpha.invalid' });
  f.db.close();
  const first = openDb(f.file);
  first.prepare("INSERT INTO audit (at, action, target_name, target_email, org) VALUES ('2026-01-02', 'user.approve', '나래', 'b@alpha.invalid', '')").run(); // 새 서버가 비워 둔 줄
  f.add(first, 'org.approve', { target: 2, to: 'between@alpha.invalid' }); // 옛 서버: 회사 열을 모르고 적음
  assert.deepEqual(f.orgs(first), ['alpha.invalid', '', null]);
  first.close();
  const again = openDb(f.file);
  t.after(() => again.close());
  assert.deepEqual(f.orgs(again), ['alpha.invalid', '', 'alpha.invalid']);
});

test('기록 30만 줄: 처음 켤 때 한 번에 채우고, 다음부터는 기다리지 않아요', async (t) => {
  const f = oldDb(t);
  f.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300000)
    INSERT INTO audit (${OLD_COLS}) SELECT '2026-01-01T00:00:00Z', 1, '가온', CASE i % 3 WHEN 0 THEN 'user.approve' ELSE 'login.account_locked' END, 2, '나래', NULL, '', '', 'boss@alpha.invalid',
      CASE i % 2 WHEN 0 THEN 'm' || i || '@' || CASE i % 5 WHEN 0 THEN 'beta' ELSE 'alpha' END || '.invalid' ELSE '' END FROM n`);
  f.db.close();
  const open = () => { const at = performance.now(); const db = openDb(f.file); return [db, performance.now() - at]; };
  const [db, first] = open();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit WHERE org IS NULL').get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit WHERE org != ''").get().n, 150000);
  db.close();
  const [again, next] = open();
  again.close();
  t.diagnostic(`30만 줄: 처음 ${first.toFixed(0)}ms · 다음 ${next.toFixed(0)}ms`);
  // 바쁜 기계에서도 떨어지지 않게 넉넉히: 보통은 처음 1초 안팎, 다음부터 0.1초 아래
  assert.ok(first < 20000, `처음 ${first}ms`);
  assert.ok(next < 2000, `다음 ${next}ms`);
});

test('회사가 2,000개여도 처음 켤 때 줄마다 회사 목록을 훑지 않아요(기록 10만 줄)', async (t) => {
  const f = oldDb(t);
  f.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
    INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, created_at) SELECT 'u@c' || i || '.invalid', 'n', '', '', 0, '', '', '', '', 'active', '2026-01-01' FROM n`);
  f.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000)
    INSERT INTO audit (${OLD_COLS}) SELECT '2026-01-01T00:00:00Z', 1, '가온', 'user.approve', 2, '나래', NULL, '', '', '', 'u@c' || (i % 2000 + 1) || '.invalid' FROM n`);
  f.db.close();
  const at = performance.now();
  const db = openDb(f.file);
  const ms = performance.now() - at;
  assert.equal(db.prepare("SELECT COUNT(DISTINCT org) AS n FROM audit WHERE org LIKE 'c%'").get().n, 2000);
  db.close();
  t.diagnostic(`회사 2,000개 · 10만 줄: ${ms.toFixed(0)}ms`);
  assert.ok(ms < 5000, `${ms}ms`); // 색인이 없으면 10초를 넘어요
});

test('메일을 바꾼 뒤 삭제한 사람의 옛 메일도, 혼자 쓰던 도메인도 기록에 남지 않아요', async (t) => {
  const f = await fixture(t);
  const { db } = f.server;
  const { member, boss } = f.alpha;
  const gone = (who) => eraseAccountData(db, who.id, '2026-12-24T00:00:00Z', 'fixture-proof-key');
  f.ok(await f.app('POST', '/api/spaces', { name: '알파 팀' }, boss.token));
  db.prepare("INSERT INTO audit (at, actor_id, actor_name, action, detail, actor_email, org) VALUES ('2026-12-01', ?, '나래', 'signup.org_auto', 'member@alpha.invalid', 'member@alpha.invalid', 'alpha.invalid')").run(member.id);
  db.prepare("INSERT INTO audit (at, action, target_id, target_name, detail, target_email, org) VALUES ('2026-12-01', 'login.account_locked', ?, '나래', 'member@alpha.invalid', 'member@alpha.invalid', 'alpha.invalid')").run(member.id);
  db.prepare("INSERT INTO audit (at, actor_id, actor_name, action, space_name, detail, actor_email, org) VALUES ('2026-12-01', ?, '가온', 'org.home_set', '알파 팀', 'alpha.invalid', 'boss@alpha.invalid', 'alpha.invalid')").run(boss.id);
  db.prepare("UPDATE users SET email = 'renamed@alpha.invalid' WHERE id = ?").run(member.id);
  gone(member);
  const seen = await f.list(boss.token);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM audit').all()), /member@alpha|renamed@/);
  assert.equal(seen.entries.find((e) => e.action === 'signup.org_auto').text, '삭제된 계정이 이메일 인증을 마치고 회사 관리자 승인 없이 가입했어요(회사가 바로 가입을 허용함).');
  assert.match(JSON.stringify(seen), /알파 팀/, '쓰는 사람이 있는 회사의 기록은 그대로');
  gone(boss);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM audit').all()), /alpha\.invalid|알파 팀/);
  // 앱 관리자의 기록은 빈칸 없이 읽혀요
  const all = f.ok(await f.raw('GET', '/api/admin/audit?limit=500', undefined, f.root.token)).entries;
  assert.equal(all.find((e) => e.action === 'org.admin_grant' && e.detail === '').text, '운영하는이 님이 삭제된 계정을 삭제된 도메인 회사 관리자로 지정했어요.');
  const en = f.ok(await f.raw('GET', '/api/admin/audit?limit=500', undefined, f.root.token, { 'content-language': 'en' })).entries;
  assert.ok(en.some((e) => e.text === '운영하는이 made a deleted account a company admin of a deleted domain.'), JSON.stringify(en.map((e) => e.text)));
  assert.equal((await f.list(f.beta.boss.token)).entries.length, 3, '다른 회사의 기록은 그대로');
});

test('신고한 사람의 사용을 중지할 수 있는지: 앱 관리자에게만, 자기 자신과 삭제된 계정은 빼고 알려요', async (t) => {
  const f = await fixture(t);
  const report = (target, token) => f.raw('POST', '/api/reports', { clientId: randomUUID(), kind: 'user', targetUserId: target, reason: 'spam', note: '', consent: true, consentVersion: 1 }, token).then(f.ok);
  const mine = await report(f.beta.member.id, f.alpha.boss.token);
  assert.equal('canSuspend' in mine.report || 'targetStatus' in mine.report, false, '신고한 사람에게는 주지 않음');
  await report(f.root.id, f.alpha.boss.token);
  const read = async () => (await f.raw('GET', '/api/admin/reports', undefined, f.root.token)).items.map((x) => [x.targetUserId, x.targetStatus, x.canSuspend]);
  assert.deepEqual(await read(), [[f.root.id, 'active', false], [f.beta.member.id, 'active', true]]);
  assert.equal((await f.raw('POST', `/api/admin/users/${f.root.id}`, { status: 'disabled' }, f.root.token)).error.code, 'self');
  f.ok(await f.raw('POST', `/api/admin/users/${f.beta.member.id}`, { status: 'disabled' }, f.root.token));
  assert.deepEqual((await read())[1], [f.beta.member.id, 'disabled', true]);
  for (const x of (await f.raw('GET', '/api/reports', undefined, f.alpha.boss.token)).items) assert.equal('canSuspend' in x || 'targetStatus' in x, false);
  assert.equal((await f.raw('POST', `/api/admin/users/${f.beta.member.id}`, { status: 'active' }, f.alpha.boss.token)).status, 403, '회사 관리자는 중지·다시 사용을 하지 못함');
});

test('기록의 글: 앱 관리자와 회사 관리자가 같은 글을 보고, 이름이 아닌 말에는 "님"이 붙지 않아요(모든 일, ko·en)', async (t) => {
  const f = await fixture(t);
  const { db } = f.server;
  const { default: ko } = await import('../src/i18n/ko/server.mjs');
  db.prepare('DELETE FROM audit').run();
  const add = db.prepare("INSERT INTO audit (at, actor_id, actor_name, actor_email, action, target_id, target_name, target_email, space_name, detail, org) VALUES ('2026-12-01T00:00:00Z', NULL, ?, ?, ?, NULL, ?, ?, '디자인', ?, 'alpha.invalid')");
  const WHO = { 사람: ['가온', 'boss@alpha.invalid'], 삭제: ['삭제된 계정', ''], '이름만 삭제된 계정': ['삭제된 계정', 'boss@alpha.invalid'], 빈칸: ['', ''] };
  const keys = Object.keys(ko.audit).filter((k) => !['signup_code_sent', 'room_purge_empty', 'login_account_locked'].includes(k));
  const lines = {};
  for (const [name, [who, mail]] of Object.entries(WHO)) {
    db.prepare('DELETE FROM audit').run();
    for (const key of keys) add.run(who, mail, key, who, mail, 'alpha.invalid');
    for (const lang of ['ko', 'en']) {
      const out = await f.raw('GET', '/api/admin/audit?limit=500', undefined, f.root.token, { 'content-language': lang });
      lines[`${name} ${lang}`] = Object.fromEntries(out.entries.map((e) => [e.action, e.text]));
    }
  }
  for (const [name, all] of Object.entries(lines)) for (const [key, text] of Object.entries(all)) {
    assert.doesNotMatch(text, /[{}]|undefined| {2}|^[a-z]/, `${name} ${key}`);
    if (/^삭제 ko|^빈칸 ko/.test(name)) assert.doesNotMatch(text, /님/, `${name} ${key}`);
    if (/^사람 ko/.test(name)) assert.doesNotMatch(text, /가온님(?!의)|가온이|가온의|가온을/, `${name} ${key}`);
  }
  assert.equal(lines['사람 ko'].user_approve, '가온 님이 가온님의 가입을 승인했어요.');
  assert.equal(lines['이름만 삭제된 계정 ko'].user_approve, '삭제된 계정 님이 삭제된 계정님의 가입을 승인했어요.', '메일이 남아 있으면 사람의 이름');
  assert.equal(lines['삭제 ko'].org_approve, '삭제된 계정이 삭제된 계정의 가입을 승인했어요.');
  assert.equal(lines['사람 en'].org_approve, "Company admin 가온 approved 가온's sign-up.");
  assert.equal(lines['삭제 en'].org_approve, "A deleted account approved a deleted account's sign-up.");
  assert.equal(lines['빈칸 en'].user_disable, 'Someone deactivated someone.');
});

test('같은 일은 앱 관리자와 회사 관리자에게 같은 글로 보여요', async (t) => {
  const f = await fixture(t);
  const { db } = f.server;
  db.prepare('DELETE FROM audit').run();
  f.ok(await f.raw('POST', `/api/admin/users/${f.alpha.member.id}`, { status: 'disabled' }, f.root.token));
  db.prepare("UPDATE audit SET actor_name = '가온', actor_email = 'boss@alpha.invalid'").run();
  const app = (await f.raw('GET', '/api/admin/audit', undefined, f.root.token)).entries.map((e) => e.text);
  assert.deepEqual((await f.list(f.alpha.boss.token)).entries.map((e) => e.text), app);
  assert.deepEqual(app, ['가온 님이 나래님의 사용을 중지했어요.']);
});
