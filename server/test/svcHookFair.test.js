// 로그인 없는 받기 주소의 자리 나누기(fix-review 12): IP 자리는 IPv6 /64 묶음으로 세고, GitHub 받기의 전체 자리는 IP 묶음마다 공평하게.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer, ipGroup } from '../src/server.js';
import { createFairSlots } from '../src/fairSlots.js';
import { appClient } from './support/client.js';

test('ipGroup: IPv4 는 주소 하나, IPv6 는 앞 64비트(줄임·앞 0·IPv4 대응 주소·영역 표시를 풀어서)', () => {
  assert.equal(ipGroup('203.0.113.7'), '203.0.113.7');
  assert.equal(ipGroup('::ffff:203.0.113.7'), '203.0.113.7');
  for (const a of ['2001:db8:1:2::1', '2001:db8:1:2:aaaa:bbbb:cccc:dddd', '2001:0db8:0001:0002::ffff', '2001:DB8:1:2::9']) assert.equal(ipGroup(a), '2001:db8:1:2::/64', a);
  assert.notEqual(ipGroup('2001:db8:1:3::1'), ipGroup('2001:db8:1:2::1'));
  assert.equal(ipGroup('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(ipGroup('fe80::1%en0'), 'fe80:0:0:0::/64');
  assert.equal(ipGroup(''), 'unknown');
});

test('createFairSlots: soft 까지는 먼저 온 대로, 차면 받는 중인 것이 없는 묶음만 hard 까지, 놓으면 다시', () => {
  const s = createFairSlots({ soft: 4, hard: 6 });
  const held = [];
  for (const g of ['a', 'a', 'b', 'b']) held.push(s.take(g));
  assert.ok(held.every(Boolean));
  assert.equal(s.take('a'), null, '찬 뒤 이미 받는 중인 묶음은 기다림');
  const c = s.take('c');
  const d = s.take('d');
  assert.ok(c && d, '받는 중인 것이 없는 묶음(진짜 전달)은 들어옴');
  assert.equal(s.take('e'), null, 'hard 상한');
  assert.equal(s.size, 6);
  c();
  c();
  assert.equal(s.size, 5, '두 번 놓아도 한 번');
  assert.ok(s.take('e'));
  for (const r of held) r();
  assert.ok(s.take('a'));
  const gh = readFileSync(new URL('../src/connectors/github.js', import.meta.url), 'utf8');
  assert.match(gh, /const slots = createFairSlots\(\{ soft: INFLIGHT_MAX, hard: INFLIGHT_HARD \}\);/);
  assert.match(gh, /const release = slots\.take\(req\.hookIp \|\| 'unknown'\);/);
});

let srv;
let dir;
after(async () => { if (srv) await srv.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

test('받기 주소의 IP 자리는 IPv6 /64 로 묶어 세요: 같은 /64 의 주소를 바꿔도 4자리를 넘지 못해요', async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-hook-fair-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, requestLog: 'off', publicUrl: 'https://ohabout.example.com', svcTickMs: 3600e3, svcHookBodyMs: 600, trustProxy: 1 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const call = appClient(async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  });
  await call('POST', '/api/signup', { email: 'me@example.com', name: '나', password: 'password-me-1' });
  const tok = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const bot = (await call('POST', '/api/svc-bots', { name: '봇', handle: 'fair-bot', hostDevice: 'mac' }, tok)).bot.id;
  const hook = (await call('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'webhook' }, tok)).hook;
  const slow = (ip) => {
    const req = http.request(`${base}/hooks/sb/${hook.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': '1000', 'X-Forwarded-For': ip }, agent: false });
    const done = new Promise((resolve) => { req.on('response', (res) => { res.resume(); resolve(res.statusCode); }); req.on('error', () => resolve(0)); req.on('close', () => resolve(0)); });
    req.write('{"t":"');
    return { req, done };
  };
  const held = ['2001:db8:1:2::1', '2001:db8:1:2::2', '2001:db8:1:2::3', '2001:db8:1:2::4'].map(slow);
  await new Promise((r) => setTimeout(r, 100));
  const fifth = slow('2001:db8:1:2::ffff');
  assert.equal(await fifth.done, 429, '같은 /64 의 다섯째는 자리 없음');
  const other = slow('2001:db8:1:3::1');
  const raced = await Promise.race([other.done, new Promise((r) => setTimeout(() => r('waiting'), 150))]);
  assert.equal(raced, 'waiting', '다른 /64 는 자리를 받아 본문을 기다림');
  for (const h of [...held, other]) h.req.destroy();
  await Promise.all([...held, other].map((h) => h.done));
});
