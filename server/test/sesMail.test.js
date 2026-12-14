import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { accountMailSender, createMailer, createRoomServer } from '../src/server.js';
import { appClient, e2ee, PROTO_HEADER, TEST_KDF_N } from './support/client.js';

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + server.address().port;
}

async function waitFor(read) {
  const until = Date.now() + 3000;
  while (Date.now() < until) {
    const result = read();
    if (result) return result;
    await sleep(10);
  }
  assert.fail('시험 메일 또는 발송 실패 로그를 받지 못했습니다.');
}

test('the branded sender keeps the verified SES mailbox with either MAIL_FROM format', () => {
  for (const value of ['mail+signup@example.test', 'OhAbout <mail+signup@example.test>', '"Oh! About" <mail+signup@example.test>']) {
    assert.equal(accountMailSender(value), 'Oh! About <mail+signup@example.test>');
  }
  assert.equal(accountMailSender('OhAbout <broken@example.test'), '');
  assert.equal(accountMailSender('name\r\nBcc: someone@example.test <a@example.test>'), '');
});

test('SES SDK로 가입·복구 메일을 보내고, 발송 거절의 수신 주소와 번호는 서버 로그에 남기지 않는다', async (t) => {
  const sender = 'ohabout <mail@example.invalid>';
  const rejected = 'rejected@example.invalid';
  const outgoing = [];
  const provider = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const mail = JSON.parse(text);
    const to = mail.Destination.ToAddresses[0];
    outgoing.push({ path: req.url, method: req.method, signed: req.headers.authorization?.startsWith('AWS4-HMAC-SHA256'), mail });
    res.setHeader('Content-Type', 'application/json');
    if (to === rejected) {
      res.writeHead(400);
      res.end(JSON.stringify({ __type: 'MessageRejected', message: 'Rejected recipient ' + to + ' / ' + mail.Content.Simple.Subject.Data }));
      return;
    }
    res.end(JSON.stringify({ MessageId: 'local-test' }));
  });
  t.after(() => new Promise((resolve) => provider.close(resolve)));
  const endpoint = await listen(provider);
  const prior = new Map();
  for (const [key, value] of Object.entries({
    AWS_ENDPOINT_URL: endpoint, AWS_ENDPOINT_URL_SES_V2: endpoint, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false',
    AWS_ACCESS_KEY_ID: 'local-ses-test', AWS_SECRET_ACCESS_KEY: 'local-ses-test', AWS_SESSION_TOKEN: '',
    AWS_PROFILE: undefined,
  })) {
    prior.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of prior) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const logs = [];
  t.mock.method(console, 'error', (line) => logs.push(String(line)));
  const owner = { email: 'operator@example.invalid', name: '시험 관리자', password: 'test-password-14' };
  let initialCode;
  let time = Date.now();
  const room = createRoomServer({
    signupCode: true, accountRecoveryEnabled: true, rateLimit: false, requestLog: 'off', clock: () => time,
    mailer: createMailer({ transport: 'ses', from: sender }),
    onBootstrapCode: ({ code }) => { initialCode = code; },
  });
  t.after(async () => { await room.close(); room.db.close(); });
  const origin = await listen(room.server);
  const raw = async (method, path, body, token) => {
    const response = await fetch(origin + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, ...(await response.json()) };
  };
  const app = appClient(raw);
  const requestCode = email => raw('POST', '/api/signup/code', { email });
  const requested = { status: 200, ok: true, expiresInSec: 600 };
  const subject = row => row.mail.Content.Simple.Subject.Data;
  const body = row => row.mail.Content.Simple.Body.Text.Data;

  assert.deepEqual(await requestCode(owner.email), requested);
  assert.equal((await app('POST', '/api/signup', { ...owner, code: initialCode })).status, 200);
  const oldSession = await app('POST', '/api/login', owner);
  assert.equal(oldSession.status, 200);
  assert.equal(outgoing.length, 0);

  const member = { email: 'joiner@example.invalid', name: '가입 시험', password: 'test-password-24' };
  assert.deepEqual(await requestCode(member.email), requested);
  const signup = await waitFor(() => outgoing[0]);
  const code = subject(signup).match(/\d{6}$/)?.[0];
  assert.ok(code && body(signup).includes(code));
  assert.equal((await app('POST', '/api/signup', { ...member, code })).user.status, 'pending');
  time += 61_000;
  assert.deepEqual(await requestCode(owner.email), requested);
  assert.equal(outgoing.length, 1);

  assert.deepEqual(await raw('POST', '/api/password/recovery/start', { email: owner.email }), requested);
  const recovery = await waitFor(() => outgoing[1]);
  const recoveryCode = subject(recovery).match(/\d{8}$/)?.[0];
  assert.ok(recoveryCode && body(recovery).includes(recoveryCode));
  const { upload } = await e2ee.passwordBundle('test-new-password-31', { N: TEST_KDF_N });
  assert.equal((await raw('POST', '/api/password/recovery/finish', { email: owner.email, code: recoveryCode, ...upload })).status, 200);
  const notice = await waitFor(() => outgoing[2]);
  assert.match(subject(notice), /비밀번호를 재설정했어요/);
  assert.equal((await raw('GET', '/api/me', undefined, oldSession.token)).status, 401);

  assert.deepEqual(await requestCode(rejected), requested);
  const failure = await waitFor(() => logs.find(line => line.includes('"msg":"mail_failed"')));
  assert.equal(outgoing.length, 4);
  assert.deepEqual(outgoing.map(row => row.mail.Destination.ToAddresses), [[member.email], [owner.email], [owner.email], [rejected]]);
  for (const row of outgoing) {
    assert.equal(row.path, '/v2/email/outbound-emails');
    assert.equal(row.method, 'POST');
    assert.equal(row.signed, true);
    assert.equal(row.mail.FromEmailAddress, 'Oh! About <mail@example.invalid>');
    assert.match(subject(row), /Oh! About/);
    assert.match(body(row), /Oh! About/);
    assert.equal(row.mail.Content.Simple.Subject.Charset, 'UTF-8');
    assert.equal(row.mail.Content.Simple.Body.Text.Charset, 'UTF-8');
    if (row.mail.Destination.ToAddresses[0] !== rejected) {
      assert.equal(row.mail.Content.Simple.Body.Html.Charset, 'UTF-8');
      assert.match(row.mail.Content.Simple.Body.Html.Data, /^<!doctype html>/);
      assert.match(row.mail.Content.Simple.Body.Html.Data, /alt="Oh! About"/);
      assert.match(row.mail.Content.Simple.Body.Html.Data, />Oh! About<\/b>/);
    }
  }
  assert.ok(outgoing[0].mail.Content.Simple.Body.Html.Data.includes(code), '가입 메일의 HTML 에 번호가 들어가요');
  assert.ok(outgoing[1].mail.Content.Simple.Body.Html.Data.includes(recoveryCode.slice(0, 4)));
  assert.equal(failure.includes(rejected) || failure.includes(subject(outgoing[3])), false,
    'SES의 오류 본문에 든 수신 주소와 가입 번호는 서버 로그에 남기지 않습니다.');
  assert.match(failure, /"error":"MessageRejected"/, '실패 까닭은 SES 오류 이름으로 남겨요(샌드박스 거절 등을 로그만 보고 알 수 있게)');
  assert.match(failure, /"status":400/);
});
