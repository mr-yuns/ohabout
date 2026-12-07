import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { checkOperationalHealth } from '../src/operationalHealth.js';

test('외부 상태 관찰에서 연속 장애와 복구를 한 번씩 알리고 응답 내용은 남기지 않는다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-health-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const state = join(dir, 'state.json');
  const events = [];
  let body = { ok: true, product: 'ohabout', healthy: true };
  const fetchHealth = async (_url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers, undefined);
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  };
  const run = () => checkOperationalHealth({ url: 'https://ohabout.example.com', state, fetchHealth, emit: (event) => events.push(event) });
  assert.equal(await run(), 'healthy');
  body = { ...body, healthy: false, problems: ['db_unwritable'], private: 'only-in-response' };
  for (const expected of ['pending', 'pending', 'down', 'down']) assert.equal(await run(), expected);
  for (const unrelated of [{ healthy: true }, { ok: true, product: 'another-service', healthy: true }, { ok: false, product: 'ohabout', healthy: true }]) {
    body = unrelated;
    assert.equal(await run(), 'down');
  }
  body = { ok: true, app: 'ai-collab-room', healthy: true };
  assert.equal(await run(), 'down');
  body = { ok: true, app: 'ohabout', product: 'ohabout', healthy: true };
  assert.equal(await run(), 'healthy');
  assert.equal(await run(), 'healthy');
  assert.deepEqual(events.map(({ event, cause }) => [event, cause]), [['ohabout_unavailable', 'unhealthy'], ['ohabout_recovered', undefined]]);
  assert.doesNotMatch(JSON.stringify(events) + await readFile(state, 'utf8'), /only-in-response|db_unwritable|ohabout\.example/);
});

test('감시 명령은 회복 사이에 전송이 실패한 경보를 보관하고 같은 번호로 다시 전달한다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-health-delivery-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let healthy = true;
  let accept = false;
  const received = [];
  const server = createServer(async (req, res) => {
    if (req.url === '/api/health') {
      res.end(JSON.stringify({ ok: true, app: 'ohabout', product: 'ohabout', healthy, internal: 'health-body-marker' }));
      return;
    }
    if (new URL(req.url, 'http://localhost').pathname !== '/receiver' || req.method !== 'POST') {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ key: req.headers['idempotency-key'], payload: JSON.parse(Buffer.concat(chunks)) });
    res.writeHead(accept ? 204 : 503).end('receiver-body-marker');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const receiver = url + '/receiver?secret=webhook-token-marker';
  const env = { ...process.env, OHABOUT_HEALTH_WEBHOOK_URL: receiver };
  const state = join(dir, 'state.json');
  const run = (statePath = state, childEnv = env) => promisify(execFile)(process.execPath, ['--no-warnings', 'src/operationalHealth.js', url, statePath], { env: childEnv, cwd: new URL('..', import.meta.url) })
    .then(result => ({ ...result, code: 0 }), error => ({ stdout: error.stdout, stderr: error.stderr, code: error.code }));

  assert.equal((await run()).code, 0);
  healthy = false;
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await run()).code, 0);
  const down = await run();
  assert.equal(down.code, 1);
  assert.equal(JSON.parse(down.stdout).event, 'ohabout_unavailable');
  assert.equal(JSON.parse(down.stderr).event, 'ohabout_alert_delivery_failed');
  assert.equal(received.length, 1);

  healthy = true;
  const recovered = await run();
  assert.equal(recovered.code, 1);
  assert.equal(JSON.parse(recovered.stdout).event, 'ohabout_recovered');
  assert.deepEqual(received[0], received[1]);
  accept = true;
  assert.equal((await run()).code, 0);
  assert.equal((await run()).code, 0);
  assert.equal((await run()).code, 0);
  assert.equal(received.length, 4);
  assert.deepEqual(received[0], received[2]);
  const restored = received[3];
  assert.equal(received[0].payload.event, 'ohabout_unavailable');
  assert.equal(received[0].payload.cause, 'unhealthy');
  assert.equal(restored.payload.event, 'ohabout_recovered');
  assert.match(received[0].key, /^[a-f0-9-]{36}$/);
  assert.equal(received[0].key, received[0].payload.id);
  assert.notEqual(restored.key, received[0].key);
  assert.doesNotMatch(JSON.stringify(received) + down.stdout + down.stderr + await readFile(state, 'utf8'),
    /health-body-marker|receiver-body-marker|webhook-token-marker/);

  healthy = false;
  const logOnly = join(dir, 'log-only.json');
  const logEnvironment = { ...env };
  delete logEnvironment.OHABOUT_HEALTH_WEBHOOK_URL;
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await run(logOnly, logEnvironment)).code, 0);
  const logged = await run(logOnly, logEnvironment);
  assert.equal(logged.code, 0);
  assert.equal(logged.stderr, '');
  assert.equal(JSON.parse(logged.stdout).event, 'ohabout_unavailable');
  assert.equal(received.length, 4);
});

test('DB에 쓸 수 있어도 디스크 공간 때문에 메시지 쓰기가 막히면 장애와 회복을 알린다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-storage-health-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const state = join(dir, 'state.json');
  const delivered = [];
  let problems = ['disk_low', 'files_nearly_full'];
  const run = () => checkOperationalHealth({
    url: 'https://ohabout.example.com', state,
    fetchHealth: async () => new Response(JSON.stringify({ ok: true, product: 'ohabout', healthy: true, problems })),
    emit: () => {},
    deliver: async (event) => delivered.push(event),
  });
  assert.equal(await run(), 'healthy');
  problems = ['disk_full'];
  for (const expected of ['pending', 'pending', 'down', 'down']) assert.equal(await run(), expected);
  problems = ['disk_low'];
  assert.equal(await run(), 'healthy');
  assert.equal(await run(), 'healthy');
  assert.deepEqual(delivered.map(({ event, cause }) => [event, cause]), [
    ['ohabout_unavailable', 'disk_full'], ['ohabout_recovered', undefined],
  ]);
});

test('상태를 공유하는 감시 명령이 겹쳐도 경보를 한 번만 보낸다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-health-overlap-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const state = join(dir, 'state.json');
  const events = [];
  const delivered = [];
  const run = () => checkOperationalHealth({
    url: 'https://ohabout.example.com', state,
    fetchHealth: async () => new Response('{"ok":true,"product":"ohabout","healthy":false}'),
    emit: event => events.push(event),
    deliver: async event => delivered.push(event),
  });
  assert.equal(await run(), 'pending');
  assert.equal(await run(), 'pending');
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.sort(), ['busy', 'down']);
  assert.equal(events.length, 1);
  assert.equal(delivered.length, 1);
  assert.deepEqual(JSON.parse(await readFile(state, 'utf8')), { consecutiveFailures: 3 });
});
