import assert from 'node:assert/strict';
import test from 'node:test';
import { publicInfoHeaders, publicInfoPage } from '../src/publicInfo.mjs';

const options = {
  supportEmail: 'contact+test@example.org',
  backupDays: 9,
  accountDeletionEnabled: true,
  accountRecoveryEnabled: true,
  feedbackKeepDays: 18,
  reportKeepDays: 35,
};

test('공개 지원·정책 페이지에서 같은 문서의 반대 언어 및 해당 언어의 홈으로 이동한다', () => {
  for (const [slug, title] of [['support', 'Support'], ['privacy', 'Privacy policy'], ['terms', 'Terms of use']]) {
    const ko = publicInfoPage('/ko/' + slug, options);
    const en = publicInfoPage('/' + slug, options);
    assert.match(ko, /<html lang="ko">/);
    assert.ok(ko.includes(`href="/lang?to=en&amp;next=%2Fko%2F${slug}" rel="nofollow" lang="en"`));
    assert.match(en, /<html lang="en">/);
    assert.ok(en.includes(`<title>${title} · Oh! About</title>`));
    assert.ok(en.includes('<meta property="og:site_name" content="Oh! About">'));
    assert.ok(ko.includes(`rel="canonical" href="https://www.ohabout.com/ko/${slug}"`));
    assert.ok(en.includes(`rel="canonical" href="https://www.ohabout.com/${slug}"`));
    assert.ok(en.includes(`property="og:url" content="https://www.ohabout.com/${slug}"`));
    for (const html of [ko, en]) {
      assert.ok(html.includes(`hreflang="en" href="https://www.ohabout.com/${slug}"`));
      assert.ok(html.includes(`hreflang="ko" href="https://www.ohabout.com/ko/${slug}"`));
      assert.ok(html.includes(`hreflang="x-default" href="https://www.ohabout.com/${slug}"`));
    }
    assert.ok(en.includes(`href="/lang?to=ko&amp;next=%2F${slug}" rel="nofollow" lang="ko"`));
    assert.ok(en.includes(`href="/${slug}" aria-current="page"`));
    assert.ok(ko.includes(`href="/ko/${slug}" aria-current="page"`));
    assert.ok(en.includes('href="/" aria-label="Oh! About home"'));
    assert.ok(ko.includes('href="/ko" aria-label="Oh! About 홈"'));
    assert.ok([ko, en].every(html => html.includes('href="https://github.com/mr-yuns/ohabout/releases"')));
    for (const link of ['docs', 'support', 'privacy', 'terms']) {
      assert.ok(en.includes(`href="/${link}"`), link);
      assert.ok(ko.includes(`href="/ko/${link}"`), link);
    }
    assert.ok(en.includes('href="#content"'));
    assert.ok(en.includes('<main id="content"'));
    assert.doesNotMatch(ko + en, /(?:id|href)="#?section-\d+/);
    const koSections = [...ko.matchAll(/<h2 id="([a-z-]+)">/g)].map((match) => match[1]);
    const enSections = [...en.matchAll(/<h2 id="([a-z-]+)">/g)].map((match) => match[1]);
    assert.deepEqual(koSections, enSections);
    assert.ok(enSections.length >= 5);
    assert.equal(new Set(enSections).size, enSections.length);
    for (const section of enSections) {
      assert.ok(ko.includes(`href="#${section}"`));
      assert.ok(en.includes(`href="#${section}"`));
    }
    assert.ok(en.includes('<span lang="en">Oh! About us.</span>'));
    // 사이트 공용 스크립트(밝기 단추) 하나만 두고, 그림 태그와 바깥 주소 요청은 없습니다.
    assert.deepEqual(en.match(/<script[^>]*>/g), ['<script src="/ohabout-assets/site.js">']);
    assert.doesNotMatch(en, /<img|<style|\sstyle="|https:\/\/ohabout\./);
    assert.ok(en.includes('mailto:contact+test@example.org'));
  }
  assert.equal(publicInfoPage('/ko/wrong', options), null);
  assert.equal(publicInfoPage('/ko/privacy/extras', options), null);
  assert.equal(publicInfoPage('/en/privacy', options), null, '/en/… 는 서버가 301 로 옮겨요');
  assert.match(publicInfoHeaders['Content-Security-Policy'], /default-src 'none'; script-src 'self'; style-src 'self'/);
});

test('영문 지원·개인정보 안내에 운영자가 활성화한 옵션과 실제 보관 기간을 반영한다', () => {
  const en = publicInfoPage('/privacy', options);
  for (const text of ['9 days', '18 days', '35 days', 'On iPhone', 'Claude Code', 'GitHub or GitLab', 'Apple delivers iPhone notifications']) {
    assert.ok(en.includes(text), text);
  }
  const enabledSupport = publicInfoPage('/support', options);
  assert.match(enabledSupport, /choose password recovery/);
  assert.match(enabledSupport, /Email Oh! About support at/);
  const disabled = { ...options, supportEmail: '', backupDays: 0, feedbackKeepDays: 0,
    accountDeletionEnabled: false, accountRecoveryEnabled: false };
  const privacy = publicInfoPage('/privacy', disabled);
  assert.match(privacy, /Scheduled backups are turned off/);
  assert.match(privacy, /operator manages attachments/);
  assert.match(privacy, /To request account deletion, contact the operator/);
  assert.doesNotMatch(privacy, /mailto:|0 days|On iPhone/);
  const support = publicInfoPage('/support', disabled);
  assert.match(support, /whether your sign-up request has been approved/);
  assert.match(support, /administrator who invited you/);
  assert.match(support, /A public support email is not configured/);
  assert.doesNotMatch(support, /mailto:/);
  assert.doesNotMatch(support, /choose password recovery/);
});

test('지원·개인정보·약관 페이지는 사용자에게 암호 용어를 쓰지 않는다', () => {
  for (const slug of ['support', 'privacy', 'terms']) {
    const en = publicInfoPage('/' + slug, options).replace(/<head>[\s\S]*?<\/head>/, '');
    assert.doesNotMatch(en, /encrypt|private key|signature|fingerprint/i, slug);
    const ko = publicInfoPage('/ko/' + slug, options).replace(/<head>[\s\S]*?<\/head>/, '');
    assert.doesNotMatch(ko, /암호화|개인 키|서명|지문/, slug);
    assert.doesNotMatch(ko, /(있습니다|합니다|됩니다|입니다)[.<]/, slug);
  }
});
