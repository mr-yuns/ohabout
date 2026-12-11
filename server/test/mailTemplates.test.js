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
  for (const phrase of ['가입 인증번호', '앱의 가입 화면에 이 번호를 넣어 주세요.', '10분 동안 사용할 수 있어요.', '본인이 요청하지 않았다면 이 이메일은 무시해 주세요.', 'Oh! About은 전화나 메시지로 인증번호를 묻지 않아요.', 'new@example.com 주소로 Oh! About 가입을 요청해서 보냈어요.']) assert.ok(ko.includes(phrase), phrase);
  assert.ok(ko.includes(`src="${MAIL_LOGO_URL}"`) && ko.includes('alt="Oh! About"'));
  assert.ok(ko.includes('Oh! About</b> · <a') && ko.includes('www.ohabout.com'));
  assert.ok(/display:none;[^"]*">Oh! About 가입 인증번호는 581820예요/.test(ko), '숨긴 preheader');
  assert.ok(ko.includes('width:100%;max-width:600px') && ko.includes('width:100%;max-width:520px') && ko.includes('color-scheme') && ko.includes('prefers-color-scheme:dark'));
  const en = render('signup', 'en', { code: '274603', email: 'new@example.com' });
  assert.match(en, /<html lang="en"/);
  for (const phrase of ['Sign-up verification code', escapeHtml("Enter this code on the app's sign-up screen."), 'It expires in 10 minutes.', "If you didn&#39;t request this, ignore this email.", 'Oh! About will never ask for this code by phone or message.']) assert.ok(en.includes(phrase), phrase);
  assert.doesNotMatch(en, /[가-힣]/);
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
  assert.ok(ko.includes('비밀번호를 재설정했어요') && ko.includes('본인이 요청하지 않았다면 Oh! About 운영자에게 알려 주세요.'));
  assert.ok(ko.includes('12월 10일 (목) 오후 3:24'));
  assert.ok(ko.includes('juin@sideproject.kr') && ko.includes('고객 지원에 알리기') && ko.includes('href="mailto:admin@example.test?subject='));
  const en = render('resetDone', 'en', { email: 'juin@sideproject.kr', now: at, supportEmail: 'admin@example.test' });
  assert.ok(en.includes('Your password was reset') && en.includes('Contact support') && en.includes('Thu, Dec 10, 3:24 PM KST'));
  assert.doesNotMatch(en, /[가-힣]/);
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
