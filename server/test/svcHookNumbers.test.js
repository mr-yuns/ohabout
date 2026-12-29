// 바깥에 만든 웹훅의 번호를 잃지 않아요(보안 재검토 3차): 권한이 모자란 토큰·만료된 토큰·만든 답만 잃은 때를 지나도
//   · 우리 웹훅은 프로젝트(GitLab)나 사이트(Jira)에 하나뿐이고, 연결을 끊거나 쓰는 봇이 없어지면 바깥에 남지 않아요
//   · 지우지 못해 남으면 운영자 로그(svc_outside_left)에 적어요
//   · 받는 주소가 다른 웹훅은 우리 것이 아니라 건드리지 않아요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JIRA_TOKEN, PAT, PUBLIC, svcWorld } from './support/svcWorld.mjs';
import { glPayload as GL } from './support/fakeGitlab.js';
import { createFakeJira, jiraPayload as JR } from './support/fakeJira.js';

const world = (name, fn) => test(name, async () => { const w = await svcWorld(); try { await fn(w); } finally { await w.close(); } });
const LOW = 'glpat-gone-token-low-00001';
const NEXT = 'glpat-gone-token-new-00001';
const row = (w, provider) => w.rows('SELECT scope, hook_id, state FROM svc_ext_hooks WHERE provider = ? ORDER BY scope', provider);
const left = (w) => w.logs.filter((l) => l.includes('svc_outside_left')).flatMap((l) => JSON.parse(l.slice(l.indexOf('{'))).ids);
const filters = (jr) => jr.st.hooks.map((h) => h.filters['issue-related-events-section']);
const glToken = (w, id, token) => w.ok('POST', '/api/svc-connect/gitlab', { id, baseUrl: w.urls.gl, token });
const jrToken = (w, id, token) => w.ok('POST', '/api/svc-connect/jira', { id, site: w.urls.jr, flavor: 'cloud', email: 'gone@example.com', token });
const cut = async (w, conn) => { await w.ok('DELETE', `/api/svc-connect/connections/${conn}`); await w.idle(); };
/** 봇 하나를 GitLab 프로젝트에 */
async function onGitlab(w, scopes = ['acme/api']) {
  const conn = await w.gitlab();
  const bot = await w.bot('봇', 'bot-a');
  const { setup } = await w.put(bot, 'gitlab', { connectionId: conn, scopes });
  return { conn, bot, setup };
}
async function onJira(w, scopes = ['SHOP'], handle = 'bot-a') {
  const conn = await w.jira();
  const bot = await w.bot(`봇 ${handle}`, handle);
  const { setup } = await w.put(bot, 'jira', { connectionId: conn, scopes });
  return { conn, bot, setup };
}
/** Jira 토큰이 만료돼요 */
const expire = (w) => w.jr.st.auths.clear();

world('GitLab: 권한이 모자란 토큰을 거쳐도 웹훅은 하나이고, 끊으면 남지 않아요', async (w) => {
  const { conn } = await onGitlab(w);
  const [{ id }] = w.gl.st.hooks;
  w.gl.addToken(LOW, { user: 11, maintainer: false });
  w.gl.addToken(NEXT, { user: 11 });
  await glToken(w, conn, LOW);
  // 이미 받고 있는 웹훅이라 손으로 만들라고 하지 않아요
  assert.deepEqual(row(w, 'gitlab'), [{ scope: 'acme/api', hook_id: String(id), state: 'ok' }]);
  await glToken(w, conn, NEXT);
  const { hook } = await w.ok('POST', `/api/svc-connect/gitlab/${conn}/hooks`, { project: 'acme/api' });
  assert.deepEqual([hook.state, w.gl.st.hooks.map((h) => h.id)], ['ok', [id]]);
  await cut(w, conn);
  assert.deepEqual([w.gl.st.hooks.length, left(w)], [0, []]);
});

world('GitLab: 처음부터 권한이 없어 못 만든 웹훅은 바른 토큰을 넣으면 저절로 만들어요', async (w) => {
  w.gl.st.tokens.get(PAT).maintainer = false;
  const { conn, setup } = await onGitlab(w);
  assert.deepEqual([setup.hooks[0].state, w.gl.st.hooks.length], ['manual', 0]);
  w.gl.addToken(NEXT, { user: 11 });
  const { connection } = await glToken(w, conn, NEXT);
  assert.deepEqual([connection.hooks[0].state, w.gl.st.hooks.length], ['ok', 1]);
});

world('GitLab: 토큰이 끊긴 채 연결을 끊으면 지우지 못한 웹훅의 번호를 남겨요. 프로젝트가 보이지 않아도 지운 것으로 세지 않아요', async (w) => {
  const { conn } = await onGitlab(w, ['acme/api', 'acme/sub/web']);
  const ids = w.gl.st.hooks.map((h) => `${h.project}/${h.id}`);
  w.gl.st.tokens.get(PAT).projects = ['acme/api'];
  w.gl.st.tokens.get(PAT).maintainer = false;
  await cut(w, conn);
  assert.deepEqual([w.gl.st.hooks.length, left(w).sort()], [2, ids.sort()]);
});

world('GitLab: 토큰으로 프로젝트가 잠깐 보이지 않아도 웹훅 번호를 지키고, 웹훅이 정말 없어졌을 때만 새로 만들어요', async (w) => {
  const { conn } = await onGitlab(w);
  const [{ id }] = w.gl.st.hooks;
  const again = () => w.ok('POST', `/api/svc-connect/gitlab/${conn}/hooks`, { project: 'acme/api' });
  w.gl.st.tokens.get(PAT).projects = [];
  await again();
  assert.equal(row(w, 'gitlab')[0].hook_id, String(id));
  w.gl.st.tokens.get(PAT).projects = '*';
  await again();
  assert.deepEqual(w.gl.st.hooks.map((h) => h.id), [id]);
  w.gl.st.hooks.length = 0; // 누가 GitLab 에서 지웠어요
  assert.equal((await again()).hook.state, 'ok');
  assert.equal(w.gl.st.hooks.length, 1);
  assert.deepEqual(row(w, 'gitlab'), [{ scope: 'acme/api', hook_id: String(w.gl.st.hooks[0].id), state: 'ok' }]);
});

world('GitLab: 만든 답만 잃은 웹훅은 다시 누르면 이어 쓰고, 남아 있던 것은 거둬요. 남의 웹훅은 그대로예요', async (w) => {
  w.gl.st.loseNext.push(/^POST .*\/hooks$/);
  const { conn, setup } = await onGitlab(w);
  assert.deepEqual([setup.hooks[0].state, w.gl.st.hooks.length, row(w, 'gitlab')[0].hook_id], ['failed', 1, '']);
  const [ours] = w.gl.st.hooks;
  const url = `${PUBLIC}/hooks/gitlab/${conn}`;
  // 앞 버전이 잃어버린 것 하나, 주소가 비슷할 뿐인 남의 것 둘, 다른 프로젝트의 것 하나. 100개가 넘어도 찾아요
  const others = [{ url: `${url}0` }, { url: `${url}?from=me` }, { project: 8, url }, ...Array.from({ length: 120 }, (_, i) => ({ url: `https://ci.example.com/${i}` }))].map((h, i) => ({ id: 100 + i, project: 7, token: 'theirs', events: [], ...h }));
  w.gl.st.hooks.unshift(...others);
  w.gl.st.hooks.push({ id: 9001, project: 7, url, token: 'old', events: [] });
  ours.token = 'old-secret';
  const { hook } = await w.ok('POST', `/api/svc-connect/gitlab/${conn}/hooks`, { project: 'acme/api' });
  assert.equal(hook.state, 'ok');
  assert.deepEqual(w.gl.st.hooks.filter((h) => h.project === 7 && h.url === url).map((h) => h.id), [ours.id]);
  assert.deepEqual(w.gl.st.hooks.filter((h) => h.id < 1000), others);
  assert.equal(row(w, 'gitlab')[0].hook_id, String(ours.id));
  assert.equal((await w.gl.deliver(GL.push(), { token: ours.token, url })).status, 202, '지금 비밀값으로 맞춰요');
  await cut(w, conn);
  assert.deepEqual([w.gl.st.hooks, left(w)], [others, []]);
});

for (const how of ['연결 끊기', '봇에서 빼기', '봇 삭제', '계정 삭제']) for (const blind of [false, true]) {
  world(`만든 답만 잃은 채 ${how}: ${blind ? '찾아보지 못하면 남았을 수 있다고 적어요' : '찾아서 지워요'}(GitLab·Jira)`, async (w) => {
    w.gl.st.loseNext.push(/^POST .*\/hooks$/);
    w.jr.st.loseNext.push(/^POST .*\/webhook$/);
    const [gl, jr] = [await w.gitlab(), await w.jira()];
    const bot = await w.bot('봇', 'bot-a');
    await w.put(bot, 'gitlab', { connectionId: gl, scopes: ['acme/api'] });
    await w.put(bot, 'jira', { connectionId: jr, scopes: ['SHOP'] });
    assert.deepEqual([w.gl.st.hooks.length, w.jr.st.hooks.length, row(w, 'gitlab')[0].state, row(w, 'jira')[0].state], [1, 1, 'failed', 'failed']);
    if (blind) { w.gl.st.tokens.clear(); expire(w); }
    if (how === '연결 끊기') { await cut(w, gl); await cut(w, jr); }
    if (how === '봇에서 빼기') for (const p of ['gitlab', 'jira']) await w.ok('DELETE', `/api/svc-bots/${bot}/connectors/${p}`);
    if (how === '봇 삭제') await w.ok('DELETE', `/api/svc-bots/${bot}`);
    if (how === '계정 삭제') w.srv.eraseAccount(w.ID.gone, new Date(w.now).toISOString());
    for (let n = 0; n < 40 && (blind ? left(w).length < 2 : w.gl.st.hooks.length + w.jr.st.hooks.length); n += 1) await w.idle();
    assert.deepEqual([w.gl.st.hooks.length, w.jr.st.hooks.length], blind ? [1, 1] : [0, 0]);
    assert.deepEqual(left(w).sort(), blind ? ['7/?', `?/${jr}`].sort() : []);
  });
}

world('만든 답만 잃은 뒤 토큰의 권한이 낮아져 다시 눌러도 만들지 못하면 실패로 두고, 끊을 때 남았을 수 있다고 적어요(GitLab·Jira)', async (w) => {
  w.gl.st.loseNext.push(/^POST .*\/hooks$/);
  w.jr.st.loseNext.push(/^POST .*\/webhook$/);
  const [gl, jr] = [await w.gitlab(), await w.jira()];
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'gitlab', { connectionId: gl, scopes: ['acme/api'] });
  await w.put(bot, 'jira', { connectionId: jr, scopes: ['SHOP'] });
  for (const [fake, match] of [[w.gl, /\/hooks/], [w.jr, /\/webhook/]]) for (let i = 0; i < 20; i += 1) fake.st.failNext.push({ match, status: 403 });
  await w.ok('POST', `/api/svc-connect/gitlab/${gl}/hooks`, { project: 'acme/api' });
  await w.ok('POST', `/api/svc-connect/jira/${jr}/hook`, {});
  assert.deepEqual([row(w, 'gitlab')[0].state, row(w, 'jira')[0].state], ['failed', 'failed']);
  await cut(w, gl);
  await cut(w, jr);
  assert.deepEqual([w.gl.st.hooks.length, w.jr.st.hooks.length, left(w).sort()], [1, 1, ['7/?', `?/${jr}`].sort()]);
});

world('Jira: 토큰이 만료된 사이 다른 봇을 지워도 웹훅은 하나이고, 끊으면 남지 않아요', async (w) => {
  const { conn } = await onJira(w);
  const two = await w.bot('봇 나', 'bot-b');
  await w.put(two, 'jira', { connectionId: conn, scopes: ['SHOP'] });
  const [{ id }] = w.jr.st.hooks;
  expire(w);
  await w.ok('DELETE', `/api/svc-bots/${two}`);
  await w.idle();
  assert.deepEqual(row(w, 'jira'), [{ scope: 'site', hook_id: String(id), state: 'ok' }], '고칠 것이 없었으니 그대로');
  w.jr.cloudAuth('gone@example.com', `${JIRA_TOKEN}-new`, 'acc-kim', true);
  await jrToken(w, conn, `${JIRA_TOKEN}-new`);
  const { hook } = await w.ok('POST', `/api/svc-connect/jira/${conn}/hook`, {});
  assert.deepEqual([hook.state, w.jr.st.hooks.map((h) => h.id)], ['ok', [id]]);
  await cut(w, conn);
  assert.deepEqual([w.jr.st.hooks.length, left(w)], [0, []]);
});

world('Jira: 관리자가 아니게 된 토큰으로 프로젝트를 더하면 손으로 고치게 하고, 바른 토큰을 넣으면 그 웹훅을 이어 고쳐요', async (w) => {
  const { conn, bot } = await onJira(w);
  const [{ id }] = w.jr.st.hooks;
  for (const a of w.jr.st.auths.values()) a.admin = false;
  const { setup } = await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP', 'PPP'] });
  assert.deepEqual([setup.hook.state, setup.manual.jql], ['manual', 'project in (PPP, SHOP)']);
  assert.equal(row(w, 'jira')[0].hook_id, String(id));
  const state = async (key) => { await w.jr.deliver(JR.created({ key: `${key}-9`, site: w.urls.jr })); await w.idle(); return row(w, 'jira')[0].state; };
  assert.equal(await state('SHOP'), 'manual', '옛 프로젝트의 소식은 우리 옛 웹훅이 보낸 것일 수 있어요');
  assert.equal(await state('PPP'), 'ok', '새 프로젝트의 소식이 오면 손으로 고친 것이에요');
  w.jr.cloudAuth('gone@example.com', `${JIRA_TOKEN}-new`, 'acc-kim', true);
  await jrToken(w, conn, `${JIRA_TOKEN}-new`);
  assert.deepEqual([w.jr.st.hooks.map((h) => h.id), filters(w.jr), row(w, 'jira')[0].state], [[id], ['project in (PPP, SHOP)'], 'ok']);
  await cut(w, conn);
  assert.deepEqual([w.jr.st.hooks.length, left(w)], [0, []]);
});

world('Jira: 만든 답만 잃은 웹훅은 소식이 와도 실패로 두고, 프로젝트를 더하면 이어 써서 거르기까지 맞춰요', async (w) => {
  w.jr.st.loseNext.push(/^POST .*\/webhook$/);
  const { conn, bot, setup } = await onJira(w);
  assert.equal(setup.hook.state, 'failed');
  const [ours] = w.jr.st.hooks;
  w.jr.st.hooks.push({ id: 77, name: '남의 것', url: `${PUBLIC}/hooks/jira/${conn}1`, filters: {} }, { id: 78, name: '앞서 잃은 것', url: ours.url, filters: { 'issue-related-events-section': '' } });
  assert.equal((await w.jr.deliver(JR.created({ key: 'SHOP-9', site: w.urls.jr }), { url: ours.url, secret: ours.secret })).status, 202);
  await w.idle();
  assert.equal(row(w, 'jira')[0].state, 'failed');
  const r = await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP', 'PPP'] });
  assert.equal(r.setup.hook.state, 'ok');
  assert.deepEqual(w.jr.st.hooks.map((h) => [h.id, h.filters['issue-related-events-section']]), [[ours.id, 'project in (PPP, SHOP)'], [77, undefined]]);
  assert.equal(row(w, 'jira')[0].hook_id, String(ours.id));
  await cut(w, conn);
  assert.deepEqual([w.jr.st.hooks.map((h) => h.id), left(w)], [[77], []]);
});

world('Jira: 프로젝트를 더하다 실패한 것은 옛 프로젝트의 소식이 와도 실패로 둬요', async (w) => {
  const { conn, bot } = await onJira(w);
  w.jr.st.failNext.push({ match: /^PUT .*\/webhook\//, status: 503 });
  const r = await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP', 'PPP'] });
  assert.equal(r.setup.hook.state, 'failed');
  await w.jr.deliver(JR.created({ key: 'SHOP-9', site: w.urls.jr }));
  await w.idle();
  assert.equal(row(w, 'jira')[0].state, 'failed');
  assert.equal((await w.ok('POST', `/api/svc-connect/jira/${conn}/hook`, {})).hook.state, 'ok');
  assert.deepEqual(filters(w.jr), ['project in (PPP, SHOP)']);
});

world('Jira: 손으로 만든 웹훅은 첫 소식이 오면 받는 것으로 보고, 새 프로젝트를 더하면 그 소식이 올 때까지 기다려요', async (w) => {
  for (const a of w.jr.st.auths.values()) a.admin = false;
  const { conn, bot, setup } = await onJira(w);
  assert.equal(setup.hook.state, 'manual');
  const hand = { url: setup.manual.url, secret: setup.manual.secret, header: true };
  const state = async (key) => { assert.equal((await w.jr.deliver(JR.created({ key: `${key}-${w.now % 1000}`, site: w.urls.jr }), hand)).status, 202); await w.idle(); return row(w, 'jira')[0].state; };
  assert.equal(await state('SHOP'), 'ok');
  assert.equal((await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP'] })).setup.hook.state, 'ok');
  assert.equal((await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP', 'PPP'] })).setup.hook.state, 'manual');
  assert.equal(await state('PPP'), 'ok');
  assert.equal((await w.put(bot, 'jira', { connectionId: conn, scopes: ['PPP'] })).setup.hook.state, 'ok', '줄인 것은 손댈 일이 아니에요');
  assert.deepEqual([w.jr.st.hooks, left(w)], [[], []]);
});

world('Jira: 거르기가 빈 웹훅은 바깥에 두지 않아요(고르기 전, 모두 뺀 뒤, 다른 사이트로 옮긴 뒤)', async (w) => {
  const { conn, bot, setup } = await onJira(w, []);
  assert.deepEqual([setup.hook, setup.manual, w.jr.st.hooks], [null, undefined, []]);
  await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP'] });
  assert.deepEqual(filters(w.jr), ['project in (SHOP)']);
  await w.put(bot, 'jira', { connectionId: conn, scopes: [] });
  await w.idle();
  assert.deepEqual([w.jr.st.hooks, row(w, 'jira')], [[], []]);
  await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP'] });
  const two = await w.bot('봇 나', 'bot-b');
  await w.put(two, 'jira', { connectionId: conn, scopes: ['PPP'] });
  const far = createFakeJira({ publicBase: PUBLIC });
  const site = await far.listen();
  try {
    far.cloudAuth('gone@example.com', JIRA_TOKEN, 'acc-kim', true);
    const next = (await w.ok('POST', '/api/svc-connect/jira', { site, flavor: 'cloud', email: 'gone@example.com', token: JIRA_TOKEN })).connection.id;
    await w.put(bot, 'jira', { connectionId: next, scopes: ['SHOP'] });
    await w.idle();
    assert.deepEqual([filters(w.jr), filters(far)], [['project in (PPP)'], ['project in (SHOP)']], '남은 봇이 고른 것만');
    await w.put(two, 'jira', { connectionId: next, scopes: ['PPP'] });
    await w.idle();
    assert.deepEqual([filters(w.jr), filters(far), left(w)], [[], ['project in (PPP, SHOP)'], []]);
    assert.deepEqual(w.rows("SELECT connection_id FROM svc_ext_hooks WHERE provider = 'jira'"), [{ connection_id: next }]);
    for (const b of [bot, two]) await w.ok('DELETE', `/api/svc-bots/${b}`);
    await w.idle();
    assert.deepEqual(far.st.hooks, []);
  } finally { await far.close(); }
});

world('비밀값 바꾸기가 닿지 않은 웹훅은 실패로 남겨 다음에 새 값을 보내요(GitLab·Jira)', async (w) => {
  const [gl, jr] = [await w.gitlab(), await w.jira()];
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'gitlab', { connectionId: gl, scopes: ['acme/api'] });
  await w.put(bot, 'jira', { connectionId: jr, scopes: ['SHOP'] });
  for (const status of [503, 403]) {
    w.gl.st.failNext.push({ match: /^PUT .*\/hooks\//, status });
    w.jr.st.failNext.push({ match: /^PUT .*\/webhook\//, status });
    assert.deepEqual((await w.ok('POST', `/api/svc-connect/gitlab/${gl}/secret`, {})).manual, ['acme/api']);
    assert.equal((await w.ok('POST', `/api/svc-connect/jira/${jr}/secret`, {})).updated, false);
    // 옛 값으로도 10분은 받지만, 그 소식이 와도 다 된 것으로 보이지 않아요
    assert.deepEqual([(await w.gl.deliver(GL.push({ after: `old${status}` }))).status, (await w.jr.deliver(JR.created({ key: 'SHOP-9', site: w.urls.jr }))).status], [202, 202]);
    await w.idle();
    assert.deepEqual([row(w, 'gitlab')[0].state, row(w, 'jira')[0].state], ['failed', 'failed'], String(status));
    await w.ok('POST', `/api/svc-connect/gitlab/${gl}/hooks`, { project: 'acme/api' });
    await w.ok('POST', `/api/svc-connect/jira/${jr}/hook`, {});
    w.now += 11 * 60e3;
    assert.deepEqual([(await w.gl.deliver(GL.push({ after: String(status) }))).status, (await w.jr.deliver(JR.created({ key: 'SHOP-8', site: w.urls.jr }))).status], [202, 202], `10분 뒤 ${status}`);
    await w.idle();
    assert.deepEqual([row(w, 'gitlab')[0].state, row(w, 'jira')[0].state, w.gl.st.hooks.length, w.jr.st.hooks.length], ['ok', 'ok', 1, 1]);
  }
});

world('비밀값 바꾸기를 잇달아 눌러 먼저 보낸 값이 늦게 닿아도 마지막 값으로 맞춰요(GitLab)', async (w) => {
  const { conn } = await onGitlab(w);
  const held = w.hold(w.gl, /^PUT .*\/hooks\//);
  const first = w.ask('POST', `/api/svc-connect/gitlab/${conn}/secret`, {});
  await held.came();
  w.gl.st.holds.length = 0; // 뒤에 누른 것은 바로 닿아요
  await w.ok('POST', `/api/svc-connect/gitlab/${conn}/secret`, {});
  const last = w.gl.st.hooks[0].token;
  held.free();
  assert.equal((await first).status, 200);
  assert.equal(w.gl.st.hooks[0].token, last);
});

for (const [name, provider, connect, match, scope, hooks] of [
  ['GitLab', 'gitlab', (w) => w.gitlab(), /^DELETE .*\/hooks\//, 'acme/api', (w) => w.gl.st.hooks],
  ['Jira', 'jira', (w) => w.jira(), /^DELETE .*\/webhook\//, 'SHOP', (w) => w.jr.st.hooks],
]) {
  world(`${name}: 웹훅을 지우는 사이 다른 봇이 같은 곳을 고르면 그 봇이 받을 웹훅이 있어요`, async (w) => {
    const conn = await connect(w);
    const [one, two] = [await w.bot('봇 가', 'bot-a'), await w.bot('봇 나', 'bot-b')];
    await w.put(one, provider, { connectionId: conn, scopes: [scope] });
    const held = w.hold({ gitlab: w.gl, jira: w.jr }[provider], match);
    const bye = w.ask('DELETE', `/api/svc-bots/${one}`);
    await held.came();
    await w.put(two, provider, { connectionId: conn, scopes: [scope] });
    held.free();
    await bye;
    for (let n = 0; n < 40 && !hooks(w).length; n += 1) await w.idle();
    await w.idle();
    assert.equal(hooks(w).length, 1);
    assert.deepEqual([row(w, provider)[0].hook_id, row(w, provider)[0].state], [String(hooks(w)[0].id), 'ok']);
  });
}
