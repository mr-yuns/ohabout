// 회사(메일 도메인)·메일 인증번호·회사 관리자 시험(회사 공용 LLM 은 없앴어요)(server/deploy.md "회사와 가입 확인")
//   · 인증번호: 보내기(메일 해시만 감사 기록), 같은 메일·접속 주소 횟수 제한, 10분 만료, 5번 틀리면 무효, 이미 가입한 메일도 같은 응답
//   · 승인 경로: 공개 메일 도메인 → 앱 관리자, 회사 관리자가 없는 회사 → 앱 관리자(승인하면 회사 관리자), 회사 관리자가 있는 회사 → 회사 관리자
//   · 회사 관리자 지정·바꾸기와 승인 권한 범위, 사람 찾기 범위(전체 워크스페이스는 모두, 팀 공간은 구성원, spaceId 없는 옛 앱은 같은 회사), 회사 LLM
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient, openSocket } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { openDb } from '../src/db.js';

const PW = 'password-test-2';
const sent = []; // 서버가 보낸 메일(시험이 잡아 씀)
const mailer = { transport: 'ses', from: 'ohabout <no-reply@example.com>', send: async (m) => { sent.push(m); } };
let srv, base;
const T = {}; // 이름 → 로그인 토큰
const ID = {}; // 이름 → 사용자 번호

async function rawCall(method, path, body, token, at = base) {
  const res = await fetch(at + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
// 앱처럼 보내는 요청(비밀번호·열쇠·내용 잠금). 잠글 내용이 없는 새 경로(회사 승인·회사 LLM, PATCH 사용자)는 rawCall 로 바로 보냅니다.
const call = appClient(rawCall);
const tick = () => new Promise((r) => setImmediate(r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 마지막으로 그 주소로 보낸 인증번호
// 계정이 없는 서버의 처음 설정 번호(메일 대신 서버 로그로 남김)를 메일과 같은 모양으로 잡습니다.
const bootTo = (box) => ({ email, code }) => box.push({ to: email, subject: `[ohabout] 가입 인증번호 ${code}`, text: `처음 설정 번호 ${code}`, bootstrap: true });
const codeFor = (email) => { const m = [...sent].reverse().find((x) => x.to === email); return m && /(\d{6})/.exec(m.subject)[1]; };
// 인증번호를 받아 가입합니다(앱이 하듯).
async function signUp(email, name, at = base) {
  const r = await rawCall('POST', '/api/signup/code', { email }, null, at);
  assert.equal(r.status, 200, JSON.stringify(r));
  await tick();
  return call('POST', '/api/signup', { email, name, password: PW, code: codeFor(email) }, null, at);
}
const login = async (email) => (await call('POST', '/api/login', { email, password: PW })).token;
const userOf = async (id) => (await call('GET', '/api/admin/users', null, T.admin)).users.find((u) => u.id === id);

before(async () => {
  srv = createRoomServer({ rateLimit: false, backupDir: '', signupCode: true, mailer, onBootstrapCode: bootTo(sent), limits: { signupCodesPerIpHour: 1000 } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  const first = await signUp('admin@example.com', '앱관리자');
  assert.equal(first.user.status, 'active');
  assert.equal(first.user.isAdmin, true);
  assert.equal(first.user.approvalBy, null);
  T.admin = await login('admin@example.com');
  ID.admin = first.user.id;
});
after(() => srv.close());

test('인증번호: 보내기·건강 확인 값·이미 가입한 메일도 같은 응답·메일은 해시로만 남김', async () => {
  const h = await rawCall('GET', '/api/health');
  assert.equal(h.signupCode, true);
  assert.equal(h.orgs, true);
  sent.length = 0;
  const r = await rawCall('POST', '/api/signup/code', { email: 'New.Person@Code.Example' });
  assert.deepEqual(r, { status: 200, ok: true, expiresInSec: 600 });
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'new.person@code.example');
  assert.match(sent[0].subject, /가입 인증번호 \d{6}/);
  assert.match(sent[0].text, /10분/);
  assert.match(sent[0].text, /요청하지 않았다면 .*무시/);
  // 형식이 틀린 메일
  assert.equal((await rawCall('POST', '/api/signup/code', { email: 'nope' })).error.code, 'bad_email');
  // 감사 기록에는 메일 해시만, DB 에는 메일 원문도 번호도 없음
  const entry = (await call('GET', '/api/admin/audit', null, T.admin)).entries.find((e) => e.action === 'signup.code_sent');
  assert.match(entry.detail, /^sha256:[0-9a-f]{64}$/);
  assert.equal(entry.targetEmail, '');
  const code = /(\d{6})/.exec(sent[0].subject)[1];
  const dump = JSON.stringify([srv.db.prepare('SELECT * FROM signup_codes').all(), srv.db.prepare('SELECT * FROM signup_code_log').all(), srv.db.prepare('SELECT * FROM audit').all()]);
  assert.ok(!dump.includes('new.person@code.example'), '메일 원문이 남지 않음');
  assert.ok(!dump.includes(code), '번호 원문이 남지 않음');
  // 번호 없이 가입하면 bad_code, 이미 가입한 메일로 번호 없이 가입해도 bad_code(계정이 있는지 드러나지 않음)
  const noCode = await call('POST', '/api/signup', { email: 'new.person@code.example', name: '새사람', password: PW });
  assert.equal(noCode.status, 400);
  assert.equal(noCode.error.code, 'bad_code');
  assert.equal((await call('POST', '/api/signup', { email: 'admin@example.com', name: '흉내', password: PW, code: '123456' })).error.code, 'bad_code');
  // 맞는 번호로 가입하면 번호는 한 번만 씀
  const ok = await call('POST', '/api/signup', { email: 'new.person@code.example', name: '새사람', password: PW, code });
  assert.equal(ok.user.status, 'pending');
  ID.newPerson = ok.user.id;
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM signup_codes').get().n, 0);
});

test('인증번호: 틀리면 남은 횟수를 알리고, 5번 틀리면 맞는 번호도 받지 않음', async () => {
  const email = 'typo@code.example';
  await rawCall('POST', '/api/signup/code', { email });
  await tick();
  const code = codeFor(email);
  const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
  for (const left of [4, 3, 2, 1, 0]) {
    const r = await call('POST', '/api/signup', { email, name: '오타', password: PW, code: wrong });
    assert.equal(r.status, 400);
    assert.equal(r.error.code, 'bad_code');
    assert.equal(r.error.detail.left, left);
  }
  const late = await call('POST', '/api/signup', { email, name: '오타', password: PW, code });
  assert.equal(late.error.code, 'bad_code');
  assert.equal(late.error.detail.left, 0);
  // 모양이 틀린 번호는 횟수를 줄이지 않고 거절
  const email2 = 'shape@code.example';
  await rawCall('POST', '/api/signup/code', { email: email2 });
  await tick();
  const shaped = await call('POST', '/api/signup', { email: email2, name: '모양', password: PW, code: 'abc' });
  assert.equal(shaped.error.detail.left, 5);
});

test('인증번호: 같은 메일함의 별칭(+꼬리표·gmail 점)은 한 칸으로, IPv6 는 /64 로 묶어 세고, 서버 전체 1시간 상한', async () => {
  const at = Date.parse('2026-11-22T00:00:00Z');
  const box = [];
  const s2 = createRoomServer({ rateLimit: false, backupDir: '', signupCode: true, trustProxy: 1, clock: () => at, mailer: { send: async (m) => { box.push(m); } }, onBootstrapCode: bootTo(box), limits: { signupCodesPerIpHour: 3, signupCodesPerHour: 6 } });
  await new Promise((r) => s2.server.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.server.address().port}`;
  const ask = async (email, ip) => {
    const res = await fetch(b2 + '/api/signup/code', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', 'X-Forwarded-For': ip }, body: JSON.stringify({ email }) });
    return { status: res.status, ...(await res.json()) };
  };
  try {
    assert.equal((await ask('victim@gmail.com', '198.51.100.1')).status, 200);
    for (const alias of ['victim+1@gmail.com', 'v.i.c.t.i.m@gmail.com', 'Victim+x@googlemail.com']) {
      const r = await ask(alias, '198.51.100.2');
      assert.equal(r.status, 429, alias);
      assert.equal(r.error.code, 'too_many_codes');
    }
    // 회사 메일의 점은 다른 메일함(그대로 셈), + 꼬리표만 같은 칸
    assert.equal((await ask('a.b@corp.example', '198.51.100.3')).status, 200);
    assert.equal((await ask('ab@corp.example', '198.51.100.3')).status, 200);
    assert.equal((await ask('ab+z@corp.example', '198.51.100.4')).status, 429);
    // 같은 /64 안에서 주소를 바꿔도 접속 주소 한도(3)는 한 칸
    assert.equal((await ask('p1@corp.example', '2001:db8:1:2::1')).status, 200);
    assert.equal((await ask('p2@corp.example', '2001:db8:1:2::abcd')).status, 200);
    assert.equal((await ask('p3@corp.example', '2001:db8:1:2:ffff::9')).status, 200);
    const v6 = await ask('p4@corp.example', '2001:db8:1:2:1234::5');
    assert.equal(v6.status, 429);
    assert.equal(v6.error.code, 'too_many_codes');
    // 서버 전체 1시간 상한(6): 위에서 6번 보냈으니 새 주소·새 메일도 막힘
    const all = await ask('fresh@corp.example', '203.0.113.9');
    assert.equal(all.status, 429);
    assert.equal(all.error.code, 'too_many_codes');
    assert.match(all.error.message, /몰려/);
  } finally {
    await s2.close();
  }
});

test('인증번호: 같은 메일 1분에 1번·하루 10번, 같은 접속 주소 1시간 제한, 10분이 지나면 무효', async () => {
  let at = Date.parse('2026-11-22T00:00:00Z');
  const box = [];
  const s2 = createRoomServer({ rateLimit: false, backupDir: '', signupCode: true, clock: () => at, mailer: { send: async (m) => { box.push(m); } }, onBootstrapCode: bootTo(box), limits: { signupCodesPerIpHour: 14 } });
  await new Promise((r) => s2.server.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.server.address().port}`;
  try {
    const ask = (email) => rawCall('POST', '/api/signup/code', { email }, null, b2);
    assert.equal((await ask('limit@example.com')).status, 200);
    const fast = await ask('limit@example.com');
    assert.equal(fast.status, 429);
    assert.equal(fast.error.code, 'too_many_codes');
    for (let i = 2; i <= 10; i += 1) {
      at += 61e3;
      assert.equal((await ask('limit@example.com')).status, 200, `${i}번째`);
    }
    at += 61e3;
    assert.equal((await ask('limit@example.com')).error.code, 'too_many_codes'); // 하루 10번
    // 이미 가입한 메일: 같은 응답, 메일은 보내지 않음
    at += 61e3;
    const c0 = appClient((m, p, b, t) => rawCall(m, p, b, t, b2));
    await ask('first@example.com');
    await tick();
    assert.equal((await c0('POST', '/api/signup', { email: 'first@example.com', name: '처음', password: PW, code: /(\d{6})/.exec(box.at(-1).subject)[1] })).user.status, 'active');
    at += 61e3;
    const before = box.length;
    assert.deepEqual(await ask('first@example.com'), { status: 200, ok: true, expiresInSec: 600 });
    await tick();
    assert.equal(box.length, before);
    // 같은 접속 주소: 1시간에 14번(이 서버의 한도). 위에서 12번 썼으므로 두 번 더 되고 그다음은 막힘
    assert.equal((await ask('a@example.com')).status, 200);
    assert.equal((await ask('b@example.com')).status, 200);
    assert.equal((await ask('c@example.com')).error.code, 'too_many_codes');
    // 하루가 지나면 다시 됨
    at += 86400e3;
    assert.equal((await ask('limit@example.com')).status, 200);
    await tick();
    const code = /(\d{6})/.exec(box.at(-1).subject)[1];
    // 10분 지나면 맞는 번호도 무효
    at += 601e3;
    const c2 = appClient((m, p, b, t) => rawCall(m, p, b, t, b2));
    const expired = await c2('POST', '/api/signup', { email: 'limit@example.com', name: '늦음', password: PW, code });
    assert.equal(expired.error.code, 'bad_code');
    assert.equal(expired.error.detail.left, 0);
    // 메일 확인을 끈 서버는 번호를 받지 않음
    const off = createRoomServer({ rateLimit: false, backupDir: '' });
    await new Promise((r) => off.server.listen(0, '127.0.0.1', r));
    const b3 = `http://127.0.0.1:${off.server.address().port}`;
    assert.equal((await rawCall('GET', '/api/health', null, null, b3)).signupCode, false);
    assert.equal((await rawCall('POST', '/api/signup/code', { email: 'x@example.com' }, null, b3)).error.code, 'code_off');
    await off.close();
  } finally {
    await s2.close();
  }
});

test('승인 경로: 공개 메일 도메인은 앱 관리자, 회사 관리자가 없는 회사의 신청자는 후보, 있는 회사는 회사 관리자', async () => {
  // 공개 메일 도메인
  const g = await signUp('g1@gmail.com', '지메일하나');
  assert.equal(g.user.status, 'pending');
  assert.equal(g.user.approvalBy, 'app');
  assert.equal(g.user.orgAdminCandidate, false);
  assert.equal(g.user.domain, 'gmail.com');
  ID.g1 = g.user.id;
  // 회사 관리자가 없는 회사(acme.example): 두 사람 모두 후보
  const boss = await signUp('boss@acme.example', '보스');
  const cand2 = await signUp('cand2@acme.example', '후보둘');
  for (const r of [boss, cand2]) {
    assert.equal(r.user.approvalBy, 'app');
    assert.equal(r.user.orgAdminCandidate, true);
  }
  ID.boss = boss.user.id;
  ID.cand2 = cand2.user.id;
  // 앱 관리자 목록에도 회사 정보가 실림
  const listed = await userOf(ID.boss);
  assert.equal(listed.domain, 'acme.example');
  assert.equal(listed.orgAdminCandidate, true);
  assert.equal(listed.orgAdmin, false);
  // 앱 관리자가 후보를 승인하면 회사 관리자가 됨
  const ok = await rawCall('POST', `/api/admin/users/${ID.boss}`, { status: 'active', orgAdmin: true }, T.admin);
  assert.equal(ok.user.status, 'active');
  assert.equal(ok.user.orgAdmin, true);
  assert.equal(ok.user.orgAdminCandidate, false);
  // 이미 관리자가 생긴 회사의 다른 후보는 일반 구성원으로 승인(PATCH 도 같음)
  T.boss = await login('boss@acme.example');
  const second = await rawCall('PATCH', `/api/org/users/${ID.cand2}`, { status: 'active', spaceKeys: [] }, T.boss);
  assert.equal(second.user.status, 'active');
  assert.equal(second.user.orgAdmin, false);
  // 이제 acme.example 의 새 신청은 회사 관리자가 승인
  const dev = await signUp('dev@acme.example', '개발자');
  assert.equal(dev.user.approvalBy, 'org');
  assert.equal(dev.user.orgAdminCandidate, false);
  ID.dev = dev.user.id;
  T.boss = await login('boss@acme.example');
  T.cand2 = await login('cand2@acme.example');
  const me = (await call('GET', '/api/me', null, T.boss)).user;
  assert.equal(me.orgAdmin, true);
  assert.equal(me.domain, 'acme.example');
  const org = await call('GET', '/api/org', null, T.boss);
  assert.deepEqual({ ...org, members: undefined }, {
    status: 200, domain: 'acme.example', isPublic: false, admin: { id: ID.boss, name: '보스' },
    admins: [{ id: ID.boss, name: '보스', email: 'boss@acme.example', role: 'main' }],
    me: { orgAdmin: true, orgRole: 'main', canAppoint: true }, settings: { autoApprove: false, autoApproveAvailable: true, companyOnly: false, homeSpaceId: null, toolMarket: '' }, homeSpace: null, homeChoices: [], members: undefined, audit: true,
  });
  assert.deepEqual(org.members.map((u) => u.id).sort(), [ID.boss, ID.cand2].sort(), '서브 관리자로 정할 수 있는 같은 회사 사람');
  assert.ok(org.members.every((u) => u.photoV === 0 && u.faceV === 0 && u.tone === null && !('photo' in u)), '얼굴을 그릴 색·사진 번호·얼굴 번호(사진 자체는 아님)');
  const plain = await call('GET', '/api/org', null, T.cand2);
  assert.deepEqual(plain.me, { orgAdmin: false, orgRole: null, canAppoint: false });
  assert.equal(plain.members, undefined, '관리자가 아니면 구성원 목록을 주지 않음');
  const audit = (await call('GET', '/api/admin/audit', null, T.admin)).entries;
  assert.ok(srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'org.admin_grant' AND target_id = ? AND detail = ?").get(ID.boss, 'acme.example')?.found);
  // 앱 관리자 감사 기록에는 앱 관리자가 한 회사 관리자 지정·회수만 보이고, 회사 안에서 한 org.* 기록은 숨겨요.
  assert.ok(audit.some((e) => e.action === 'org.admin_grant' && e.targetId === ID.boss && e.actorId === ID.admin));
  assert.ok(audit.every((e) => !e.action.startsWith('org.') || e.actorId === ID.admin), JSON.stringify(audit.filter((e) => e.action.startsWith('org.'))));
});

test('회사 관리자 승인 권한 범위: 자기 회사의 org 신청만 승인·거절하고, 앱 관리자 권한은 없음', async () => {
  // 새 신청이 오면 회사 관리자의 소켓에 알림
  const sock = await openSocket(WebSocket, base, T.boss);
  const dev2 = await signUp('dev2@acme.example', '개발자둘');
  ID.dev2 = dev2.user.id;
  await wait(50);
  const note = sock.events.find((e) => e.type === 'notify' && e.kind === 'org_pending');
  assert.ok(note, JSON.stringify(sock.events));
  assert.equal(note.count, 2);
  assert.equal(note.name, '개발자둘');
  sock.close();
  // 다른 회사·공개 메일·후보는 목록에 없음
  const other = await signUp('lee@other.example', '다른회사');
  ID.lee = other.user.id;
  const pending = (await call('GET', '/api/org/pending', null, T.boss)).users;
  assert.deepEqual(pending.map((u) => u.id).sort(), [ID.dev, ID.dev2].sort());
  assert.deepEqual(Object.keys(pending[0]).sort(), ['createdAt', 'email', 'id', 'name', 'title']);
  // 회사 관리자가 아닌 사람은 못 봄, 회사 관리자는 앱 관리자 API 를 못 씀
  assert.equal((await call('GET', '/api/org/pending', null, T.cand2)).status, 403);
  assert.equal((await rawCall('PATCH', `/api/org/users/${ID.dev}`, { status: 'active' }, T.cand2)).error.code, 'not_org_admin');
  assert.equal((await call('GET', '/api/admin/users', null, T.boss)).status, 403);
  assert.equal((await call('POST', `/api/admin/users/${ID.dev}`, { status: 'active' }, T.boss)).status, 403);
  // 다른 회사·공개 메일 신청은 없는 사람처럼 404
  assert.equal((await rawCall('PATCH', `/api/org/users/${ID.lee}`, { status: 'active' }, T.boss)).status, 404);
  assert.equal((await rawCall('PATCH', `/api/org/users/${ID.g1}`, { status: 'active' }, T.boss)).status, 404);
  assert.equal((await rawCall('PATCH', `/api/org/users/${ID.newPerson}`, { status: 'active' }, T.boss)).status, 404); // 같은 회사지만 후보(앱 관리자 승인)
  assert.equal((await rawCall('PATCH', `/api/org/users/${ID.dev}`, { status: 'disabled' }, T.boss)).error.code, 'bad_status');
  // 승인과 거절
  const ok = await rawCall('PATCH', `/api/org/users/${ID.dev}`, { status: 'active' }, T.boss);
  assert.equal(ok.user.status, 'active');
  const no = await rawCall('PATCH', `/api/org/users/${ID.dev2}`, { status: 'rejected' }, T.boss);
  assert.equal(no.user.status, 'disabled');
  assert.equal((await rawCall('PATCH', `/api/org/users/${ID.dev}`, { status: 'rejected' }, T.boss)).error.code, 'not_pending');
  // 앱 관리자의 가입 신청 목록에서 누른 거절(from: 'pending')은 그사이 승인된 사람을 사용 중지하지 않아요. 옛 앱(from 없음)은 그대로예요.
  assert.equal((await rawCall('POST', `/api/admin/users/${ID.dev}`, { status: 'disabled', from: 'pending' }, T.admin)).error.code, 'not_pending');
  assert.equal((await userOf(ID.dev)).status, 'active');
  assert.equal((await call('POST', '/api/login', { email: 'dev2@acme.example', password: PW })).error.code, 'disabled');
  T.dev = await login('dev@acme.example');
  assert.ok(T.dev);
  const audit = (await call('GET', '/api/admin/audit', null, T.admin)).entries;
  assert.ok(audit.every((e) => !e.action.startsWith('org.') || e.actorId === ID.admin), '회사 안에서 한 org.* 기록은 앱 관리자 감사 기록에 없음');
  const orgAudit = srv.db.prepare('SELECT action, actor_id AS actorId, target_id AS targetId FROM audit').all();
  assert.ok(orgAudit.some((e) => e.action === 'org.approve' && e.actorId === ID.boss && e.targetId === ID.dev));
  assert.ok(orgAudit.some((e) => e.action === 'org.reject' && e.actorId === ID.boss && e.targetId === ID.dev2));
  // 회사 사람의 신청은 앱 관리자에게 알리지 않고 대기 수에도 넣지 않으며, 앱 관리자는 승인·거절할 수 없음(전체 목록에는 보임)
  const adminSock = await openSocket(WebSocket, base, T.admin);
  const late = await signUp('dev3@acme.example', '개발자셋');
  await wait(50);
  assert.ok(!adminSock.events.some((e) => e.type === 'notify' && e.kind === 'pending'), JSON.stringify(adminSock.events));
  adminSock.close();
  const list = (await call('GET', '/api/admin/users', null, T.admin)).users;
  const lateRow = list.find((u) => u.id === late.user.id);
  assert.equal(lateRow.status, 'pending');
  assert.equal(lateRow.approvalBy, 'org');
  const appPending = list.filter((u) => u.status === 'pending' && u.approvalBy !== 'org').length;
  assert.equal((await call('GET', '/api/admin/settings', null, T.admin)).settings.pendingUsers, appPending);
  assert.equal((await call('GET', '/api/rooms', null, T.admin)).pendingUsers, appPending);
  for (const status of ['active', 'disabled']) {
    const r = await call('POST', `/api/admin/users/${late.user.id}`, { status }, T.admin);
    assert.equal(r.status, 403);
    assert.equal(r.error.code, 'org_approval');
  }
  assert.equal((await rawCall('PATCH', `/api/admin/users/${late.user.id}`, { status: 'active' }, T.admin)).error.code, 'org_approval');
  assert.equal((await rawCall('PATCH', `/api/org/users/${late.user.id}`, { status: 'active' }, T.boss)).user.status, 'active');
  // 이미 쓰는 사람의 중지·다시 사용은 앱 관리자가 그대로 함
  assert.equal((await call('POST', `/api/admin/users/${late.user.id}`, { status: 'disabled' }, T.admin)).user.status, 'disabled');
  assert.equal((await call('POST', `/api/admin/users/${late.user.id}`, { status: 'active' }, T.admin)).user.status, 'active');
});

test('회사 관리자 지정·바꾸기: 한 회사에 한 명, 공개 메일 도메인은 안 됨, 승인 전에는 안 됨', async () => {
  const set = await call('POST', `/api/admin/users/${ID.dev}`, { orgAdmin: true }, T.admin);
  assert.equal(set.status, 403);
  assert.deepEqual((await call('GET', '/api/org', null, T.cand2)).admin, { id: ID.boss, name: '보스' });
  assert.equal((await rawCall('PATCH', `/api/org/admins/main/${ID.dev}`, {}, T.boss)).user.orgAdmin, true);
  assert.deepEqual((await call('GET', '/api/org', null, T.cand2)).admin, { id: ID.dev, name: '개발자' });
  assert.equal((await rawCall('PATCH', `/api/org/admins/main/${ID.boss}`, {}, T.dev)).user.orgAdmin, true);
  // 공개 메일 도메인, 승인 전, 잘못된 값
  const pub = await call('POST', `/api/admin/users/${ID.g1}`, { orgAdmin: true }, T.admin);
  assert.equal(pub.status, 400);
  assert.equal(pub.error.code, 'public_domain');
  assert.equal((await call('POST', `/api/admin/users/${ID.lee}`, { orgAdmin: true }, T.admin)).error.code, 'not_active');
  assert.equal((await call('POST', `/api/admin/users/${ID.boss}`, { orgAdmin: 'yes' }, T.admin)).error.code, 'bad_setting');
  const audit = (await call('GET', '/api/admin/audit', null, T.admin)).entries;
  assert.ok(audit.every((e) => !e.action.startsWith('org.') || e.actorId === ID.admin), '회사 안에서 한 org.* 기록은 앱 관리자 감사 기록에 없음');
  const orgAudit = srv.db.prepare('SELECT action, target_id AS targetId FROM audit').all();
  assert.ok(orgAudit.some((e) => e.action === 'org.admin_revoke' && e.targetId === ID.boss));
  assert.ok(orgAudit.some((e) => e.action === 'org.admin_grant' && e.targetId === ID.dev));
});

test('사람 찾기: 같은 회사만, 메일 주소 전체면 다른 회사 한 명, 공개 메일 도메인은 서로 안 보임, 앱 관리자도 같은 규칙', async () => {
  // 다른 회사(other.example) 승인, 공개 메일 두 사람 승인
  await call('POST', `/api/admin/users/${ID.lee}`, { status: 'active' }, T.admin);
  await call('POST', `/api/admin/users/${ID.g1}`, { status: 'active' }, T.admin);
  const g2 = await signUp('g2@gmail.com', '지메일둘');
  ID.g2 = g2.user.id;
  await call('POST', `/api/admin/users/${ID.g2}`, { status: 'active' }, T.admin);
  for (const [k, email] of [['lee', 'lee@other.example'], ['g1', 'g1@gmail.com'], ['g2', 'g2@gmail.com']]) T[k] = await login(email);
  const names = async (token, query = '') => (await call('GET', `/api/users?q=${encodeURIComponent(query)}`, null, token)).users.map((u) => u.email).sort();
  assert.deepEqual(await names(T.boss), ['boss@acme.example', 'cand2@acme.example', 'dev3@acme.example', 'dev@acme.example']);
  assert.deepEqual(await names(T.lee), ['lee@other.example']);
  assert.deepEqual(await names(T.g1), []);
  assert.deepEqual(await names(T.g1, 'g2@gmail'), []);
  assert.deepEqual(await names(T.admin), ['admin@example.com']); // 앱 관리자도 같은 회사만
  // 메일 주소 전체(대소문자 무시)면 그 한 명
  assert.deepEqual(await names(T.boss, 'LEE@other.example'), ['lee@other.example']);
  assert.deepEqual(await names(T.g1, 'g2@gmail.com'), ['g2@gmail.com']);
  assert.deepEqual(await names(T.boss, 'dev2@acme.example'), []); // 중지된 계정은 나오지 않음
  // 사용자 관리는 그대로 모두 보임
  assert.ok((await call('GET', '/api/admin/users', null, T.admin)).users.some((u) => u.email === 'lee@other.example'));
});

test('전체 워크스페이스에서는 회사와 상관없이 모두 보임: 구성원·사진·접속·1:1 대화·초대·열쇠 이름', async () => {
  const all = (await call('GET', '/api/spaces', null, T.cand2)).spaces.find((s) => s.isDefault);
  // 전체 워크스페이스 구성원·memberIds 에 다른 회사·공개 메일 사람도 있음
  const memberRows = (await call('GET', `/api/spaces/${all.id}/members`, null, T.cand2)).members;
  for (const id of [ID.lee, ID.g1, ID.admin, ID.boss]) assert.ok(memberRows.some((m) => m.id === id), String(id));
  // 다른 회사·공개 메일 사람은 이름·직함만, 메일 주소는 빈 값(팀 공간·채널을 함께 쓰지 않음). 같은 회사는 그대로
  for (const id of [ID.lee, ID.g1, ID.admin]) assert.equal(memberRows.find((m) => m.id === id).email, '', String(id));
  assert.ok(memberRows.find((m) => m.id === ID.lee).name);
  assert.equal(memberRows.find((m) => m.id === ID.boss).email, 'boss@acme.example');
  assert.ok(all.memberIds.includes(ID.lee));
  assert.ok((await call('GET', '/api/spaces', null, T.g2)).spaces.find((s) => s.isDefault).memberIds.includes(ID.g1), '공개 메일끼리도 보임');
  // 사람 찾기·초대 목록: 전체 워크스페이스 spaceId 로는 다른 회사 사람까지 모두, spaceId 없는 옛 앱은 같은 회사만
  const inAllRows = (await call('GET', `/api/users?q=&spaceId=${all.id}&limit=100`, null, T.cand2)).users;
  const inAll = inAllRows.map((u) => u.id);
  for (const id of [ID.lee, ID.g1, ID.g2, ID.admin, ID.boss]) assert.ok(inAll.includes(id), String(id));
  assert.deepEqual(inAllRows.filter((u) => u.email).map((u) => u.email).sort(), ['boss@acme.example', 'cand2@acme.example', 'dev3@acme.example', 'dev@acme.example'], '메일 주소는 같은 회사만');
  // 메일 주소로 검색해도 다른 회사 사람은 걸리지 않고, 메일 주소 전체를 넣으면 그 한 명이 메일 주소와 함께
  assert.ok(!(await call('GET', `/api/users?q=other.example&spaceId=${all.id}&limit=100`, null, T.cand2)).users.some((u) => u.email), '메일 일부로 모으기');
  assert.deepEqual((await call('GET', `/api/users?q=lee@other.example&spaceId=${all.id}`, null, T.g2)).users.map((u) => u.email), ['lee@other.example']);
  assert.equal((await call('GET', `/api/users?q=&spaceId=${all.id}&limit=100`, null, T.g2)).users.find((u) => u.id === ID.lee).email, 'lee@other.example', '찾은 뒤에는 목록에도 메일 주소');
  // 사진
  assert.equal((await call('GET', `/api/users/${ID.lee}/photo`, null, T.cand2)).status, 200);
  assert.equal((await call('GET', `/api/users/${ID.boss}/photo`, null, T.cand2)).status, 200);
  // 접속 중인 사람
  const s1 = await openSocket(WebSocket, base, T.lee);
  const onlineRows = (await call('GET', '/api/online', null, T.cand2)).users;
  assert.ok(onlineRows.some((u) => u.id === ID.lee));
  assert.equal(onlineRows.find((u) => u.id === ID.lee).email, '');
  // 열쇠: 이름도 보임
  const keyUser = (await call('GET', `/api/keys/users?ids=${ID.lee}`, null, T.cand2)).users[0];
  assert.ok(keyUser.name);
  assert.ok(keyUser.publicKey);
  const keyMembers = (await call('GET', `/api/spaces/${all.id}/keys/members`, null, T.cand2)).members;
  assert.ok(keyMembers.find((m) => m.userId === ID.lee).name);
  assert.equal(keyMembers.find((m) => m.userId === ID.boss).name, '보스');
  // 1:1 대화·방 초대: 메일 주소로 찾지 않아도 됨
  assert.ok((await call('POST', '/api/dm', { userId: ID.lee }, T.cand2)).room);
  // 1:1 대화를 함께 쓰면 메일 주소도 보임
  assert.equal((await call('GET', `/api/users?q=&spaceId=${all.id}&limit=100`, null, T.cand2)).users.find((u) => u.id === ID.lee).email, 'lee@other.example');
  const room = (await call('POST', '/api/rooms', { title: '함께', invite: [{ userId: ID.lee }, { userId: ID.boss }] }, T.cand2)).room;
  const roomMembers = (await call('GET', `/api/rooms/${room.id}`, null, T.cand2)).members.map((m) => m.userId);
  assert.ok(roomMembers.includes(ID.lee) && roomMembers.includes(ID.boss));
  assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: ID.g1 }, T.cand2)).status, 200);
  assert.equal((await call('GET', `/api/users/${ID.cand2}/photo`, null, T.lee)).status, 200);
  // 없는 사용자·중지된 계정은 그대로 막힘
  assert.equal((await call('POST', '/api/dm', { userId: 999999 }, T.cand2)).status, 404);
  assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: 999999 }, T.cand2)).status, 404);
  // 옛 앱처럼 spaceId 없이 찾으면 같은 회사만
  assert.ok(!(await call('GET', '/api/users?q=', null, T.cand2)).users.some((u) => u.id === ID.lee));
  // 접속 알림: 전체 워크스페이스를 함께 쓰는 모두에게 감
  const sBoss = await openSocket(WebSocket, base, T.boss);
  const sG1 = await openSocket(WebSocket, base, T.g1);
  const sCand = await openSocket(WebSocket, base, T.cand2);
  await wait(80);
  assert.ok(s1.events.some((e) => e.type === 'presence' && e.userId === ID.cand2), '다른 회사 사람');
  assert.ok(sG1.events.some((e) => e.type === 'presence' && e.userId === ID.cand2), '공개 메일 사람');
  assert.ok(sBoss.events.some((e) => e.type === 'presence' && e.userId === ID.cand2), '같은 회사');
  for (const s of [s1, sBoss, sG1, sCand]) s.close();
});

test('팀 공간은 그 공간 구성원만: 사람 찾기는 구성원만, 회사 워크스페이스에는 같은 회사 사람만, 여러 회사 프로젝트는 모두', async () => {
  const all = (await call('GET', '/api/spaces', null, T.boss)).spaces.find((s) => s.isDefault);
  const space = (await call('POST', '/api/spaces', { name: '협업' }, T.boss)).space;
  assert.equal((await call('POST', `/api/spaces/${space.id}/members`, { userId: ID.dev, isAdmin: true }, T.boss)).status, 200);
  // 회사 워크스페이스: 다른 회사 사람은 넣을 수 없고, 후보에도 없음
  assert.equal((await call('POST', `/api/spaces/${space.id}/members`, { userId: ID.lee }, T.boss)).error.code, 'org_space_member');
  assert.equal((await call('POST', `/api/spaces/${space.id}/members`, { userId: ID.g1 }, T.boss)).error.code, 'org_space_member');
  const ids = async (token) => (await call('GET', `/api/users?q=&spaceId=${space.id}&limit=100`, null, token)).users.map((u) => u.id).sort();
  assert.deepEqual(await ids(T.boss), [ID.boss, ID.dev].sort());
  assert.equal((await call('GET', `/api/users?q=&spaceId=${space.id}`, null, T.g1)).status, 404, '구성원이 아니면 공간 목록을 못 봄');
  assert.equal((await call('GET', `/api/spaces/${space.id}/members`, null, T.g1)).status, 404);
  const cands = (await call('GET', `/api/spaces/${space.id}/candidates?q=`, null, T.boss)).users.map((u) => u.id);
  assert.ok(cands.includes(ID.cand2) && !cands.includes(ID.lee) && !cands.includes(ID.g1) && !cands.includes(ID.admin), cands.join(','));
  assert.deepEqual((await call('GET', `/api/spaces/${space.id}/candidates?q=lee@other.example`, null, T.boss)).users, [], '메일 주소 전체로도 다른 회사 사람은 못 넣음');
  // 팀 공간 채널은 그 공간 구성원만 초대됨
  const room = (await call('POST', '/api/rooms', { title: '팀 채널', spaceId: space.id }, T.boss)).room;
  assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: ID.lee }, T.boss)).error.code, 'not_in_space');
  assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: ID.dev }, T.boss)).status, 200);
  const made = (await call('POST', '/api/rooms', { title: '초대', spaceId: space.id, invite: [{ userId: ID.lee }, { userId: ID.dev }] }, T.boss)).room;
  const madeMembers = (await call('GET', `/api/rooms/${made.id}`, null, T.boss)).members.map((m) => m.userId);
  assert.ok(madeMembers.includes(ID.dev) && !madeMembers.includes(ID.lee));
  // 여러 회사 프로젝트: 누구나 넣을 수 있음
  const project = (await call('POST', '/api/spaces', { name: '합동', parentId: all.id, project: true }, T.boss)).space;
  assert.equal(project.org, '');
  const pc = (await call('GET', `/api/spaces/${project.id}/candidates?q=`, null, T.boss)).users.map((u) => u.id);
  assert.ok(pc.includes(ID.lee) && pc.includes(ID.g1) && pc.includes(ID.cand2));
  assert.equal((await call('POST', `/api/spaces/${project.id}/members`, { userId: ID.lee }, T.boss)).status, 200);
  assert.deepEqual(await ids2(project.id, T.boss), [ID.boss, ID.lee].sort());
  async function ids2(spaceId, token) { return (await call('GET', `/api/users?q=&spaceId=${spaceId}&limit=100`, null, token)).users.map((u) => u.id).sort(); }
});

test('승인 대기·중지 계정은 새로 보이지 않음: 사람 찾기·후보·1:1 대화·방 초대·공간에 넣기·사진', async () => {
  const all = (await call('GET', '/api/spaces', null, T.cand2)).spaces.find((s) => s.isDefault);
  const waiting = await signUp('wait@pending.example', '대기자');
  ID.waiting = waiting.user.id;
  assert.equal(waiting.user.status, 'pending');
  // 전체 워크스페이스에 구성원 줄이 남아 있어도(중지·승인 취소) 보이지 않아야 함
  for (const id of [ID.waiting, ID.dev2]) srv.db.prepare("INSERT OR IGNORE INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, '2026-01-01')").run(all.id, id);
  const listed = (await call('GET', `/api/users?q=&spaceId=${all.id}&limit=100`, null, T.lee)).users.map((u) => u.id);
  assert.ok(!listed.includes(ID.waiting) && !listed.includes(ID.dev2));
  assert.ok(!(await call('GET', `/api/users?q=wait&spaceId=${all.id}`, null, T.lee)).users.length);
  const team = (await call('POST', '/api/spaces', { name: '대기 확인' }, T.boss)).space;
  const cands = (await call('GET', `/api/spaces/${team.id}/candidates?q=`, null, T.boss)).users.map((u) => u.id);
  assert.ok(!cands.includes(ID.waiting) && !cands.includes(ID.dev2));
  for (const id of [ID.waiting, ID.dev2]) {
    assert.equal((await call('POST', '/api/dm', { userId: id }, T.lee)).status, 404, `dm ${id}`);
    assert.equal((await call('POST', `/api/spaces/${team.id}/members`, { userId: id }, T.boss)).status, 404, `space ${id}`);
  }
  const room = (await call('POST', '/api/rooms', { title: '대기 확인 방', invite: [{ userId: ID.waiting }, { userId: ID.dev2 }] }, T.lee)).room;
  assert.deepEqual((await call('GET', `/api/rooms/${room.id}`, null, T.lee)).members.map((m) => m.userId), [ID.lee]);
  for (const id of [ID.waiting, ID.dev2]) assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: id }, T.lee)).status, 404);
  assert.equal((await call('GET', `/api/users/${ID.waiting}/photo`, null, T.lee)).status, 404);
});

test('전체 워크스페이스 열쇠 요청은 같은 회사 사람과 앱 관리자에게만 감, 함께 쓰는 것이 없는 다른 회사 사람에게는 가지 않음', async () => {
  const all = (await call('GET', '/api/spaces', null, T.dev)).spaces.find((s) => s.isDefault);
  const sockets = {};
  for (const k of ['boss', 'cand2', 'lee', 'g1', 'g2', 'admin']) sockets[k] = await openSocket(WebSocket, base, T[k]);
  await wait(60);
  // 회사(acme) 사람이 열쇠를 요청하면: 같은 회사와 앱 관리자에게만
  srv.db.prepare('DELETE FROM space_keys WHERE space_id = ? AND user_id = ?').run(all.id, ID.dev); // 열쇠를 아직 못 받은 상태
  const asked = await call('POST', '/api/keys/requests', { kind: 'space', targetId: all.id }, T.dev);
  assert.equal(asked.status, 200, JSON.stringify(asked));
  await wait(100);
  const got = (k) => sockets[k].events.some((e) => e.type === 'keys.request' && e.kind === 'space' && e.userId === ID.dev);
  assert.ok(got('boss') && got('cand2') && got('admin'), '같은 회사와 앱 관리자');
  assert.ok(!got('lee') && !got('g1') && !got('g2'), '다른 회사·공개 메일 사람에게는 가지 않음');
  for (const s of Object.values(sockets)) s.close();
});

// 회사 공용 LLM(API 키로 연결한 모델)을 없앴습니다. 옛 앱이 부르는 경로는 없는 경로로 답합니다(옛 앱은 404 를 빈 목록으로 봄).
test('회사 공용 LLM 경로는 없음: 읽기·등록·고치기·삭제 모두 404', async () => {
  const body = { name: '사내 vLLM', baseUrl: 'https://llm.acme.example/v1', models: ['qwen3-32b'], keyMode: 'none' };
  assert.equal((await rawCall('GET', '/api/org/llm', null, T.boss)).status, 404);
  assert.equal((await rawCall('POST', '/api/org/llm', body, T.boss)).status, 404);
  assert.equal((await rawCall('PUT', '/api/org/llm/org-abcdefgh', { name: 'x' }, T.boss)).status, 404);
  assert.equal((await rawCall('DELETE', '/api/org/llm/org-abcdefgh', null, T.boss)).status, 404);
  assert.equal(srv.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'org_llm'").get(), undefined);
});

test('DB: 회사 열·표가 없던 DB 를 열면 채워 넣음(빈 DB·기존 DB 모두)', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ohabout-org-')), 'rooms.db');
  let db = openDb(path);
  db.exec('ALTER TABLE users DROP COLUMN org_admin; ALTER TABLE users DROP COLUMN approval_by; ALTER TABLE users DROP COLUMN org_admin_candidate; DROP TABLE signup_codes; DROP TABLE signup_code_log; DROP TABLE user_lookups;');
  db.close();
  db = openDb(path);
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  for (const c of ['org_admin', 'approval_by', 'org_admin_candidate']) assert.ok(cols.includes(c), c);
  for (const t of ['signup_codes', 'signup_code_log', 'user_lookups']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  db.close();
});

test('처음 설정 번호: 계정이 없는 서버는 메일을 보내지 않고 로그용 번호로 첫 관리자를 만들고, 그 뒤로는 메일로만 보냄', async () => {
  const mails = [];
  const boots = [];
  const s3 = createRoomServer({ rateLimit: false, backupDir: '', signupCode: true, mailer: { send: async (m) => { mails.push(m); } }, onBootstrapCode: (x) => boots.push(x) });
  await new Promise((r) => s3.server.listen(0, '127.0.0.1', r));
  const b3 = `http://127.0.0.1:${s3.server.address().port}`;
  try {
    assert.deepEqual(await rawCall('POST', '/api/signup/code', { email: 'admin@acme.example' }, null, b3), { status: 200, ok: true, expiresInSec: 600, by: 'operator' }, '앱은 메일이 아니라 서버 로그를 보라고 안내해요(MA1-04)');
    await tick();
    assert.equal(mails.length, 0, '계정이 없으면 메일을 보내지 않음');
    assert.equal(boots.length, 1);
    assert.equal(boots[0].email, 'admin@acme.example');
    assert.match(boots[0].code, /^\d{6}$/);
    const c3 = appClient((m, p, b, t) => rawCall(m, p, b, t, b3));
    assert.equal((await c3('POST', '/api/signup', { email: 'admin@acme.example', name: '첫 관리자', password: PW, code: '000000' === boots[0].code ? '111111' : '000000' })).error.code, 'bad_code');
    const first = await c3('POST', '/api/signup', { email: 'admin@acme.example', name: '첫 관리자', password: PW, code: boots[0].code });
    assert.equal(first.user.status, 'active');
    assert.equal(first.user.isAdmin, true);
    // 첫 계정이 생긴 뒤에는 처음 설정 번호를 만들지 않고 메일로 보냄
    assert.deepEqual(await rawCall('POST', '/api/signup/code', { email: 'next@acme.example' }, null, b3), { status: 200, ok: true, expiresInSec: 600 });
    await tick();
    assert.equal(boots.length, 1);
    assert.equal(mails.length, 1);
    assert.equal(mails[0].to, 'next@acme.example');
  } finally {
    await s3.close();
  }
});

test('서버를 처음 연 사람은 앱 관리자이면서 자기 회사의 대표 관리자(MA1-03): 두 번째로 가입한 동료의 신청은 그 사람이 승인', async () => {
  assert.equal((await import('../src/server.js')).configFromEnv({}).options.openerLeadsOrg, true, '실제로 켜는 서버는 늘');
  const s4 = createRoomServer({ rateLimit: false, backupDir: '', openerLeadsOrg: true });
  await new Promise((r) => s4.server.listen(0, '127.0.0.1', r));
  const b4 = `http://127.0.0.1:${s4.server.address().port}`;
  const c4 = appClient((m, p, b, t) => rawCall(m, p, b, t, b4));
  try {
    const first = await c4('POST', '/api/signup', { email: 'admin@acme.example', name: '처음 연 사람', password: PW });
    assert.deepEqual([first.user.isAdmin, first.user.orgRole], [true, 'main']);
    const token = (await c4('POST', '/api/login', { email: 'admin@acme.example', password: PW })).token;
    const mate = await c4('POST', '/api/signup', { email: 'mate@acme.example', name: '동료', password: PW });
    assert.deepEqual([mate.user.status, mate.user.approvalBy, mate.user.orgAdminCandidate], ['pending', 'org', false]);
    const done = await c4('POST', `/api/admin/users/${mate.user.id}`, { status: 'active', orgAdmin: false }, token);
    assert.equal(done.error, undefined, JSON.stringify(done.error));
    const row = s4.db.prepare('SELECT status, org_admin FROM users WHERE id = ?').get(mate.user.id);
    assert.deepEqual([row.status, row.org_admin], ['active', 0]);
  } finally {
    await s4.close();
  }
  // 공용 메일로 처음 연 서버에는 회사가 없어요
  const s5 = createRoomServer({ rateLimit: false, backupDir: '', openerLeadsOrg: true });
  await new Promise((r) => s5.server.listen(0, '127.0.0.1', r));
  try {
    const c5 = appClient((m, p, b, t) => rawCall(m, p, b, t, `http://127.0.0.1:${s5.server.address().port}`));
    const first = await c5('POST', '/api/signup', { email: 'someone@gmail.com', name: '처음 연 사람', password: PW });
    assert.deepEqual([first.user.isAdmin, first.user.orgRole], [true, null]);
  } finally {
    await s5.close();
  }
});

test('운영자 발급 인증번호(--signup-code): 메일 없이 만든 번호로 가입하고, 메일은 보내지 않음', async () => {
  const { issueSignupCode } = await import('../src/server.js');
  sent.length = 0;
  const { email, code } = issueSignupCode(srv.db, '  Ops.Person@Acme.Example ');
  assert.equal(email, 'ops.person@acme.example');
  assert.match(code, /^\d{6}$/);
  assert.throws(() => issueSignupCode(srv.db, 'nope'), /형식/);
  const r = await call('POST', '/api/signup', { email, name: '운영 발급', password: PW, code });
  assert.equal(r.user.email, email);
  assert.equal(r.user.status, 'pending');
  await tick();
  assert.equal(sent.filter((m) => m.to === email).length, 0);
});

test('회사 가입 방식: 대표만 바로 가입을 고르고, 켜면 메일 확인을 마친 가입은 바로 들어오며 회사 관리자에게 알림', async () => {
  const boss = await signUp('boss@auto.example', '대표');
  await call('POST', `/api/admin/users/${boss.user.id}`, { status: 'active' }, T.admin);
  const bossToken = await login('boss@auto.example');
  const subUser = await signUp('sub@auto.example', '서브');
  assert.equal((await rawCall('PATCH', `/api/org/users/${subUser.user.id}`, { status: 'active' }, bossToken)).status, 200);
  assert.equal((await rawCall('PATCH', `/api/org/admins/${subUser.user.id}`, { sub: true }, bossToken)).status, 200);
  const subToken = await login('sub@auto.example');
  // 켜기 전에 들어온 신청은 켠 뒤에도 회사 관리자가 승인
  const early = await signUp('early@auto.example', '먼저 신청');
  assert.equal(early.user.approvalBy, 'org');
  assert.deepEqual((await call('GET', '/api/org', null, subToken)).settings, { autoApprove: false, autoApproveAvailable: true, companyOnly: false, homeSpaceId: null, toolMarket: '' });
  // 대표만 바꿈: 서브 관리자·앱 관리자는 403, 잘못된 값은 400
  assert.equal((await rawCall('PATCH', '/api/org/settings', { autoApprove: true }, subToken)).error.code, 'not_org_admin');
  assert.equal((await rawCall('PATCH', '/api/org/settings', { autoApprove: true }, T.admin)).status, 403);
  assert.equal((await rawCall('PATCH', '/api/org/settings', { autoApprove: 'yes' }, bossToken)).error.code, 'bad_setting');
  const subSock = await openSocket(WebSocket, base, subToken);
  const on = await rawCall('PATCH', '/api/org/settings', { autoApprove: true }, bossToken);
  assert.equal(on.status, 200, JSON.stringify(on));
  assert.deepEqual(on.settings, { autoApprove: true, autoApproveAvailable: true, companyOnly: false, homeSpaceId: null, toolMarket: '' });
  await wait(50);
  assert.ok(subSock.events.some((e) => e.type === 'org_changed'), '같은 회사 관리자에게 org_changed');
  subSock.close();
  assert.equal((await call('GET', '/api/org', null, subToken)).settings.autoApprove, true);
  assert.ok(srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'org.auto_approve_on' AND actor_id = ? AND detail = 'auto.example'").get(boss.user.id)?.found);
  assert.equal((await userOf(early.user.id)).status, 'pending');
  // 메일 확인을 마친 새 가입은 바로 active, 회사 관리자들에게 가입 알림
  const bossSock = await openSocket(WebSocket, base, bossToken);
  const member = await signUp('member@auto.example', '직원');
  assert.equal(member.user.status, 'active');
  await wait(50);
  assert.ok(bossSock.events.some((e) => e.type === 'notify' && e.kind === 'joined' && e.name === '직원'), JSON.stringify(bossSock.events));
  bossSock.close();
  assert.ok(await login('member@auto.example'));
  assert.ok(srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'signup.org_auto' AND actor_id = ?").get(member.user.id)?.found);
  // 다른 회사(대표 있음, 설정 꺼짐)는 그대로 회사 관리자 승인
  assert.equal((await signUp('other2@acme.example', '다른 회사 직원')).user.approvalBy, 'org');
  // 끄면 다시 회사 관리자 승인
  assert.equal((await rawCall('PATCH', '/api/org/settings', { autoApprove: false }, bossToken)).settings.autoApprove, false);
  const after = await signUp('after@auto.example', '끈 뒤 신청');
  assert.equal(after.user.status, 'pending');
  assert.equal(after.user.approvalBy, 'org');
  assert.ok(srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'org.auto_approve_off' AND actor_id = ?").get(boss.user.id)?.found);
});

test('우리 회사 도구 마켓: 대표만 Git 주소를 정하고, 그 회사 사람 모두의 내 정보에 실리며 모두에게 알림', async () => {
  const boss = await signUp('boss@tools.example', '대표');
  await call('POST', `/api/admin/users/${boss.user.id}`, { status: 'active' }, T.admin);
  const bossToken = await login('boss@tools.example');
  const people = {};
  for (const name of ['sub', 'member']) {
    const u = await signUp(`${name}@tools.example`, name);
    assert.equal((await rawCall('PATCH', `/api/org/users/${u.user.id}`, { status: 'active' }, bossToken)).status, 200);
    if (name === 'sub') assert.equal((await rawCall('PATCH', `/api/org/admins/${u.user.id}`, { sub: true }, bossToken)).status, 200);
    people[name] = await login(`${name}@tools.example`);
  }
  const mine = async (token) => (await call('GET', '/api/me', null, token)).user.toolMarket;
  assert.equal(await mine(people.member), '', '정하지 않았으면 빈 글(칸은 있음)');
  const url = 'https://git.tools.example/team/market';
  for (const token of [people.sub, people.member, T.admin]) assert.equal((await rawCall('PATCH', '/api/org/settings', { toolMarket: url }, token)).status, 403);
  for (const bad of ['http://git.tools.example/a/b', 'https://me:secret@git.tools.example/a/b', 'https://token@git.tools.example/a/b', 'ssh://git:pw@git.tools.example/a/b', 'file:///tmp/a', '--upload-pack=x', 'https://git.tools.example/a b', 'ext::sh -c x', 'https://git.tools.example/a?token=1']) {
    const r = await rawCall('PATCH', '/api/org/settings', { toolMarket: bad }, bossToken);
    assert.deepEqual([r.status, r.error?.code], [400, 'bad_tool_market'], bad);
  }
  assert.equal((await rawCall('PATCH', '/api/org/settings', { toolMarket: null }, bossToken)).error.code, 'bad_setting');
  const sock = await openSocket(WebSocket, base, people.member);
  assert.equal((await rawCall('PATCH', '/api/org/settings', { toolMarket: ` ${url}/ ` }, bossToken)).settings.toolMarket, url);
  await wait(50);
  assert.equal(sock.events.filter((e) => e.type === 'org_changed').length, 1, '관리자가 아닌 회사 사람에게도 알림');
  for (const token of [bossToken, people.sub, people.member]) assert.equal(await mine(token), url);
  assert.notEqual(await mine(T.admin), url, '다른 회사 사람에게는 보이지 않음');
  // 같은 값은 다시 알리지도 적지도 않음, 다른 설정은 그대로
  await rawCall('PATCH', '/api/org/settings', { toolMarket: url }, bossToken);
  assert.equal((await rawCall('PATCH', '/api/org/settings', { toolMarket: 'git@git.tools.example:team/market.git' }, bossToken)).settings.toolMarket, 'git@git.tools.example:team/market.git');
  const off = await rawCall('PATCH', '/api/org/settings', { toolMarket: '' }, bossToken);
  assert.deepEqual([off.settings.toolMarket, off.settings.companyOnly, off.settings.autoApprove], ['', false, false]);
  await wait(50);
  assert.equal(sock.events.filter((e) => e.type === 'org_changed').length, 3);
  sock.close();
  assert.deepEqual(srv.db.prepare("SELECT action FROM audit WHERE action LIKE 'org.tool_market%' AND org = 'tools.example' ORDER BY id").all().map((r) => r.action), ['org.tool_market_set', 'org.tool_market_set', 'org.tool_market_drop']);
  const log = (await call('GET', '/api/org/audit', null, bossToken));
  assert.match(JSON.stringify(log), /tools\.example 회사의 도구 마켓플레이스 연결을 해제했어요/);
});

test('DB: 예전에 남은 회사 바로 가입 값은 한 번만 끄고, 그 뒤에 고른 값은 그대로', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ohabout-org-auto-')), 'rooms.db');
  let db = openDb(path);
  db.exec("DELETE FROM meta WHERE key = 'org_auto_approve_reset_1'; INSERT INTO org_settings (domain, auto_approve, updated_at) VALUES ('old.example', 1, 'x')");
  db.close();
  db = openDb(path);
  assert.equal(db.prepare("SELECT auto_approve FROM org_settings WHERE domain = 'old.example'").get().auto_approve, 0);
  db.prepare("UPDATE org_settings SET auto_approve = 1 WHERE domain = 'old.example'").run();
  db.close();
  db = openDb(path);
  assert.equal(db.prepare("SELECT auto_approve FROM org_settings WHERE domain = 'old.example'").get().auto_approve, 1);
  db.close();
});

// 없앤 기능(API 키로 연결한 LLM)의 자료: 예전 DB 를 열면 회사 공용 LLM 표를 지우고, 구성원의 AI 값 'llm'·'internal' 은 '안 씀'으로 바꿉니다(여러 번 열어도 같음).
test('DB: 예전 회사 공용 LLM 표를 지우고 llm·internal AI 값은 none 으로', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ohabout-org-llm-')), 'rooms.db');
  let db = openDb(path);
  db.exec(`PRAGMA foreign_keys = OFF;
    CREATE TABLE org_llm (id TEXT PRIMARY KEY, domain TEXT NOT NULL, updated_by INTEGER REFERENCES users(id));
    CREATE INDEX org_llm_domain ON org_llm(domain);
    INSERT INTO org_llm (id, domain) VALUES ('org-aaaaaaaa', 'acme.example');
    INSERT INTO members (room_id, user_id, ai, joined_at) VALUES (1, 1, 'llm', 'x'), (1, 2, 'internal', 'x'), (1, 3, 'claude', 'x'), (1, 4, 'codex', 'x');
    PRAGMA foreign_keys = ON;`);
  db.close();
  for (let i = 0; i < 2; i += 1) {
    db = openDb(path);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('org_llm', 'org_llm_domain')").get(), undefined);
    assert.deepEqual(db.prepare('SELECT user_id, ai FROM members ORDER BY user_id').all().map((m) => [m.user_id, m.ai]), [[1, 'none'], [2, 'none'], [3, 'claude'], [4, 'codex']]);
    db.close();
  }
});

test('서브 관리자: 회사 관리자가 여러 명을 정하고 해제, 서브 관리자도 승인·회사 일을 하지만 서브 관리자는 못 정함', async () => {
  // 회사 관리자(보스)가 후보둘·개발자를 서브 관리자로
  for (const id of [ID.cand2, ID.dev]) {
    const r = await rawCall('PATCH', `/api/org/admins/${id}`, { sub: true }, T.boss);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.user.orgRole, 'sub');
    assert.equal(r.user.orgAdmin, true);
  }
  const org = await call('GET', '/api/org', null, T.cand2);
  assert.deepEqual(org.admins.map((a) => [a.id, a.role]), [[ID.boss, 'main'], ...[[ID.dev, 'sub'], [ID.cand2, 'sub']].sort((a, b) => (a[0] === ID.dev ? '개발자' : '후보둘').localeCompare(b[0] === ID.dev ? '개발자' : '후보둘'))]);
  assert.deepEqual(org.me, { orgAdmin: true, orgRole: 'sub', canAppoint: false });
  assert.equal(org.admin.id, ID.boss, '회사 관리자는 그대로 한 명');
  // 서브 관리자도 가입 승인 목록을 보고, 새 신청 알림을 받음
  assert.equal((await call('GET', '/api/org/pending', null, T.cand2)).status, 200);
  const sock = await openSocket(WebSocket, base, T.cand2);
  const s1 = await signUp('sub1@acme.example', '서브알림');
  await wait(50);
  assert.ok(sock.events.some((e) => e.type === 'notify' && e.kind === 'org_pending'), '서브 관리자도 알림');
  sock.close();
  assert.equal((await rawCall('PATCH', `/api/org/users/${s1.user.id}`, { status: 'active' }, T.cand2)).user.status, 'active');
  // 서브 관리자는 서브 관리자를 못 정함, 회사 관리자 자리는 못 바꿈, 다른 회사 사람은 없음
  assert.equal((await rawCall('PATCH', `/api/org/admins/${s1.user.id}`, { sub: true }, T.cand2)).error.code, 'not_org_admin');
  assert.equal((await rawCall('PATCH', `/api/org/admins/${ID.boss}`, { sub: false }, T.boss)).error.code, 'org_main_admin');
  assert.equal((await rawCall('PATCH', `/api/org/admins/${ID.lee}`, { sub: true }, T.boss)).status, 404);
  assert.equal((await rawCall('PATCH', `/api/org/admins/${ID.dev}`, { sub: 'yes' }, T.boss)).error.code, 'bad_request');
  // 앱 관리자는 회사 내부 대표를 바꾸지 못하고, 현재 대표가 명시적으로 인계한다.
  assert.equal((await rawCall('POST', `/api/admin/users/${ID.dev}`, { orgAdmin: true }, T.admin)).status, 403);
  assert.equal((await userOf(ID.dev)).orgRole, 'sub');
  assert.equal((await userOf(ID.boss)).orgRole, 'main');
  assert.equal((await userOf(ID.cand2)).orgRole, 'sub');
  await rawCall('PATCH', `/api/org/admins/main/${ID.dev}`, {}, T.boss);
  assert.equal((await userOf(ID.dev)).orgRole, 'main', '회사 대표가 자리를 넘김');
  assert.equal((await userOf(ID.boss)).orgRole, null);
  // 해제
  assert.equal((await rawCall('PATCH', `/api/org/admins/${ID.cand2}`, { sub: false }, T.dev)).user.orgRole, null);
  assert.equal((await call('GET', '/api/org/pending', null, T.cand2)).status, 403);
  const audit = srv.db.prepare('SELECT action, actor_id AS actorId, target_id AS targetId FROM audit').all();
  assert.ok(audit.some((e) => e.action === 'org.sub_grant' && e.actorId === ID.boss && e.targetId === ID.cand2));
  assert.ok(audit.some((e) => e.action === 'org.sub_revoke' && e.targetId === ID.cand2));
});

test('회사 워크스페이스: 회사 관리자·서브 관리자가 만들고 관리·삭제·되살리고, 다른 회사·일반 구성원은 그 회사 것을 못 다룸', async () => {
  await rawCall('PATCH', `/api/org/admins/main/${ID.boss}`, {}, T.dev);
  await rawCall('PATCH', `/api/org/admins/${ID.cand2}`, { sub: true }, T.boss);
  const made = await call('POST', '/api/spaces', { name: '에이크미 팀' }, T.boss);
  assert.equal(made.status, 200, JSON.stringify(made));
  assert.equal(made.space.org, 'acme.example');
  assert.equal(made.space.canManage, true);
  assert.equal(made.space.canDelete, true);
  const sid = made.space.id;
  // 구성원이 아니어도 같은 회사의 서브 관리자는 설정을 고치고 지울 수 있음
  const asSub = (await call('GET', `/api/spaces/${sid}/members`, null, T.cand2));
  assert.equal(asSub.status, 200, JSON.stringify(asSub));
  assert.equal(asSub.space.canManage, true);
  assert.equal(asSub.space.canDelete, true);
  const renamed = await rawCall('PATCH', `/api/spaces/${sid}`, { name: '에이크미 팀2' }, T.cand2);
  assert.equal(renamed.space?.name, '에이크미 팀2', JSON.stringify(renamed));
  // 다른 회사의 앱 사용자, 같은 회사의 일반 구성원은 관리·삭제 못 함
  T.lee = T.lee || null;
  assert.equal((await rawCall('PATCH', `/api/spaces/${sid}`, { name: 'x' }, T.dev)).status, 404);
  assert.equal((await call('POST', `/api/spaces/${sid}/delete`, {}, T.dev)).status, 404);
  // 회사 워크스페이스 목록(관리자만)
  const list = await call('GET', '/api/org/spaces', null, T.cand2);
  assert.deepEqual(list.spaces.map((s) => s.name).sort(), ['대기 확인', '에이크미 팀2', '협업'].sort());
  assert.equal((await call('GET', '/api/org/spaces', null, T.dev)).status, 403);
  // 서브 관리자가 지우고 되살림
  assert.equal((await call('POST', `/api/spaces/${sid}/delete`, {}, T.cand2)).ok, true);
  assert.ok((await call('GET', '/api/org/spaces', null, T.boss)).spaces.find((s) => s.id === sid).deletedAt);
  assert.equal((await call('POST', `/api/spaces/${sid}/restore`, {}, T.dev)).status, 403, '일반 구성원은 되살리지 못함');
  assert.equal((await call('POST', `/api/spaces/${sid}/restore`, {}, T.cand2)).ok, true);
  // 앱 관리자는 회사 내부 워크스페이스를 관리하지 못함
  assert.equal((await call('POST', `/api/spaces/${sid}/delete`, {}, T.admin)).status, 404);
  const audit = srv.db.prepare('SELECT action, actor_id AS actorId FROM audit').all();
  assert.ok(audit.some((e) => e.action === 'space.delete' && e.actorId === ID.cand2));
});

test('앱 관리자의 회사 관리자 회수·지정: 회수하면 대기 신청은 앱 관리자 승인, 새 신청은 후보가 아님, 대표 없는 회사에만 지정', async () => {
  const boss = await signUp('boss@revoke.example', '회수 대표');
  await call('POST', `/api/admin/users/${boss.user.id}`, { status: 'active' }, T.admin);
  const bossToken = await login('boss@revoke.example');
  const staff = await signUp('staff@revoke.example', '직원');
  assert.equal((await rawCall('PATCH', `/api/org/users/${staff.user.id}`, { status: 'active' }, bossToken)).status, 200);
  const subUser = await signUp('sub@revoke.example', '서브');
  assert.equal((await rawCall('PATCH', `/api/org/users/${subUser.user.id}`, { status: 'active' }, bossToken)).status, 200);
  assert.equal((await rawCall('PATCH', `/api/org/admins/${subUser.user.id}`, { sub: true }, bossToken)).status, 200);
  // 대표가 승인할 신청(바로 가입을 켜기 전에 들어옴)
  const waiting = await signUp('waiting@revoke.example', '기다리는 사람');
  assert.equal(waiting.user.approvalBy, 'org');
  assert.equal((await rawCall('PATCH', '/api/org/settings', { autoApprove: true }, bossToken)).status, 200);
  assert.equal((await userOf(staff.user.id)).orgHasMain, true);
  // 서브 관리자 회수
  const subOff = await call('POST', `/api/admin/users/${subUser.user.id}`, { orgAdmin: false }, T.admin);
  assert.equal(subOff.status, 200, JSON.stringify(subOff));
  assert.equal(subOff.user.orgAdmin, false);
  assert.equal(subOff.autoApproveOff, undefined, '서브 관리자를 회수해도 바로 가입은 그대로');
  assert.ok(srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'org.sub_revoke' AND actor_id = ? AND target_id = ?").get(ID.admin, subUser.user.id)?.found);
  // 대표 회수: 당사자에게 org_changed, 대기 신청은 앱 관리자 승인(후보 아님), 바로 가입은 꺼짐
  const sock = await openSocket(WebSocket, base, bossToken);
  const off = await call('POST', `/api/admin/users/${boss.user.id}`, { orgAdmin: false }, T.admin);
  assert.equal(off.status, 200, JSON.stringify(off));
  assert.equal(off.user.orgAdmin, false);
  assert.equal(off.autoApproveOff, true, '바로 가입이 함께 꺼진 것을 알려 줌(되돌린 뒤 앱이 말함)');
  await wait(50);
  assert.ok(sock.events.some((e) => e.type === 'org_changed'));
  sock.close();
  assert.ok(srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'org.admin_revoke' AND actor_id = ? AND target_id = ?").get(ID.admin, boss.user.id)?.found);
  const moved = await userOf(waiting.user.id);
  assert.equal(moved.approvalBy, 'app');
  assert.equal(moved.orgAdminCandidate, false);
  assert.equal((await userOf(staff.user.id)).orgHasMain, false);
  const orgView = await call('GET', '/api/org', null, bossToken);
  assert.equal(orgView.admin, null);
  assert.equal(orgView.settings.autoApprove, false);
  assert.equal((await rawCall('GET', '/api/org/pending', null, bossToken)).status, 403);
  // 회수 뒤 새 신청: 앱 관리자 승인, 회사 관리자 후보 아님, 바로 가입 아님
  const late = await signUp('late@revoke.example', '나중 신청');
  assert.equal(late.user.status, 'pending');
  assert.equal(late.user.approvalBy, 'app');
  assert.equal(late.user.orgAdminCandidate, false);
  // 먼저 신청한 사람이 있어도 막히지 않고, 승인해도 회사 관리자가 되지 않음
  const lateOk = await call('POST', `/api/admin/users/${late.user.id}`, { status: 'active' }, T.admin);
  assert.equal(lateOk.status, 200, JSON.stringify(lateOk));
  assert.equal(lateOk.user.orgAdmin, false);
  assert.equal((await call('POST', `/api/admin/users/${waiting.user.id}`, { status: 'active' }, T.admin)).user.orgAdmin, false);
  // 지정: 쓰는 계정만, 대표가 없는 회사에만
  const another = await signUp('another@revoke.example', '또 신청');
  assert.equal((await call('POST', `/api/admin/users/${another.user.id}`, { orgAdmin: true }, T.admin)).error.code, 'not_active');
  const set = await call('POST', `/api/admin/users/${staff.user.id}`, { orgAdmin: true }, T.admin);
  assert.equal(set.status, 200, JSON.stringify(set));
  assert.equal(set.user.orgRole, 'main');
  assert.ok(srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'org.admin_grant' AND actor_id = ? AND target_id = ?").get(ID.admin, staff.user.id)?.found);
  // 기다리던 신청은 새 대표가 승인
  assert.equal((await userOf(another.user.id)).approvalBy, 'org');
  const staffToken = await login('staff@revoke.example');
  assert.deepEqual((await call('GET', '/api/org/pending', null, staffToken)).users.map((u) => u.id), [another.user.id]);
  assert.equal((await signUp('next@revoke.example', '다음 신청')).user.approvalBy, 'org');
  assert.equal((await userOf(boss.user.id)).orgHasMain, true);
  // 대표가 있는 회사에는 지정할 수 없음(대표 인계는 회사 안에서)
  const again = await call('POST', `/api/admin/users/${boss.user.id}`, { orgAdmin: true }, T.admin);
  assert.equal(again.status, 403);
  assert.equal(again.error.code, 'org_owned');
});

test('먼저 거절한 신청은 구성원이 아님: 다음 신청자가 회사 관리자 후보이고, 승인하면 회사 관리자', async () => {
  const spam = await signUp('spam@reject.example', '먼저 신청');
  assert.equal(spam.user.orgAdminCandidate, true);
  assert.equal((await rawCall('POST', `/api/admin/users/${spam.user.id}`, { status: 'disabled' }, T.admin)).user.status, 'disabled');
  const boss = await signUp('boss@reject.example', '대표');
  assert.equal(boss.user.approvalBy, 'app');
  assert.equal(boss.user.orgAdminCandidate, true);
  assert.equal((await userOf(boss.user.id)).orgAdminCandidate, true);
  const ok = await call('POST', `/api/admin/users/${boss.user.id}`, { status: 'active' }, T.admin);
  assert.equal(ok.user.status, 'active');
  assert.equal(ok.user.orgRole, 'main');
  // 거절했던 사람이 다시 쓰게 돼도 회사 관리자는 그대로 한 명
  assert.equal((await rawCall('POST', `/api/admin/users/${spam.user.id}`, { status: 'active' }, T.admin)).user.orgAdmin, false);
});

test('회사 관리자 후보 표시는 저장된 값이 아니라 지금 승인 결과로 계산', async () => {
  const boss = await signUp('boss@stale.example', '대표');
  await call('POST', `/api/admin/users/${boss.user.id}`, { status: 'active' }, T.admin);
  const staff = await signUp('staff@stale.example', '직원');
  assert.equal((await rawCall('PATCH', `/api/org/users/${staff.user.id}`, { status: 'active' }, await login('boss@stale.example'))).status, 200);
  // 대표를 회수(쓰는 구성원은 남음) → 새 신청은 후보가 아님. 옛 자료처럼 저장된 값이 1 이어도 화면에는 후보가 아니고, 승인해도 회사 관리자가 되지 않음
  const gone = await rawCall('POST', `/api/admin/users/${boss.user.id}`, { orgAdmin: false }, T.admin);
  assert.deepEqual([gone.status, gone.autoApproveOff], [200, undefined], '꺼져 있던 바로 가입은 말하지 않음');
  const late = await signUp('late@stale.example', '늦은 신청');
  srv.db.prepare('UPDATE users SET org_admin_candidate = 1 WHERE id = ?').run(late.user.id);
  assert.equal((await userOf(late.user.id)).orgAdminCandidate, false);
  const ok = await call('POST', `/api/admin/users/${late.user.id}`, { status: 'active' }, T.admin);
  assert.equal(ok.user.orgAdmin, false);
  assert.equal(ok.user.orgAdminCandidate, false);
  // 반대로 저장된 값이 0 이어도 지금 승인하면 회사 관리자가 되는 신청자는 후보로 보임
  const fresh = await signUp('first@fresh-cand.example', '첫 신청');
  srv.db.prepare('UPDATE users SET org_admin_candidate = 0 WHERE id = ?').run(fresh.user.id);
  assert.equal((await userOf(fresh.user.id)).orgAdminCandidate, true);
});

test('대표가 사용 중지면 회사의 바로 가입도 멈춤(대표가 다시 쓰게 되면 다시 바로 가입)', async () => {
  const boss = await signUp('boss@paused.example', '대표');
  await call('POST', `/api/admin/users/${boss.user.id}`, { status: 'active' }, T.admin);
  assert.equal((await rawCall('PATCH', '/api/org/settings', { autoApprove: true }, await login('boss@paused.example'))).settings.autoApprove, true);
  assert.equal((await rawCall('POST', `/api/admin/users/${boss.user.id}`, { status: 'disabled' }, T.admin)).user.status, 'disabled');
  const held = await signUp('held@paused.example', '중지 동안 신청');
  assert.equal(held.user.status, 'pending');
  assert.ok(!srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'signup.org_auto' AND actor_id = ?").get(held.user.id));
  assert.equal((await rawCall('POST', `/api/admin/users/${boss.user.id}`, { status: 'active' }, T.admin)).user.status, 'active');
  assert.equal((await signUp('back@paused.example', '다시 쓴 뒤 신청')).user.status, 'active');
});

test('앱 관리자의 사용자 바꾸기는 한 트랜잭션: 중간 검증에 걸리면 앞선 변경(승인)도 남지 않음', async () => {
  const u = await signUp('one@gmail.com', '공개 메일 신청');
  assert.equal(u.user.status, 'pending');
  const bad = await rawCall('POST', `/api/admin/users/${u.user.id}`, { status: 'active', spaceKeys: [{ version: 999, wrapped: 'v1.aaaa.bbbb', sig: 'A'.repeat(86) }] }, T.admin);
  assert.equal(bad.status, 400, JSON.stringify(bad));
  assert.equal(bad.error.code, 'bad_keys');
  assert.equal((await userOf(u.user.id)).status, 'pending', '승인이 되돌려짐');
  assert.ok(!srv.db.prepare("SELECT 1 AS found FROM audit WHERE action = 'user.approve' AND target_id = ?").get(u.user.id));
});

test('거절한 신청: 같은 메일로는 번호도 오지 않고 다시 신청할 수 없으며, 앱 관리자가 다시 사용하게 하면 들어와요', async () => {
  const at = 'declined@gmail.com';
  const asked = await signUp(at, '거절될 사람');
  assert.equal(asked.user.status, 'pending');
  await rawCall('POST', `/api/admin/users/${asked.user.id}`, { status: 'disabled', from: 'pending' }, T.admin);
  srv.db.prepare('DELETE FROM signup_code_log').run(); // 같은 메일로 1분에 한 번이라
  const n = sent.filter((m) => m.to === at).length;
  assert.equal((await rawCall('POST', '/api/signup/code', { email: at })).status, 200);
  await tick();
  assert.equal(sent.filter((m) => m.to === at).length, n, '이미 있는 계정이라 번호를 보내지 않음');
  assert.ok((await call('POST', '/api/signup', { email: at, name: '다시', password: PW, code: '000000' })).status >= 400);
  assert.equal((await call('POST', '/api/login', { email: at, password: PW })).error.code, 'disabled');
  await rawCall('POST', `/api/admin/users/${asked.user.id}`, { status: 'active' }, T.admin);
  assert.ok(await login(at));
});
