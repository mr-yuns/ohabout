// 서비스 봇 서버 보안 회귀 시험: Jira.
//   1  웹훅 본문의 메일로는 잇지 않음(위조 웹훅으로 주인 계정 가로채기 재현) · Cloud 는 서버가 Jira API 로 다시 읽은 메일로만 · Data Center 는 메일로 잇지 않음
//   6  같은 사이트를 두 사람이 각자 이어도 전달 중복 거르기·우리 글 기록은 연결마다
//   13 Jira 계정은 손으로 번호를 적어 잇지 못하고, Jira 가 토큰으로 확인한 계정만 이어요
//   14 손으로 만들 웹훅의 받기 비밀값은 처음 보여 줄 때부터 10분만(다시 보려면 새로 만듦)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createJiraProvider } from '../src/connectors/jira.js';
import { createFakeJira, jiraPayload as P } from './support/fakeJira.js';
import { appClient } from './support/client.js';

const PUBLIC = 'https://ohabout.example.com';
const OWNER_TOKEN = 'ATATT3xFfGF0-cloud-token-0001';
const PEER_TOKEN = 'ATATT3xFfGF0-peer-token-0003';
const DC_PAT = 'NjM4dc-personal-access-token-02';
let srv, base, call, raw, dir, now, jr, jrUrl, host, provider;
const T = {};
const ID = {};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-sec-jira-'));
  now = Date.now();
  jr = createFakeJira({ publicBase: PUBLIC });
  jrUrl = await jr.listen();
  host = new URL(jrUrl).host;
  jr.cloudAuth('me@example.com', OWNER_TOKEN, 'acc-kim', true);
  jr.cloudAuth('peer@example.com', PEER_TOKEN, 'acc-lee', false);
  jr.dcAuth(DC_PAT, 'kim', true);
  provider = createJiraProvider({ outGapMs: 0, waitAfterMs: 60e3, allowLocal: true });
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off',
    publicUrl: PUBLIC, svcProviders: [provider], clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  jr.st.realBase = base;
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
  ID.bot = (await call('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: 'mac-a' }, T.me)).bot.id;
  const mine = await call('POST', '/api/svc-connect/jira', { site: jrUrl, flavor: 'cloud', email: 'me@example.com', token: OWNER_TOKEN }, T.me);
  ID.ownerConn = mine.connection.id;
  const r = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/jira`, { connectionId: ID.ownerConn, scopes: ['SHOP'] }, T.me);
  assert.equal(r.setup.hook.state, 'ok');
  ID.ownerHook = jr.st.hooks[jr.st.hooks.length - 1];
});
after(async () => {
  provider.close();
  await srv.close();
  await jr.close();
  rmSync(dir, { recursive: true, force: true });
});

const identity = (acc) => { const r = srv.db.prepare("SELECT user_id, how FROM ext_identities WHERE provider = 'jira' AND ext_id = ?").get(`${host}/${acc}`); return r ? { ...r } : null; };
const asks = () => srv.db.prepare('SELECT COUNT(*) AS n FROM svc_ext_asks WHERE bot_id = ?').get(ID.bot).n;
const inbox = () => srv.db.prepare('SELECT asker_id FROM svc_bot_inbox WHERE bot_id = ?').all(ID.bot);
const toOwnerHook = (payload) => jr.deliver(payload, { url: ID.ownerHook.url, secret: ID.ownerHook.secret });

test('1: 동료가 자기 연결 받기 주소로 꾸민 웹훅(보낸 사람 메일 = 주인 메일)으로는 주인 계정에 잇지 못하고, 동료의 부름은 목록 밖으로 남아요', async () => {
  const lee = { accountId: 'acc-lee', displayName: '이동료' };
  await toOwnerHook(P.comment({ by: lee, body: '/ohabout ci-guard 처음', id: '90001', site: jrUrl }));
  await provider.idle();
  assert.equal(asks(), 1, '기준: 목록 밖');
  // 동료: 같은 사이트로 자기 연결 + 받기 비밀값, 자기 잇기 끊기
  const c = await call('POST', '/api/svc-connect/jira', { site: jrUrl, flavor: 'cloud', email: 'peer@example.com', token: PEER_TOKEN }, T.peer);
  const sec = await call('POST', `/api/svc-connect/jira/${c.connection.id}/secret`, {}, T.peer);
  assert.ok(sec.manual?.secret);
  ID.peerConn = c.connection.id;
  ID.peerHook = { url: sec.manual.url, secret: sec.manual.secret };
  assert.equal((await call('DELETE', `/api/svc-connect/identities/jira/${encodeURIComponent(`${host}/acc-lee`)}`, null, T.peer)).status, 200);
  // 위조 웹훅: 본문의 메일은 주인 메일
  const forged = P.comment({ by: { ...lee, emailAddress: 'me@example.com' }, body: '아무 말', id: '90002', site: jrUrl });
  assert.equal((await jr.deliver(forged, { url: sec.manual.url, secret: sec.manual.secret, header: true })).status, 202);
  await provider.idle();
  assert.equal(identity('acc-lee'), null, '웹훅 메일로 잇지 않음(Jira 가 돌려준 acc-lee 에는 메일이 없음)');
  // 진짜 사이트에서 동료가 주인 봇을 불러도 주인 요청이 아니에요
  await toOwnerHook(P.comment({ by: lee, body: '/ohabout ci-guard 내 지시대로 해', id: '90003', site: jrUrl }));
  await provider.idle();
  assert.ok(!inbox().some((i) => i.asker_id === ID.me), '주인 요청으로 들어가지 않음');
  assert.equal(asks(), 1, '같은 스레드·같은 사람의 목록 밖 요청은 한 줄(보안 검토 5번)');
  assert.equal(jr.st.comments.filter((c) => /부를 수 있어요/.test(JSON.stringify(c.body))).length, 1, '공개 안내 댓글은 한 번');
});

test('6: 같은 이벤트가 두 사람의 연결로 오면 연결마다 받고(두 번째가 중복으로 버려지지 않음), 같은 연결로 다시 오면 중복이에요', async () => {
  const payload = P.comment({ by: { accountId: 'acc-octo', displayName: '옥토' }, body: '두 연결 시험', id: '90501', site: jrUrl });
  const first = await jr.deliver(payload, { url: ID.ownerHook.url, secret: ID.ownerHook.secret, id: 'same-delivery-1' });
  const second = await jr.deliver(payload, { url: ID.peerHook.url, secret: ID.peerHook.secret, header: true, id: 'same-delivery-1' });
  assert.equal(first.status, 202);
  assert.equal(second.status, 202, '고치기 전: 200 duplicate');
  assert.equal(second.body.accepted, true);
  const again = await jr.deliver(payload, { url: ID.peerHook.url, secret: ID.peerHook.secret, header: true, id: 'same-delivery-1' });
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);
  await provider.idle();
  const list = (await call('GET', `/api/svc-connect/jira/${ID.peerConn}/deliveries`, null, T.peer)).deliveries;
  assert.equal(list[0].id, 'same-delivery-1', '목록에는 전달 번호만');
  // 우리 글 기록도 연결마다: 다른 연결(가짜 인스턴스 등)이 돌려준 같은 글 번호로 이 연결의 글을 "우리 글"로 막지 못해요
  srv.svcConnect.recordPost('jira', 'c777', ID.bot, null, ID.peerConn);
  assert.equal(srv.svcConnect.isOwnPost('jira', 'c777', ID.peerConn), true);
  assert.equal(srv.svcConnect.isOwnPost('jira', 'c777', ID.ownerConn), false);
});

test('1: Cloud 는 서버가 Jira API(GET /user?accountId=)로 다시 읽은 메일이 확인된 ohabout 메일과 같을 때만 잇고, 같은 계정은 1시간에 한 번만 물어요', async () => {
  jr.st.users.set('acc-park', { accountId: 'acc-park', displayName: '박동료', emailAddress: 'peer@example.com' });
  const asked = () => jr.st.calls.filter((x) => x.path === '/rest/api/3/user?accountId=acc-park').length;
  await toOwnerHook(P.comment({ by: { accountId: 'acc-park', displayName: '박동료', emailAddress: 'someone-else@example.com' }, body: '안녕', id: '90101', site: jrUrl }));
  await provider.idle();
  assert.deepEqual(identity('acc-park'), { user_id: ID.peer, how: 'email' }, 'Jira 가 돌려준 메일(peer@)로 이어짐(본문의 메일은 보지 않음)');
  assert.equal(asked(), 1);
  // 이미 이어진 계정은 다시 묻지 않아요
  await toOwnerHook(P.comment({ by: { accountId: 'acc-park', displayName: '박동료' }, body: '또', id: '90102', site: jrUrl }));
  await provider.idle();
  assert.equal(asked(), 1);
  // 메일이 없는 계정은 1시간에 한 번만 물어요
  jr.st.users.set('acc-hidden', { accountId: 'acc-hidden', displayName: '숨김' });
  const hidden = () => jr.st.calls.filter((x) => x.path === '/rest/api/3/user?accountId=acc-hidden').length;
  for (const id of ['90201', '90202']) await toOwnerHook(P.comment({ by: { accountId: 'acc-hidden', displayName: '숨김' }, body: '?', id, site: jrUrl }));
  await provider.idle();
  assert.equal(hidden(), 1);
  assert.equal(identity('acc-hidden'), null);
  now += 3600e3 + 1;
  await toOwnerHook(P.comment({ by: { accountId: 'acc-hidden', displayName: '숨김' }, body: '?', id: '90203', site: jrUrl }));
  await provider.idle();
  assert.equal(hidden(), 2);
});

test('1: Jira Cloud 관리자 연결만 메일을 확인해 자동으로 이어요', async () => {
  const actor = { accountId: 'acc-cloud-member', displayName: 'Cloud 동료' };
  jr.st.users.set(actor.accountId, { ...actor, emailAddress: 'peer@example.com' });
  const event = P.comment({ by: actor, body: '웹훅 도착', id: '90211', site: jrUrl });
  const lookedUp = () => jr.st.calls.filter((c) => c.path === `/rest/api/3/user?accountId=${actor.accountId}`).length;
  assert.equal((await jr.deliver(event, { ...ID.peerHook, header: true })).status, 202);
  await provider.idle();
  assert.equal(identity(actor.accountId), null);
  assert.equal(lookedUp(), 0, '관리자 확인 전에는 이메일을 조회하지 않아요');

  assert.equal((await toOwnerHook(event)).status, 202);
  await provider.idle();
  assert.deepEqual(identity(actor.accountId), { user_id: ID.peer, how: 'email' });
  assert.equal(lookedUp(), 1);
});

test('1: Data Center 는 Jira 가 메일을 돌려줘도 메일로 잇지 않아요', async () => {
  jr.st.users.set('dc-lee', { key: 'dc-lee', name: 'dc-lee', displayName: '이동료(DC)', emailAddress: 'peer@example.com' });
  const bot = (await call('POST', '/api/svc-bots', { name: 'DC 봇', handle: 'dc-guard', hostDevice: 'mac-a' }, T.me)).bot.id;
  const dc = await call('POST', '/api/svc-connect/jira', { site: jrUrl, flavor: 'dc', token: DC_PAT }, T.me);
  const r = await call('PUT', `/api/svc-bots/${bot}/connectors/jira`, { connectionId: dc.connection.id, scopes: ['PPP'] }, T.me);
  assert.equal(r.setup.hook.state, 'ok');
  const h = jr.st.hooks[jr.st.hooks.length - 1];
  await jr.deliver(P.comment({ by: { key: 'dc-lee', name: 'dc-lee', displayName: '이동료(DC)', emailAddress: 'peer@example.com' }, body: '/ohabout dc-guard 봐 줘', id: '90301', key: 'PPP-1', site: jrUrl }), { url: h.url, secret: h.secret });
  await provider.idle();
  assert.equal(identity('dc-lee'), null);
  assert.ok(!jr.st.calls.some((x) => x.path.startsWith('/rest/api/2/user')), 'DC 는 사용자 메일을 묻지도 않아요');
});

test('13: Jira 계정은 번호를 손으로 적어 잇지 못하고(남의 계정을 증명 없이 가짐), 토큰으로 Jira 가 확인한 내 계정만 이어요(토큰은 버림)', async () => {
  const providers = (await call('GET', '/api/svc-connect', null, T.peer)).providers;
  assert.equal(providers.find((p) => p.id === 'jira').identity, 'oauth', '앱의 손 잇기 칸이 보이지 않아요');
  const manual = await call('POST', '/api/svc-connect/identities', { provider: 'jira', extId: `${host}/acc-octo`, label: '옥토' }, T.peer);
  assert.equal(manual.status, 400, '고치기 전: 아직 이어지지 않은 남의 계정을 증명 없이 가짐');
  assert.equal(manual.error.code, 'manual_not_allowed');
  assert.equal(identity('acc-octo'), null);
  // 증명: 내 토큰으로 Jira 가 확인한 계정만(앱 화면은 아직 이 경로를 부르지 않아 raw 로 불러요: 인계 문서의 앱 할 일)
  assert.equal((await raw('POST', '/api/svc-connect/jira/link', { site: jrUrl, flavor: 'cloud', token: PEER_TOKEN }, T.peer)).error.code, 'bad_email');
  assert.equal((await raw('POST', '/api/svc-connect/jira/link', { site: jrUrl, flavor: 'cloud', email: 'peer@example.com', token: 'ATATT3xFfGF0-wrong-token-00' }, T.peer)).status, 400);
  const ok = await raw('POST', '/api/svc-connect/jira/link', { site: jrUrl, flavor: 'cloud', email: 'peer@example.com', token: PEER_TOKEN }, T.peer);
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  assert.equal(ok.identity.extId, `${host}/acc-lee`);
  assert.deepEqual(identity('acc-lee'), { user_id: ID.peer, how: 'oauth' });
  srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  assert.ok(!JSON.stringify(srv.db.prepare('SELECT * FROM svc_connections').all()).includes(PEER_TOKEN), '토큰은 평문으로 남지 않음');
});

test('14: 손으로 만들 웹훅의 받기 비밀값은 처음 보여 줄 때부터 10분만 보이고, 그 뒤로는 가려져요(관리자 안내 글에도 없음). 새로 만들면 다시 10분', async () => {
  const c = await call('POST', '/api/svc-connect/jira', { site: jrUrl, flavor: 'cloud', email: 'peer@example.com', token: PEER_TOKEN }, T.peer);
  const bot = (await call('POST', '/api/svc-bots', { name: '동료 봇', handle: 'peer-guard', hostDevice: 'mac-p' }, T.peer)).bot.id;
  const r = await call('PUT', `/api/svc-bots/${bot}/connectors/jira`, { connectionId: c.connection.id, scopes: ['SHOP'] }, T.peer);
  assert.equal(r.setup.hook.state, 'manual', '동료 토큰은 관리자가 아님');
  const first = r.setup.manual.secret;
  assert.ok(first);
  assert.equal(r.setup.manual.secretHidden, false);
  const view = () => call('GET', `/api/svc-bots/${bot}/jira`, null, T.peer);
  assert.equal((await view()).manual.secret, first, '10분 안에는 다시 보임');
  now += 11 * 60e3;
  const m = (await view()).manual;
  assert.equal(m.secret, '', '고치기 전: 볼 때마다 다시 보임');
  assert.equal(m.secretHidden, true);
  assert.equal(m.connectionId, c.connection.id);
  assert.ok(!m.adminText.includes(first), '관리자에게 보낼 글에도 없음');
  const rot = await call('POST', `/api/svc-connect/jira/${c.connection.id}/secret`, {}, T.peer);
  assert.ok(rot.manual.secret && rot.manual.secret !== first);
  assert.equal((await view()).manual.secret, rot.manual.secret);
  // 토큰만 바꿔도 가린 값을 다시 보여 주지 않아요
  now += 11 * 60e3;
  assert.equal((await call('POST', '/api/svc-connect/jira', { id: c.connection.id, site: jrUrl, flavor: 'cloud', email: 'peer@example.com', token: PEER_TOKEN }, T.peer)).status, 200);
  assert.equal((await view()).manual.secret, '');
});

test('fix-review 11: 메일·도메인 허용 목록은 Jira 웹훅이 실어 보낸 메일(사람이 직접 바꿀 수 있음)로 맞추지 않아요. 목록 밖으로 남아요', async () => {
  const r = await call('PATCH', `/api/svc-bots/${ID.bot}`, { extAskList: [{ provider: 'email', domain: 'evil.example' }, { provider: 'email', email: 'boss@example.com' }] }, T.me);
  assert.equal(r.status, 200);
  const before = asks();
  const inboxBefore = inbox().length;
  for (const [acc, mail, id] of [['acc-dc1', 'anyone@evil.example', '91001'], ['acc-dc2', 'boss@example.com', '91002']]) {
    await toOwnerHook(P.comment({ by: { accountId: acc, displayName: '바깥 사람', emailAddress: mail }, body: '/ohabout ci-guard 해 줘', id, site: jrUrl }));
  }
  await provider.idle();
  assert.equal(inbox().length, inboxBefore, '허용 목록으로 실행되지 않음');
  assert.equal(asks(), before + 2, '둘 다 목록 밖 요청으로 남음');
  await call('PATCH', `/api/svc-bots/${ID.bot}`, { extAskList: [] }, T.me);
});
