// 하는 중에 지우거나 끊었을 때(보안 검토 2026-12-23): 바깥 서비스에 답을 보내거나 웹훅·Slack 앱을 만드는 사이에 봇·연결·계정을 지우면
//   · 우리 쪽에 지운 것의 줄이 다시 생기지 않아요
//   · 바깥에 임자 없는 웹훅·앱이 남지 않아요. 바깥이 거절해 남으면 번호만 운영자 로그에 적어요(토큰은 적지 않음)
//   · 연결로 온 일만 멈추고, 직접 만든 받는 주소로 온 일은 그대로예요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SVC_LEASE_MS } from '../src/svcBots.js';
import { DEVICE, JIRA_TOKEN, PAT, svcWorld } from './support/svcWorld.mjs';
import { counts, leftovers } from './support/leftovers.mjs';
import { ghPayload as GH } from './support/fakeGithub.js';
import { glPayload as GL } from './support/fakeGitlab.js';
import { jiraPayload as JR } from './support/fakeJira.js';

const HOUR = 3600e3;
const world = (name, fn) => test(name, async () => { const w = await svcWorld(); try { await fn(w); } finally { await w.close(); } });
const erase = (w) => w.srv.eraseAccount(w.ID.gone, new Date(w.now).toISOString());
const inbox = (w, bot) => w.rows('SELECT kind, source, state FROM svc_bot_inbox WHERE bot_id = ? ORDER BY rowid', bot);
const runs = (w, bot) => w.rows('SELECT kind, state, error FROM svc_bot_runs WHERE bot_id = ? ORDER BY id', bot);
/** GitLab 댓글로 봇을 불러 그 일을 받아 와요 → 받은 요청 */
async function running(w, bot, handle, id = 6101) {
  await w.gl.deliver(GL.note({ body: `/ohabout ${handle} 봐 줘`, id, sender: GL.user(11, 'kim') }));
  await w.idle();
  return w.claim();
}

for (const way of ['봇에서 빼기', '연결 끊기']) {
  world(`받는 주소와 연결을 함께 쓰는 봇: ${way}를 해도 받는 주소로 온 일은 그대로예요(GitHub·GitLab·Jira)`, async (w) => {
    const inst = await w.github();
    const conn = { github: w.ID.gh, gitlab: await w.gitlab(), jira: await w.jira() };
    const scope = { github: 'owner/api', gitlab: 'acme/api', jira: 'SHOP' };
    const call = {
      github: () => w.gh.deliver('issue_comment', GH.comment({ body: `@${w.gh.st.app.slug} both-github 봐 줘`, sender: GH.user(101, 'kim'), installation: inst, commentId: 9001, number: 41 })),
      gitlab: () => w.gl.deliver(GL.note({ body: '/ohabout both-gitlab 봐 줘', id: 6101, sender: GL.user(11, 'kim') })),
      jira: () => w.jr.deliver(JR.comment({ by: JR.user('acc-kim', '김주인'), body: '/ohabout both-jira 봐 줘', id: '30101', site: w.urls.jr })),
    };
    const direct = {
      github: [{ action: 'opened', issue: { number: 1, title: '다른 곳 이슈', html_url: 'https://github.com/else/where/issues/1', user: { id: 1, login: 'x' } }, repository: { full_name: 'else/where', private: true }, sender: { id: 1, login: 'x' } }, { 'X-GitHub-Event': 'issues' }],
      gitlab: [GL.issue({ proj: GL.project(99, 'else/where') }), { 'X-Gitlab-Event': 'Issue Hook' }],
      jira: [JR.created({ key: 'ELSE-1' }), {}],
    };
    for (const id of ['github', 'gitlab', 'jira']) {
      const bot = await w.bot(`함께 ${id}`, `both-${id}`);
      await w.put(bot, id, { connectionId: conn[id], scopes: [scope[id]] });
      const { hook } = await w.ok('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'webhook', preset: id });
      const got = await w.toHook(hook, id, ...direct[id]);
      assert.equal(got.queued, true, `${id} ${JSON.stringify(got)}`);
      await call[id]();
      await w.idle();
      assert.deepEqual(inbox(w, bot).map((i) => `${i.kind}:${i.source}`), [`webhook:${id}`, `ext:${id}`], id);
      if (way === '봇에서 빼기') await w.ok('DELETE', `/api/svc-bots/${bot}/connectors/${id}`);
      else await w.ok('DELETE', `/api/svc-connect/connections/${conn[id]}`, null, id === 'github' ? 'boss' : 'gone');
      await w.idle();
      assert.deepEqual(inbox(w, bot), [{ kind: 'webhook', source: id, state: 'queued' }], id);
      assert.deepEqual(runs(w, bot), [{ kind: 'webhook', state: 'waiting_mac', error: '' }, { kind: 'ext', state: 'cancelled', error: 'disconnected' }], id);
      assert.deepEqual(w.rows('SELECT kind, state, paused_by FROM svc_bot_triggers WHERE bot_id = ?', bot), [{ kind: 'webhook', state: 'on', paused_by: '' }], id);
      const i = await w.claim();
      assert.equal(i.runId, w.rows("SELECT id FROM svc_bot_runs WHERE bot_id = ? AND kind = 'webhook'", bot)[0].id);
      // 그 일이 실패하면 그 서비스를 끊었어도 다시 할 수 있게 남아요
      await w.ok('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, leaseToken: i.leaseToken, result: 'failed', error: 'ai_failed' });
      assert.deepEqual(inbox(w, bot), [{ kind: 'webhook', source: id, state: 'kept' }], id);
    }
  });
}

for (const [how, end] of [
  ['Mac 이 답 없이 끊겨 임대가 끝나도', (w) => { w.now += SVC_LEASE_MS + 1; w.srv.svcTick(w.now); }],
  ['Mac 이 일을 돌려놓아도', (w, i) => w.ok('POST', `/api/svc-bots/inbox/${i.id}/release`, { device: DEVICE, leaseToken: i.leaseToken })],
]) {
  world(`하는 중에 연결을 끊은 일은 ${how} 다시 하지 않아요`, async (w) => {
    const conn = await w.gitlab();
    const bot = await w.bot('봇', 'bot-a');
    await w.put(bot, 'gitlab', { connectionId: conn, scopes: ['acme/api'] });
    const i = await running(w, bot, 'bot-a');
    await w.ok('DELETE', `/api/svc-connect/connections/${conn}`);
    await end(w, i);
    assert.deepEqual([inbox(w, bot), runs(w, bot)], [[], [{ kind: 'ext', state: 'cancelled', error: 'disconnected' }]]);
    assert.equal(await w.claim(), undefined);
    // 다른 연결로 다시 붙여도 끊은 연결의 일은 되살아나지 않아요
    const next = await w.gitlab();
    await w.put(bot, 'gitlab', { connectionId: next, scopes: ['acme/api'] });
    const again = await running(w, bot, 'bot-a', 6102);
    await w.ok('DELETE', `/api/svc-connect/connections/${next}`);
    await w.put(bot, 'gitlab', { connectionId: await w.gitlab(), scopes: ['acme/api'] });
    await end(w, again);
    assert.equal(await w.claim(), undefined);
    // 연결이 그대로면 예전처럼 다시 줄을 서요
    const live = await running(w, bot, 'bot-a', 6103);
    await end(w, live);
    assert.equal((await w.claim())?.id, live.id);
  });
}

const CUTS = { '봇 삭제': (w, bot) => w.ok('DELETE', `/api/svc-bots/${bot}`), '연결 끊기': (w, bot, conn) => w.ok('DELETE', `/api/svc-connect/connections/${conn}`), '계정 삭제': (w) => erase(w) };
for (const [how, cut] of Object.entries(CUTS)) {
  world(`답을 보내는 중에 ${how}: 지운 것의 기록이 다시 생기지 않아요`, async (w) => {
    const conn = await w.gitlab();
    const bot = await w.bot('봇', 'bot-a');
    await w.put(bot, 'gitlab', { connectionId: conn, scopes: ['acme/api'] });
    const i = await running(w, bot, 'bot-a');
    // 목록 밖 사람에게 보내는 안내 글도 같은 때에 나가고 있어요
    const held = w.hold(w.gl, /^POST .*\/notes$/);
    const reply = w.ask('POST', `/api/svc-bots/runs/${i.runId}/reply`, { body: '고쳤어요', leaseToken: i.leaseToken });
    await held.came();
    await w.gl.deliver(GL.note({ body: '/ohabout bot-a 나도', id: 6200, iid: 8, sender: GL.user(71, 'gl-outsider') }));
    await cut(w, bot, conn);
    held.free();
    const r = await reply;
    await w.idle();
    const left = leftovers(w.srv.db, { bots: how === '연결 끊기' ? [] : [bot], conns: [conn], users: how === '계정 삭제' ? [w.ID.gone] : [], words: how === '연결 끊기' ? [] : ['gl-outsider'] });
    assert.deepEqual(counts(left), how === '봇 삭제' ? { svc_bots: 1, svc_connections: 1, svc_ext_deliveries: 2 } : how === '연결 끊기' ? { svc_bot_connectors: 1 } : {});
    if (how === '연결 끊기') assert.deepEqual([r.status, runs(w, bot)[0].state], [200, 'running'], '보낸 답은 그 실행에 적혀요');
    else assert.equal(r.status, how === '봇 삭제' ? 404 : r.status);
  });
  for (const [name, provider, connect, match, scopes, made] of [
    ['GitLab 웹훅', 'gitlab', (w) => w.gitlab(), /^POST .*\/hooks$/, ['acme/api'], (w) => w.gl.st.hooks.length],
    ['Jira 웹훅', 'jira', (w) => w.jira(), /^POST .*\/webhook$/, ['SHOP'], (w) => w.jr.st.hooks.length],
    ['Slack 앱', 'slack', (w) => w.slack(), /^apps\.manifest\.create$/, undefined, (w) => w.apps()],
    ['Slack 앱 설정', 'slack', (w) => w.slack(), /^apps\.manifest\.update$/, undefined, (w) => w.apps()],
  ]) {
    world(`${name}을 만드는 중에 ${how}: 바깥에 남기지 않고, 우리 줄도 없고, 서버 오류가 아니에요`, async (w) => {
      const conn = await connect(w);
      const bot = await w.bot('봇', 'bot-a');
      const held = w.hold({ gitlab: w.gl, jira: w.jr, slack: w.sl }[provider], match, { after: provider === 'slack' });
      const put = w.ask('PUT', `/api/svc-bots/${bot}/connectors/${provider}`, { connectionId: conn, ...(scopes ? { scopes } : {}) });
      await held.came();
      await cut(w, bot, conn);
      await w.idle();
      held.free();
      const r = await put;
      await w.idle();
      assert.equal(made(w), 0, '바깥에 남은 것');
      assert.deepEqual([r.status, r.error?.code], how === '봇 삭제' ? [404, 'no_svc_bot'] : how === '연결 끊기' ? [409, 'connection_gone'] : [r.status, r.error?.code]);
      assert.ok(r.status < 500, String(r.status));
      w.srv.svcTick(w.now + 2 * HOUR);
      assert.deepEqual(counts(leftovers(w.srv.db, { bots: how === '연결 끊기' ? [] : [bot], conns: how === '봇 삭제' ? [] : [conn], users: how === '계정 삭제' ? [w.ID.gone] : [] })), how === '연결 끊기' ? { svc_bot_connectors: 1 } : {});
      assert.deepEqual(w.rows('SELECT * FROM svc_ext_hooks'), []);
    });
  }
}

world('연결을 확인하는 중에 계정을 지우면 그 사람의 연결도 외부 계정도 저장하지 않아요', async (w) => {
  for (const [fake, match, send] of [
    [w.gl, /^GET .*\/user$/, () => w.ask('POST', '/api/svc-connect/gitlab', { baseUrl: w.urls.gl, token: PAT })],
    [w.jr, /^GET .*\/myself$/, () => w.ask('POST', '/api/svc-connect/jira', { site: w.urls.jr, flavor: 'cloud', email: 'gone@example.com', token: JIRA_TOKEN })],
    [w.sl, /^auth\.test$/, () => w.ask('POST', '/api/svc-connect/slack', { token: w.sl.configToken('U0KIM') })],
  ]) { const held = w.hold(fake, match); w.waits = [...(w.waits || []), { held, answer: send() }]; await held.came(); }
  erase(w);
  for (const { held, answer } of w.waits) { held.free(); assert.ok((await answer).status < 500); }
  assert.deepEqual(counts(leftovers(w.srv.db, { users: [w.ID.gone] })), {});
});

world('GitHub 계정을 잇는 중에 관리자가 앱을 끊거나 계정을 지우면 설치 기록이 남지 않아요', async (w) => {
  await w.github();
  for (const cut of [() => w.ok('DELETE', `/api/svc-connect/connections/${w.ID.gh}`, null, 'boss'), () => erase(w)]) {
    if (!w.rows("SELECT id FROM svc_connections WHERE provider = 'github'").length) await w.github();
    const held = w.hold(w.gh, /^GET .*\/user\/installations\/\d+\/repositories$/);
    const page = w.browser.browse((await w.ok('POST', '/api/svc-connect/github/install', {})).url);
    await held.came();
    await cut();
    held.free();
    await page;
    await w.idle();
    assert.deepEqual(w.rows('SELECT account FROM svc_gh_installs WHERE user_id = ? OR connection_id NOT IN (SELECT id FROM svc_connections)', w.ID.gone), []);
  }
  assert.deepEqual(counts(leftovers(w.srv.db, { users: [w.ID.gone] })), {});
});

world('봇 삭제가 되돌아가면 Slack 앱도 GitLab 웹훅도 그대로예요', async (w) => {
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'slack', { connectionId: await w.slack() });
  await w.put(bot, 'gitlab', { connectionId: await w.gitlab(), scopes: ['acme/api'] });
  w.srv.db.exec("CREATE TRIGGER full BEFORE UPDATE OF deleted_at ON svc_bots BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  assert.equal((await w.ask('DELETE', `/api/svc-bots/${bot}`)).status, 500);
  await w.idle();
  assert.deepEqual([w.apps(), w.gl.st.hooks.length], [1, 1]);
  w.srv.db.exec('DROP TRIGGER full; CREATE TRIGGER full BEFORE DELETE ON svc_bot_connectors BEGIN SELECT RAISE(ABORT, \'disk full\'); END');
  assert.equal((await w.ask('DELETE', `/api/svc-bots/${bot}/connectors/slack`)).status, 500);
  await w.idle();
  assert.equal(w.apps(), 1);
  w.srv.db.exec('DROP TRIGGER full');
  await w.ok('DELETE', `/api/svc-bots/${bot}`);
  await w.idle();
  assert.deepEqual([w.apps(), w.gl.st.hooks.length], [0, 0]);
});

world('Slack 연결을 끊는 중에 다시 연결해도 새로 만든 앱은 그대로예요', async (w) => {
  const bot = await w.bot('봇', 'bot-a');
  const first = await w.slack();
  await w.put(bot, 'slack', { connectionId: first });
  const held = w.hold(w.sl, /^apps\.manifest\.delete$/);
  const bye = w.ask('DELETE', `/api/svc-connect/connections/${first}`);
  await held.came();
  const next = await w.slack();
  const again = await w.put(bot, 'slack', { connectionId: next });
  assert.ok(again.setup.installUrl, JSON.stringify(again.setup));
  held.free();
  assert.equal((await bye).status, 200);
  await w.idle();
  const app = [...w.sl.st.apps.values()].find((a) => !a.deleted);
  assert.equal(w.apps(), 1);
  assert.deepEqual(w.rows('SELECT connection_id, ext_app FROM svc_bot_connectors'), [{ connection_id: next, ext_app: app.id }]);
  assert.equal(w.srv.svcConnect.openConnectorSecret(bot, 'slack').appId, app.id);
});

world('연결을 끊으면 그 서비스의 [늘 허용]과 부른 바깥 사람 번호도 지워요. 다른 서비스 것과 메일 허용은 남아요', async (w) => {
  const gl = await w.gitlab();
  const sl = await w.slack();
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'gitlab', { connectionId: gl, scopes: ['acme/api'] });
  await w.browser.browse((await w.put(bot, 'slack', { connectionId: sl })).setup.installUrl);
  const { ext_app: app } = w.rows("SELECT ext_app FROM svc_bot_connectors WHERE provider = 'slack'")[0];
  w.sl.invite(app, 'C0ENG');
  await w.sl.say({ channel: 'C0ENG', user: 'U0LEE', text: `<@${w.srv.svcConnect.openConnectorSecret(bot, 'slack').botUserId}> 봐 줘` });
  await w.gl.deliver(GL.note({ body: '/ohabout bot-a 봐 줘', id: 6101, sender: GL.user(71, 'gl-outsider') }));
  await w.idle();
  for (const a of (await w.ok('GET', '/api/svc-bots/ext-asks')).asks) await w.ok('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'always' });
  const list = () => JSON.parse(w.rows('SELECT ext_ask_list FROM svc_bots WHERE id = ?', bot)[0].ext_ask_list);
  await w.ok('PATCH', `/api/svc-bots/${bot}`, { extAskList: [...list(), { provider: 'email', email: 'friend@example.com' }] });
  assert.deepEqual(list().map((e) => e.provider).sort(), ['email', 'gitlab', 'slack']);
  const slackRun = () => JSON.parse(w.rows("SELECT ext_ref FROM svc_bot_runs WHERE source = 'slack'")[0].ext_ref);
  assert.equal(slackRun().target.user, 'U0LEE');
  await w.ok('DELETE', `/api/svc-connect/connections/${sl}`);
  assert.deepEqual(list().map((e) => e.provider).sort(), ['email', 'gitlab']);
  assert.deepEqual([slackRun().target.user, slackRun().target.channel], [undefined, 'C0ENG']);
  assert.deepEqual(leftovers(w.srv.db, { words: ['U0LEE'] }).svc_bot_runs, undefined);
  await w.ok('DELETE', `/api/svc-bots/${bot}/connectors/gitlab`);
  assert.deepEqual(list(), [{ provider: 'email', email: 'friend@example.com' }]);
});

world('계정을 지울 때 바깥 서비스가 거절해 남은 것은 번호만 운영자 로그에 적어요', async (w) => {
  const bot = await w.bot('봇 이름 표시', 'bot-a');
  await w.put(bot, 'gitlab', { connectionId: await w.gitlab(), scopes: ['acme/api'] });
  await w.put(bot, 'jira', { connectionId: await w.jira(), scopes: ['SHOP'] });
  await w.put(bot, 'slack', { connectionId: await w.slack() });
  const hook = w.gl.st.hooks[0].id;
  const site = w.jr.st.hooks[0].id;
  const app = [...w.sl.st.apps.keys()][0];
  w.gl.st.failNext.push({ match: /^DELETE .*\/hooks\//, status: 403 });
  w.jr.st.failNext.push({ match: /^DELETE .*\/webhook\//, status: 500 });
  w.sl.st.failNext.push({ method: 'apps.manifest.delete', error: 'internal_error' });
  assert.equal(erase(w), true);
  await w.idle();
  const lines = w.logs.map((l) => JSON.parse(l)).filter((l) => l.msg === 'svc_outside_left');
  assert.deepEqual(lines.map((l) => [l.level, l.provider, l.ids]).sort(), [['warn', 'gitlab', [`7/${hook}`]], ['warn', 'jira', [String(site)]], ['warn', 'slack', [app]]]);
  const text = JSON.stringify(lines);
  for (const secret of [PAT, JIRA_TOKEN, 'xoxe', '봇 이름 표시', 'gone@example.com', 'acme/api']) assert.ok(!text.includes(secret), secret);
  // 이미 없는 것은 남은 것이 아니에요
  assert.ok(!w.logs.some((l) => l.includes('svc_tick_failed')));
});

world('저장한 고른 곳·허용 목록이 깨져 있어도 정리와 계정 삭제가 멈추지 않아요', async (w) => {
  const conn = await w.gitlab();
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'gitlab', { connectionId: conn, scopes: ['acme/api'] });
  const db = w.srv.db;
  const pr = db.prepare("INSERT INTO svc_gh_pr_state (connection_id, repo, repo_id, number, title, state, updated_at) VALUES (?, ?, ?, ?, '제목', 'open', ?)");
  pr.run(conn, 'acme/api', 7, 1, w.now);
  pr.run(conn, 'acme/none', 70, 2, w.now);
  const other = (await w.ok('POST', '/api/svc-bots', { name: '남', handle: 'other-bot', hostDevice: 'mac-b' }, 'boss')).bot.id;
  db.prepare("INSERT INTO svc_bot_connectors (bot_id, provider, connection_id, owner_id, scopes, created_at, updated_at) VALUES (?, 'gitlab', ?, ?, '[\"acme/', ?, ?)").run(other, conn, w.ID.boss, w.now, w.now);
  db.prepare("UPDATE svc_bots SET ask_list = '[1,', ext_ask_list = '{' WHERE id = ?").run(other);
  db.prepare("INSERT INTO svc_bot_runs (bot_id, owner_id, kind, source, state, created_at, ended_at, ext_ref) VALUES (?, ?, 'ext', 'gitlab', 'done', ?, ?, '{\"target\"')").run(bot, w.ID.gone, w.now, w.now);
  w.srv.svcTick(w.now);
  assert.deepEqual(w.rows('SELECT repo FROM svc_gh_pr_state'), [{ repo: 'acme/api' }]);
  await w.ok('DELETE', `/api/svc-bots/${bot}/connectors/gitlab`);
  assert.equal(erase(w), true);
  assert.deepEqual(counts(leftovers(db, { users: [w.ID.gone] })), {});
});

// ---------- 웹훅을 만들고 고치고 지우는 일이 겹칠 때(보안 검토 2차): 남는 웹훅은 하나이고, 지금 고른 것을 모두 받아요

/** 맞는 요청 가운데 첫 하나만 붙들어요 */
const first = (re) => { let seen = false; return { test: (s) => { if (seen || !re.test(s)) return false; seen = true; return true; } }; };
const jqlOf = (h) => h.filters['issue-related-events-section'];
/** 우리 줄과 바깥에 남은 웹훅이 같은 하나인지 봐요 → 그 웹훅 */
const oneHook = (w, fake) => {
  assert.equal(fake.st.hooks.length, 1, '바깥에는 하나만');
  assert.deepEqual(w.rows('SELECT hook_id, state FROM svc_ext_hooks'), [{ hook_id: String(fake.st.hooks[0].id), state: 'ok' }]);
  return fake.st.hooks[0];
};
const withOps = async (w) => { w.jr.st.projects.set('OPS', { id: '9', key: 'OPS', name: '운영' }); return w.jira(); };
const putJira = (w, bot, conn, scopes) => w.ask('PUT', `/api/svc-bots/${bot}/connectors/jira`, { connectionId: conn, scopes });

for (const [name, match] of [['처음 저장이 늦게 끝나도', first(/^POST .*\/webhook$/)], ['둘 다 함께 끝나도', /^POST .*\/webhook$/]]) {
  world(`Jira 프로젝트를 이어서 두 번 저장하면 ${name} 웹훅은 하나이고 두 프로젝트를 모두 받아요`, async (w) => {
    const conn = await withOps(w);
    const bot = await w.bot('봇', 'bot-a');
    const held = w.hold(w.jr, match);
    const one = putJira(w, bot, conn, ['SHOP']);
    await held.came();
    const two = putJira(w, bot, conn, ['SHOP', 'OPS']);
    for (let n = 0; n < 200 && w.rows('SELECT scopes FROM svc_bot_connectors')[0]?.scopes !== '["SHOP","OPS"]'; n += 1) await new Promise((r) => setTimeout(r, 5));
    held.free();
    const [a, b] = await Promise.all([one, two]);
    assert.deepEqual([a.status, b.status, b.setup.hook.state], [200, 200, 'ok']);
    assert.equal(jqlOf(oneHook(w, w.jr)), 'project in (OPS, SHOP)');
  });
}

world('Jira 웹훅: 먼저 보낸 고치기가 늦게 닿아도 지금 고른 프로젝트로 맞춰요', async (w) => {
  const conn = await withOps(w);
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'jira', { connectionId: conn, scopes: ['OPS'] });
  const held = w.hold(w.jr, first(/^PUT .*\/webhook\//));
  const one = putJira(w, bot, conn, ['SHOP']);
  await held.came();
  assert.equal((await putJira(w, bot, conn, ['SHOP', 'OPS'])).status, 200);
  held.free();
  assert.equal((await one).status, 200);
  assert.equal(jqlOf(oneHook(w, w.jr)), 'project in (OPS, SHOP)');
});

world('Jira 웹훅: 고치는 사이마다 고른 것이 바뀌어도 끝없이 다시 보내지 않아요', async (w) => {
  const conn = await withOps(w);
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'jira', { connectionId: conn, scopes: ['OPS'] });
  let sent = 0;
  const held = w.hold(w.jr, { test: (s) => { if (!/^PUT .*\/webhook\//.test(s)) return false; sent += 1; w.srv.db.prepare('UPDATE svc_bot_connectors SET scopes = ?').run(JSON.stringify([sent % 2 ? 'SHOP' : 'OPS'])); return false; } });
  assert.equal((await putJira(w, bot, conn, ['SHOP', 'OPS'])).status, 200);
  held.free();
  assert.ok(sent >= 2 && sent <= 4, String(sent));
});

for (const [name, fake, provider, scopes, connect, asked] of [
  ['Jira', (w) => w.jr, 'jira', ['SHOP'], (w) => w.jira(), /^PUT .*\/webhook\//],
  ['GitLab', (w) => w.gl, 'gitlab', ['acme/api'], (w) => w.gitlab(), /^GET .*\/hooks\//],
]) {
  world(`${name} 웹훅을 확인하는 사이 빼고 다시 넣어도 남는 웹훅은 새것 하나예요`, async (w) => {
    const conn = await connect(w);
    const bot = await w.bot('봇', 'bot-a');
    await w.put(bot, provider, { connectionId: conn, scopes });
    const slow = w.hold(fake(w), first(asked), { after: true });
    const one = w.ask('PUT', `/api/svc-bots/${bot}/connectors/${provider}`, { connectionId: conn, scopes });
    await slow.came();
    await w.ok('DELETE', `/api/svc-bots/${bot}/connectors/${provider}`);
    const make = w.hold(fake(w), first(/^POST .*\/(webhook|hooks)$/));
    const two = w.ask('PUT', `/api/svc-bots/${bot}/connectors/${provider}`, { connectionId: conn, scopes });
    await make.came();
    slow.free();
    await one;
    make.free();
    assert.equal((await two).status, 200);
    await w.idle();
    oneHook(w, fake(w));
  });

  world(`${name} 웹훅을 만드는 사이 비밀값을 바꾸면 새 비밀값으로 맞춰요`, async (w) => {
    const conn = await connect(w);
    const bot = await w.bot('봇', 'bot-a');
    const held = w.hold(fake(w), first(/^POST .*\/(webhook|hooks)$/));
    const put = w.ask('PUT', `/api/svc-bots/${bot}/connectors/${provider}`, { connectionId: conn, scopes });
    await held.came();
    await w.ok('POST', `/api/svc-connect/${provider}/${conn}/secret`, {});
    held.free();
    assert.equal((await put).status, 200);
    const h = oneHook(w, fake(w));
    assert.ok((await call(w, name, conn)) < 300, '새 비밀값으로 온 소식을 받아요');
    w.now += 11 * 60e3; // 옛 비밀값을 받아 주는 시간이 지나도
    assert.ok((await call(w, name, conn)) < 300, String(h.id));
  });

  world(`${name} 웹훅을 확인하지 못했으면 버리지 않고 두었다가, 다시 누를 때 그 웹훅을 이어 써요`, async (w) => {
    const conn = await connect(w);
    const bot = await w.bot('봇', 'bot-a');
    await w.put(bot, provider, { connectionId: conn, scopes });
    const id = fake(w).st.hooks[0].id;
    fake(w).st.failNext.push({ match: asked, status: 502 });
    const r = await w.put(bot, provider, { connectionId: conn, scopes });
    assert.equal((r.setup.hook || r.setup.hooks[0]).state, 'failed');
    await w.ok('POST', `/api/svc-connect/${provider}/${conn}/${provider === 'jira' ? 'hook' : 'hooks'}`, provider === 'jira' ? {} : { project: 'acme/api' });
    assert.equal(oneHook(w, fake(w)).id, id);
    // 바깥에서 지운 것이면 새로 만들어요
    fake(w).st.hooks.length = 0;
    await w.put(bot, provider, { connectionId: conn, scopes });
    assert.notEqual(oneHook(w, fake(w)).id, id);
  });
}
/** 바깥에 남은 웹훅의 비밀값으로 우리 서버에 소식을 보내요 → HTTP 상태 */
async function call(w, name) {
  const r = name === 'Jira' ? await w.jr.deliver(JR.created({ key: 'SHOP-9' })) : await w.gl.deliver(GL.issue({}));
  return r?.status ?? r;
}

for (const [how, cut] of Object.entries({
  '봇 삭제': (w, bot) => w.ask('DELETE', `/api/svc-bots/${bot}`), '봇에서 빼기': (w, bot) => w.ask('DELETE', `/api/svc-bots/${bot}/connectors/gitlab`),
  '고른 프로젝트 빼기': (w, bot, conn) => w.ask('PUT', `/api/svc-bots/${bot}/connectors/gitlab`, { connectionId: conn, scopes: [] }),
})) {
  world(`GitLab 웹훅을 거두는 중(${how})에 다른 봇이 고른 프로젝트의 웹훅은 지우지 않아요`, async (w) => {
    const conn = await w.gitlab();
    const [a, b] = [await w.bot('봇 가', 'bot-a'), await w.bot('봇 나', 'bot-b')];
    await w.put(a, 'gitlab', { connectionId: conn, scopes: ['acme/api', 'acme/sub/web'] });
    const held = w.hold(w.gl, /^DELETE .*\/projects\/7\/hooks/); // 첫 프로젝트의 웹훅 지우기가 느려요
    const act = cut(w, a, conn);
    await held.came();
    assert.equal((await w.put(b, 'gitlab', { connectionId: conn, scopes: ['acme/sub/web'] })).setup.hooks[0].state, 'ok');
    held.free();
    assert.equal((await act).status, 200);
    await w.idle();
    assert.deepEqual(w.rows('SELECT scope, state FROM svc_ext_hooks'), [{ scope: 'acme/sub/web', state: 'ok' }]);
    assert.equal(String(oneHook(w, w.gl).id), w.rows('SELECT hook_id FROM svc_ext_hooks')[0].hook_id);
  });
}

// ---------- 멈춘 까닭과 주인에게 보이는 것(보안 검토 2차)

const roomOf = async (w, bot, who = 'boss') => {
  const id = (await w.ok('POST', '/api/rooms', { title: '함께 쓰는 채널', visibility: 'private', ai: 'claude', invite: [{ userId: w.ID[who] }] })).room.id;
  await w.ok('POST', `/api/rooms/${id}/join`, { ai: 'claude', role: '개발' }, who);
  await w.ok('PUT', `/api/rooms/${id}/svc-bots/mine`, { botId: bot });
  return id;
};
for (const [how, act, why] of [
  ['주인이 채널에서 나가면', (w, room) => w.ok('POST', `/api/rooms/${room}/leave`, {}), 'left_room'],
  ['주인을 채널에서 내보내면', (w, room) => w.ok('DELETE', `/api/rooms/${room}/members/${w.ID.gone}`, null, 'boss'), 'left_room'],
  ['채널에서 봇만 빼면', (w, room, bot) => w.ok('DELETE', `/api/rooms/${room}/svc-bots/${bot}`), 'unplaced'],
]) {
  world(`그 채널에서 하던 봇의 일이 멈춘 까닭: ${how} ${why}`, async (w) => {
    const bot = await w.bot('봇', 'bot-a');
    const room = await roomOf(w, bot);
    if (how.includes('내보내면')) w.srv.db.prepare("UPDATE rooms SET created_by = ? WHERE id = ?").run(w.ID.boss, room);
    await w.ok('POST', `/api/svc-bots/${bot}/ask`, { kind: 'manual', roomId: room });
    await act(w, room, bot);
    assert.deepEqual(runs(w, bot), [{ kind: 'manual', state: 'cancelled', error: why }]);
  });
}

world('바깥 서비스에서 부른 사람이 탈퇴해도 그가 회원이었는지 주인에게 알리지 않아요', async (w) => {
  const conn = await w.jira();
  w.jr.cloudAuth('boss@example.com', 'ATATT3xFfGF0-boss-token-0055', 'acc-lee', true);
  await w.ok('POST', '/api/svc-connect/jira/link', { site: w.urls.jr, flavor: 'cloud', email: 'boss@example.com', token: 'ATATT3xFfGF0-boss-token-0055' }, 'boss');
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP'] });
  await w.jr.deliver(JR.comment({ by: JR.user('acc-lee', '바깥 이씨'), body: '/ohabout bot-a 봐 줘' }));
  await w.idle();
  for (const a of (await w.ok('GET', '/api/svc-bots/ext-asks')).asks) await w.ok('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'once' });
  assert.deepEqual(w.rows('SELECT kind, state, asker_id FROM svc_bot_runs'), [{ kind: 'ext', state: 'waiting_mac', asker_id: w.ID.boss }]);
  w.srv.eraseAccount(w.ID.boss, new Date(w.now).toISOString());
  assert.deepEqual(runs(w, bot), [{ kind: 'ext', state: 'cancelled', error: '' }]);
});

for (const [name, provider, connect, fill] of [
  ['GitHub', 'github', async (w) => { await w.github(); return w.ID.gh; }, 'owner/api'], ['GitLab', 'gitlab', (w) => w.gitlab(), 'acme/api'],
]) {
  world(`기다리는 PR 은 지금 고른 저장소 것만 보여요(${name}): 다른 봇이 아직 보고 있어도, 뺀 저장소의 제목은 보이지 않아요`, async (w) => {
    const conn = await connect(w);
    const [a, b] = [await w.bot('봇 가', 'bot-a'), await w.bot('봇 나', 'bot-b')];
    for (const x of [a, b]) await w.put(x, provider, { connectionId: conn, scopes: [fill] });
    const id = JSON.parse(w.rows('SELECT scope_ids FROM svc_bot_connectors WHERE bot_id = ?', a)[0].scope_ids)[fill];
    w.srv.db.prepare("INSERT INTO svc_gh_pr_state (connection_id, repo, repo_id, number, title, url, state, ci, ci_at, updated_at) VALUES (?, ?, ?, 41, '비밀 제목', '', 'open', 'failed', ?, ?)").run(conn, fill, Number(id), w.now, w.now);
    const ref = JSON.stringify({ provider, connectionId: conn, ...(provider === 'github' ? { thread: `github:${fill}#41`, target: { repo: fill, repoId: id, number: 41 } } : { thread: `gitlab:${fill}!41`, target: { project: fill, projectId: id, iid: 41, noteable: 'mr' } }) });
    w.srv.db.prepare("INSERT INTO svc_bot_runs (bot_id, owner_id, kind, source, state, created_at, ended_at, ext_ref) VALUES (?, ?, 'ext', ?, 'done', ?, ?, ?)").run(a, w.ID.gone, provider, w.now, w.now, ref);
    const titles = async () => (await w.ok('GET', `/api/svc-bots/${a}/${provider}`)).waiting.map((p) => p.title);
    assert.deepEqual(await titles(), ['비밀 제목']);
    await w.put(a, provider, { connectionId: conn, scopes: [] });
    assert.equal(w.rows('SELECT title FROM svc_gh_pr_state').length, 1, '다른 봇이 보고 있어 줄은 남아요');
    assert.deepEqual(await titles(), []);
    await w.ok('DELETE', `/api/svc-bots/${a}/connectors/${provider}`);
    assert.deepEqual(await titles(), []);
  });
}
