// 공개 모드(PUBLIC_MODE=1, 서버가 인터넷에 열림)와 서버 고유 번호(serverId) 시험.
//   · 공개 모드는 TRUST_PROXY·TRUSTED_PROXY_IPS 가 있고 PUBLIC_URL 이 https 이며 메일 발송(MAIL_TRANSPORT=ses, MAIL_FROM)이 있을 때만 시작합니다
//     (--check 도 같은 이유로 멈춤). ALLOWED_DOMAIN 은 요구하지 않고(여러 회사가 씀), 가입 확인 번호는 끌 수 없습니다(SIGNUP_CODE=0 거절).
//   · 공개 모드에서는 가입 승인을 끌 수 없고, /api/health 의 passwordMin 이 10 입니다(사내에서는 지금처럼 6).
//   · 서버 고유 번호는 처음 열 때 만들어 DB meta 에 두고 다시 켜도 같습니다. --new-server-id 로 새로 만듭니다.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { appClient } from './support/client.js';
import { configFromEnv, createRoomServer, PASSWORD_MIN, PUBLIC_PASSWORD_MIN } from '../src/server.js';

const SERVER_JS = fileURLToPath(new URL('../src/server.js', import.meta.url));
const PUBLIC = { PUBLIC_MODE: '1', TRUST_PROXY: '1', TRUSTED_PROXY_IPS: '127.0.0.1', PUBLIC_URL: 'https://ohabout.example.com', MAIL_TRANSPORT: 'ses', MAIL_FROM: 'ohabout <no-reply@example.com>' };
// 보낸 메일은 시험이 잡아 씁니다(실제로 보내지 않음).
const sent = [];
const mailer = { transport: 'ses', from: 'ohabout <no-reply@example.com>', send: async (m) => { sent.push(m); } };
const PUBLIC_OPTIONS = { publicMode: true, trustProxy: 1, trustedProxies: ['127.0.0.1'], publicUrl: 'https://ohabout.example.com', signupCode: true, mailer };
const cleanups = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()(); });

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-public-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
async function start(options = {}) {
  const srv = createRoomServer({ rateLimit: false, backupDir: '', ...options });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  cleanups.push(async () => { await srv.close(); if (srv.db.isOpen) srv.db.close(); });
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...(await res.json()) };
  };
  return { srv, base, raw, call: appClient(raw) };
}
const runServer = (args, env) => spawnSync(process.execPath, ['--no-warnings', SERVER_JS, ...args], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 20e3 });

test('공개 모드 설정: 프록시 수·프록시 주소·https PUBLIC_URL·메일 발송 가운데 하나라도 없으면 설정 오류로 멈춘다', () => {
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db' }).options.publicMode, false);
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db', PUBLIC_MODE: '0' }).options.publicMode, false);
  assert.throws(() => configFromEnv({ ROOM_DB: '/tmp/x.db', PUBLIC_MODE: 'yes' }), /PUBLIC_MODE/);
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db', ...PUBLIC }).options.publicMode, true);
  const without = (name, value) => ({ ROOM_DB: '/tmp/x.db', ...PUBLIC, [name]: value });
  // 도메인은 요구하지 않음(비우면 모든 도메인). 적으면 그 도메인만 받는 것은 그대로
  assert.equal(configFromEnv(without('ALLOWED_DOMAIN', '')).options.allowedDomain, '');
  assert.equal(configFromEnv(without('ALLOWED_DOMAIN', 'example.com')).options.allowedDomain, 'example.com');
  // 메일 발송: ses 와 보내는 주소가 있어야 하고, 개발용 log 와 확인 번호 끄기는 받지 않음
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db', ...PUBLIC }).options.signupCode, true);
  assert.throws(() => configFromEnv(without('MAIL_TRANSPORT', '')), /MAIL_TRANSPORT=ses/);
  assert.throws(() => configFromEnv(without('MAIL_TRANSPORT', 'log')), /MAIL_TRANSPORT=ses/);
  assert.throws(() => configFromEnv(without('MAIL_TRANSPORT', 'smtp')), /MAIL_TRANSPORT/);
  assert.throws(() => configFromEnv(without('MAIL_FROM', '')), /MAIL_FROM/);
  assert.throws(() => configFromEnv(without('MAIL_FROM', 'no-at-sign')), /MAIL_FROM/);
  assert.throws(() => configFromEnv(without('SIGNUP_CODE', '0')), /SIGNUP_CODE=0/);
  assert.throws(() => configFromEnv(without('TRUST_PROXY', '')), /TRUST_PROXY/);
  assert.throws(() => configFromEnv(without('TRUST_PROXY', '0')), /TRUST_PROXY/);
  assert.throws(() => configFromEnv(without('TRUSTED_PROXY_IPS', '')), /TRUSTED_PROXY_IPS/);
  assert.throws(() => configFromEnv(without('PUBLIC_URL', '')), /https/);
  assert.throws(() => configFromEnv(without('PUBLIC_URL', 'http://ohabout.example.com')), /https/);
  // 사내 모드는 지금과 같음: 프록시·https 없이도 뜸
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db', PUBLIC_URL: 'http://10.0.0.1:8768' }).options.publicUrl, 'http://10.0.0.1:8768');
  // 사내 모드: 메일 설정이 없으면 지금처럼 확인 번호 없이, 있으면 확인 번호를 받음. SIGNUP_CODE=1 인데 메일 설정이 없으면 멈춤
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db' }).options.signupCode, false);
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db', MAIL_TRANSPORT: 'log' }).options.signupCode, true);
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db', MAIL_TRANSPORT: 'log', SIGNUP_CODE: '0' }).options.signupCode, false);
  assert.throws(() => configFromEnv({ ROOM_DB: '/tmp/x.db', SIGNUP_CODE: '1' }), /MAIL_TRANSPORT/);
  assert.throws(() => configFromEnv({ ROOM_DB: '/tmp/x.db', SIGNUP_CODE: 'yes' }), /SIGNUP_CODE/);
  assert.deepEqual(configFromEnv({ ROOM_DB: '/tmp/x.db', ...PUBLIC, AWS_REGION: 'us-east-1' }).options.mail, { transport: 'ses', from: 'ohabout <no-reply@example.com>', region: 'us-east-1' });
  assert.equal(configFromEnv({ ROOM_DB: '/tmp/x.db', ...PUBLIC }).options.mail.region, 'ap-northeast-2');
  // 코드로 띄울 때도 같은 확인
  assert.throws(() => createRoomServer({ ...PUBLIC_OPTIONS, trustedProxies: [] }), /TRUSTED_PROXY_IPS/);
  assert.throws(() => createRoomServer({ ...PUBLIC_OPTIONS, publicUrl: 'http://ohabout.example.com' }), /https/);
  assert.throws(() => createRoomServer({ ...PUBLIC_OPTIONS, mailer: null }), /MAIL_TRANSPORT=ses/);
  assert.throws(() => createRoomServer({ ...PUBLIC_OPTIONS, mailer: { ...mailer, transport: 'log' } }), /MAIL_TRANSPORT=ses/);
  assert.throws(() => createRoomServer({ ...PUBLIC_OPTIONS, signupCode: false }), /SIGNUP_CODE=0/);
  assert.throws(() => createRoomServer({ signupCode: true }), /MAIL_TRANSPORT/);
});

test('공개 모드 설정: --check 도 빠진 설정이 있으면 멈추고, 다 있으면 통과한다', () => {
  const dir = tempDir();
  const db = join(dir, 'rooms.db');
  const bad = runServer(['--check'], { ROOM_DB: db, ...PUBLIC, TRUSTED_PROXY_IPS: '' });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stderr, /설정 오류: .*TRUSTED_PROXY_IPS/);
  for (const [name, value, why] of [['MAIL_TRANSPORT', '', /MAIL_TRANSPORT=ses/], ['MAIL_TRANSPORT', 'log', /MAIL_TRANSPORT=ses/], ['MAIL_FROM', '', /MAIL_FROM/], ['SIGNUP_CODE', '0', /SIGNUP_CODE=0/]]) {
    const r = runServer(['--check'], { ROOM_DB: db, ...PUBLIC, [name]: value });
    assert.equal(r.status, 1, `${name}=${value}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, why);
  }
  const ok = runServer(['--check'], { ROOM_DB: db, ...PUBLIC });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /설정 확인: 문제없어요/);
});

test('공개 모드: 가입 승인을 끌 수 없고(예전에 꺼 둔 값도 켜진 것으로 봄), 비밀번호 최소 길이를 10으로 알린다', async () => {
  const dir = tempDir();
  const dbPath = join(dir, 'rooms.db');
  // 사내 모드에서 승인을 꺼 둔 DB 를 그대로 공개 모드로 띄운 경우
  let t = await start({ dbPath, allowedDomain: 'example.com' });
  let health = await t.call('GET', '/api/health');
  assert.equal(health.passwordMin, PASSWORD_MIN);
  assert.equal(PASSWORD_MIN, 6);
  await t.call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  let admin = (await t.call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  assert.equal((await t.call('PATCH', '/api/admin/settings', { signupApproval: false }, admin)).settings.signupApproval, false);
  assert.equal((await t.call('GET', '/api/health')).signupApproval, false);
  await t.srv.close();
  t.srv.db.close();
  cleanups.pop();

  t = await start({ dbPath, ...PUBLIC_OPTIONS });
  health = await t.call('GET', '/api/health');
  assert.equal(health.passwordMin, PUBLIC_PASSWORD_MIN);
  assert.equal(PUBLIC_PASSWORD_MIN, 10);
  assert.equal(health.signupApproval, true);
  admin = (await t.call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  const settings = (await t.call('GET', '/api/admin/settings', null, admin)).settings;
  assert.equal(settings.publicMode, true);
  assert.equal(settings.signupApproval, true);
  const refused = await t.call('PATCH', '/api/admin/settings', { signupApproval: false }, admin);
  assert.equal(refused.status, 400);
  assert.equal(refused.error.code, 'public_mode');
  // 켜기(그대로 두기)와 다른 설정은 받음
  assert.equal((await t.call('PATCH', '/api/admin/settings', { signupApproval: true, questionContextAllowed: false }, admin)).settings.questionContextAllowed, false);
  // 가입에는 메일 확인 번호가 필요하고(끌 수 없음), 새 가입은 승인 대기
  assert.equal(health.signupCode, true);
  const noCode = await t.call('POST', '/api/signup', { email: 'new@example.com', name: '새 사람', password: 'password-test-22' });
  assert.equal(noCode.status, 400);
  assert.equal(noCode.error.code, 'bad_code');
  sent.length = 0;
  assert.deepEqual(await t.raw('POST', '/api/signup/code', { email: 'new@example.com' }), { status: 200, ok: true, expiresInSec: 600 });
  await new Promise((r) => setImmediate(r));
  const code = /(\d{6})/.exec(sent.at(-1).text)[1];
  const joined = await t.call('POST', '/api/signup', { email: 'new@example.com', name: '새 사람', password: 'password-test-22', code });
  assert.equal(joined.user.status, 'pending');
  // 도메인 제한 없이 다른 회사 메일도 신청할 수 있음
  await t.raw('POST', '/api/signup/code', { email: 'someone@acme.example' });
  await new Promise((r) => setImmediate(r));
  const other = await t.call('POST', '/api/signup', { email: 'someone@acme.example', name: '다른 회사', password: 'password-test-33', code: /(\d{6})/.exec(sent.at(-1).text)[1] });
  assert.equal(other.user.status, 'pending');
});

test('서버 고유 번호: 처음 열 때 만들어 다시 켜도 같고, DB 마다 다르며, --new-server-id 로 새로 만든다', async () => {
  const dir = tempDir();
  const dbPath = join(dir, 'rooms.db');
  let t = await start({ dbPath });
  const first = (await t.call('GET', '/api/health')).serverId;
  assert.match(first, /^[A-Za-z0-9_-]{22}$/);
  await t.srv.close();
  t.srv.db.close();
  cleanups.pop();
  t = await start({ dbPath });
  assert.equal((await t.call('GET', '/api/health')).serverId, first);
  // 다른 DB 는 다른 번호
  const other = await start({ dbPath: join(dir, 'other.db') });
  assert.notEqual((await other.call('GET', '/api/health')).serverId, first);
  // 운영 DB 사본으로 띄운 시험 서버: 새 번호로 바꿈(떠 있는 서버도 다음 요청부터 새 번호를 냄)
  const r = runServer(['--new-server-id'], { ROOM_DB: dbPath });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const made = /서버 고유 번호를 새로 만들었어요: ([A-Za-z0-9_-]+)/.exec(r.stdout)?.[1];
  assert.ok(made, r.stdout);
  assert.notEqual(made, first);
  assert.equal((await t.call('GET', '/api/health')).serverId, made);
});
