// 서비스 봇 서버 보안 회귀 시험: 로그인 없는 받기 주소.
//   11  범용 웹훅: X-Ohabout-Timestamp 를 함께 서명(±5분) · 멈춘 동안 온 전달도 받은 것으로 적음 · 서버 보관 열쇠를 바꿔도 중복 거르기를 잊지 않음
//   7   서비스 거부: 없는 주소는 본문을 읽지 않고 401 · IP 마다 동시에 받는 수 · 본문을 다 받는 시간(넘으면 끊음) · 서명 거절 감사 기록은 봇마다 1분에 한 줄
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createRoomServer } from '../src/server.js';
import { rotateSvcSecretKey } from '../src/svcSeal.js';
import { appClient } from './support/client.js';

let srv, base, call, dir, dbPath;
const T = {};
const ID = {};
const BODY_MS = 500; // 시험: 본문을 다 받는 시간(운영 10초)
const opts = () => ({ dbPath, rateLimit: false, allowedDomain: 'example.com', serviceBots: true, requestLog: 'off', publicUrl: 'https://ohabout.example.com', svcTickMs: 3600e3, svcHookBodyMs: BODY_MS });
async function start() {
  srv = createRoomServer(opts());
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-sec-hook-'));
  dbPath = join(dir, 'rooms.db');
  await start();
  call = appClient(async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  });
  await call('POST', '/api/signup', { email: 'me@example.com', name: '나', password: 'password-me-1' });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  ID.bot = (await call('POST', '/api/svc-bots', { name: '웹훅 봇', handle: 'hook-bot', hostDevice: 'mac-a' }, T.me)).bot.id;
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'webhook' }, T.me);
  ID.trig = t.trigger.id;
  ID.hook = t.hook;
});
after(async () => { await srv.close(); rmSync(dir, { recursive: true, force: true }); });

const nowSec = () => Math.floor(Date.now() / 1000);
const sign = (secret, body, ts = String(nowSec())) => ({ 'X-Ohabout-Timestamp': ts, 'X-Ohabout-Signature': `sha256=${crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}` });
async function post(headers, body) {
  const res = await fetch(`${base}/hooks/sb/${ID.hook.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
const queued = () => srv.db.prepare("SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE bot_id = ? AND state = 'queued'").get(ID.bot).n;

test('11: 범용 웹훅은 시각을 함께 서명해야 받고(시각 없는 옛 서명·5분 넘은 시각·시각 바꿔치기는 401), 가로챈 요청은 5분 뒤 다시 보내도 401', async () => {
  const body = JSON.stringify({ text: '배포 끝', n: 1 });
  const oldStyle = { 'X-Ohabout-Signature': `sha256=${crypto.createHmac('sha256', ID.hook.secret).update(body).digest('hex')}` };
  assert.equal((await post(oldStyle, body)).status, 401, '고치기 전: 본문만 서명하면 언제든 다시 받음');
  assert.equal((await post(sign(ID.hook.secret, body, String(nowSec() - 6 * 60)), body)).status, 401, '6분 전 시각');
  const good = sign(ID.hook.secret, body);
  assert.equal((await post({ ...good, 'X-Ohabout-Timestamp': String(nowSec() + 30) }, body)).status, 401, '시각만 바꾸면 서명이 틀림');
  const ok = await post(good, body);
  assert.equal(ok.status, 202);
  assert.equal(ok.queued, true);
  assert.equal((await post(good, body)).duplicate, true, '5분 안에 같은 요청은 중복');
});

test('11: 멈춘 동안 온 전달도 받은 것으로 적어, 켠 뒤 같은 전달을 다시 보내도 실행하지 않아요', async () => {
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${ID.trig}`, { state: 'paused' }, T.me)).status, 200);
  const body = JSON.stringify({ text: '멈춘 동안', n: 2 });
  const h = sign(ID.hook.secret, body);
  const paused = await post(h, body);
  assert.deepEqual([paused.status, paused.reason], [202, 'paused']);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${ID.trig}`, { state: 'on' }, T.me)).status, 200);
  const before = queued();
  const replay = await post(h, body);
  assert.equal(replay.status, 200, '고치기 전: 202 queued');
  assert.equal(replay.duplicate, true);
  assert.equal(queued(), before);
});

test('11: 서버 보관 열쇠를 바꿔도 24시간 중복 거르기 기록을 잊지 않아요(고치기 전: 열쇠를 바꾸면 기록을 지워 다시 받음)', async () => {
  const body = JSON.stringify({ text: '열쇠 바꾸기 전', n: 3 });
  const h = sign(ID.hook.secret, body);
  assert.equal((await post(h, body)).status, 202);
  await srv.close();
  const db = new DatabaseSync(dbPath);
  const r = rotateSvcSecretKey(db, dbPath);
  assert.ok(r.relocked >= 1);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM svc_hook_seen').get().n > 0, '기록이 남아 있음');
  db.close();
  await start();
  const replay = await post(h, body);
  assert.equal(replay.status, 200);
  assert.equal(replay.duplicate, true);
  const fresh = JSON.stringify({ text: '열쇠 바꾼 뒤', n: 4 });
  assert.equal((await post(sign(ID.hook.secret, fresh), fresh)).status, 202, '새 전달은 받음(비밀값은 새 열쇠로 다시 잠김)');
});

/** 본문을 다 보내지 않는 느린 요청(Content-Length 만큼 보내지 않고 기다림). → { done: Promise<{ status } | { closed: true }>, req } */
function slow(path, size = 1000) {
  const req = http.request(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': String(size) }, agent: false });
  const done = new Promise((resolve) => {
    req.on('response', (res) => { res.resume(); resolve({ status: res.statusCode, at: Date.now() }); });
    req.on('error', () => resolve({ closed: true, at: Date.now() }));
    req.on('close', () => resolve({ closed: true, at: Date.now() }));
  });
  req.write('{"text":"');
  return { req, done };
}

test('7: 없는 받기 주소는 본문을 기다리지 않고 바로 401(서명이 틀린 것과 같은 답)', async () => {
  const t0 = Date.now();
  const r = slow(`/hooks/sb/${'B'.repeat(43)}`);
  const out = await r.done;
  assert.equal(out.status, 401);
  assert.ok(out.at - t0 < BODY_MS, '본문을 다 받을 때까지 기다리지 않음');
  r.req.destroy();
});

test('7: IP 마다 동시에 받는 수를 넘으면 429, 본문을 정해진 시간 안에 다 보내지 않으면 끊고 자리를 비워요', async () => {
  const path = `/hooks/sb/${ID.hook.id}`;
  const held = Array.from({ length: 4 }, () => slow(path));
  await new Promise((r) => setTimeout(r, 100));
  const body = JSON.stringify({ text: '정상 웹훅', n: 7 });
  const blocked = await post(sign(ID.hook.secret, body), body);
  assert.equal(blocked.status, 429, '느린 연결 4개로 같은 IP 의 자리가 참');
  const ends = await Promise.all(held.map((h) => h.done));
  assert.ok(ends.every((e) => e.closed || e.status >= 400), '느린 연결은 끊김');
  const ok = await post(sign(ID.hook.secret, body), body);
  assert.equal(ok.status, 202, '자리가 비면 정상 웹훅을 받음');
});

test('fix-review 12: 1MB 를 넘는 본문을 거절(413)한 뒤 남은 본문을 흘려 버리는 동안에도 IP 자리와 본문 마감을 쥐고, 조금만 흘리고 Connection: close', async () => {
  const path = `/hooks/sb/${ID.hook.id}`;
  const big = Array.from({ length: 4 }, () => {
    const h = http.request(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': String(2_000_000) }, agent: false });
    const done = new Promise((resolve) => {
      h.on('response', (res) => { res.resume(); resolve({ status: res.statusCode, connection: res.headers.connection }); });
      h.on('error', () => resolve({ closed: true }));
    });
    const closed = new Promise((resolve) => { h.on('close', () => resolve(Date.now())); h.on('error', () => resolve(Date.now())); });
    h.write('x');
    return { h, done, closed };
  });
  const outs = await Promise.all(big.map((b) => b.done));
  assert.ok(outs.every((o) => o.status === 413), '크기 초과는 바로 413');
  assert.ok(outs.every((o) => o.connection === 'close'), 'Connection: close');
  const body = JSON.stringify({ text: '정상 웹훅', n: 12 });
  // 고치기 전: 413 을 보내자마자 자리를 놓아 같은 IP 의 큰 본문 연결이 30초씩 자리 밖에서 흘렀어요
  assert.equal((await post(sign(ID.hook.secret, body), body)).status, 429, '흘려 버리는 동안 자리를 쥠');
  // 본문 마감(svcHookBodyMs)이 지나면 서버가 끊고 자리를 놓아요(고치기 전 흘리기는 30초)
  const t0 = Date.now();
  let freedAt = 0;
  while (Date.now() - t0 < BODY_MS * 4) {
    await new Promise((r) => setTimeout(r, 100));
    if ((await post(sign(ID.hook.secret, body), body)).status === 202) { freedAt = Date.now() - t0; break; }
  }
  assert.ok(freedAt > 0, '본문 마감 안에 끊고 자리를 비움');
  for (const b of big) b.h.destroy();
  // 흘려 버리는 양은 1MB 까지만(예전 2MB): 넘게 보내면 마감 전에 끊어요
  const h = http.request(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': String(2_000_000) }, agent: false });
  const cut = new Promise((resolve) => { h.on('close', resolve); h.on('error', resolve); h.on('response', (res) => res.resume()); });
  h.write(Buffer.alloc(1536 * 1024, 120));
  const tc = Date.now();
  await cut;
  assert.ok(Date.now() - tc < BODY_MS, '흘리는 양을 넘으면 마감 전에 끊김');
  await new Promise((r) => setTimeout(r, BODY_MS));
});

test('7: 서명이 틀린 요청이 쏟아져도 감사 기록(hook_reject)은 봇마다 1분에 한 줄', async () => {
  const rows = () => srv.db.prepare("SELECT COUNT(*) AS n FROM svc_bot_audit WHERE bot_id = ? AND action = 'hook_reject' AND detail LIKE 'signature:%'").get(ID.bot).n;
  const before = rows();
  for (let i = 0; i < 20; i++) assert.equal((await post({ 'X-Ohabout-Timestamp': String(nowSec()), 'X-Ohabout-Signature': `sha256=${'0'.repeat(64)}` }, `{"n":${i}}`)).status, 401);
  assert.ok(rows() - before <= 1, `늘어난 줄 ${rows() - before}`);
});
