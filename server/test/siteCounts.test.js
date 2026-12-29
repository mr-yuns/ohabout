// 공식 사이트의 방문·다운로드 수: 무엇을 세고 무엇을 빼는지, DB 에 남는 것, 100 부터 보이는 줄과 배지(siteCounts.js, ohabout-site/counts.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createRoomServer } from '../src/server.js';
import { createSiteCounts, seoulDay, SITE_COUNTS_SQL } from '../src/siteCounts.js';

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
const DAY = 24 * 60 * 60e3;
const NOON = Date.parse('2026-12-20T12:00:00+09:00');
const FILE = 'ohabout-1.0.0-arm64.zip';

async function world(t, options = {}, { zip = 'zip' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-counts-'));
  writeFileSync(join(dir, FILE), zip);
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ file: FILE, version: '1.0.0', arch: 'arm64' }));
  const w = { dir, at: NOON };
  w.start = async () => {
    w.srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), downloadDir: dir, backupDir: '', officialSite: 'on', trustProxy: 1, rateLimit: false, clock: () => w.at, ...options });
    await new Promise((r) => w.srv.server.listen(0, '127.0.0.1', r));
    w.base = `http://127.0.0.1:${w.srv.server.address().port}`;
  };
  w.stop = async () => { await w.srv.close(); w.srv.db.close(); };
  // 접속 주소는 프록시(이 시험)가 붙인 X-Forwarded-For 로 정해요
  w.get = async (path, { ip = '203.0.113.7', ua = SAFARI, method = 'GET', headers = {} } = {}) => {
    const res = await fetch(w.base + path, { method, redirect: 'manual', headers: { 'User-Agent': ua, 'X-Forwarded-For': ip, 'Accept-Language': 'en', ...headers } });
    return { status: res.status, headers: res.headers, body: await res.text() };
  };
  w.rows = () => { w.srv.siteCounts.flush(); return w.srv.db.prepare('SELECT day, kind, count FROM site_counts ORDER BY day, kind').all().map((r) => [r.day, r.kind, r.count]); };
  w.count = (kind) => w.rows().filter((r) => r[1] === kind).reduce((n, r) => n + r[2], 0);
  // 응답이 닫힌 뒤에 세므로 센 수가 될 때까지 잠깐 기다려요
  w.until = async (kind, n) => { for (let i = 0; i < 200 && w.count(kind) !== n; i++) await new Promise((r) => setTimeout(r, 10)); assert.equal(w.count(kind), n, kind); };
  await w.start();
  t.after(async () => { await w.stop(); await rm(dir, { recursive: true, force: true }); });
  return w;
}

test('방문: 같은 사람은 하루 한 번, 다른 주소·브라우저는 따로 세고 날이 바뀌면 다시 센다', async (t) => {
  const w = await world(t);
  for (const path of ['/', '/features', '/ko', '/privacy']) assert.equal((await w.get(path)).status, 200, path);
  assert.deepEqual(w.rows(), [['2026-12-20', 'visit', 1]]);
  await w.get('/', { ip: '203.0.113.8' });
  await w.get('/', { ua: SAFARI + ' Other' });
  assert.equal(w.count('visit'), 3);
  w.at = Date.parse('2026-12-20T23:59:59+09:00');
  await w.get('/');
  assert.equal(w.count('visit'), 3, '서울 날짜로 아직 같은 날');
  w.at += 1000;
  await w.get('/');
  assert.deepEqual(w.rows(), [['2026-12-20', 'visit', 3], ['2026-12-21', 'visit', 1]]);
});

test('방문: HEAD·로봇·미리 읽기·옮김·없는 주소·자산·배지는 세지 않는다', async (t) => {
  const w = await world(t);
  await w.get('/', { method: 'HEAD' });
  await w.get('/', { ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' });
  await w.get('/', { headers: { 'Sec-Purpose': 'prefetch;prerender' } });
  await w.get('/', { headers: { Purpose: 'prefetch' } });
  assert.equal((await w.get('/', { headers: { Cookie: 'ohabout_lang=ko' } })).status, 302);
  assert.equal((await w.get('/?feature=workspace')).status, 302);
  assert.equal((await w.get('/en/features')).status, 301);
  assert.equal((await w.get('/features/unknown')).status, 404);
  assert.equal((await w.get('/ohabout-assets/site.css')).status, 200);
  assert.equal((await w.get('/badge/visits.svg')).status, 200);
  assert.equal((await w.get('/install.sh')).status, 200);
  assert.deepEqual(w.rows(), []);
});

test('다운로드: 브라우저와 curl 은 세고 앱의 업데이트·버전 확인은 빼며, 한 주소는 하루 20번까지', async (t) => {
  const w = await world(t);
  assert.equal((await w.get(`/download/${FILE}`)).body, 'zip');
  await w.get(`/download/${FILE}`, { ua: 'curl/8.7.1' });
  await w.until('download', 2);
  assert.equal((await w.get(`/download/${FILE}`, { ua: 'node', headers: { 'X-Ohabout-Update': '1' } })).body, 'zip');
  await w.get('/download/version.json');
  for (let i = 0; i < 25; i++) assert.equal((await w.get(`/download/${FILE}`)).status, 200, '넘어도 받기는 그대로');
  await w.get(`/download/${FILE}`, { ip: '203.0.113.9' });
  await w.until('download', 21);
  w.at += DAY;
  await w.get(`/download/${FILE}`);
  await w.until('download', 22);
  assert.equal(w.count('visit'), 0);
});

test('다운로드: 받다가 끊긴 것은 세지 않는다', async (t) => {
  const w = await world(t, {}, { zip: Buffer.alloc(64 * 1024 * 1024) });
  const closed = new Promise((r) => w.srv.server.once('request', (req, res) => res.once('close', () => r(res.writableFinished))));
  const req = http.get(`${w.base}/download/${FILE}`, { headers: { 'User-Agent': SAFARI } });
  const [res] = await once(req, 'response');
  await once(res, 'data');
  res.on('error', () => {});
  res.destroy();
  assert.equal(await closed, false, '끝까지 보내지 못함');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(w.rows(), []);
});

test('DB 에는 날짜·종류·수만 있고 접속 주소·브라우저의 흔적이 없다', async (t) => {
  const w = await world(t);
  await w.get('/', { ip: '198.51.100.23', ua: 'SecretBrowser/7731' });
  await w.get(`/download/${FILE}`, { ip: '198.51.100.23', ua: 'SecretBrowser/7731' });
  await w.until('download', 1);
  assert.deepEqual(w.srv.db.prepare('PRAGMA table_info(site_counts)').all().map((c) => c.name), ['day', 'kind', 'count']);
  assert.deepEqual(w.rows(), [['2026-12-20', 'download', 1], ['2026-12-20', 'visit', 1]]);
  w.srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const bytes = readFileSync(join(w.dir, 'rooms.db')).toString('latin1');
  for (const word of ['198.51.100.23', 'SecretBrowser']) assert.ok(!bytes.includes(word), word);
});

test('줄과 배지: 100 부터 숫자마다 따로 보이고, 둘 다 모자라면 줄이 없다', async (t) => {
  const w = await world(t);
  const set = (downloads, visits) => {
    w.srv.db.exec('DELETE FROM site_counts');
    const put = w.srv.db.prepare('INSERT INTO site_counts (day, kind, count) VALUES (?, ?, ?)');
    put.run('2025-01-01', 'download', downloads - 1); put.run('2026-12-20', 'download', 1); // 다운로드는 모두 더해요
    put.run('2026-11-21', 'visit', visits - 1); put.run('2026-12-20', 'visit', 1); // 오늘까지 30일의 첫날
    put.run('2026-11-20', 'visit', 5000); // 31일째는 빠져요
    w.at += 60e3; // 기억해 둔 수가 지나게
  };
  const line = async (path) => /<p class="counts">([^<]*)<\/p>/.exec((await w.get(path, { headers: { 'Sec-Purpose': 'prefetch' } })).body)?.[1] ?? null;
  const badge = async (kind, query = '') => (await w.get(`/badge/${kind}.svg${query}`)).body;
  const text = (svg) => [...svg.matchAll(/<text [^>]*>([^<]*)</g)].map((m) => m[1]);

  set(99, 99);
  assert.deepEqual([await line('/'), await line('/ko')], [null, null]);
  assert.ok(!(await w.get('/', { headers: { Purpose: 'prefetch' } })).body.includes('class="counts"'));
  for (const kind of ['downloads', 'visits']) assert.match(await badge(kind), /^<svg [^>]*width="1" height="1"\/>\n$/);
  set(100, 99);
  assert.deepEqual([await line('/'), await line('/ko')], ['100 downloads', '다운로드 100회']);
  assert.deepEqual([text(await badge('downloads')), text(await badge('visits'))], [['Downloads', '100'], []]);
  set(99, 100);
  assert.deepEqual([await line('/'), await line('/ko')], ['100 visits in the last 30 days', '최근 30일 방문 100회']);
  assert.deepEqual([text(await badge('downloads', '?lang=ko')), text(await badge('visits', '?lang=ko'))], [[], ['최근 30일 방문', '100']]);
  set(1240, 2310);
  assert.deepEqual([await line('/'), await line('/ko')], ['1,240 downloads · 2,310 visits in the last 30 days', '다운로드 1,240회 · 최근 30일 방문 2,310회']);
  assert.deepEqual([text(await badge('downloads')), text(await badge('visits', '?lang=xx'))], [['Downloads', '1,240'], ['Visits · 30 days', '2,310']]);
  assert.equal(await line('/features'), null, '홈에만');

  const res = await w.get('/badge/downloads.svg');
  assert.match(res.headers.get('content-type'), /^image\/svg\+xml/);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await w.get('/badge/other.svg')).status, 404);
  for (const path of ['/', '/ko']) assert.match((await w.get(path)).headers.get('cache-control'), /no-cache|no-store/, '숫자가 굳지 않게');
});

test('직접 운영하는 서버는 세지도 보이지도 않는다', async (t) => {
  for (const officialSite of ['off', 'auto']) {
    const w = await world(t, { officialSite });
    w.srv.db.prepare('INSERT INTO site_counts (day, kind, count) VALUES (?, ?, ?)').run('2026-12-20', 'download', 500);
    assert.equal((await w.get('/install')).status, 200);
    assert.doesNotMatch((await w.get('/install')).body, /class="counts"|500 downloads|500회/);
    assert.equal((await w.get('/badge/downloads.svg')).status, 404);
    assert.equal((await w.get(`/download/${FILE}`)).body, 'zip');
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(w.rows(), [['2026-12-20', 'download', 500]], officialSite);
  }
});

test('서버를 닫을 때 남은 것을 쓰고, 다시 켜면 이어 센다. 관리자 스크립트는 숨은 수도 찍는다', async (t) => {
  const w = await world(t);
  w.at = Date.now();
  await w.get('/');
  await w.get(`/download/${FILE}`);
  await new Promise((r) => setTimeout(r, 50));
  await w.stop();
  await w.start();
  const day = seoulDay(w.at);
  assert.deepEqual(w.rows(), [[day, 'download', 1], [day, 'visit', 1]]);
  await w.get('/', { ip: '203.0.113.50' });
  assert.equal(w.count('visit'), 2);
  const script = fileURLToPath(new URL('../scripts/site-counts.mjs', import.meta.url));
  const args = [join(w.dir, 'rooms.db')];
  const out = execFileSync(process.execPath, ['--no-warnings', script, ...args], { encoding: 'utf8' });
  assert.match(out, /총 다운로드 1\n최근 30일 방문 2\n/);
  assert.match(out, new RegExp(`${day} +1 +2\\n`));
  // server/deploy.md 처럼 컨테이너에 표준 입력으로 넣어도 같아요
  assert.equal(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-', ...args], { encoding: 'utf8', input: readFileSync(script) }), out);
});

test('기억하는 사람 수의 위 끝을 넘으면 그날은 더 세지 않고, 쓰지 못해도 던지지 않고 다음에 다시 쓴다', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(SITE_COUNTS_SQL); db.exec(SITE_COUNTS_SQL);
  let at = NOON;
  const errors = [];
  const counts = createSiteCounts({ db, now: () => at, ipOf: (req) => req.ip, onError: (e) => errors.push(e), maxSeen: 2 });
  const visit = (ip) => counts.visit({ method: 'GET', ip, headers: { 'user-agent': SAFARI } });
  for (const ip of ['a', 'b', 'c', 'd']) visit(ip);
  const saved = () => db.prepare('SELECT day, count FROM site_counts').all().map((r) => [r.day, r.count]);
  db.exec('ALTER TABLE site_counts RENAME TO away');
  counts.flush(); counts.flush();
  assert.equal(errors.length, 1, '이어지는 실패는 한 번만 알림');
  assert.deepEqual(counts.shown(), { downloads: 0, visits: 0 });
  db.exec('ALTER TABLE away RENAME TO site_counts');
  counts.flush();
  assert.deepEqual(saved(), [['2026-12-20', 2]]);
  at += DAY;
  visit('c');
  counts.close();
  assert.deepEqual(saved(), [['2026-12-20', 2], ['2026-12-21', 1]]);
  db.close();
});
