// 앱 관리자의 회사 목록: 사용자를 이메일 도메인으로 묶어 대략적인 구성원·가입 신청 수를 보여 주고, 공개 이메일 도메인은 회사가 아니에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companiesOf, companyOf, isPublicDomain } from '../src/lib/org.js';
import { readKoSource } from './koSource.mjs';
import { createI18n } from '../core/i18n/index.mjs';

const ko = createI18n('ko').t;
const en = createI18n('en').t;

const PUBLIC = ['naver.com', 'gmail.com', 'kakao.com', 'daum.net', 'hanmail.net', 'nate.com', 'hotmail.com', 'outlook.com', 'live.com', 'yahoo.com', 'yahoo.co.kr', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com'];

test('공개 이메일 도메인(네이버·Gmail·카카오 등)은 회사가 아니에요', () => {
  for (const d of PUBLIC) {
    assert.equal(isPublicDomain(d), true, d);
    assert.equal(isPublicDomain(d.toUpperCase()), true, d);
    assert.equal(companyOf({ domain: d }), '', d);
    assert.equal(companyOf({ email: `someone@${d.toUpperCase()}` }), '', d);
  }
  assert.equal(companyOf({ domain: 'acme.co.kr' }), 'acme.co.kr');
});

test('도메인은 서버의 domain, 없으면 이메일 주소에서 읽어요(대소문자 구분 없음)', () => {
  assert.equal(companyOf({ email: 'kim@Acme.com' }), 'acme.com');
  assert.equal(companyOf({ email: 'no-at-sign' }), '');
  assert.equal(companyOf({}), '');
  assert.equal(companyOf(null), '');
});

test('도메인마다 구성원(사용 중)·가입 신청 수, 공개 이메일·삭제된 계정은 빼고, 구성원 많은 차례', () => {
  const users = [
    ...PUBLIC.map((d, i) => ({ id: 100 + i, email: `p${i}@${d}`, status: 'active' })),
    { id: 1, email: 'a@acme.com', status: 'active' },
    { id: 2, email: 'b@ACME.com', status: 'active' },
    { id: 3, email: 'c@acme.com', status: 'pending' },
    { id: 4, email: 'd@acme.com', status: 'deleted' },
    { id: 5, email: 'e@beta.io', status: 'pending' },
    { id: 6, email: 'f@beta.io', status: 'disabled' },
  ];
  assert.deepEqual(companiesOf(users), [
    { domain: 'acme.com', members: 2, pending: 1, admin: '' },
    { domain: 'beta.io', members: 0, pending: 1, admin: '' },
  ]);
  assert.deepEqual(companiesOf([]), []);
  assert.deepEqual(companiesOf(undefined), []);
});

test('목록 아래에 대략적인 수라는 안내(Mac·폰 같은 문구)', () => {
  assert.equal(ko('settings.org.companiesNote'), '이메일 도메인으로 묶은 대략적인 숫자예요. Gmail·네이버 같은 공개 이메일은 넣지 않아요.');
  assert.match(en('settings.org.companiesNote'), /^Approximate counts grouped by email domain\./);
  const settings = readKoSource(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  assert.match(settings, /\{companies && companies\.length > 0 && <p className="hint">[^<]*<\/p>\}/);
});
