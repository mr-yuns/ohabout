import test from 'node:test';
import assert from 'node:assert/strict';
import { installConsent } from '../src/ui/aiConsent.js';

const grant = { scope: 'ask', provider: 'codex', roomId: null };
function setup() {
  let grants = [];
  const room = { user: { id: 14 }, epoch: 1, writes: 0, prompts: 0,
    api(method, path, data) {
      assert.equal(path, '/api/me/ai-consents');
      if (method === 'PUT') { this.writes++; grants.push(data); }
      return { grants };
    },
  };
  room.stop = installConsent(room, 14, (prompt) => {
    if (prompt) { room.prompts++; room.answer = prompt.answer; }
  }, () => { room.failed = true; });
  return room;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
test('refusal does not persist, approval is reused only within scope', async () => {
  const r = setup();
  for (const ok of [false, true]) {
    const p = r.requestAiConsent([grant]);
    await tick();
    assert.equal(r.writes, 0);
    assert.equal(await r.requestAiConsent([grant]), false);
    r.answer(ok);
    assert.equal(await p, ok);
  }
  assert.equal(await r.requestAiConsent([grant]), true);
  assert.equal(r.prompts, 2);
  assert.equal(r.writes, 1);
  const next = r.requestAiConsent([{ ...grant, scope: 'images' }]);
  await tick();
  assert.equal(r.prompts, 3);
  r.stop();
  assert.equal(await next, false);
});
test('account, epoch and unmount cancel decisions before saving', async () => {
  for (const change of [(r) => r.epoch++, (r) => r.user.id++, (r) => r.stop()]) {
    const r = setup();
    const p = r.requestAiConsent([grant]);
    await tick();
    change(r);
    r.answer(true);
    assert.equal(await p, false);
    assert.equal(r.writes, 0);
  }
});
test('invalid scope, missing provider and server failure deny access', async () => {
  const r = setup();
  for (const item of [{ ...grant, version: 2 }, { ...grant, scope: 'context' }, { ...grant, provider: 'none' }]) {
    assert.equal(await r.requestAiConsent([item]), false);
  }
  r.api = () => { throw Error(); };
  assert.equal(await r.requestAiConsent([grant]), false);
  assert.equal(r.failed, true);
  assert.equal(r.prompts, 0);
});
