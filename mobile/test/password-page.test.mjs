// 폰의 새 비밀번호 자리(가입 말고 셋: 설정 › 비밀번호 바꾸기 · 임시 비밀번호 뒤 새로 정하기 · 비밀번호 찾기).
// 쓸 수 없는 비밀번호는 막대가 가장 약함이고, 거절된 까닭은 그 칸에 표시해요. Mac 은 app/test/signupFields.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en, ko } from './support/dict.mjs';
import { load, memoryPrefs, phone, quietRoom } from './support/screen.mjs';

const { PasswordPage } = await load('ui/Me.jsx');
const { default: Auth, Reset } = await load('ui/Auth.jsx');
const dict = { ko, en };
const failing = (code) => Object.assign(new Error(code), { code });
const MAIL = 'na.phone@example.com';

const look = (v) => ({
  boxes: () => v.all('input'),
  heard: () => v.all('input').flatMap((x, i) => (x.getAttribute('aria-invalid') === 'true' ? [[i, v.doc.getElementById(x.getAttribute('aria-describedby'))?.textContent.trim() ?? '없음']] : [])), // [몇째 칸, 이어진 까닭]
  red: () => v.all('input').flatMap((x, i) => (/(^| )bad( |$)/.test(x.className) ? [i] : [])),
  meter: () => v.all('.au-meter').map((x) => [Number(x.getAttribute('data-s')), x.textContent])[0],
  said: () => v.all('.m-err,.inline-error').map((x) => x.textContent.trim()),
  fill: async (...list) => { for (const [i, x] of list.entries()) if (x !== null) await v.type(v.all('input')[i], x); },
  send: () => v.on('form', 'onSubmit'),
});

for (const locale of ['ko', 'en']) for (const [code, at, key] of [['bad_password', 0, 'errors.bad_password'], ['weak_password', 1, 'core.password.sameAsEmail'], ['same_password', 1, 'errors.same_password_2'], ['server_down', -1, '']]) test(`설정 › 비밀번호 바꾸기: 거절된 칸을 표시하고 고치면 사라져요: ${code}(${locale})`, async (t) => {
  const v = await phone(t, locale); const p = look(v); const sent = []; let back = 0;
  const room = quietRoom({ user: { id: 1, email: MAIL }, health: async () => ({ passwordMin: 6 }), api: async (...a) => { sent.push(a); throw Object.assign(failing(code), key ? { key } : {}); } });
  await v.open(PasswordPage, { room, toast() {}, onBack: () => { back += 1; } });
  await p.fill('old-pass-1', 'New-pass-1', 'New-pass-1');
  assert.ok(p.meter()[0] > 1);
  assert.deepEqual([p.heard(), p.said()], [[], []]);
  await p.send();
  assert.deepEqual([sent.length, back, p.said().length], [1, 0, 1]);
  if (key) assert.equal(p.said()[0], dict[locale](key));
  assert.deepEqual(p.heard(), at < 0 ? [] : [[at, p.said()[0]]]);
  await v.type(p.boxes()[Math.max(at, 0)], 'other-pass-1');
  assert.deepEqual([p.heard(), p.said()], [[], []]);
});

test('설정 › 비밀번호 바꾸기: 이메일과 같은 새 비밀번호는 막대가 가장 약함이고 그 자리에서 까닭을 말해요', async (t) => {
  const v = await phone(t); const p = look(v);
  await v.open(PasswordPage, { room: quietRoom({ user: { id: 1, email: MAIL }, health: async () => ({ passwordMin: 6 }) }), toast() {}, onBack() {} });
  for (const same of [MAIL, 'NA.PHONE']) { await p.fill('old-pass-1', same); assert.deepEqual(p.meter(), [1, ko('auth.parts.notEmail')]); }
  await p.fill(null, 'abc');
  assert.deepEqual(p.meter(), [1, ko('auth.parts.moreChars', { n: 3 })]);
  assert.match(readFileSync(new URL('../src/ui/settingsAccount.css', import.meta.url), 'utf8'), /\.pw-in > input\[aria-invalid="true"\] \{ border-color: var\(--danger\); \}/);
});

test('임시 비밀번호 뒤 새로 정하기: 거절된 새 비밀번호 칸에 표시해요', async (t) => {
  for (const [code, want] of [['weak_password', 1], ['same_password', 1], ['server_down', 0]]) await t.test(code, async (t2) => {
    const v = await phone(t2); const p = look(v); let problem = '';
    const draw = () => v.open(Reset, { room, email: MAIL, temp: 'temp-1234', health: { passwordMin: 6 }, problem, setProblem: (x) => { problem = x; }, onBack() {} });
    const room = quietRoom({ serverUrl: 'https://a.example', finishReset: async () => { throw failing(code); } });
    await draw();
    await p.fill(MAIL, MAIL);
    assert.deepEqual(p.meter(), [1, ko('auth.parts.notEmail')]);
    await p.send(); await draw();
    assert.equal(p.said().length, 1);
    assert.deepEqual([p.red(), p.heard()], want ? [[0], [[0, p.said()[0]]]] : [[], []]);
    await p.fill('other-pass-1'); await draw();
    assert.deepEqual([p.red(), p.heard(), p.said()], [[], [], []]);
  });
});

test('비밀번호 찾기: 이메일과 같은 비밀번호는 기기를 고르기 전에 그 칸에서 말해요. 이메일이 아니면 이메일 칸이에요', async (t) => {
  const v = await phone(t); const p = look(v); let sent = 0;
  const room = quietRoom({ serverUrl: 'https://a.example', health: async () => ({ accountRecovery: true, trustedDeviceRecovery: true, passwordMin: 6 }), accounts: async () => [], requestPasswordRecovery: async () => ({}), checkRecoveryCode: async () => ({ ok: true }),
    deviceRecoveryCancel: async () => {}, deviceRecoveryStart: async () => { sent += 1; throw failing('weak_password'); } });
  await v.open(Auth, { room, prefs: memoryPrefs({ lastEmail: 'na@' }), notice: '', deletionNotice: '' }); await v.settle();
  await v.press(ko('auth.login.forgot'));
  await p.fill('na@'); await p.send();
  assert.deepEqual([p.red(), p.heard()], [[0], [[0, ko('auth.recovery.checkEmail')]]]);
  await p.fill(MAIL);
  assert.deepEqual([p.red(), p.heard()], [[], []]);
  await p.send(); await p.fill('12345678');
  await p.fill('na.phone');
  assert.deepEqual(p.meter(), [1, ko('auth.parts.notEmail')]);
  await p.send();
  const why = ko('core.password.sameAsEmail');
  assert.deepEqual([p.said(), p.red(), p.heard(), sent], [[why], [0], [[0, why]], 0]);
  await p.fill('other-pass-1');
  assert.deepEqual([p.said(), p.red(), p.heard()], [[], [], []]);
  await p.send(); // 기기를 고르는 화면
  await v.on(v.all('.rec-pick')[0], 'onClick');
  assert.deepEqual([sent, p.red(), p.boxes()[0].value], [1, [0], 'other-pass-1']);
});

test('임시 비밀번호 뒤 새로 정하기: 거절된 새 비밀번호를 고친 뒤 두 칸이 다르면 확인 칸만 틀린 칸이에요', async (t) => {
  const v = await phone(t); const p = look(v); let problem = '';
  const room = quietRoom({ serverUrl: 'https://a.example', finishReset: async () => { throw failing('weak_password'); } });
  const draw = () => v.open(Reset, { room, email: MAIL, temp: 'temp-1234', health: { passwordMin: 6 }, problem, setProblem: (x) => { problem = x; }, onBack() {} });
  await draw(); await p.fill(MAIL, MAIL); await p.send(); await draw();
  assert.deepEqual(p.red(), [0]);
  await p.fill('other-pass-1'); await draw(); await p.send(); await draw();
  assert.deepEqual([p.said(), p.red(), p.heard()], [[ko('auth.pwDiffer')], [1], [[1, ko('auth.pwDiffer')]]]);
});

test('비밀번호 찾기: 이메일이 틀렸을 때만 이메일 칸이 틀린 칸이에요', async (t) => {
  for (const [code, want] of [['bad_email', 1], ['offline', 0], ['recovery_limited', 0], ['server_busy', 0]]) await t.test(code, async (t2) => {
    const v = await phone(t2); const p = look(v);
    const room = quietRoom({ serverUrl: 'https://a.example', health: async () => ({ accountRecovery: true, passwordMin: 6 }), accounts: async () => [], requestPasswordRecovery: async () => { throw failing(code); } });
    await v.open(Auth, { room, prefs: memoryPrefs({ lastEmail: `${code}@example.com` }), notice: '', deletionNotice: '' }); await v.settle();
    await v.press(ko('auth.login.forgot')); await p.send();
    assert.equal(p.said().length, 1);
    assert.deepEqual([p.red(), p.heard()], want ? [[0], [[0, p.said()[0]]]] : [[], []]);
  });
});
