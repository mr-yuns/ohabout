// Mac 가입·비밀번호 다시 정하기·바꾸기: 쓸 수 없는 비밀번호는 막대가 가장 약함이고, 거절된 까닭은 그 칸에 표시해요.
// 표시된 칸은 화면 읽기에도 틀린 칸이고 까닭 글이 이어져요. 폰은 mobile/test/signup-form.test.mjs · password-page.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';
import { fakeApi, loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ Auth: 'src/components/Auth.jsx', Settings: 'src/dialogs/Settings.jsx', strengthOf: 'src/components/authParts.jsx#strengthOf' });
const dict = { ko: createI18n('ko').t, en: createI18n('en').t };
const noop = () => {};
const failing = (code, message = code) => Object.assign(new Error(message), { code });
const all = { name: '새사람', email: 'new.person@example.com', title: '팀장', password: 'long-enough-1', password2: 'long-enough-1' };
const info = { signupApproval: true, signupCode: true, accountRecovery: true, trustedDeviceRecovery: true, passwordMin: 6 };

/** 화면에서 봐요: 빨간 칸 · 화면 읽기에 틀린 칸과 이어진 글 · 보이는 까닭 · 막대 */
const look = (page) => {
  const ids = (list) => list.map((x) => x.getAttribute('id'));
  return {
    red: () => page.all('.au-bad').flatMap((f) => ids(f.querySelectorAll('input'))),
    heard: () => page.all('input').filter((x) => x.getAttribute('aria-invalid') === 'true').map((x) => [x.getAttribute('id'), String(x.getAttribute('aria-describedby')).split(' ').map((id) => page.doc.getElementById(id)?.textContent ?? '없음').join('|')]),
    said: () => page.all('.au-err').map((x) => x.textContent),
    meter: () => page.all('.au-meter').map((x) => [Number(x.getAttribute('data-s')), x.textContent])[0],
    value: (id) => page.all(`#${id}`)[0]?.value,
    fill: async (o) => { for (const [id, v] of Object.entries(o)) await page.type(`#${id}`, v); },
    send: () => page.on('form', 'onSubmit'),
  };
};
async function auth(t, { room = {}, locale = 'ko', ...props } = {}) {
  const page = await mac(t, mods, { locale, room: { serverInfo: async () => info, accounts: async () => [], ...room } });
  await page.open(mods.Auth, { serverUrl: 'https://a.example', lastEmail: '', notice: '', onLoggedIn: noop, onSwitchAccount: noop, ...props });
  await page.settle();
  return Object.assign(page, look(page));
}
async function signup(t, own = {}) {
  const page = await auth(t, own);
  await page.press(dict[own.locale || 'ko']('auth.login.applyTitle'));
  return page;
}
const step = (page) => page.all('.au-stepbar')[0]?.textContent;

test('막대: 쓸 수 없는 비밀번호는 글자 종류가 많아도 가장 약함이에요', () => {
  const mail = 'New.Person1@Example.com';
  for (const pw of [mail, mail.toLowerCase(), 'New.Person1', 'new.person1', `Aa1!${'x'.repeat(200)}`, 'Aa1!']) assert.equal(mods.strengthOf(pw, 6, mail), 1, pw.slice(0, 24));
  assert.ok(mods.strengthOf('New.Person2', 6, mail) > 1);
  assert.ok(mods.strengthOf(mail, 6) > 1, '이메일을 모르면 글자만 봐요');
  assert.equal(mods.strengthOf('', 6, mail), 0);
});

for (const locale of ['ko', 'en']) test(`가입: 이메일과 같은 비밀번호는 막대가 가장 약함이고, 번호를 보내기 전에 그 칸에서 말해요(${locale})`, async (t) => {
  const d = dict[locale]; const codes = [];
  const page = await signup(t, { locale, room: { signupCode: async (mail) => { codes.push(mail); return {}; } } });
  for (const same of [all.email, 'New.Person']) {
    await page.fill({ ...all, password: same, password2: same });
    assert.deepEqual(page.meter(), [1, d('auth.parts.notEmail')], '남은 글자 수 자리에서 까닭을 바로 말해요');
    assert.deepEqual([page.red(), page.heard()], [[], []]);
    await page.send();
    const why = d('core.password.sameAsEmail');
    assert.deepEqual([page.red(), page.said(), page.heard(), codes], [['password'], [why], [['password', why]], []]);
  }
  await page.fill({ password: 'abc' });
  assert.deepEqual([page.meter(), page.red(), page.said(), page.heard()], [[1, d('auth.parts.moreChars', { n: 3 })], [], [], []]);
  await page.fill({ password: all.password, password2: all.password2 });
  assert.ok(page.meter()[0] > 1);
  await page.send();
  assert.deepEqual([codes, step(page)], [[all.email], d('auth.login.stepOf', { n: 2, total: 2 })]);
});

for (const [name, change, id, key] of [
  ['이름이 빔', { name: ' ' }, 'name', 'auth.login.needName'],
  ['이름이 보이지 않는 글자뿐', { name: '\u3164\u200b' }, 'name', 'auth.login.needName'],
  ['이메일이 아님', { email: 'new@' }, 'email', 'errors.bad_email'],
  ['두 비밀번호가 다름', { password2: 'long-enough-2' }, 'password2', 'auth.pwDiffer'],
]) test(`가입: 틀린 칸 하나만 틀린 칸이라고 읽히고 까닭이 이어져요: ${name}`, async (t) => {
  const page = await signup(t);
  await page.fill({ ...all, ...change }); await page.send();
  const why = dict.ko(key);
  assert.deepEqual([page.red(), page.said(), page.heard()], [[id], [why], [[id, why]]]);
  await page.fill({ [id]: all[id] });
  assert.deepEqual([page.red(), page.said(), page.heard()], [[], [], []]);
});

const [ONE, TWO] = [1, 2].map((n) => dict.ko('auth.login.stepOf', { n, total: 2 }));
for (const [code, id] of [['exists', 'email'], ['bad_domain', 'email'], ['bad_email', 'email'], ['bad_name', 'name'], ['weak_password', 'password']]) test(`번호 단계에서 앞 단계 칸이 거절되면 그 칸으로 돌아가고 적은 글은 그대로예요: ${code}`, async (t) => {
  const tries = []; let fail = true; let codes = 0;
  const page = await signup(t, { room: { signupCode: async () => { codes += 1; return {}; }, signup: async (...a) => { tries.push(a); if (fail) throw failing(code, '거절된 까닭'); return { user: { status: 'pending' } }; } } });
  await page.fill(all); await page.send();
  assert.equal(step(page), TWO);
  await page.type('#signup-code', '482915'); await page.send();
  assert.equal(step(page), ONE);
  assert.deepEqual([page.red(), page.said(), page.heard()], [[id], ['거절된 까닭'], [[id, '거절된 까닭']]]);
  assert.deepEqual(Object.keys(all).map(page.value), Object.values(all));
  await page.fill({ [id]: all[id] });
  assert.deepEqual([page.red(), page.said()], [[], []]);
  fail = false; await page.send(); // 방금 받은 번호를 그대로 이어 써요
  assert.deepEqual([step(page), page.value('signup-code'), codes], [TWO, '482915', 1]);
  await page.send();
  assert.deepEqual([tries.length, tries[1]], [2, [all.email, all.name, all.password, all.title, '482915']]);
});

test('번호 단계에서 이메일을 바꾸면 그 번호는 쓰지 않고 새 이메일로 다시 받아요', async (t) => {
  const codes = [];
  const page = await signup(t, { room: { signupCode: async (mail) => { codes.push(mail); return {}; }, signup: async () => { throw failing('exists'); } } });
  await page.fill(all); await page.send();
  await page.type('#signup-code', '482915'); await page.send();
  await page.fill({ email: 'other@example.com' }); await page.send();
  assert.deepEqual([codes, step(page), page.value('signup-code')], [[all.email, 'other@example.com'], TWO, '']);
});

test('이메일을 고쳤다가 되돌리면 메일로 받은 번호로 이어 가고, 두 주소의 번호가 섞이지 않아요', async (t) => {
  const codes = [], tries = []; const other = 'other@example.com';
  const page = await signup(t, { room: { signupCode: async (mail) => { codes.push(mail); if (codes.filter((x) => x === mail).length > 1) throw failing('too_many_codes'); return {}; }, signup: async (...a) => { tries.push([a[0], a[4]]); throw failing('bad_code'); } } });
  const back = () => page.press(dict.ko('auth.login.signupInfo'));
  const sentTo = (email) => page.all('.au-head').some((x) => x.textContent.includes(dict.ko('auth.login.sentTo', { email })));
  await page.fill(all); await page.send();
  await page.type('#signup-code', '4829'); await back();
  await page.fill({ email: `${all.email}x` });
  assert.equal(step(page), ONE, '고치는 동안 화면이 넘어가지 않아요');
  await page.fill({ email: all.email });
  assert.equal(step(page), ONE);
  await page.send();
  assert.deepEqual([step(page), page.value('signup-code'), page.said(), codes, sentTo(all.email)], [TWO, '4829', [], [all.email], true]);
  await back(); await page.fill({ email: other }); await page.send();
  assert.deepEqual([step(page), page.value('signup-code'), codes, sentTo(other)], [TWO, '', [all.email, other], true]);
  await page.type('#signup-code', '111111'); await back();
  await page.fill({ email: all.email.toUpperCase() }); await page.send(); // 대소문자만 다르면 같은 주소
  assert.deepEqual([step(page), page.value('signup-code'), codes.length, sentTo(all.email)], [TWO, '', 2, true], '다른 주소로 적던 번호는 남지 않아요');
  await page.type('#signup-code', '482915'); await page.send();
  assert.deepEqual(tries, [[all.email.toUpperCase(), '482915']]);
});

test('번호를 보내는 동안 이메일 칸은 잠기고, 번호는 보낸 주소에만 이어져요', async (t) => {
  const codes = []; let go;
  const page = await signup(t, { room: { signupCode: async (mail) => { codes.push(mail); if (codes.length === 1) await new Promise((r) => { go = r; }); return {}; } } });
  await page.fill(all); await page.run(() => { page.propsOf(page.all('form')[0]).onSubmit({ preventDefault() {} }); });
  assert.equal(page.propsOf(page.all('#email')[0]).disabled, true);
  await page.fill({ email: 'other@example.com' }); // 잠금을 지나 바뀌었더라도
  await page.run(() => go()); await page.settle();
  assert.deepEqual([step(page), page.propsOf(page.all('#email')[0]).disabled], [ONE, false]);
  await page.send();
  assert.deepEqual([codes, step(page)], [[all.email, 'other@example.com'], TWO]);
});

for (const locale of ['ko', 'en']) test(`서버 소식을 못 읽은 채 신청해도 번호 단계로 이어져요(${locale})`, async (t) => {
  for (const later of ['읽힘', '또 못 읽음', '최소 글자 수가 더 김']) await t.test(later, async (t2) => {
    const d = dict[locale]; const codes = [], tries = []; let reads = 0; let down = true;
    const page = await auth(t2, { locale, room: {
      serverInfo: async () => { reads += 1; if (down) throw failing('offline'); return { ...info, signupApproval: false, passwordMin: later === '최소 글자 수가 더 김' ? 20 : 6 }; },
      signupCode: async (mail) => { codes.push(mail); return {}; }, signup: async (...a) => { tries.push(a[4]); if (!a[4]) throw failing('bad_code'); return { user: { status: 'pending' } }; } } });
    await page.press(d('auth.login.signupBtn'));
    await page.fill(all); down = later === '또 못 읽음'; const had = reads; await page.send();
    assert.equal(reads, had + 1);
    if (later === '최소 글자 수가 더 김') { assert.deepEqual([codes, page.red(), page.said()], [[], ['password'], [d('core.password.tooShort', { n: 20 })]]); return; }
    assert.deepEqual([step(page), page.said(), codes, tries], [d('auth.login.stepOf', { n: 2, total: 2 }), [], [all.email], [undefined]]);
    await page.type('#signup-code', '482915'); await page.send();
    assert.deepEqual(tries, [undefined, '482915']);
  });
});

test('비밀번호 찾기: 이메일이 틀렸을 때만 이메일 칸이 틀린 칸이에요', async (t) => {
  for (const [code, want] of [['bad_email', 1], ['offline', 0], ['recovery_limited', 0], ['server_busy', 0], ['', 1]]) await t.test(code || '이메일 모양이 아님', async (t2) => {
    const page = await auth(t2, { lastEmail: code ? all.email : 'na@', room: { recoveryStart: async () => { throw failing(code, '까닭'); } } });
    await page.press(dict.ko('auth.login.forgot')); await page.send();
    const why = code ? '까닭' : dict.ko('auth.recovery.checkEmail');
    assert.deepEqual([page.said(), page.red(), page.heard()], [[why], want ? ['recovery-email'] : [], want ? [['recovery-email', why]] : []]);
    await page.fill({ 'recovery-email': 'ha@example.com' });
    assert.deepEqual([page.said(), page.red()], [[], []]);
  });
});

test('번호가 틀렸으면 번호 칸을, 어느 칸의 잘못도 아니면 글만 보여요', async (t) => {
  for (const [code, want] of [['bad_code', 1], ['signup_limited', 0], ['too_many_codes', 0]]) await t.test(code, async (t2) => {
    const page = await signup(t2, { room: { signupCode: async () => ({}), signup: async () => { throw failing(code, '까닭'); } } });
    await page.fill(all); await page.send();
    await page.type('#signup-code', '482915'); await page.send();
    assert.deepEqual([step(page), page.said().length, page.red()], [TWO, 1, []]);
    assert.deepEqual(page.heard(), want ? [['signup-code', page.said()[0]]] : []);
  });
  await t.test('번호를 보내지 못함', async (t2) => {
    const page = await signup(t2, { room: { signupCode: async () => { throw failing('signup_limited', '잠시 뒤에 다시 시도해 주세요.'); } } });
    await page.fill(all); await page.send();
    assert.deepEqual([step(page), page.said(), page.red(), page.heard()], [ONE, ['잠시 뒤에 다시 시도해 주세요.'], [], []]);
  });
});

test('[가입 정보]로 돌아가 다시 누르면 방금 받은 번호로 이어 가요', async (t) => {
  let codes = 0;
  const page = await signup(t, { room: { signupCode: async () => { codes += 1; if (codes > 1) throw failing('too_many_codes'); return {}; } } });
  await page.fill(all); await page.send();
  await page.type('#signup-code', '4829');
  await page.press(dict.ko('auth.login.signupInfo'));
  assert.deepEqual([step(page), page.value('name')], [ONE, all.name]);
  await page.send();
  assert.deepEqual([step(page), page.value('signup-code'), page.said(), codes], [TWO, '4829', [], 1]);
});

test('로그인: 거절되면 비밀번호 칸이 틀린 칸이고 까닭이 이어져요. 고치면 사라져요', async (t) => {
  const page = await auth(t, { room: { login: async () => { throw failing('bad_login', '이메일이나 비밀번호가 맞지 않아요.'); } } });
  await page.fill({ email: all.email, password: 'wrong-one' }); await page.send();
  assert.deepEqual([page.red(), page.heard()], [['password'], [['password', '이메일이나 비밀번호가 맞지 않아요.']]]);
  await page.fill({ password: 'wrong-two' });
  assert.deepEqual([page.red(), page.heard(), page.said()], [[], [], []]);
});

test('임시 비밀번호로 들어와 새로 정할 때: 거절된 새 비밀번호 칸에 표시해요', async (t) => {
  for (const [code, message] of [['weak_password', dict.ko('core.password.sameAsEmail')], ['same_password', dict.ko('errors.same_password')], ['server_down', '잠시 뒤에 다시 시도해 주세요.']]) await t.test(code, async (t2) => {
    const page = await auth(t2, { room: { login: async () => { throw failing('must_change'); }, resetFinish: async () => { throw failing(code, message); } } });
    await page.fill({ email: all.email, password: 'temp-1234' }); await page.send();
    await page.fill({ 'new-pw': all.email });
    assert.deepEqual(page.meter(), [1, dict.ko('auth.parts.notEmail')]);
    await page.fill({ 'new-pw2': all.email }); await page.send();
    assert.deepEqual([page.said(), page.red(), page.heard()], code === 'server_down' ? [[message], [], []] : [[message], ['new-pw'], [['new-pw', message]]]);
    await page.fill({ 'new-pw': all.password });
    assert.deepEqual([page.said(), page.red(), page.heard()], [[], [], []]);
  });
});

test('비밀번호 찾기: 이메일과 같은 비밀번호는 기기를 고르기 전에, 마칠 때 거절되면 그 칸으로 돌아가 말해요', async (t) => {
  const mail = 'na.fields@example.com', why = dict.ko('core.password.sameAsEmail'); let sent = 0;
  const page = await auth(t, { lastEmail: mail, room: { recoveryStart: async () => ({}), recoveryCheck: async () => ({ ok: true }), deviceRecoveryCancel: async () => {},
    deviceRecoveryStart: async () => { sent += 1; throw failing('weak_password', '서버가 거절한 까닭'); } } });
  await page.press(dict.ko('auth.login.forgot'));
  await page.send(); await page.type('#recovery-code', '12345678');
  await page.fill({ 'recovery-password': 'na.fields' });
  assert.deepEqual(page.meter(), [1, dict.ko('auth.parts.notEmail')]);
  await page.send();
  assert.deepEqual([page.said(), page.red(), page.heard(), sent], [[why], ['recovery-password'], [['recovery-password', why]], 0]);
  await page.fill({ 'recovery-password': all.password });
  assert.deepEqual([page.said(), page.red(), page.heard()], [[], [], []]);
  await page.send();
  await page.on(page.all('.rec-pick')[0], 'onClick');
  assert.deepEqual([sent, page.said(), page.red(), page.value('recovery-password')], [1, ['서버가 거절한 까닭'], ['recovery-password'], all.password]);
});

for (const [code, id] of [['bad_password', 's-cur'], ['weak_password', 's-next'], ['same_password', 's-next'], ['server_down', '']]) test(`설정 › 비밀번호 바꾸기: 거절된 칸을 표시하고 고치면 사라져요: ${code}`, async (t) => {
  const net = fakeApi({ 'PATCH /api/me': () => { throw failing(code, '거절된 까닭'); } });
  const page = await mac(t, mods, { room: { api: net.api, serverInfo: async () => info } });
  await page.open(mods.Settings, { user: { id: 1, name: '김하늘', email: 'boss@example.com', features: {} }, serverUrl: 'https://a.example', prefs: {}, org: null, rooms: [], initialTab: 'account', onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: noop, onLogout: noop });
  await page.press(dict.ko('account.login.change'));
  const { heard, fill } = look(page);
  await fill({ 's-cur': 'old-pass-1', 's-next': 'new-pass-1', 's-again': 'new-pass-1' });
  await page.on('#s-pwform', 'onSubmit');
  assert.equal(net.count('PATCH /api/me'), 1);
  assert.equal(page.doc.getElementById('s-pw-error').textContent, '거절된 까닭');
  assert.deepEqual(heard().map(([x, why]) => [x, why.endsWith('거절된 까닭')]), id ? [[id, true]] : []);
  assert.ok(page.doc.getElementById(page.all('#s-next')[0].getAttribute('aria-describedby').split(' ')[0]).textContent.length > 0, '몇 자 이상인지는 늘 이어져요');
  await fill({ [id || 's-cur']: 'other-pass-1' });
  assert.deepEqual([heard(), page.doc.getElementById('s-pw-error')], [[], null]);
});

async function account(t, { user = {}, locale = 'ko', api = {} } = {}) {
  const net = fakeApi(api);
  const page = await mac(t, mods, { locale, room: { api: net.api, serverInfo: async () => info } });
  await page.open(mods.Settings, { user: { id: 1, name: '김하늘', email: 'boss@example.com', features: {}, ...user }, serverUrl: 'https://a.example', prefs: {}, org: null, rooms: [], initialTab: 'account', onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: noop, onLogout: noop });
  return Object.assign(page, look(page), { net });
}
for (const locale of ['ko', 'en']) test(`설정 › 비밀번호 바꾸기: 이메일과 같으면 최소 글자 수 자리에서 까닭을 말해요(${locale})`, async (t) => {
  const d = dict[locale]; const page = await account(t, { locale });
  await page.press(d('account.login.change'));
  const hint = () => page.doc.getElementById('s-next-min'); const min = d('account.login.minLen', { n: 6 });
  for (const [pw, text, cls] of [['', min, 'hint'], ['boss', min, 'hint'], ['boss@example.com', d('auth.parts.notEmail'), 'set-err'], ['new-pass-1', min, 'hint ok']]) {
    await page.fill({ 's-next': pw });
    assert.deepEqual([hint().textContent, hint().getAttribute('class')], [text, cls], pw);
  }
  assert.ok(page.all('#s-next')[0].getAttribute('aria-describedby').includes('s-next-min'));
});

test('설정 › 이름: 보이지 않는 글자뿐이면 저장 전에 말하고, 앞서 지은 이름은 다른 칸을 막지 않아요', async (t) => {
  await t.test('바꾸기', async (t2) => {
    const page = await account(t2);
    await page.fill({ 's-name': '\u3164' });
    const save = () => page.all('button').find((b) => b.textContent === dict.ko('common.save'));
    assert.deepEqual([page.all('.set-err').map((x) => x.textContent), page.all('#s-name')[0].getAttribute('aria-invalid'), page.propsOf(save()).disabled], [[dict.ko('account.profile.nameRequired')], 'true', true]);
    await page.fill({ 's-name': '하늘' });
    assert.deepEqual([page.all('.set-err').length, page.propsOf(save()).disabled], [0, false]);
  });
  await t.test('앞서 지은 이름', async (t2) => {
    const sent = []; const page = await account(t2, { user: { name: '\u1160' }, api: { 'PATCH /api/me': (body) => { sent.push(body); return { user: { id: 1, name: '\u1160', title: '팀장', email: 'boss@example.com', features: {} } }; } } });
    await page.fill({ 's-title': '팀장' });
    assert.equal(page.all('.set-err').length, 0);
    await page.press(dict.ko('common.save'));
    assert.equal(sent.length, 1);
  });
});

test('틀린 칸은 커서가 있어도 빨간 테두리예요', () => {
  const css = readFileSync(new URL('../src/auth.css', import.meta.url), 'utf8');
  const [blue, red] = [css.indexOf('.auth .au-fld .input:focus'), css.indexOf('.auth .au-bad .input:focus { box-shadow: inset 0 0 0 1.5px var(--danger)')];
  assert.ok(blue > 0 && red > blue, '같은 무게라 뒤에 있어야 이겨요');
  assert.match(readFileSync(new URL('../src/settingsPage.css', import.meta.url), 'utf8'), /#s-pwform \.input\[aria-invalid="true"\] \{ border-color: var\(--danger\); \}/);
});
