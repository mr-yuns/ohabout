import test from 'node:test';
import assert from 'node:assert/strict';
import { Content } from '../electron/content.mjs';

const sessionChanged = (error) => error?.code === 'session_changed';

test('세션 세대가 beforeApi 도중 바뀌면 요청을 전송하지 않는다', async () => {
  let releaseBeforeApi;
  let sent = 0;
  const vault = {
    generation: 1,
    beforeApi: () => new Promise((resolve) => { releaseBeforeApi = () => resolve({ ok: true }); }),
    afterApi: async () => {},
  };
  const content = new Content({
    vault,
    api: async () => { sent += 1; return {}; },
  });

  const pending = content.request('POST', '/api/logout', {});
  vault.generation = 2;
  releaseBeforeApi();

  await assert.rejects(pending, sessionChanged);
  assert.equal(sent, 0);
});

test('세션 세대가 seal 도중 바뀌면 요청을 전송하지 않는다', async () => {
  let releaseSeal;
  let sent = 0;
  const vault = {
    generation: 1,
    beforeApi: async (_method, _path, body) => body,
    afterApi: async () => {},
  };
  const content = new Content({
    vault,
    api: async () => { sent += 1; return {}; },
  });
  content.seal = () => new Promise((resolve) => { releaseSeal = () => resolve({ ok: true }); });

  const pending = content.request('POST', '/api/logout', {});
  await new Promise((resolve) => queueMicrotask(resolve));
  vault.generation = 2;
  releaseSeal();

  await assert.rejects(pending, sessionChanged);
  assert.equal(sent, 0);
});

test('같은 세대의 key_stale은 동기화 후 재시도한다', async () => {
  let calls = 0;
  const vault = {
    generation: 4,
    beforeApi: async (_method, _path, body) => body,
    afterApi: async () => {},
    sync: async () => {},
  };
  const content = new Content({
    vault,
    api: async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('stale'), { code: 'key_stale' });
      return { ok: true };
    },
  });

  assert.deepEqual(await content.request('POST', '/api/logout', {}), { ok: true });
  assert.equal(calls, 2);
});
