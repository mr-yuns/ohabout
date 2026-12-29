// 서비스 봇 서버 보안 회귀 시험: 대기열 임대 토큰(실행 Mac 과 맞춘 계약).
//   받기(claim) 답의 leaseToken · 연장·끝·돌려놓기·실행 고치기·원본 답은 body.leaseToken 이 맞아야 함(아니면 409 lease_lost)
//   · 임대가 끝나 같은 Mac 이 다시 받으면 새 토큰이라 옛 실행의 끝은 409(두 번 실행 재현) · 다시 줄 섰지만 아무도 받지 않았으면 옛 토큰의 늦은 끝을 받음
//   · 24시간 만료는 줄 선 요청만(도는 중인 실행은 만료되지 않음: 재현) · 원본 답은 실행마다 한 번
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { appClient } from './support/client.js';

const DEVICE = 'mac-a';
let srv, base, raw, call, dir, now, bot;
const T = {};
const replies = [];
const fake = {
  id: 'fake', label: '가짜', scope: 'user', identity: 'oauth', triggers: true, outGapMs: 0,
  reply: async ({ ref }) => { replies.push(ref.thread); return { postId: `post-${replies.length}` }; },
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-sec-lease-'));
  now = Date.now();
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off',
    publicUrl: 'https://ohabout.example.com', svcProviders: [fake], clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  await call('POST', '/api/signup', { email: 'me@example.com', name: '나', password: 'password-me-1' });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  bot = (await call('POST', '/api/svc-bots', { name: '봇', handle: 'b-one', hostDevice: DEVICE }, T.me)).bot.id;
});
after(async () => { await srv.close(); rmSync(dir, { recursive: true, force: true }); });

// 시험이 토큰을 직접 다뤄요(raw: 시험 클라이언트가 토큰을 채워 넣지 않게)
const claim = async () => (await raw('POST', '/api/svc-bots/inbox/claim', { device: DEVICE }, T.me)).items[0];
const ask = () => raw('POST', `/api/svc-bots/${bot}/ask`, { kind: 'manual' }, T.me);
const lease = (i, leaseToken) => raw('POST', `/api/svc-bots/inbox/${i.id}/lease`, { device: DEVICE, ...(leaseToken !== undefined ? { leaseToken } : {}) }, T.me);
const ack = (i, leaseToken, result = 'done') => raw('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, result, ...(leaseToken !== undefined ? { leaseToken } : {}) }, T.me);
const runOf = (i) => ({ ...srv.db.prepare('SELECT state, error FROM svc_bot_runs WHERE inbox_id = ? ORDER BY id DESC').get(i.id) });

test('4: 받기 답에 임대 토큰이 있고(목록에는 없음), 토큰 없이·틀린 토큰으로는 연장·끝·돌려놓기·실행 고치기가 409 lease_lost', async () => {
  await ask();
  const a = await claim();
  assert.match(a.leaseToken, /^[A-Za-z0-9_-]{24}$/);
  const listed = (await raw('GET', `/api/svc-bots/${bot}/inbox`, null, T.me)).items.find((x) => x.id === a.id);
  assert.equal(listed.leaseToken, undefined, '대기열 목록에는 토큰을 싣지 않아요');
  for (const r of [await lease(a), await lease(a, 'wrong-token'), await ack(a), await ack(a, ''),
    await raw('POST', `/api/svc-bots/inbox/${a.id}/release`, { device: DEVICE }, T.me),
    await raw('PATCH', `/api/svc-bots/runs/${a.runId}`, { state: 'needs_owner' }, T.me),
    await raw('PATCH', `/api/svc-bots/runs/${a.runId}`, { state: 'needs_owner', leaseToken: 'x'.repeat(24) }, T.me)]) {
    assert.equal(r.status, 409);
    assert.equal(r.error.code, 'lease_lost');
  }
  assert.equal((await lease(a, a.leaseToken)).status, 200);
  assert.equal((await raw('POST', `/api/svc-bots/inbox/${a.id}/lease`, { device: 'mac-b', leaseToken: a.leaseToken }, T.me)).status, 409, '다른 Mac 이 같은 토큰을 내도');
  assert.equal((await raw('PATCH', `/api/svc-bots/runs/${a.runId}`, { state: 'needs_owner', leaseToken: a.leaseToken }, T.me)).status, 200);
  assert.equal((await ack(a, a.leaseToken)).status, 200);
  assert.equal(runOf(a).state, 'done');
});

test('4: 임대가 끝나 다시 줄 선 요청을 같은 Mac 이 다시 받으면 새 토큰이라, 옛 실행의 끝은 409 이고 새 실행만 이어 가요(두 번 실행 재현)', async () => {
  await ask();
  const a = await claim();
  now += 11 * 60e3; srv.svcTick(now); // Mac 이 원본 답을 쓰느라 임대를 늘리지 못함
  const b = await claim();
  assert.equal(b.id, a.id, '같은 요청');
  assert.equal(b.tries, 2);
  assert.notEqual(b.leaseToken, a.leaseToken, '새 토큰');
  const oldAck = await ack(a, a.leaseToken);
  assert.equal(oldAck.status, 409, '고치기 전: 200 으로 받아 두 번 실행');
  assert.equal(oldAck.error.code, 'lease_lost');
  assert.equal((await lease(a, a.leaseToken)).status, 409);
  assert.equal((await raw('PATCH', `/api/svc-bots/runs/${a.runId}`, { state: 'running', leaseToken: a.leaseToken }, T.me)).status, 409);
  assert.equal((await lease(b, b.leaseToken)).status, 200, '고치기 전: 404');
  assert.equal((await ack(b, b.leaseToken)).status, 200);
  assert.equal(runOf(b).state, 'done');
});

test('4: 다시 줄 섰지만 아직 아무도 받지 않았으면 옛 토큰의 늦은 끝을 받아 끝내요(연장은 안 됨). 돌려놓은 요청은 토큰을 지워요', async () => {
  await ask();
  const a = await claim();
  now += 11 * 60e3; srv.svcTick(now);
  assert.equal(srv.db.prepare('SELECT state FROM svc_bot_inbox WHERE id = ?').get(a.id).state, 'queued');
  assert.equal((await lease(a, a.leaseToken)).status, 409, '다시 줄 선 요청은 연장하지 않음');
  assert.equal((await ack(a, 'not-the-token')).status, 409);
  assert.equal((await ack(a, a.leaseToken)).status, 200, '늦은 끝');
  assert.equal(runOf(a).state, 'done');
  assert.equal(await claim(), undefined, '다시 받을 것이 없음(두 번 돌지 않음)');
  // 돌려놓기(release)
  await ask();
  const c = await claim();
  assert.equal((await raw('POST', `/api/svc-bots/inbox/${c.id}/release`, { device: DEVICE, leaseToken: c.leaseToken }, T.me)).status, 200);
  assert.equal((await ack(c, c.leaseToken)).status, 409, '돌려놓은 뒤에는 옛 토큰으로 끝낼 수 없음');
  const d = await claim();
  assert.equal(d.id, c.id);
  assert.equal((await ack(d, d.leaseToken)).status, 200);
});

test('4: 24시간 만료는 줄 선 요청만: 만료 직전에 받아 도는 실행은 연장하는 동안 만료되지 않아요(재현)', async () => {
  await ask();
  now += 24 * 3600e3 - 60e3;
  const a = await claim();
  assert.ok(a);
  now += 30e3; assert.equal((await lease(a, a.leaseToken)).status, 200);
  now += 60e3; srv.svcTick(now);
  const l2 = await lease(a, a.leaseToken);
  assert.equal(l2.status, 200, '고치기 전: 409 lease_lost');
  assert.deepEqual(runOf(a), { state: 'running', error: '' }, '고치기 전: failed:expired');
  assert.equal((await ack(a, a.leaseToken)).status, 200);
  // 줄 서 있기만 한 요청은 그대로 24시간에 만료
  await ask();
  now += 24 * 3600e3 + 1; srv.svcTick(now);
  assert.equal(await claim(), undefined);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM svc_bot_runs WHERE bot_id = ? AND error = 'expired'").get(bot).n, 1);
});

test('4: 원본 답은 실행의 요청을 쥔 토큰이어야 하고(남은 요청이면), 실행마다 한 번만 보내요', async () => {
  const conn = srv.svcConnect.saveConnection({ scope: 'user', ownerId: call.vault(T.me).userId, provider: 'fake', secret: { token: 't' } });
  assert.equal((await raw('PUT', `/api/svc-bots/${bot}/connectors/fake`, { connectionId: conn }, T.me)).status, 200);
  const r = srv.svcConnect.receive({ provider: 'fake', connection: srv.svcConnect.connection(conn), bot, kind: 'event', extUser: { id: 'u1' }, ref: { thread: 'th-1' }, payload: {} });
  assert.equal(r.result, 'queued');
  const a = await claim();
  const reply = (leaseToken) => raw('POST', `/api/svc-bots/runs/${a.runId}/reply`, { body: '결과', ...(leaseToken !== undefined ? { leaseToken } : {}) }, T.me);
  assert.equal((await reply()).error.code, 'lease_lost');
  assert.equal((await reply('wrong')).error.code, 'lease_lost');
  assert.equal(replies.length, 0);
  assert.equal((await reply(a.leaseToken)).status, 200);
  const again = await reply(a.leaseToken);
  assert.equal(again.status, 409);
  assert.equal(again.error.code, 'svc_reply_done');
  assert.equal(replies.length, 1, '한 번만 씀');
  assert.equal((await ack(a, a.leaseToken)).status, 200);
  assert.equal((await reply()).error.code, 'svc_reply_done', '요청이 끝난 뒤에도 보낸 실행에는 다시 쓰지 않음');
  assert.equal((await reply(a.leaseToken)).error.code, 'lease_lost', '끝난 실행에 자동 원본 답 토큰을 다시 쓸 수 없음');
});
