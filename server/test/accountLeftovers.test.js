// 탈퇴한 사람을 가리키는 채로 남는 값(accountLeftovers.js): 혼자 쓰던 회사·워크스페이스의 이름, 옛 메일의 접속 기록, 안내 줄에 적힌 이름.
// 다른 사람이 남은 회사와 워크스페이스의 것은 한 칸도 바뀌지 않아야 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { configFromEnv, createRoomServer } from '../src/server.js';
import { countAccountLeftovers, sweepAccountLeftovers } from '../src/accountLeftovers.js';
import { eraseAccountData, openDb } from '../src/db.js';
import { appClient, PROTO_HEADER } from './support/client.js';
import { leftovers } from './support/leftovers.mjs';

const PW = 'fixture-password';
const AT = '2026-12-26T00:00:00.000Z';
const T = '2026-01-01T00:00:00.000Z';
const CLI = fileURLToPath(new URL('../src/accountLeftovers.js', import.meta.url));

async function fixture(t) {
  const server = createRoomServer({ allowedDomain: '', rateLimit: false, backupDir: '', requestLog: 'off' });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw, { approve: 'grant' });
  const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  const login = async (email) => ok(await app('POST', '/api/login', { email, password: PW })).token;
  const signup = async (email, name) => ok(await app('POST', '/api/signup', { email, name, password: PW })).user;
  const root = { ...await signup('root@operator.invalid', '운영하는이') };
  root.token = await login(root.email);
  // 앱 관리자가 승인해 회사의 대표가 되는 사람(그 도메인의 첫 가입자)
  const boss = async (email, name) => {
    const u = await signup(email, name);
    ok(await app('POST', `/api/admin/users/${u.id}`, { status: 'active' }, root.token));
    return { ...u, token: await login(email) };
  };
  const colleague = async (email, name, by) => {
    const u = await signup(email, name);
    ok(await raw('PATCH', `/api/org/users/${u.id}`, { status: 'active' }, by.token));
    return { ...u, token: await login(email) };
  };
  return { server, db: server.db, raw, app, ok, login, signup, root, boss, colleague };
}
const found = (db, ...words) => leftovers(db, { words });

test('혼자 쓰던 회사 사람이 탈퇴하면 도메인·워크스페이스·채널 이름이 DB 어디에도 남지 않고, 같은 도메인의 다음 사람이 처음처럼 시작해요', async (t) => {
  const f = await fixture(t);
  const solo = await f.boss('only@solo.invalid', '혼자쓰는이');
  f.ok(await f.app('PUT', '/api/org/home', { name: '혼자홈' }, solo.token));
  const team = f.ok(await f.app('POST', '/api/spaces', { name: '혼자둘째', description: '혼자설명' }, solo.token)).space;
  f.ok(await f.app('POST', '/api/spaces', { name: '혼자아래', parentId: team.id, project: true }, solo.token)); // 회사가 적히지 않는 프로젝트
  f.ok(await f.app('POST', '/api/rooms', { title: '혼자채널', description: '혼자채널설명', kind: 'discussion', spaceId: team.id }, solo.token));
  f.ok(await f.raw('PATCH', '/api/org/settings', { companyOnly: true }, solo.token));
  f.db.prepare("UPDATE org_settings SET auto_approve = 1 WHERE domain = 'solo.invalid'").run();
  f.db.prepare("INSERT INTO svc_google_orgs (org, client_hint, testing, secret_enc, updated_at) VALUES ('solo.invalid', '1234…', 0, '잠근값', 1)").run();
  f.db.prepare("INSERT INTO known_logins (email, ip, at) VALUES ('before@solo.invalid', '192.0.2.1', ?)").run(T); // 운영자가 메일을 바꿔 준 사람의 옛 메일
  assert.ok(Object.keys(found(f.db, 'solo.invalid', '혼자')).length >= 5, '지우기 전에는 있음');

  assert.equal(f.server.eraseAccount(solo.id, AT), true);
  assert.deepEqual(found(f.db, 'solo.invalid', '혼자'), {});
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);

  // 다시 가입: 앞사람의 설정(회사 전용·바로 가입·기본 워크스페이스·Google 연결)을 물려받지 않고, 첫 가입자로 회사 관리자가 돼요
  const next = await f.signup('next@solo.invalid', '새사람');
  assert.deepEqual([next.status, next.approvalBy, next.orgAdminCandidate], ['pending', 'app', true]);
  assert.equal(f.db.prepare('SELECT org_only FROM users WHERE id = ?').get(next.id).org_only, 0);
  f.ok(await f.app('POST', `/api/admin/users/${next.id}`, { status: 'active' }, f.root.token));
  const token = await f.login('next@solo.invalid');
  const org = f.ok(await f.raw('GET', '/api/org', undefined, token));
  assert.equal(f.db.prepare('SELECT org_admin FROM users WHERE id = ?').get(next.id).org_admin, 1);
  assert.deepEqual([org.settings.companyOnly, org.settings.autoApprove, org.settings.homeSpaceId], [false, false, null]);
  assert.deepEqual(f.ok(await f.raw('GET', '/api/org/spaces', undefined, token)).spaces, []);
  assert.deepEqual(f.ok(await f.raw('GET', '/api/spaces', undefined, token)).spaces.map((s) => s.isDefault), [true]);
  f.ok(await f.app('PUT', '/api/org/home', { name: '새홈' }, token));
  const second = await f.signup('second@solo.invalid', '둘째');
  assert.deepEqual([second.status, second.approvalBy, second.orgAdminCandidate], ['pending', 'org', false]);
});

test('다른 사람이 남은 회사와 워크스페이스의 것은 그대로예요(승인 대기·사용 중지된 동료, 다른 회사에서 온 손님도 사람이에요)', async (t) => {
  const f = await fixture(t);
  const boss = await f.boss('boss@alpha.invalid', '가온');
  const mate = await f.colleague('mate@alpha.invalid', '나래', boss);
  f.ok(await f.app('PUT', '/api/org/home', { name: '알파홈' }, boss.token));
  const own = f.ok(await f.app('POST', '/api/spaces', { name: '알파빈방' }, boss.token)).space;
  f.db.prepare("INSERT INTO svc_google_orgs (org, client_hint, testing, secret_enc, updated_at) VALUES ('alpha.invalid', '1234…', 0, '잠근값', 1)").run();
  // 혼자 쓰던 회사의 워크스페이스에 다른 회사 손님이 있음
  const solo = await f.boss('only@solo.invalid', '혼자쓰는이');
  const shared = f.ok(await f.app('POST', '/api/spaces', { name: '함께쓰는곳' }, solo.token)).space;
  f.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 1, ?)').run(shared.id, mate.id, T);
  const room = f.ok(await f.app('POST', '/api/rooms', { title: '함께쓰는채널', kind: 'discussion', spaceId: shared.id }, solo.token)).room;

  const tables = ['spaces', 'org_settings', 'svc_google_orgs'];
  const dump = () => tables.map((n) => JSON.stringify(f.db.prepare(`SELECT * FROM ${n}${n === 'spaces' ? " WHERE name != '함께쓰는곳'" : ''}`).all()).replace(/"(key_stale|updated_by)":[^,}]+,?/g, ''));
  const before = dump();
  f.db.prepare("UPDATE users SET status = 'pending' WHERE id = ?").run(mate.id);
  f.server.eraseAccount(boss.id, AT); // 남은 동료는 승인 대기뿐
  assert.deepEqual(dump(), before);
  assert.equal(f.db.prepare('SELECT name FROM spaces WHERE id = ?').get(own.id).name, '알파빈방', '회사가 남아 있으면 구성원이 없는 워크스페이스도 둠');

  f.server.eraseAccount(solo.id, AT);
  const kept = f.db.prepare('SELECT name, org, deleted_at FROM spaces WHERE id = ?').get(shared.id);
  assert.deepEqual({ ...kept }, { name: '함께쓰는곳', org: 'solo.invalid', deleted_at: null }, '손님이 남은 워크스페이스는 그대로');
  assert.equal(f.db.prepare('SELECT title FROM rooms WHERE id = ?').get(room.id).title, '함께쓰는채널');
});

test('구성원이 모두 떠난 워크스페이스는, 떠난 손님과의 1:1 대화 줄이 남아 있어도 닿을 수 없는 곳이에요. 대화는 남고 이름만 지워요', async (t) => {
  const f = await fixture(t), solo = await f.boss('only@solo.invalid', '혼자쓰는이'), guest = await f.boss('guest@alpha.invalid', '손님');
  const { id } = f.ok(await f.app('POST', '/api/spaces', { name: '혼자둘째' }, solo.token)).space;
  const dm = f.ok(await f.app('POST', '/api/dm', { userId: guest.id }, solo.token)).room.id;
  f.db.prepare('UPDATE rooms SET space_id = ? WHERE id = ?').run(id, dm); // 손님은 이 워크스페이스에 있다가 빠짐(1:1 대화의 구성원 줄은 남음)
  f.server.eraseAccount(solo.id, AT);
  assert.equal(f.db.prepare('SELECT name FROM spaces WHERE id = ?').get(id).name, '');
  assert.deepEqual(f.db.prepare('SELECT user_id FROM members WHERE room_id = ?').all(dm).map((r) => r.user_id), [guest.id]);
});

const google = (db, org) => db.prepare("INSERT INTO svc_google_orgs (org, client_hint, testing, secret_enc, updated_at) VALUES (?, '1234…', 0, '잠근값', 1)").run(org);
const googles = (db) => db.prepare('SELECT org FROM svc_google_orgs ORDER BY org').all().map((r) => r.org);

test('승인된 적 없이 거절된 신청자만 남은 회사는 비어 있는 회사예요. 다음 가입자가 앞사람의 비밀값과 워크스페이스를 이어받지 않아요', async (t) => {
  const f = await fixture(t);
  const solo = await f.boss('only@solo.invalid', '혼자쓰는이');
  f.ok(await f.app('PUT', '/api/org/home', { name: '혼자홈' }, solo.token));
  f.ok(await f.app('POST', '/api/spaces', { name: '혼자둘째' }, solo.token));
  google(f.db, 'solo.invalid');
  const no = await f.signup('no@solo.invalid', '거절된이'); // 승인 전에도 회사 기본 워크스페이스의 구성원 줄이 생겨요
  assert.ok(f.db.prepare("SELECT 1 FROM space_members m JOIN spaces s ON s.id = m.space_id WHERE s.name = '혼자홈' AND m.user_id = ?").get(no.id));
  f.ok(await f.raw('PATCH', `/api/org/users/${no.id}`, { status: 'rejected' }, solo.token));

  f.server.eraseAccount(solo.id, AT);
  assert.deepEqual(found(f.db, '혼자', '잠근값'), {});
  assert.deepEqual([googles(f.db), f.db.prepare('SELECT domain FROM org_settings').all()], [[], []]);
  assert.equal(f.db.prepare('SELECT email FROM users WHERE id = ?').get(no.id).email, 'no@solo.invalid', '거절된 사람의 계정은 그대로');
  const next = await f.signup('next@solo.invalid', '새사람');
  f.ok(await f.app('POST', `/api/admin/users/${next.id}`, { status: 'active' }, f.root.token));
  assert.deepEqual(f.ok(await f.raw('GET', '/api/org/spaces', undefined, await f.login('next@solo.invalid'))).spaces, []);
});

test('사용 중지된 동료가 남은 회사: 설정과 워크스페이스는 두고 Google 연결의 비밀값만 지워요. 거절됐다가 다시 쓰게 된 적이 있으면 동료예요', async (t) => {
  const f = await fixture(t);
  const [a, b] = [await f.boss('boss@alpha.invalid', '가온'), await f.boss('boss@beta.invalid', '나래')];
  const mate = await f.colleague('mate@alpha.invalid', '동료', a);
  const back = await f.signup('back@beta.invalid', '돌아온이');
  f.ok(await f.raw('PATCH', `/api/org/users/${back.id}`, { status: 'rejected' }, b.token));
  f.ok(await f.app('POST', `/api/admin/users/${back.id}`, { status: 'active' }, f.root.token));
  for (const [boss, name, off] of [[a, '알파홈', mate], [b, '베타홈', back]]) {
    f.ok(await f.app('PUT', '/api/org/home', { name }, boss.token));
    google(f.db, boss.email.split('@')[1]);
    f.ok(await f.app('POST', `/api/admin/users/${off.id}`, { status: 'disabled' }, f.root.token));
    f.server.eraseAccount(boss.id, AT);
  }
  assert.deepEqual(googles(f.db), []);
  assert.deepEqual(f.db.prepare('SELECT domain FROM org_settings ORDER BY domain').all().map((r) => r.domain), ['alpha.invalid', 'beta.invalid']);
  assert.deepEqual(f.db.prepare('SELECT name, org, deleted_at FROM spaces WHERE is_default = 0 ORDER BY id').all().map((r) => Object.values(r)), [['알파홈', 'alpha.invalid', null], ['베타홈', 'beta.invalid', null]]);
});

test('운영자가 메일 도메인을 바꾸는 중인 회사: 옛 도메인의 마지막 동료가 탈퇴해도 옛 설정이 남고, 대표까지 탈퇴하면 함께 지워요', async (t) => {
  const f = await fixture(t);
  const boss = await f.boss('boss@before.invalid', '가온');
  const mate = await f.colleague('mate@before.invalid', '나래', boss);
  f.ok(await f.app('PUT', '/api/org/home', { name: '옛홈' }, boss.token));
  f.ok(await f.app('POST', '/api/spaces', { name: '옛빈곳' }, boss.token));
  google(f.db, 'before.invalid');
  f.db.prepare("UPDATE users SET email = 'boss@after.invalid' WHERE id = ?").run(boss.id); // 대표만 먼저 바꿈
  const dump = () => JSON.stringify([f.db.prepare('SELECT * FROM org_settings').all(), googles(f.db), f.db.prepare('SELECT id, name, org, deleted_at FROM spaces').all()]);
  const before = dump();
  f.server.eraseAccount(mate.id, AT);
  assert.equal(dump(), before);
  f.server.eraseAccount(boss.id, AT);
  assert.deepEqual(found(f.db, '옛홈', '옛빈곳', '잠근값'), {});
  assert.deepEqual([googles(f.db), f.db.prepare('SELECT domain FROM org_settings').all()], [[], []]);
});

test('앱 관리자가 대표를 회수하며 바로 가입을 끈 것은 그 회사 사람이라는 증거가 아니에요', async (t) => {
  const f = await fixture(t);
  const solo = await f.boss('only@solo.invalid', '혼자쓰는이');
  f.ok(await f.app('PUT', '/api/org/home', { name: '혼자홈' }, solo.token));
  f.db.prepare("UPDATE org_settings SET auto_approve = 1 WHERE domain = 'solo.invalid'").run();
  f.ok(await f.app('POST', `/api/admin/users/${solo.id}`, { orgAdmin: false }, f.root.token));
  assert.equal(f.db.prepare("SELECT updated_by FROM org_settings WHERE domain = 'solo.invalid'").get().updated_by, f.root.id);
  f.server.eraseAccount(solo.id, AT);
  assert.deepEqual(found(f.db, 'solo.invalid', '혼자홈'), {});
});

test('다른 사람의 안내 줄과 질문에 적힌 이름은 지우고, 줄과 남은 사람의 이름은 그대로 둬요', async (t) => {
  const f = await fixture(t);
  const boss = await f.boss('boss@alpha.invalid', '가온');
  const [gone, stay] = [await f.colleague('gone@alpha.invalid', '떠나는이', boss), await f.colleague('stay@alpha.invalid', '남는이', boss)];
  const room = f.ok(await f.app('POST', '/api/rooms', { title: '함께', kind: 'discussion' }, boss.token)).room;
  const put = f.db.prepare("INSERT INTO messages (room_id, kind, author_id, author_is_ai, author_role, body, key_version, meta, created_at) VALUES (?, ?, ?, 0, '', ?, 0, ?, ?)");
  const add = (kind, body, meta) => Number(put.run(room.id, kind, boss.id, body, JSON.stringify(meta), T).lastInsertRowid);
  const G = { id: gone.id, name: '떠나는이' };
  const S = { id: stay.id, name: '남는이' };
  const rows = {
    removed: add('system', '채널에서 내보내졌어요.', { event: 'member_removed', by: G }),
    removedByStay: add('system', '채널에서 내보내졌어요.', { event: 'member_removed', by: S }),
    stage: add('system', '진행 단계를 ‘개발’로 넘겼어요.', { event: 'stage', from: { id: 'a', label: '기획', owner: G }, to: { id: 'b', label: '개발' }, by: boss.id }),
    accepted: add('system', '‘개발’ 단계를 맡았어요.', { event: 'stage_assign', action: 'accepted', mode: 'fresh', stage: { id: 'b', label: '개발' }, by: boss.id, previous: G }),
    bot: add('system', '떠나는이님의 서비스 봇', { event: 'service_bot', action: 'remove', bot: { id: 1, name: '알림이' }, owner: G }),
    question: add('question', '잠긴 본문', { targets: [{ userId: gone.id, name: '떠나는이', role: '', ai: 'none' }, { userId: stay.id, name: '남는이', role: '', ai: 'none' }], needsDecision: true }),
  };
  const read = (id) => { const m = f.db.prepare('SELECT body, meta, body_rev, deleted FROM messages WHERE id = ?').get(id); return { ...m, meta: JSON.parse(m.meta) }; };
  const other = read(rows.removedByStay);
  f.server.eraseAccount(gone.id, AT);
  assert.deepEqual(found(f.db, '떠나는이', 'gone@'), {});
  assert.deepEqual(read(rows.removedByStay), other);
  assert.deepEqual(read(rows.removed).meta, { event: 'member_removed', by: { id: gone.id, name: '' } });
  assert.equal(read(rows.removed).body, '채널에서 내보내졌어요.');
  assert.deepEqual(read(rows.stage).meta.from, { id: 'a', label: '기획', owner: { id: gone.id, name: '' } });
  assert.deepEqual(read(rows.accepted).meta.previous, { id: gone.id, name: '' });
  assert.match(read(rows.bot).body, /알림이/);
  const q = read(rows.question);
  assert.deepEqual(q.meta.targets.map((x) => x.name), ['삭제된 계정', '남는이']);
  assert.deepEqual([q.body, q.body_rev, q.deleted], ['잠긴 본문', 0, 0], '질문의 판 번호는 올리지 않음(올리면 받은 판정이 옛 질문의 것이 됨)');
});

test('이름이 적힌 줄을 좁혀 찾아도 전체를 훑은 것과 같아요(번호가 앞부분만 같은 사람, SQLite 가 다시 쓴 줄, 재료가 깨진 줄 포함)', (t) => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const people = [1, 2, 12, 21, 120, 121, 212, 1200];
  for (const id of people) addUser(db, id, `u${id}@gmail.com`, 'active');
  addUser(db, 9999, 'author@gmail.com', 'active');
  const home = db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  db.prepare("INSERT INTO rooms (id, title, description, kind, visibility, stage, archived, created_by, created_at, updated_at, space_id) VALUES (1, 't', '', 'discussion', 'private', NULL, 0, 9999, ?, ?, ?)").run(T, T, home);
  let seed = 20261226;
  const pick = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const some = () => { const id = people[pick(people.length)]; return { id, name: `이름${id}` }; };
  const put = db.prepare("INSERT INTO messages (room_id, kind, author_id, author_is_ai, author_role, body, key_version, meta, created_at, deleted) VALUES (1, ?, 9999, 0, '', '글', 0, ?, ?, ?)");
  const shapes = [
    () => ['system', { event: 'member_removed', by: some() }], () => ['system', { event: 'stage', from: { id: 'a', label: '기획', owner: some() }, to: { id: 'b', label: '개발' }, by: 9999 }],
    () => ['system', { event: 'stage_assign', action: 'accepted', mode: 'fresh', stage: { id: 'b', label: '개발' }, by: 9999, previous: some() }],
    () => ['system', { event: 'service_bot', action: 'remove', bot: { id: 1 + pick(200), name: '알림이' }, owner: some() }], () => ['system', { event: 'flow', on: true, by: some() }],
    () => ['question', { targets: Array.from({ length: 1 + pick(3) }, some).map(({ id, name }) => ({ userId: id, name, role: '', ai: 'none' })), needsDecision: pick(2) === 1 }],
    () => ['question', { quotes: [some()] }], () => ['chat', { targets: [{ userId: people[0], name: '그대로' }], by: some() }],
  ];
  for (let i = 0; i < 4000; i++) {
    const [kind, meta] = shapes[pick(shapes.length)]();
    put.run(kind, kind !== 'system' || pick(100) ? JSON.stringify(meta) : '{"event":"member_removed","by":{"id":12', T, pick(20) ? 0 : 1);
  }
  db.exec("UPDATE messages SET meta = CASE WHEN json_valid(meta) THEN json_set(meta, '$.again', 1) ELSE meta END WHERE id % 7 = 0");
  const rows = () => db.prepare('SELECT id, kind, meta, deleted FROM messages').all();
  for (const gone of [12, 1, 1200]) {
    // 전체 훑기: 모든 줄을 읽어 자리마다 견줌
    const want = rows().map(({ id, kind, meta, deleted }) => {
      let m;
      try { m = JSON.parse(meta); } catch { return [id, meta]; }
      if (deleted) return [id, meta];
      const spots = kind === 'question' ? (m.targets || []).map((x) => [x, x.userId, '삭제된 계정'])
        : kind === 'system' ? [{ member_removed: m.by, stage: m.from?.owner, stage_assign: m.previous, service_bot: m.owner }[m.event]].filter(Boolean).map((x) => [x, x.id, '']) : [];
      let hit = false;
      for (const [x, id2, name] of spots) if (id2 === gone) { x.name = name; hit = true; }
      return [id, hit ? JSON.stringify(m) : meta];
    });
    const before = rows();
    assert.ok(want.filter(([, meta], i) => meta !== before[i].meta).length > 100, '바뀔 줄이 넉넉히 있음');
    assert.equal(eraseAccountData(db, gone, AT, 'fixture-proof-key'), true);
    assert.deepEqual(rows().map((r) => [r.id, r.meta]), want, `사람 ${gone}`);
  }
});

test('GitHub 개인 계정에 설치한 기록은 주인 없는 줄까지 지우고, 회사 설치와 남의 것은 둬요', async (t) => {
  const f = await fixture(t);
  const [a, b] = [await f.boss('a@alpha.invalid', '가온'), await f.boss('b@beta.invalid', '나래')];
  const ident = f.db.prepare("INSERT INTO ext_identities (provider, ext_id, user_id, how, label, verified_at) VALUES ('github', ?, ?, 'oauth', ?, 1)");
  ident.run('101', a.id, '@gaon-dev'); ident.run('202', b.id, '@narae-dev');
  const put = f.db.prepare('INSERT INTO svc_gh_installs (connection_id, installation_id, user_id, account, account_type, account_id, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, 1, 1)');
  put.run(1, 0, 'gaon-dev', 'User', '101'); put.run(1, a.id, 'gaon-dev', 'User', '101');
  put.run(2, 0, 'narae-dev', 'User', '202'); put.run(3, 0, 'some-company', 'Organization', '101');
  f.server.eraseAccount(a.id, AT);
  assert.deepEqual(f.db.prepare('SELECT account FROM svc_gh_installs ORDER BY installation_id').all().map((r) => r.account), ['narae-dev', 'some-company']);
});

test('기록에서 되살린 DB 를 다시 지울 때 끝난 로그인의 기기 이름도 남기지 않아요', (t) => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  addUser(db, 1, 'gone@alpha.invalid', 'active');
  addUser(db, 2, 'stay@alpha.invalid', 'active');
  const end = db.prepare("INSERT INTO ended_sessions (token, reason, at, user_id, sid, client, device, label, install) VALUES (?, 'logout', ?, ?, ?, 'mac', 'd', ?, 'i')");
  end.run('t1', T, 1, 's1', '떠나는이의 MacBook'); end.run('t2', T, 2, 's2', '남는이의 MacBook');
  assert.equal(eraseAccountData(db, 1, AT, 'fixture-proof-key'), true);
  assert.deepEqual(found(db, 'MacBook').ended_sessions.map((r) => r.token), ['t2']);
  assert.deepEqual({ ...db.prepare("SELECT reason, user_id, label FROM ended_sessions WHERE token = 't1'").get() }, { reason: 'logout', user_id: null, label: null }, '까닭과 해시는 남김');
});

// ---------- 서버를 켤 때 한 번

function addUser(db, id, email, status) {
  db.prepare("INSERT INTO users (id, email, name, title, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at) VALUES (?, ?, ?, '', '', '', 0, 'pk', '', 'spk', '', ?, 0, ?)")
    .run(id, status === 'deleted' ? `#deleted:${id}` : email, status === 'deleted' ? '삭제된 계정' : `이름${id}`, status, T);
}
// 이 정리가 없던 서버가 남긴 DB(사용 중지된 사람만 남은 stopped.invalid 는 Google 연결의 비밀값만 치워요). 1·2: 이미 탈퇴함(solo.invalid 를 혼자 쓰던 사람과 공개 메일을 쓰던 사람), 나머지는 남은 사람
function pastDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'leftovers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'rooms.db');
  const db = openDb(file);
  addUser(db, 1, '', 'deleted'); addUser(db, 2, '', 'deleted');
  addUser(db, 3, 'boss@renamed.invalid', 'active'); // 운영자가 회사 도메인을 바꿔 줌(전에는 before.invalid)
  addUser(db, 7, 'no@refused.invalid', 'disabled'); addUser(db, 8, 'maybe@unsure.invalid', 'disabled'); // 승인된 적 없이 거절된 사람, 거절됐지만 채널에 들어간 적이 있는 사람
  addUser(db, 4, 'wait@waiting.invalid', 'pending'); addUser(db, 5, 'off@stopped.invalid', 'disabled'); addUser(db, 6, 'live@gmail.com', 'active');
  const space = db.prepare('INSERT INTO spaces (id, name, description, is_default, created_by, created_at, org, deleted_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?)');
  const member = db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)');
  const room = db.prepare("INSERT INTO rooms (id, title, description, kind, visibility, stage, archived, created_by, created_at, updated_at, space_id) VALUES (?, ?, '설명', ?, 'private', NULL, 1, 1, ?, ?, ?)");
  space.run(101, '지울홈', '지울설명', 1, T, 'solo.invalid', null);
  space.run(102, '지울프로젝트', '', 2, T, '', null);
  room.run(1, '지울채널', 'discussion', T, T, 101);
  space.run(103, '지울거절홈', '', 1, T, 'refused.invalid', null); member.run(103, 7, T); // 가입할 때 생긴 구성원 줄
  // 지우면 안 되는 것
  space.run(210, '모르면 남은 사람', '', 1, T, 'unsure.invalid', null);
  space.run(201, '손님이 남음', '', 1, T, 'solo.invalid', null); member.run(201, 6, T);
  space.run(202, '도메인을 바꾼 회사', '', 3, T, 'before.invalid', null);
  space.run(203, '승인 대기만 남은 회사', '', 1, T, 'waiting.invalid', null);
  space.run(204, '중지된 사람만 남은 회사', '', 1, T, 'stopped.invalid', null);
  space.run(205, '지운 표시만 한 곳', '', 1, T, '', T); member.run(205, 6, T); // 되살릴 수 있어야 함
  space.run(206, '채널에 사람이 남음', '', 1, T, '', null);
  room.run(2, '남은 대화', 'discussion', T, T, 206); db.prepare("INSERT INTO members (room_id, user_id, role, ai, joined_at) VALUES (2, 6, '', 'none', ?), (2, 8, '', 'none', ?)").run(T, T);
  space.run(207, '살아 있는 사람이 만든 빈 곳', '', 6, T, '', null);
  space.run(208, '기록 없이 도메인을 바꾼 회사', '', 3, T, 'made.invalid', null);
  space.run(209, '기록에만 옛 도메인이 남은 회사', '', 1, T, 'logged.invalid', null);
  room.run(3, '남은 채널', 'discussion', T, T, 201);
  const org = db.prepare('INSERT INTO org_settings (domain, auto_approve, updated_at, updated_by, company_only) VALUES (?, 1, ?, ?, 1)');
  org.run('solo.invalid', T, null); org.run('before.invalid', T, 3); org.run('waiting.invalid', T, null); org.run('stopped.invalid', T, null); org.run('set.invalid', T, 3); org.run('refused.invalid', T, null); org.run('unsure.invalid', T, null);
  const google = db.prepare("INSERT INTO svc_google_orgs (org, client_hint, testing, secret_enc, updated_at) VALUES (?, '', 0, '', 1)");
  for (const d of ['solo.invalid', 'before.invalid', 'waiting.invalid', 'stopped.invalid']) google.run(d);
  const audit = db.prepare('INSERT INTO audit (at, actor_id, actor_name, actor_email, action, target_id, target_name, target_email, space_id, space_name, detail, org) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  audit.run(T, 3, '이름3', 'boss@renamed.invalid', 'org.admin_grant', 1, '삭제된 계정', '', null, '', 'solo.invalid', '');
  audit.run(T, 1, '삭제된 계정', '', 'signup.org_auto', null, '', '', null, '', 'before-change@solo.invalid', '');
  audit.run(T, 3, '이름3', 'boss@before.invalid', 'org.home_set', null, '', '', 202, '도메인을 바꾼 회사', 'before.invalid', 'before.invalid');
  audit.run(T, 6, '이름6', 'live@gmail.com', 'signup.public_auto', null, '', '', null, '', 'live@gmail.com', '');
  audit.run(T, null, '', '', 'login.new_device', 3, '이름3', 'boss@logged.invalid', null, '', '', '');
  audit.run(T, 1, '삭제된 계정', '', 'org.reject', 7, '이름7', 'no@refused.invalid', null, '', '', 'refused.invalid');
  audit.run(T, 1, '삭제된 계정', '', 'org.reject', 8, '이름8', 'maybe@unsure.invalid', null, '', '', 'unsure.invalid');
  audit.run(T, 6, '이름6', 'live@gmail.com', 'user.disable', 5, '이름5', 'off@stopped.invalid', null, '', '', 'stopped.invalid');
  const known = db.prepare('INSERT INTO known_logins (email, ip, at) VALUES (?, ?, ?)');
  const seen = new Date().toISOString(); // 오래된 접속 기록은 서버가 켜질 때 따로 지움
  known.run('before-change@solo.invalid', '192.0.2.1', seen); known.run('live@gmail.com', '192.0.2.2', seen); known.run('off@stopped.invalid', '192.0.2.3', seen);
  const note = db.prepare("INSERT INTO messages (id, room_id, kind, author_id, author_is_ai, author_role, body, key_version, meta, created_at) VALUES (?, 3, 'system', 6, 0, '', '채널에서 내보내졌어요.', 0, ?, ?)");
  note.run(11, JSON.stringify({ event: 'member_removed', by: { id: 1, name: '지울이름' } }), T);
  note.run(12, JSON.stringify({ event: 'member_removed', by: { id: 3, name: '남을이름' } }), T);
  // 1.0.97 은 투표를 삭제해도 누가 무엇을 골랐는지를 남겼어요
  const poll = db.prepare("INSERT INTO messages (id, room_id, kind, author_id, author_is_ai, author_role, body, key_version, meta, created_at, deleted) VALUES (?, 3, 'chat', 6, 0, '', ?, 1, '{\"poll\":{\"n\":2}}', ?, ?)");
  poll.run(21, '', T, 1); poll.run(22, '', T, 0); poll.run(23, 'v1.locked', T, 0); // 삭제한 투표, 아무도 읽을 수 없어 내용을 지운 투표, 남은 투표
  const vote = db.prepare('INSERT INTO poll_votes (message_id, user_id, choice, created_at) VALUES (?, ?, ?, ?)');
  vote.run(21, 6, 0, T); vote.run(21, 3, 1, T); vote.run(22, 6, 0, T); vote.run(23, 6, 1, T);
  const react = db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)');
  react.run(21, 6, '👍', T); react.run(22, 6, '👍', T); react.run(23, 6, '👍', T);
  const mark = db.prepare('INSERT INTO bookmarks (user_id, room_id, message_id, at, off) VALUES (?, 3, ?, 5, ?)'); // 북마크를 모르는 1.0.97 로 되돌린 사이 탈퇴
  mark.run(1, 23, 0); mark.run(1, 24, 1); mark.run(3, 23, 0); mark.run(5, 23, 1);
  return { file, db };
}
const rowsOf = (list) => list.filter((x) => x.rows).map((x) => `${x.table}:${x.what}:${x.rows}`);
const EXPECTED = ['org_settings:delete:2', 'svc_google_orgs:delete:2', 'rooms:clear:1', 'spaces:clear:3', 'audit:clear:1', 'audit:clear:2', 'known_logins:delete:1', 'bookmarks:delete:2', 'poll_votes:delete:3', 'reactions:delete:2', 'messages:clear:1'];
const everything = (db) => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]));

test('세기만 하는 길은 아무것도 바꾸지 않고, 켤 때 치우는 것과 수가 같아요', (t) => {
  const { file, db } = pastDb(t);
  const before = everything(db);
  assert.deepEqual(rowsOf(countAccountLeftovers(db)), EXPECTED);
  assert.deepEqual(countAccountLeftovers(db).find((x) => x.table === 'spaces').ids, [101, 102, 103]);
  const said = execFileSync(process.execPath, ['--no-warnings', CLI, '--count'], { env: { ...process.env, ROOM_DB: file }, encoding: 'utf8' });
  assert.deepEqual(said.trim().split('\n').map((l) => l.split('\t')).filter((l) => l[2] !== '0').map((l) => l.slice(0, 3).join(':')), EXPECTED);
  assert.match(said, /^spaces\tclear\t3\t101,102,103$/m);
  assert.doesNotMatch(said, /지울|solo\.invalid|refused|이름/, '운영 화면에 이름이나 도메인을 찍지 않음');
  assert.throws(() => execFileSync(process.execPath, ['--no-warnings', CLI], { env: { ...process.env, ROOM_DB: file }, stdio: 'pipe' }));
  assert.equal(everything(db), before);
  assert.deepEqual(rowsOf(sweepAccountLeftovers(db)), EXPECTED);
  assert.deepEqual(found(db, '지울', 'before-change@'), {});
  assert.deepEqual(db.prepare('SELECT message_id FROM poll_votes').all().map((r) => r.message_id), [23], '남은 투표의 표는 그대로');
  assert.deepEqual(db.prepare('SELECT user_id AS id FROM bookmarks ORDER BY id').all().map((r) => r.id), [3, 5], '남은 사람의 북마크는 그대로');
  assert.equal(sweepAccountLeftovers(db), null);
  db.prepare("UPDATE messages SET deleted = 1, body = '' WHERE id = 23").run(); // 옛 서버로 되돌린 사이 삭제한 투표(탈퇴한 사람은 늘지 않음)
  assert.deepEqual([rowsOf(sweepAccountLeftovers(db)), sweepAccountLeftovers(db)], [['poll_votes:delete:1', 'reactions:delete:1'], null]);
  db.close();
});

test('켤 때 치우기: 남은 사람이 있는 것은 한 칸도 바뀌지 않고, 한 번 하면 다시 하지 않아요', async (t) => {
  const { file, db } = pastDb(t);
  const keep = () => JSON.stringify([
    db.prepare('SELECT * FROM spaces WHERE id > 200 OR is_default = 1').all(), db.prepare("SELECT * FROM org_settings WHERE domain NOT IN ('solo.invalid', 'refused.invalid')").all(),
    db.prepare("SELECT * FROM svc_google_orgs WHERE org NOT IN ('solo.invalid', 'stopped.invalid')").all(), db.prepare('SELECT * FROM rooms WHERE id > 1').all(),
    db.prepare('SELECT * FROM messages WHERE id = 12').all(), db.prepare("SELECT * FROM audit WHERE id > 2 AND org != 'refused.invalid' AND target_id IS NOT 7").all(),
    db.prepare("SELECT * FROM known_logins WHERE email != 'before-change@solo.invalid'").all(), db.prepare('SELECT * FROM users').all(), db.prepare('SELECT * FROM space_members').all(),
  ]);
  const start = async (options) => { const s = createRoomServer({ dbPath: file, rateLimit: false, backupDir: '', requestLog: 'off', purgeEmptyRooms: false, ...options }); await s.close(); s.db.close(); };
  await start({ sweepLeftovers: false });
  assert.deepEqual(rowsOf(countAccountLeftovers(db)), EXPECTED, 'ROOM_ACCOUNT_LEFTOVERS=0 이면 그대로');
  const settled = keep(); // 켜질 때마다 하는 일(전체 워크스페이스 구성원 채우기 등)이 끝난 뒤와 견줌
  await start();
  assert.deepEqual(rowsOf(countAccountLeftovers(db)), []);
  assert.equal(keep(), settled);
  assert.deepEqual({ ...db.prepare('SELECT name, description, org, deleted_at IS NOT NULL AS gone FROM spaces WHERE id = 101').get() }, { name: '', description: '', org: '', gone: 1 });
  assert.deepEqual({ ...db.prepare('SELECT title, description FROM rooms WHERE id = 1').get() }, { title: '', description: '' });
  assert.equal(sweepAccountLeftovers(db), null);
  // 이 정리를 모르는 옛 서버로 되돌린 사이에 탈퇴한 사람이 있으면 다시 한 번
  db.prepare("INSERT INTO org_settings (domain, auto_approve, updated_at, updated_by) VALUES ('late.invalid', 0, ?, NULL)").run(T);
  assert.equal(sweepAccountLeftovers(db), null);
  addUser(db, 9, '', 'deleted');
  assert.deepEqual(rowsOf(sweepAccountLeftovers(db)), ['org_settings:delete:1']);
  db.close();
});

test('치우다 실패하면 아무것도 바꾸지 않고, 서버는 떠서 다음에 다시 해요', async (t) => {
  const { file, db } = pastDb(t);
  db.exec("CREATE TRIGGER stop_sweep BEFORE UPDATE ON messages BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  const s = createRoomServer({ dbPath: file, rateLimit: false, backupDir: '', requestLog: 'off', purgeEmptyRooms: false });
  await s.close(); s.db.close();
  assert.deepEqual(rowsOf(countAccountLeftovers(db)), EXPECTED);
  db.exec('DROP TRIGGER stop_sweep');
  assert.deepEqual(rowsOf(sweepAccountLeftovers(db)), EXPECTED);
  db.close();
});

test('배포하기 전 1.0.97 의 DB 도 셀 수 있어요(아직 없는 표와 칸은 0)', (t) => {
  const { file, db } = pastDb(t);
  db.exec('DROP INDEX IF EXISTS audit_org');
  db.exec('ALTER TABLE audit DROP COLUMN org');
  db.exec('DROP TABLE svc_google_orgs');
  db.exec('DROP TABLE ended_sessions');
  db.exec('DROP TABLE bookmarks');
  db.close();
  const old = new DatabaseSync(file, { readOnly: true });
  t.after(() => old.close());
  const rows = Object.fromEntries(countAccountLeftovers(old).map((x) => [x.table, x.rows]));
  assert.deepEqual([rows.org_settings, rows.svc_google_orgs, rows.spaces, rows.known_logins, rows.ended_sessions, rows.bookmarks, rows.messages], [2, 0, 3, 1, 0, 0, 1]);
});

test('ROOM_ACCOUNT_LEFTOVERS: 0·1 만 받고, 적지 않으면 켜짐', () => {
  const env = (extra) => ({ ROOM_DB: '/tmp/x.db', SIGNUP_EMAIL_DOMAIN: 'example.com', ...extra });
  assert.equal(configFromEnv(env({})).options.sweepLeftovers, true);
  assert.equal(configFromEnv(env({ ROOM_ACCOUNT_LEFTOVERS: '0' })).options.sweepLeftovers, false);
  assert.throws(() => configFromEnv(env({ ROOM_ACCOUNT_LEFTOVERS: 'no' })), /ROOM_ACCOUNT_LEFTOVERS/);
});
