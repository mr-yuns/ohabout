// 서비스 봇 서버 보안 회귀 시험: GitLab·Jira 주소를 통한 SSRF.
//   https 만 · DNS 를 풀어 사설·루프백·링크 로컬·CGNAT·ULA 등이면 거절 · 확인한 IP 로만 연결(DNS rebinding) · 시험·개발은 allowLocal 표지로만
//   · GitLab 주소는 원점만(앞 경로로 남의 계정을 가로채는 길) · Jira Cloud 도 원점만
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createGitlabProvider, glBase } from '../src/connectors/gitlab.js';
import { createJiraProvider, jiraBase } from '../src/connectors/jira.js';
import { createGithubProvider } from '../src/connectors/github.js';
import { createSafeFetch, isBlockedAddress } from '../src/connectors/safeFetch.js';
import { appClient } from './support/client.js';

let srv, call, dir, gl, jr, gh, inner, innerPort;
let innerHits = [];
const T = {};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-sec-ssrf-'));
  // 이 컴퓨터의 "내부 서비스"(닿으면 안 되는 곳)
  inner = http.createServer((req, res) => { innerHits.push({ host: req.headers.host, path: req.url }); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"id":1,"username":"x","accountId":"a"}'); });
  await new Promise((r) => inner.listen(0, '127.0.0.1', r));
  innerPort = inner.address().port;
  gl = createGitlabProvider({ outGapMs: 0, recheckMs: [] }); // 운영과 같음(allowLocal 꺼짐)
  jr = createJiraProvider({ outGapMs: 0 });
  gh = createGithubProvider({ outGapMs: 0, recheckMs: [] }); // 운영과 같음(allowLocal 꺼짐)
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off',
    publicUrl: 'https://ohabout.example.com', svcProviders: [gl, jr, gh], svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  call = appClient(async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  });
  await call('POST', '/api/signup', { email: 'me@example.com', name: '나', password: 'password-me-1' });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
});
after(async () => {
  gl.close(); jr.close(); gh.close?.();
  await srv.close();
  await new Promise((r) => inner.close(r));
  rmSync(dir, { recursive: true, force: true });
});

test('3: 바깥 주소가 아닌 IP 는 모두 막아요(IPv4·IPv6·IPv4 를 품은 IPv6)', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.10', '169.254.169.254', '100.64.0.1', '100.127.255.254', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%en0', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::1', 'ff02::1', 'not-an-ip']) {
    assert.equal(isBlockedAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '140.82.112.3', '100.63.255.255', '100.128.0.1', '172.32.0.1', '2606:4700::1111', '2a00:1450:4001::200e']) assert.equal(isBlockedAddress(ip), false, ip);
});

test('3: safeFetch 는 https 만·내부 주소면 연결하지 않고 거절해요(이름이 사설 주소로 풀려도, 주소 가운데 하나만 사설이어도)', async () => {
  const f = createSafeFetch({ resolve: async (h) => (h === 'mixed.example' ? [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }] : [{ address: '10.0.0.5', family: 4 }]) });
  for (const url of [`http://127.0.0.1:${innerPort}/x`, `https://127.0.0.1:${innerPort}/x`, 'https://[::1]/x', 'https://169.254.169.254/latest/meta-data', 'https://gitlab.internal/api/v4/user', 'https://mixed.example/x']) {
    await assert.rejects(f(url), (e) => e.status === 400 && e.code === 'svc_url_blocked', url);
    await assert.rejects(f.check(url), (e) => e.blocked === true, url);
  }
  assert.equal(innerHits.length, 0, '내부 서비스에 닿지 않음');
});

test('3: 확인한 IP 로만 연결해요(DNS 를 다시 풀지 않음: rebinding), Host 머리는 원래 이름이고 리다이렉트는 따라가지 않아요', async () => {
  let resolved = 0;
  // 시험만: 고정 연결을 이 컴퓨터의 http 서버로 확인(allowHttp·allowPrivate)
  const f = createSafeFetch({ allowHttp: true, allowPrivate: true, resolve: async () => { resolved += 1; return [{ address: '127.0.0.1', family: 4 }]; } });
  innerHits = [];
  const res = await f(`http://rebind.invalid:${innerPort}/api/v4/user`, { method: 'POST', headers: { 'PRIVATE-TOKEN': 't' }, body: '{"a":1}' });
  assert.equal(res.ok, true);
  assert.equal((await res.json()).id, 1);
  assert.equal(resolved, 1, '이름은 한 번만 풀어요');
  assert.deepEqual(innerHits, [{ host: `rebind.invalid:${innerPort}`, path: '/api/v4/user' }], '실제 DNS 에 없는 이름이어도 확인한 IP 로 연결');
  const redir = http.createServer((req, res) => { res.writeHead(302, { Location: `http://127.0.0.1:${innerPort}/secret` }); res.end(); });
  await new Promise((r) => redir.listen(0, '127.0.0.1', r));
  innerHits = [];
  const r2 = await f(`http://redir.invalid:${redir.address().port}/`);
  assert.equal(r2.ok, false);
  assert.equal(r2.status, 302);
  assert.equal(innerHits.length, 0, '리다이렉트를 따라가지 않음');
  await new Promise((r) => redir.close(r));
});

test('3: 운영 설정(allowLocal 꺼짐)에서 GitLab·Jira 연결은 내부 주소·http 를 받지 않아요', async () => {
  innerHits = [];
  const gitlab = (baseUrl) => call('POST', '/api/svc-connect/gitlab', { baseUrl, token: 'glpat-aaaaaaaaaaaaaaaaaaaa' }, T.me);
  const jira = (site, flavor = 'dc') => call('POST', '/api/svc-connect/jira', { site, flavor, token: 'NjM4dc-personal-access-token-02' }, T.me);
  assert.match((await gitlab(`http://127.0.0.1:${innerPort}`)).error.message, /https/);
  for (const u of [`https://127.0.0.1:${innerPort}`, 'https://10.0.0.8', 'https://169.254.169.254', 'https://[fd00::1]', 'https://localhost']) {
    const r = await gitlab(u);
    assert.equal(r.status, 400, u);
    assert.equal(r.error.code, 'svc_url_blocked', u);
  }
  assert.equal((await gitlab('http://127.0.0.1:2375/v1.41/containers')).status, 400, '검토에서 통과하던 주소');
  assert.equal((await jira(`https://127.0.0.1:${innerPort}/jira`)).error.code, 'svc_url_blocked');
  assert.equal((await jira('https://169.254.169.254')).error.code, 'svc_url_blocked');
  assert.match((await jira(`http://127.0.0.1:${innerPort}`)).error.message, /https/);
  assert.equal(innerHits.length, 0, '내부 서비스에 한 번도 닿지 않음');
});

test('3·13: GitLab 주소는 원점만, Jira Cloud 도 원점만(Data Center 는 앞 경로 받음), http 는 allowLocal 일 때 이 컴퓨터 주소만', () => {
  assert.throws(() => glBase('https://gitlab.example.com/me/proj/-/raw/main'), /경로 없이/);
  assert.equal(glBase('https://gitlab.example.com').web, 'https://gitlab.example.com');
  assert.throws(() => glBase('http://127.0.0.1:9000'), /https/);
  assert.equal(glBase('http://127.0.0.1:9000', { allowLocal: true }).web, 'http://127.0.0.1:9000');
  assert.throws(() => glBase('http://10.0.0.1', { allowLocal: true }), /https/, 'allowLocal 이어도 http 는 이 컴퓨터만');
  assert.throws(() => jiraBase('https://acme.atlassian.net/jira'), /경로 없이/);
  assert.equal(jiraBase('https://jira.example.com/jira', 'dc').site, 'https://jira.example.com/jira');
  assert.throws(() => jiraBase('http://127.0.0.1:9000', 'dc'), /https/);
  assert.equal(jiraBase('http://127.0.0.1:9000', 'dc', { allowLocal: true }).site, 'http://127.0.0.1:9000');
});

test('3: 운영 설정(allowLocal 꺼짐)에서 GitHub(GHES) 주소도 내부 주소·http 를 받지 않아요(메타데이터 주소 포함)', async () => {
  innerHits = [];
  const app = (baseUrl) => call('POST', '/api/svc-connect/github/app', { baseUrl, appId: '1', privateKey: 'x', webhookSecret: 'w'.repeat(20) }, T.me);
  const manifest = (baseUrl) => call('POST', '/api/svc-connect/github/manifest', { baseUrl, name: 'bot' }, T.me);
  assert.match((await app(`http://127.0.0.1:${innerPort}`)).error.message, /https/);
  assert.match((await manifest(`http://localhost:${innerPort}`)).error.message, /https/);
  for (const u of [`https://127.0.0.1:${innerPort}`, 'https://169.254.169.254', 'https://[fd00::1]', 'https://[::ffff:169.254.169.254]', 'https://localhost']) {
    for (const f of [app, manifest]) {
      const r = await f(u);
      assert.equal(r.status, 400, u);
      assert.equal(r.error.code, 'svc_url_blocked', u);
    }
  }
  assert.equal(innerHits.length, 0, '내부 서비스에 한 번도 닿지 않음');
});
