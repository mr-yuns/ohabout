// 쉬는 연결: 앞단(Caddy)은 쉬는 연결을 2분 동안 다시 써요. 서버가 먼저 닫으면 막 닫힌 연결로 온 보내기 요청이 502 로 실패해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createRoomServer } from '../src/server.js';

const PROXY_IDLE_MS = 120e3; // Caddy reverse_proxy 의 keepalive 기본값

test('쉬는 연결을 앞단보다 먼저 닫지 않고, 쉰 연결로 온 보내기에도 답함', async (t) => {
  const srv = createRoomServer({ rateLimit: false, trustProxy: 1 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  assert.ok(srv.server.keepAliveTimeout > PROXY_IDLE_MS, `keepAliveTimeout ${srv.server.keepAliveTimeout}`);

  const link = net.connect(srv.server.address().port, '127.0.0.1');
  t.after(() => link.destroy());
  let [got, closed] = ['', false];
  link.on('data', (d) => { got += d; }).on('close', () => { closed = true; }).on('error', () => {});
  const ask = async (n) => {
    link.write('POST /api/login HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}');
    while (!closed && (got.match(/^HTTP\/1\.1 \d{3}/gm) || []).length < n) await new Promise((r) => setTimeout(r, 5));
    return (got.match(/^HTTP\/1\.1 \d{3}/gm) || []).length;
  };
  assert.equal(await ask(1), 1);
  assert.match(got, /^Connection: keep-alive\r$/im);
  assert.equal(await ask(2), 2, '같은 연결로 다시 보내도 답함');
});

test('앞단 없이 바로 여는 서버는 쉬는 연결을 오래 두지 않음', () => {
  const srv = createRoomServer({ rateLimit: false });
  assert.ok(srv.server.keepAliveTimeout <= 5000, `keepAliveTimeout ${srv.server.keepAliveTimeout}`);
  return srv.close();
});
