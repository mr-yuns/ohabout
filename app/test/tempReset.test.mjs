// 임시 비밀번호로 들어온 뒤: "본인 확인" → "새 비밀번호" 두 걸음(Mac·폰 공용 규칙과 두 화면의 순서)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CODE_LEN, TEMP_START, blockedText, codeRefused, maskEmail, noDeviceText, resendAtOf, setResendAt, tempReset } from '../src/lib/tempReset.js';
import { createI18n } from '../core/i18n/index.mjs';

const at = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const part = (s, from) => { const i = s.indexOf(from); return s.slice(i, s.indexOf('\n}\n', i)); };
const run = (...acts) => acts.reduce(tempReset, TEMP_START);

test('번호가 맞다고 확인된 뒤에만 둘째 걸음으로 가요', () => {
  assert.equal(TEMP_START.step, 'mail');
  const full = run({ type: 'code', value: '12345678' });
  assert.deepEqual([full.step, CODE_LEN], ['mail', 8]);
  const s = tempReset(full, { type: 'ok' });
  assert.deepEqual([s.step, s.code], ['pw', '12345678']);
  for (const [p, ask] of [['app/src/components/Auth.jsx', /setSeen\(await check\(value\)\);\s+go\(\{ type: 'ok' \}\)/], ['mobile/src/ui/Auth.jsx', /await \(identity \? room\.identityCheck\(value\) : room\.checkRecoveryCode\(email, value\)\.catch\(passBlocked\)\);\s+go\(\{ type: 'ok' \}\)/]]) {
    assert.match(at(p), ask, p);
    assert.equal(at(p).split("{ type: 'ok' }").length - 1, 1, p);
  }
});

test('번호를 확인하지 못했거나 막혀 있으면 첫 걸음에서 붉은 칸 없이 알리고, 정해 둔 비밀번호로 이어서 마칠 일은 기억해요', () => {
  const s = run({ type: 'code', value: '12345678' }, { type: 'note', message: '연결할 수 없어요' });
  assert.deepEqual([s.step, s.code, s.bad, s.note, s.again], ['mail', '', '', '연결할 수 없어요', false]);
  assert.equal(tempReset(s, { type: 'code', value: '1' }).note, '');
  assert.equal(run({ type: 'refused', message: 'x' }, { type: 'note', message: 'y' }).again, true);
});

test('번호가 틀렸으면 첫 걸음으로 돌아와 번호 칸에 알리고, 다시 다 넣으면 이어서 마쳐요', () => {
  const back = run({ type: 'code', value: '12345678' }, { type: 'refused', message: '번호가 맞지 않아요' });
  assert.deepEqual([back.step, back.code, back.bad, back.again], ['mail', '', '번호가 맞지 않아요', true]);
  const typing = tempReset(back, { type: 'code', value: '8' });
  assert.deepEqual([typing.bad, typing.again], ['', true]); // 고치기 시작하면 붉은 글을 걷고, 이어서 마칠 일은 기억해요
  assert.deepEqual([tempReset(tempReset(typing, { type: 'code', value: '87654321' }), { type: 'ok' })].map((x) => [x.step, x.again]), [['pw', true]]);
});

test('번호 없이 둘째 걸음으로 갈 수 없고, 뒤로 가면 처음부터 다시 해요', () => {
  assert.equal(run({ type: 'code', value: '123' }, { type: 'skip' }).step, 'mail');
  assert.deepEqual(run({ type: 'code', value: '12345678' }, { type: 'ok' }, { type: 'back' }), TEMP_START);
  for (const p of ['app/src/components/Auth.jsx', 'mobile/src/ui/Auth.jsx']) {
    const s = at(p);
    assert.match(s, /noMail (?:&&|\?) <p [^>]*>\{t\('auth\.login\.mailLost'\)\}/, p); // "이메일을 받을 수 없어요"는 넘어가지 않고 어떻게 하면 되는지 알려요
    assert.doesNotMatch(s, /type: 'skip'|mailSkipped/, p);
    assert.match(s, /err\??\.code === 'reset_code_required'/, p); // 서버 소식을 받기 전에 넣었으면 번호를 받는 걸음으로
  }
});

test('쓰던 기기에서 거절해 막혔으면 언제부터 다시 되는지만 알리고, 다른 오류면 아무 말도 하지 않아요', () => {
  const { t } = createI18n('ko');
  assert.match(blockedText({ code: 'recovery_rejected', detail: { until: new Date(Date.now() + 36e5).toISOString() } }, t), /^.+까지 비밀번호를 새로 정할 수 없어요\. 로그인된 기기에서 승인해 주세요\.$/);
  assert.equal(blockedText({ code: 'recovery_rejected' }, t), '');
});

test('D-28: 회사 관리자에게 부탁할 수 있는 계정이면 막힌 때를 알리는 글마다 그 길도 함께 말해요. 옛 서버면 말하지 않아요', () => {
  const until = new Date(Date.now() + 36e5).toISOString();
  const err = (detail) => ({ code: 'recovery_rejected', detail: { until, ...detail } });
  for (const [lang, ask] of [['ko', /회사 관리자에게 임시 비밀번호를/], ['en', /temporary password/]]) {
    const { t } = createI18n(lang);
    for (const alone of [false, true]) {
      assert.match(blockedText(err({ orgCanReset: true }), t, alone), ask, lang);
      for (const none of [{}, { orgCanReset: false }, { orgCanReset: 'yes' }]) assert.doesNotMatch(blockedText(err(none), t, alone), ask, lang);
    }
    assert.match(noDeviceText({ until, orgCanReset: true }, t), ask);
    assert.doesNotMatch(noDeviceText({ until, orgCanReset: false }, t), ask);
  }
  const { t } = createI18n('ko');
  assert.match(blockedText(err({ orgCanReset: true }), t), /^.+까지 비밀번호를 새로 정할 수 없어요\. 로그인된 기기에서 승인하거나 회사 관리자에게 임시 비밀번호를 받아 주세요\.$/);
});

test('번호를 보내지 못했으면 번호 칸 아래에 알리되 번호가 틀린 것처럼 붉은 칸을 만들지 않아요', () => {
  const s = run({ type: 'unsent', message: '연결할 수 없어요' });
  assert.deepEqual([s.bad, s.unsent, s.step], ['', '연결할 수 없어요', 'mail']);
  assert.equal(tempReset(s, { type: 'sent' }).unsent, '');
});

test('번호 때문에 못 들어간 것만 첫 걸음으로 돌아가요', () => {
  assert.deepEqual(['bad_recovery_code', 'recovery_limited', 'reset_expired', 'offline', undefined].map((code) => codeRefused({ code })), [true, true, false, false, false]);
});

test('이메일은 앞 글자만 보여요', () => {
  assert.equal(maskEmail('external@outside.example'), 'ex***@outside.example');
  assert.equal(maskEmail('ab@c.kr'), 'a***@c.kr');
  assert.equal(maskEmail(''), '');
});

test('두 앱 모두: 번호가 틀린 글은 번호 칸 바로 아래, 비밀번호 화면에는 번호 칸이 없고 잃는 것은 한 번만', () => {
  for (const p of ['app/src/components/Auth.jsx', 'mobile/src/ui/Auth.jsx']) {
    const s = at(p);
    assert.match(s, /useReducer\(tempReset, TEMP_START\)/, p);
    assert.equal(part(s, p.startsWith('app') ? 'function ResetSteps(' : 'function Reset(').split("'auth.login.resetLost'").length - 1, 1, p);
    assert.match(s, /<Err id="(?:auth|m-reset)-error">[^\n]+\n\s+\{\/\*[^\n]+\n\s+<p className="(?:au-hint|m-note)">\{[^\n]*'auth\.login\.resetLost'\)\}/, `${p}: 비밀번호가 다르다는 글은 칸 바로 아래`);
    assert.doesNotMatch(s, /auth\.login\.(mailWhy|mailUse|resetSub)/, p);
    // 번호 칸 → 틀린 글 → 다시 받기 순서(폰은 Code 부품)
    assert.match(s, /<CodeInput (?:id="temp-code" length=\{CODE_LEN\}|length=\{n\})[^\n]*\/>\n\s+\{why (?:&&|\?) <Err id=[^\n]+\n\s+(?:<div className="au-resendrow">|\{resend \?)/, p);
  }
});

test('닫힌 채널의 [본인 확인하기]도 두 앱 모두 같은 두 걸음을 써요: 이메일을 다시 묻지 않고, 번호는 눌러서 보내고, 로그인 화면으로 보내지 않아요', () => {
  for (const [p, steps] of [['app/src/components/Auth.jsx', 'ResetSteps'], ['mobile/src/ui/Auth.jsx', 'Reset']]) {
    const s = at(p), screen = part(s, 'export function IdentityScreen('), two = part(s, `function ${steps}(`);
    assert.match(screen, new RegExp(`<${steps} [\\s\\S]*(?:codeBy="mail"|resetCode: 'mail')`), p);
    assert.doesNotMatch(screen, /recoveryStart|requestPasswordRecovery|auth\.toLogin/, p);
    assert.match(two, /sent && !(?:temp|step)\.unsent \? 'auth\.login\.sentTo' : 'auth\.login\.tempWill'/, p);
    assert.match(two, /t\('auth\.getCode'\)/, p);
    assert.doesNotMatch(two, /auth\.toLogin/, p);
    assert.match(s, /auth\.login\.otherOut/, p);
    assert.doesNotMatch(s, /identityReset/, p);
  }
  // 메일은 채널에서 돌아와도 1분 안에는 다시 보내지 않고 방금 받은 번호를 이어 써요.
  setResendAt('s a@b.c', 5000);
  assert.deepEqual([resendAtOf('s a@b.c', 4000), resendAtOf('s a@b.c', 5000), resendAtOf('s x@b.c', 4000)], [5000, 0, 0]);
  setResendAt('s a@b.c', 0);
  const text = (lang, k, p) => createI18n(lang).t(`auth.login.${k}`, p);
  assert.equal(text('ko', 'tempWill', { email: 'le***@example.com' }), 'le***@example.com으로 번호를 보낼게요.');
  assert.equal(text('ko', 'sentTo', { email: 'le***@example.kr' }), 'le***@example.kr로 보낸 번호를 입력해 주세요.');
  assert.equal(text('en', 'tempWill', { email: 'le***@example.com' }), "We'll send a code to le***@example.com.");
});

test('사전: 두 언어에 같은 뜻으로 있고, 영어에 한글이 없어요', () => {
  const ko = createI18n('ko').t, en = createI18n('en').t;
  assert.equal(ko('auth.login.sentTo', { email: 'ex***@outside.example' }), 'ex***@outside.example로 보낸 번호를 입력해 주세요.');
  for (const k of ['tempCheck', 'sentTo', 'tempWill', 'resetLost', 'mailLost', 'tempOperator']) assert.doesNotMatch(en(`auth.login.${k}`, { email: 'a@b.c' }), /[가-힣]|auth\./, k);
  // 문장 가운데의 날짜는 소문자로(“until Tomorrow 1:03 PM” 으로 보이던 것)
  for (const k of ['auth.recovery.blocked', 'settings.users.tempUntil']) assert.match(en(k, { when: 'Tomorrow 1:03 PM' }), / until tomorrow 1:03 PM\./, k);
  assert.equal(ko('auth.login.mailLost'), '이 이메일을 더 쓸 수 없으면 관리자에게 새 이메일로 초대해 달라고 해 주세요.');
  assert.match(ko('auth.login.tempOperator'), /서버를 운영하는 사람에게 인증번호를 받아/);
});

test('본인 확인과 새 비밀번호 화면: 다시 받기는 글자만, 다 넣기 전에는 끝내는 단추를 누를 수 없음(Mac·폰 같음)', () => {
  for (const [p, steps] of [['app/src/components/Auth.jsx', 'ResetSteps'], ['mobile/src/ui/Auth.jsx', 'Reset']]) {
    const two = part(at(p), `function ${steps}(`);
    assert.match(two, /<RetryButton(?: className="btn sm[^"]*")? disabled=\{sending \|\| checking \|\| wait > 0\}/, `${p}: 글자만 있는 다시 하기 부품(그림과 글자를 함께 쓰지 않음)`);
    assert.match(two, /<Go busy=\{busy\}[^\n]*disabled=\{[^}]*\.length < [a-zA-Z]+ \|\| !\w+\}/);
  }
});
