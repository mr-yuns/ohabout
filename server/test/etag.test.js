// 읽기 응답의 ETag 와 304: 본문이 같으면 If-None-Match 에 304(본문 없음), 바뀌면 200 과 새 ETag.
// 앞단 압축(Caddy encode)이 붙인 약한 표시(W/)와 꼬리(-gzip·-zstd)는 떼고 견줘요. 작은 응답·쓰기 요청·오류에는 붙이지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer, etagMatches } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

test('ETag 견주기: 같은 값·여러 값·약한 표시·압축 꼬리·*', () => {
  const tag = '"abc"';
  for (const h of ['"abc"', 'W/"abc"', '"abc-gzip"', 'W/"abc-zstd"', '"x", "abc"', '*']) assert.equal(etagMatches(h, tag), true, h);
  for (const h of [undefined, '', '"abd"', '"abc-foo"', 'abcd']) assert.equal(etagMatches(h, tag), false, String(h));
});

test('방 목록: 바뀌지 않았으면 304, 바뀌면 200 과 새 ETag', async (t) => {
  const server = createRoomServer({ rateLimit: false });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  const fetchRaw = (method, route, payload, token, headers = {}) => fetch(origin + route, {
    method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const raw = async (method, route, payload, token) => { const r = await fetchRaw(method, route, payload, token); return { status: r.status, ...await r.json() }; };
  const app = appClient(raw);
  const signed = await app('POST', '/api/signup', { email: 'etag@example.com', name: 'etag', password: 'ohabout-etag-local-2026' });
  const login = await app('POST', '/api/login', { email: 'etag@example.com', password: 'ohabout-etag-local-2026' });
  assert.equal(signed.status, 200);
  for (let i = 0; i < 12; i++) assert.equal((await app('POST', '/api/rooms', { title: 'etag room ' + i }, login.token)).status, 200);
  const first = await fetchRaw('GET', '/api/rooms', undefined, login.token);
  const body = await first.text();
  const tag = first.headers.get('etag');
  assert.equal(first.status, 200);
  assert.match(tag, /^"[A-Za-z0-9_-]{27}"$/);
  const same = await fetchRaw('GET', '/api/rooms', undefined, login.token, { 'If-None-Match': tag });
  assert.equal(same.status, 304);
  assert.equal(await same.text(), '');
  assert.equal(same.headers.get('etag'), tag);
  // 압축한 앞단이 바꾼 모양으로 돌아와도 같은 것으로 봄
  assert.equal((await fetchRaw('GET', '/api/rooms', undefined, login.token, { 'If-None-Match': `W/${tag.slice(0, -1)}-gzip"` })).status, 304);
  // 바뀌면 200 과 다른 ETag
  assert.equal((await app('POST', '/api/rooms', { title: 'etag room new' }, login.token)).status, 200);
  const changed = await fetchRaw('GET', '/api/rooms', undefined, login.token, { 'If-None-Match': tag });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('etag'), tag);
  assert.notEqual(await changed.text(), body);
  // 작은 응답·오류·쓰기에는 붙이지 않음
  const me = await fetchRaw('GET', '/api/me', undefined, login.token);
  assert.equal(me.headers.get('etag'), null);
  const missing = await fetchRaw('GET', '/api/rooms/999999', undefined, login.token, { 'If-None-Match': '*' });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('etag'), null);
  const write = await fetchRaw('POST', '/api/rooms', { title: 'etag write' }, login.token, { 'If-None-Match': '*' });
  assert.notEqual(write.status, 304);
});
