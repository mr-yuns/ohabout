// 서버가 브라우저에 주는 단독 페이지: 없는 주소·끝의 /·설치 안내의 틀과 명령 복사·잘못된 초대 링크·긴 이름.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { createRoomServer } from '../src/server.js';

const HTML = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'; // 브라우저가 주소를 열 때의 Accept
const UNKNOWN = { error: { code: 'not_found', message: '없는 주소예요.' } };

async function serve(t, options = {}, app = true) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-pages-'));
  if (app) writeFileSync(join(dir, 'ohabout-1.2.3-arm64.zip'), 'zip');
  if (app) writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: '1.2.3', file: 'ohabout-1.2.3-arm64.zip', arch: 'arm64', sha256: 'x' }));
  const srv = createRoomServer({ rateLimit: false, dbPath: join(dir, 'room.db'), downloadDir: dir, backupDir: '', serviceBots: true, svcConnectors: true, ...options });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  t.after(async () => { await srv.close(); srv.db.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  return { base, srv, get: (path, headers = {}, method = 'GET') => fetch(base + path, { method, redirect: 'manual', headers }) };
}

test('없는 주소: 브라우저에는 사람이 읽는 페이지(404)를 그 언어로, 공식 사이트가 아니면 설치 안내로 이어요', async (t) => {
  const { get } = await serve(t);
  const ko = await get('/nope', { accept: HTML, 'accept-language': 'ko' });
  assert.equal(ko.status, 404);
  assert.match(ko.headers.get('content-type'), /^text\/html/);
  assert.equal(ko.headers.get('vary'), 'Cookie, Accept-Language');
  assert.equal(ko.headers.get('content-language'), 'ko');
  assert.match(ko.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  const text = await ko.text();
  assert.match(text, /<html lang="ko">[\s\S]*<h1>페이지를 찾을 수 없어요<\/h1>[\s\S]*href="\/install">설치 안내</);
  const en = await (await get('/nope/deeper', { accept: HTML, 'accept-language': 'en-US' })).text();
  assert.match(en, /<html lang="en">[\s\S]*<h1>Page not found<\/h1>/);
  assert.doesNotMatch(en.replace(/<style>[\s\S]*?<\/style>/, ''), /[가-힣]/);
  assert.match(await (await get('/nope', { accept: HTML, 'accept-language': 'en', cookie: 'ohabout_lang=ko' })).text(), /<html lang="ko">/);
  const head = await get('/nope', { accept: HTML }, 'HEAD');
  assert.equal(head.status, 404);
  assert.match(head.headers.get('content-type'), /^text\/html/);
  const site = await serve(t, { officialSite: 'on' });
  assert.match(await (await site.get('/nope', { accept: HTML, 'accept-language': 'ko' })).text(), /href="\/ko">홈으로 가기</);
  assert.match(await (await site.get('/nope', { accept: HTML, 'accept-language': 'en' })).text(), /href="\/">Go to the home page</);
});

test('없는 주소: 앱·연결 앱·웹훅·상태 확인의 답은 그대로 JSON', async (t) => {
  const { get, base } = await serve(t);
  for (const headers of [{}, { accept: '*/*' }, { accept: 'application/json' }, { accept: 'application/json, text/plain, */*', 'user-agent': 'GitHub-Hookshot/1' }]) {
    for (const path of ['/nope', '/invite/', '/install/', '/o/svc-run/12/']) {
      const res = await get(path, headers);
      assert.equal(res.status, 404, path);
      assert.match(res.headers.get('content-type'), /^application\/json/, path);
      assert.equal((await res.json()).error.code, UNKNOWN.error.code, path);
    }
  }
  // /api·/hooks 는 무엇을 받겠다고 하든 JSON
  for (const path of ['/api', '/api/nope', '/api/health/', '/hooks/nope', '/hooks/github-app/']) {
    const res = await get(path, { accept: HTML });
    assert.match(res.headers.get('content-type') || '', /^application\/json/, path);
    assert.ok(res.status >= 400, path);
  }
  const post = await fetch(`${base}/nope`, { method: 'POST', headers: { accept: HTML, 'content-type': 'application/json' }, body: '{}' });
  assert.match(post.headers.get('content-type'), /^application\/json/);
  const health = await get('/api/health', { accept: HTML });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);
});

// Host 를 그대로 둔 채 // 로 시작하는 주소처럼 fetch 가 고쳐 버리는 주소도 보내요.
const rawGet = (base, path, headers) => new Promise((resolve, reject) => {
  const u = new URL(base);
  request({ host: u.hostname, port: u.port, path, headers }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location })); }).on('error', reject).end();
});

test('끝에 / 가 붙은 우리 페이지는 붙지 않은 주소로 보내고, 모르는 주소는 옮기지 않음', async (t) => {
  const { base, get } = await serve(t);
  for (const [path, to] of [['/invite/', '/invite'], ['/install/', '/install'], ['/install//?a=1&b=%2F', '/install?a=1&b=%2F'], ['/o/svc-run/12/', '/o/svc-run/12']]) {
    const res = await get(path, { accept: HTML });
    assert.deepEqual([res.status, res.headers.get('location')], [301, to]);
  }
  for (const path of ['/nope/', '//example.com/', '//example.com/invite/', '/features/', '/o/svc-run/x/']) assert.deepEqual(await rawGet(base, path, { accept: HTML }), { status: 404, location: undefined }, path);
  const site = await serve(t, { officialSite: 'on' });
  for (const [path, to] of [['/features/', '/features'], ['/ko/install/', '/ko/install']]) assert.equal((await site.get(path, { accept: HTML })).headers.get('location'), to);
});

test('/ 가 길게 이어진 주소도 바로 답함(로그인 없이 보낼 수 있는 가장 긴 주소)', async (t) => {
  const { base } = await serve(t);
  for (const path of [`/a${'/'.repeat(15000)}b`, `${'/'.repeat(15000)}b`, `/invite${'/'.repeat(15000)}`]) {
    let best = Infinity; // 다른 일로 바쁜 컴퓨터에서도 흔들리지 않게 여러 번 가운데 가장 빠른 것을 봐요
    for (let i = 0; i < 12; i++) {
      const from = performance.now();
      const { status } = await rawGet(base, path, { accept: HTML });
      best = Math.min(best, performance.now() - from);
      assert.equal(status, path.startsWith('/invite') ? 301 : 404);
    }
    assert.ok(best < 25, `${path.slice(0, 10)}: ${Math.round(best)}ms (고치기 전 약 80ms)`);
  }
});

test('HTML 을 원하지 않는다고 적은 요청(q=0)에는 JSON', async (t) => {
  const { get } = await serve(t);
  for (const accept of ['text/html;q=0', 'application/json, text/html;q=0.0', 'text/html; q=0.000, */*', 'text/html-sandbox']) {
    const res = await get('/nope', { accept });
    assert.equal(res.status, 404, accept);
    assert.match(res.headers.get('content-type'), /^application\/json/, accept);
  }
  for (const accept of [HTML, 'TEXT/HTML', 'application/json, text/html;q=0.1', 'text/html;level=1']) assert.match((await get('/nope', { accept })).headers.get('content-type'), /^text\/html/, accept);
});

test('HEAD 도 GET 과 같은 답(본문 없이): 초대 안내, 서비스 봇 실행 열기', async (t) => {
  const { get } = await serve(t);
  for (const path of ['/invite', '/invite/', '/o/svc-run/12', '/o/svc-run/12/']) {
    const [a, b] = [await get(path, { accept: HTML }, 'GET'), await get(path, { accept: HTML }, 'HEAD')];
    assert.deepEqual([b.status, b.headers.get('location')], [a.status, a.headers.get('location')], path);
    assert.equal(a.status, path.endsWith('/') ? 301 : 200, path);
    for (const name of ['content-type', 'content-language', 'vary', 'content-security-policy']) assert.equal(b.headers.get(name), a.headers.get(name), `${path} ${name}`);
    assert.equal(await b.text(), '');
  }
});

/** 페이지의 스크립트를 가짜 화면에서 돌려요. ids: 스크립트가 찾는 요소 */
function runPage(html, ids, { document = {}, ...extra } = {}) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const parts = [...html.matchAll(/<[^>]* data-valid>/g)].map(() => ({ hidden: false }));
  vm.runInNewContext(script, { document: { getElementById: (id) => ids[id] ?? null, querySelectorAll: () => parts, ...document }, ...extra, setTimeout: () => 0, clearTimeout() {} });
  return { script, parts };
}

test('자체 서버의 설치 안내: 다른 단독 페이지와 같은 틀, 명령 [복사], 필요한 Mac', async (t) => {
  const { base, get } = await serve(t);
  for (const [lang, needs, copy, copied, fold] of [['ko', 'Apple Silicon Mac · macOS 13 Ventura 이상', '복사', '복사됨', '터미널 없이 설치하기'], ['en', 'Apple Silicon Mac · macOS 13 Ventura or later', 'Copy', 'Copied', 'Install without Terminal']]) {
    const res = await get('/install', { 'accept-language': lang, accept: HTML });
    const html = await res.text();
    assert.match(html, /<section class="sheet"><div class="badge">/);
    assert.ok(html.includes(needs), needs);
    assert.ok(html.includes(`<summary>${fold}</summary>`));
    assert.match(html, /href="\/download\/ohabout-1\.2\.3-arm64\.zip"/);
    const label = { textContent: copy }, events = {};
    const button = { hidden: true, dataset: { success: /data-success="([^"]+)"/.exec(html)[1] }, querySelector: () => label, addEventListener: (type, fn) => { events[type] = fn; } };
    const failed = { hidden: true }, command = `curl -fsSL "${base}/install.sh?lang=${lang}" | bash`, wrote = [];
    let allowed = true;
    const { script } = runPage(html, { copy: button, command: { textContent: command }, 'copy-failed': failed }, {
      document: { createRange: () => ({ selectNodeContents() {} }), execCommand: () => false },
      navigator: { clipboard: { writeText: async (text) => { if (!allowed) throw new Error('막힘'); wrote.push(text); } } },
      window: { getSelection: () => ({ removeAllRanges() {}, addRange() {} }) },
    });
    assert.ok(res.headers.get('content-security-policy').includes(`script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`), '스크립트는 해시로만 허용');
    assert.doesNotMatch(res.headers.get('content-security-policy'), /script-src[^;]*unsafe/);
    assert.equal(button.hidden, false);
    await events.click();
    assert.deepEqual(wrote, [command]);
    assert.equal(label.textContent, copied);
    assert.equal(failed.hidden, true);
    allowed = false;
    await events.click();
    assert.equal(failed.hidden, false, '복사하지 못하면 직접 복사하라고 알려요');
    assert.equal(label.textContent, copy);
  }
  const none = await serve(t, {}, false);
  assert.doesNotMatch(await (await none.get('/install', { 'accept-language': 'ko' })).text(), /<script>|class="term"|<details/);
});

test('초대 페이지: 잘못된 링크면 그 안내만, 맞는 링크면 열기 단추', async (t) => {
  const { get } = await serve(t);
  const html = await (await get('/invite', { 'accept-language': 'ko' })).text();
  const open = (hash) => { const ids = { open: { hidden: true }, invalid: { hidden: true } }; const { parts } = runPage(html, ids, { window: { location: { hash } }, navigator: { userAgent: MAC } }); return { ...ids, parts }; };
  const bad = open('#짧은값');
  assert.equal(bad.invalid.hidden, false);
  assert.ok(bad.parts.length === 3 && bad.parts.every((part) => part.hidden), '열 수 없는 링크에 로그인·설치 안내를 보여 주지 않음');
  let read = 0;
  const window = { location: { hash: `#${'y'.repeat(43)}`, reload: () => { read += 1; } } };
  runPage(html, { open: { hidden: true }, invalid: { hidden: true } }, { window, navigator: { userAgent: MAC } });
  window.onhashchange();
  assert.equal(read, 1, '같은 탭에서 다른 초대로 바뀌면 다시 읽어요');
  const good = open(`#${'x'.repeat(43)}`);
  assert.equal(good.open.href, `ohabout://invite/${'x'.repeat(43)}`);
  assert.ok(!good.open.hidden && good.invalid.hidden && good.parts.every((part) => !part.hidden));
});

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

test('초대 페이지: 폰에서만 설치 안내 대신 [링크 복사], 복사하지 못하면 알려요', async (t) => {
  const { get } = await serve(t);
  const token = 'x'.repeat(43);
  for (const [lang, guide, label, copied] of [['ko', '앱이 없다면 Mac에서 이 링크를 열어 주세요.', '링크 복사', '복사됨'], ['en', 'No app? Open this link on a Mac.', 'Copy link', 'Copied']]) {
    const res = await get('/invite', { 'accept-language': lang });
    const html = await res.text();
    assert.ok(html.includes(`<p class="small">${guide}</p>`) && html.includes(`>${label}</button>`) && html.includes(`data-success="${copied}"`), lang);
    const open = (navigator, { hash = `#${token}`, exec = false } = {}) => {
      const events = {}, picked = [], ids = {
        open: { hidden: true }, invalid: { hidden: true }, mac: { hidden: false }, phone: { hidden: true }, 'copy-failed': { hidden: true },
        copy: { textContent: label, dataset: { success: copied }, addEventListener: (type, fn) => { events[type] = fn; } },
      };
      const { script } = runPage(html, ids, {
        navigator, window: { location: { hash, origin: 'http://192.0.2.1:4400', pathname: '/invite' }, getSelection: () => ({ removeAllRanges() {}, addRange() {} }) },
        document: { createElement: () => ({ remove() { this.gone = true; } }), createRange: () => ({ selectNodeContents: (e) => picked.push(e) }), body: { append() {} }, execCommand: () => exec },
      });
      return { ...ids, events, picked, script };
    };
    const wrote = [], clipboard = { writeText: async (text) => { wrote.push(text); } };
    for (const navigator of [{ userAgent: IPHONE }, { userAgent: ANDROID }, { userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 5 }]) {
      const page = open({ ...navigator, clipboard });
      assert.deepEqual([page.open.hidden, page.mac.hidden, page.phone.hidden], [false, true, false], navigator.userAgent);
      await page.events.click();
      assert.equal(wrote.pop(), `http://192.0.2.1:4400/invite#${token}`);
      assert.deepEqual([page.copy.textContent, page['copy-failed'].hidden], [copied, true]);
      assert.ok(res.headers.get('content-security-policy').includes(`script-src 'sha256-${createHash('sha256').update(page.script).digest('base64')}'`));
    }
    const mac = open({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 0 });
    assert.deepEqual([mac.open.hidden, mac.mac.hidden, mac.phone.hidden], [false, false, true], 'Mac 에서는 전과 같아요');
    // http 로 연 서버: clipboard 가 없으면 글자를 선택해 복사하고, 그것도 안 되면 알려요
    const plain = open({ userAgent: IPHONE }, { exec: true });
    await plain.events.click();
    assert.deepEqual([plain.picked[0].textContent, plain.picked[0].gone, plain.copy.textContent], [`http://192.0.2.1:4400/invite#${token}`, true, copied]);
    const none = open({ userAgent: IPHONE });
    await none.events.click();
    assert.deepEqual([none['copy-failed'].hidden, none.copy.textContent], [false, label]);
    const bad = open({ userAgent: IPHONE }, { hash: '#짧은값' });
    assert.deepEqual([bad.phone.hidden, bad.invalid.hidden], [true, false], '올바르지 않은 링크는 복사하게 하지 않아요');
  }
});

test('단독 페이지 틀: 긴 이름이 카드를 넓히지 않고, 단추 글이 두 줄이면 단추가 커짐', () => {
  const css = readFileSync(new URL('../src/ohabout-site/standalone.css', import.meta.url), 'utf8');
  assert.match(css, /main \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /\.sheet \{[^}]*overflow-wrap: anywhere/);
  assert.match(css, /\.btn \{[^}]*min-height: 48px/);
  assert.doesNotMatch(css, /\.btn \{[^}]*[ ;]height: 48px/);
});
