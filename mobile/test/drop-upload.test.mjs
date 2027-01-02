// 에이전트 첨부를 서버에 한 번에 올리는 도우미(src/bridge/dropUpload.js): XMLHttpRequest 로 올라간 양을 알리고, 실패는 status·code 로 돌려줘요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dropUpload } from '../src/bridge/dropUpload.js';

function fakeXhr(respond) {
  const made = [];
  class X {
    constructor() { this.headers = {}; this.upload = {}; made.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    send(body) { this.body = body; queueMicrotask(() => respond(this)); }
  }
  return { X, made };
}
const conn = { serverUrl: 'https://room.example', token: 'tok', upload: async () => ({ drop: { id: 'via-fetch' } }) };

test('올라간 양을 알리고 서버의 답을 돌려줘요(내 로그인·잠긴 바이트 그대로)', async () => {
  const { X, made } = fakeXhr((x) => { x.upload.onprogress({ loaded: 5 }); x.upload.onprogress({ loaded: 10 }); x.status = 200; x.responseText = '{"drop":{"id":"abc","size":10}}'; x.onload(); });
  const seen = [];
  const bytes = new Uint8Array(10);
  assert.deepEqual(await dropUpload(conn, bytes, (n) => seen.push(n), null, { XHR: X }), { drop: { id: 'abc', size: 10 } });
  assert.deepEqual(seen, [5, 10]);
  assert.equal(made[0].method, 'POST');
  assert.equal(made[0].url, 'https://room.example/api/me/drops');
  assert.equal(made[0].headers.Authorization, 'Bearer tok');
  assert.equal(made[0].headers['Content-Type'], 'application/octet-stream');
  assert.equal(made[0].body, bytes);
});

test('실패: 서버의 거절은 status·code, 연결이 끊기면 0·offline. XMLHttpRequest 가 없으면 conn.upload 로', async () => {
  const no = fakeXhr((x) => { x.status = 404; x.responseText = '{"error":{"code":"not_found","message":"없어요"}}'; x.onload(); });
  await assert.rejects(dropUpload(conn, new Uint8Array(1), null, null, { XHR: no.X }), (e) => e.status === 404 && e.code === 'not_found');
  const gone = fakeXhr((x) => x.onerror());
  await assert.rejects(dropUpload(conn, new Uint8Array(1), null, null, { XHR: gone.X }), (e) => e.status === 0 && e.code === 'offline');
  const odd = fakeXhr((x) => { x.status = 200; x.responseText = '<html>'; x.onload(); });
  await assert.rejects(dropUpload(conn, new Uint8Array(1), null, null, { XHR: odd.X }), (e) => e.code === 'upload_failed');
  assert.deepEqual(await dropUpload(conn, new Uint8Array(1), null, null, { XHR: null }), { drop: { id: 'via-fetch' } });
});

test('그만두면(stopped) 올리기를 끊고 0·cancelled 로 끝나요: 올라가는 사이와 정한 간격마다 살펴요', async () => {
  let stop = false;
  const aborted = [];
  const { X } = fakeXhr((x) => { x.abort = () => { aborted.push(1); x.onabort(); }; x.upload.onprogress({ loaded: 1 }); stop = true; });
  await assert.rejects(dropUpload(conn, new Uint8Array(10), null, () => stop, { XHR: X, pollMs: 5 }), (e) => e.status === 0 && e.code === 'cancelled');
  assert.equal(aborted.length, 1);
  const quiet = fakeXhr((x) => { x.abort = () => { aborted.push(2); x.onabort(); }; setTimeout(() => { stop = true; }, 10); });
  stop = false;
  await assert.rejects(dropUpload(conn, new Uint8Array(10), null, () => stop, { XHR: quiet.X, pollMs: 5 }), (e) => e.code === 'cancelled');
  assert.deepEqual(aborted, [1, 2], '진행 소식이 없어도 간격마다 살펴 끊음');
});
