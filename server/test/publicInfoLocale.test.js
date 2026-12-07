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
    const ko = publicInfoPage('/' + slug, options);
    const en = publicInfoPage('/en/' + slug, options);
    assert.match(ko, /<html lang="ko">/);
    assert.ok(ko.includes(`href="/en/${slug}" lang="en"`));
    assert.match(en, /<html lang="en">/);
    assert.ok(en.includes(`<title>${title} · ohabout</title>`));
    assert.ok(en.includes('<meta property="og:site_name" content="ohabout">'));
    assert.ok(ko.includes(`rel="canonical" href="https://www.ohabout.com/${slug}"`));
    assert.ok(en.includes(`rel="canonical" href="https://www.ohabout.com/en/${slug}"`));
    assert.ok(en.includes(`property="og:url" content="https://www.ohabout.com/en/${slug}"`));
    assert.ok(ko.includes(`hreflang="en" href="https://www.ohabout.com/en/${slug}"`));
    assert.ok(en.includes(`href="/${slug}" lang="ko"`));
    assert.ok(en.includes(`href="/en/${slug}" aria-current="page"`));
    assert.ok(en.includes('href="/en" aria-label="ohabout home"'));
    assert.ok(ko.includes('href="/" aria-label="ohabout 홈"'));
    for (const link of ['docs', 'changelog', 'support', 'privacy', 'terms']) {
      assert.ok(en.includes(`href="/en/${link}"`), link);
      assert.ok(ko.includes(`href="/${link}"`), link);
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
  assert.equal(publicInfoPage('/en/wrong', options), null);
  assert.equal(publicInfoPage('/en/privacy/extras', options), null);
  assert.match(publicInfoHeaders['Content-Security-Policy'], /default-src 'none'; script-src 'self'; style-src 'self'/);
});

test('영문 지원·개인정보 안내에 운영자가 활성화한 옵션과 실제 보관 기간을 반영한다', () => {
  const en = publicInfoPage('/en/privacy', options);
  for (const text of ['9 days', '18 days', '35 days', 'On iPhone', 'Claude Code', 'GitHub or GitLab', 'Apple delivers iPhone notifications']) {
    assert.ok(en.includes(text), text);
  }
  const enabledSupport = publicInfoPage('/en/support', options);
  assert.match(enabledSupport, /choose password recovery/);
  assert.match(enabledSupport, /Email ohabout support at/);
  const disabled = { ...options, supportEmail: '', backupDays: 0, feedbackKeepDays: 0,
    accountDeletionEnabled: false, accountRecoveryEnabled: false };
  const privacy = publicInfoPage('/en/privacy', disabled);
  assert.match(privacy, /Scheduled backups are turned off/);
  assert.match(privacy, /operator manages attachments/);
  assert.match(privacy, /To request account deletion, contact the operator/);
  assert.doesNotMatch(privacy, /mailto:|0 days|On iPhone/);
  const support = publicInfoPage('/en/support', disabled);
  assert.match(support, /whether your sign-up request has been approved/);
  assert.match(support, /administrator who invited you/);
  assert.match(support, /A public support email is not configured/);
  assert.doesNotMatch(support, /mailto:/);
  assert.doesNotMatch(support, /choose password recovery/);
});
