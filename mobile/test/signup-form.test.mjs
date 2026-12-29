// 폰 가입 신청 화면: 틀린 칸이 로그인 화면처럼 표시되고, 비밀번호가 서로 다르다는 말은 한 번만 보여요(S5P-54).
// 표시된 칸은 화면 읽기에도 틀린 칸이고 까닭 글이 이어져요. 번호 단계에서 앞 단계 칸이 거절되면 그 칸으로 돌아가요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en, ko } from './support/dict.mjs';
import { load, loadApp, memoryPrefs, phone, quietRoom } from './support/screen.mjs';

const { default: Auth } = await load('ui/Auth.jsx');
const { checkPassword } = await loadApp('core/e2ee.mjs');
const dict = { ko, en };
const css = readFileSync(new URL('../src/ui/authm.css', import.meta.url), 'utf8');

const nameOf = (v, el) => el.getAttribute('aria-label') || (v.all('.m-fld').find((f) => f.querySelectorAll('input').includes(el))?.querySelector('span,label')?.textContent ?? '');

async function open(t, { signupCode = async () => ({}), signup = async () => ({}), code = true, locale = 'ko', health = async () => ({ signupCode: code, passwordMin: 8 }) } = {}) {
  const v = await phone(t, locale); const ko = dict[locale];
  const room = quietRoom({ health, accounts: async () => [], signupCode, signup, serverUrl: 'https://example.com' });
  await v.open(Auth, { room, prefs: memoryPrefs(), notice: '', deletionNotice: '' });
  await v.settle();
  await v.press(ko('auth.login.applyTitle'));
  const field = (key) => v.all('.m-fld').find((x) => x.querySelector('span').textContent.startsWith(ko(key))).querySelector('input');
  const fill = async (o) => { for (const [k, x] of Object.entries(o)) await v.type(field(k), x); };
  return {
    v, field, fill, send: () => v.on('form', 'onSubmit'),
    bad: () => v.all('.m-fld').filter((x) => x.querySelector('.m-in.bad')).map((x) => x.querySelector('span').textContent), // 빨갛게 표시된 칸의 이름
    said: () => v.all('.m-err').map((x) => x.textContent),
    /** 화면 읽기에 틀린 칸이라고 알리는 칸들: [칸 이름, 이어진 까닭 글] */
    heard: () => v.all('input').filter((x) => x.getAttribute('aria-invalid') === 'true').map((x) => [nameOf(v, x), (v.doc.getElementById(x.getAttribute('aria-describedby')) || {}).textContent || '']),
    step: () => v.all('.step').map((x) => x.textContent).join(''),
  };
}
const NAME = 'auth.login.name', EMAIL = 'account.profile.email', PW = 'auth.login.password', AGAIN = 'auth.pwConfirm', TITLE = 'auth.login.jobTitle';
const all = { [EMAIL]: 'new@example.com', [NAME]: '새사람', [PW]: '긴비밀번호1234', [AGAIN]: '긴비밀번호1234' };

for (const [name, change, key, text] of [
  ['이름이 빔', { [NAME]: ' ' }, NAME, 'auth.login.needName'],
  ['이름이 보이지 않는 글자뿐', { [NAME]: '\u3164\u200b' }, NAME, 'auth.login.needName'],
  ['이메일이 아님', { [EMAIL]: 'new@' }, EMAIL, 'errors.bad_email'],
  ['비밀번호가 빔', { [PW]: '', [AGAIN]: '' }, PW, 'mobile.auth.needPw'],
  ['두 비밀번호가 다름', { [AGAIN]: '긴비밀번호1235' }, AGAIN, 'auth.pwDiffer'],
]) test(`틀린 칸 하나만 표시되고 고치면 사라져요: ${name}`, async (t) => {
  const p = await open(t);
  await p.fill({ ...all, ...change });
  assert.deepEqual([p.bad(), p.heard()], [[], []]);
  await p.send();
  assert.deepEqual(p.bad(), [ko(key)]);
  assert.deepEqual(p.said(), [ko(text)]);
  assert.deepEqual(p.heard(), [[ko(key), ko(text)]], '화면 읽기에도 그 칸 하나와 까닭');
  await p.fill({ [key]: all[key] });
  assert.deepEqual([p.bad().length, p.said().length, p.heard().length], [0, 0, 0]);
});

test('이미 가입한 이메일이면 이메일 칸을, 칸의 잘못이 아니면 아무 칸도 표시하지 않아요', async (t) => {
  const fail = (code) => async () => { throw Object.assign(new Error(code), { code }); };
  for (const [code, want] of [['exists', 1], ['bad_email', 1], ['signup_limited', 0]]) await t.test(code, async (t2) => {
    const p = await open(t2, { code: false, signup: fail(code) });
    await p.fill(all); await p.send();
    assert.equal(p.said().length, 1);
    assert.deepEqual(p.bad(), want ? [ko(EMAIL)] : []);
  });
});

test('서로 다르다는 말: 적는 동안은 칸 아래, 누른 뒤에는 단추 위 한 곳', async (t) => {
  const p = await open(t);
  await p.fill({ ...all, [AGAIN]: '긴비밀번호1235' });
  assert.equal(p.v.all('.au-match.no').length, 1);
  assert.equal(p.said().length, 0);
  await p.send();
  assert.equal(p.said().length, 1);
  assert.match(css, /\.m-fld:has\(\.m-in\.bad\) \.au-match\.no \{ display: none; \}/);
  assert.ok(p.v.all('.m-fld').find((x) => x.querySelector('.au-match.no')).querySelector('.m-in.bad'), '표시된 칸 아래의 같은 말은 숨어요');
});

const failing = (code, more = {}) => Object.assign(new Error(code), { code, ...more });
for (const locale of ['ko', 'en']) test(`이메일과 같은 비밀번호는 번호를 보내기 전에 비밀번호 칸에서 알려요(${locale})`, async (t) => {
  const d = dict[locale]; const sent = [];
  const p = await open(t, { locale, signupCode: async (mail) => { sent.push(mail); return {}; } });
  for (const same of [all[EMAIL], 'New@Example.com']) {
    await p.fill({ ...all, [PW]: same, [AGAIN]: same }); await p.send();
    assert.deepEqual([p.bad(), p.said(), p.heard(), sent], [[d(PW)], [d('core.password.sameAsEmail')], [[d(PW), d('core.password.sameAsEmail')]], []]);
  }
  await p.fill({ [PW]: all[PW], [AGAIN]: all[AGAIN] }); await p.send();
  assert.deepEqual([sent, p.step()], [[all[EMAIL]], d('auth.login.stepOf', { n: 2, total: 2 })]);
});

for (const [code, key] of [['weak_password', PW], ['exists', EMAIL], ['bad_email', EMAIL], ['bad_domain', EMAIL], ['bad_name', NAME]]) test(`번호 단계에서 앞 단계 칸이 거절되면 그 칸으로 돌아가고 적은 글은 그대로예요: ${code}`, async (t) => {
  const tries = []; let fail = true; let codes = 0;
  const p = await open(t, {
    signupCode: async () => { codes += 1; return {}; },
    signup: async (x) => { tries.push(x); if (!fail) return { user: { status: 'pending' } }; if (code === 'weak_password') checkPassword(all[EMAIL], all[EMAIL]); throw failing(code); },
  });
  await p.fill({ ...all, [TITLE]: '팀장' }); await p.send();
  assert.equal(p.step(), ko('auth.login.stepOf', { n: 2, total: 2 }));
  await p.v.type('.code-field', '482915'); await p.send();
  assert.equal(p.step(), ko('auth.login.stepOf', { n: 1, total: 2 }));
  assert.deepEqual([p.bad(), p.said().length, p.heard().map(([name]) => name)], [[ko(key)], 1, [ko(key)]]);
  assert.equal(p.said()[0], p.heard()[0][1]);
  assert.deepEqual([EMAIL, NAME, TITLE, PW, AGAIN].map((k) => p.field(k).value), [all[EMAIL], all[NAME], '팀장', all[PW], all[AGAIN]]);
  await p.fill(key === EMAIL ? { [EMAIL]: all[EMAIL] } : key === NAME ? { [NAME]: '새이름' } : { [PW]: '다른비밀번호1234', [AGAIN]: '다른비밀번호1234' });
  assert.deepEqual([p.bad(), p.said()], [[], []]);
  fail = false; await p.send(); // 방금 받은 번호를 그대로 이어 써요
  assert.deepEqual([p.step(), p.v.all('.code-field')[0].value, codes], [ko('auth.login.stepOf', { n: 2, total: 2 }), '482915', 1]);
  await p.send();
  assert.deepEqual([tries.length, tries[1].code, tries[1].title], [2, '482915', '팀장']);
});

test('번호가 틀렸으면 번호 단계에 남아 번호 칸을, 번호와 상관없는 까닭이면 글만 보여요', async (t) => {
  for (const [code, want] of [['bad_code', 1], ['signup_limited', 0]]) await t.test(code, async (t2) => {
    const p = await open(t2, { signup: async () => { throw failing(code); } });
    await p.fill(all); await p.send();
    await p.v.type('.code-field', '482915'); await p.send();
    assert.deepEqual([p.step(), p.said().length], [ko('auth.login.stepOf', { n: 2, total: 2 }), 1]);
    assert.deepEqual([p.v.all('.code-input.bad').length, p.heard()], want ? [1, [[ko('mobile.auth.code6Label'), p.said()[0]]]] : [0, []]);
  });
});

test('로그인도 같아요: 거절되면 두 칸이 틀린 칸이고 까닭 글이 이어져요. 고치면 사라져요', async (t) => {
  const v = await phone(t);
  const room = quietRoom({ health: async () => ({ signupCode: true, passwordMin: 8 }), accounts: async () => [], login: async () => { throw Object.assign(new Error('이메일이나 비밀번호가 맞지 않아요.'), { code: 'bad_login' }); }, serverUrl: 'https://example.com' });
  await v.open(Auth, { room, prefs: memoryPrefs(), notice: '', deletionNotice: '' }); await v.settle();
  const inputs = () => v.all('input').map((x) => [x.getAttribute('aria-invalid') === 'true', (v.doc.getElementById(x.getAttribute('aria-describedby')) || {}).textContent || '']);
  assert.deepEqual(inputs(), [[false, ''], [false, '']]);
  await v.type(v.all('input')[0], 'me@example.com'); await v.type('#m-login-pw', '긴비밀번호1234');
  await v.on('form', 'onSubmit');
  const why = v.all('.m-err')[0].textContent;
  assert.ok(why);
  assert.deepEqual(inputs(), [[true, why], [true, why]]);
  await v.type('#m-login-pw', '긴비밀번호12345');
  assert.deepEqual(inputs(), [[false, ''], [false, '']]);
});

for (const locale of ['ko', 'en']) test(`번호 단계는 실제로 번호를 보낸 주소를 보여요. 되돌린 주소는 그 번호로 이어 가요(${locale})`, async (t) => {
  const d = dict[locale]; const codes = []; let go; const other = 'other@example.com';
  const p = await open(t, { locale, signupCode: async (mail) => { codes.push(mail); if (codes.length === 1) await new Promise((r) => { go = r; }); return {}; } });
  const lead = () => p.v.all('.lead')[0]?.textContent, sentTo = (email) => d('auth.login.sentTo', { email });
  await p.fill(all); await p.v.run(() => { p.v.propsOf(p.v.all('form')[0]).onSubmit({ preventDefault() {} }); });
  assert.equal(p.v.propsOf(p.field(EMAIL)).disabled, true, '보내는 동안 이메일 칸은 잠겨요(Mac 과 같음)');
  await p.v.run(() => go()); await p.v.settle();
  assert.deepEqual([lead(), codes], [sentTo(all[EMAIL]), [all[EMAIL]]]);
  await p.v.type('.code-field', '4829');
  await p.v.press(d('auth.changeEmail'));
  await p.fill({ [EMAIL]: other }); await p.send();
  assert.deepEqual([lead(), p.v.all('.code-field')[0].value, codes.length], [sentTo(other), '', 2]);
  await p.v.type('.code-field', '111111');
  await p.v.press(d('auth.changeEmail'));
  await p.fill({ [EMAIL]: all[EMAIL] }); await p.send();
  assert.deepEqual([lead(), p.v.all('.code-field')[0].value, codes.length], [sentTo(all[EMAIL]), '', 2], '다른 주소로 적던 번호는 남지 않아요');
});

test('번호를 보내는 사이 이메일이 바뀌어도 보낸 주소를 말해요', async (t) => {
  let go; const p = await open(t, { signupCode: () => new Promise((r) => { go = () => r({}); }) });
  await p.fill(all); await p.v.run(() => { p.v.propsOf(p.v.all('form')[0]).onSubmit({ preventDefault() {} }); });
  await p.fill({ [EMAIL]: 'other@example.com' }); await p.v.run(() => go()); await p.v.settle();
  assert.equal(p.v.all('.lead')[0].textContent, ko('auth.login.sentTo', { email: all[EMAIL] }));
});

test('서버 소식을 못 읽었는데 번호를 받지 않는 서버면 번호 없이 이어서 가입해요', async (t) => {
  const tries = []; let down = true;
  const p = await open(t, { health: async () => { if (down) throw failing('offline'); return { signupCode: false, passwordMin: 8 }; }, signupCode: async () => { throw failing('code_off'); }, signup: async (x) => { tries.push(x); return { user: { status: 'pending' } }; } });
  await p.fill(all); down = false; await p.send();
  assert.deepEqual([tries.length, tries[0]?.email, tries[0]?.code, p.said()], [1, all[EMAIL], undefined, []]);
});

test('앞 단계 칸으로 돌아오면 까닭 글을 보이는 자리로 굴려요. 키보드가 내려가면 넓어진 자리에서 다시 맞춰요', async (t) => {
  const { showWhy, KEYBOARD_EVENT } = await load('ui/keyboard.js');
  await t.test('화면', async (t2) => {
    const p = await open(t2, { signup: async () => { throw failing('exists'); } }); const shown = [];
    const make = p.v.doc.createElement;
    p.v.doc.createElement = (tag) => { const el = make.call(p.v.doc, tag); el.scrollIntoView = (o) => shown.push([el.getAttribute('id'), o.block]); return el; };
    await p.fill(all); await p.send();
    await p.v.type('.code-field', '482915'); await p.send();
    assert.deepEqual([p.step(), shown], [ko('auth.login.stepOf', { n: 1, total: 2 }), [['m-signup-error', 'nearest']]]);
  });
  await t.test('키보드', () => {
    const view = new EventTarget(); let px = '300px', typing = false, shown = 0;
    const was = { window: globalThis.window, document: globalThis.document };
    const list = { scrollTop: 0, contains: () => typing }; const el = { isConnected: true, closest: () => list, scrollIntoView() { shown += 1; list.scrollTop = 400; } };
    globalThis.window = view; globalThis.document = { activeElement: {}, documentElement: { style: { getPropertyValue: () => px } } };
    try {
      const down = () => { const at = []; Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => at.at(-1) ?? 400, set: (v) => at.push(v) }); view.dispatchEvent(new Event(KEYBOARD_EVENT)); return at; };
      showWhy(el); assert.equal(shown, 1);
      assert.deepEqual(down(), [], '아직 떠 있으면 그대로');
      px = '0px'; assert.deepEqual([down(), shown], [[0, 400], 2]);
      assert.deepEqual([down(), shown], [[], 2], '한 번만');
      px = '300px'; showWhy(el)(); px = '0px'; assert.deepEqual([down(), shown], [[], 3], '그치면 더 굴리지 않아요');
      px = '300px'; typing = true; assert.equal(showWhy(el), undefined, '같은 단계에서 쓰던 칸이 남아 있으면 키보드도 남아요');
      assert.equal(showWhy(null), undefined);
    } finally { Object.assign(globalThis, was); }
  });
});
