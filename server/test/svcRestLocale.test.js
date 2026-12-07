// 서비스 봇 연결 경로의 요청 언어 시험: 헤더가 없으면 예전 한국어, Content-Language: en 이면 영어.
//   GitLab·Jira 주소 거절(키가 붙은 오류), Slack 워크스페이스 확인 글, 서버 공개 주소 까닭(GET·확인 POST).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createGitlabProvider } from '../src/connectors/gitlab.js';
import { createJiraProvider } from '../src/connectors/jira.js';
import { createSlackProvider } from '../src/connectors/slack.js';
import { createFakeSlack } from './support/fakeSlack.js';
import { createI18n } from '../src/i18n/index.mjs';
import { appClient } from './support/client.js';

let srv, call, dir, sl, token, lang, noUrl, noUrlCall, noUrlToken;
const start = async (extra) => {
  const s = createRoomServer({ dbPath: join(dir, `${Math.random()}.db`), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off', svcTickMs: 3600e3, ...extra });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${s.server.address().port}`;
  const c = appClient(async (method, path, body, tok) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(lang ? { 'Content-Language': lang } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  });
  await c('POST', '/api/signup', { email: 'me@example.com', name: '나', password: 'password-me-1' });
  return { s, c, tok: (await c('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token };
};
const as = async (header, fn) => { lang = header; try { return await fn(); } finally { lang = undefined; } };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-rest-loc-'));
  sl = createFakeSlack({ publicBase: 'https://ohabout.example.com', now: () => Date.now() });
  const slUrl = await sl.listen();
  const r = await start({ publicUrl: 'https://ohabout.example.com', svcProviders: [createGitlabProvider({ outGapMs: 0, recheckMs: [] }), createJiraProvider({ outGapMs: 0 }), createSlackProvider({ apiUrl: `${slUrl}/api`, authorizeUrl: `${slUrl}/oauth/v2/authorize`, outGapMs: 0 })] });
  srv = r.s; call = r.c; token = r.tok;
  const n = await start({ svcProviders: [createGitlabProvider({ outGapMs: 0, recheckMs: [] })] });
  noUrl = n.s; noUrlCall = n.c; noUrlToken = n.tok;
});
after(async () => { await srv.close(); await noUrl.close(); await sl.close(); rmSync(dir, { recursive: true, force: true }); });

test('GitLab·Jira 주소 거절: 키가 붙은 오류를 요청의 언어로(한국어는 예전 글 그대로)', async () => {
  const gl = (url) => call('POST', '/api/svc-connect/gitlab', { baseUrl: url, token: 'glpat-aaaaaaaaaaaaaaaaaaaa' }, token);
  const jr = (site) => call('POST', '/api/svc-connect/jira', { site, flavor: 'dc', token: 'NjM4dc-personal-access-token-02' }, token);
  assert.equal((await gl('http://example.com')).error.message, 'GitLab 주소는 https 로 시작해야 해요.');
  const en = (await as('en', () => gl('http://example.com'))).error;
  assert.equal(en.code, 'bad_gitlab_url');
  assert.equal(en.message, 'The GitLab address must start with https.');
  assert.equal((await jr('http://example.com')).error.message, 'Jira 주소는 https 로 시작해야 해요.');
  assert.equal((await as('en', () => jr('http://example.com'))).error.message, 'The Jira address must start with https.');
  // 막힌 주소(svc_url_blocked)도 같음
  assert.equal((await gl('https://10.0.0.8')).error.message, '내부 주소(사설·루프백·링크 로컬 등)로 가는 주소는 쓸 수 없어요.');
  const blocked = (await as('en', () => gl('https://10.0.0.8'))).error;
  assert.equal(blocked.code, 'svc_url_blocked');
  assert.ok(blocked.message.startsWith('Addresses that point to an internal network') && !/[가-힣]/.test(blocked.message));
});

test('Slack 워크스페이스 확인 글(message)과 구성 토큰 거절', async () => {
  const ok = await call('POST', '/api/svc-connect/slack', { token: sl.configToken('U0KIM') }, token);
  assert.equal(ok.message, 'Acme Slack 워크스페이스로 확인했어요');
  const en = await as('en', () => call('POST', '/api/svc-connect/slack', { token: sl.configToken('U0KIM') }, token));
  assert.equal(en.message, 'Confirmed with the Acme Slack workspace');
});

test('서버 공개 주소: GET 과 확인 POST 의 problem 이 요청의 언어를 따름', async () => {
  const get = async (header) => (await as(header, () => noUrlCall('GET', '/api/svc-connect', null, noUrlToken))).server;
  assert.equal((await get(undefined)).problem, 'PUBLIC_URL 이 비어 있어요.');
  const en = await get('en');
  assert.equal(en.problem, 'PUBLIC_URL is empty.');
  assert.equal(en.problemCode, 'empty');
  assert.equal(en.problemStatus, null);
  const check = await as('en', () => noUrlCall('POST', '/api/svc-connect/server/check', {}, noUrlToken));
  assert.equal(check.server.problem, 'PUBLIC_URL is empty.');
});

test('svc_bot_not_allowed: 주인 이름이 비면 한국어 "주인", 영어 "the owner"', () => {
  assert.equal(createI18n('ko').t('errors.svc_bot_not_allowed', { name: '지킴이', owner: '' }), '‘지킴이’는 주인님만 부를 수 있어요.');
  assert.equal(createI18n('en').t('errors.svc_bot_not_allowed', { name: 'Guard', owner: '' }), "Only the owner can call 'Guard'.");
});
