// 가입 정책: 공용 메일 바로 가입(앱 관리자 스위치), 회사 기본 워크스페이스(회사 가입자 자동 추가), 회사 전용 계정(회사 워크스페이스 트리 안으로 제한).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appClient, PROTO_HEADER } from './support/client.js';
import { openDb } from '../src/db.js';

const PW = 'fixture-password';
let srv;
let base;
const sent = [];
const mailer = { transport: 'ses', from: 'ohabout <no-reply@example.com>', send: async (m) => { sent.push(m); } };
const raw = async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, ...await res.json() };
};
const app = appClient(raw);
const codeFor = (email) => { const m = [...sent].reverse().find((x) => x.to === email); return m && /(\d{6})/.exec(m.subject)[1]; };
async function signUp(email, name) {
  assert.equal((await raw('POST', '/api/signup/code', { email })).status, 200);
  await new Promise((r) => setTimeout(r, 5));
  return app('POST', '/api/signup', { email, name, password: PW, code: codeFor(email) });
}
const login = async (email) => (await app('POST', '/api/login', { email, password: PW })).token;
const T = {};
const ID = {};

before(async () => {
  srv = createRoomServer({ rateLimit: false, backupDir: '', signupCode: true, mailer, limits: { signupCodesPerIpHour: 1000, signupCodesPerEmailDay: 1000 },
    onBootstrapCode: ({ email, code }) => sent.push({ to: email, subject: `code ${code}` }) });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  const root = await signUp('root@root.example', '앱 관리자');
  ID.root = root.user.id;
  T.root = await login('root@root.example');
});
after(() => srv.close());

test('공용 메일 바로 가입: 기본은 꺼짐, 앱 관리자가 켜면 인증을 마친 공용 메일 가입은 바로 들어오고 회사는 생기지 않음', async () => {
  const settings = (await raw('GET', '/api/admin/settings', undefined, T.root)).settings;
  assert.equal(settings.publicMailAuto, false);
  assert.equal(settings.publicMailAutoAvailable, true);
  const waiting = await signUp('wait@gmail.com', '기다림');
  assert.equal(waiting.user.status, 'pending');
  assert.equal(waiting.user.approvalBy, 'app');

  assert.equal((await raw('PATCH', '/api/admin/settings', { publicMailAuto: 'yes' }, T.root)).status, 400);
  const on = await raw('PATCH', '/api/admin/settings', { publicMailAuto: true }, T.root);
  assert.equal(on.settings.publicMailAuto, true);
  const quick = await signUp('quick@naver.com', '바로');
  assert.equal(quick.user.status, 'active');
  assert.equal(quick.user.orgAdmin, false);
  assert.equal(quick.user.orgAdminCandidate, false);
  const token = await login('quick@naver.com');
  const org = await raw('GET', '/api/org', undefined, token);
  assert.equal(org.isPublic, true);
  assert.equal(org.admin, null);
  // 회사 메일은 이 스위치와 상관없이 회사 경로(대표가 없으면 앱 관리자 승인)를 따라요.
  const company = await signUp('boss@acme.example', '회사 대표');
  assert.equal(company.user.status, 'pending');
  assert.equal(company.user.orgAdminCandidate, true);
  ID.boss = company.user.id;
  const audit = await raw('GET', '/api/admin/audit', undefined, T.root);
  assert.ok(audit.entries.some((e) => e.action === 'settings.public_auto_on'));
  assert.ok(audit.entries.some((e) => e.action === 'signup.public_auto' && e.actorId === quick.user.id));
  const en = await fetch(`${base}/api/admin/audit`, { headers: { ...PROTO_HEADER, authorization: `Bearer ${T.root}`, 'content-language': 'en' } }).then((r) => r.json());
  const line = en.entries.find((e) => e.action === 'signup.public_auto');
  assert.ok(line.text && !/[가-힣]/.test(line.text.replace(/바로/g, '')), line.text);
  assert.equal((await raw('PATCH', '/api/admin/settings', { publicMailAuto: false }, T.root)).settings.publicMailAuto, false);
  assert.equal((await signUp('later@gmail.com', '나중')).user.status, 'pending');
});

test('인증번호를 받지 않는 서버는 공용 메일 바로 가입을 켤 수 없음', async () => {
  const s2 = createRoomServer({ rateLimit: false, backupDir: '', allowedDomain: 'gmail.com' });
  await new Promise((r) => s2.server.listen(0, '127.0.0.1', r));
  try {
    const b2 = `http://127.0.0.1:${s2.server.address().port}`;
    const r2 = async (method, path, body, token) => {
      const res = await fetch(b2 + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, ...await res.json() };
    };
    const c2 = appClient(r2);
    await c2('POST', '/api/signup', { email: 'first@gmail.com', name: '처음', password: PW });
    const tok = (await c2('POST', '/api/login', { email: 'first@gmail.com', password: PW })).token;
    assert.equal((await r2('GET', '/api/admin/settings', undefined, tok)).settings.publicMailAutoAvailable, false);
    const refused = await r2('PATCH', '/api/admin/settings', { publicMailAuto: true }, tok);
    assert.equal(refused.status, 409);
    assert.equal(refused.error.code, 'signup_code_off');
  } finally {
    s2.close();
  }
});

test('회사 기본 워크스페이스: 대표만 정하고, 회사 가입자는 자동으로 들어가 열쇠도 묻지 않고 받음, 지우거나 나갈 수 없음', async () => {
  assert.equal((await app('POST', `/api/admin/users/${ID.boss}`, { status: 'active' }, T.root)).status, 200);
  T.boss = await login('boss@acme.example');
  const staff = await signUp('staff@acme.example', '직원');
  assert.equal(staff.user.approvalBy, 'org');
  ID.staff = staff.user.id;
  let org = await raw('GET', '/api/org', undefined, T.boss);
  assert.equal(org.homeSpace, null);
  assert.deepEqual(org.homeChoices, []);
  assert.equal(org.settings.homeSpaceId, null);
  // 기본 워크스페이스가 없으면 회사 전용 가입을 켤 수 없어요.
  assert.equal((await raw('PATCH', '/api/org/settings', { companyOnly: true }, T.boss)).error.code, 'org_home_required');
  assert.equal((await raw('PUT', '/api/org/home', { name: '' }, T.boss)).status, 400);
  const made = await app('PUT', '/api/org/home', { name: 'ACME' }, T.boss);
  assert.equal(made.status, 200, JSON.stringify(made));
  assert.equal(made.homeSpace.name, 'ACME');
  assert.equal(made.space.orgHome, true);
  ID.home = made.homeSpace.id;
  await app.syncAll(); // 대표의 앱이 새 워크스페이스의 열쇠를 처음 만들어요(앱은 spaces.changed 를 받으면 바로 맞춤)
  org = await raw('GET', '/api/org', undefined, T.boss);
  assert.deepEqual(org.homeSpace, { id: ID.home, name: 'ACME' });
  assert.deepEqual(org.homeChoices, []);
  assert.equal((await raw('GET', '/api/org', undefined, T.root)).homeChoices, undefined);
  assert.ok((await raw('GET', '/api/org/spaces', undefined, T.boss)).spaces.some((s) => s.id === ID.home && s.home));

  // 회사 관리자가 승인하면 기본 워크스페이스 열쇠를 사람의 확인 없이 받아요(가입 증명).
  assert.equal((await app('PATCH', `/api/org/users/${ID.staff}`, { status: 'active' }, T.boss)).status, 200);
  T.staff = await login('staff@acme.example');
  await app.syncAll();
  await app.syncAll();
  const keys = await raw('GET', '/api/keys', undefined, T.staff);
  const homeKeys = keys.spaces.find((s) => s.spaceId === ID.home);
  assert.ok(homeKeys?.orgHome);
  assert.ok(homeKeys.keys.length > 0, '회사 기본 워크스페이스 열쇠를 받음');
  assert.ok(keys.spaces.find((s) => s.isDefault).keys.length > 0, '전체 워크스페이스 열쇠도 받음');
  assert.deepEqual(app.asks.filter((a) => a.targetId === ID.home).map(({ bundle, ...a }) => a), [], '사람에게 묻지 않음');

  const homeOut = (await raw('GET', '/api/spaces', undefined, T.boss)).spaces.find((s) => s.id === ID.home);
  assert.equal(homeOut.orgHome, true);
  assert.equal(homeOut.canDelete, false, '앱이 삭제 버튼을 감춤');
  const del = await raw('POST', `/api/spaces/${ID.home}/delete`, { confirm: true }, T.boss);
  assert.equal(del.error.code, 'org_home_space');
  assert.equal((await raw('DELETE', `/api/spaces/${ID.home}/members/${ID.staff}`, undefined, T.staff)).error.code, 'org_home_space');
  assert.equal((await raw('DELETE', `/api/spaces/${ID.home}/members/${ID.staff}`, undefined, T.boss)).error.code, 'org_home_space');
  // 다른 회사 사람이나 서브 관리자는 정하지 못해요.
  assert.equal((await raw('PUT', '/api/org/home', { name: '다른 이름' }, T.staff)).status, 403);
});

test('회사 전용: 켜면 기존 계정(관리자 빼고)과 새 가입자가 전체 워크스페이스에서 빠지고 회사 트리 안에서만 씀, 계정마다 다시 열 수 있음', async () => {
  // 켜기 전에 맺은 1:1 대화(전체 워크스페이스에 저장)는 회사 기본 워크스페이스로 옮겨져 계속 보여요.
  const dm = await app('POST', '/api/dm', { userId: ID.staff }, T.boss);
  assert.equal(dm.room.spaceId, (await raw('GET', '/api/spaces', undefined, T.boss)).spaces.find((s) => s.isDefault).id);
  ID.dm = dm.room.id;
  // 회사 밖 사람(공용 메일)과의 대화
  T.quick = await login('quick@naver.com');
  const outside = await app('POST', '/api/dm', { userId: ID.staff }, T.quick);
  assert.equal(outside.status, 200, JSON.stringify(outside));
  ID.outsideDm = outside.room.id;

  const on = await raw('PATCH', '/api/org/settings', { companyOnly: true }, T.boss);
  assert.equal(on.status, 200, JSON.stringify(on));
  assert.equal(on.settings.companyOnly, true);
  const mine = (await raw('GET', '/api/spaces', undefined, T.staff)).spaces;
  assert.ok(!mine.some((s) => s.isDefault), '전체 워크스페이스에서 빠짐');
  assert.ok(mine.some((s) => s.id === ID.home));
  assert.equal((await raw('GET', '/api/me', undefined, T.staff)).user.companyOnly, true);
  assert.ok((await raw('GET', '/api/spaces', undefined, T.boss)).spaces.some((s) => s.isDefault), '회사 관리자는 그대로');
  const members = (await raw('GET', '/api/org', undefined, T.boss)).members;
  assert.equal(members.find((m) => m.id === ID.staff).companyOnly, true);
  assert.equal(members.find((m) => m.id === ID.boss).companyOnly, undefined);

  const moved = await raw('GET', `/api/rooms/${ID.dm}`, undefined, T.staff);
  assert.equal(moved.status, 200, JSON.stringify(moved));
  assert.equal(moved.room.spaceId, ID.home);
  assert.equal((await raw('GET', `/api/rooms/${ID.outsideDm}`, undefined, T.staff)).status, 404, '회사 밖 사람과의 대화는 제한된 동안 안 보임');
  assert.equal((await raw('GET', `/api/rooms/${ID.outsideDm}`, undefined, T.quick)).room.dmUnavailable, true);
  assert.equal((await raw('POST', '/api/dm', { userId: ID.staff }, T.quick)).status, 404);

  // 새 가입자
  const fresh = await signUp('fresh@acme.example', '새 직원');
  assert.equal(fresh.user.companyOnly, true);
  assert.equal((await app('PATCH', `/api/org/users/${fresh.user.id}`, { status: 'active' }, T.boss)).status, 200);
  ID.fresh = fresh.user.id;
  T.fresh = await login('fresh@acme.example');
  const freshSpaces = (await raw('GET', '/api/spaces', undefined, T.fresh)).spaces;
  assert.deepEqual(freshSpaces.map((s) => s.id), [ID.home]);
  await app.syncAll();
  await app.syncAll();
  const fk = await raw('GET', '/api/keys', undefined, T.fresh);
  assert.ok(fk.spaces.find((s) => s.spaceId === ID.home).keys.length > 0, '회사 전용 계정도 기본 워크스페이스 열쇠를 받음');
  // 방을 공간 없이 만들면(예전 앱) 회사 기본 워크스페이스에 만들어요.
  const room = await app('POST', '/api/rooms', { title: '회사 전용 채널', kind: 'discussion' }, T.fresh);
  assert.equal(room.room.spaceId, ID.home);

  // 회사 트리 안(기본 워크스페이스 아래)에는 넣을 수 있고, 트리 밖 공간에는 못 넣어요.
  const team = (await app('POST', '/api/spaces', { name: '개발팀', parentId: ID.home }, T.boss)).space;
  assert.equal((await app('POST', `/api/spaces/${team.id}/members`, { userId: ID.fresh }, T.boss)).status, 200);
  const otherTop = (await app('POST', '/api/spaces', { name: '다른 최상위' }, T.boss)).space;
  const project = (await app('POST', '/api/spaces', { name: '외부 프로젝트', parentId: otherTop.id, project: true }, T.boss)).space;
  assert.equal((await app('POST', `/api/spaces/${project.id}/members`, { userId: ID.fresh }, T.boss)).status, 200, '자기 회사 공간 아래 프로젝트는 트리 안');
  assert.equal((await raw('GET', `/api/spaces/${team.id}/candidates?q=`, undefined, T.boss)).users.every((u) => u.id !== ID.fresh), true);

  // 다시 열기(대표·서브), 앱 관리자 계정은 못 바꿈
  assert.equal((await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: false }, T.staff)).status, 403);
  const open = await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: false }, T.boss);
  assert.equal(open.status, 200, JSON.stringify(open));
  assert.equal(open.user.companyOnly, false);
  assert.ok((await raw('GET', '/api/spaces', undefined, T.staff)).spaces.some((s) => s.isDefault));
  assert.equal((await raw('GET', `/api/rooms/${ID.outsideDm}`, undefined, T.staff)).status, 200, '다시 열면 회사 밖 대화가 돌아옴');
  const close = await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: true }, T.boss);
  assert.equal(close.user.companyOnly, true);
  assert.ok(!(await raw('GET', '/api/spaces', undefined, T.staff)).spaces.some((s) => s.isDefault));

  // 끄면 새 가입자는 전처럼 전체 워크스페이스에도 들어가고, 이미 제한한 계정은 그대로예요.
  assert.equal((await raw('PATCH', '/api/org/settings', { companyOnly: false }, T.boss)).settings.companyOnly, false);
  const late = await signUp('late@acme.example', '나중 직원');
  assert.equal(late.user.companyOnly, false);
  assert.equal((await raw('GET', '/api/me', undefined, T.staff)).user.companyOnly, true);

  const audit = (await raw('GET', '/api/admin/audit', undefined, T.root)).entries;
  assert.ok(audit.every((e) => !['org.company_only_on', 'org.scope_close', 'org.home_set'].includes(e.action)), '회사 안의 일은 앱 관리자 감사 기록에 싣지 않음');
});

test('회사 전용 가장자리: 1:1 대화는 회사 트리 안으로만 옮기고, 트리 밖 공간의 마지막 관리자는 넘기며, 관리자는 제한하지 않음', async () => {
  // staff 는 위 시험에서 회사 전용으로 닫혀 있어요. 다시 연 다음 회사 밖 사람과 함께 쓰는 여러 회사 프로젝트를 만들어요.
  assert.equal((await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: false }, T.staff)).status, 403);
  assert.equal((await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: false }, T.boss)).status, 200);
  const def = (await raw('GET', '/api/spaces', undefined, T.staff)).spaces.find((s) => s.isDefault).id;
  // staff 를 서브 관리자로 올렸다 내리면(관리자는 회사 전용이 아님) 공간을 만들 수 있어요.
  assert.equal((await raw('PATCH', `/api/org/admins/${ID.staff}`, { sub: true }, T.boss)).status, 200);
  const shared = (await app('POST', '/api/spaces', { name: '같이 쓰는 프로젝트', parentId: def, project: true }, T.staff)).space;
  assert.equal((await app('POST', `/api/spaces/${shared.id}/members`, { userId: (await raw('GET', '/api/me', undefined, T.quick)).user.id }, T.staff)).status, 200);
  // 서브 관리자는 회사 전용으로 바꿀 수 없어요(회사 관리자는 회사 밖 공간을 만들 수 있어 제한이 새요).
  assert.equal((await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: true }, T.boss)).status, 403);
  assert.equal((await raw('GET', '/api/org', undefined, T.boss)).members.find((m) => m.id === ID.staff).canScope, false);
  assert.equal((await raw('PATCH', `/api/org/admins/${ID.staff}`, { sub: false }, T.boss)).status, 200);

  // 회사 밖 사람과의 대화는 전체 워크스페이스에 있어요. 닫으면 함께 쓰는 회사 밖 프로젝트로 옮기지 않고 숨겨요.
  const close = await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: true }, T.boss);
  assert.equal(close.status, 200, JSON.stringify(close));
  const quickView = await raw('GET', `/api/rooms/${ID.outsideDm}`, undefined, T.quick);
  assert.equal(quickView.room.spaceId, def, '회사 밖 프로젝트로 옮기지 않음');
  assert.equal((await raw('GET', `/api/rooms/${ID.outsideDm}`, undefined, T.staff)).status, 404);
  // 마지막 관리자였던 회사 밖 프로젝트는 남은 사람에게 관리자를 넘겨요.
  const left = await raw('GET', `/api/spaces/${shared.id}/members`, undefined, T.quick);
  assert.equal(left.status, 200, JSON.stringify(left));
  assert.ok(left.members.some((m) => m.spaceAdmin), '관리자 없는 공간이 남지 않음');
  // 회사 전용 계정은 회사 트리 밖에 공간을 만들지 못해요.
  assert.equal((await raw('POST', '/api/spaces', { name: '밖', parentId: def, project: true }, T.staff)).status, 403);
  // 다시 열면 숨겼던 대화가 돌아와요.
  assert.equal((await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: false }, T.boss)).status, 200);
  assert.equal((await raw('GET', `/api/rooms/${ID.outsideDm}`, undefined, T.staff)).status, 200);
  // 서브 관리자로 올리면 회사 전용이 풀려요.
  assert.equal((await raw('PATCH', `/api/org/users/${ID.staff}/scope`, { companyOnly: true }, T.boss)).status, 200);
  assert.equal((await raw('PATCH', `/api/org/admins/${ID.staff}`, { sub: true }, T.boss)).status, 200);
  assert.equal((await raw('GET', '/api/me', undefined, T.staff)).user.companyOnly, false);
  assert.ok((await raw('GET', '/api/spaces', undefined, T.staff)).spaces.some((s) => s.isDefault));
});

test('DB: 다시 열어도 회사 전용 계정을 전체 워크스페이스에 넣지 않음', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ohabout-org-only-')), 'rooms.db');
  let db = openDb(path);
  const add = db.prepare(`INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, created_at, org_only)
    VALUES (?, ?, 'h', 's', 1, 'p', 'e', 'sp', 'es', 'x', ?)`);
  const only = Number(add.run('only@acme.example', 'only', 1).lastInsertRowid);
  const open = Number(add.run('open@acme.example', 'open', 0).lastInsertRowid);
  const def = db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  db.prepare('DELETE FROM space_members WHERE space_id = ?').run(def);
  db.close();
  db = openDb(path);
  const member = (id) => !!db.prepare('SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ?').get(def, id);
  assert.equal(member(only), false);
  assert.equal(member(open), true);
  db.close();
});
