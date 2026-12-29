// 공식 사이트 주소 규칙: 영어가 기본 주소(/…), 그 밖의 사이트 언어는 '/' + 코드(/ko…). 옛 /en/… 은 /… 로 301.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { OHABOUT_SITE_ORIGIN } from '../src/ohabout-site/site-origin.mjs';
import { copy, features } from '../src/ohabout-site/content.mjs';
import { renderOhaboutPage } from '../src/ohabout-site/page.mjs';
import { publicInfoPage } from '../src/publicInfo.mjs';
import {
  DEFAULT_SITE_LANG, SITE_LANGS, isSiteLang, legacyDefaultLangPath, legacyOhaboutPath, ohaboutPagePath, ohaboutRoute,
  siteRouteNames, sitePageRoute, splitSitePath,
} from '../src/ohabout-site/routes.mjs';

const POLICY = ['support', 'privacy', 'terms'];
// 옛 사례 주소는 새 페이지로 보내는 용도라 그리지 않아요.
const rendered = () => siteRouteNames().filter((route) => !route.startsWith('old-case-'));

async function site(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-routes-'));
  const room = createRoomServer({ dbPath: join(dir, 'rooms.db'), downloadDir: dir, backupDir: '', officialSite: 'on', ...options });
  await new Promise((resolve) => room.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await room.close(); room.db.close(); await rm(dir, { recursive: true, force: true }); });
  return `http://127.0.0.1:${room.server.address().port}`;
}

test('사이트 언어 목록은 기본 언어(영어)가 맨 앞이고 모두 사이트 내용을 가진다', () => {
  assert.equal(DEFAULT_SITE_LANG, 'en');
  assert.deepEqual([...SITE_LANGS], ['en', 'ko']);
  assert.equal(SITE_LANGS[0], DEFAULT_SITE_LANG);
  for (const code of SITE_LANGS) {
    assert.ok(copy[code], `${code}: 공용 문구`);
    assert.ok(features.overview[code], `${code}: 기능 내용`);
    assert.ok(isSiteLang(code));
  }
  for (const code of ['fr', '', 'EN', undefined, null, 'constructor', '__proto__']) assert.equal(isSiteLang(code), false, String(code));
});

test('주소 규칙: 기본 언어는 접두어 없음, 다른 언어는 /코드', () => {
  assert.equal(ohaboutPagePath('en', 'product'), '/');
  assert.equal(ohaboutPagePath('ko', 'product'), '/ko');
  assert.equal(ohaboutPagePath('en', 'features'), '/features');
  assert.equal(ohaboutPagePath('ko', 'features'), '/ko/features');
  assert.equal(ohaboutPagePath('en', 'doc-agents'), '/docs/agents');
  assert.equal(ohaboutPagePath('ko', 'doc-agents'), '/ko/docs/agents');
  assert.equal(ohaboutPagePath('en', 'privacy'), '/privacy');
  assert.equal(ohaboutPagePath('ko', 'privacy'), '/ko/privacy');
  assert.throws(() => ohaboutPagePath('fr', 'product'), TypeError);
  assert.throws(() => ohaboutPagePath('en', 'nope'), TypeError);
});

test('모든 경로는 두 언어에서 주소로 만들고 다시 같은 경로·언어로 읽힌다', () => {
  const names = siteRouteNames();
  assert.ok(names.length > 40);
  const seen = new Set();
  for (const lang of SITE_LANGS) {
    for (const route of names) {
      const path = ohaboutPagePath(lang, route);
      assert.ok(!seen.has(path), '주소가 겹치면 안 돼요: ' + path);
      seen.add(path);
      assert.deepEqual(sitePageRoute(path), { route, lang }, path);
      if (!POLICY.includes(route)) assert.deepEqual(ohaboutRoute(path), { route, lang }, path);
      else assert.equal(ohaboutRoute(path), null, '정책 페이지는 publicInfo 가 그려요: ' + path);
    }
  }
  assert.deepEqual(ohaboutRoute('/ko/'), { route: 'product', lang: 'ko' });
  assert.deepEqual(splitSitePath('/ko/docs'), { lang: 'ko', path: '/docs' });
  assert.deepEqual(splitSitePath('/ko'), { lang: 'ko', path: '/' });
  assert.deepEqual(splitSitePath('/korea'), { lang: 'en', path: '/korea' });
  for (const path of ['/en', '/en/features', '/kor', '/ko-KR', '/ko//features', '/KO', '/ko/nope', '/ko/ko', '/features/']) {
    assert.equal(sitePageRoute(path), null, path);
  }
});

test('옛 /en/… 주소는 /… 로 옮기고 사이트 경로가 아닌 것은 건드리지 않는다', () => {
  assert.equal(legacyDefaultLangPath('/en'), '/');
  assert.equal(legacyDefaultLangPath('/en/'), '/');
  assert.equal(legacyDefaultLangPath('/en/features/share'), '/features/share');
  assert.equal(legacyDefaultLangPath('/en/support'), '/support');
  for (const path of ['/en/nope', '/en/ko/features', '/end', '/features', '/ko', '/en//evil.com', '/en/%2e%2e']) {
    assert.equal(legacyDefaultLangPath(path), null, path);
  }
});

test('옛 질의 링크는 두 언어에서 새 독립 페이지 주소로 이어진다', () => {
  const query = (text) => new URLSearchParams(text);
  assert.equal(legacyOhaboutPath({ route: 'product', lang: 'en' }, query('feature=share')), '/features/share');
  assert.equal(legacyOhaboutPath({ route: 'product', lang: 'ko' }, query('feature=share')), '/ko/features/share');
  assert.equal(legacyOhaboutPath({ route: 'use-cases', lang: 'ko' }, query('case=research')), '/ko/use-cases/personal');
  assert.equal(legacyOhaboutPath({ route: 'old-case-sales', lang: 'en' }, query('')), '/use-cases/conversation');
  assert.equal(legacyOhaboutPath({ route: 'product', lang: 'en' }, query('feature=constructor')), null);
});

test('서버: /en 과 /en/… 은 쿼리를 지켜 301 로 영어 기본 주소로 가고, 없는 주소는 404', async (t) => {
  const base = await site(t);
  for (const [from, to] of [
    ['/en', '/'], ['/en/', '/'], ['/en/features/share', '/features/share'], ['/en/features/share?x=1&y=2', '/features/share?x=1&y=2'],
    ['/en?feature=share', '/?feature=share'], ['/en/support', '/support'], ['/en/docs/agents', '/docs/agents'],
  ]) {
    const res = await fetch(base + from, { redirect: 'manual' });
    assert.equal(res.status, 301, from);
    assert.equal(res.headers.get('location'), to, from);
  }
  for (const path of ['/en/use-cases/constructor', '/en/ko', '/en/ko/features', '/en//evil.com', '/enx']) {
    assert.equal((await fetch(base + path, { redirect: 'manual' })).status, 404, path);
  }
  // 따라가면 영어 페이지에 닿고, 질의 링크는 새 페이지까지 이어져요.
  const followed = await fetch(base + '/en/features/share');
  assert.equal(followed.url, base + '/features/share');
  assert.equal(followed.headers.get('content-language'), 'en');
  assert.equal((await fetch(base + '/en?feature=share')).url, base + '/features/share');
});

test('서버: 공식 사이트가 아닌 곳에는 /ko 도 /en 도 없다', async (t) => {
  const base = await site(t, { officialSite: 'off' });
  for (const path of ['/ko', '/ko/features', '/en', '/en/features']) {
    assert.equal((await fetch(base + path, { redirect: 'manual' })).status, 404, path);
  }
});

test('hreflang: 사이트 언어마다 하나씩과 x-default(영어 기본 주소), html lang 은 페이지 언어', () => {
  for (const route of rendered()) {
    for (const lang of SITE_LANGS) {
      const html = POLICY.includes(route)
        ? publicInfoPage(ohaboutPagePath(lang, route), { supportEmail: '', backupDays: 3, accountDeletionEnabled: true, accountRecoveryEnabled: true, feedbackKeepDays: 5, reportKeepDays: 7 })
        : renderOhaboutPage({ lang, route });
      assert.match(html, new RegExp(`<html lang="${lang}"`), route);
      for (const code of SITE_LANGS) {
        assert.ok(html.includes(`<link rel="alternate" hreflang="${code}" href="${OHABOUT_SITE_ORIGIN}${ohaboutPagePath(code, route)}">`), `${lang} ${route} ${code}`);
      }
      assert.ok(html.includes(`<link rel="alternate" hreflang="x-default" href="${OHABOUT_SITE_ORIGIN}${ohaboutPagePath(DEFAULT_SITE_LANG, route)}">`), `${lang} ${route}`);
      assert.equal(html.match(/hreflang="/g).length >= SITE_LANGS.length + 1, true);
      assert.doesNotMatch(html, /undefined|\[object /, `${lang} ${route}: 빠진 문구`);
      assert.ok(html.includes(`rel="canonical" href="${OHABOUT_SITE_ORIGIN}${ohaboutPagePath(lang, route)}"`), `${lang} ${route} canonical`);
    }
  }
});

test('서버: /ko 는 한국어, 바로 쓰는 주소는 영어이고 영어 쪽에는 한글이 없다(언어 이름만 빼고)', async (t) => {
  const base = await site(t);
  const hangul = /[가-힣]/;
  for (const route of rendered()) {
    const en = await fetch(base + ohaboutPagePath('en', route));
    const ko = await fetch(base + ohaboutPagePath('ko', route));
    assert.equal(en.status, 200, route);
    assert.equal(ko.status, 200, route);
    assert.equal(en.headers.get('content-language') ?? 'en', 'en', route);
    assert.equal(ko.headers.get('content-language') ?? 'ko', 'ko', route);
    const enHtml = (await en.text()).replace(/<a [^>]*lang="ko"[^>]*>한국어<\/a>/g, '').replace(/ aria-label="Language: 한국어" title="한국어"/g, '');
    const koHtml = await ko.text();
    assert.match(enHtml, /<html lang="en"/, route);
    assert.match(koHtml, /<html lang="ko"/, route);
    assert.doesNotMatch(enHtml, hangul, route + ': 영어 페이지에 한글이 있어요');
    assert.match(koHtml, hangul, route);
  }
  // 옛 한국어 주소(/features/share 등)는 이제 영어 페이지예요(한국 방문자는 visitorLang 이 /ko… 로 보내요).
  const old = await (await fetch(base + '/features/share')).text();
  assert.match(old, /<html lang="en"/);
  // 사이트 안 링크는 모두 같은 언어 안에 머물러요(언어 전환 링크 제외).
  for (const [path, own] of [['/', '/'], ['/features', '/'], ['/ko', '/ko'], ['/ko/features', '/ko']]) {
    const html = await (await fetch(base + path)).text();
    const hrefs = [...html.matchAll(/<a\b(?![^>]*\bhreflang=)[^>]*? href="(\/[^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'))
      .filter((h) => !h.startsWith('/ohabout-assets') && !h.startsWith('/download') && h !== '/install.sh');
    assert.ok(hrefs.length > 10, path);
    for (const href of hrefs) {
      const info = sitePageRoute(href.split(/[?#]/)[0]);
      assert.ok(info, `${path}: ${href} 는 사이트 경로여야 해요`);
      assert.equal(info.lang, own === '/' ? 'en' : 'ko', `${path}: ${href} 가 다른 언어로 가요`);
    }
  }
});

test('사이트 언어마다 언어별 표(푸터·장면·집 이름·설치·초대·정책)에 항목이 있다', async () => {
  const { homeLabel } = await import('../src/ohabout-site/brand.mjs');
  const { installPage } = await import('../src/installPage.mjs');
  const { invitePageFor } = await import('../src/invitePage.mjs');
  const { publicInfoLinks } = await import('../src/publicInfo.mjs');
  for (const lang of SITE_LANGS) {
    assert.match(homeLabel(lang), /^Oh! About /, lang);
    const install = installPage({ origin: 'http://x', lang });
    assert.match(install, new RegExp(`<html lang="${lang}">`), lang);
    assert.doesNotMatch(install, /undefined/);
    assert.match(invitePageFor(lang), new RegExp(`<html lang="${lang}">`), lang);
    assert.doesNotMatch(publicInfoLinks('/support', lang), /undefined/);
  }
});
