// 계정 메일 HTML 템플릿(가입·재설정 인증번호·재설정 완료, ko/en)과 createMailer 의 Html+Text 두 본문.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../src/i18n/index.mjs';
import { createMailer } from '../src/server.js';
import { MAIL_LOGO_URL, escapeHtml, renderMailHtml } from '../src/mailTemplates.mjs';

const tFor = (locale) => { const i = createI18n(locale); return (key, params) => i.t(`mail.${key}`, params); };
const render = (kind, locale, values = {}) => renderMailHtml(kind, { locale, t: tFor(locale), ...values });
const textOf = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '').replace(/&nbsp;|&#8203;/g, ' ');

test('가입 인증번호 메일: 번호 묶음이 붙은 숫자로 복사되고 ko/en 문구와 바닥글이 들어간다', () => {
  const ko = render('signup', 'ko', { code: '581820', email: 'new@example.com' });
  assert.match(ko, /<html lang="ko"/);
  assert.ok(ko.includes('<span class="m-ink" style="padding-right:.5em;color:#15181E">581</span><span class="m-ink" style="color:#15181E">820</span>'));
  assert.equal(/581820/.test(textOf(ko).replace(/\s+/g, '')), true, '글자만 뽑으면 번호가 붙어 있어요');
  for (const phrase of ['가입 인증번호', '앱의 가입 화면에 이 번호를 입력해 주세요.', '10분 동안 사용할 수 있어요.', '본인이 요청하지 않았다면 이 이메일은 무시해 주세요.', 'Oh! About은 전화나 메시지로 인증번호를 묻지 않아요.', 'new@example.com 주소로 Oh! About 가입을 요청해서 보냈어요.']) assert.ok(ko.includes(phrase), phrase);
  assert.ok(ko.includes(`src="${MAIL_LOGO_URL}"`) && ko.includes('alt="Oh! About"'));
  assert.doesNotMatch(textOf(ko), /ohabout\.com/, '서버의 주소를 모르면 바닥글에 넣지 않음');
  assert.ok(/display:none;[^"]*">Oh! About 가입 인증번호는 581820예요/.test(ko), '숨긴 preheader');
  assert.ok(ko.includes('width:100%;max-width:600px') && ko.includes('width:100%;max-width:520px') && ko.includes('color-scheme') && ko.includes('prefers-color-scheme:dark'));
  const en = render('signup', 'en', { code: '274603', email: 'new@example.com' });
  assert.match(en, /<html lang="en"/);
  for (const phrase of ['Sign-up verification code', escapeHtml("Enter this code on the app's sign-up screen."), 'It expires in 10 minutes.', "If you didn&#39;t request this, ignore this email.", 'Oh! About will never ask for this code by phone or message.']) assert.ok(en.includes(phrase), phrase);
  assert.doesNotMatch(en, /[가-힣]/);
});

test('메일 바닥글의 주소: 보낸 서버의 공개 주소만 쓰고, 모르면 빼요(공식 서버는 그대로)', () => {
  const foot = (values) => /<b class="m-sub"[^>]*>Oh! About<\/b>(.*?)<\/td>/.exec(render('signup', 'ko', { code: '581820', email: 'new@example.com', supportEmail: 'help@example.com', ...values }))[1];
  const link = (href, text) => ` · <a class="m-link" href="${href}" style="color:#1D50B5;text-decoration:none">${text}</a>`;
  const support = link('mailto:help@example.com', 'help@example.com');
  assert.equal(foot({ siteUrl: 'https://www.ohabout.com' }), support + link('https://www.ohabout.com', 'www.ohabout.com'));
  assert.equal(foot({ siteUrl: 'https://chat.example.com' }), support + link('https://chat.example.com', 'chat.example.com'));
  assert.equal(foot({ siteUrl: 'http://10.0.0.5:4610' }), support + link('http://10.0.0.5:4610', '10.0.0.5:4610'));
  assert.equal(foot({}), support);
  for (const kind of ['recovery', 'resetDone', 'tempMade', 'changed']) assert.ok(render(kind, 'en', { code: '48291037', email: 'a@example.com', siteUrl: 'https://chat.example.com' }).includes('href="https://chat.example.com"'), kind);
});

test('재설정 인증번호 메일: 8자리는 4자리씩 묶어 띄운다', () => {
  const ko = render('recovery', 'ko', { code: '48291037', email: 'a@example.com' });
  assert.ok(ko.includes('>4829</span>') && ko.includes('>1037</span>'));
  assert.ok(ko.includes('비밀번호 재설정 인증번호') && ko.includes('Oh! About의 비밀번호 재설정 화면에 입력해 주세요.'));
  const en = render('recovery', 'en', { code: '48291037', email: 'a@example.com' });
  assert.ok(en.includes('Password reset verification code') && en.includes('Enter it on the Oh! About password reset screen.'));
  assert.doesNotMatch(en, /[가-힣]/);
});

test('재설정 완료 메일: 표(언제·계정)와 고객 지원 단추, ko/en', () => {
  const at = Date.parse('2026-12-10T06:24:00Z');
  const ko = render('resetDone', 'ko', { email: 'juin@sideproject.kr', now: at, supportEmail: 'admin@example.test' });
  assert.ok(ko.includes('비밀번호를 재설정했어요') && ko.includes('본인이 요청하지 않았다면 고객 지원에 알려 주세요.'));
  assert.ok(ko.includes('12월 10일 (목) 오후 3:24'));
  assert.ok(ko.includes('juin@sideproject.kr') && ko.includes('고객 지원에 알리기') && ko.includes('href="mailto:admin@example.test?subject='));
  const en = render('resetDone', 'en', { email: 'juin@sideproject.kr', now: at, supportEmail: 'admin@example.test' });
  assert.ok(en.includes('Your password was reset') && en.includes('Contact support') && en.includes('Thu, Dec 10, 3:24 PM KST'));
  assert.doesNotMatch(en, /[가-힣]/);
});

test('비밀번호가 바뀌었다는 메일: 직접 바꾼 것이 아니면 무엇을 할지, 재설정을 끈 서버면 운영자에게', () => {
  const at = Date.parse('2026-12-10T06:24:00Z'), values = { email: 'juin@sideproject.kr', now: at, supportEmail: 'admin@example.test' };
  const ko = render('changed', 'ko', { ...values, canReset: true });
  assert.ok(ko.includes('비밀번호가 바뀌었어요') && ko.includes('12월 10일 (목) 오후 3:24') && ko.includes('비밀번호를 잊었나요?'));
  assert.ok(!render('changed', 'ko', values).includes('비밀번호를 잊었나요?'));
  for (const canReset of [true, false]) assert.doesNotMatch(render('changed', 'en', { ...values, canReset }), /[가-힣]|html[A-Z]/);
});

test('본인이 한 일이 아닐 때 알릴 곳: 본문과 단추가 같은 상대(고객 지원), 주소가 없는 서버는 그 서버를 맡은 사람', () => {
  const values = { email: 'person@example.test', now: 0, canReset: true };
  for (const kind of ['resetDone', 'tempMade', 'changed']) {
    const [ko, en] = ['ko', 'en'].map((l) => render(kind, l, { ...values, supportEmail: 'desk@example.test' }));
    assert.match(ko, /고객 지원에 알려 주세요\./, kind);
    assert.doesNotMatch(ko, /운영자/, kind);
    assert.match(en, /contact support\./, kind);
    assert.doesNotMatch(en, /person who runs|server admin/, kind);
    assert.match(render(kind, 'ko', values), /Oh! About 운영자에게 알려 주세요\./, kind);
    assert.match(render(kind, 'en', values), /let the person who runs the server know\./, kind);
  }
});

test('거절 뒤 재설정 메일: 이메일 비밀번호를 바꾸라면서 무시하라고 하지 않음(글·HTML)', () => {
  const until = 'T';
  for (const [locale, ignore] of [['ko', /무시해 주세요/], ['en', /ignore this email/]]) {
    const t = tFor(locale);
    assert.doesNotMatch(render('recovery', locale, { code: '48291037', email: 'a@example.com', until }), ignore);
    assert.doesNotMatch(t('recoveryBody', { code: '48291037', until }), ignore);
    assert.match(t('recoveryBody', { code: '48291037' }), ignore);
  }
});

test('어두운 화면: 표의 칸은 바탕이 아니라 선만 바뀌고, 표시(✓·!)도 어두운 바탕에 맞는 글자색', () => {
  const html = render('resetDone', 'ko', { email: 'a@example.com', now: 0 });
  const dark = html.slice(html.indexOf('prefers-color-scheme:dark'), html.indexOf('</style>'));
  assert.match(dark, /\.m-rule\{border-color:#[0-9A-F]+!important\}/i);
  assert.match(dark, /\.m-ok\{background-color:[^;}]+;color:[^;}]+\}/);
  for (const [tag] of html.matchAll(/<(?:td|table)[^>]*border-(?:top|bottom):1px solid[^>]*>/g)) if (!/height:1px/.test(tag)) assert.doesNotMatch(tag, /m-line/, tag);
  assert.match(render('tempMade', 'ko', { email: 'a@example.com', now: 0 }), /class="m-warn m-warn-ink"[^>]*>!</, '임시 비밀번호의 !는 주의 색');
});

test('8자리 번호는 너비 320 에서도 한 줄이고 상자에 닿지 않는 크기', () => {
  assert.match(render('recovery', 'ko', { code: '48291037', email: 'a@example.com' }), /style="font:700 32px\/1 [^"]*white-space:nowrap/);
});

test('all account emails use the operator contact or omit the mail link when unset', () => {
  for (const locale of ['ko', 'en']) {
    for (const kind of ['signup', 'recovery', 'resetDone']) {
      const values = { email: 'person@example.test', code: '482910' };
      const noContact = render(kind, locale, values);
      assert.doesNotMatch(noContact, /mailto:/);
      const withContact = render(kind, locale, { ...values, supportEmail: 'help+app@example.test' });
      const links = [...withContact.matchAll(/href="mailto:([^"?]+)(?:\?subject=[^"]+)?"/g)];
      assert.equal(links.length, kind === 'resetDone' ? 2 : 1);
      for (const [, address] of links) assert.equal(address, 'help+app@example.test');
    }
  }
});

test('넣는 값은 HTML 이스케이프한다', () => {
  assert.equal(escapeHtml(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  const evil = '"><script>alert(1)</script>@example.com';
  for (const kind of ['signup', 'recovery', 'resetDone']) {
    const html = render(kind, 'en', { code: '1"><b>2', email: evil });
    assert.equal(html.includes('<script>alert'), false, kind);
    assert.equal(html.includes('<b>2'), false, kind);
  }
  assert.throws(() => render('nope', 'ko'));
});

test('createMailer: log 전송은 html 여부와 길이를 남기고, SES 는 Html 과 Text 를 함께 보낸다', async (t) => {
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(JSON.parse(String(line))));
  const log = createMailer({ transport: 'log' });
  await log.send({ to: 'a@example.com', subject: 's', text: 't', html: '<p>x</p>' });
  await log.send({ to: 'b@example.com', subject: 's', text: 't' });
  assert.deepEqual(lines.map(({ html, htmlLength }) => ({ html, htmlLength })), [{ html: true, htmlLength: 8 }, { html: false, htmlLength: 0 }]);
  assert.throws(() => createMailer({ transport: 'ses' }), /MAIL_FROM/);
});
