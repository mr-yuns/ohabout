// 서비스 봇 3단계(설계안 9절 PR 3): 실제 방 서버 + Mac 실행기(app/electron/serviceBots/runner.mjs) + 가짜 플랫폼.
// 웹훅 → 대기열 → 실행기가 받아(임대) → 안전 모드 실행 → 진행 카드(봇 글)를 고쳐 가며 → 결과 → ack(사용량·잠근 요약),
// 진행 카드 고치기 규칙(server/src/svcBots.js cardEditable: 봇 주인·그 실행의 카드·도는 중·임대를 쥔 기기만), 남의 멘션(안전 모드, 부른 글만 읽기),
// 주인 Mac 이 꺼져 있던 동안 쌓인 요청을 켜면 받아 실행.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { appClient } from './support/client.js';
import { sealOwned, openAtRest } from '../../app/core/sealed.mjs';
import { SvcRunner } from '../../app/electron/serviceBots/runner.mjs';
import { SvcHome } from '../../app/electron/serviceBots/home.mjs';
import { createExecute } from '../../app/electron/serviceBots/execute.mjs';

let srv, base, call, raw, dir;
const T = {};
const ID = {};
let room;
const DEVICE = 'mac-a';

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-runner-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, publicUrl: 'https://ohabout.example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${pending.id}`, { status: 'active' }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '실행기 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  const bot = (await call('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: DEVICE, whoCanAsk: 'room' }, T.me)).bot;
  ID.bot = bot.id;
  const sealed = sealOwned({ purpose: 'CI 실패를 살펴요', platform: 'claude', permission: 'bypass' }, call.vault(T.me), { key: `svcbot:${bot.id}`, rev: bot.rev + 1 });
  assert.equal((await call('PATCH', `/api/svc-bots/${bot.id}`, { sealed, baseRev: bot.rev }, T.me)).status, 200);
  assert.equal((await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me)).status, 200);
  const made = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'webhook', targetRoom: room }, T.me);
  assert.equal(made.status, 200, JSON.stringify(made.error));
  ID.hook = made.hook;
  const raw2 = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'webhook', action: 'raw', targetRoom: room }, T.me);
  ID.rawHook = raw2.hook;
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

const hmacHex = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('hex');
async function fire(hook, value) {
  const body = JSON.stringify(value);
  const path = new URL(hook.url).pathname;
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ohabout-Timestamp': ts, 'X-Ohabout-Signature': `sha256=${hmacHex(hook.secret, `${ts}.${body}`)}` }, body });
  return { status: res.status, ...(await res.json()) };
}
// 앱의 secureConn 처럼: 방 글은 잠가 올리고 받은 글은 풀고, 실패는 던져요.
const apiAs = (token) => async (method, path, body) => {
  const out = await call(method, path, body ?? null, token);
  if (out?.error) throw Object.assign(new Error(out.error.message), { code: out.error.code, status: out.status });
  return out;
};
function mkRunner(answer, opts = {}) {
  const calls = [];
  const run = async (o) => { calls.push(o); return { text: typeof answer === 'function' ? await answer(o) : answer, usage: { input: 120, output: 30 } }; };
  const home = new SvcHome({ root: () => dir, server: () => base, userId: () => ID.me });
  const runner = new SvcRunner({
    api: apiAs(T.me), me: () => call.vault(T.me), device: () => DEVICE, home, execute: createExecute({ runners: { claude: run, codex: run, acp: run } }),
    askApproval: async () => 'deny', leaseEveryMs: 50, cardEveryMs: 0, ...opts,
  });
  return { runner, calls };
}
const runsOf = async () => (await call('GET', `/api/svc-bots/${ID.bot}/runs`, null, T.me)).runs;
async function until(pred, what, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end;) { const v = await pred(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail(`${what} 을(를) 기다리다 끝났어요`);
}
const messageAs = async (token, id) => (await call('GET', `/api/rooms/${room}/messages/${id}`, null, token)).message;

test('웹훅 → 실행기 → 진행 카드 → 결과: 카드는 하나, 구성원에게 결과로 보이고, 실행은 done(플랫폼·사용량·잠근 요약)', async () => {
  const { runner, calls } = mkRunner('배포 실패 원인은 캐시 키예요. 다시 돌리면 돼요.');
  assert.equal((await fire(ID.hook, { text: 'main #42 실패' })).status, 202);
  runner.setUser({ id: ID.me, features: { serviceBots: true } });
  const run = await until(async () => (await runsOf()).find((r) => r.state === 'done'), '실행 끝');
  await runner.stop();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].mode, 'summary', '웹훅은 안전 모드(격리)');
  assert.match(calls[0].prompt, /main #42 실패/);
  assert.equal(run.platform, 'claude');
  assert.equal(run.usage.inputTokens, 120);
  assert.ok(run.usage.ms >= 0);
  assert.ok(run.cardMessageId);
  assert.equal(openAtRest(run.summary, call.vault(T.me), { key: `svcrun:${run.id}`, rev: 1 }).text, '배포 실패 원인은 캐시 키예요. 다시 돌리면 돼요.');
  const card = await messageAs(T.peer, run.cardMessageId);
  assert.equal(card.authorIsAi, true);
  assert.equal(card.meta.svcBot.id, ID.bot);
  assert.equal(card.meta.svcBot.name, 'CI 지킴이');
  assert.match(card.body, /^배포 실패 원인은 캐시 키예요/);
  const list = (await call('GET', `/api/rooms/${room}`, null, T.peer)).messages.filter((m) => m.meta?.svcBot?.run === run.id);
  assert.equal(list.length, 1, '결과를 따로 올리지 않고 카드를 고침');
  ID.doneCard = run.cardMessageId;
});

test('진행 카드 고치기 규칙: 도는 실행의 카드만, 임대를 쥔 기기만, 주인만, 끝나면 못 고침, 카드로 봇을 부르지 못함', async (t) => {
  const initialEdit = Promise.withResolvers();
  const answer = Promise.withResolvers();
  const initialText = '⏳ 일하는 중 · 안전 모드로 살펴보는 중';
  const api = apiAs(T.me);
  const { runner } = mkRunner(async () => { await answer.promise; return '끝'; }, {
    api: async (method, path, body) => {
      if (method === 'PATCH' && body?.body?.startsWith(initialText)) await initialEdit.promise;
      return api(method, path, body);
    },
  });
  t.after(async () => {
    initialEdit.resolve();
    answer.resolve();
    await runner.stop({ release: false });
  });
  assert.equal((await fire(ID.hook, { text: '두 번째 실패' })).status, 202);
  runner.setUser({ id: ID.me, features: { serviceBots: true } });
  const run = await until(async () => (await runsOf()).find((r) => r.state === 'running' && r.cardMessageId), '도는 실행');
  // 카드 번호는 진행 문구를 올리기 전에 등록돼요. 시험이 수동으로 고치기 전에 지연한 초기 쓰기를 끝내요.
  initialEdit.resolve();
  await until(async () => (await messageAs(T.peer, run.cardMessageId))?.body?.startsWith(initialText), '초기 진행 문구 반영');
  const path = `/api/rooms/${room}/messages/${run.cardMessageId}`;
  const lease = srv.db.prepare('SELECT lease_token FROM svc_bot_inbox WHERE id = (SELECT inbox_id FROM svc_bot_runs WHERE id = ?)').get(run.id).lease_token;
  // 임대 토큰이 없거나 틀리면 같은 기기여도 못 고쳐요(fix-review 12)
  assert.equal((await call('PATCH', path, { body: 'x', svcDevice: DEVICE }, T.me)).error.code, 'ai_not_editable', '임대 토큰 없음');
  assert.equal((await call('PATCH', path, { body: 'x', svcDevice: DEVICE, svcLease: 'wrong-token' }, T.me)).error.code, 'ai_not_editable', '틀린 임대 토큰');
  const ok = await call('PATCH', path, { body: '⏳ 시험이 고침', svcDevice: DEVICE, svcLease: lease }, T.me);
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  assert.equal((await messageAs(T.peer, run.cardMessageId)).body, '⏳ 시험이 고침');
  assert.equal((await call('PATCH', path, { body: 'x', svcDevice: 'mac-b', svcLease: lease }, T.me)).error.code, 'ai_not_editable', '다른 기기');
  assert.equal((await call('PATCH', path, { body: 'x' }, T.me)).error.code, 'ai_not_editable', '기기 표시 없음');
  assert.equal((await call('PATCH', path, { body: 'x', svcDevice: DEVICE, svcLease: lease }, T.peer)).error.code, 'not_author', '남');
  assert.equal((await call('PATCH', path, { body: 'x', svcDevice: DEVICE, svcLease: lease, aiMentions: [ID.peer] }, T.me)).status, 400, '카드로 봇 부르기');
  // 끝난 실행의 카드(앞 시험)는 같은 기기여도 못 고침
  assert.equal((await call('PATCH', `/api/rooms/${room}/messages/${ID.doneCard}`, { body: 'x', svcDevice: DEVICE }, T.me)).error.code, 'ai_not_editable');
  answer.resolve();
  await until(async () => (await runsOf()).find((r) => r.id === run.id && r.state === 'done'), '실행 끝');
  assert.equal((await call('PATCH', path, { body: 'x', svcDevice: DEVICE, svcLease: lease }, T.me)).error.code, 'ai_not_editable', 'ack 뒤');
});

test('그대로 올리기 글(카드가 아닌 봇 글)은 실행 중에도 고칠 수 없어요', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { runner } = mkRunner('x', { ackBackoffMs: [] });
  // 그대로 올리기는 올리자마자 끝나므로, ack 전에 멈춰 두고 글을 고쳐 봐요
  const api = runner.api;
  runner.api = async (m, p, b) => { if (/\/ack$/.test(p)) await gate; return api(m, p, b); };
  assert.equal((await fire(ID.rawHook, { text: '배포 알림 🚀' })).status, 202);
  runner.setUser({ id: ID.me, features: { serviceBots: true } });
  const posted = await until(async () => (await call('GET', `/api/rooms/${room}`, null, T.me)).messages.find((m) => m.body === '배포 알림 🚀'), '그대로 올린 글');
  assert.equal(posted.meta.svcBot.id, ID.bot);
  assert.equal((await call('PATCH', `/api/rooms/${room}/messages/${posted.id}`, { body: '바꿈', svcDevice: DEVICE }, T.me)).error.code, 'ai_not_editable');
  release();
  await until(async () => (await runsOf()).every((r) => r.state !== 'running'), '끝');
  await runner.stop();
});

test('남의 멘션: 안전 모드로 부른 글만 읽고, 결과 카드에 "△△님의 요청"(svcAskedBy)', async () => {
  const { runner, calls } = mkRunner('이동료님, CI 는 지금 초록이에요.');
  const allowed = await call('PUT', '/api/me/ai-consents', { provider: 'claude', scope: 'service', version: 1, roomId: room, allowed: true }, T.peer);
  assert.equal(allowed.status, 200, JSON.stringify(allowed.error));
  const sent = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '@CI 지킴이 지금 CI 어때?', meta: { svcMentions: [ID.bot] } }, T.peer);
  assert.equal(sent.status, 200, JSON.stringify(sent.error));
  runner.setUser({ id: ID.me, features: { serviceBots: true } });
  const run = await until(async () => (await runsOf()).find((r) => r.kind === 'mention' && r.state === 'done'), '멘션 실행');
  await runner.stop();
  assert.equal(calls[0].mode, 'summary');
  assert.doesNotMatch(calls[0].prompt, /이동료|실행기 시험/);
  assert.match(calls[0].prompt, /구성원님의 요청\(답할 것\):\n<flow_input_[0-9a-f]+>\n지금 CI 어때\?/);
  assert.ok(!calls[0].prompt.includes('배포 실패 원인은'), '채널의 앞 대화는 넣지 않음(더 읽기를 청하지 않았음)');
  const card = await messageAs(T.peer, run.cardMessageId);
  assert.equal(card.meta.svcAskedBy, ID.peer);
  assert.match(card.body, /초록이에요/);
});

test('주인 Mac 이 꺼져 있던 동안 쌓인 요청: 켜면 받아 차례로 실행해요(봇마다 한 번에 하나)', async () => {
  for (const n of [1, 2]) assert.equal((await fire(ID.hook, { text: `꺼진 동안 ${n}` })).status, 202);
  const waiting = (await runsOf()).filter((r) => r.state === 'waiting_mac');
  assert.equal(waiting.length, 2);
  const { runner, calls } = mkRunner((o) => `처리: ${/꺼진 동안 (\d)/.exec(o.prompt)?.[1]}`);
  runner.setUser({ id: ID.me, features: { serviceBots: true } });
  await until(async () => (await runsOf()).filter((r) => waiting.some((w) => w.id === r.id) && r.state === 'done').length === 2, '둘 다 끝');
  await runner.stop();
  assert.equal(calls.length, 2);
  assert.deepEqual((await call('GET', `/api/svc-bots/${ID.bot}/inbox`, null, T.me)).items.filter((i) => i.state !== 'expired'), [], '대기열이 비었음');
});

test('서비스 봇을 부른 뒤 실행 Mac이 받기 전에 동의를 철회하면 플랫폼을 호출하지 않아요', async (t) => {
  const grant = { provider: 'claude', scope: 'service', version: 1, roomId: room };
  const { runner, calls } = mkRunner('unused');
  t.after(() => runner.stop());
  assert.equal((await call('PUT', '/api/me/ai-consents', { ...grant, allowed: true }, T.peer)).status, 200);
  const sent = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '@CI 지킴이 확인', meta: { svcMentions: [ID.bot] } }, T.peer);
  assert.equal(sent.status, 200, JSON.stringify(sent.error));
  assert.equal((await call('PUT', '/api/me/ai-consents', { ...grant, allowed: false }, T.peer)).status, 200);
  runner.setUser({ id: ID.me, features: { serviceBots: true } });
  const failed = await until(async () => (await runsOf()).find((r) => r.kind === 'mention' && r.state === 'failed'), '철회 후 전송 차단');
  assert.equal(failed.error, 'ai_consent');
  assert.equal(calls.length, 0);
});
