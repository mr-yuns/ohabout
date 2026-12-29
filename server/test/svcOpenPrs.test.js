// 봇이 저장소를 고르면 이미 열려 있던 PR(GitLab 은 MR)을 뒤에서 한 번 읽어 채워요("기다리는 PR", 병합 충돌을 견줄 바탕).
//   · 고르는 화면은 기다리지 않아요. 저장소가 많거나 한도(429)에 걸려도 뒤에서 이어 채워요
//   · 채운 PR 때문에 실행·요청·감사 기록·알림이 생기지 않고, 이미 충돌이던 PR 은 나중에 다시 봐도 "충돌이 생겼다"고 하지 않아요
//   · 읽는 사이 온 웹훅이 더 새것이면 그대로 두고, 읽는 사이 저장소를 빼거나 연결을 끊으면 채우지 않아요
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createGithubProvider } from '../src/connectors/github.js';
import { createGitlabProvider } from '../src/connectors/gitlab.js';
import { createFakeGithub, ghPayload as GH } from './support/fakeGithub.js';
import { createFakeGitlab, glPayload as GL } from './support/fakeGitlab.js';
import { appClient, openSocket } from './support/client.js';
import { createBrowser } from './support/browser.js';
import { WebSocket } from 'ws';
import { until } from './support/until.mjs';

const DEVICE = 'mac-a';
const PUBLIC = 'https://ohabout.example.com';
const TOKEN = 'glpat-personal-kim-token-0003';
const REPOS = ['owner/api', 'owner/web', 'owner/ops', 'owner/docs'];
let srv, base, call, dir, now, gh, gl, github, gitlab, me, bot, inst, app, glConn, ws;
const events = [];
const browser = createBrowser([[() => PUBLIC, () => base]]);
const unhtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const ok = async (method, path, body) => { const r = await call(method, path, body, me); assert.equal(r.status, 200, `${method} ${path} ${JSON.stringify(r.error)}`); return r; };
const idle = async () => { await github.idle(); await gitlab.idle(); await new Promise((r) => setTimeout(r, 10)); await github.idle(); await gitlab.idle(); };
const pick = (scopes) => ok('PUT', `/api/svc-bots/${bot}/connectors/github`, { connectionId: app, scopes });
const pickGl = (scopes) => ok('PUT', `/api/svc-bots/${bot}/connectors/gitlab`, { connectionId: glConn, scopes });
const rows = (repo) => srv.db.prepare('SELECT number, title, state, ci, review, mergeable FROM svc_gh_pr_state WHERE repo = ? ORDER BY number').all(repo).map((r) => ({ ...r }));
const waiting = async (provider = 'github') => (await ok('GET', `/api/svc-bots/${bot}/${provider}`)).waiting;
/** 봇이 한 일의 흔적: 요청·실행·이벤트 기록. 채우기만으로는 하나도 늘지 않아야 해요 */
const traces = () => ['svc_bot_inbox', 'svc_bot_runs', 'svc_ext_asks', 'svc_ext_hits'].map((t) => srv.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n).concat(srv.db.prepare("SELECT COUNT(*) AS n FROM svc_bot_audit WHERE action NOT IN ('connect', 'disconnect')").get().n);
async function drain() {
  const out = [];
  for (;;) {
    const { items } = await ok('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 4 });
    if (!items.length) return out;
    for (const i of items) { out.push(i); await ok('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, leaseToken: i.leaseToken, result: 'done' }); }
  }
}
const openPr = (repo, number, o = {}) => gh.st.pulls.set(`${repo}#${number}`, {
  number, title: `${repo} ${number}번`, html_url: `https://github.com/${repo}/pull/${number}`, state: 'open', updated_at: new Date(now - 3600e3).toISOString(),
  head: { sha: `sha-${number}`, ref: `feat/${number}` }, base: { ref: 'main', repo: { private: true } }, requested_reviewers: [], requested_teams: [], mergeable: true, ...o,
});
const kim = GH.user(101, 'kim');
const callOn = (number, repo = 'owner/api') => gh.deliver('issue_comment', GH.comment({ body: `@${gh.st.app.slug} ci-guard 봐 줘`, sender: kim, installation: inst, commentId: 9000 + number, number, repo }));
const hold = (st, match) => { let free; const h = { match, until: new Promise((r) => { free = r; }) }; st.holds.push(h); return () => { st.holds.splice(st.holds.indexOf(h), 1); free(); }; };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-prs-'));
  now = Date.now();
  gh = createFakeGithub({ now: () => now, publicBase: PUBLIC });
  gl = createFakeGitlab({ publicBase: PUBLIC });
  gh.st.nextInstall.repos = REPOS.map((full_name) => ({ full_name, private: true }));
  const [ghUrl, glUrl] = [await gh.listen(), await gl.listen()];
  gl.addToken(TOKEN, { user: 11 });
  const opts = { outGapMs: 0, recheckMs: [], waitAfterMs: 60e3, allowLocal: true };
  github = createGithubProvider(opts);
  gitlab = createGitlabProvider(opts);
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off',
    publicUrl: PUBLIC, svcProviders: [github, gitlab], clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  gh.st.realBase = gl.st.realBase = base;
  call = appClient(async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  });
  await call('POST', '/api/signup', { email: 'me@example.com', name: '나주인', password: 'password-me-1' });
  me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const m = await ok('POST', '/api/svc-connect/github/manifest', { name: 'ohabout · acme', baseUrl: ghUrl });
  const pg = await browser.browse(m.url);
  await browser.browse(unhtml(/action="([^"]+)"/.exec(pg.text)[1]), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ manifest: unhtml(/name="manifest" value="([^"]+)"/.exec(pg.text)[1]) }).toString() });
  app = (await ok('GET', '/api/svc-connect/github')).app.id;
  await browser.browse((await ok('POST', '/api/svc-connect/github/install', {})).url);
  inst = (await ok('GET', '/api/svc-connect/github')).installs[0].installationId;
  glConn = (await ok('POST', '/api/svc-connect/gitlab', { baseUrl: glUrl, token: TOKEN })).connection.id;
  bot = (await ok('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: DEVICE })).bot.id;
  ws = await openSocket(WebSocket, base, me);
  ws.on('message', (d) => events.push(JSON.parse(d)));
});
after(async () => {
  ws?.close();
  github.close();
  gitlab.close();
  await srv.close();
  await gh.close();
  await gl.close();
  rmSync(dir, { recursive: true, force: true });
});

test('GitHub: 저장소를 고르면 기다리지 않고 끝나고, 열린 PR 은 뒤에서 채워요. 실행·요청·알림은 생기지 않아요', async () => {
  openPr('owner/api', 41);
  openPr('owner/api', 42, { requested_reviewers: [{ id: 303, login: 'lee' }] });
  openPr('owner/api', 43, { mergeable: false });
  openPr('owner/api', 44, { state: 'closed' });
  const was = traces();
  const free = hold(gh.st, /GET .*\/pulls$/);
  await pick(['owner/api']); // 목록 답이 오지 않아도 고르기는 끝나요
  assert.deepEqual(rows('owner/api'), []);
  free();
  await idle();
  assert.deepEqual(rows('owner/api').map((r) => [r.number, r.state, r.review, r.mergeable]), [[41, 'open', '', 1], [42, 'open', 'requested', 1], [43, 'open', '', 0]]);
  // 충돌 자동 실행을 켜 두어도, 이미 충돌이던 PR 은 다시 봐도 조용해요. 새로 충돌이 난 것만 한 번 알려요
  await ok('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'github', events: { groups: ['conflict'], repos: ['owner/api'] } });
  await github.recheckNow('owner/api', [41, 42, 43]);
  assert.deepEqual([traces().slice(0, 4), (await drain()).length], [was.slice(0, 4), 0]);
  gh.st.pulls.get('owner/api#41').mergeable = false;
  await github.recheckNow('owner/api', [41, 42, 43]);
  assert.equal((await drain()).length, 1);
});

test('GitHub: 충돌인지 아직 모르는 PR 은 처음 알게 된 값을 바탕으로만 삼아요', async () => {
  openPr('owner/ops', 51, { mergeable: null });
  await pick(['owner/api', 'owner/ops']);
  await idle();
  await ok('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'github', events: { groups: ['conflict'], repos: ['owner/ops'] } });
  gh.st.pulls.get('owner/ops#51').mergeable = false; // GitHub 가 늦게 계산했을 뿐, 고르기 전부터 충돌
  await github.recheckNow('owner/ops', [51]);
  assert.equal((await drain()).length, 0);
  gh.st.pulls.get('owner/ops#51').mergeable = true;
  await github.recheckNow('owner/ops', [51]);
  gh.st.pulls.get('owner/ops#51').mergeable = false;
  await github.recheckNow('owner/ops', [51]);
  assert.equal((await drain()).length, 1, '풀렸다 다시 생긴 충돌은 알려요');
});

test('GitHub: 고르기 전부터 열려 있던 PR 에서 봇을 부르면, 그 PR 이 왜 기다리는지 바로 보여요', async () => {
  openPr('owner/web', 61);
  openPr('owner/web', 62);
  openPr('owner/web', 63, { requested_reviewers: [{ id: 303, login: 'lee' }] });
  openPr('owner/web', 64);
  openPr('owner/web', 65);
  const at = (min) => new Date(now - min * 60e3).toISOString();
  gh.st.checks.set('sha-61', [{ status: 'completed', conclusion: 'success', completed_at: at(9) }, { status: 'in_progress', conclusion: null, started_at: at(7) }]);
  gh.st.checks.set('sha-62', [{ status: 'completed', conclusion: 'failure', completed_at: at(20) }, { status: 'completed', conclusion: 'success', completed_at: at(5) }]);
  gh.st.checks.set('sha-63', [{ status: 'completed', conclusion: 'success', completed_at: at(5) }]);
  gh.st.reviews.set('owner/web#64', [{ state: 'COMMENTED', user: { id: 303 }, submitted_at: at(50) }, { state: 'CHANGES_REQUESTED', user: { id: 303 }, submitted_at: at(30) }]);
  gh.st.reviews.set('owner/web#65', [{ state: 'CHANGES_REQUESTED', user: { id: 303 }, submitted_at: at(30) }, { state: 'APPROVED', user: { id: 303 }, submitted_at: at(10) }]);
  await pick(['owner/api', 'owner/ops', 'owner/web']);
  await idle();
  assert.deepEqual((await waiting()).filter((w) => w.repo === 'owner/web'), [], '봇이 아직 일하지 않은 PR');
  events.length = 0;
  for (const n of [61, 62, 63, 64, 65]) await callOn(n, 'owner/web');
  await idle();
  const seen = Object.fromEntries((await waiting()).filter((w) => w.repo === 'owner/web').map((w) => [w.number, [w.reason, w.since]]));
  assert.deepEqual(seen, { 61: ['ci', at(7)], 62: ['ci_failed', at(20)], 63: ['review', new Date(now - 3600e3).toISOString()], 64: ['changes', at(30)] });
  await until(() => events.some((e) => e.type === 'svc.changed' && e.botId === bot));
  const asked = gh.st.calls.filter((c) => c.path.endsWith('/check-runs')).length;
  await callOn(61, 'owner/web');
  await idle();
  assert.equal(gh.st.calls.filter((c) => c.path.endsWith('/check-runs')).length, asked, '한 번 읽은 뒤로는 웹훅이 이어서 바꿔요');
  await drain();
});

test('GitHub: 저장소를 뺐다가 다시 고르면 기다리는 PR 이 그대로 다시 보여요', async () => {
  const before2 = (await waiting()).filter((w) => w.repo === 'owner/web');
  await pick(['owner/api', 'owner/ops']);
  assert.deepEqual(rows('owner/web'), []);
  await pick(['owner/api', 'owner/ops', 'owner/web']);
  await idle();
  assert.deepEqual((await waiting()).filter((w) => w.repo === 'owner/web'), before2);
});

test('GitHub: 한도에 걸리면 쉬었다 이어서 채우고, 그동안에도 화면은 바로 끝나요. 백 개가 넘어도 다음 쪽까지 읽어요', async () => {
  await pick([]);
  for (let n = 101; n <= 230; n++) openPr('owner/docs', n);
  gh.st.failNext.push({ match: /GET .*owner\/api\/pulls$/, status: 403, headers: { 'retry-after': '1' } });
  const free = hold(gh.st, /GET .*owner\/api\/pulls$/); // 쉰 뒤에 다시 읽는 것을 붙잡아 둠
  let picked = false;
  void pick(REPOS).then(() => { picked = true; });
  await until(() => picked, '고르기가 한도를 기다리지 않아요');
  assert.deepEqual(rows('owner/api'), []);
  free();
  await until(() => rows('owner/docs').length === 130 && rows('owner/api').length === 3 && rows('owner/web').length === 5 && rows('owner/ops').length === 1);
  await idle();
  gh.st.failNext.length = 0;
});

test('GitHub: 읽는 사이 온 웹훅이 더 새것이고, 읽는 사이 저장소를 빼거나 봇을 지우면 채우지 않아요', async () => {
  await pick([]);
  let free = hold(gh.st, /GET .*\/pulls$/);
  await pick(['owner/api']);
  const closed = GH.pr({ sender: kim, installation: inst, number: 42, action: 'closed', merged: true });
  await gh.deliver('pull_request', closed);
  free();
  await idle();
  assert.equal(rows('owner/api').find((r) => r.number === 42).state, 'merged');
  await pick([]);
  free = hold(gh.st, /GET .*\/pulls$/);
  await pick(['owner/web']);
  await pick([]);
  free();
  await idle();
  assert.deepEqual(rows('owner/web'), []);
});

test('GitLab: 같은 방식으로 열린 MR 을 채우고, 이미 충돌이던 MR 로는 깨우지 않아요', async () => {
  const mr = (iid, o = {}) => gl.st.mrs.set(`7!${iid}`, { title: `MR ${iid}`, web_url: `https://gitlab.example.com/acme/api/-/merge_requests/${iid}`, sha: `s${iid}`, source_branch: `feat/${iid}`, target_branch: 'main', detailed_merge_status: 'mergeable', reviewers: [], updated_at: new Date(now - 7200e3).toISOString(), ...o });
  mr(71, { head_pipeline: { status: 'running', created_at: new Date(now - 300e3).toISOString() } });
  mr(72, { detailed_merge_status: 'conflict' });
  mr(73, { detailed_merge_status: 'checking', reviewers: [{ id: 33 }] });
  mr(74, { state: 'merged' });
  mr(75, { reviewers: [{ id: 33 }] });
  gl.st.approvals.set('7!75', [33]);
  const was = traces().slice(0, 4);
  const free = hold(gl.st, /GET .*\/merge_requests$/);
  await pickGl(['acme/api']);
  assert.deepEqual(rows('acme/api'), []);
  free();
  await idle();
  assert.deepEqual(rows('acme/api').map((r) => [r.number, r.review, r.mergeable]), [[71, '', 1], [72, '', 0], [73, 'requested', -1], [75, 'requested', 1]]);
  await ok('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'gitlab', events: { groups: ['conflict'], repos: ['acme/api'] } });
  gl.st.mrs.get('7!73').detailed_merge_status = 'conflict';
  await gitlab.recheckNow(glConn, 'acme/api', [71, 72, 73]);
  // MR 이 바뀌었다는 웹훅이 와도(제목 고침 등) 처음 알게 된 충돌은 조용해요
  assert.deepEqual([traces().slice(0, 4), (await drain()).length], [was, 0]);
  for (const iid of [71, 73, 75]) await gl.deliver(GL.note({ body: '/ohabout ci-guard 봐 줘', id: 6100 + iid, iid, sender: GL.user(11, 'kim'), proj: GL.project(7, 'acme/api') }));
  await idle();
  assert.deepEqual((await waiting('gitlab')).map((w) => [w.number, w.reason]).sort(), [[71, 'ci'], [73, 'conflict']]);
  await drain();
  // 연결을 끊는 사이 온 목록은 버려요
  await pickGl([]);
  const free2 = hold(gl.st, /GET .*\/merge_requests$/);
  await pickGl(['acme/api']);
  await ok('DELETE', `/api/svc-connect/connections/${glConn}`, null);
  free2();
  await idle();
  assert.deepEqual(rows('acme/api'), []);
});
