// 공식 사이트 방문자 언어(7.2): 쿠키 → 한국 IP → Accept-Language → 영어. PLAN.md Review Focus #5 의 다섯 경우를 포함해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRoomServer } from '../src/server.js';
import { buildKrRanges } from '../scripts/build-kr-ranges.mjs';
import {
  acceptedSiteLang, clientIpOf, cookieLang, isCrawler, isKoreanIp, languageSwitch, langCookie, loadKrRanges, parseKrRanges, visitorLang,
} from '../src/ohabout-site/visitorLang.mjs';

const fixture = fileURLToPath(new URL('./fixtures/apnic-delegated-sample.txt', import.meta.url));
const krRanges = parseKrRanges(buildKrRanges(await readFile(fixture, 'utf8')));
const KR4 = '1.11.2.3';
const KR6 = '2001:2b8:1::7';
const FOREIGN = '8.8.8.8';
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';

const req = ({ url = '/features', ip = FOREIGN, xff, cookie, lang, ua = CHROME } = {}) => ({
  url,
  socket: { remoteAddress: ip },
  headers: { ...(xff !== undefined ? { 'x-forwarded-for': xff } : {}), ...(cookie ? { cookie } : {}), ...(lang ? { 'accept-language': lang } : {}), ...(ua ? { 'user-agent': ua } : {}) },
});
const visit = (r, options = {}) => visitorLang(r, { official: true, krRanges, ...options });

test('한국 IPv4 는 ko 로 보내고 쿼리를 지킨다', () => {
  assert.deepEqual(visit(req({ ip: KR4, url: '/features/share?utm=1' })), { lang: 'ko', redirect: '/ko/features/share?utm=1' });
  assert.deepEqual(visit(req({ ip: KR4, url: '/' })), { lang: 'ko', redirect: '/ko' });
  assert.deepEqual(visit(req({ ip: KR4, url: '/?feature=share' })), { lang: 'ko', redirect: '/ko?feature=share' });
  assert.deepEqual(visit(req({ ip: KR4, url: '/privacy' })), { lang: 'ko', redirect: '/ko/privacy' });
  assert.deepEqual(visit(req({ ip: '::ffff:' + KR4 })), { lang: 'ko', redirect: '/ko/features' }, 'IPv4 로 매핑된 IPv6 주소');
});

test('한국 IPv6 는 ko, 한국이 아닌 주소는 en', () => {
  assert.equal(visit(req({ ip: KR6 })).redirect, '/ko/features');
  assert.deepEqual(visit(req({ ip: '2001:4860:4860::8888' })), { lang: 'en', redirect: null });
  assert.deepEqual(visit(req({ ip: FOREIGN })), { lang: 'en', redirect: null });
  assert.deepEqual(visit(req({ ip: '' })), { lang: 'en', redirect: null });
});

test('Focus 5-1: 한국 IP 여도 ohabout_lang=en 쿠키가 있으면 영어에 머문다(쿠키가 IP 보다 먼저)', () => {
  assert.deepEqual(visit(req({ ip: KR4, cookie: 'ohabout_lang=en' })), { lang: 'en', redirect: null });
  assert.deepEqual(visit(req({ ip: KR6, cookie: 'a=1; ohabout_lang=en; b=2', lang: 'ko' })), { lang: 'en', redirect: null });
  // ko 쿠키는 언어 전환으로 고른 선택이라, 외국 IP 에서도 영어 주소를 열면 /ko… 로 따라가요.
  assert.deepEqual(visit(req({ ip: FOREIGN, cookie: 'ohabout_lang=ko' })), { lang: 'ko', redirect: '/ko/features' });
  assert.deepEqual(visit(req({ ip: KR4, cookie: 'ohabout_lang=ko', lang: 'en-US' })), { lang: 'ko', redirect: '/ko/features' });
  assert.deepEqual(visit(req({ ip: FOREIGN, cookie: 'ohabout_lang=ko', url: '/ko/features' })), { lang: 'ko', redirect: null }, '/ko 주소는 그대로');
  assert.deepEqual(visit(req({ ip: FOREIGN, cookie: 'ohabout_lang=ko', ua: 'Googlebot/2.1' })), { lang: 'ko', redirect: null }, '로봇은 제외');
  // 사이트 언어가 아닌 쿠키 값은 없는 것으로 봐요.
  assert.equal(visit(req({ ip: KR4, cookie: 'ohabout_lang=fr' })).redirect, '/ko/features');
  assert.equal(cookieLang(req({ cookie: 'ohabout_lang=EN' })), null);
  assert.equal(cookieLang(req({ cookie: 'xohabout_lang=ko' })), null);
});

test('Focus 5-2: 검색 로봇은 한국 IP 여도 리다이렉트하지 않는다', () => {
  for (const ua of [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (compatible; DuckDuckBot-Https/1.1)', 'Mozilla/5.0 (compatible; Baiduspider/2.0)', 'Mozilla/5.0 (compatible; YandexBot/3.0)',
    'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Applebot/0.1', 'facebookexternalhit/1.1', 'Twitterbot/1.0', 'Slackbot-LinkExpanding 1.0',
    'LinkedInBot/1.0', 'Mozilla/5.0 (compatible; Yeti/1.1; +http://naver.me/spd)', 'GOOGLEBOT',
    'Mozilla/5.0 (compatible; PetalBot;+https://webmaster.petalsearch.com/site/petalbot)', 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
    'Mozilla/5.0 (compatible; GPTBot/1.1; +https://openai.com/gptbot)', 'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', 'Mozilla/5.0 (compatible; Amazonbot/0.1)',
    'Mozilla/5.0 (compatible; PerplexityBot/1.0)', 'CCBot/2.0 (https://commoncrawl.org/faq/)', 'SomeNewBot/3.1 (+http://example.com/bot)',
  ]) {
    assert.equal(isCrawler(ua), true, ua);
    assert.equal(visit(req({ ip: KR4, ua })).redirect, null, ua);
    assert.equal(visit(req({ ip: FOREIGN, lang: 'ko', ua })).redirect, null, ua);
  }
  assert.equal(isCrawler(CHROME), false);
  assert.equal(isCrawler(undefined), false);
});

// Focus 5-3(/en/x → 301 /x)는 ohaboutRoutes.test.js 의 서버 시험이 확인해요.

test('Focus 5-4: 가짜 X-Forwarded-For 첫 값은 무시하고 Caddy 가 붙인 마지막 값만 쓴다', () => {
  // 외국 방문자가 첫 값에 한국 주소를 적어 보내도 영어, 한국 방문자가 외국 주소를 적어도 한국어예요.
  assert.equal(visit(req({ ip: '10.0.0.1', xff: `${KR4}, ${FOREIGN}` })).redirect, null);
  assert.equal(visit(req({ ip: '10.0.0.1', xff: `${FOREIGN}, ${KR4}` })).redirect, '/ko/features');
  assert.equal(visit(req({ ip: '10.0.0.1', xff: `${KR4}, ${KR6}, ${FOREIGN}` })).redirect, null);
  assert.equal(visit(req({ ip: '10.0.0.1', xff: `${FOREIGN}, ${KR6}` })).redirect, '/ko/features');
  assert.equal(clientIpOf(req({ xff: ' 1.1.1.1 ,  2.2.2.2 ,' })), '2.2.2.2');
  assert.equal(clientIpOf(req({ ip: KR4 })), KR4, '헤더가 없으면 소켓 주소');
  assert.equal(clientIpOf({ headers: { 'x-forwarded-for': ['9.9.9.9', '3.3.3.3'] }, socket: {} }), '3.3.3.3');
  assert.equal(clientIpOf({ headers: {}, socket: {} }), '');
});

test('Focus 5-5: 열린 리다이렉트 시도(//evil.com 등)는 거부된다', () => {
  for (const next of ['//evil.com', '//evil.com/features', 'https://evil.com', 'http://evil.com/features', '/\\evil.com', '\\\\evil.com',
    '/%2F/evil.com', '%2F%2Fevil.com', '/features%0d%0aSet-Cookie:x=1', '/ko/../../evil', 'javascript:alert(1)', '/features/../x', '///evil.com', 'evil.com', '/features?x=//evil.com', '']) {
    const result = languageSwitch(new URLSearchParams({ to: 'ko', next }));
    assert.equal(result.location, '/ko', JSON.stringify(next) + ' 은 그 언어의 홈으로');
  }
  assert.equal(languageSwitch(new URLSearchParams({ to: 'en', next: '//evil.com' })).location, '/');
  assert.equal(languageSwitch(new URLSearchParams({ to: 'en' })).location, '/');
});

test('/lang 의 to 와 next: 같은 페이지의 그 언어 주소로, 모르는 언어는 거부', () => {
  const to = (code, next) => languageSwitch(new URLSearchParams({ to: code, next }));
  assert.deepEqual(to('ko', '/features/share'), { lang: 'ko', location: '/ko/features/share' });
  assert.deepEqual(to('en', '/ko/features/share'), { lang: 'en', location: '/features/share' });
  assert.deepEqual(to('ko', '/ko/docs/agents'), { lang: 'ko', location: '/ko/docs/agents' });
  assert.deepEqual(to('ko', '/privacy'), { lang: 'ko', location: '/ko/privacy' });
  assert.deepEqual(to('en', '/ko'), { lang: 'en', location: '/' });
  assert.deepEqual(to('ko', '/nope'), { lang: 'ko', location: '/ko' });
  assert.equal(to('fr', '/features'), null);
  assert.equal(to('', '/features'), null);
  assert.equal(languageSwitch(new URLSearchParams('')), null);
  assert.equal(languageSwitch(new URLSearchParams({ to: 'KO' })), null);
  assert.equal(langCookie('ko'), 'ohabout_lang=ko; Max-Age=31536000; Path=/; SameSite=Lax; Secure; HttpOnly');
});

test('Accept-Language: q 값을 따르고, 사이트 언어가 없으면 영어, 한국 IP 가 아니어도 ko 로 보낸다', () => {
  assert.equal(acceptedSiteLang('ko-KR,ko;q=0.9,en;q=0.8'), 'ko');
  assert.equal(acceptedSiteLang('en-US,en;q=0.9,ko;q=0.8'), 'en');
  assert.equal(acceptedSiteLang('en;q=0.5, ko;q=0.9'), 'ko');
  assert.equal(acceptedSiteLang('fr, ko;q=0.4'), 'ko');
  assert.equal(acceptedSiteLang('ko;q=0, en'), 'en');
  assert.equal(acceptedSiteLang('fr-FR,de;q=0.8'), null);
  assert.equal(acceptedSiteLang('*'), null);
  assert.equal(acceptedSiteLang(undefined), null);
  assert.deepEqual(visit(req({ ip: FOREIGN, lang: 'ko-KR,ko;q=0.9' })), { lang: 'ko', redirect: '/ko/features' });
  assert.deepEqual(visit(req({ ip: FOREIGN, lang: 'fr-FR' })), { lang: 'en', redirect: null });
  assert.deepEqual(visit(req({ ip: FOREIGN, lang: 'en-US,en;q=0.9,ko;q=0.8' })), { lang: 'en', redirect: null });
  assert.deepEqual(visit(req({ ip: KR4, lang: 'en-US' })), { lang: 'ko', redirect: '/ko/features' }, '순서: IP 가 브라우저 언어보다 먼저');
});

test('리다이렉트는 영어 주소의 사이트 페이지에만(en 쿠키·로봇 제외)', () => {
  for (const url of ['/ko', '/ko/features', '/ko/privacy']) assert.equal(visit(req({ ip: KR4, url })).redirect, null, url + ' 는 자동으로 영어로도 보내지 않아요');
  for (const url of ['/ohabout-assets/site.css', '/api/rooms', '/lang?to=ko', '/install.sh', '/download/version.json', '/invite', '/hooks/sb/x', '/features/nope', '/en/features', '/o/svc-run/1']) {
    assert.equal(visit(req({ ip: KR4, url })).redirect, null, url);
  }
  assert.equal(visit(req({ ip: KR4, url: '/install' })).redirect, '/ko/install');
});

test('공식 사이트가 아니면 한국 IP 단계를 건너뛰고 리다이렉트도 없다', () => {
  assert.deepEqual(visitorLang(req({ ip: KR4 }), { official: false, krRanges }), { lang: 'en', redirect: null });
  assert.deepEqual(visitorLang(req({ ip: KR4, lang: 'ko' }), { official: false, krRanges }), { lang: 'ko', redirect: null });
  assert.deepEqual(visitorLang(req({ ip: KR4, cookie: 'ohabout_lang=ko' }), { official: false, krRanges }), { lang: 'ko', redirect: null });
});

test('kr-ranges.json 이 없으면 IP 단계를 건너뛴다', () => {
  assert.equal(loadKrRanges(new URL('file:///nonexistent/kr-ranges.json')), null);
  assert.equal(loadKrRanges(fixture), null, 'JSON 이 아니면 null');
  assert.deepEqual(visitorLang(req({ ip: KR4 }), { official: true, krRanges: null }), { lang: 'en', redirect: null });
  assert.deepEqual(visitorLang(req({ ip: KR4, lang: 'ko' }), { official: true, krRanges: null }), { lang: 'ko', redirect: '/ko/features' }, 'Accept-Language 는 그대로');
  // 겹치거나 안에 든 구간을 합쳐 이진 탐색이 틀리지 않게 한다.
  const nested = parseKrRanges({ ipv4: [[10, 50], [20, 30], [51, 60], [100, 110]], ipv6: ['2400:5600::/32', '2400:5600:1::/48', '2400:5601::/32'] });
  assert.deepEqual(nested.v4, [[10, 60], [100, 110]]);
  assert.equal(nested.v6.length, 1);
  assert.equal(isKoreanIp('2400:5600:ffff::1', nested), true);
  assert.equal(isKoreanIp('2400:5601:0:1::1', nested), true);
  assert.equal(isKoreanIp('2400:5602::1', nested), false);
  assert.equal(parseKrRanges(null), null);
  assert.deepEqual(parseKrRanges({}), { v4: [], v6: [] });
});

// ---- 서버 ----
async function site(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-visitor-'));
  const room = createRoomServer({ dbPath: join(dir, 'rooms.db'), downloadDir: dir, backupDir: '', officialSite: 'on', ...options });
  await new Promise((resolve) => room.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await room.close(); room.db.close(); await rm(dir, { recursive: true, force: true }); });
  const port = room.server.address().port;
  // fetch 는 Host·Cookie·XFF 를 마음대로 못 보내니 http.request 를 써요.
  const get = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path, method, headers: { host: 'www.ohabout.com', ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    r.on('error', reject);
    r.end();
  });
  return { get, port };
}

test('서버: 브라우저 언어가 ko 인 첫 방문은 302 로 /ko…, 응답은 캐시하지 않고 Vary 를 단다', async (t) => {
  const { get } = await site(t);
  const ko = { 'accept-language': 'ko-KR,ko;q=0.9' };
  const redirect = await get('/features/share?utm=1', ko);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.location, '/ko/features/share?utm=1');
  assert.equal(redirect.headers['cache-control'], 'private, no-store');
  assert.match(redirect.headers.vary, /Cookie/);
  assert.match(redirect.headers.vary, /Accept-Language/);
  assert.equal((await get('/', ko)).headers.location, '/ko');
  assert.equal((await get('/support', ko)).headers.location, '/ko/support');
  assert.equal((await get('/install', ko)).headers.location, '/ko/install');
  assert.equal((await get('/features', ko, 'HEAD')).status, 302);
  // /ko… 는 자동으로 영어로 보내지 않고, 늘 같은 내용이라 Vary 를 달지 않아요.
  const stay = await get('/ko/features', { 'accept-language': 'en-US' });
  assert.equal(stay.status, 200);
  assert.equal(stay.headers['content-language'], 'ko');
  assert.doesNotMatch(stay.headers.vary ?? '', /Accept-Language/);
  // 영어 주소를 그대로 보여 줄 때도 방문자마다 다를 수 있어서 Vary 를 달고 공유 캐시에는 남기지 않아요.
  const english = await get('/features', { 'accept-language': 'en-US' });
  assert.equal(english.status, 200);
  assert.equal(english.headers['content-language'], 'en');
  assert.match(english.headers.vary, /Cookie, Accept-Language/);
  assert.match(english.headers['cache-control'], /private/);
  const info = await get('/privacy', { 'accept-language': 'en' });
  assert.match(info.headers.vary, /Cookie, Accept-Language/);
});

test('서버: en 쿠키·로봇·파일·API 는 리다이렉트하지 않는다', async (t) => {
  const { get } = await site(t);
  const ko = { 'accept-language': 'ko' };
  assert.equal((await get('/features', { ...ko, cookie: 'ohabout_lang=en' })).status, 200);
  const followed = await get('/features?x=1', { ...ko, cookie: 'ohabout_lang=ko' });
  assert.equal(followed.status, 302);
  assert.equal(followed.headers.location, '/ko/features?x=1');
  assert.equal((await get('/features', { ...ko, 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' })).status, 200);
  assert.equal((await get('/features', { ...ko, 'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0)' })).status, 200);
  assert.equal((await get('/ohabout-assets/site.css', ko)).status, 200);
  assert.equal((await get('/install.sh', ko)).status, 200);
  assert.equal((await get('/api/nope', ko)).status !== 302, true);
});

test('서버: 한국 범위를 넘기면 X-Forwarded-For 의 마지막 값만 보고, 가짜 첫 값은 무시한다', async (t) => {
  const { get } = await site(t, { krRanges });
  assert.equal((await get('/features', { 'x-forwarded-for': `${KR4}, ${FOREIGN}` })).status, 200, '가짜 한국 첫 값');
  const korean = await get('/features', { 'x-forwarded-for': `${FOREIGN}, ${KR4}` });
  assert.equal(korean.status, 302);
  assert.equal(korean.headers.location, '/ko/features');
  assert.equal((await get('/features', { 'x-forwarded-for': `${FOREIGN}, ${KR4}`, cookie: 'ohabout_lang=en' })).status, 200);
  const invite = await get('/invite', { 'x-forwarded-for': `${FOREIGN}, ${KR4}` });
  assert.match(invite.body, /<html lang="ko">/);
  assert.equal(invite.headers['content-language'], 'ko');
});

test('서버: /lang 은 쿠키를 심고 같은 페이지의 그 언어 주소로 302, 잘못된 값은 거부', async (t) => {
  const { get } = await site(t);
  const ko = await get('/lang?to=ko&next=%2Ffeatures%2Fshare');
  assert.equal(ko.status, 302);
  assert.equal(ko.headers.location, '/ko/features/share');
  assert.equal(ko.headers['set-cookie'][0], 'ohabout_lang=ko; Max-Age=31536000; Path=/; SameSite=Lax; Secure; HttpOnly');
  assert.equal(ko.headers['cache-control'], 'private, no-store');
  const en = await get('/lang?to=en&next=%2Fko%2Fdocs');
  assert.equal(en.headers.location, '/docs');
  assert.match(en.headers['set-cookie'][0], /^ohabout_lang=en;/);
  assert.equal((await get('/lang?to=en&next=%2F%2Fevil.com')).headers.location, '/');
  assert.equal((await get('/lang?to=ko&next=https%3A%2F%2Fevil.com')).headers.location, '/ko');
  assert.equal((await get('/lang?to=ko&next=%2F%5Cevil.com')).headers.location, '/ko');
  assert.equal((await get('/lang?to=ko&next=%252F%252Fevil.com')).headers.location, '/ko');
  assert.equal((await get('/lang?to=ko')).headers.location, '/ko');
  const bad = await get('/lang?to=fr&next=%2Ffeatures');
  assert.equal(bad.status, 400);
  assert.equal(bad.headers['set-cookie'], undefined);
  assert.equal((await get('/lang')).status, 400);
  // 이 쿠키를 가진 방문자는 영어 주소가 그대로 열려요.
  assert.equal((await get('/features', { 'accept-language': 'ko', cookie: 'ohabout_lang=en' })).status, 200);
});

test('서버: 공식 사이트가 아니면 /lang 도 리다이렉트도 없고 초대·설치 안내는 쿠키·브라우저 언어를 따른다', async (t) => {
  const { get } = await site(t, { officialSite: 'off' });
  assert.equal((await get('/lang?to=ko', {}, 'GET')).status, 404);
  assert.equal((await get('/features', { 'accept-language': 'ko' })).status, 404);
  const install = await get('/install', { 'accept-language': 'ko' });
  assert.match(install.body, /<html lang="ko">/);
  assert.match((await get('/install', { 'accept-language': 'fr' })).body, /<html lang="en">/);
  const invite = await get('/invite', { 'accept-language': 'ko-KR' });
  assert.match(invite.body, /<html lang="ko">/);
  assert.equal(invite.headers['content-language'], 'ko');
  assert.equal(install.headers['content-language'], 'ko');
  assert.equal((await get('/install', { 'accept-language': 'fr' })).headers['content-language'], 'en');
  assert.match((await get('/invite', { cookie: 'ohabout_lang=en', 'accept-language': 'ko' })).body, /<html lang="en">/);
});

test('언어 전환 링크는 /lang 으로 가고 다른 언어마다 하나씩 있다', async (t) => {
  const { get } = await site(t);
  const en = (await get('/features/share')).body;
  assert.ok(en.includes('href="/lang?to=ko&amp;next=%2Ffeatures%2Fshare" rel="nofollow" lang="ko" hreflang="ko"'));
  assert.doesNotMatch(en, /href="\/lang\?to=en/);
  const ko = (await get('/ko/features/share')).body;
  assert.ok(ko.includes('href="/lang?to=en&amp;next=%2Fko%2Ffeatures%2Fshare" rel="nofollow" lang="en" hreflang="en"'));
  assert.match(ko, /hreflang="en" aria-label="[^"]*English" title="English"><svg/);
});
