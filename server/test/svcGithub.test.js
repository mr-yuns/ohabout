// 서비스 봇 v2 PR 9(서비스 봇 설계안 9절): GitHub 앱 연결(server/src/connectors/github.js + hookPresets/github.mjs).
// 가짜 GitHub(test/support/fakeGithub.js, GHES 모양 /api/v3)를 띄워 진짜 길을 그대로 지나가요:
//   앱 만들기(매니페스트·손 입력·개인 키·웹훅 비밀값 바꾸기) · 설치·계정 잇기(조직 승인 대기 → 승인) · 봇마다 저장소 고르기
//   · 받기(서명·중복·형식) · 부르기(멘션·라벨, 코드 블록 무시, 👀) · 우리 앱 글 무시 · 목록 밖 사람(공개 안내 답 + 주인 확인)
//   · 설치 토큰(JWT RS256, 저장소·권한 좁힘, 끝나기 전까지 다시 씀) · 원본 답(리뷰 스레드 답글, 429 재시도) · "기다려요" 답 고쳐 쓰기
//   · 이벤트 규칙(묶음·저장소·브랜치·초안·봇 브랜치·내 행동·공개 저장소·나에게 온 리뷰 요청) · PR 상태(기다리는 까닭)·병합 충돌 한 번만 · 평문이 디스크에 없음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { appJwt, createGithubProvider, ghBase } from '../src/connectors/github.js';
import { cleanGhRule, ghCalls, ghClassify, ghMentions, ghRuleSkip } from '../src/hookPresets/github.mjs';
import { inboxContext } from '../src/svcSeal.js';
import { createFakeGithub, ghPayload as P } from './support/fakeGithub.js';
import { WebSocket } from 'ws';
import { appClient, openSocket } from './support/client.js';
import { createBrowser } from './support/browser.js';
import { decryptText, openKey } from './support/e2ee.mjs';

const DEVICE = 'mac-a';
const PUBLIC = 'https://ohabout.example.com';
let srv, base, call, raw, dir, room, now, gh, ghUrl, provider;
const T = {};
const ID = {};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-github-'));
  now = Date.now();
  gh = createFakeGithub({ now: () => now, publicBase: PUBLIC });
  ghUrl = await gh.listen();
  provider = createGithubProvider({ outGapMs: 0, recheckMs: [], waitAfterMs: 60e3, allowLocal: true });
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'all',
    publicUrl: PUBLIC, svcProviders: [provider], clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  gh.st.realBase = base;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  await call('POST', `/api/admin/users/${pending.id}`, { status: 'active' }, T.me);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '깃허브 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  ID.bot = (await call('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: DEVICE }, T.me)).bot.id;
  await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me);
  ID.peerBot = (await call('POST', '/api/svc-bots', { name: '동료 봇', handle: 'peer-bot', hostDevice: 'mac-p' }, T.peer)).bot.id;
});
after(async () => {
  provider.close();
  await srv.close();
  await gh.close();
  rmSync(dir, { recursive: true, force: true });
});

/** 브라우저처럼 리다이렉트를 따라가고 쿠키를 기억해요(공개 주소는 시험 서버로, 시작 쪽 화면에서는 [계속]을 눌러요). 마지막 응답의 { status, text, url } */
const browser = createBrowser([[() => PUBLIC, () => base]]);
const browse = (url, init = {}, o) => browser.browse(url, init, o);
const unhtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function openPayload(item, token = T.me) {
  const me = call.vault(token);
  const p = item.sealedPayload.split('.');
  const key = openKey(p.slice(2, 6).join('.'), me.privateKey, inboxContext(me.userId, item.botId, item.id, Number(p[1])));
  return JSON.parse(decryptText(key, p.slice(6).join('.'), { roomId: me.userId, kind: 'svc.inbox', keyVersion: item.botId }));
}
const claim = (device = DEVICE, token = T.me) => call('POST', '/api/svc-bots/inbox/claim', { device, max: 4 }, token);
async function drain(device = DEVICE, token = T.me) {
  const out = [];
  for (let n = 0; n < 50; n++) {
    const { items } = await claim(device, token);
    if (!items.length) return out;
    for (const i of items) { out.push(i); await call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device, result: 'done' }, token); }
  }
  return out;
}
const audits = (bot = ID.bot) => srv.db.prepare('SELECT action, source, detail FROM svc_bot_audit WHERE bot_id = ? ORDER BY id').all(bot);
function onDisk(marker) {
  srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return readdirSync(dir).filter((f) => f.startsWith('rooms.db')).some((f) => readFileSync(join(dir, f)).includes(Buffer.from(marker)));
}
const deliver = async (event, payload, opts) => { const r = await gh.deliver(event, payload, opts); await provider.idle(); return r; };
const kim = P.user(101, 'kim');
const octo = P.user(202, 'octocat');
const lee = P.user(303, 'lee');
const appSender = () => P.user(99000, `${gh.st.app.slug}[bot]`, 'Bot');
const INST = () => ID.inst;

// ---------- 순수 함수

test('부르기 읽기: @슬러그 핸들, 코드 블록·인용·줄 코드는 무시, 핸들 대소문자 무시, 같은 봇은 한 번, [bot] 꼴도 받음', () => {
  const text = 'hi @ohabout-x CI-Guard 이 실패 봐 줘\n```\n@ohabout-x other 코드\n```\n> @ohabout-x quoted 인용\n`@ohabout-x inline`\n@ohabout-x[bot] ci-guard 또\nmail a@ohabout-x nope @ohabout-x rev 이것도';
  assert.deepEqual(ghMentions(text, 'ohabout-x'), [{ handle: 'ci-guard', ask: '이 실패 봐 줘' }, { handle: 'rev', ask: '이것도' }]);
  assert.deepEqual(ghMentions('@ohabout-xyz ci-guard 다른 앱', 'ohabout-x'), []);
  const labeled = ghCalls('issues', { action: 'labeled', label: { name: 'ohabout:CI-Guard' } }, 'ohabout-x');
  assert.deepEqual(labeled, [{ handle: 'ci-guard', how: 'label', ask: '' }]);
  assert.deepEqual(ghCalls('issue_comment', { action: 'edited', comment: { body: '@ohabout-x ci-guard' } }, 'ohabout-x'), [], '고친 댓글은 부르기가 아님');
});

test('이벤트 이름표(4.2): 웹훅 → ohabout 이벤트·묶음, CI 는 check_suite, 작업 흐름 끝은 workflow_run', () => {
  const pr = ghClassify('pull_request', P.pr({ sender: kim, installation: 1, action: 'closed', merged: true }));
  assert.equal(pr.event, 'pr.merged');
  assert.equal(pr.group, 'merged');
  assert.equal(ghClassify('check_suite', P.checkSuite({ sender: kim, installation: 1 })).event, 'ci.failed');
  assert.equal(ghClassify('check_suite', P.checkSuite({ sender: kim, installation: 1, conclusion: 'success' })).event, 'ci.passed');
  assert.equal(ghClassify('workflow_run', { action: 'completed', repository: P.repo(), workflow_run: { name: '빌드', conclusion: 'failure', pull_requests: [] } }).event, 'workflow.completed');
  assert.equal(ghClassify('pull_request_review', { action: 'submitted', repository: P.repo(), pull_request: { number: 3 }, review: { state: 'APPROVED' } }).event, 'review.approved');
  assert.equal(ghClassify('secret_scanning_alert', { action: 'created', repository: P.repo(), alert: { number: 2, secret_type: 'aws' } }).securityKind, 'secret');
  assert.equal(ghClassify('deployment_status', { repository: P.repo(), deployment_status: { state: 'failure', environment: 'prod' }, deployment: {} }).event, 'deploy.failed');
  assert.equal(ghClassify('pull_request', { action: 'edited', repository: P.repo(), pull_request: { number: 1 } }), null);
  assert.equal(ghClassify('issues', { action: 'opened', repository: { full_name: '../evil' }, issue: { number: 1 } }), null, '저장소 이름 모양 확인');
});

test('규칙 모양(cleanGhRule)과 거르기(ghRuleSkip): 내 행동은 보고 이벤트·내가 연 PR 규칙만, 공개 저장소는 부를 수 있는 사람 글만', () => {
  assert.throws(() => cleanGhRule({ groups: [] }), /하나 이상/);
  assert.throws(() => cleanGhRule({ groups: ['nope'] }), /이벤트 묶음/);
  assert.throws(() => cleanGhRule({ groups: ['new'], repos: ['bad'] }), /저장소/);
  assert.throws(() => cleanGhRule({ groups: ['new'], extra: 1 }), /모르는 칸/);
  const r = cleanGhRule({ groups: ['new', 'ci_failed'], branches: ['main', 'release/*'] });
  assert.equal(r.skipOwn, true);
  assert.equal(r.excludeDrafts, true);
  assert.equal(r.anyone, false);
  const ev = (o) => ({ repo: 'owner/api', private: true, group: 'new', event: 'pr.opened', baseBranch: 'main', branch: 'feat/a', sender: { id: '101', login: 'kim' }, author: { id: '101' }, ...o });
  assert.equal(ghRuleSkip(r, ev(), { own: true, ownerIds: ['101'] }), 'own_action');
  assert.equal(ghRuleSkip(r, ev({ group: 'ci_failed', event: 'ci.failed', branch: 'main' }), { own: true, ownerIds: ['101'] }), '', 'CI 결과는 내가 일으켜도 깨움');
  assert.equal(ghRuleSkip({ ...r, mine: true }, ev(), { own: true, ownerIds: ['101'] }), '', '내가 연 PR 규칙은 깨움');
  assert.equal(ghRuleSkip({ ...r, mine: true }, ev({ author: { id: '303' }, sender: { id: '303' } }), { ownerIds: ['101'] }), 'not_mine');
  assert.equal(ghRuleSkip({ ...r, skipOwn: false }, ev(), { own: true }), '');
  assert.equal(ghRuleSkip(r, ev({ baseBranch: 'dev' }), {}), 'branch');
  assert.equal(ghRuleSkip(r, ev({ baseBranch: 'release/1.2' }), {}), '');
  assert.equal(ghRuleSkip(r, ev({ draft: true }), {}), 'draft');
  assert.equal(ghRuleSkip(r, ev({ branch: 'ohabout/sb12-fix' }), {}), 'bot_branch');
  assert.equal(ghRuleSkip(r, ev({ private: false, sender: { id: '202' } }), { canAsk: false }), 'public_unknown');
  assert.equal(ghRuleSkip({ ...r, anyone: true }, ev({ private: false, sender: { id: '202' } }), { canAsk: false }), '');
  assert.equal(ghRuleSkip(r, ev({ private: false, sender: { id: '202' } }), { canAsk: true }), '');
  const rv = cleanGhRule({ groups: ['review_requested'], reviewMine: true });
  assert.equal(ghRuleSkip(rv, ev({ group: 'review_requested', event: 'pr.review_requested', reviewer: { id: '202' } }), { ownerIds: ['101'] }), 'not_me');
  assert.equal(ghRuleSkip(rv, ev({ group: 'review_requested', event: 'pr.review_requested', reviewer: { id: '101' }, sender: { id: '303' } }), { ownerIds: ['101'] }), '');
});

test('앱 JWT(RS256)·주소: 공개 열쇠로 확인되고 9분 안, github.com 은 api.github.com, GHES 는 /api/v3, http 는 이 컴퓨터만', () => {
  const t = Date.now();
  const jwt = appJwt('123', gh.privateKey, t);
  const [h, p, s] = jwt.split('.');
  assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), gh.publicKey, Buffer.from(s, 'base64url')));
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.iss, '123');
  assert.ok(claims.exp - claims.iat <= 600);
  assert.equal(JSON.parse(Buffer.from(h, 'base64url')).alg, 'RS256');
  assert.deepEqual(ghBase(''), { web: 'https://github.com', api: 'https://api.github.com' });
  assert.deepEqual(ghBase('https://ghe.example.com/'), { web: 'https://ghe.example.com', api: 'https://ghe.example.com/api/v3' });
  assert.throws(() => ghBase('http://ghe.example.com'), /https/);
  assert.equal(ghBase('http://127.0.0.1:9', { allowLocal: true }).api, 'http://127.0.0.1:9/api/v3');
  assert.throws(() => ghBase('http://127.0.0.1:9'), /https/, '운영(allowLocal 끔)은 이 컴퓨터의 http 주소도 받지 않음');
});

// ---------- 앱 만들기(관리자)

test('앱 손 입력: 관리자만, 앱 번호와 개인 키가 맞지 않으면 저장하지 않아요', async () => {
  gh.makeApp({ slug: 'ohabout-manual' });
  const peerTry = await call('POST', '/api/svc-connect/github/app', { appId: String(gh.st.app.id), privateKey: gh.privateKey, webhookSecret: 'x'.repeat(20), baseUrl: ghUrl }, T.peer);
  assert.equal(peerTry.status, 403, JSON.stringify(peerTry.error));
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
  const bad = await call('POST', '/api/svc-connect/github/app', { appId: String(gh.st.app.id), privateKey: other, webhookSecret: 'x'.repeat(20), baseUrl: ghUrl }, T.me);
  assert.equal(bad.status, 400);
  assert.equal(bad.error.code, 'gh_app_check_failed');
  assert.equal((await call('POST', '/api/svc-connect/github/app', { appId: 'abc', privateKey: gh.privateKey, webhookSecret: 'x'.repeat(20), baseUrl: ghUrl }, T.me)).status, 400);
  assert.equal((await call('POST', '/api/svc-connect/github/app', { appId: '1', privateKey: 'nope', webhookSecret: 'x'.repeat(20), baseUrl: ghUrl }, T.me)).error.code, 'bad_private_key');
  assert.equal((await call('GET', '/api/svc-connect/github', null, T.me)).app, null, '아무것도 저장되지 않음');
});

test('앱 만들기(매니페스트): 관리자 → 서버 쪽이 GitHub 로 폼을 보내고 → 돌아오면 앱 번호·개인 키·웹훅 비밀값을 서버 보관 열쇠로 잠가 둬요', async () => {
  assert.equal((await call('POST', '/api/svc-connect/github/manifest', { name: 'ohabout · acme', baseUrl: ghUrl }, T.peer)).status, 403);
  const r = await call('POST', '/api/svc-connect/github/manifest', { name: 'ohabout · acme', baseUrl: ghUrl }, T.me);
  assert.equal(r.status, 200);
  assert.equal(r.manifest.hook_attributes.url, `${PUBLIC}/hooks/github-app`);
  assert.deepEqual(r.manifest.callback_urls, [`${PUBLIC}/o/github/callback`]);
  assert.equal(r.manifest.request_oauth_on_install, true);
  assert.equal(r.manifest.default_permissions.contents, undefined, 'Contents 권한은 청하지 않음');
  assert.equal(r.manifest.default_permissions.issues, 'write');
  const pg = await browse(r.url);
  assert.equal(pg.status, 200);
  assert.match(pg.headers.get('content-security-policy'), /script-src 'sha256-/);
  const action = unhtml(/action="([^"]+)"/.exec(pg.text)[1]);
  const manifest = unhtml(/name="manifest" value="([^"]+)"/.exec(pg.text)[1]);
  assert.ok(action.startsWith(`${ghUrl}/settings/apps/new?state=`));
  const back = await browse(action, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ manifest }).toString() });
  assert.equal(back.status, 200);
  assert.match(back.text, /GitHub 앱을 만들었어요/);
  const info = await call('GET', '/api/svc-connect/github', null, T.me);
  assert.equal(info.app.slug, 'ohabout-acme');
  assert.equal(info.app.appId, String(gh.st.app.id));
  assert.equal(info.app.hasOauth, true);
  assert.equal((await call('GET', '/api/svc-connect/github', null, T.peer)).app.appId, undefined, '관리자가 아니면 앱 번호 등은 안 보임');
  assert.equal(onDisk('PRIVATE KEY'), false, '개인 키 평문이 디스크에 없음');
  assert.equal(onDisk(gh.st.app.webhookSecret), false);
  assert.equal((await browse(r.url)).status, 404, 'state 는 한 번만');
  // 같은 state 로 다시 돌아와도 받지 않음
  assert.match((await browse(`${base}/o/github/created?code=x&state=${new URL(action).searchParams.get('state')}`)).text, /링크가 지났어요/);
  ID.conn = info.app.id;
  const how = (await call('GET', '/api/svc-connect', null, T.me)).serverConnections.find((c) => c.provider === 'github');
  assert.equal(how.extAccount, 'ohabout-acme');
});

test('개인 키 바꾸기·웹훅 비밀값 바꾸기: 키는 앱 번호로 확인, 비밀값은 서버가 만들어 GitHub 에 넣고 옛 값은 10분 더 받아요', async () => {
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
  assert.equal((await call('POST', '/api/svc-connect/github/app/key', { privateKey: other }, T.me)).status, 400);
  assert.equal((await call('POST', '/api/svc-connect/github/app/key', { privateKey: gh.privateKey }, T.me)).status, 200);
  const old = gh.st.app.webhookSecret;
  assert.equal((await call('POST', '/api/svc-connect/github/app/webhook-secret', {}, T.me)).status, 200);
  assert.notEqual(gh.st.app.webhookSecret, old);
  assert.equal((await deliver('ping', { zen: 'a' }, { secret: old })).status, 202, '옛 값도 10분은 받음');
  assert.equal((await deliver('ping', { zen: 'b' })).status, 202);
  now += 11 * 60e3;
  assert.equal((await deliver('ping', { zen: 'c' }, { secret: old })).status, 401);
});

// ---------- 설치·계정 잇기

test('설치(사람마다): 설치 화면 → 돌아오면 GitHub 로그인으로 계정을 잇고 내가 닿는 설치·저장소만 가져와요', async () => {
  gh.st.installAs = 101;
  const r = await call('POST', '/api/svc-connect/github/install', { botId: ID.bot }, T.me);
  assert.ok(r.url.startsWith(`${PUBLIC}/o/github/start/`), '앱이 여는 첫 주소는 이 서버의 시작 쪽(보안 검토 2번)');
  const done = await browse(r.url);
  const startShown = browser.pages.find((pg) => pg.url.includes('/o/github/start/'));
  assert.match(startShown.text, /나주인 \(m\*\*\*@example\.com\)/, '어느 Oh! About 계정에 잇는지 보여 줘요');
  assert.ok(startShown.text.includes(`${ghUrl}/apps/ohabout-acme/installations/new?state=`), '[계속]은 GitHub 설치 화면');
  assert.match(done.text, /GitHub를 연결했어요/);
  const info = await call('GET', '/api/svc-connect/github', null, T.me);
  assert.equal(info.installs.length, 1);
  assert.equal(info.installs[0].account, 'owner');
  assert.deepEqual(info.installs[0].repos.map((x) => x.name), ['owner/api', 'owner/web']);
  assert.deepEqual(info.linked, [{ extId: '101', label: '@kim' }]);
  ID.inst = info.installs[0].installationId;
  assert.equal((await call('GET', '/api/svc-connect/github', null, T.peer)).installs.length, 0, '남의 설치는 안 보임');
  const ids = (await call('GET', '/api/svc-connect', null, T.me)).identities;
  assert.equal(ids.find((i) => i.provider === 'github').how, 'oauth');
  assert.match((await browse(r.url.replace(ghUrl, ghUrl))).text, /링크가 지났어요|GitHub/, 'state 한 번 쓰기');
});

test('조직 소유자 승인 대기: 요청으로 끝나면 상태 칩이 관리자 승인 대기, 승인(installation.created + requester)되면 그 사람에게 이어요', async () => {
  gh.st.installAs = 303;
  gh.st.installRequest = true;
  const r = await call('POST', '/api/svc-connect/github/install', { botId: ID.peerBot }, T.peer);
  assert.match((await browse(r.url)).text, /승인을 기다려요/);
  const info = await call('GET', '/api/svc-connect/github', null, T.peer);
  assert.equal(info.pending, 1);
  assert.deepEqual(info.linked.map((l) => l.label), ['@lee']);
  const ghc = (await call('GET', '/api/svc-connect', null, T.peer)).providers;
  assert.ok(ghc.some((p) => p.id === 'github'));
  const on = await call('PUT', `/api/svc-bots/${ID.peerBot}/connectors/github`, { connectionId: ID.conn }, T.peer);
  assert.equal(on.status, 200);
  assert.equal(on.connector.status, 'admin');
  // 조직 소유자가 승인: GitHub 가 installation.created 를 보내요
  const iid = gh.addInstall({ account: { login: 'team', type: 'Organization', id: 9002 }, repos: [{ full_name: 'team/app', private: true }], users: [303] });
  await deliver('installation', { action: 'created', installation: { id: iid, account: { login: 'team', type: 'Organization', id: 9002 }, repository_selection: 'selected' }, repositories: [{ full_name: 'team/app', private: true }], requester: lee, sender: P.user(77, 'org-owner') });
  const after = await call('GET', '/api/svc-connect/github', null, T.peer);
  assert.equal(after.pending, 0);
  assert.deepEqual(after.installs.map((i) => i.account), ['team']);
  const k = (await call('PUT', `/api/svc-bots/${ID.peerBot}/connectors/github`, { connectionId: ID.conn, scopes: ['team/app'] }, T.peer)).connector;
  assert.equal(k.status, 'ok');
  assert.deepEqual(k.how, ['@ohabout-acme peer-bot 할 말', '라벨 ohabout:peer-bot']);
});

test('봇마다 저장소 고르기: 내가 확인한 설치의 저장소만, 남의 설치 저장소는 400', async () => {
  const bad = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/github`, { connectionId: ID.conn, scopes: ['team/app'] }, T.me);
  assert.equal(bad.status, 400);
  assert.equal(bad.error.code, 'gh_repo_not_installed');
  const ok = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/github`, { connectionId: ID.conn, scopes: ['owner/api', 'owner/web'] }, T.me);
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  assert.equal(ok.connector.status, 'ok');
  const g = await call('GET', `/api/svc-bots/${ID.bot}/github`, null, T.me);
  assert.deepEqual(g.repos.map((x) => x.name), ['owner/api', 'owner/web']);
  assert.equal(g.linked, true);
});

// ---------- 받기

test('받기: 서명이 없거나 틀리면 401, 같은 전달 번호·같은 본문은 24시간 한 번, JSON 이 아니면 415', async () => {
  const body = P.comment({ sender: kim, installation: INST(), body: '그냥 댓글', commentId: 6001 });
  assert.equal((await deliver('issue_comment', body, { sign: false })).status, 401);
  assert.equal((await deliver('issue_comment', body, { secret: 'wrong-secret-123456' })).status, 401);
  const first = await deliver('issue_comment', body, { delivery: 'd-1' });
  assert.equal(first.status, 202);
  assert.equal((await deliver('issue_comment', body, { delivery: 'd-1' })).body.duplicate, true);
  assert.equal((await deliver('issue_comment', body, { delivery: 'd-2' })).body.duplicate, true, '번호만 바꿔 다시 보내도 같은 본문이면 막힘');
  const rawBody = Buffer.from('a=1');
  const res = await fetch(`${base}/hooks/github-app`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-GitHub-Event': 'ping', 'X-GitHub-Delivery': 'd-3', 'X-Hub-Signature-256': `sha256=${crypto.createHmac('sha256', gh.st.app.webhookSecret).update(rawBody).digest('hex')}` }, body: rawBody });
  assert.equal(res.status, 415);
  const list = await call('GET', '/api/svc-connect/github/deliveries', null, T.me);
  assert.ok(list.deliveries.length <= 20);
  assert.ok(list.deliveries.some((d) => d.id === 'd-1' && d.status === 202 && d.event === 'issue_comment.created'));
  assert.equal((await call('GET', '/api/svc-connect/github/deliveries', null, T.peer)).status, 403);
});

test('부르기: 주인이 이은 계정으로 @슬러그 핸들 → 대기열(주인 요청), 부른 댓글에 👀, 봉한 본문에 글·맥락·답할 곳', async () => {
  gh.st.comments.push({ id: 5001, repo: 'owner/api', number: 42, body: '앞 댓글: 로그가 이상해요', user: 'lee' });
  const before = gh.st.reactions.length;
  const r = await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 이 실패 봐 줘 MARK-CALL-1\n```\n@ohabout-acme ci-guard 코드 안\n```', commentId: 7001 }));
  assert.equal(r.status, 202);
  const [item] = await drain();
  assert.equal(item.kind, 'ext');
  assert.equal(item.source, 'github');
  assert.equal(item.askerId, ID.me);
  assert.equal(item.ext.thread, 'github:owner/api#42');
  assert.equal(item.ext.label, 'owner/api#42');
  assert.equal(item.ext.l10n, undefined, '낱말 없는 이름표(#번호)는 다시 그릴 재료가 없어요');
  const p = openPayload(item);
  assert.match(p.text, /MARK-CALL-1/);
  assert.equal(p.kind, 'call');
  assert.ok(p.context.some((c) => /로그가 이상해요/.test(c.text)), '앞 댓글이 맥락으로');
  assert.equal(gh.st.reactions.length, before + 1);
  assert.deepEqual(gh.st.reactions.at(-1), { path: 'owner/api/issues/comments/7001', content: 'eyes' });
  assert.equal(onDisk('MARK-CALL-1'), false, '평문 본문이 디스크에 없음');
  assert.ok(audits().some((a) => a.action === 'ext_event' && a.detail === 'queued:call'));
});

test('라벨 ohabout:<핸들> 로 부르기, 우리 앱이 쓴 글(고리 막기 1)은 무시해요', async () => {
  await deliver('issues', { action: 'labeled', installation: { id: INST() }, repository: P.repo(), sender: kim, label: { name: 'ohabout:ci-guard' }, issue: { number: 50, title: '느림', html_url: 'https://github.com/owner/api/issues/50', user: kim } });
  const items = await drain();
  assert.equal(items.length, 1);
  assert.match(openPayload(items[0]).text, /라벨 ohabout:ci-guard/);
  const r = await deliver('issue_comment', P.comment({ sender: appSender(), installation: INST(), body: '@ohabout-acme ci-guard 다시', commentId: 7100 }));
  assert.equal(r.status, 202);
  assert.equal((await drain()).length, 0, '우리 앱 글은 트리거가 아님');
  const viaApp = await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 앱 통해', commentId: 7101, viaApp: gh.st.app.id }));
  assert.equal(viaApp.status, 202);
  assert.equal((await drain()).length, 0, 'performed_via_github_app 이 우리 앱이면 무시');
});

test('목록 밖 사람이 부르면: 대기열에 안 들어가고 같은 PR 에 공개 안내 답 + 주인 확인 필요', async () => {
  const before = gh.st.comments.length;
  await deliver('issue_comment', P.comment({ sender: octo, installation: INST(), body: '@ohabout-acme ci-guard 해 줘', commentId: 7200 }));
  assert.equal((await drain()).length, 0);
  const asks = (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks;
  assert.equal(asks.at(-1).extUser.login, 'octocat');
  assert.equal(asks.at(-1).provider, 'github');
  const guideComment = gh.st.comments[before];
  assert.match(guideComment.body, /나주인님만 부를 수 있어요/);
  assert.equal(guideComment.user, 'ohabout-acme[bot]');
  // [이번만 실행] → 안전 모드로 대기열
  const once = await call('POST', `/api/svc-bots/ext-asks/${asks.at(-1).id}`, { action: 'once' }, T.me);
  assert.equal(once.status, 200);
  const [item] = await drain();
  assert.equal(item.cap, 'safe');
});

test('원본 답: 그 저장소·쓰기로 좁힌 설치 토큰으로 같은 PR 에 댓글(Oh! About에서 열기), 토큰은 다시 쓰고, 429 면 기다렸다 다시', async () => {
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 요약해 줘', commentId: 7300 }));
  const [item] = await drain();
  const reqs = gh.st.tokenRequests.length;
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '원인은 시험 시간 초과예요. MARK-REPLY' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  const posted = gh.st.comments.at(-1);
  assert.match(posted.body, /MARK-REPLY/);
  assert.match(posted.body, new RegExp(`Oh! About에서 열기: ${PUBLIC}/o/svc-run/${item.runId}`));
  assert.equal(posted.repo, 'owner/api');
  assert.equal(posted.number, 42);
  assert.ok(gh.st.tokenRequests.length >= reqs);
  const tr = gh.st.tokenRequests.find((t) => t.permissions?.issues === 'write' && t.repositories?.[0] === 'api');
  assert.deepEqual(tr.repositories, ['api'], '그 저장소로 좁힘');
  assert.deepEqual(tr.permissions, { issues: 'write', pull_requests: 'write' });
  // 같은 저장소 쓰기는 토큰을 다시 써요
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 하나 더', commentId: 7301, number: 43 }));
  const [item2] = await drain();
  const before = gh.st.tokenRequests.length;
  gh.st.failNext.push({ match: /^POST \/api\/v3\/repos\/owner\/api\/issues\/43\/comments$/, status: 403, headers: { 'Retry-After': '0' } });
  const r2 = await call('POST', `/api/svc-bots/runs/${item2.runId}/reply`, { body: '두 번째 답' }, T.me);
  assert.equal(r2.status, 200, JSON.stringify(r2.error));
  assert.equal(gh.st.tokenRequests.length, before, '설치 토큰은 끝나기 전까지 다시 씀');
  assert.equal(gh.st.comments.at(-1).body.startsWith('두 번째 답'), true);
  // 서버가 쓴 글의 웹훅은 다시 트리거가 아님(고리 막기 2: 글 번호)
  const ourId = gh.st.comments.at(-1).id;
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 두 번째 답', commentId: ourId, number: 43 }));
  assert.equal((await drain()).length, 0);
  assert.equal(onDisk('MARK-REPLY'), false);
});

test('리뷰 댓글에서 부르면 같은 리뷰 스레드에 답글', async () => {
  await deliver('pull_request_review_comment', {
    action: 'created', installation: { id: INST() }, repository: P.repo(), sender: kim,
    pull_request: { number: 44, title: 'PR', html_url: 'https://github.com/owner/api/pull/44', user: kim, head: { ref: 'f' }, base: { ref: 'main' } },
    comment: { id: 8800, body: '@ohabout-acme ci-guard 이 줄 괜찮아?', html_url: 'https://github.com/owner/api/pull/44#discussion_r8800', user: kim },
  });
  const [item] = await drain();
  assert.equal(gh.st.reactions.at(-1).path, 'owner/api/pulls/comments/8800');
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '괜찮아요' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(gh.st.comments.at(-1).review, 8800);
});

test('Mac 이 꺼져 있으면 1분 뒤 "기다려요" 답 → 시작하면 고쳐 쓰고 → 결과도 같은 글에', async () => {
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 기다려 봐', commentId: 7400, number: 45 }));
  const count = gh.st.comments.length;
  now += 30e3;
  srv.svcTick(now);
  await provider.idle();
  assert.equal(gh.st.comments.length, count, '1분 전에는 아직');
  now += 31e3;
  srv.svcTick(now);
  await provider.idle();
  const wait = gh.st.comments.at(-1);
  assert.match(wait.body, /주인 Mac이 꺼져 있어 기다려요/);
  const { items: [item] } = await claim();
  srv.svcTick(now);
  await provider.idle();
  assert.match(wait.body, /실행을 시작했어요/);
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '끝났어요 MARK-WAIT' }, T.me);
  assert.equal(r.status, 200);
  assert.equal(gh.st.comments.length, count + 1, '새 글이 아니라 같은 글을 고침');
  assert.match(wait.body, /끝났어요 MARK-WAIT/);
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
});

// ---------- 이벤트 규칙

test('이벤트 규칙: 묶음·저장소, 내 행동은 깨우지 않되 CI 결과는 깨움, 초안·봇 브랜치는 빼요', async () => {
  const bad = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'github', events: { groups: [] } }, T.me);
  assert.equal(bad.status, 400);
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'github', events: { groups: ['new', 'ci_failed', 'conflict'], repos: ['owner/api'] }, replySource: true, targetRoom: room }, T.me);
  assert.equal(t.status, 200, JSON.stringify(t.error));
  ID.trig = t.trigger.id;
  assert.equal(t.trigger.events.skipOwn, true);
  await deliver('pull_request', P.pr({ sender: kim, installation: INST(), number: 60 }));
  assert.equal((await drain()).length, 0, '내가 연 PR 은 깨우지 않음');
  assert.ok(audits().some((a) => a.detail === 'filtered:own_action:pr.opened'));
  await deliver('check_suite', P.checkSuite({ sender: kim, installation: INST(), number: 60 }));
  const [ci] = await drain();
  assert.equal(ci.triggerId, ID.trig);
  assert.equal(ci.roomId, room);
  const pci = openPayload(ci);
  assert.equal(pci.event, 'ci.failed');
  assert.match(pci.rawText, /\[GitHub\] owner\/api#60 CI 실패/);
  await deliver('pull_request', P.pr({ sender: lee, installation: INST(), number: 61 }));
  assert.equal((await drain()).length, 1, '남이 연 PR(비공개 저장소)은 깨움');
  await deliver('pull_request', P.pr({ sender: lee, installation: INST(), number: 62, draft: true }));
  await deliver('pull_request', P.pr({ sender: lee, installation: INST(), number: 63, head: 'ohabout/sb7-fix' }));
  await deliver('pull_request', P.pr({ sender: lee, installation: INST(), repo: 'owner/web', priv: false, number: 64 }));
  assert.equal((await drain()).length, 0, '초안·봇 브랜치·고르지 않은 저장소');
});

test('태그 이벤트: 답할 곳 이름표에 보는 사람 언어로 다시 그릴 재료(ref.l10n)를 실어요', async () => {
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'github', events: { groups: ['push'], repos: ['owner/api'] }, targetRoom: room }, T.me);
  assert.equal(t.status, 200, JSON.stringify(t.error));
  await deliver('push', { ref: 'refs/tags/v1.2', after: 'a'.repeat(40), installation: { id: INST() }, repository: P.repo(), sender: lee, compare: 'https://github.com/owner/api/compare/v1.2' });
  const [item] = await drain();
  assert.equal(item.ext.label, 'owner/api 태그 v1.2');
  assert.deepEqual(item.ext.l10n, { key: 'hooks.extLabel.github', params: { lk: 'tag', repo: 'owner/api', tail: 'v1.2' } });
  await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, null, T.me);
});

test('이벤트 규칙 오류: 한국어 글에 사전 키를 달아 와서 요청의 언어(Content-Language)로 보여요', async () => {
  const post = async (events, locale) => {
    const res = await fetch(`${base}/api/svc-bots/${ID.bot}/triggers`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', Authorization: `Bearer ${T.me}`, ...(locale ? { 'Content-Language': locale } : {}) }, body: JSON.stringify({ kind: 'github', events }),
    });
    return { status: res.status, ...(await res.json()) };
  };
  const cases = [
    [{ groups: [] }, '이벤트 묶음을 하나 이상 골라 주세요.', 'Select at least one event group.'],
    [{ groups: ['new'], zzz: 1 }, '모르는 칸이에요: zzz', 'Unknown field: zzz'],
    [{ groups: ['new'], repos: ['nope'] }, '저장소 값이 맞지 않아요: nope', 'One of the repositories isn\'t valid: nope'],
    [{ groups: ['new'], branches: Array.from({ length: 51 }, (_, i) => `b${i}`) }, '브랜치는 50개까지 고를 수 있어요.', 'You can pick up to 50 branches.'],
    [null, null, null],
  ].slice(0, -1);
  for (const [events, ko, en] of cases) {
    const asKo = await post(events);
    const asEn = await post(events, 'en');
    assert.equal(asKo.status, 400);
    assert.equal(asKo.error.message, ko);
    assert.equal(asEn.status, 400);
    assert.equal(asEn.error.message, en);
    assert.ok(!/[가-힣]/.test(asEn.error.message.replace(/nope|zzz/g, '')), en);
  }
});

test('공개 저장소: 기본은 부를 수 있는 사람 글만, [누구 글이든]으로 넓히면 받아요. 내 행동 빼기를 끄면 내 글로도 깨요', async () => {
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'github', events: { groups: ['new'], repos: ['owner/web'] } }, T.me);
  await deliver('issues', { action: 'opened', installation: { id: INST() }, repository: P.repo('owner/web', false), sender: octo, issue: { number: 70, title: '버그', body: 'x', html_url: 'https://github.com/owner/web/issues/70', user: octo } });
  assert.equal((await drain()).length, 0);
  assert.ok(audits().some((a) => a.detail === 'filtered:public_unknown:issue.opened'));
  await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, { events: { groups: ['new'], repos: ['owner/web'], anyone: true } }, T.me);
  await deliver('issues', { action: 'opened', installation: { id: INST() }, repository: P.repo('owner/web', false), sender: octo, issue: { number: 71, title: '버그', body: 'x', html_url: 'https://github.com/owner/web/issues/71', user: octo } });
  assert.equal((await drain()).length, 1);
  await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, { events: { groups: ['new'], repos: ['owner/web'], skipOwn: false } }, T.me);
  await deliver('issues', { action: 'opened', installation: { id: INST() }, repository: P.repo('owner/web', false), sender: kim, issue: { number: 72, title: '내 이슈', body: 'x', html_url: 'https://github.com/owner/web/issues/72', user: kim } });
  assert.equal((await drain()).length, 1);
  await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, null, T.me);
});

test('리뷰 요청은 "나에게 온 것만"을 고르면 내 GitHub 계정으로 온 것만', async () => {
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'github', events: { groups: ['review_requested'], reviewMine: true } }, T.me);
  await deliver('pull_request', P.pr({ sender: lee, installation: INST(), number: 80, action: 'review_requested', reviewer: octo }));
  assert.equal((await drain()).length, 0);
  await deliver('pull_request', P.pr({ sender: lee, installation: INST(), number: 81, action: 'review_requested', reviewer: kim }));
  assert.equal((await drain()).length, 1);
  await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, null, T.me);
});

test('PR 상태(기다리는 까닭)와 병합 충돌: CI 기다림을 보여 주고, 충돌은 없음 → 있음으로 바뀔 때 한 번만', async () => {
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 90 봐 줘', commentId: 7500, number: 90 }));
  await drain();
  await deliver('pull_request', P.pr({ sender: lee, installation: INST(), number: 90, action: 'synchronize' }));
  let g = await call('GET', `/api/svc-bots/${ID.bot}/github`, null, T.me);
  assert.equal(g.waiting.find((w) => w.number === 90)?.reason, 'ci');
  gh.st.pulls.set('owner/api#90', { number: 90, title: 'PR 제목', mergeable: null, html_url: 'https://github.com/owner/api/pull/90' });
  await provider.recheckNow('owner/api', [90]);
  assert.equal((await drain()).length, 0, '아직 계산 중이면 아무것도');
  gh.st.pulls.get('owner/api#90').mergeable = true;
  await provider.recheckNow('owner/api', [90]);
  assert.equal((await drain()).length, 0);
  gh.st.pulls.get('owner/api#90').mergeable = false;
  await provider.recheckNow('owner/api', [90]);
  const items = await drain();
  assert.equal(items.length, 1);
  assert.equal(openPayload(items[0]).event, 'pr.conflict');
  await provider.recheckNow('owner/api', [90]);
  assert.equal((await drain()).length, 0, '계속 충돌이면 다시 깨우지 않음');
  g = await call('GET', `/api/svc-bots/${ID.bot}/github`, null, T.me);
  assert.equal(g.waiting.find((w) => w.number === 90)?.reason, 'conflict');
  await deliver('check_suite', P.checkSuite({ sender: lee, installation: INST(), number: 90, conclusion: 'success' }));
  await drain();
});

test('설치 바뀜: 저장소가 빠지면 봇 연결이 다시 로그인 필요, 설치를 지우면 저장소가 사라져요', async () => {
  await deliver('installation_repositories', { action: 'removed', installation: { id: INST() }, repositories_removed: [{ full_name: 'owner/web' }], repositories_added: [], sender: kim });
  const k = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((c) => c.provider === 'github');
  assert.equal(k.status, 'relogin');
  await deliver('installation_repositories', { action: 'added', installation: { id: INST() }, repositories_removed: [], repositories_added: [{ full_name: 'owner/web', private: false }], sender: kim });
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((c) => c.provider === 'github').status, 'ok');
});

test('9: 주인이 [이 설치 잊기]를 했거나 설치에서 빠지면, 봇이 고른 저장소라도 부르기·이벤트를 받지 않고 원본에도 쓰지 않아요', async () => {
  await drain();
  const [{ installationId }] = (await call('GET', '/api/svc-connect/github', null, T.me)).installs;
  // 원본 답을 기다리는 실행 하나를 만들어 둠
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 답 기다림', commentId: 9101, number: 91 }));
  const [waiting] = await drain();
  assert.equal((await call('DELETE', `/api/svc-connect/github/installs/${installationId}`, null, T.me)).status, 200);
  const sc = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((c) => c.provider === 'github');
  assert.ok(sc.scopes.includes('owner/api'), '봇의 범위는 그대로 남아 있음');
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 아직 되나', commentId: 9102, number: 92 }));
  await deliver('check_suite', P.checkSuite({ sender: kim, installation: INST(), number: 61 }));
  assert.equal((await drain()).length, 0, '고치기 전: 설치를 잊어도 비공개 저장소 이벤트가 계속 봉해져 감');
  assert.ok(audits().some((a) => a.detail === 'ignored:no_access'));
  assert.ok(audits().some((a) => a.detail === 'filtered:no_access:ci.failed'));
  const before = gh.st.comments.length;
  const r = await call('POST', `/api/svc-bots/runs/${waiting.runId}/reply`, { body: '결과' }, T.me);
  assert.equal(r.status, 502, '쓰지 않음');
  assert.equal(gh.st.comments.length, before);
  // 다시 설치를 확인하면 돌아와요
  gh.st.installAs = 101;
  const again = await call('POST', '/api/svc-connect/github/install', { botId: ID.bot }, T.me);
  assert.match((await browse(again.url)).text, /GitHub를 연결했어요/);
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 다시', commentId: 9103, number: 93 }));
  assert.equal((await drain()).length, 1);
});


test('fix-review 11: 주인이 조직에서 빠지면(기록해 둔 설치는 그대로) 이벤트마다 설치 토큰으로 GitHub 에 다시 물어 받지 않아요. 답은 잠깐 기억해요', async () => {
  await drain();
  now += 10 * 60e3; // 앞 시험에서 기억한 답이 지나게
  const perm = () => gh.st.calls.filter((c) => /\/collaborators\/kim\/permission$/.test(c.path)).length;
  gh.st.perms.set('owner/api:kim', 'none');
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 빠진 뒤', commentId: 9201, number: 94 }));
  assert.equal((await drain()).length, 0, '조직에서 빠진 주인의 비공개 저장소 이벤트는 받지 않음');
  assert.ok((await call('GET', '/api/svc-connect/github', null, T.me)).installs.some((i) => i.repos.some((r) => r.name === 'owner/api')), '기록해 둔 설치는 그대로(그래서 다시 물어야 함)');
  assert.ok(audits().filter((a) => a.detail === 'ignored:no_access').length >= 2);
  gh.st.perms.set('owner/api:kim', 'write');
  const asked = perm();
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 기억하는 동안', commentId: 9202, number: 95 }));
  assert.equal((await drain()).length, 0, '기억하는 동안은 다시 묻지 않음');
  assert.equal(perm(), asked);
  now += 6 * 60e3;
  await deliver('issue_comment', P.comment({ sender: kim, installation: INST(), body: '@ohabout-acme ci-guard 다시 들어온 뒤', commentId: 9203, number: 96 }));
  assert.equal((await drain()).length, 1, '다시 물어 닿으면 받음');
  assert.equal(perm(), asked + 1);
});
test('2: 남이 받은 GitHub 주소(state 포함)를 내 브라우저로 열어도 내 GitHub 계정이 그 사람에게 이어지지 않아요(쿠키), 시작 주소째 받으면 남의 계정 이름이 보여요', async () => {
  const ghId = () => { const r = srv.db.prepare("SELECT user_id, how FROM ext_identities WHERE provider = 'github' AND ext_id = '101'").get(); return r ? { ...r } : null; };
  assert.deepEqual(ghId(), { user_id: ID.me, how: 'oauth' });
  const peerInstalls = () => srv.db.prepare('SELECT COUNT(*) AS n FROM svc_gh_installs WHERE user_id = ?').get(ID.peer).n;
  const installsBefore = peerInstalls();
  // 공격자(이동료)가 잇기를 시작하고, 자기 브라우저의 시작 쪽에서 GitHub 주소만 꺼내 피해자(나주인)에게 보냄
  const r = await call('POST', '/api/svc-connect/github/link', {}, T.peer);
  const attacker = createBrowser([[() => PUBLIC, () => base]]);
  const shown = await attacker.browse(r.url, {}, { confirm: false });
  const go = /id="go"[^>]*href="([^"]+)"/.exec(shown.text)[1].replace(/&amp;/g, '&');
  assert.ok(go.startsWith(`${ghUrl}/login/oauth/authorize?`));
  gh.st.installAs = 101; // 이미 앱을 승인한 피해자: GitHub 이 동의 화면 없이 바로 돌려보냄
  const victim = createBrowser([[() => PUBLIC, () => base]]);
  const back = await victim.browse(go);
  assert.equal(back.status, 400, '고치기 전: 피해자의 GitHub 계정이 공격자에게 이어짐');
  assert.match(back.text, /링크가 맞지 않아요/);
  assert.deepEqual(ghId(), { user_id: ID.me, how: 'oauth' }, '잇기는 그대로');
  assert.equal(peerInstalls(), installsBefore, '피해자 토큰으로 읽은 설치가 공격자에게 가지 않음');
  // 시작 주소째 보내면: 받은 사람의 브라우저에 공격자의 ohabout 계정이 보여요
  const r2 = await call('POST', '/api/svc-connect/github/link', {}, T.peer);
  const page = await createBrowser([[() => PUBLIC, () => base]]).browse(r2.url, {}, { confirm: false });
  assert.match(page.text, /이동료 \(pe\*\*\*@example\.com\)/);
  assert.doesNotMatch(page.text, /나주인/);
});

test('2: 로그인으로 남이 이어 둔 GitHub 계정을 가져가면 원래 사람에게 알려요', async () => {
  const kim = await openSocket(WebSocket, base, T.me);
  try {
    gh.st.installAs = 101;
    const r = await call('POST', '/api/svc-connect/github/link', {}, T.peer);
    assert.match((await createBrowser([[() => PUBLIC, () => base]]).browse(r.url)).text, /GitHub를 연결했어요/);
    for (let i = 0; i < 20 && !kim.events.some((e) => e.type === 'notify' && e.kind === 'svc_identity_moved'); i++) await new Promise((res) => setTimeout(res, 20));
    const note = kim.events.find((e) => e.type === 'notify' && e.kind === 'svc_identity_moved');
    assert.ok(note, '원래 사람에게 알림');
    assert.deepEqual([note.provider, note.label], ['GitHub', '@kim']);
    // 되돌리기: 나주인이 다시 이음
    const back = await call('POST', '/api/svc-connect/github/link', {}, T.me);
    assert.match((await browse(back.url)).text, /GitHub를 연결했어요/);
  } finally { kim.close(); }
});

test('GitHub: 쿠키 없는 콜백 뒤에도 시작한 브라우저에서 연결을 마칠 수 있어요', async () => {
  const { url } = await call('POST', '/api/svc-connect/github/link', {}, T.me);
  const browser = createBrowser([[() => PUBLIC, () => base]]);
  assert.equal((await browser.browse(url, {}, { confirm: false })).status, 200);
  const state = new URL(url).pathname.split('/').at(-1);
  const declined = await fetch(`${base}/o/github/callback?state=${state}`);
  assert.equal(declined.status, 400);
  gh.st.installAs = 101;
  assert.match((await browser.browse(url)).text, /GitHub를 연결했어요/);
});

test('언어: 시작할 때 적은 앱의 언어(en)로 시작·끝 화면과 매니페스트 쪽이 나오고, 줄에 언어가 없으면 한국어, how 목록도 요청의 언어', async () => {
  const withLang = async (method, path, body, token, lang) => (await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', 'Content-Language': lang, Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })).json();
  const rowOf = (url) => srv.db.prepare('SELECT * FROM svc_gh_states WHERE state = ?').get(new URL(url).pathname.split('/').at(-1));
  const noStyle = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '');
  // 계정 잇기: 시작 쪽 → 끝 쪽(성공)
  const en = await withLang('POST', '/api/svc-connect/github/link', {}, T.me, 'en');
  assert.equal(JSON.parse(rowOf(en.url).data).lang, 'en', '시작할 때 줄의 data JSON 에 앱의 언어를 적어요');
  const b = createBrowser([[() => PUBLIC, () => base]]);
  const shown = await b.browse(en.url, {}, { confirm: false });
  assert.match(shown.text, /<html lang="en">/);
  assert.match(shown.text, /Connect your GitHub account/);
  assert.match(shown.text, /Oh! About account:/);
  assert.doesNotMatch(noStyle(shown.text).replace('나주인', ''), /[가-힣]/);
  gh.st.installAs = 101;
  const done = await b.browse(en.url);
  assert.match(done.text, /GitHub connected/);
  assert.match(done.text, /Your account @kim is connected and \d+ installations? (was|were) imported/);
  assert.doesNotMatch(noStyle(done.text), /[가-힣]/);
  // 끝 쪽 오류(쿠키가 다른 브라우저)도 영어
  const en2 = await withLang('POST', '/api/svc-connect/github/link', {}, T.me, 'en');
  await createBrowser([[() => PUBLIC, () => base]]).browse(en2.url, {}, { confirm: false });
  assert.match(await (await fetch(`${base}/o/github/callback?code=x&state=${new URL(en2.url).pathname.split('/').at(-1)}`)).text(), /This link doesn&#39;t match/);
  // 로그인이 끝나지 않은 채 돌아옴(코드 없음) → 영어 안내
  const en3 = await withLang('POST', '/api/svc-connect/github/link', {}, T.me, 'en');
  const b3 = createBrowser([[() => PUBLIC, () => base]]);
  await b3.browse(en3.url, {}, { confirm: false });
  const back = await b3.browse(`${base}/o/github/callback?state=${new URL(en3.url).pathname.split('/').at(-1)}`);
  assert.equal(back.status, 400);
  assert.match(back.text, /GitHub sign-in wasn&#39;t finished/);
  // 매니페스트(앱 만들기) 쪽: 폼 쪽 문장과 문서 언어, 돌아오는 쪽 오류
  const man = await withLang('POST', '/api/svc-connect/github/manifest', { name: 'ohabout · lang', baseUrl: ghUrl }, T.me, 'en');
  assert.equal(JSON.parse(rowOf(man.url).data).lang, 'en');
  const form = await browse(man.url);
  assert.match(form.text, /<html lang="en">/);
  assert.match(form.text, /<title>Create a GitHub app<\/title>/);
  assert.match(form.text, /Taking you to GitHub\.\.\. If nothing happens, <button type="submit">go to GitHub<\/button>/);
  const bad = await browse(`${base}/o/github/created?code=%21%21&state=${new URL(man.url).pathname.split('/').at(-1)}`);
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Couldn&#39;t create the app/);
  // 줄에 언어가 없으면(옛 줄)·헤더 없이 시작하면 한국어
  const old = await call('POST', '/api/svc-connect/github/link', {}, T.me);
  assert.equal(JSON.parse(rowOf(old.url).data).lang, 'ko');
  const data = JSON.parse(rowOf(old.url).data);
  delete data.lang;
  srv.db.prepare('UPDATE svc_gh_states SET data = ? WHERE state = ?').run(JSON.stringify(data), new URL(old.url).pathname.split('/').at(-1));
  const ko = await createBrowser([[() => PUBLIC, () => base]]).browse(old.url, {}, { confirm: false });
  assert.match(ko.text, /<html lang="ko">/);
  assert.match(ko.text, /GitHub 계정 연결/);
  // how 목록
  const howOf = async (lang) => (await withLang('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me, lang)).connectors.find((c) => c.provider === 'github')?.how;
  const ko1 = await howOf('ko');
  assert.ok(ko1?.length === 2 && ko1[0].endsWith(' 할 말') && ko1[1].startsWith('라벨 ohabout:'), JSON.stringify(ko1));
  const en1 = await howOf('en');
  assert.ok(en1[0].endsWith(' your message') && en1[1].startsWith('Label ohabout:'), JSON.stringify(en1));
});

test('평문이 디스크·기록에 없고, 앱을 끊으면 설치 기록·트리거가 정리돼요', async () => {
  assert.equal(onDisk('MARK-CALL-1'), false);
  assert.equal(onDisk(gh.st.app.clientSecret), false);
  const del = await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me);
  assert.equal(del.status, 200);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_gh_installs').get().n, 0);
  assert.equal(srv.db.prepare('SELECT state FROM svc_bot_triggers WHERE id = ?').get(ID.trig).state, 'paused');
  assert.equal((await gh.deliver('ping', { zen: 'z' })).status, 404, '앱이 없으면 받기 주소도 없음');
});
