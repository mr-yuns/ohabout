// 계정 메일(가입 인증번호·비밀번호 재설정 인증번호·재설정 완료)의 언어(Task 6.3): 메일을 일으킨 요청의 Content-Language 를 따라요. 머리가 없으면 예전 한국어 그대로예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { appClient, e2ee, PROTO_HEADER, TEST_KDF_N } from './support/client.js';

const oldPassword = 'old-recovery-test-fixture';
const newPassword = 'new-recovery-test-fixture';
const tick = () => new Promise((r) => setImmediate(r));

async function setup(t, options = {}) {
  const sent = [];
  let time = Date.now();
  const srv = createRoomServer({ rateLimit: false, clock: () => time, publicEmailDomains: ['example.com'], accountRecoveryEnabled: true,
    mailer: { send: async (mail) => sent.push(mail) }, onBootstrapCode: () => {}, ...options });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  t.after(async () => { await srv.close(); srv.db.close(); });
  const raw = async (method, path, body, token, lang) => {
    const res = await fetch(origin + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(lang ? { 'Content-Language': lang } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()) };
  };
  return { srv, raw, call: appClient(raw), sent, advance(ms) { time += ms; } };
}

test('가입 인증번호 메일: 머리가 없으면 예전 한국어 그대로, en 요청이면 영어 제목과 본문', async (t) => {
  // 계정이 없는 서버의 첫 가입은 메일 대신 서버 로그로 번호를 남기니, 먼저 관리자 하나를 만든다
  const boot = [];
  const { raw: r, call, sent: box } = await setup(t, { signupCode: true, onBootstrapCode: (m) => boot.push(m) });
  await r('POST', '/api/signup/code', { email: 'admin@example.com' });
  const made = await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: oldPassword, code: boot[0].code });
  assert.equal(made.status, 200, JSON.stringify(made));
  assert.equal((await r('POST', '/api/signup/code', { email: 'ko@example.com' })).status, 200);
  assert.equal((await r('POST', '/api/signup/code', { email: 'en@example.com' }, undefined, 'en')).status, 200);
  assert.equal((await r('POST', '/api/signup/code', { email: 'xx@example.com' }, undefined, 'xx')).status, 200);
  await tick();
  const mail = (to) => box.find((m) => m.to === to);
  const ko = mail('ko@example.com');
  assert.doesNotMatch(ko.html, /mailto:/);
  const code = /(\d{6})$/.exec(ko.subject)[1];
  assert.equal(ko.subject, `Oh! About 가입 인증번호 ${code}`);
  assert.equal(ko.text, `Oh! About 가입 인증번호는 ${code}예요.\n앱의 가입 화면에 이 번호를 입력해 주세요. 10분 동안 사용할 수 있어요.\n\n본인이 요청하지 않았다면 이 이메일은 무시해 주세요.`);
  const en = mail('en@example.com');
  const enCode = /(\d{6})$/.exec(en.subject)[1];
  assert.equal(en.subject, `Oh! About sign-up verification code ${enCode}`);
  assert.equal(en.text, `Your Oh! About sign-up verification code is ${enCode}.\nEnter this code on the app's sign-up screen. It expires in 10 minutes.\n\nIf you didn't request this, ignore this email.`);
  assert.equal(mail('xx@example.com').subject.startsWith('Oh! About 가입 인증번호 '), true, '모르는 언어는 한국어');
});

test('비밀번호 재설정 메일: 인증번호와 재설정 완료 메일이 요청의 언어를 따르고, 머리가 없으면 예전 한국어 그대로', async (t) => {
  const { raw, call, sent, advance } = await setup(t, { signupCode: false, supportEmail: 'desk@example.test' });
  const email = 'owner@example.com';
  const made = await call('POST', '/api/signup', { email, password: oldPassword, name: 'owner' });
  assert.equal(made.status, 200);
  // 한국어(머리 없음)
  assert.equal((await raw('POST', '/api/password/recovery/start', { email })).status, 200);
  await tick();
  const koMail = sent.at(-1);
  assert.match(koMail.html, /href="mailto:desk@example\.test"/);
  const koCode = /(\d{8})$/.exec(koMail.subject)[1];
  assert.equal(koMail.subject, `Oh! About 비밀번호 재설정 인증번호 ${koCode}`);
  assert.equal(koMail.text, `비밀번호 재설정 인증번호는 ${koCode}예요. Oh! About의 비밀번호 재설정 화면에 입력해 주세요.\n10분 동안 사용할 수 있어요. 본인이 요청하지 않았다면 이 이메일은 무시해 주세요.`);
  // 영어(번호를 다시 받으려면 1분 간격이 필요해요)
  advance(2 * 60e3);
  assert.equal((await raw('POST', '/api/password/recovery/start', { email }, undefined, 'en')).status, 200);
  await tick();
  const enMail = sent.at(-1);
  const enCode = /(\d{8})$/.exec(enMail.subject)[1];
  assert.equal(enMail.subject, `Oh! About password reset verification code ${enCode}`);
  assert.equal(enMail.text, `Your password reset verification code is ${enCode}. Enter it on the Oh! About password reset screen.\nIt expires in 10 minutes. If you didn't request this, ignore this email.`);
  // 재설정 완료(영어 요청)
  const keys = (await e2ee.passwordBundle(newPassword, { N: TEST_KDF_N })).upload;
  const done = await raw('POST', '/api/password/recovery/finish', { email, code: enCode, ...keys, client: 'mobile' }, undefined, 'en');
  assert.equal(done.status, 200, JSON.stringify(done.error));
  await tick();
  const resetMail = sent.at(-1);
  assert.match(resetMail.html, /href="mailto:desk@example\.test\?subject=/);
  assert.equal(resetMail.subject, 'Your Oh! About password was reset');
  // 글만 보이는 메일 앱에서도 언제·어느 계정인지와 알릴 주소가 있어야 해요(HTML 메일의 표·단추와 같은 내용)
  assert.match(resetMail.text, /^A new password was set in Oh! About, and your previous devices were signed out\. If you didn't request this, contact support\.\n\nWhen: \w{3}, \w{3} \d+, \d+:\d\d [AP]M KST\nAccount: owner@example\.com\nSupport: desk@example\.test$/);
  // 재설정 완료(머리 없음): 예전 한국어 그대로
  advance(2 * 60e3);
  assert.equal((await raw('POST', '/api/password/recovery/start', { email })).status, 200);
  await tick();
  const koCode2 = /(\d{8})$/.exec(sent.at(-1).subject)[1];
  const keys2 = (await e2ee.passwordBundle('third-recovery-test-fixture', { N: TEST_KDF_N })).upload;
  assert.equal((await raw('POST', '/api/password/recovery/finish', { email, code: koCode2, ...keys2, client: 'mobile' })).status, 200);
  await tick();
  assert.equal(sent.at(-1).subject, 'Oh! About 비밀번호를 재설정했어요');
  assert.match(sent.at(-1).text, /^Oh! About에서 새 비밀번호를 정했고, 쓰던 기기에서는 모두 로그아웃됐어요\. 본인이 요청하지 않았다면 고객 지원에 알려 주세요\.\n\n언제: \d+월 \d+일 \([일월화수목금토]\) 오[전후] \d+:\d\d\n계정: owner@example\.com\n고객 지원: desk@example\.test$/);
  assert.doesNotMatch(`${enMail.subject}${enMail.text}${resetMail.subject}${resetMail.text}`, /[가-힣]/);
});

test('메일 바닥글의 주소: 자체 서버는 PUBLIC_URL, 없으면 넣지 않고, 공식 서버는 공식 주소', async (t) => {
  const foot = async (options) => {
    const { raw, call, sent } = await setup(t, { signupCode: false, supportEmail: 'desk@example.test', ...options });
    const email = 'owner@example.com';
    assert.equal((await call('POST', '/api/signup', { email, password: oldPassword, name: 'owner' })).status, 200);
    assert.equal((await raw('POST', '/api/password/recovery/start', { email })).status, 200);
    await tick();
    const foot = /<b class="m-sub"[^>]*>Oh! About<\/b>(.*?)<\/td>/.exec(sent[0].html)[1];
    return [...foot.matchAll(/href="([^"]+)"/g)].map(([, href]) => href);
  };
  const desk = 'mailto:desk@example.test', official = 'https://www.ohabout.com';
  assert.deepEqual(await foot({ publicUrl: 'https://chat.example.com/' }), [desk, 'https://chat.example.com']);
  assert.deepEqual(await foot({}), [desk]);
  assert.deepEqual(await foot({ publicUrl: official }), [desk, official]);
  assert.deepEqual(await foot({ publicUrl: 'https://ohabout.com' }), [desk, official]);
  assert.deepEqual(await foot({ publicUrl: 'https://chat.example.com', officialSite: 'on' }), [desk, official]);
});
