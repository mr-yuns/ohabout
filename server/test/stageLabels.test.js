// 기본 단계·역할 이름표(Task 4.5): 서버는 저장 모양을 바꾸지 않습니다. 새 앱이 보내는 목록(기본 이름은 한국어 글자, 직접 쓴 이름은 그대로)과
// 예전 앱이 보내는 목록(이름만, 담당 역할 없음)을 모두 받고, 기본값은 예전 앱이 읽는 한국어 이름 그대로 저장합니다.
// 예전 앱이 맞추지 못하는 기본 역할 표기('Design', 'markup', 'Other')는 저장할 때 한국어 이름으로 바꿔(storedRole),
// 예전 앱·새 앱·서버가 단계 담당자를 같게 셉니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { defaultStages, normalizeStages, LEGACY_STAGES } from '../src/stages.js';
import { roleIdOf, roleText, stageIdOf, stageLabel, roleLabel, stageAssignees, stageRoles, storedRole } from '../src/stageRoles.mjs';
import { createI18n } from '../src/i18n/index.mjs';

// 이름표 이전(예전 앱)의 맞추기: roleKey 와 stageAssignees 를 그때 모양 그대로 옮겨 둡니다.
const OLD_DEV_ROLES = new Map([['fe', '프론트'], ['frontend', '프론트'], ['프론트엔드', '프론트'], ['be', '백엔드'], ['backend', '백엔드']]);
const oldRoleKey = (v) => { const key = roleText(v).toLowerCase(); return OLD_DEV_ROLES.get(key) ?? key; };
const oldAssignees = (stage, members) => {
  const wanted = new Set(stageRoles(stage).map(oldRoleKey));
  if (!wanted.size) return [];
  return members.filter((m) => m && !m.disabled && wanted.has(oldRoleKey(m.role))).map((m) => m.userId);
};

test('내장 기본값은 한국어 이름(예전 앱이 읽는 글자)으로 저장하고, 모두 기본 이름표가 있음', () => {
  for (const s of defaultStages()) {
    assert.ok(stageIdOf(s.label), s.label);
    for (const r of s.roles) assert.ok(roleIdOf(r), r);
  }
  for (const s of LEGACY_STAGES) assert.ok(stageIdOf(s.label), s.label);
});

test('storedRole: 예전 앱이 맞추지 못하는 기본 역할 표기만 한국어 이름으로, 나머지는 쓴 그대로', () => {
  for (const [typed, stored] of [['Design', '디자인'], ['design', '디자인'], ['markup', '퍼블리싱'], ['Other', '기타'], ['Planning', '기획'], ['Front-end', '프론트'], ['back-end', '백엔드']]) assert.equal(storedRole(typed), stored, typed);
  for (const same of ['fe', 'FE', 'frontend', 'Backend', 'be', 'QA', 'qa', '프론트엔드', '디자인', 'Growth', '그로스', '']) assert.equal(storedRole(same), same, same);
});

test('예전 모양(이름만)과 새 앱 모양(기본 이름 + 영어로 직접 쓴 역할)을 모두 받음', () => {
  const old = normalizeStages([{ label: '디자인' }, { label: 'BE 작업' }, { label: '완료' }]);
  assert.deepEqual(old.map((s) => [s.label, s.roles]), [['디자인', ['디자인']], ['BE 작업', ['백엔드']], ['완료', []]]);
  const now = normalizeStages([{ label: '디자인 결정', roles: ['디자인', 'Design', 'Growth'] }, { label: 'Launch', roles: ['Backend', 'markup', 'Other'] }]);
  // 'Design' 은 디자인과 같은 역할이라 하나만 남고, 예전 앱이 맞추지 못하는 표기는 한국어 이름으로, 예전 앱도 맞추는 'Backend' 와 직접 쓴 이름은 그대로
  assert.deepEqual(now.map((s) => [s.label, s.roles]), [['디자인 결정', ['디자인', 'Growth']], ['Launch', ['Backend', '퍼블리싱', '기타']]]);
  assert.ok(now.every((s) => typeof s.id === 'string' && s.id));
});

test('서버의 번역기로도 같은 이름: 기본 이름은 요청 언어로, 직접 쓴 이름은 그대로', () => {
  const en = createI18n('en').t;
  const ko = createI18n('ko').t;
  assert.equal(stageLabel({ label: '구현' }, en), 'Build');
  assert.equal(stageLabel({ label: '구현' }, ko), '구현');
  assert.equal(roleLabel('백엔드', en), 'Backend');
  assert.equal(roleLabel('Growth', en), 'Growth');
  assert.deepEqual(stageAssignees({ label: '구현', roles: ['백엔드'] }, [{ userId: 1, role: 'backend' }, { userId: 2, role: 'Growth' }]), [1]);
});

// ---------- 새 서버로 쓴 방: 구성원 역할·단계 담당 역할이 저장 이름으로 바뀌어 예전 앱과 새 앱이 같은 담당자를 셈
let srv, base, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-stagelabels-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  await srv?.close();
  rmSync(dir, { recursive: true, force: true });
});
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall);
const P = {};
const roleOf = (room, who) => srv.db.prepare('SELECT role FROM members WHERE room_id = ? AND user_id = ?').get(room, P[who].id).role;

test('새 서버로 쓴 방: 영어로 적은 역할(Design·markup·Other)은 한국어 이름으로 저장되고, 예전 앱과 새 앱의 담당자 판단이 같음', async () => {
  for (const [key, name] of [['a', 'Ann'], ['b', 'Bo'], ['c', 'Cy']]) {
    await call('POST', '/api/signup', { email: `${key}@acme.example`, name, password: 'password-test-1' });
    // 사람 준비는 aiChosen.test.js 와 같음(b 는 회사 관리자로 승인, c 는 b 가 승인)
    if (key === 'b') { const users = await call('GET', '/api/admin/users', null, P.a.token); await call('POST', `/api/admin/users/${users.users.find((u) => u.email === `${key}@acme.example`).id}`, { status: 'active', orgAdmin: true }, P.a.token); }
    if (key === 'c') { const users = await call('GET', '/api/admin/users', null, P.a.token); await rawCall('PATCH', `/api/org/users/${users.users.find((u) => u.email === `${key}@acme.example`).id}`, { status: 'active', spaceKeys: [] }, P.b.token); }
    const out = await call('POST', '/api/login', { email: `${key}@acme.example`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  const stages = [
    { label: '디자인 결정', roles: ['Design'] },
    { label: 'Markup', roles: ['markup', 'fe'] },
    { label: 'Wrap-up', roles: ['Other', 'QA'] },
  ];
  const snap = await call('POST', '/api/rooms', { title: 'Launch', kind: 'feature', visibility: 'private', ai: 'none', role: 'Design', stages, invite: [{ userId: P.b.id, role: 'markup' }, { userId: P.c.id, role: 'Front-end' }] }, P.a.token);
  const room = snap.room.id;
  assert.deepEqual(snap.room.stages.map((s) => s.roles), [['디자인'], ['퍼블리싱', 'fe'], ['기타', 'QA']]);
  assert.deepEqual([roleOf(room, 'a'), roleOf(room, 'b'), roleOf(room, 'c')], ['디자인', '퍼블리싱', '프론트']);
  // 본인이 역할을 저장(POST /api/rooms/:id/join, 앱의 "내 역할" 저장): 'Design' → '디자인', 'Other' → '기타', 예전 앱도 맞추는 'QA' 는 그대로
  await call('POST', `/api/rooms/${room}/join`, { role: 'Design', ai: 'none' }, P.a.token);
  assert.equal(roleOf(room, 'a'), '디자인');
  await call('POST', `/api/rooms/${room}/join`, { role: 'Other', ai: 'none' }, P.b.token);
  assert.equal(roleOf(room, 'b'), '기타');
  await call('POST', `/api/rooms/${room}/join`, { role: 'QA', ai: 'none' }, P.c.token);
  assert.equal(roleOf(room, 'c'), 'QA');
  // 서버가 돌려준 그대로(저장된 값)로 예전 앱과 새 앱이 담당자를 같게 셈
  const read = await call('GET', `/api/rooms/${room}`, null, P.a.token);
  for (const stage of read.room.stages) assert.deepEqual(oldAssignees(stage, read.members).sort(), stageAssignees(stage, read.members).sort(), stage.label);
  assert.deepEqual(stageAssignees(read.room.stages[0], read.members), [P.a.id]);
  assert.deepEqual(stageAssignees(read.room.stages[2], read.members).sort(), [P.b.id, P.c.id].sort());
  // 초대 링크에 적는 역할도 같은 규칙
  const link = await call('POST', `/api/rooms/${room}/invite-links`, { email: 'd@acme.example', role: 'Design' }, P.a.token);
  assert.equal(link.invite.role, '디자인');
});
