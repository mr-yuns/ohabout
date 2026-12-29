// 지운 뒤에 남는 것: GitHub·GitLab·Jira·Slack·Google·받는 주소를 모두 붙인 봇으로 실제 이벤트·요청·실행·답을 만든 뒤,
// 봇 삭제 · 연결 끊기 · 계정 삭제를 하나씩 하고 모든 표와 DB 파일을 뒤져요. 처리방침 "보존과 정리"에 적는 것과 같아야 해요.
//   봇 삭제    봇 줄과 그 봇의 요청·실행·감사 기록·자동 실행·연결·받은 기록이 하나도 없어요
//   연결 끊기   그 서비스에서 온 요청과 받은 기록이 없어요. 남는 것: 봇의 실행·감사 기록(90일), 고른 곳과 자동 실행(다시 연결하면 이어 써요)
//   계정 삭제   그 사람의 서비스 봇 줄과 남의 줄 속 그 사람 표시가 하나도 없어요
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createGithubProvider } from '../src/connectors/github.js';
import { createGitlabProvider } from '../src/connectors/gitlab.js';
import { createJiraProvider } from '../src/connectors/jira.js';
import { createSlackProvider } from '../src/connectors/slack.js';
import { createGoogleProviders } from '../src/connectors/google.js';
import { sealInbox } from '../src/svcSeal.js';
import { eraseSvcBotRows, openDb } from '../src/db.js';
import { createFakeGithub, ghPayload as GH } from './support/fakeGithub.js';
import { createFakeGitlab, glPayload as GL } from './support/fakeGitlab.js';
import { createFakeJira, jiraPayload as JR } from './support/fakeJira.js';
import { createFakeSlack } from './support/fakeSlack.js';
import { appClient } from './support/client.js';
import { createBrowser } from './support/browser.js';
import { counts, leftovers, svcTables } from './support/leftovers.mjs';

const DEVICE = 'mac-a';
const PUBLIC = 'https://ohabout.example.com';
const PAT = 'glpat-personal-kim-token-0002';
const JIRA_TOKEN = 'ATATT3xFfGF0-cloud-token-0001';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/calendar.readonly'];
let srv, base, call, dir, room, now, gh, gl, jr, sl, providers;
const T = {};
const ID = {};
const newId = () => crypto.randomBytes(16).toString('base64url');
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
const browser = createBrowser([[() => PUBLIC, () => base]]);
const unhtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const idle = async () => { for (const p of Object.values(providers)) await p.idle?.(); await new Promise((ok) => setTimeout(ok, 20)); };
const ok = async (method, path, body, token = T.gone) => { const r = await call(method, path, body, token); assert.equal(r.status, 200, `${method} ${path} ${JSON.stringify(r.error)}`); return r; };
const put = (bot, provider, body) => ok('PUT', `/api/svc-bots/${bot}/connectors/${provider}`, body);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-left-'));
  now = Date.now();
  gh = createFakeGithub({ now: () => now, publicBase: PUBLIC });
  gl = createFakeGitlab({ publicBase: PUBLIC });
  jr = createFakeJira({ publicBase: PUBLIC });
  sl = createFakeSlack({ publicBase: PUBLIC, now: () => now });
  const ghUrl = await gh.listen();
  ID.gl = await gl.listen();
  ID.jr = await jr.listen();
  const slUrl = await sl.listen();
  gl.addToken(PAT, { user: 11 });
  jr.cloudAuth('gone@example.com', JIRA_TOKEN, 'acc-kim', true);
  const opts = { outGapMs: 0, recheckMs: [], waitAfterMs: 60e3, allowLocal: true };
  providers = { gh: createGithubProvider(opts), gl: createGitlabProvider(opts), jr: createJiraProvider(opts), sl: createSlackProvider({ apiUrl: `${slUrl}/api`, authorizeUrl: `${slUrl}/oauth/v2/authorize`, outGapMs: 0, waitAfterMs: 60e3 }) };
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off',
    publicUrl: PUBLIC, svcProviders: [...Object.values(providers), ...createGoogleProviders()], clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  for (const f of [gh, gl, jr, sl]) f.st.realBase = base;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['boss', '박관리'], ['gone', '김떠남']]) {
    await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
    if (T.boss) {
      const u = (await ok('GET', '/api/admin/users', null, T.boss)).users.find((x) => x.email === `${k}@example.com`);
      await ok('POST', `/api/admin/users/${u.id}`, { status: 'active' }, T.boss);
    }
    T[k] = (await ok('POST', '/api/login', { email: `${k}@example.com`, password: `password-${k}-1` }, null)).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.boss)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await ok('POST', '/api/rooms', { title: '정리 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.boss }] })).room.id;
  await ok('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.boss);

  // GitHub 앱은 관리자가 한 번 만들고(서버 연결), 봇 주인이 설치해요
  const m = await ok('POST', '/api/svc-connect/github/manifest', { name: 'ohabout · acme', baseUrl: ghUrl }, T.boss);
  const pg = await browser.browse(m.url);
  const action = unhtml(/action="([^"]+)"/.exec(pg.text)[1]);
  await browser.browse(action, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ manifest: unhtml(/name="manifest" value="([^"]+)"/.exec(pg.text)[1]) }).toString() });
  ID.gh = (await call('GET', '/api/svc-connect/github', null, T.boss)).app.id;
  // 남는 사람(관리자)의 봇: 다른 사람 것을 지울 때 그대로 있어야 해요
  ID.keep = (await ok('POST', '/api/svc-bots', { name: '남는 봇', handle: 'keep-bot', hostDevice: 'mac-b' }, T.boss)).bot.id;
});
after(async () => {
  for (const p of Object.values(providers)) p.close?.();
  await srv.close();
  for (const f of [gh, gl, jr, sl]) await f.close();
  rmSync(dir, { recursive: true, force: true });
});

/** 다섯 서비스를 잇고(내 계정) 봇 하나에 모두 붙여요 → { bot, 연결 번호들 } */
async function wired(handle, name) {
  const c = {};
  gh.st.installAs = 101;
  const inst = await ok('POST', '/api/svc-connect/github/install', {});
  await browser.browse(inst.url);
  c.inst = (await ok('GET', '/api/svc-connect/github', null)).installs.at(-1).installationId;
  c.gl = (await ok('POST', '/api/svc-connect/gitlab', { baseUrl: ID.gl, token: PAT })).connection.id;
  c.jr = (await ok('POST', '/api/svc-connect/jira', { site: ID.jr, flavor: 'cloud', email: 'gone@example.com', token: JIRA_TOKEN })).connection.id;
  c.sl = (await ok('POST', '/api/svc-connect/slack', { token: sl.configToken('U0KIM') })).connection.id;
  c.gg = (await ok('PUT', '/api/svc-connect/google', { device: DEVICE, deviceName: 'MacBook Pro', email: 'kim@example.com', scopes: SCOPES, testing: false, loginAt: now })).connection.id;
  const bot = (await ok('POST', '/api/svc-bots', { name, handle, hostDevice: DEVICE })).bot.id;
  await ok('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot });
  await ok('PATCH', `/api/svc-bots/${bot}`, { whoCanAsk: 'room' });
  await put(bot, 'github', { connectionId: ID.gh, scopes: ['owner/api', 'owner/web'] });
  await put(bot, 'gitlab', { connectionId: c.gl, scopes: ['acme/api'] });
  await put(bot, 'jira', { connectionId: c.jr, scopes: ['SHOP'] });
  const s = await put(bot, 'slack', { connectionId: c.sl });
  await browser.browse(s.setup.installUrl);
  await put(bot, 'gmail', { connectionId: c.gg });
  return { bot, handle, name, ...c };
}
let seq = 0;
/** 서비스마다 부르기·목록 밖 요청·자동 실행을 만들고, 끝난 실행·답·실패한 실행·기다리는 요청을 모두 남겨요. 표시(words)는 서버에 평문으로 적힐 수 있는 것들 */
async function busy(w) {
  const n = ++seq;
  const at = `/api/svc-bots/${w.bot}/triggers`;
  const me = call.vault(T.gone);
  const seal = (o) => { const inboxId = newId(); return { inboxId, sealed: sealInbox(o, { userId: me.userId, publicKey: me.publicKey }, { botId: w.bot, inboxId, at: now }) }; };
  const gmail = (await ok('POST', at, { kind: 'gmail', events: { query: '', labels: ['INBOX'] }, targetRoom: room })).trigger.id;
  await ok('POST', at, { kind: 'github', events: { groups: ['new'], repos: [] } });
  await ok('POST', at, { kind: 'schedule', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' } });
  const hook = (await ok('POST', at, { kind: 'webhook', preset: 'generic' })).hook;
  const body = JSON.stringify({ text: `웹훅 ${n}` });
  await fetch(base + new URL(hook.url).pathname, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ohabout-Signature': `sha256=${crypto.createHmac('sha256', hook.secret).update(body).digest('hex')}` }, body });
  const kim = GH.user(101, 'kim');
  const stranger = GH.user(500 + n, `gh-stranger-${n}`);
  const pr = GH.pr({ sender: GH.user(303, 'lee'), installation: w.inst, number: 40 + n, head: `feat/branch-mark-${n}` });
  pr.pull_request.title = `제목 표시 ${n}`;
  await gh.deliver('pull_request', pr);
  await gh.deliver('issue_comment', GH.comment({ body: `@${gh.st.app.slug} ${w.handle} 봐 줘`, sender: kim, installation: w.inst, commentId: 9000 + n, number: 40 + n }));
  await gh.deliver('issue_comment', GH.comment({ body: `@${gh.st.app.slug} ${w.handle} 나도`, sender: stranger, installation: w.inst, commentId: 9500 + n, number: 40 + n, repo: 'owner/web', priv: false }));
  await gl.deliver(GL.note({ body: `/ohabout ${w.handle} 봐 줘`, id: 6100 + n, sender: GL.user(11, 'kim'), proj: GL.project(7, 'acme/api', 'private', ID.gl) }));
  await gl.deliver(GL.note({ body: `/ohabout ${w.handle} 나도`, id: 6500 + n, sender: GL.user(700 + n, `gl-stranger-${n}`), proj: GL.project(7, 'acme/api', 'private', ID.gl) }));
  await gl.deliver(GL.mr({ sender: GL.user(33, 'lee'), proj: GL.project(7, 'acme/api', 'private', ID.gl), iid: 70 + n, action: 'open' }));
  await jr.deliver(JR.comment({ by: JR.user('acc-kim', '김주인'), body: `/ohabout ${w.handle} 봐 줘`, id: `3010${n}`, site: ID.jr }));
  await jr.deliver(JR.comment({ by: JR.user(`acc-out-${n}`, `지라 손님 ${n}`), body: `/ohabout ${w.handle} 나도`, id: `3050${n}`, site: ID.jr }));
  await idle();
  const app = srv.db.prepare("SELECT ext_app FROM svc_bot_connectors WHERE bot_id = ? AND provider = 'slack'").get(w.bot).ext_app;
  const botUser = srv.svcConnect.openConnectorSecret(w.bot, 'slack').botUserId;
  sl.invite(app, 'C0ENG');
  await sl.say({ channel: 'C0ENG', user: 'U0KIM', text: `<@${botUser}> 봐 줘 ${n}` });
  await sl.say({ channel: 'C0ENG', user: 'U0LEE', text: `<@${botUser}> 나도 ${n}` });
  await idle();
  for (let i = 0; i < 4; i++) await ok('POST', `/api/svc-bots/${w.bot}/google/event`, { provider: 'gmail', device: DEVICE, thread: hash(`thr-${n}`), extId: hash(newId()), event: 'mail', triggerId: gmail, ...seal({ text: `메일 ${n}` }) });
  // 방에서 다른 사람이 부르기
  await ok('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '봐 줘', meta: { svcMentions: [w.bot] } }, T.boss);
  // 하나씩: 끝(답 포함)·실패·멈춤, 나머지는 기다리는 채
  const results = ['done', 'done', 'done', 'done', 'failed', 'cancelled'];
  for (const result of results) {
    const { items } = await ok('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 1 });
    const i = items[0];
    assert.ok(i, `요청이 모자라요: ${result}`);
    if (result === 'done' && i.kind === 'ext') await call('POST', `/api/svc-bots/runs/${i.runId}/reply`, { body: '고쳤어요', leaseToken: i.leaseToken }, T.gone);
    await ok('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, leaseToken: i.leaseToken, result, ...(result === 'done' ? { summary: `s1.svcrun.1.${'x.'.repeat(6)}x` } : { error: 'ai_failed' }) });
  }
  await idle();
}
const wordsOf = (n) => [`제목 표시 ${n}`, `feat/branch-mark-${n}`, `gh-stranger-${n}`, `gl-stranger-${n}`, `지라 손님 ${n}`, `acc-out-${n}`];
/** 지운 값이 DB 파일과 WAL 에 남았는지(매시간 정리 뒤) */
function onDisk(words) {
  srv.purge(true);
  const all = readdirSync(dir).filter((f) => f.startsWith('rooms.db')).map((f) => readFileSync(join(dir, f)));
  return words.filter((w) => all.some((b) => b.includes(Buffer.from(w))));
}
const liveApps = () => [...sl.st.apps.values()].filter((a) => !a.deleted).length;
const rowsOf = (what) => leftovers(srv.db, what);
/** 서비스 봇 표 모두의 줄(견줌용) */
const allRows = (db) => Object.fromEntries(svcTables(db).map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all().map((r) => JSON.stringify(r)).sort()]));

test('봇 삭제: 다섯 서비스에서 온 요청·실행·답 요약·감사 기록·받은 기록이 한 줄도 남지 않고, 다른 사람 봇은 그대로예요', async () => {
  const w = await wired('ci-one', '첫 봇');
  await busy(w);
  const before = counts(rowsOf({ bots: [w.bot] }));
  for (const table of ['svc_bot_audit', 'svc_bot_connectors', 'svc_bot_ext_posts', 'svc_bot_hooks', 'svc_bot_inbox', 'svc_bot_places', 'svc_bot_runs', 'svc_bot_triggers', 'svc_ext_asks', 'svc_ext_calls', 'svc_ext_guides', 'svc_ext_hits', 'svc_gh_calls', 'svc_slack_threads']) {
    assert.ok(before[table] > 0, `지우기 전에 줄이 있어야 뜻이 있어요: ${table}`);
  }
  assert.ok(rowsOf({ words: wordsOf(1) }).svc_gh_pr_state, 'PR 제목');
  await ok('POST', `/api/svc-bots/${ID.keep}/triggers`, { kind: 'webhook', preset: 'generic' }, T.boss);
  const keep = rowsOf({ bots: [ID.keep] });
  await ok('DELETE', `/api/svc-bots/${w.bot}`, null);
  await idle();
  const left = rowsOf({ bots: [w.bot], words: [...wordsOf(1), 'ci-one'] });
  assert.deepEqual(counts(left), { svc_bots: 1 }, '번호만 남은 봇 줄 하나(한 시간)');
  assert.deepEqual([left.svc_bots[0].name, left.svc_bots[0].handle, left.svc_bots[0].sealed, left.svc_bots[0].ask_list], ['', '', '', '[]']);
  assert.deepEqual(onDisk(wordsOf(1)), []);
  assert.equal(liveApps(), 0, 'Slack 앱도 지움');
  // 지우는 동안 돌던 답이 늦게 적은 줄까지, 한 시간 뒤 봇 줄과 함께 거둬요
  srv.db.prepare("INSERT INTO svc_bot_audit (bot_id, owner_id, at, action, ext_id) VALUES (?, ?, ?, 'ext_reply', 'late')").run(w.bot, ID.gone, now);
  srv.svcTick(now + 59 * 60e3);
  assert.deepEqual(Object.keys(rowsOf({ bots: [w.bot] })).sort(), ['svc_bot_audit', 'svc_bots']);
  srv.svcTick(now + 61 * 60e3);
  assert.deepEqual(rowsOf({ bots: [w.bot] }), {});
  assert.deepEqual(rowsOf({ bots: [ID.keep] }), keep);
});

test('연결 끊기: 그 서비스에서 온 요청과 받은 기록이 남지 않아요. 다시 연결하면 이어 쓸 고른 곳·자동 실행과 봇의 실행 기록만 남아요', async () => {
  const w = await wired('ci-two', '둘째 봇');
  await busy(w);
  const runs = srv.db.prepare('SELECT id, source, state FROM svc_bot_runs WHERE bot_id = ? ORDER BY id').all(w.bot);
  const { items: [running] } = await ok('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 1 });
  const theirs = srv.db.prepare('SELECT source FROM svc_bot_inbox WHERE id = ?').get(running.id).source;
  assert.notEqual(theirs, 'ohabout', '바깥 서비스에서 온 일을 하는 중에 끊어 봐요');
  const conns = [w.gl, w.jr, w.sl, w.gg];
  for (const c of conns) await ok('DELETE', `/api/svc-connect/connections/${c}`, null);
  await ok('DELETE', `/api/svc-bots/${w.bot}/connectors/github`, null);
  await idle();
  const left = rowsOf({ conns });
  assert.deepEqual(counts(left), { svc_bot_connectors: 4, svc_bot_triggers: 1 }, '고른 곳과 멈춘 자동 실행');
  assert.ok(left.svc_bot_connectors.every((k) => k.secret_enc === '' && k.lost), '토큰은 없고, 어디였는지만');
  const outside = "('github', 'gitlab', 'jira', 'slack', 'gmail')";
  assert.deepEqual(srv.db.prepare(`SELECT id FROM svc_bot_inbox WHERE bot_id = ? AND source IN ${outside}`).all(w.bot).map((i) => i.id), [running.id], '하던 일만 끝까지 해요');
  for (const table of ['svc_ext_asks', 'svc_bot_ext_posts', 'svc_ext_calls', 'svc_gh_calls', 'svc_slack_threads', 'svc_ext_guides', 'svc_ext_hits']) assert.equal(rowsOf({ bots: [w.bot] })[table], undefined, table);
  assert.deepEqual(rowsOf({ words: wordsOf(2) }), {});
  assert.deepEqual(onDisk(wordsOf(2)), []);
  assert.deepEqual([gl.st.hooks.length, jr.st.hooks.length, liveApps()], [0, 0, 0], '서비스 쪽 웹훅·앱도 지움');
  // 하던 일이 실패로 끝나도 다시 할 수 없으니 요청을 남기지 않아요
  await ok('POST', `/api/svc-bots/inbox/${running.id}/ack`, { device: DEVICE, leaseToken: running.leaseToken, result: 'failed', error: 'ai_failed' });
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE id = ?').get(running.id).n, 0);
  // 실행 기록은 그대로이고, 기다리던 것은 멈춘 것으로 끝나요
  const after2 = srv.db.prepare('SELECT id, source, state FROM svc_bot_runs WHERE bot_id = ? ORDER BY id').all(w.bot);
  assert.deepEqual(after2.map((r) => r.id), runs.map((r) => r.id));
  assert.ok(after2.filter((r) => r.source !== 'ohabout' && r.source !== 'webhook').every((r) => ['done', 'failed', 'cancelled'].includes(r.state)), JSON.stringify(after2));
  await ok('DELETE', `/api/svc-bots/${w.bot}`, null);
});

test('계정 삭제: 그 사람의 봇·연결·요청·기록이 한 줄도 없고, 남의 봇에 시킨 일은 멈추고, 방의 안내 줄에서 이름이 빠지고, 서비스 쪽 웹훅·앱도 지워요', async () => {
  const w = await wired('ci-three', '셋째 봇');
  await busy(w);
  await ok('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.keep }, T.boss);
  await ok('PATCH', `/api/svc-bots/${ID.keep}`, { whoCanAsk: 'list', askList: [ID.gone] }, T.boss);
  await ok('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '봐 줘', meta: { svcMentions: [ID.keep] } });
  await ok('DELETE', `/api/rooms/${room}/svc-bots/${w.bot}`, null, T.boss);
  const words = [...wordsOf(3), '김떠남', 'gone@example.com', 'kim@example.com', 'ci-three'];
  assert.ok(rowsOf({ words: ['김떠남'] }).messages.some((m) => m.author_id === ID.boss), '남이 쓴 안내 줄에 이름이 있어요');
  assert.deepEqual([gl.st.hooks.length, jr.st.hooks.length, liveApps()], [1, 1, 1]);
  assert.equal(srv.eraseAccount(ID.gone, new Date(now).toISOString()), true);
  await idle();
  assert.deepEqual(rowsOf({ bots: [w.bot], users: [ID.gone], conns: [w.gl, w.jr, w.sl, w.gg], words }), {});
  assert.deepEqual(onDisk(words), []);
  // 바깥 서비스에서 거두는 일은 계정을 지운 뒤에 따로 돌아요(응답을 늦추지 않게)
  const outside = () => [gl.st.hooks.length, jr.st.hooks.length, liveApps()];
  for (let i = 0; i < 250 && outside().some(Boolean); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(outside(), [0, 0, 0], '지운 사람의 소식이 이 서버로 더 오지 않아요');
  const run = srv.db.prepare('SELECT state, asker_id FROM svc_bot_runs WHERE bot_id = ? ORDER BY id DESC').get(ID.keep);
  assert.deepEqual({ ...run }, { state: 'cancelled', asker_id: null }, '기다리는 채로 남지 않아요');
  assert.equal(srv.db.prepare('SELECT ask_list FROM svc_bots WHERE id = ?').get(ID.keep).ask_list, '[]');
  const line = srv.db.prepare("SELECT body FROM messages WHERE author_id = ? AND json_extract(meta, '$.action') = 'remove' ORDER BY id DESC").get(ID.boss);
  assert.equal(line.body, '서비스 봇 ‘셋째 봇’을 뺐어요');
});

test('옛 서버의 DB 로 처음 켰을 때: 지운 봇의 남은 줄과 아무 봇도 보지 않는 PR 줄만 지우고 다른 줄은 하나도 건드리지 않아요', async () => {
  // 옛 서버가 남긴 모양: 지운 봇은 이름·실행·감사 기록·글 번호·스레드가 남고, PR 제목은 봇이 없어도 남았어요
  const old = join(dir, 'old.db');
  srv.db.prepare('VACUUM INTO ?').run(old);
  for (const key of ['.signup-grant.key', '.svc-secret.key']) copyFileSync(join(dir, `rooms.db${key}`), old + key);
  const first = openDb(old);
  const t = Date.now();
  const add = (id, deletedAt) => {
    first.prepare("INSERT INTO svc_bots (id, owner_id, name, name_key, handle, host_device, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, 'mac-b', ?, ?, ?)").run(id, ID.boss, `봇 ${id}`, `봇${id}`, `bot-${id}`, t, t, deletedAt);
    first.prepare("INSERT INTO svc_bot_runs (bot_id, owner_id, kind, state, created_at, ended_at, sealed_summary, ext_ref) VALUES (?, ?, 'ext', 'done', ?, ?, 's1.x', '{}')").run(id, ID.boss, t, t);
    first.prepare("INSERT INTO svc_bot_audit (bot_id, owner_id, at, action) VALUES (?, ?, ?, 'edit')").run(id, ID.boss, t);
    first.prepare("INSERT INTO svc_bot_ext_posts (provider, ext_post_id, bot_id, at) VALUES ('github', ?, ?, ?)").run(`1:c${id}`, id, t);
    first.prepare("INSERT INTO svc_ext_hits (bot_id, thread, at) VALUES (?, 'github:owner/api#1', ?)").run(id, t);
    first.prepare("INSERT INTO svc_slack_threads (bot_id, channel, thread_ts, at) VALUES (?, 'C0ENG', '1.1', ?)").run(id, t);
  };
  add(900, null);
  first.prepare("INSERT INTO svc_bot_connectors (bot_id, provider, connection_id, owner_id, scopes, created_at, updated_at) VALUES (900, 'github', ?, ?, '[\"owner/api\"]', ?, ?)").run(ID.gh, ID.boss, t, t);
  // 연결이 끊긴 채 다시 연결하기를 기다리는 봇 연결과, 잠시 끈 연결
  first.prepare("INSERT INTO svc_bot_connectors (bot_id, provider, connection_id, owner_id, state, scopes, lost, created_at, updated_at) VALUES (900, 'gitlab', 777, ?, 'off', '[\"acme/api\"]', '{\"base\":\"https://gitlab.com\",\"on\":true}', ?, ?)").run(ID.boss, t, t);
  const pr = first.prepare("INSERT INTO svc_gh_pr_state (connection_id, repo, number, title, state, updated_at) VALUES (?, ?, ?, ?, 'open', ?)");
  pr.run(ID.gh, 'owner/api', 1, '쓰는 저장소', t);
  const kept = allRows(first);
  add(901, t - 30 * 24 * 3600e3);
  pr.run(ID.gh, 'owner/nobody', 2, '아무도 안 보는 저장소', t);
  first.close();
  const next = createRoomServer({ dbPath: old, rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off', publicUrl: PUBLIC,
    svcProviders: [createGithubProvider({ outGapMs: 0, recheckMs: [] }), createGitlabProvider({ outGapMs: 0, recheckMs: [] })], svcTickMs: 3600e3 });
  next.svcTick(t);
  assert.deepEqual(allRows(next.db), kept);
  await next.close();
});

test('봇 번호가 적힌 표를 새로 만들면 지우는 목록에도 넣어야 해요', () => {
  const db = openDb(':memory:');
  db.exec('PRAGMA foreign_keys = OFF');
  const withBot = svcTables(db).filter((t) => db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'bot_id'));
  assert.ok(withBot.length >= 16);
  for (const table of withBot) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().filter((c) => c.notnull && c.dflt_value === null || c.name === 'bot_id' || c.pk);
    db.prepare(`INSERT INTO ${table} (${cols.map((c) => c.name).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => (c.name === 'bot_id' ? 5 : c.type === 'INTEGER' ? 1 : 'x')));
  }
  eraseSvcBotRows(db, 5);
  assert.deepEqual(withBot.filter((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE bot_id = 5`).get().n), []);
  db.close();
});
