import test from 'node:test';
import assert from 'node:assert/strict';
import { installConsent, postActivity, requestGameConsent } from '../src/ui/aiConsent.js';
import { askConsentMissing, saveAskConsent } from '../src/ui/ask.js';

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
    if (prompt) { room.prompts++; room.answer = prompt.answer; room.continueGame = prompt.continueGame; }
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
    assert.equal(await r.requestAiConsent([grant]), undefined, '물어보는 중에 온 다른 요청은 거절이 아니라 물어보지 못한 것');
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
test('첫 질문 안내와 함께 받은 보내기 동의: 같은 기록이라 보낼 때 다시 묻지 않고, 이미지 같은 다른 자료와 다른 에이전트는 따로 물음', async () => {
  const r = setup();
  assert.equal(await askConsentMissing(r, 'codex'), true);
  assert.equal(await saveAskConsent(r, 'codex', () => true), true);
  assert.equal(await askConsentMissing(r, 'codex'), false);
  assert.equal(await r.requestAiConsent([grant]), true);
  assert.deepEqual([r.writes, r.prompts], [1, 0]);
  for (const other of [{ ...grant, scope: 'images' }, { ...grant, provider: 'claude' }]) {
    const p = r.requestAiConsent([other]);
    await tick();
    r.answer(false);
    assert.equal(await p, false);
  }
  assert.deepEqual([r.writes, r.prompts], [1, 2]);
  assert.equal(await saveAskConsent(r, 'claude', () => false), false);
  assert.equal(r.writes, 1);
  r.stop();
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
    assert.equal(await r.requestAiConsent([item]), undefined);
  }
  r.api = () => { throw Error(); };
  assert.equal(await r.requestAiConsent([grant]), false);
  assert.equal(r.failed, true);
  assert.equal(r.prompts, 0);
});

test('game scope is room-only and independent of channel context and bot consent', async () => {
  const r = setup();
  for (const roomId of [null, 0, -1, '1']) {
    assert.equal(await r.requestAiConsent([{ ...grant, roomId, scope: 'game' }]), undefined);
  }
  for (const scope of ['context', 'bot', 'game']) {
    const request = r.requestAiConsent([{ ...grant, scope, roomId: 1 }]);
    await tick();
    r.answer(true);
    assert.equal(await request, true);
  }
  assert.equal(r.prompts, 3);
  r.stop();
});

test('game creation and moves prompt once per room and referee platform, including replacement and resume', async () => {
  const r = setup();
  const members = [{ userId: 4, ai: 'codex' }, { userId: 5, ai: 'claude' }];
  const game = { roomId: 3, referee: { userId: 4, ai: 'codex' } };
  const request = (path, body, g = game) => requestGameConsent(r, g, path, body, members);
  for (const [path, body, g] of [
    ['create', null, { roomId: 3, referee: 4 }],
    ['referee', { userId: 5 }],
    ['resume', null, { ...game, roomId: 7 }],
  ]) {
    const pending = request(path, body, g);
    await tick();
    assert.equal(r.continueGame, path !== 'resume');
    r.answer(true);
    assert.equal(await pending, true);
  }
  for (const action of ['join', 'start', 'move', 'resume']) assert.equal(await request(action, { kind: 'word' }), true);
  assert.equal(r.prompts, 3);
  assert.equal(r.writes, 3);
  r.stop();
});

test('declining or missing a referee still posts the ordinary game, never authorizes a provider', async () => {
  const posts = [], notices = [];
  const room = { epoch: 1, user: { id: 4 }, requestAiConsent: async () => false, api: (...args) => posts.push(args) };
  const body = { kind: 'chat', body: '', game: { type: 'wordchain', referee: 4 } };
  for (const members of [[], [{ userId: 4, ai: 'codex' }]]) {
    assert.equal(await postActivity(room, 3, body, members, (text) => notices.push(text)), false);
    assert.deepEqual(posts.at(-1), ['POST', '/api/rooms/3/messages', body]);
  }
  assert.equal(notices.length, 2);
  room.requestAiConsent = async () => { room.epoch++; return false; };
  await assert.rejects(postActivity(room, 3, body, [{ userId: 4, ai: 'codex' }]));
  assert.equal(posts.length, 2);
});

test('manual judging, end, votes and non-AI games skip consent', async () => {
  const r = { requestAiConsent: () => { throw Error('unexpected'); } };
  const game = { roomId: 2, referee: { ai: 'codex' } };
  for (const path of ['leave', 'human', 'cancel', 'end']) assert.equal(await requestGameConsent(r, game, path), true);
  for (const kind of ['vote', 'skip', 'night']) assert.equal(await requestGameConsent(r, game, 'move', { kind }), true);
  assert.equal(await requestGameConsent(r, { roomId: 2 }, 'join'), true);
});

test('an explicit workspace decision is limited to the current channel, provider and purpose', async () => {
  for (const scope of ['game', 'bot', 'workspace', 'service', 'context']) {
    const target = { id: 3, spaceId: 8 };
    let answer, asked;
    const writes = [];
    const r = { epoch: 1, user: { id: 14 }, api(method, path, body) {
      if (method === 'PUT') writes.push(body);
      return { grants: writes.map((g) => ({ ...g, roomIds: [3, 6] })) };
    } };
    const stop = installConsent(r, 14, (p) => { answer = p?.answer; asked = p; }, assert.fail, () => target);
    const item = { provider: 'codex', scope, roomId: 3, version: 1 };
    for (const [dm, spaceId, expected] of [[true, 8, false], [false, 9, false], [false, 8, scope !== 'context']]) {
      target.dm = dm;
      const request = r.requestAiConsent([item]);
      await tick();
      assert.deepEqual(Object.keys(asked).sort(), ['again', 'answer', 'attached', 'call', 'continueGame', 'files', 'grant', 'off', 'post', 'posts', 'sudden'], 'the prompt gets no preselected workspace: this channel only comes first');
      assert.equal(writes.length, 0);
      answer({ spaceId });
      assert.equal(await request, expected);
    }
    if (scope === 'context') assert.deepEqual(writes, []);
    else {
      assert.deepEqual(writes, [{ spaceId: 8, scope, provider: 'codex', version: 1, allowed: true }]);
      assert.equal(await r.requestAiConsent([{ ...item, roomId: 6 }]), true);
    }
    stop();
  }
});

test('closing the game sheet cancels creation instead of treating dismissal as manual play', async () => {
  const r = setup();
  const p = postActivity(r, 3, { game: { type: 'wordchain', referee: 4 } }, [{ userId: 4, ai: 'codex' }]);
  await tick();
  r.answer(null);
  await assert.rejects(p);
  assert.equal(r.writes, 0);
  r.stop();
});
