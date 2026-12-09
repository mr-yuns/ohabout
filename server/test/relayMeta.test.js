// Agent -> bot -> channel (agent/bot split, Task 5): a bot post that rewrote an agent result carries the original, folded and sealed with the room key
// (meta.relay = { original, keyVersion }). The server takes only a sealed value under the sealed size cap, only on bot posts, and leaves other posts as they are.
// When the rewrite did not happen (bot off, no delivery list, coverage failed) the person posts the result under their own name: /complete, /wait and
// /plans/approve take asAi:false for that.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const PEOPLE = [['plan', 'Kim Plan'], ['design', 'Park Design']];
const ROLE = { plan: 'Plan', design: 'Design' };
const STAGES = ['Plan', 'Design', 'Done'].map((label) => ({ label }));

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base) });

before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: 'Admin', password: 'password-test-1' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  for (const [key, name] of PEOPLE) {
    const email = `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
    const ok = key === 'plan'
      ? await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, T.admin)
      : await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, T.plan);
    assert.equal(ok.status, 200, ok.error?.message);
    T[key] = (await call('POST', '/api/login', { email, password: 'password-test-2' })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
});
after(() => srv.close());

async function room(title, bot = 'claude') {
  const made = await call('POST', '/api/rooms', { title, kind: 'feature', visibility: 'private', stages: STAGES }, T.plan);
  assert.equal(made.status, 200);
  const id = made.room.id;
  assert.equal((await call('POST', `/api/rooms/${id}/join`, { role: ROLE.plan, ai: bot }, T.plan)).status, 200);
  assert.equal((await call('POST', `/api/rooms/${id}/members`, { userId: ID.design, role: ROLE.design }, T.plan)).status, 200);
  return { id, stages: made.room.stages };
}
const keyOf = (id) => srv.db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(id).key_version;
const rowMeta = (id) => JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(id).meta || '{}');
const sealedLike = (n) => `v1.${'A'.repeat(16)}.${'A'.repeat(n)}`;

test('meta.relay: a sealed original is taken (200) and opens for members', async () => {
  const r = await room('Relay sealed');
  const posted = await call('POST', `/api/rooms/${r.id}/messages`, { kind: 'ai_note', asAi: true, body: 'Design: please pick a layout', relay: { original: 'Agent result: two layouts, pick one by Friday' } }, T.plan);
  assert.equal(posted.status, 200, posted.error?.message);
  const id = posted.messages[0].id;
  const stored = rowMeta(id).relay;
  assert.equal(typeof stored?.original, 'string');
  assert.match(stored.original, /^v1\./, 'the server keeps only the sealed value');
  assert.ok(!stored.original.includes('Agent result'));
  assert.equal(stored.keyVersion, keyOf(r.id));
  const seen = (await call('GET', `/api/rooms/${r.id}/messages/${id}`, null, T.design)).message;
  assert.equal(seen.body, 'Design: please pick a layout');
  assert.deepEqual(seen.meta.relay, { original: 'Agent result: two layouts, pick one by Friday' }, 'a member opens the folded original');
});

test('meta.relay: a plain original is refused (400)', async () => {
  const r = await room('Relay plain');
  const keyVersion = keyOf(r.id);
  const res = await rawCall('POST', `/api/rooms/${r.id}/messages`, { kind: 'ai_note', asAi: true, body: sealedLike(40), keyVersion, meta: { relay: { original: 'not sealed', keyVersion } } }, T.plan);
  assert.equal(res.status, 400);
  assert.equal(res.error.code, 'not_sealed');
});

test('meta.relay: an original over the sealed cap is refused (400)', async () => {
  const r = await room('Relay cap');
  const keyVersion = keyOf(r.id);
  const res = await rawCall('POST', `/api/rooms/${r.id}/messages`, { kind: 'ai_note', asAi: true, body: sealedLike(40), keyVersion, meta: { relay: { original: sealedLike(100000), keyVersion } } }, T.plan);
  assert.equal(res.status, 400);
  assert.equal(res.error.code, 'too_long');
});

test('meta.relay: only on bot posts; a post without it stays as it is', async () => {
  const r = await room('Relay only bot');
  const keyVersion = keyOf(r.id);
  const human = await rawCall('POST', `/api/rooms/${r.id}/messages`, { kind: 'chat', body: sealedLike(40), keyVersion, meta: { relay: { original: sealedLike(40), keyVersion } } }, T.plan);
  assert.equal(human.status, 400);
  assert.equal(human.error.code, 'bad_relay');
  const plain = await call('POST', `/api/rooms/${r.id}/messages`, { kind: 'ai_note', asAi: true, body: 'note without relay' }, T.plan);
  assert.equal(plain.status, 200);
  assert.equal(rowMeta(plain.messages[0].id).relay, undefined);
  const seen = (await call('GET', `/api/rooms/${r.id}/messages/${plain.messages[0].id}`, null, T.design)).message;
  assert.equal(seen.meta.relay, undefined);
  assert.equal(seen.body, 'note without relay');
});

async function doingTask(r, title) {
  const added = await call('POST', `/api/rooms/${r.id}/tasks`, { items: [{ stageId: r.stages[0].id, title }] }, T.plan);
  const task = added.tasks.find((x) => x.title === title);
  const started = await call('PATCH', `/api/rooms/${r.id}/tasks/${task.id}`, { status: 'doing', expectedRevision: task.revision }, T.plan);
  return started.tasks.find((x) => x.id === task.id);
}

test('/complete: the bot post carries the folded original; asAi:false posts the result as the person even with the bot off', async () => {
  const r = await room('Relay complete');
  const t1 = await doingTask(r, 'Write the copy');
  const done = await call('POST', `/api/rooms/${r.id}/tasks/${t1.id}/complete`, {
    clientId: 'relay-complete-001', task: { note: 'copy', expectedRevision: t1.revision }, message: { body: 'Done: copy for Design', relay: { original: 'Agent: copy written, Design reviews' } },
  }, T.plan);
  assert.equal(done.status, 200, done.error?.message);
  const m1 = done.messages[0];
  assert.deepEqual([m1.kind, m1.authorIsAi, m1.meta.completedTaskId], ['ai_note', true, t1.id]);
  assert.deepEqual(m1.meta.relay, { original: 'Agent: copy written, Design reviews' });

  const off = await room('Relay complete bot off', 'none');
  const t2 = await doingTask(off, 'Write the copy');
  const mine = await call('POST', `/api/rooms/${off.id}/tasks/${t2.id}/complete`, {
    clientId: 'relay-complete-002', task: { note: 'copy', expectedRevision: t2.revision }, message: { body: 'Done: copy', asAi: false },
  }, T.plan);
  assert.equal(mine.status, 200, mine.error?.message);
  const m2 = mine.messages[0];
  assert.deepEqual([m2.kind, m2.authorIsAi, m2.meta.completedTaskId, m2.body], ['chat', false, t2.id, 'Done: copy']);
  // the same clientId gives the same post back
  const again = await rawCall('POST', `/api/rooms/${off.id}/tasks/${t2.id}/complete`, {
    clientId: 'relay-complete-002', task: { body: sealedLike(40), keyVersion: keyOf(off.id), expectedRevision: t2.revision }, message: { body: sealedLike(40), keyVersion: keyOf(off.id), asAi: false },
  }, T.plan);
  assert.equal(again.status, 200, again.error?.message);
  assert.equal(again.messages[0].id, m2.id);
  // a bot post with the bot off is still refused
  const t3 = await doingTask(off, 'Another');
  const bot = await call('POST', `/api/rooms/${off.id}/tasks/${t3.id}/complete`, {
    clientId: 'relay-complete-003', task: { note: 'x', expectedRevision: t3.revision }, message: { body: 'Done' },
  }, T.plan);
  assert.equal(bot.status, 400);
  assert.equal(bot.error.code, 'no_ai');
});

test('/wait and /plans/approve: asAi:false asks as the person; the bot question carries the original', async () => {
  const off = await room('Relay wait bot off', 'none');
  const t1 = await doingTask(off, 'Pick a color');
  const waiting = await call('POST', `/api/rooms/${off.id}/tasks/${t1.id}/wait`, {
    clientId: 'relay-wait-0001', task: { expectedRevision: t1.revision, waitReason: 'need a color' }, question: { to: ID.design, text: 'Which color?', asAi: false },
  }, T.plan);
  assert.equal(waiting.status, 200, waiting.error?.message);
  const q1 = waiting.messages[0];
  assert.deepEqual([q1.kind, q1.authorIsAi, q1.targetUserId], ['question', false, ID.design]);

  const on = await room('Relay wait bot on');
  const t2 = await doingTask(on, 'Pick a font');
  const asked = await call('POST', `/api/rooms/${on.id}/tasks/${t2.id}/wait`, {
    clientId: 'relay-wait-0002', task: { expectedRevision: t2.revision, waitReason: 'need a font' }, question: { to: ID.design, text: 'Design, which font?', relay: { original: 'Agent: font A or B?' } },
  }, T.plan);
  assert.equal(asked.status, 200, asked.error?.message);
  const q2 = (await call('GET', `/api/rooms/${on.id}/messages/${asked.messages[0].id}`, null, T.design)).message;
  assert.deepEqual([q2.authorIsAi, q2.meta.relay], [true, { original: 'Agent: font A or B?' }]);

  const snap = (await call('GET', `/api/rooms/${off.id}`, null, T.plan)).room;
  const plan = await call('POST', `/api/rooms/${off.id}/plans/approve`, {
    clientId: 'relay-plan-0001', expectedStageId: snap.stage, expectedStageSeq: snap.stageSeq, expectedPlanRevision: snap.planRevision, items: [], questions: [{ to: ID.design, text: 'When is the review?', asAi: false }],
  }, T.plan);
  assert.equal(plan.status, 200, plan.error?.message);
  const posted = (await call('GET', `/api/rooms/${off.id}`, null, T.plan)).messages.filter((m) => m.kind === 'question' && m.body === 'When is the review?');
  assert.equal(posted.length, 1);
  assert.equal(posted[0].authorIsAi, false);
});
