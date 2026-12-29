// 고른 저장소·프로젝트가 바깥에서 달라졌을 때(보안 재검토 3차 8~10번)
//   · 이름(Jira 는 프로젝트 키)이 바뀌면 봇이 고른 값·자동 실행·기다리는 PR·지난 답할 곳이 새 이름을 따라가요. 바뀐 소식을 놓쳤어도 번호로 알아봐요
//   · 저장소는 번호로 알아봐요(보안 재검토 5차): 쓰던 이름을 다른 저장소가 이어 써도 소식·PR 제목·답이 섞이지 않고, 고른 것이 말없이 줄지 않아요
//   · 주인이 더는 닿지 않는 저장소의 PR 제목은 보이지 않아요(봇을 부를 때와 같은 기준). GitLab 도 같아요
//   · 바깥 계정을 이은 다른 사람이 부르면, 그 사람의 회원 번호를 주인이나 채널에 내보내지 않아요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { openDb } from '../src/db.js';
import { DEVICE, JIRA_TOKEN, PAT, svcWorld } from './support/svcWorld.mjs';
import { glPayload as GL } from './support/fakeGitlab.js';
import { ghPayload as P } from './support/fakeGithub.js';
import { jiraPayload as J } from './support/fakeJira.js';
import { openSocket } from './support/client.js';
import { reachable } from '../src/connectors/extShared.js';
import { JIRA_KEY_ASK_MS } from '../src/connectors/jira.js';
import { NAME_REST_MS } from '../src/connectors/repoNames.js';

const world = (name, fn) => test(name, async () => { const w = await svcWorld(); try { await fn(w); } finally { await w.close(); } });
const KIM = P.user(101, 'kim');
const API = 501;
const REACH = 5 * 60e3 + 1;
const picked = (w, bot, provider) => JSON.parse(w.rows('SELECT scopes FROM svc_bot_connectors WHERE bot_id = ? AND provider = ?', bot, provider)[0].scopes);
const waiting = async (w, bot, provider) => (await w.ok('GET', `/api/svc-bots/${bot}/${provider}`)).waiting.map((p) => `${p.repo}#${p.number} ${p.title}`);
const runs = (w) => w.rows("SELECT id FROM svc_bot_runs WHERE kind = 'ext' ORDER BY id").map((r) => r.id);

/** GitHub 봇 하나: 저장소 둘(owner/api 는 번호 501, 이름이 비슷한 owner/api-2 는 502)을 골라 PR 42 에서 일했어요 */
async function onGithub(w) {
  w.gh.st.nextInstall.repos = [{ id: API, full_name: 'owner/api', private: true }, { id: 502, full_name: 'owner/api-2', private: true }];
  const inst = await w.github();
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'github', { connectionId: w.ID.gh, scopes: ['owner/api', 'owner/api-2'] });
  const say = async (event, body, repo = 'owner/api', id = API) => { await w.gh.deliver(event, { ...body, repository: { ...body.repository, id, full_name: repo } }); await w.idle(); };
  const pr = (repo, title = 'PR 제목', number = 42) => { const b = P.pr({ repo, number, sender: P.user(303, 'lee'), installation: inst }); return { ...b, pull_request: { ...b.pull_request, title } }; };
  const ask = (repo, commentId, number = 42) => P.comment({ repo, number, commentId, sender: KIM, installation: inst, body: `@${w.gh.st.app.slug} bot-a 봐 줘` });
  await say('pull_request', pr('owner/api'));
  await say('issue_comment', ask('owner/api', 7001));
  return { inst, bot, say, pr, ask };
}
/** GitHub 에서 저장소 이름을 바꿔요 */
const renameAt = (w, name) => { for (const i of w.gh.st.installs.values()) for (const r of i.repos) if (r.id === API || r.full_name === 'owner/api') r.full_name = name; };

world('GitHub: 저장소 이름이 바뀌면 봇이 새 이름을 따라가고, 기다리는 PR 과 지난 답할 곳도 이어져요. 이름이 비슷한 저장소는 그대로예요', async (w) => {
  const { bot, say, ask, inst } = await onGithub(w);
  assert.deepEqual([runs(w).length, await waiting(w, bot, 'github')], [1, ['owner/api#42 PR 제목']]);
  renameAt(w, 'owner/core');
  await say('repository', { action: 'renamed', changes: { repository: { name: { from: 'api' } } }, repository: P.repo('owner/core'), installation: { id: inst }, sender: KIM }, 'owner/core');
  assert.deepEqual(picked(w, bot, 'github'), ['owner/core', 'owner/api-2']);
  assert.deepEqual(await waiting(w, bot, 'github'), ['owner/core#42 PR 제목']);
  // 바뀌기 전에 부른 요청의 답은 새 이름의 같은 PR 에
  const item = await w.claim();
  assert.equal((await w.ok('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '봤어요', leaseToken: item.leaseToken })).ok, true);
  assert.deepEqual(w.gh.st.comments.map((c) => `${c.repo}#${c.number}`), ['owner/core#42']);
  // 새 이름으로 불러도 받아요
  await say('issue_comment', ask('owner/core', 7002), 'owner/core');
  assert.equal(runs(w).length, 2);
});

/** 저장소 하나만 고른 자동 실행 */
const rule = async (w, bot, kind, events) => (await w.ok('POST', `/api/svc-bots/${bot}/triggers`, { kind, events })).trigger.id;
const ruleOf = (w, id) => JSON.parse(w.rows('SELECT events FROM svc_bot_triggers WHERE id = ?', id)[0].events);
const woke = (w, id) => w.rows("SELECT COUNT(*) AS n FROM svc_bot_runs WHERE trigger_id = ?", id)[0].n;

world('GitHub: 저장소를 골라 둔 자동 실행도 새 이름을 따라가고, 열어 둔 화면이 다시 읽게 알려요', async (w) => {
  const { bot, say, pr } = await onGithub(w);
  const one = await rule(w, bot, 'github', { groups: ['new'], repos: ['owner/api'] });
  const two = await rule(w, bot, 'github', { groups: ['new'], repos: ['owner/api-2'] });
  const sock = await openSocket(WebSocket, w.base, w.T.gone);
  try {
    renameAt(w, 'owner/core');
    await say('pull_request', pr('owner/core', '새 PR', 43), 'owner/core');
    assert.deepEqual([ruleOf(w, one).repos, ruleOf(w, two).repos], [['owner/core'], ['owner/api-2']]);
    assert.deepEqual([woke(w, one), woke(w, two)], [1, 0]);
    assert.ok(sock.events.some((m) => m.type === 'svc.changed' && m.botId === bot));
  } finally { sock.close(); }
});

world('GitHub: 이름이 바뀐 소식을 놓쳤어도 다음 소식의 저장소 번호로 알아봐요', async (w) => {
  const { bot, say, ask } = await onGithub(w);
  renameAt(w, 'owner/core');
  await say('issue_comment', ask('owner/core', 7002), 'owner/core');
  assert.deepEqual([runs(w).length, picked(w, bot, 'github')], [2, ['owner/core', 'owner/api-2']]);
});

/** 번호를 적기 전의 서버가 남긴 자료로 되돌려요: 고른 것·설치 목록·PR 줄·답할 곳에 번호가 없어요 */
const forget = (w) => {
  const { db } = w.srv;
  db.exec("UPDATE svc_bot_connectors SET scope_ids = '{}'; UPDATE svc_gh_pr_state SET repo_id = 0; UPDATE svc_bot_runs SET ext_ref = json_remove(ext_ref, '$.target.repoId')");
  for (const i of db.prepare('SELECT rowid AS n, repos FROM svc_gh_installs').all()) db.prepare('UPDATE svc_gh_installs SET repos = ? WHERE rowid = ?').run(JSON.stringify(JSON.parse(i.repos).map(({ id, ...r }) => r)), i.n);
};
const idsOf = (w, bot, provider = 'github') => JSON.parse(w.rows('SELECT scope_ids FROM svc_bot_connectors WHERE bot_id = ? AND provider = ?', bot, provider)[0].scope_ids);

world('GitHub: 번호를 모르던 예전 봇도 소식을 한 번 받으면 번호를 기억해, 그 뒤에 바뀐 이름을 따라가요', async (w) => {
  const { bot, say, ask, inst } = await onGithub(w);
  forget(w);
  await say('issue_comment', ask('owner/api', 7002));
  assert.deepEqual([runs(w).length, idsOf(w, bot)], [2, { 'owner/api': '501' }]);
  renameAt(w, 'owner/core');
  await say('issue_comment', ask('owner/core', 7003), 'owner/core');
  assert.deepEqual([runs(w).length, picked(w, bot, 'github')[0]], [3, 'owner/core']);
  // 번호를 한 번도 못 배운 저장소는 바뀐 소식(옛 이름)으로 따라가요
  for (const i of w.gh.st.installs.values()) for (const r of i.repos) if (r.full_name === 'owner/api-2') r.full_name = 'owner/two';
  await say('repository', { action: 'renamed', changes: { repository: { name: { from: 'api-2' } } }, repository: P.repo('owner/two'), installation: { id: inst }, sender: KIM }, 'owner/two', 502);
  assert.deepEqual(picked(w, bot, 'github'), ['owner/core', 'owner/two']);
  await say('issue_comment', ask('owner/two', 7004), 'owner/two', 502);
  assert.equal(runs(w).length, 4);
});

world('GitHub: 번호 없이 적힌 예전 PR 줄은 보여 주지 않고 지워요. 번호로 다시 읽어 와 그대로 보여요', async (w) => {
  const { bot } = await onGithub(w);
  w.gh.st.pulls.set('owner/api#42', { number: 42, title: '지금 제목', html_url: 'https://github.com/owner/api/pull/42', state: 'open', updated_at: new Date(w.now).toISOString(), head: { sha: 's42', ref: 'feat/42' }, base: { ref: 'main', repo: { id: API, private: true } }, requested_reviewers: [], requested_teams: [], mergeable: false });
  forget(w);
  w.srv.db.exec("UPDATE svc_gh_pr_state SET title = '옛 제목'");
  await waiting(w, bot, 'github');
  await w.idle();
  assert.deepEqual([await waiting(w, bot, 'github'), w.rows('SELECT repo_id FROM svc_gh_pr_state').map((r) => r.repo_id)], [['owner/api#42 지금 제목'], [API]]);
});

/** 501 이 쓰던 owner/api 를 502(owner/api-2)가 이어 써요: 501 → owner/api-old, 502 → owner/api */
const handOver = (w) => { for (const i of w.gh.st.installs.values()) for (const r of i.repos) r.full_name = { 501: 'owner/api-old', 502: 'owner/api' }[r.id] || r.full_name; };
/** 지금 그 이름을 쓰는 저장소(가짜 GitHub 의 답): 답이 간 저장소의 번호 */
const wroteTo = (w) => w.gh.st.comments.map((c) => `${[...w.gh.st.installs.values()].flatMap((i) => i.repos).find((r) => r.full_name === c.repo)?.id}#${c.number}`);

for (const [when, hear] of [
  ['새 이름을 쓰는 저장소의 소식이 먼저 와도', async ({ say, ask }) => say('issue_comment', ask('owner/api', 7010, 7), 'owner/api', 502)],
  ['바뀐 소식 둘이 뒤바뀐 차례로 와도', async ({ say, inst }) => {
    const renamed = (from, to, id) => say('repository', { action: 'renamed', changes: { repository: { name: { from } } }, repository: P.repo(to), installation: { id: inst }, sender: KIM }, to, id);
    await renamed('api-2', 'owner/api', 502);
    await renamed('api', 'owner/api-old', 501);
  }],
]) {
  world(`GitHub: 고른 저장소의 이름을 고른 다른 저장소가 이어 쓰면, ${when} 고른 둘은 둘이고 PR·자동 실행·답이 섞이지 않아요`, async (w) => {
    const o = await onGithub(w);
    const { bot, say, pr, ask } = o;
    const one = await rule(w, bot, 'github', { groups: ['new'], repos: ['owner/api'] });
    const item = await w.claim();
    handOver(w);
    await hear(o);
    assert.deepEqual([picked(w, bot, 'github'), idsOf(w, bot), ruleOf(w, one).repos], [['owner/api-old', 'owner/api'], { 'owner/api-old': '501', 'owner/api': '502' }, ['owner/api-old']]);
    await say('pull_request', pr('owner/api', '이어 쓴 저장소의 PR'), 'owner/api', 502);
    assert.equal(woke(w, one), 0, '501 만 보던 자동 실행은 502 의 PR 에 돌지 않아요');
    assert.deepEqual(w.rows('SELECT repo, repo_id, title FROM svc_gh_pr_state ORDER BY repo_id').map((r) => Object.values(r)), [['owner/api-old', 501, 'PR 제목'], ['owner/api', 502, '이어 쓴 저장소의 PR']]);
    // 501 에서 부른 답은 이름이 바뀐 501 의 PR 로
    assert.equal((await w.ok('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '봤어요', leaseToken: item.leaseToken })).ok, true);
    assert.deepEqual(wroteTo(w), ['501#42']);
    const before = runs(w).length;
    await say('issue_comment', ask('owner/api-old', 7011, 8), 'owner/api-old', 501);
    await say('issue_comment', ask('owner/api', 7012, 9), 'owner/api', 502);
    assert.equal(runs(w).length, before + 2);
  });
}

world('GitHub: 이름을 이어 쓴 저장소만 보는 봇에게, 그 이름을 쓰던 저장소의 PR 제목은 보이지 않아요', async (w) => {
  const { bot, say, pr, ask } = await onGithub(w);
  await w.put(bot, 'github', { connectionId: w.ID.gh, scopes: ['owner/api'] });
  const next = await w.bot('봇둘', 'bot-b');
  await w.put(next, 'github', { connectionId: w.ID.gh, scopes: ['owner/api-2'] });
  await say('pull_request', pr('owner/api', '비밀: 인수 준비'));
  await say('pull_request', pr('owner/api-2', '보통 PR'), 'owner/api-2', 502);
  const call = ask('owner/api-2', 7010);
  await say('issue_comment', { ...call, comment: { ...call.comment, body: call.comment.body.replace('bot-a', 'bot-b') } }, 'owner/api-2', 502);
  assert.deepEqual(await waiting(w, next, 'github'), ['owner/api-2#42 보통 PR']);
  handOver(w);
  await say('push', { ref: 'refs/heads/x', repository: P.repo('owner/api'), installation: { id: 1 }, sender: KIM, commits: [] }, 'owner/api', 502);
  await say('pull_request', { ...pr('owner/api', '보통 PR'), action: 'edited' }, 'owner/api', 502);
  assert.deepEqual([await waiting(w, next, 'github'), await waiting(w, bot, 'github')], [['owner/api#42 보통 PR'], ['owner/api-old#42 비밀: 인수 준비']]);
});

world('GitHub: 고르지 않은 새 저장소가 옛 이름을 쓰면 그 저장소의 부르기와 PR 은 받지 않고, 고른 저장소는 새 이름으로 이어져요', async (w) => {
  const { bot, say, pr, ask } = await onGithub(w);
  renameAt(w, 'owner/core');
  for (const i of w.gh.st.installs.values()) i.repos.push({ id: 900, full_name: 'owner/api', private: true });
  await say('pull_request', pr('owner/api', '새 저장소의 비밀'), 'owner/api', 900);
  await say('issue_comment', ask('owner/api', 7010), 'owner/api', 900);
  assert.deepEqual([runs(w).length, picked(w, bot, 'github'), await waiting(w, bot, 'github')], [1, ['owner/core', 'owner/api-2'], ['owner/core#42 PR 제목']]);
});

world('GitHub: 늦게 온 옛 이름의 소식은 이름을 되돌리지 않아요. 옛 이름을 쓰는 새 저장소를 함께 골랐어도 둘 다 그대로예요', async (w) => {
  const { bot, say, ask, inst } = await onGithub(w);
  renameAt(w, 'owner/core');
  await say('issue_comment', ask('owner/core', 7010), 'owner/core');
  const fresh = { id: 900, full_name: 'owner/api', private: true };
  for (const i of w.gh.st.installs.values()) i.repos.push(fresh);
  await say('installation_repositories', { action: 'added', installation: { id: inst }, repositories_added: [fresh], repositories_removed: [], sender: KIM }, 'owner/api', 900);
  await w.put(bot, 'github', { connectionId: w.ID.gh, scopes: ['owner/core', 'owner/api-2', 'owner/api'] });
  await say('issue_comment', ask('owner/api', 7011));
  assert.deepEqual([runs(w).length, idsOf(w, bot)], [3, { 'owner/core': '501', 'owner/api-2': '502', 'owner/api': '900' }]);
  const item = await w.claim();
  assert.equal((await w.ok('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '봤어요', leaseToken: item.leaseToken })).ok, true);
  assert.deepEqual(wroteTo(w), ['501#42']);
});

world('GitHub: 답할 저장소를 확인하지 못하면 같은 이름의 다른 저장소에 쓰지 않고, 답을 올리지 못했다고 남겨요', async (w) => {
  await onGithub(w);
  const item = await w.claim();
  // 501 은 앱에서 빠졌고 그 이름을 새 저장소가 써요
  for (const i of w.gh.st.installs.values()) i.repos = [...i.repos.filter((r) => r.id !== API), { id: 900, full_name: 'owner/api', private: true }];
  const r = await w.ask('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '501 의 비밀을 담은 답', leaseToken: item.leaseToken });
  assert.deepEqual([r.error?.code, w.gh.st.comments.length, w.rows('SELECT ext_reply FROM svc_bot_runs WHERE id = ?', item.runId)[0].ext_reply], ['ext_reply_failed', 0, 'failed']);
});

world('GitHub: 주인이 더는 닿지 않는 저장소의 PR 제목은, 다른 사람의 봇이 아직 보고 있어도 보이지 않아요. 다시 닿으면 보여요', async (w) => {
  const { bot, say, pr } = await onGithub(w);
  w.now += REACH;
  w.gh.st.perms.set('owner/api:kim', 'none');
  await say('pull_request', { ...pr('owner/api', '주인이 빠진 뒤의 제목'), action: 'edited' });
  assert.deepEqual(await waiting(w, bot, 'github'), []);
  w.now += REACH;
  w.gh.st.perms.delete('owner/api:kim');
  assert.deepEqual(await waiting(w, bot, 'github'), ['owner/api#42 주인이 빠진 뒤의 제목']);
});

world('GitHub: 답을 쓰기 전에 토큰을 받다가 GitHub 가 잠깐 답하지 못하면 다시 해서 한 번만 올려요', async (w) => {
  await onGithub(w);
  const item = await w.claim();
  w.gh.st.failNext.push({ match: /access_tokens$/, status: 503 });
  assert.equal((await w.ok('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '봤어요', leaseToken: item.leaseToken })).ok, true);
  assert.deepEqual([wroteTo(w), w.gh.st.failNext.length], [['501#42'], 0]);
});
world('GitHub: 답을 쓰기 전에 토큰을 받다가 연결이 끊겨도 다시 해서 한 번만 올려요', async (w) => {
  await onGithub(w);
  const item = await w.claim();
  w.gh.st.failNext.push({ match: /access_tokens$/, drop: true });
  assert.equal((await w.ok('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '봤어요', leaseToken: item.leaseToken })).ok, true);
  assert.deepEqual([wroteTo(w), w.gh.st.failNext.length], [['501#42'], 0]);
});

world('번호를 모르는 옛 서버(1.0.97)로 되돌렸다가 다시 올리면, 그동안 바뀐 줄과 연결의 번호는 비우고 그대로인 것은 지켜요', async (w) => {
  const { bot, say, pr } = await onGithub(w);
  const still = await w.bot('봇둘', 'bot-b');
  await w.put(still, 'github', { connectionId: w.ID.gh, scopes: ['owner/api'] });
  await say('pull_request', pr('owner/api', '그대로인 PR', 43));
  const path = join(w.dir, 'again.db');
  w.srv.db.prepare('VACUUM INTO ?').run(path);
  for (const key of ['.signup-grant.key', '.svc-secret.key']) copyFileSync(join(w.dir, `rooms.db${key}`), path + key);
  const read = (db) => [db.prepare('SELECT number, repo_id FROM svc_gh_pr_state ORDER BY number').all().map((r) => Object.values(r)), db.prepare('SELECT bot_id, scope_ids FROM svc_bot_connectors ORDER BY bot_id').all().map((r) => [r.bot_id, JSON.parse(r.scope_ids)])];
  let db = openDb(path);
  assert.deepEqual(read(db), [[[42, 501], [43, 501]], [[bot, { 'owner/api': '501', 'owner/api-2': '502' }], [still, { 'owner/api': '501' }]]]);
  // 옛 서버가 하는 일: 이름으로 줄을 덮어쓰고, 봇의 연결만 바꿔요
  db.prepare("UPDATE svc_gh_pr_state SET title = '502 의 비밀', updated_at = updated_at + 5 WHERE repo = 'owner/api' AND number = 42").run();
  db.prepare('UPDATE svc_bot_connectors SET connection_id = connection_id + 1 WHERE bot_id = ?').run(bot);
  db.close();
  db = openDb(path);
  assert.deepEqual(read(db), [[[42, 0], [43, 501]], [[bot, {}], [still, { 'owner/api': '501' }]]]);
  db.close();
});

/** GitLab 봇 하나: 프로젝트 둘을 골라 acme/api 의 MR 5 에서 일했어요 */
async function onGitlab(w) {
  const conn = await w.gitlab();
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'gitlab', { connectionId: conn, scopes: ['acme/api', 'acme/sub/web'] });
  const at = (path) => GL.project(7, path, 'private', w.urls.gl);
  const say = async (body) => { await w.gl.deliver(body); await w.idle(); };
  const ask = (path, id) => say(GL.note({ body: '/ohabout bot-a 봐 줘', id, discussion: `d${id}`, proj: at(path) }));
  await say(GL.mr({ iid: 5, title: 'MR 제목', proj: at('acme/api') }));
  await ask('acme/api', 7001);
  return { conn, bot, say, ask, at };
}

world('GitLab: 프로젝트 이름이 바뀌면 다음 소식에서 GitLab 에 물어 따라가고, 웹훅은 하나 그대로예요', async (w) => {
  const { conn, bot, ask } = await onGitlab(w);
  assert.deepEqual([runs(w).length, await waiting(w, bot, 'gitlab')], [1, ['acme/api#5 MR 제목']]);
  w.gl.st.projects.get(7).path_with_namespace = 'acme/core';
  await ask('acme/core', 7002);
  assert.deepEqual([runs(w).length, picked(w, bot, 'gitlab')], [2, ['acme/core', 'acme/sub/web']]);
  assert.deepEqual(await waiting(w, bot, 'gitlab'), ['acme/core#5 MR 제목']);
  assert.deepEqual([w.rows('SELECT scope, state FROM svc_ext_hooks ORDER BY scope').map((h) => `${h.scope} ${h.state}`), w.gl.st.hooks.length], [['acme/core ok', 'acme/sub/web ok'], 2]);
  await w.ok('DELETE', `/api/svc-connect/connections/${conn}`);
  await w.idle();
  assert.equal(w.gl.st.hooks.length, 0);
});

world('GitLab: 프로젝트를 골라 둔 자동 실행도 새 이름을 따라가요', async (w) => {
  const { bot, say, at } = await onGitlab(w);
  const id = await rule(w, bot, 'gitlab', { groups: ['new'], repos: ['acme/api'] });
  w.gl.st.projects.get(7).path_with_namespace = 'acme/core';
  await say(GL.mr({ iid: 6, title: '새 MR', proj: at('acme/core') }));
  assert.deepEqual([ruleOf(w, id).repos, woke(w, id)], [['acme/core'], 1]);
});

const labels = (w) => w.rows("SELECT ext_ref FROM svc_bot_runs WHERE kind = 'ext' ORDER BY id").map((r) => JSON.parse(r.ext_ref).label);

world('GitLab: 소식에 적힌 이름만으로는 고른 프로젝트를 바꾸지 않아요. 번호로 알아보고, 이름은 GitLab 이 답한 것으로 적어요', async (w) => {
  const { bot, ask } = await onGitlab(w);
  await ask('other/secret', 7002);
  assert.deepEqual([labels(w), picked(w, bot, 'gitlab')], [['acme/api!5', 'acme/api!5'], ['acme/api', 'acme/sub/web']]);
  const { url, token } = w.gl.st.hooks.find((h) => h.project === 7);
  await w.gl.deliver(GL.note({ body: '/ohabout bot-a 봐 줘', id: 7003, discussion: 'd7003', proj: GL.project(99, 'acme/api', 'private', w.urls.gl) }), { url, token });
  await w.idle();
  assert.equal(labels(w).length, 2, '이름이 같아도 번호가 다르면 고른 프로젝트가 아니에요');
});

world('GitLab: 고른 프로젝트의 이름을 다른 봇의 프로젝트가 이어 써도 부르기·MR·웹훅이 섞이지 않아요', async (w) => {
  const { conn, bot, say } = await onGitlab(w);
  await w.put(bot, 'gitlab', { connectionId: conn, scopes: ['acme/api'] });
  const next = await w.bot('봇둘', 'bot-b');
  await w.put(next, 'gitlab', { connectionId: conn, scopes: ['acme/sub/web'] });
  const at = (id, path) => GL.project(id, path, 'private', w.urls.gl);
  const call = (handle, id, path, n) => say(GL.note({ body: `/ohabout ${handle} 봐 줘`, id: n, discussion: `d${n}`, proj: at(id, path) }));
  await say(GL.mr({ iid: 5, title: '비밀: 인수 준비', action: 'update', proj: at(7, 'acme/api') }));
  await say(GL.mr({ iid: 5, title: '보통 MR', proj: at(8, 'acme/sub/web') }));
  w.gl.st.projects.get(7).path_with_namespace = 'acme/api-old';
  w.gl.st.projects.get(8).path_with_namespace = 'acme/api';
  await call('bot-b', 8, 'acme/api', 7010);
  await call('bot-a', 8, 'acme/api', 7011); // bot-a 는 7만 골랐어요
  assert.deepEqual(labels(w), ['acme/api-old!5', 'acme/api!5']);
  assert.deepEqual([picked(w, bot, 'gitlab'), picked(w, next, 'gitlab')], [['acme/api-old'], ['acme/api']]);
  assert.deepEqual([await waiting(w, bot, 'gitlab'), await waiting(w, next, 'gitlab')], [['acme/api-old#5 비밀: 인수 준비'], ['acme/api#5 보통 MR']]);
  assert.deepEqual(w.rows('SELECT scope, ext_id, state FROM svc_ext_hooks ORDER BY ext_id').map((h) => Object.values(h)), [['acme/api-old', '7', 'ok'], ['acme/api', '8', 'ok']]);
});

world('GitLab: 이름이 바뀐 뒤 소식이 오기 전에 새 이름을 다시 골라도 웹훅은 그대로 하나예요', async (w) => {
  const { conn, bot } = await onGitlab(w);
  const ids = w.gl.st.hooks.map((h) => h.id);
  w.gl.st.projects.get(7).path_with_namespace = 'acme/core';
  const { setup } = await w.put(bot, 'gitlab', { connectionId: conn, scopes: ['acme/core', 'acme/sub/web'] });
  await w.idle();
  assert.deepEqual([setup.hooks.map((h) => `${h.project} ${h.state}`), w.gl.st.hooks.map((h) => h.id)], [['acme/core ok', 'acme/sub/web ok'], ids]);
  assert.deepEqual(w.rows('SELECT scope FROM svc_ext_hooks ORDER BY scope').map((h) => h.scope), ['acme/core', 'acme/sub/web']);
});

world('GitLab: 주인이 프로젝트에서 빠지면 부르기도 받지 않고 MR 제목도 보이지 않아요. GitLab 이 잠깐 답하지 않은 것은 빠진 것으로 보지 않아요', async (w) => {
  const { bot, ask, say, at } = await onGitlab(w);
  w.now += REACH;
  w.gl.st.failNext.push({ match: /^GET \/projects\/7$/, status: 503 });
  await ask('acme/api', 7002);
  assert.equal(runs(w).length, 2);
  w.gl.st.tokens.get(PAT).projects = ['acme/sub/web'];
  await say({ ...GL.mr({ iid: 5, title: '빠진 뒤의 제목', action: 'update', proj: at('acme/api') }) });
  await ask('acme/api', 7003);
  assert.deepEqual([runs(w).length, await waiting(w, bot, 'gitlab')], [2, []]);
  assert.equal(w.rows("SELECT COUNT(*) AS n FROM svc_bot_audit WHERE detail = 'ignored:no_access'")[0].n, 1);
  w.gl.st.tokens.get(PAT).projects = '*';
  w.now += REACH;
  assert.deepEqual(await waiting(w, bot, 'gitlab'), ['acme/api#5 빠진 뒤의 제목']);
});

/** Jira 봇 하나: 프로젝트 둘(SHOP 은 번호 10001, PPP 는 10002)을 골라 SHOP-12 에서 일했어요. known false: 번호를 기억하기 전에 고른 봇 */
async function onJira(w, { known = true } = {}) {
  const conn = await w.jira();
  const bot = await w.bot('봇', 'bot-a');
  await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP', 'PPP'] });
  if (!known) w.srv.db.prepare("UPDATE svc_bot_connectors SET scope_ids = '{}' WHERE bot_id = ?").run(bot);
  const say = async (body) => { await w.jr.deliver(body); await w.idle(); };
  const ask = (key, id, o = {}) => say(J.comment({ key, id, body: '/ohabout bot-a 봐 줘', site: w.urls.jr, ...o }));
  return { conn, bot, say, ask };
}
const MOVED = { projectId: '10001' };
const asked = (w, name) => w.jr.st.calls.filter((c) => c.method === 'GET' && c.path.endsWith(`/project/${name}`)).length;

world('Jira: 프로젝트 키가 바뀌면 봇이 새 키를 따라가고, 지난 답할 곳·자동 실행·웹훅도 이어져요', async (w) => {
  const { bot, say, ask } = await onJira(w);
  await ask('SHOP-12', '7001');
  const id = await rule(w, bot, 'jira', { groups: ['new'], projects: ['SHOP'] });
  const other = await rule(w, bot, 'jira', { groups: ['new'], projects: ['PPP'] });
  w.srv.db.prepare("UPDATE svc_bot_runs SET ext_ref = json_set(ext_ref, '$.url', 'https://acme.atlassian.net/browse/SHOP-12')").run(); // 시험용 http 주소는 적지 않아 여기서 넣어요
  w.jr.renameProject('SHOP', 'CORE');
  await say(J.created({ key: 'CORE-13', site: w.urls.jr, ...MOVED }));
  assert.deepEqual([picked(w, bot, 'jira'), ruleOf(w, id).projects, ruleOf(w, other).projects], [['CORE', 'PPP'], ['CORE'], ['PPP']]);
  assert.deepEqual([woke(w, id), woke(w, other)], [1, 0]);
  assert.deepEqual([w.jr.st.hooks.length, w.jr.st.hooks[0].filters['issue-related-events-section']], [1, 'project in (CORE, PPP)']);
  assert.deepEqual(w.rows('SELECT state, ext_id FROM svc_ext_hooks').map((h) => [h.state, h.ext_id]), [['ok', 'CORE,PPP']]);
  // 바뀌기 전에 부른 요청은 새 키의 같은 이슈에 답하고, 다시 불러도 받아요
  const ref = JSON.parse(w.rows("SELECT ext_ref FROM svc_bot_runs WHERE kind = 'ext' ORDER BY id LIMIT 1")[0].ext_ref);
  assert.deepEqual([ref.label, ref.target.key, ref.target.project, ref.thread.endsWith('/CORE-12'), ref.url], ['CORE-12', 'CORE-12', 'CORE', true, 'https://acme.atlassian.net/browse/CORE-12']);
  const item = await w.claim();
  assert.match((await w.ok('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '봤어요', leaseToken: item.leaseToken })).url, /\/browse\/CORE-12\?/);
  assert.deepEqual(w.jr.st.comments.map((c) => c.key), ['CORE-12']);
  await ask('CORE-12', '7002', MOVED);
  assert.equal(runs(w).length, 3);
});

world('Jira: 번호를 모르던 예전 봇은 소식이 오거나 화면을 열 때 번호를 채우고, 그사이 키가 바뀌었어도 옛 키로 물어 따라가요', async (w) => {
  const { conn, bot, ask } = await onJira(w, { known: false });
  const ids = () => JSON.parse(w.rows('SELECT scope_ids FROM svc_bot_connectors WHERE bot_id = ?', bot)[0].scope_ids);
  await ask('SHOP-12', '7001');
  assert.deepEqual(ids(), { SHOP: '10001' });
  await w.ok('GET', `/api/svc-bots/${bot}/jira`);
  await w.idle();
  assert.deepEqual(ids(), { SHOP: '10001', PPP: '10002' });
  w.srv.db.prepare("UPDATE svc_bot_connectors SET scope_ids = '{}'").run();
  w.now += JIRA_KEY_ASK_MS + 1;
  w.jr.renameProject('SHOP', 'CORE');
  await ask('CORE-12', '7002', MOVED);
  assert.deepEqual([runs(w).length, picked(w, bot, 'jira')], [2, ['CORE', 'PPP']]);
  // 프로젝트를 고르는 목록을 열어도 따라가요
  w.jr.renameProject('CORE', 'NEXT');
  await w.ok('GET', `/api/svc-connect/jira/${conn}/projects`);
  await w.idle();
  assert.deepEqual([picked(w, bot, 'jira'), w.jr.st.hooks[0].filters['issue-related-events-section']], [['NEXT', 'PPP'], 'project in (NEXT, PPP)']);
});

world('Jira: 소식에 프로젝트 번호가 없으면 그 키를 Jira 에 물어 알아봐요. 고르지 않은 프로젝트는 그대로 흘려보내고, 같은 것을 거듭 묻지 않아요', async (w) => {
  const { bot, ask } = await onJira(w);
  w.jr.st.projects.set('OTHER', { id: '10003', key: 'OTHER', name: '다른 곳' });
  for (const id of ['7001', '7002']) await ask('OTHER-1', id);
  assert.deepEqual([runs(w).length, picked(w, bot, 'jira'), asked(w, 'OTHER')], [0, ['SHOP', 'PPP'], 1]);
  await ask('OTHER-1', '7003', { projectId: '10003' });
  assert.equal(asked(w, '10003'), 0, '번호가 적혀 있고 고른 것이 아니면 묻지 않아요');
  w.jr.renameProject('SHOP', 'CORE');
  await ask('CORE-12', '7004');
  assert.deepEqual([runs(w).length, picked(w, bot, 'jira')], [1, ['CORE', 'PPP']]);
});

world('Jira: 소식에 적힌 번호나 키만으로는 고른 프로젝트를 바꾸지 않아요. Jira 가 답하지 않으면 그대로 두고 다음 소식에서 다시 봐요', async (w) => {
  const { bot, ask } = await onJira(w);
  await ask('EVIL-1', '7001', MOVED); // Jira 는 10001 이 여전히 SHOP 이라고 답해요
  assert.deepEqual([labels(w), picked(w, bot, 'jira')], [['SHOP-1'], ['SHOP', 'PPP']]);
  w.jr.renameProject('SHOP', 'CORE');
  w.jr.st.failNext.push({ match: /^GET .*\/project\/10001$/, status: 503 });
  await ask('CORE-12', '7002', MOVED);
  assert.deepEqual([labels(w).length, picked(w, bot, 'jira')], [2, ['SHOP', 'PPP']], '키를 확인하지 못해도 번호로 알아보니 소식은 받아요');
  w.now += NAME_REST_MS + 1;
  await ask('CORE-12', '7003', MOVED);
  assert.deepEqual([labels(w).length, picked(w, bot, 'jira')], [3, ['CORE', 'PPP']]);
});

world('Jira: 옛 키를 새 프로젝트가 쓰면, 찾아보거나 그 소식이 와도 고른 프로젝트의 번호는 그대로예요. 새 프로젝트를 다시 골라 저장한 때만 바뀌어요', async (w) => {
  const { conn, bot, ask } = await onJira(w);
  w.jr.renameProject('SHOP', 'CORE');
  w.jr.st.oldKeys.delete('SHOP');
  w.jr.st.projects.set('SHOP', { id: '10009', key: 'SHOP', name: '새 SHOP' });
  await w.ok('GET', `/api/svc-connect/jira/${conn}/projects?q=SHOP`);
  await w.idle();
  assert.deepEqual(idsOf(w, bot, 'jira'), { CORE: '10001', PPP: '10002' });
  await ask('SHOP-1', '7001', { projectId: '10009' });
  assert.equal(runs(w).length, 0, '고르지 않은 프로젝트의 부르기');
  await ask('CORE-12', '7002', MOVED);
  assert.equal(runs(w).length, 1);
  // 둘 다 고르면 둘이에요
  await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP', 'CORE'] });
  await w.idle();
  assert.deepEqual([picked(w, bot, 'jira'), idsOf(w, bot, 'jira')], [['SHOP', 'CORE'], { SHOP: '10009', CORE: '10001' }]);
  await ask('SHOP-1', '7003', { projectId: '10009' });
  assert.equal(runs(w).length, 2);
});

world('Jira: 늦게 온 옛 키의 소식도 받고 키는 되돌리지 않아요', async (w) => {
  const { bot, ask } = await onJira(w);
  w.jr.renameProject('SHOP', 'CORE');
  await ask('CORE-12', '7001', MOVED);
  await ask('SHOP-12', '7002', MOVED);
  assert.deepEqual([labels(w), picked(w, bot, 'jira')], [['CORE-12', 'CORE-12'], ['CORE', 'PPP']]);
});

for (const [status, headers] of [[503, {}], [429, { 'Retry-After': '600' }]]) {
  world(`Jira: Jira 가 ${status} 로 답하지 못하는 동안에도 고른 프로젝트의 번호 없는 소식은 받아요. 고르지 않은 프로젝트는 받지 않아요`, async (w) => {
    const { bot, ask } = await onJira(w);
    w.jr.st.failNext.push({ match: /^GET .*\/project\//, status, headers });
    await ask('SHOP-12', '7001', { projectId: null });
    w.now += 30e3;
    await ask('SHOP-13', '7002', { projectId: null });
    await ask('OTHER-1', '7003', { projectId: null });
    assert.deepEqual([labels(w), picked(w, bot, 'jira')], [['SHOP-12', 'SHOP-13'], ['SHOP', 'PPP']]);
  });
}

world('Jira: 번호 없는 소식의 프로젝트가 없다고 Jira 가 답하면 받지 않아요', async (w) => {
  const { ask } = await onJira(w);
  w.jr.st.failNext.push({ match: /^GET .*\/project\//, status: 404 });
  await ask('SHOP-12', '7001', { projectId: null });
  assert.deepEqual(labels(w), []);
});

world('Jira: 토큰이 끊겼거나 Jira 가 쉬라고 하면 소식마다 묻지 않고, 쉬라는 시간이 지난 뒤에 다시 물어요', async (w) => {
  await onJira(w);
  const flood = async (tag) => {
    const from = asked(w, 'SAME');
    for (let i = 0; i < 12; i += 1) { await w.jr.deliver(J.created({ key: `SAME-${i + 1}`, site: w.urls.jr, projectId: null, summary: `${tag}${i}` })); await new Promise((r) => setTimeout(r, 5)); }
    await w.idle();
    return asked(w, 'SAME') - from;
  };
  w.jr.st.failNext.push({ match: /^GET .*\/project\/SAME$/, status: 429, headers: { 'Retry-After': '300' } });
  assert.equal(await flood('a'), 1);
  w.now += NAME_REST_MS + 1;
  assert.equal(await flood('b'), 0, '300초 쉬라고 했어요');
  w.now += 300e3;
  assert.equal(await flood('c'), 1);
  w.now += JIRA_KEY_ASK_MS + 1;
  const auths = new Map(w.jr.st.auths);
  w.jr.st.auths.clear();
  assert.equal(await flood('d'), 1, '토큰이 끊긴 뒤');
  for (const [k, v] of auths) w.jr.st.auths.set(k, v);
});

world('Jira: 키가 바뀐 뒤 소식이 오기 전에 새 키를 다시 골라도 하나로 합치고, 다른 사이트로 옮기면 옛 사이트의 번호를 쓰지 않아요', async (w) => {
  const { conn, bot, ask } = await onJira(w);
  w.jr.renameProject('SHOP', 'CORE');
  const { connector } = await w.put(bot, 'jira', { connectionId: conn, scopes: ['SHOP', 'CORE', 'PPP'] });
  assert.deepEqual([connector.scopes, picked(w, bot, 'jira')], [['CORE', 'PPP'], ['CORE', 'PPP']]);
  await ask('CORE-12', '7001', MOVED);
  assert.equal(runs(w).length, 1);
  const second = (await w.ok('POST', '/api/svc-connect/jira', { site: w.urls.jr.replace('127.0.0.1', 'localhost'), flavor: 'cloud', email: 'gone@example.com', token: JIRA_TOKEN })).connection.id;
  assert.notEqual(second, conn);
  assert.deepEqual(JSON.parse(w.rows('SELECT scope_ids FROM svc_bot_connectors WHERE bot_id = ?', bot)[0].scope_ids), { CORE: '10001', PPP: '10002' });
  await w.put(bot, 'jira', { connectionId: second, scopes: ['CORE'] });
  assert.deepEqual(JSON.parse(w.rows('SELECT scope_ids FROM svc_bot_connectors WHERE bot_id = ?', bot)[0].scope_ids), { CORE: '10001' });
});

test('권한을 다시 묻는 답이 늦으면 확인한 것만 먼저 돌려주고, 늦게 닿는다고 나오면 알려요', async () => {
  let free;
  const slow = new Promise((r) => { free = r; });
  let late = 0;
  const got = await reachable(['a', 'b', 'c'], async (name) => (name === 'a' ? true : name === 'b' ? slow : Promise.reject(new Error('끊김'))), () => { late += 1; }, 10);
  assert.deepEqual([[...got], late], [['a'], 0]);
  free(true);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(late, 1);
  assert.deepEqual([...await reachable([], async () => true)], []);
});

world('바깥 요청: 계정을 이은 다른 사람이 부르면 그 회원 번호를 주인에게도 채널에도 내보내지 않아요. 주인 자신이 부른 것은 그대로예요', async (w) => {
  const room = (await w.ok('POST', '/api/rooms', { title: '결과', visibility: 'private', ai: 'claude', invite: [{ userId: w.ID.boss }] })).room.id;
  await w.ok('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' });
  await w.ok('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, 'boss');
  const { bot, say, inst } = await onGithub(w);
  await w.ok('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot });
  await w.ok('PATCH', `/api/svc-bots/${bot}`, { whoCanAsk: 'room' });
  w.srv.db.prepare("INSERT INTO ext_identities (provider, ext_id, user_id, verified_at, how, label) VALUES ('github', '303', ?, ?, 'oauth', '@lee')").run(w.ID.boss, w.now);
  const mine = await w.claim();
  assert.equal(mine.askerId, w.ID.gone);
  await w.ok('POST', `/api/svc-bots/inbox/${mine.id}/ack`, { device: DEVICE, leaseToken: mine.leaseToken, result: 'done' });
  const [mineSock, roomSock] = await Promise.all(['gone', 'boss'].map((who) => openSocket(WebSocket, w.base, w.T[who])));
  try {
    await say('issue_comment', P.comment({ repo: 'owner/api', number: 42, commentId: 7009, sender: P.user(303, 'lee'), installation: inst, body: `@${w.gh.st.app.slug} bot-a 봐 줘` }));
    const run = w.rows('SELECT id, asker_id, room_id FROM svc_bot_runs ORDER BY id DESC LIMIT 1')[0];
    assert.equal(run.asker_id, w.ID.boss, '서버는 누구인지 알고 있어요(부를 수 있는 사람인지 보려고)');
    w.srv.db.prepare('UPDATE svc_bot_runs SET room_id = ? WHERE id = ?').run(room, run.id);
    const item = await w.claim();
    assert.deepEqual([item.runId, item.askerId, item.extAsker.login], [run.id, null, 'lee']);
    const listed = (await w.ok('GET', `/api/svc-bots/${bot}/runs`)).runs.find((r) => r.id === run.id);
    assert.equal(listed.askerId, null);
    await new Promise((r) => setTimeout(r, 50));
    const told = [mineSock, roomSock].map((s) => s.events.map((m) => (m.type === 'svc.run' ? m.run : m.type === 'event' && m.event === 'svc.run' ? m.data : null)).filter((r) => r?.id === run.id));
    assert.ok(told[0].length && told[1].length, '두 사람 모두 그 실행의 소식을 받아요');
    assert.deepEqual([...new Set(told.flat().map((r) => r.askerId))], [null]);
    // 채널에 올리는 결과 글에도 누구의 요청인지 번호를 달지 않아요
    const sent = await w.ok('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '결과', meta: { svcBot: { id: bot, run: run.id } } });
    assert.equal((sent.message || sent.messages[0]).meta.svcAskedBy, undefined);
  } finally { mineSock.close(); roomSock.close(); }
});
