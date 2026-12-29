// 쉬던 연결을 다시 쓰다 끊긴 읽기 요청은 한 번만 다시 보내요(배포 전 확인 F: 폰에서 로그인 뒤 잠시 쉬었다 연 첫 채널이 실패).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Connection } from '../core/connection.mjs';
import { onFakeTime } from './support/fakeTime.mjs';

const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });

test('연결 실패(TypeError)한 GET 은 한 번 다시 보내 성공하고, 두 번 실패하면 offline, 쓰기 요청은 다시 보내지 않음', async () => {
  const calls = [];
  let fails = 1;
  const c = new Connection({ fetch: async (url, init) => { calls.push(init.method); if (fails-- > 0) throw new TypeError('Failed to fetch'); return ok(); } });
  c.configure({ serverUrl: 'http://127.0.0.1:1', token: 't' });
  assert.deepEqual(await c.api('GET', '/api/rooms/1'), { ok: true });
  assert.deepEqual(calls, ['GET', 'GET']);
  calls.length = 0; fails = 2;
  await assert.rejects(c.api('GET', '/api/rooms/1'), (e) => e.code === 'offline');
  assert.deepEqual(calls, ['GET', 'GET'], '두 번까지만');
  calls.length = 0; fails = 1;
  await assert.rejects(c.api('POST', '/api/rooms/1/messages', { body: 'x' }), (e) => e.code === 'offline');
  assert.deepEqual(calls, ['POST'], '쓰기는 다시 보내지 않음(두 번 올라갈 수 있음)');
  calls.length = 0; fails = 1;
  const ac = new AbortController(); ac.abort();
  await assert.rejects(c.api('GET', '/api/rooms/1', undefined, { signal: ac.signal }));
  assert.equal(calls.length, 1, '멈춘 요청은 다시 보내지 않음');
});

test('R5: 다시 보낸 GET 은 처음 정한 시간에서 남은 만큼만 기다리고, 남은 시간이 짧으면 다시 보내지 않음', () => onFakeTime(async () => {
  let n = 0;
  const c = new Connection({ fetch: async (url, init) => {
    n += 1;
    await new Promise((r) => setTimeout(r, n === 1 ? 300 : 0));
    if (n === 1) throw new TypeError('Failed to fetch');
    // 두 번째 요청의 시간 제한: 남은 시간(1000-300 언저리) 안에 끝나는지 신호로 봐요
    await new Promise((r, j) => { const t = setTimeout(r, 900); init.signal.addEventListener('abort', () => { clearTimeout(t); j(Object.assign(new Error('timeout'), { name: 'TimeoutError' })); }); });
    return ok();
  } });
  c.configure({ serverUrl: 'http://127.0.0.1:1', token: 't' });
  const t0 = Date.now();
  await assert.rejects(c.api('GET', '/api/x', undefined, { timeout: 1000 }));
  const all = Date.now() - t0;
  assert.ok(n === 2 && all >= 990 && all <= 1010, `두 번을 합쳐 처음 시간(${n}번, ${all}ms)`);
  n = 0;
  const late = new Connection({ fetch: async () => { n += 1; await new Promise((r) => setTimeout(r, 700)); throw new TypeError('Failed to fetch'); } });
  late.configure({ serverUrl: 'http://127.0.0.1:1', token: 't' });
  await assert.rejects(late.api('GET', '/api/x', undefined, { timeout: 1000 }), (e) => e.code === 'offline');
  assert.equal(n, 1, '남은 시간 300ms 는 다시 보내지 않음');
}));

test('서버가 잠시 막으면(429) 다시 해도 되는 때(초)를 오류에 함께 담아요. 모르면 비워 둬요', async () => {
  const conn = new Connection();
  const ask = async (status, headers) => {
    conn.fetchImpl = async () => new Response(JSON.stringify({ error: { code: 'too_fast', message: '요청이 너무 많아요.' } }), { status, headers });
    return conn.request('http://127.0.0.1:1', 'GET', '/api/x', undefined, 1000).then(() => null, (e) => e);
  };
  const blocked = await ask(429, { 'Retry-After': '12' });
  assert.deepEqual([blocked.status, blocked.code, blocked.retryAfter], [429, 'too_fast', 12]);
  assert.equal((await ask(429, {})).retryAfter, undefined);
  assert.equal((await ask(503, { 'Retry-After': '12' })).retryAfter, undefined);
});
