// 서비스 봇 v2 PR 10(서비스 봇 설계안 9절): GitLab 연결(server/src/connectors/gitlab.js + hookPresets/gitlab.mjs).
// 가짜 GitLab(test/support/fakeGitlab.js, /api/v4)을 띄워 진짜 길을 그대로 지나가요:
//   토큰 확인(프로젝트 봇 토큰·개인 토큰·범위) · 내 계정 잇기 · 봇마다 프로젝트 고르기 → 서버가 프로젝트 웹훅을 만듦(권한이 없으면 손으로 만들기 안내)
//   · 받기(X-Gitlab-Token·전달 번호 중복·JSON) · 부르기(`/ohabout 핸들`·`@핸들`·라벨, 코드 블록 무시, 👀) · 우리 봇 사용자·머리말 글 무시
//   · 목록 밖 사람(공개 안내 답 + 주인 확인) · 원본 답(토론 답글, 개인 토큰이면 머리말, 429 재시도) · "기다려요" 답 고쳐 쓰기
//   · 이벤트 규칙(파이프라인은 한 번만, 내 행동·공개 프로젝트 거르기) · MR 상태·병합 충돌 한 번만 · 끊기·봇 지우기 → 웹훅 지움 · 평문이 디스크에 없음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createGitlabProvider, glBase } from '../src/connectors/gitlab.js';
import { cleanGlRule, glCalls, glClassify, slashMentions } from '../src/hookPresets/gitlab.mjs';
import { inboxContext } from '../src/svcSeal.js';
import { createFakeGitlab, glPayload as P } from './support/fakeGitlab.js';
import { appClient } from './support/client.js';
import { noteValue } from '../src/connectors/connText.mjs';
import { decryptText, openKey } from './support/e2ee.mjs';

const DEVICE = 'mac-a';
const PUBLIC = 'https://ohabout.example.com';
const BOT_TOKEN = 'glpat-projectbot-token-0001';
const PAT = 'glpat-personal-kim-token-0002';
const READER = 'glpat-reporter-only-token-03';
let srv, base, call, dir, room, now, gl, glUrl, host, provider;
const T = {};
const ID = {};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-gitlab-'));
  now = Date.now();
  gl = createFakeGitlab({ publicBase: PUBLIC });
  glUrl = await gl.listen();
  host = new URL(glUrl).host;
  gl.addToken(BOT_TOKEN, { user: 901, expires_at: new Date(now + 200 * 86400e3).toISOString().slice(0, 10) });
  gl.addToken(PAT, { user: 11 });
  gl.st.users.set(44, { id: 44, username: 'park', name: '박동료' });
  gl.addToken(READER, { user: 44, maintainer: false });
  provider = createGitlabProvider({ outGapMs: 0, recheckMs: [], waitAfterMs: 60e3, allowLocal: true });
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'all',
    publicUrl: PUBLIC, svcProviders: [provider], clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  gl.st.realBase = base;
  const raw = async (method, path, body, token) => {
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
  room = (await call('POST', '/api/rooms', { title: '깃랩 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  ID.bot = (await call('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: DEVICE }, T.me)).bot.id;
  await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me);
});
after(async () => {
  provider.close();
  await srv.close();
  await gl.close();
  rmSync(dir, { recursive: true, force: true });
});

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
const deliver = async (payload, opts) => { const r = await gl.deliver(payload, opts); await provider.idle(); return r; };
const kim = P.user(11, 'kim');
const octo = P.user(22, 'octo');
const lee = P.user(33, 'lee');
const botUser = P.user(901, 'project_7_bot_abc123');
const proj = () => P.project(7, 'acme/api', 'private', glUrl);
const pub = () => P.project(8, 'acme/sub/web', 'public', glUrl);

// ---------- 순수 함수

test('부르기 읽기: /ohabout 줄·ohabout: 줄·@핸들, 코드 블록·인용·줄 코드는 무시, 대소문자 무시, 같은 봇은 한 번, 라벨', () => {
  const text = '/ohabout CI-Guard 이 실패 봐 줘\n```\n/ohabout other 코드\n```\n> /ohabout quoted 인용\n`@inline x`\nohabout: rev 둘\nmail a@b.com @ci-guard 또\n그리고 @third 셋';
  assert.deepEqual(slashMentions(text), [{ handle: 'ci-guard', ask: '이 실패 봐 줘', line: '/ohabout CI-Guard 이 실패 봐 줘' }, { handle: 'rev', ask: '둘', line: 'ohabout: rev 둘' }, { handle: 'third', ask: '셋', line: '그리고 @third 셋' }]);
  assert.deepEqual(slashMentions('/ohaboutx ci-guard 아님'), []);
  assert.deepEqual(glCalls(P.mr({ action: 'update', changes: { labels: { previous: [], current: [{ title: 'ohabout:CI-Guard' }] } } })), [{ handle: 'ci-guard', how: 'label', ask: '' }]);
  assert.deepEqual(glCalls(P.note({ body: '/ohabout ci-guard 봐' })).map((c) => c.handle), ['ci-guard']);
  const sys = P.note({ body: '/ohabout ci-guard 시스템' });
  sys.object_attributes.system = true;
  assert.deepEqual(glCalls(sys), [], '시스템 글은 부르기가 아님');
});

test('이벤트 이름표(4.2 GitLab 열): MR·이슈·댓글·파이프라인(CI + 끝)·push·보안 작업·배포, 사람 번호는 호스트/번호', () => {
  const o = { host: 'gl.example.com' };
  const mr = glClassify(P.mr({ action: 'merge' }), o)[0];
  assert.equal(mr.event, 'pr.merged');
  assert.equal(mr.thread, 'gitlab:acme/api!5');
  assert.equal(mr.sender.id, 'gl.example.com/33');
  assert.equal(glClassify(P.mr({ action: 'approved' }), o)[0].event, 'review.approved');
  const upd = glClassify(P.mr({ action: 'update', changes: { draft: { previous: true, current: false }, reviewers: { previous: [], current: [{ id: 11, username: 'kim' }] }, labels: { previous: [], current: [{ title: 'bug' }] } } }), o).map((e) => e.event);
  assert.deepEqual(upd, ['pr.ready', 'pr.review_requested', 'label.added']);
  assert.deepEqual(glClassify(P.pipeline({ status: 'failed' }), o).map((e) => e.event), ['ci.failed', 'workflow.completed']);
  assert.deepEqual(glClassify(P.pipeline({ status: 'running' }), o), []);
  const note = glClassify(P.note({ body: 'hi', id: 77 }), o)[0];
  assert.equal(note.event, 'comment');
  assert.equal(note.postId, 'n77');
  assert.equal(note.discussionId, 'abcdef1234567890');
  assert.equal(glClassify(P.push({}), o)[0].event, 'push');
  assert.deepEqual(glClassify(P.push({ after: '0000000000' }), o), [], '지운 브랜치');
  assert.equal(glClassify({ object_kind: 'build', build_status: 'failed', build_name: 'secret_detection', project: P.project(), user: kim }, o)[0].securityKind, 'secret');
  assert.equal(glClassify({ object_kind: 'deployment', status: 'failed', environment: 'prod', project: P.project(), user: kim }, o)[0].event, 'deploy.failed');
  assert.equal(glClassify(P.mr({ proj: P.project(1, '../evil') }), o).length, 0, '경로 모양 확인');
  assert.equal(glClassify(P.mr({ proj: pub() }), o)[0].private, false);
  assert.equal(glClassify(P.note({ sender: botUser }), o)[0].sender.bot, true, '프로젝트 토큰 봇 사용자');
  assert.equal(cleanGlRule({ groups: ['ci_failed'], repos: ['acme/sub/web'] }).repos[0], 'acme/sub/web', '하위 그룹 경로');
  assert.throws(() => cleanGlRule({ groups: ['ci_failed'], repos: ['bad'] }), /프로젝트/);
  assert.equal(glBase('https://gitlab.example.com/').api, 'https://gitlab.example.com/api/v4');
  assert.throws(() => glBase('https://gitlab.example.com/gitlab/'), /경로 없이/, '앞 경로는 받지 않아요(보안 검토 13번)');
  assert.throws(() => glBase('http://gitlab.example.com'), /https/);
});

// ---------- 연결

test('연결: 토큰을 확인해 잠가 두고(프로젝트 봇 토큰), 틀린 토큰·api 범위 없는 토큰은 거절해요', async () => {
  assert.equal((await call('POST', '/api/svc-connect/gitlab', { baseUrl: glUrl, token: 'glpat-wrong-token-000000' }, T.me)).status, 400);
  gl.addToken('glpat-readapi-only-000004', { user: 11, scopes: ['read_api'] });
  const noApi = await call('POST', '/api/svc-connect/gitlab', { baseUrl: glUrl, token: 'glpat-readapi-only-000004' }, T.me);
  assert.equal(noApi.status, 400);
  assert.equal(noApi.error.code, 'gl_token_scope');
  const r = await call('POST', '/api/svc-connect/gitlab', { baseUrl: glUrl, token: BOT_TOKEN }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  ID.conn = r.connection.id;
  assert.equal(r.connection.tokenKind, 'project');
  assert.equal(r.connection.user.bot, true);
  assert.ok(r.connection.expiresAt, '토큰 만료일');
  assert.equal(r.linked, false, '봇 사용자는 내 계정으로 잇지 않음');
  assert.equal(onDisk(BOT_TOKEN), false, '토큰이 평문으로 디스크에 없음');
  const list = await call('GET', '/api/svc-connect/gitlab', null, T.me);
  assert.equal(list.connections.length, 1);
  assert.equal((await call('GET', '/api/svc-connect/gitlab', null, T.peer)).connections.length, 0, '남의 연결은 안 보여요');
  const mine = await call('GET', '/api/svc-connect', null, T.me);
  assert.ok(mine.mine.some((c) => c.provider === 'gitlab' && c.label === host));
});

test('내 GitLab 계정 잇기: 개인 토큰으로 확인하고 토큰은 버려요(봇 토큰은 거절)', async () => {
  const bad = await call('POST', '/api/svc-connect/gitlab/link', { baseUrl: glUrl, token: BOT_TOKEN }, T.me);
  assert.equal(bad.status, 400);
  const r = await call('POST', '/api/svc-connect/gitlab/link', { baseUrl: glUrl, token: PAT }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.identity.extId, `${host}/11`);
  assert.equal(onDisk(PAT), false, '잇기에 쓴 토큰은 남기지 않음');
});

test('봇에서 프로젝트 고르기: 닿지 않는 프로젝트는 400, 고르면 서버가 비밀 토큰을 단 프로젝트 웹훅을 만들어요', async () => {
  const projects = await call('GET', `/api/svc-connect/gitlab/${ID.conn}/projects?q=acme`, null, T.me);
  assert.deepEqual(projects.projects.map((p) => p.path).sort(), ['acme/api', 'acme/sub/web']);
  const no = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gitlab`, { connectionId: ID.conn, scopes: ['acme/nope'] }, T.me);
  assert.equal(no.status, 400);
  assert.equal(no.error.code, 'gl_project_unreachable');
  const r = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gitlab`, { connectionId: ID.conn, scopes: ['acme/api', 'acme/sub/web'] }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.deepEqual(r.setup.hooks.map((h) => h.state), ['ok', 'ok']);
  assert.equal(gl.st.hooks.length, 2);
  const h = gl.st.hooks.find((x) => x.project === 7);
  assert.equal(h.url, `${PUBLIC}/hooks/gitlab/${ID.conn}`);
  assert.ok(h.token.length >= 24);
  for (const e of ['merge_requests_events', 'note_events', 'pipeline_events', 'issues_events']) assert.ok(h.events.includes(e), e);
  assert.deepEqual(r.connector.how, ['/ohabout ci-guard 할 말', '@ci-guard 할 말', '라벨 ohabout:ci-guard']);
  const info = await call('GET', `/api/svc-bots/${ID.bot}/gitlab`, null, T.me);
  assert.equal(info.hooks.length, 2);
  assert.equal(info.manual, undefined);
  // 다시 저장해도 웹훅을 겹쳐 만들지 않아요
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gitlab`, { connectionId: ID.conn, scopes: ['acme/api', 'acme/sub/web'] }, T.me);
  assert.equal(gl.st.hooks.length, 2);
});

test('웹훅을 만들 권한이 없는 토큰이면 손으로 만들기 안내(주소·비밀 토큰·켤 이벤트), 첫 전달이 오면 연결됨', async () => {
  const c = await call('POST', '/api/svc-connect/gitlab', { baseUrl: glUrl, token: READER }, T.peer);
  assert.equal(c.status, 200);
  const bot = (await call('POST', '/api/svc-bots', { name: '동료 봇', handle: 'peer-bot', hostDevice: 'mac-p' }, T.peer)).bot.id;
  const r = await call('PUT', `/api/svc-bots/${bot}/connectors/gitlab`, { connectionId: c.connection.id, scopes: ['acme/api'] }, T.peer);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.setup.hooks[0].state, 'manual');
  assert.equal(r.setup.manual.url, `${PUBLIC}/hooks/gitlab/${c.connection.id}`);
  assert.ok(r.setup.manual.secret);
  assert.ok(r.setup.manual.events.includes('Comments'));
  // 웹훅 줄의 까닭·연결 상태 글은 코드+자리 값으로 저장하고 요청의 언어로 그려요(ko 는 예전 글 그대로, 예전 줄의 한국어 글은 저장된 그대로)
  const asLang = async (path, lang, token = T.peer) => (await fetch(`${base}${path}`, { headers: { 'X-Room-Proto': '3', 'Content-Language': lang, Authorization: `Bearer ${token}` } })).json();
  assert.equal(r.setup.hooks[0].error, '이 토큰으로 웹훅을 만들 권한이 없어요(Maintainer 필요).');
  assert.equal((await asLang(`/api/svc-bots/${bot}/gitlab`, 'en')).hooks[0].error, "This token doesn't have permission to create the webhook (Maintainer role needed).");
  assert.equal((await call('GET', `/api/svc-bots/${bot}/gitlab`, null, T.peer)).hooks[0].error, '이 토큰으로 웹훅을 만들 권한이 없어요(Maintainer 필요).');
  srv.db.prepare("UPDATE svc_ext_hooks SET error = ? WHERE provider = 'gitlab' AND connection_id = ?").run('웹훅을 만들지 못했어요(500).', c.connection.id);
  assert.equal((await asLang(`/api/svc-bots/${bot}/gitlab`, 'en')).hooks[0].error, '웹훅을 만들지 못했어요(500).', '예전 줄은 저장된 그대로');
  srv.svcConnect.setConnectionState(c.connection.id, 'needs_action', noteValue('server.note.gitlab_token_rejected'));
  assert.equal((await asLang('/api/svc-connect/gitlab', 'en')).connections.find((x) => x.id === c.connection.id).lastError, 'GitLab rejected the token. Please replace the token.');
  assert.equal((await call('GET', '/api/svc-connect/gitlab', null, T.peer)).connections.find((x) => x.id === c.connection.id).lastError, 'GitLab이 토큰을 거절했어요. 토큰을 바꿔 주세요.');
  assert.equal((await asLang('/api/svc-connect', 'en')).mine.find((x) => x.id === c.connection.id).lastError, 'GitLab rejected the token. Please replace the token.', '연결 목록(connOut)도 같은 글');
  srv.svcConnect.setConnectionState(c.connection.id, 'ok', '');
  srv.db.prepare("UPDATE svc_ext_hooks SET error = '', state = 'manual' WHERE provider = 'gitlab' AND connection_id = ?").run(c.connection.id);
  // 비밀 토큰은 처음 보여 줄 때부터 10분만(보안 검토 14번): 그 뒤 다시 읽으면 가려지고, 새로 만들면 다시 보여요
  assert.equal((await call('GET', `/api/svc-bots/${bot}/gitlab`, null, T.peer)).manual.secret, r.setup.manual.secret, '10분 안');
  now += 11 * 60e3;
  const hidden = (await call('GET', `/api/svc-bots/${bot}/gitlab`, null, T.peer)).manual;
  assert.deepEqual([hidden.secret, hidden.secretHidden, hidden.connectionId], ['', true, c.connection.id]);
  const rot = await call('POST', `/api/svc-connect/gitlab/${c.connection.id}/secret`, {}, T.peer);
  assert.ok(rot.secret && rot.secret !== r.setup.manual.secret);
  assert.equal((await call('GET', `/api/svc-bots/${bot}/gitlab`, null, T.peer)).manual.secret, rot.secret, '새로 만든 값은 다시 10분');
  r.setup.manual.secret = rot.secret;
  // 사람이 GitLab 에서 손으로 만든 웹훅이 첫 전달을 보내면 상태가 ok
  const res = await gl.deliver(P.push({ proj: proj() }), { url: r.setup.manual.url, token: r.setup.manual.secret });
  await provider.idle();
  assert.equal(res.status, 202);
  assert.equal((await call('GET', `/api/svc-bots/${bot}/gitlab`, null, T.peer)).hooks[0].state, 'ok');
  await call('DELETE', `/api/svc-bots/${bot}`, null, T.peer);
});

// ---------- 받기·부르기

test('받기: 비밀 토큰이 없거나 틀리면 401, 같은 전달 번호·같은 본문은 24시간 한 번, JSON 이 아니면 400', async () => {
  const body = P.note({ body: '그냥 댓글', id: 6001, proj: proj() });
  assert.equal((await deliver(body, { token: '' })).status, 401);
  assert.equal((await deliver(body, { token: 'wrong-token-1234567890' })).status, 401);
  assert.equal((await deliver(body, { uuid: 'u-1' })).status, 202);
  assert.equal((await deliver(body, { uuid: 'u-1' })).body.duplicate, true);
  assert.equal((await deliver(body, { uuid: 'u-2' })).body.duplicate, true, '번호만 바꿔도 같은 본문이면 막힘');
  const token = gl.st.hooks.find((h) => h.project === 7).token;
  const res = await fetch(`${base}/hooks/gitlab/${ID.conn}`, { method: 'POST', headers: { 'X-Gitlab-Token': token, 'X-Gitlab-Event-UUID': 'u-3' }, body: 'not json' });
  assert.equal(res.status, 400);
  assert.equal((await fetch(`${base}/hooks/gitlab/99999`, { method: 'POST', body: '{}' })).status, 401, '없는 연결은 본문을 읽지 않고 401(보안 검토 7번)');
  const list = await call('GET', `/api/svc-connect/gitlab/${ID.conn}/deliveries`, null, T.me);
  assert.ok(list.deliveries.some((d) => d.id === 'u-1' && d.status === 202 && d.event === 'note'));
  assert.equal((await call('GET', `/api/svc-connect/gitlab/${ID.conn}/deliveries`, null, T.peer)).status, 404);
});

test('부르기: 주인이 이은 계정으로 /ohabout 핸들 → 대기열(주인 요청), 부른 댓글에 👀, 봉한 본문에 글·맥락·답할 곳(토론)', async () => {
  gl.st.notes.push({ id: 4001, project: 7, kind: 'merge_requests', iid: 5, body: '앞 댓글: 로그가 이상해요', author: 33, discussion: '' });
  const r = await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 이 실패 봐 줘 MARK-GL-1\n```\n/ohabout ci-guard 코드 안\n```', id: 7001 }));
  assert.equal(r.status, 202);
  const [item] = await drain();
  assert.equal(item.kind, 'ext');
  assert.equal(item.source, 'gitlab');
  assert.equal(item.askerId, ID.me);
  assert.equal(item.ext.thread, 'gitlab:acme/api!5');
  const p = openPayload(item);
  assert.match(p.text, /MARK-GL-1\n```\n[^]*코드 안\n```$/, '부른 줄만이 아니라 글 전체');
  assert.ok(p.context.some((c) => /로그가 이상해요/.test(c.text)), '앞 댓글이 맥락으로');
  assert.ok(p.context.some((c) => /MR 설명/.test(c.text)), 'MR 설명도');
  assert.deepEqual(gl.st.awards.at(-1), { path: '/merge_requests/5/notes/7001/award_emoji', name: 'eyes', by: 901 });
  assert.equal(onDisk('MARK-GL-1'), false, '평문 본문이 디스크에 없음');
  // @핸들 꼴과 라벨로도 불러요
  await deliver(P.note({ sender: kim, proj: proj(), body: '여기 @ci-guard 한 번 더 봐', id: 7002, on: 'issue', iid: 9 }));
  const [item2] = await drain();
  assert.equal(item2.ext.thread, 'gitlab:acme/api#9');
  await deliver(P.issue({ sender: kim, proj: proj(), iid: 10, action: 'update', changes: { labels: { previous: [], current: [{ title: 'ohabout:ci-guard' }] } } }));
  const [item3] = await drain();
  assert.match(openPayload(item3).text, /라벨 ohabout:ci-guard/);
});

test('앞 댓글을 읽지 못한 부르기는 그렇다고 함께 전해요(제목은 받은 것이라 남아요)', async () => {
  gl.st.failNext.push({ match: /GET .*\/notes$/, status: 500 });
  await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 봐 줘', iid: 61, id: 7061 }));
  const [item] = await drain();
  gl.st.failNext.length = 0;
  const p = openPayload(item);
  assert.deepEqual([p.contextMissing, p.context.length], [true, 1]);
});

test('고리 막기 1: 우리 봇 사용자가 쓴 글은 무시하고, 고르지 않은 프로젝트·없는 핸들은 대기열에 안 들어가요', async () => {
  const before = audits().length;
  await deliver(P.note({ sender: botUser, proj: proj(), body: '/ohabout ci-guard 봇이 쓴 글', id: 7100 }));
  assert.equal((await drain()).length, 0);
  await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout nobody 없는 봇', id: 7101 }));
  assert.equal((await drain()).length, 0);
  await deliver(P.note({ sender: kim, proj: proj(), body: '좋아 보여요\n<!--\n/ohabout ci-guard 주석 안\n-->', id: 7102 }));
  assert.equal((await drain()).length, 0, '보이지 않는 주석 안에서만 부른 것은 부른 것이 아님');
  assert.ok(audits().length >= before);
});

test('목록 밖 사람이 부르면: 대기열에 안 들어가고 같은 토론에 공개 안내 답 + 주인 확인 필요', async () => {
  const n = gl.st.notes.length;
  await deliver(P.note({ sender: octo, proj: proj(), body: '/ohabout ci-guard 내 것도 봐 줘', id: 7200, discussion: 'feedbeef00001111' }));
  assert.equal((await drain()).length, 0);
  const guide = gl.st.notes[n];
  assert.match(guide.body, /나주인 님만 부를 수 있어요/);
  assert.equal(guide.discussion, 'feedbeef00001111');
  const asks = await call('GET', '/api/svc-bots/ext-asks', null, T.me);
  const a = asks.asks.find((x) => x.provider === 'gitlab');
  assert.equal(a.extUser.login, 'octo');
  // 안내 답 글의 웹훅은 다시 부르기가 아님(고리 막기 2)
  await deliver(P.note({ sender: botUser, proj: proj(), body: guide.body, id: guide.id }));
  assert.equal((await drain()).length, 0);
  await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
});

test('먼저 온 부탁의 확인이 늦게 끝나도 나중 부탁을 덮지 않아요(받은 때로 견줘요)', async () => {
  now += 3600e3; // 주인이 닿는지 다시 물어봐요
  const gone = gl.st.calls.length;
  let free;
  gl.st.holds.push({ match: /^GET \/projects\/7$/, until: new Promise((r) => { free = r; }) });
  try {
    await gl.deliver(P.note({ sender: octo, proj: proj(), body: '/ohabout ci-guard 먼저', id: 7301, iid: 73 }));
    while (!gl.st.calls.slice(gone).some((c) => c.path === '/projects/7')) await new Promise((r) => setTimeout(r, 5));
    gl.st.holds.length = 0; // 뒤에 온 것은 바로 닿아요
    now += 1000;
    await gl.deliver(P.note({ sender: octo, proj: proj(), body: '/ohabout ci-guard 나중', id: 7302, iid: 73 }));
    const ask = async () => (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.find((a) => a.provider === 'gitlab');
    while (!await ask()) await new Promise((r) => setTimeout(r, 5));
    now += 1000;
    free();
    await provider.idle();
    const a = await ask();
    assert.match(openPayload(a).text, /나중/);
    await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
  } finally { gl.st.holds.length = 0; free(); }
});

test('코드로 쓴 `<!--` 뒤에서 부르면 실행하지 않고, 부를 수 있는 사람에게 그 글에 한 번만 알려요', async () => {
  const said = () => gl.st.notes.filter((n) => /HTML 주석|HTML comment/.test(n.body)).map((n) => [n.body, n.discussion]);
  const before = said().length;
  const lost = (o) => deliver(P.note({ sender: kim, proj: proj(), iid: 74, discussion: 'feedbeef00007400', body: '`<!--` 가 남아요.\n\n@ci-guard 고쳐 줘 MARK-GL-LOST', ...o }));
  await lost({ sender: octo, id: 7401 });
  assert.equal(said().length, before, '부를 수 없는 사람에게는 답하지 않아요');
  assert.equal((await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.length, 0);
  await lost({ id: 7402 });
  assert.equal((await drain()).length, 0);
  assert.deepEqual(said().slice(before), [['숨긴 주석(HTML 주석) 표시 뒤의 글은 읽지 못해요. 부르는 줄을 맨 위에 적어 새 답글로 남겨 주세요.\n\n— Oh! About 서비스 봇 안내', 'feedbeef00007400']]);
  assert.deepEqual(audits().slice(-2).map((a) => [a.action, a.detail]), [['ext_event', 'ignored:hidden'], ['ext_reply', 'guide']]);
  await deliver(P.note({ sender: kim, proj: proj(), iid: 74, id: 7406, body: `> ${said().at(-1)[0].replaceAll('\n', '\n> ')}\n\n@ci-guard 고쳐 줘` }));
  assert.equal((await drain()).length, 1, '안내 답을 인용해 불러도 읽혀요');
  await lost({ id: 7403 });
  await lost({ id: 7404, body: '`<!--` 가 남아요.\n<!-- @ci-guard 지워 -->', iid: 75 });
  assert.equal(said().length, before + 1, '같은 곳의 같은 사람에게는 24시간에 한 번, 닫힌 주석 안의 부르기는 조용히');
  await call('PUT', '/api/me/settings/language', { value: 'en' }, T.me);
  try {
    await lost({ id: 7405, iid: 76 });
    assert.equal(said().at(-1)[0], "I can't read text after an HTML comment marker. Call the bot on the first line of a new reply.\n\n— Oh! About service bot");
  } finally { await call('PUT', '/api/me/settings/language', { value: 'ko' }, T.me); }
});

test('긴 글 뒤에서 부르면 부른 줄을 함께, 제목에서 부르고 본문이 양식 주석뿐이면 부탁한 말만 보내요. 고친 답글은 다시 부르지 않아요', async () => {
  await deliver(P.note({ sender: kim, proj: proj(), body: `${'나 '.repeat(4100)}\n@ci-guard 요약해 줘`, id: 7501, iid: 77 }));
  const [far] = await drain();
  assert.equal(openPayload(far).line, '@ci-guard 요약해 줘');
  for (const [iid, title, text] of [[78, '@ci-guard 봐 줘', '봐 줘'], [79, '@ci-guard', '']]) {
    const m = P.mr({ sender: kim, proj: proj(), action: 'open', iid });
    await deliver({ ...m, object_attributes: { ...m.object_attributes, title, description: '<!-- 무엇을 바꿨나요? -->' } });
    const [item] = await drain();
    assert.equal(openPayload(item).text, text);
    assert.ok(openPayload(item).context.some((c) => c.text.startsWith('MR 제목: ')), '제목은 앞 글로');
  }
  const n = P.note({ sender: kim, proj: proj(), body: '@ci-guard 배포해 줘', id: 7502, iid: 80 });
  await deliver({ ...n, object_attributes: { ...n.object_attributes, action: 'update' } });
  assert.equal((await drain()).length, 0);
});

test('답은 올라갔는데 GitLab 의 응답이 끊기면: [다시 보내기]가 새로 쓰지 않고 그 답을 찾음', async () => {
  for (const [iid, discussion] of [[61], [62, 'cccc1111dddd2222']]) {
    await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 봐줘', id: 7500 + iid, iid, ...(discussion ? { discussion } : {}) }));
    const [item] = await drain();
    const send = () => call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '끊긴 답' }, T.me);
    const mine = () => gl.st.notes.filter((n) => n.iid === iid && n.body.includes('끊긴 답'));
    gl.st.loseNext.push(/^POST .*\/notes$/);
    assert.equal((await send()).status, 502);
    assert.equal(mine().length, 1, '시험이 문제를 만드는지');
    const r = await send();
    assert.equal(r.status, 200, JSON.stringify(r.error));
    assert.deepEqual([mine().length, r.postId], [1, `n${mine()[0].id}`]);
  }
  // 남이 그 실행의 링크를 적은 글은 내 답이 아님
  await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 봐줘', id: 7563, iid: 63 }));
  const [item] = await drain();
  const send = () => call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '끊긴 답' }, T.me);
  gl.st.failNext.push({ match: /^POST .*\/notes$/, status: 500 });
  assert.equal((await send()).status, 502);
  gl.st.notes.push({ ...gl.st.notes.at(-1), id: 99063, iid: 63, author: 22, body: `멈췄나요? ${PUBLIC}/o/svc-run/${item.runId}` });
  assert.equal((await send()).status, 200);
  assert.equal(gl.st.notes.filter((n) => n.iid === 63 && n.body.includes('끊긴 답')).length, 1);
});

test('원본 답: 같은 토론에 답글(봇 사용자라 머리말 없음) + Oh! About에서 열기, 429 면 기다렸다 다시, 우리 글은 다시 트리거가 아님', async () => {
  await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 요약해 줘', id: 7300, discussion: 'aaaa1111bbbb2222' }));
  const [item] = await drain();
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '원인은 시험 시간 초과예요. MARK-GL-REPLY' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  const posted = gl.st.notes.at(-1);
  assert.match(posted.body, /MARK-GL-REPLY/);
  assert.match(posted.body, new RegExp(`Oh! About에서 열기: ${PUBLIC}/o/svc-run/${item.runId}`));
  assert.doesNotMatch(posted.body, /oh!? ?about 서비스 봇/i, '봇 사용자 정체라 머리말이 없음');
  assert.equal(posted.discussion, 'aaaa1111bbbb2222');
  assert.equal(posted.author, 901);
  assert.match(r.url, /#note_\d+$/);
  await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 하나 더', id: 7301, iid: 6 }));
  const [item2] = await drain();
  gl.st.failNext.push({ match: /^POST \/projects\/7\/merge_requests\/6\//, status: 429, headers: { 'Retry-After': '0' } });
  const r2 = await call('POST', `/api/svc-bots/runs/${item2.runId}/reply`, { body: '두 번째 답' }, T.me);
  assert.equal(r2.status, 200, JSON.stringify(r2.error));
  const ours = gl.st.notes.at(-1);
  assert.equal(ours.body.startsWith('두 번째 답'), true);
  // 우리가 쓴 글의 웹훅은 트리거가 아님(글 번호, 고리 막기 2) — 주인 이름 글이어도
  await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 두 번째 답', id: ours.id, iid: 6 }));
  assert.equal((await drain()).length, 0);
  assert.equal(onDisk('MARK-GL-REPLY'), false);
});

test('Mac 이 꺼져 있으면 1분 뒤 "기다려요" 답 → 시작하면 고쳐 쓰고 → 결과도 같은 글에', async () => {
  await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 기다려 봐', id: 7400, iid: 11, discussion: '' }));
  const count = gl.st.notes.length;
  now += 30e3; srv.svcTick(now); await provider.idle();
  assert.equal(gl.st.notes.length, count, '1분 전에는 아직');
  now += 31e3; srv.svcTick(now); await provider.idle();
  const wait = gl.st.notes.at(-1);
  assert.match(wait.body, /주인 Mac이 꺼져 있어 기다려요/);
  const { items: [item] } = await claim();
  srv.svcTick(now); await provider.idle();
  assert.match(wait.body, /실행을 시작했어요/);
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '끝났어요 MARK-GL-WAIT' }, T.me);
  assert.equal(r.status, 200);
  assert.equal(gl.st.notes.length, count + 1, '새 글이 아니라 같은 글을 고침');
  assert.match(wait.body, /끝났어요 MARK-GL-WAIT/);
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
});

test('다시 연결(MA6b-16): 확인만 하면 쓰던 토큰이 그대로고, 틀린 토큰은 확인에서 걸려요', async () => {
  const before = srv.db.prepare('SELECT * FROM svc_connections WHERE id = ?').get(ID.conn);
  const r = await call('POST', '/api/svc-connect/gitlab', { id: ID.conn, baseUrl: glUrl, token: PAT, check: true }, T.me);
  assert.deepEqual([r.status, r.checked, r.connection], [200, true, undefined]);
  assert.equal((await call('POST', '/api/svc-connect/gitlab', { id: ID.conn, baseUrl: glUrl, token: 'glpat-wrong-token-000000', check: true }, T.me)).status, 400);
  assert.deepEqual(srv.db.prepare('SELECT * FROM svc_connections WHERE id = ?').get(ID.conn), before);
});

test('개인 토큰(주인 이름)으로 답하면 머리말을 붙이고, 머리말 붙은 내 글은 다시 부르기가 아니에요', async () => {
  const c = await call('POST', '/api/svc-connect/gitlab', { id: ID.conn, baseUrl: glUrl, token: PAT }, T.me);
  assert.equal(c.status, 200, JSON.stringify(c.error));
  assert.equal(c.connection.tokenKind, 'personal');
  assert.equal(c.connection.id, ID.conn, '같은 연결의 토큰 바꾸기');
  await deliver(P.note({ sender: kim, proj: proj(), body: '/ohabout ci-guard 주인 토큰', id: 7500, iid: 12 }));
  const [item] = await drain();
  await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '주인 이름 답' }, T.me);
  const posted = gl.st.notes.at(-1);
  assert.match(posted.body, /^🤖 ‘CI 지킴이’ · Oh! About 서비스 봇\n\n주인 이름 답/);
  assert.equal(posted.author, 11);
  await deliver(P.note({ sender: kim, proj: proj(), body: `${posted.body}\n/ohabout ci-guard 머리말 안`, id: 99999, iid: 12 }));
  assert.equal((await drain()).length, 0, '머리말 붙은 주인 글은 우리 글');
  await call('POST', '/api/svc-connect/gitlab', { id: ID.conn, baseUrl: glUrl, token: BOT_TOKEN }, T.me);
});

// ---------- 이벤트 규칙·MR 상태

test('이벤트 규칙: 파이프라인 실패는 내가 일으켜도 한 번만 깨우고, 내 MR 열기는 빼고, 남의 MR 은 받아요', async () => {
  const bad = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'gitlab', events: { groups: ['ci_failed'], repos: ['bad'] } }, T.me);
  assert.equal(bad.status, 400);
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'gitlab', events: { groups: ['new', 'ci_failed', 'workflow', 'conflict'], repos: ['acme/api'] }, replySource: true, targetRoom: room }, T.me);
  assert.equal(t.status, 200, JSON.stringify(t.error));
  ID.trig = t.trigger.id;
  await deliver(P.pipeline({ sender: kim, proj: proj(), status: 'failed', mr: 5, id: 301 }));
  const items = await drain();
  assert.equal(items.length, 1, 'CI 실패와 파이프라인 끝 가운데 하나로만');
  const p = openPayload(items[0]);
  assert.equal(p.event, 'ci.failed');
  assert.match(p.rawText, /\[GitLab\] acme\/api!5 파이프라인 실패/);
  await deliver(P.mr({ sender: kim, proj: proj(), iid: 20, action: 'open', author: 11 }));
  assert.equal((await drain()).length, 0, '내 MR 열기는 내 행동');
  assert.ok(audits().some((a) => a.detail === 'filtered:own_action:pr.opened'));
  await deliver(P.mr({ sender: lee, proj: proj(), iid: 21, action: 'open', source: 'ohabout/sb-1-x' }));
  assert.equal((await drain()).length, 0, '봇 브랜치는 빼요');
  await deliver(P.mr({ sender: lee, proj: proj(), iid: 22, action: 'open' }));
  const [mr] = await drain();
  assert.equal(openPayload(mr).event, 'pr.opened');
  assert.equal(mr.ext.thread, 'gitlab:acme/api!22');
});

test('태그 이벤트: 답할 곳 이름표에 보는 사람 언어로 다시 그릴 재료(ref.l10n)를 실어요', async () => {
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'gitlab', events: { groups: ['push'], repos: ['acme/api'] }, targetRoom: room }, T.me);
  assert.equal(t.status, 200, JSON.stringify(t.error));
  await deliver({ ...P.push({ sender: lee, proj: proj(), ref: 'refs/tags/v3' }), object_kind: 'tag_push' });
  const [item] = await drain();
  assert.equal(item.ext.label, 'acme/api 태그 v3');
  assert.deepEqual(item.ext.l10n, { key: 'hooks.extLabel.gitlab', params: { lk: 'tag', repo: 'acme/api', tail: 'v3' } });
  await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, null, T.me);
});

test('공개 프로젝트: 기본은 부를 수 있는 사람 글만, 원본에도 답하는 이벤트 실행은 그 MR 에 답해요', async () => {
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'gitlab', events: { groups: ['comment'], repos: ['acme/sub/web'] }, replySource: true }, T.me);
  assert.equal(t.status, 200);
  await deliver(P.note({ sender: octo, proj: pub(), body: '그냥 의견', id: 7600, iid: 3 }));
  assert.equal((await drain()).length, 0);
  assert.ok(audits().some((a) => a.detail === 'filtered:public_unknown:comment'));
  await deliver(P.note({ sender: lee, proj: pub(), body: '그냥 의견', id: 7601, iid: 3 }));
  assert.equal((await drain()).length, 0, '이은 적 없는 사람도 목록 밖');
  await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, { events: { groups: ['comment'], repos: ['acme/sub/web'], anyone: true } }, T.me);
  await deliver(P.note({ sender: octo, proj: pub(), body: '누구 글이든', id: 7602, iid: 3 }));
  const [item] = await drain();
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '이벤트 답' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(gl.st.notes.at(-1).project, 8);
  await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, null, T.me);
});

test('MR 상태: 이 봇이 일한 MR 의 CI 기다림을 보여 주고, 병합 충돌은 없음 → 있음일 때 한 번만', async () => {
  await deliver(P.mr({ sender: lee, proj: proj(), iid: 30, action: 'open' }));
  assert.equal((await drain()).length, 1, '새 MR 규칙으로 한 번 일함');
  await deliver(P.mr({ sender: lee, proj: proj(), iid: 30, action: 'update', oldrev: 'aaa' }));
  const info = await call('GET', `/api/svc-bots/${ID.bot}/gitlab`, null, T.me);
  assert.ok(info.waiting.some((w) => w.number === 30 && w.reason === 'ci' && w.provider === 'gitlab'), JSON.stringify(info.waiting));
  await deliver(P.mr({ sender: lee, proj: proj(), iid: 30, action: 'update', status: 'conflict', title: '충돌 MR' }));
  const items = await drain();
  assert.equal(items.filter((i) => openPayload(i).event === 'pr.conflict').length, 1);
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/gitlab`, null, T.me)).waiting.find((w) => w.number === 30).reason, 'conflict');
  await deliver(P.mr({ sender: lee, proj: proj(), iid: 30, action: 'update', status: 'conflict', title: '충돌 MR 다시' }));
  assert.equal((await drain()).filter((i) => openPayload(i).event === 'pr.conflict').length, 0, '이미 충돌이면 다시 안 깨움');
  // 대상 브랜치 push 뒤 다시 보기(시험은 바로): 충돌이 풀렸다 다시 생기면 한 번
  gl.st.mrs.set('7!30', { detailed_merge_status: 'mergeable' });
  await provider.recheckNow(ID.conn, 'acme/api', [30]);
  gl.st.mrs.set('7!30', { detailed_merge_status: 'conflict', title: '충돌 MR' });
  const out = await provider.recheckNow(ID.conn, 'acme/api', [30]);
  assert.deepEqual(out, ['queued']);
  await drain();
});

test('봇에서 프로젝트를 빼면 아무 봇도 안 쓰는 프로젝트의 웹훅을 지우고, 연결을 끊으면 모두 지우고 트리거를 멈춰요', async () => {
  const mrs = () => srv.db.prepare('SELECT repo, number FROM svc_gh_pr_state WHERE connection_id = ? ORDER BY repo, number').all(ID.conn).map((x) => `${x.repo}!${x.number}`);
  srv.db.exec('DELETE FROM svc_gh_pr_state');
  await deliver(P.mr({ sender: lee, proj: proj(), iid: 31, action: 'open' }));
  await deliver(P.mr({ sender: lee, proj: pub(), iid: 32, action: 'open' }));
  await drain();
  assert.deepEqual(mrs(), ['acme/api!31', 'acme/sub/web!32']);
  const r = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gitlab`, { scopes: ['acme/api'] }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(gl.st.hooks.filter((h) => h.project === 8).length, 0, '공개 프로젝트 웹훅 지움');
  srv.svcTick(now);
  assert.deepEqual(mrs(), ['acme/api!31'], '봇에서 뺀 프로젝트의 MR 상태 줄(제목이 평문)은 남기지 않아요');
  assert.equal(gl.st.hooks.filter((h) => h.project === 7).length, 1);
  const d = await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me);
  assert.equal(d.status, 200);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(gl.st.hooks.filter((h) => h.project === 7).length, 0, 'GitLab 에서 웹훅 지움');
  assert.deepEqual(mrs(), [], '연결을 끊으면 MR 상태 줄도 지워요');
  const trig = (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === ID.trig);
  assert.equal(trig.state, 'paused');
  const gone = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((x) => x.provider === 'gitlab');
  assert.deepEqual([gone.gone, gone.lastUrl], [true, glUrl], '다시 연결하는 창에 채울 주소');
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ?").get(ID.conn).n, 0);
  assert.equal(onDisk(BOT_TOKEN), false);
});

test('다시 연결(MA6b-05): 같은 GitLab 에 다시 연결하면 고른 프로젝트·자동 실행·웹훅을 그대로 이어서 써요', async () => {
  const trigOf = async () => (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === ID.trig);
  const k0 = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((x) => x.provider === 'gitlab');
  assert.equal(k0.gone, true);
  assert.deepEqual(k0.scopes, ['acme/api'], '고른 곳은 남아 있어요');
  const r = await call('POST', '/api/svc-connect/gitlab', { baseUrl: glUrl, token: BOT_TOKEN }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.deepEqual(r.resumed, ['CI 지킴이'], '이어서 쓰게 된 봇을 알려 줘요');
  ID.conn = r.connection.id;
  const k = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((x) => x.provider === 'gitlab');
  assert.equal(k.connectionId, ID.conn);
  assert.equal(k.state, 'on');
  assert.equal(k.status, 'ok');
  assert.equal((await trigOf()).state, 'on');
  assert.equal((await trigOf()).connectorId, ID.conn);
  const hooks = gl.st.hooks.filter((h) => h.project === 7);
  assert.equal(hooks.length, 1, '웹훅을 다시 만들었어요');
  assert.match(hooks[0].url, new RegExp(`/hooks/gitlab/${ID.conn}$`));
});

test('다시 연결: 새 토큰으로 닿지 않는 프로젝트가 있으면 저절로 잇지 않고 사람이 고르게 둬요. 다른 GitLab 이어도 마찬가지', async () => {
  await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me);
  gl.addToken('glpat-other-team-token-0005', { user: 55, projects: ['acme/sub/web'] });
  gl.st.users.set(55, { id: 55, username: 'choi', name: '최다른' });
  const r = await call('POST', '/api/svc-connect/gitlab', { baseUrl: glUrl, token: 'glpat-other-team-token-0005' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.deepEqual(r.resumed || [], []);
  const k = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((x) => x.provider === 'gitlab');
  assert.equal(k.gone, true);
  assert.equal(k.state, 'off');
});
