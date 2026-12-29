import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, fileTransport, openSocket } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const PEOPLE = ['plan', 'dev', 'qa', 'out'];
before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: 'Admin', password: 'password-test-1' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  for (const key of PEOPLE) {
    const email = `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name: `User ${key}`, password: 'password-test-2' });
    const approved = key === 'plan'
      ? await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, T.admin)
      : await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, T.plan);
    assert.equal(approved.status, 200, approved.error?.message);
    T[key] = (await call('POST', '/api/login', { email, password: 'password-test-2' })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
});
after(() => srv.close());

const call = appClient(rawCall, { files: fileTransport(() => base) });
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}

async function makeRoom() {
  const { room } = await call('POST', '/api/rooms', {
    title: 'Assignment', kind: 'feature', role: 'Lead',
    stages: [{ label: 'Check', roles: ['Lead'], assignment: { ownerId: ID.out } }, { label: 'Next' }],
    invite: ['dev', 'qa'].map(key => ({ userId: ID[key], role: key })),
  }, T.plan);
  return room;
}
const snapshot = async room => (await call('GET', `/api/rooms/${room.id}`, null, T.plan)).room;
const patch = async (room, body) => (await call('PATCH', `/api/rooms/${room.id}`, body, T.plan)).room;
const assignment = room => room.stages.find(s => s.id === room.stage)?.assignment;
const assign = (room, key, action, targetId) => rawCall('POST', `/api/rooms/${room.id}/stage/assignment`, {
  action, targetId, revision: assignment(room)?.revision ?? 0, stageId: room.stage, stageSeq: room.stageSeq,
}, T[key]);

test('cross-role nomination requires a choice by the nominee and never writes assignment into configuration', async () => {
  assert.equal((await call('GET', '/api/me', null, T.dev)).user.features.stageAssignment, true);
  const initial = await makeRoom();
  assert.equal(assignment(initial), undefined);
  const path = `/api/rooms/${initial.id}/tasks`;
  assert.equal((await call('POST', path, { items: [{ stageId: initial.stage, title: 'Keep me' }] }, T.plan)).status, 200);
  const tasks = () => srv.db.prepare('SELECT * FROM tasks WHERE room_id = ?').all(initial.id);
  const before = tasks();
  assert.equal(before.length, 1);
  const { room: pending } = await assign(initial, 'dev', 'nominate', ID.qa);
  assert.deepEqual(assignment(pending), { revision: 1, ownerId: null, previousId: null, nextId: ID.qa, byId: ID.dev, mode: null });
  assert.equal((await assign(pending, 'plan', 'nominate', ID.qa)).status, 409);
  assert.equal((await assign(pending, 'dev', 'handoff')).status, 403);
  assert.equal((await assign(pending, 'plan', 'cancel')).status, 403);
  assert.equal((await assign(pending, 'qa', 'other')).status, 400);
  const { room: accepted } = await assign(pending, 'qa', 'fresh');
  assert.deepEqual(assignment(accepted), { revision: 2, ownerId: ID.qa, previousId: null, nextId: null, byId: null, mode: 'fresh' });
  assert.equal((await assign(pending, 'qa', 'handoff')).status, 409);
  assert.equal((await assign(accepted, 'qa', 'nominate', ID.qa)).status, 409);
  const { room: next } = await assign(accepted, 'plan', 'nominate', ID.dev);
  assert.deepEqual(assignment(next), { ...assignment(accepted), revision: 3, nextId: ID.dev, byId: ID.plan });
  const { room: handed } = await assign(next, 'dev', 'handoff');
  assert.deepEqual(assignment(handed), { revision: 4, ownerId: ID.dev, previousId: ID.qa, nextId: null, byId: null, mode: 'handoff' });
  assert.deepEqual(tasks(), before);
  assert.equal(handed.planRevision, initial.planRevision);
  await patch(handed, { title: 'New' });
  const edited = await patch(handed, { stages: handed.stages.map(s => ({ ...s, assignment: { ownerId: ID.out } })) });
  assert.deepEqual(assignment(edited), assignment(handed));
  assert.equal(edited.stages[1].assignment, undefined);
  assert.ok(!srv.db.prepare('SELECT stages FROM rooms WHERE id=?').get(initial.id).stages.includes('assignment'));
});

test('one writer per revision, replacement and cancellation by either party', async () => {
  const initial = await makeRoom();
  const race = await Promise.all(['qa', 'dev'].map(key => assign(initial, key, 'nominate', ID.plan)));
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
  const pending = race.find(r => r.status === 200).room;
  const { room: replaced } = await assign(pending, 'plan', 'nominate', ID.dev);
  assert.equal((await assign(pending, 'plan', 'fresh')).status, 409);
  const { room: canceled } = await assign(replaced, 'plan', 'cancel');
  assert.equal(assignment(canceled).nextId, null);
  const { room: again } = await assign(canceled, 'plan', 'nominate', ID.dev);
  assert.equal((await assign(again, 'dev', 'cancel')).status, 200);
});

test('reject outsiders, invalid recipients, archived channels, DMs and stale visits', async () => {
  const room = await makeRoom();
  assert.equal((await assign(room, 'out', 'nominate', ID.plan)).status, 404);
  const publicRoom = await patch(room, { visibility: 'public' });
  assert.equal((await assign(publicRoom, 'out', 'nominate', ID.plan)).status, 404);
  for (const id of [ID.out, String(ID.dev), null]) assert.equal((await assign(room, 'plan', 'nominate', id)).status, 400);
  const dm = (await call('POST', '/api/dm', { userId: ID.dev }, T.plan)).room;
  assert.equal((await assign(dm, 'plan', 'nominate', ID.dev)).status, 400);
  const { room: pending } = await assign(room, 'plan', 'nominate', ID.dev);
  await patch(room, { archived: true });
  assert.equal((await assign(pending, 'dev', 'fresh')).status, 409);
  const moved = await patch(room, { archived: false, stage: room.stages[1].id });
  assert.equal(assignment(moved), undefined);
  const returned = await patch(room, { stage: room.stage });
  assert.equal(assignment(returned), undefined);
  assert.equal((await assign(room, 'plan', 'nominate', ID.dev)).status, 409);
});

test('a suggested start, the accepted notice, advancing with a nominee and the lead of a finished stage', async () => {
  const initial = await makeRoom();
  const [check, later] = initial.stages;
  const lines = async event => (await call('GET', `/api/rooms/${initial.id}`, null, T.plan)).messages.filter(m => m.kind === 'system' && m.meta?.event === event);
  const nominate = (room, key, targetId, suggest) => rawCall('POST', `/api/rooms/${room.id}/stage/assignment`, {
    action: 'nominate', targetId, suggest, revision: assignment(room)?.revision ?? 0, stageId: room.stage, stageSeq: room.stageSeq,
  }, T[key]);
  const advance = (room, key, body) => rawCall('POST', `/api/rooms/${room.id}/stage/advance`, { from: room.stage, ...body }, T[key]);
  const past = stageId => srv.db.prepare('SELECT owner_id FROM stage_past_owners WHERE room_id = ? AND stage_id = ?').get(initial.id, stageId)?.owner_id;

  // The nominator suggests a way to start; the nominee may pick the other one.
  assert.equal((await nominate(initial, 'plan', ID.dev, 'later')).status, 400);
  const { room: pending } = await nominate(initial, 'plan', ID.dev, 'handoff');
  assert.deepEqual(assignment(pending), { revision: 1, ownerId: null, previousId: null, nextId: ID.dev, byId: ID.plan, mode: null, suggest: 'handoff' });
  const { room: owned } = await assign(pending, 'dev', 'fresh');
  assert.deepEqual(assignment(owned), { revision: 2, ownerId: ID.dev, previousId: null, nextId: null, byId: null, mode: 'fresh' });
  let accepted = await lines('stage_assign');
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].authorId, ID.dev);
  assert.equal(accepted[0].body, '‘Check’ 단계의 담당자를 맡았어요.');
  assert.deepEqual(accepted[0].meta, { event: 'stage_assign', action: 'accepted', mode: 'fresh', stage: { id: check.id, label: 'Check' }, by: ID.dev, from: ID.plan });

  // Picking myself carries no suggestion, and taking over names the lead I replaced.
  const { room: self } = await nominate(owned, 'qa', ID.qa, 'handoff');
  assert.deepEqual(assignment(self), { ...assignment(owned), revision: 3, nextId: ID.qa, byId: ID.qa });
  const { room: taken } = await assign(self, 'qa', 'handoff');
  accepted = await lines('stage_assign');
  assert.equal(accepted.length, 2);
  assert.deepEqual(accepted[1].meta, { event: 'stage_assign', action: 'accepted', mode: 'handoff', stage: { id: check.id, label: 'Check' }, by: ID.qa, previous: { id: ID.dev, name: 'User dev' } });

  // Cancelling drops the suggestion together with the nomination.
  const { room: asked } = await nominate(taken, 'plan', ID.dev, 'fresh');
  assert.equal(assignment(asked).suggest, 'fresh');
  const { room: canceled } = await assign(asked, 'plan', 'cancel');
  assert.deepEqual(assignment(canceled), { revision: 6, ownerId: ID.qa, previousId: ID.dev, nextId: null, byId: null, mode: 'handoff' });

  // Advancing can nominate the lead of the next stage. A bad nominee leaves the stage where it was.
  for (const next of [{ targetId: ID.out }, { targetId: ID.dev, suggest: 'later' }, { targetId: String(ID.dev) }, 'dev']) {
    assert.equal((await advance(canceled, 'qa', { next })).status, 400);
  }
  assert.equal((await snapshot(initial)).stage, check.id);
  const moved = await advance(canceled, 'qa', { next: { targetId: ID.dev, suggest: 'handoff' } });
  assert.equal(moved.status, 200);
  assert.equal(moved.room.stage, later.id);
  assert.deepEqual(assignment(moved.room), { revision: 1, ownerId: null, previousId: null, nextId: ID.dev, byId: ID.qa, mode: null, suggest: 'handoff' });
  assert.equal(moved.room.stages[0].pastOwnerId, ID.qa);
  assert.equal(moved.room.stages[1].pastOwnerId, undefined);
  assert.deepEqual((await lines('stage')).at(-1).meta, {
    event: 'stage', from: { id: check.id, label: 'Check', owner: { id: ID.qa, name: 'User qa' } }, to: { id: later.id, label: 'Next' }, by: ID.qa,
  });
  const { room: led } = await assign(moved.room, 'dev', 'handoff');
  assert.deepEqual(assignment(led), { revision: 2, ownerId: ID.dev, previousId: null, nextId: null, byId: null, mode: 'handoff' });
  assert.deepEqual((await lines('stage_assign')).at(-1).meta, { event: 'stage_assign', action: 'accepted', mode: 'handoff', stage: { id: later.id, label: 'Next' }, by: ID.dev, from: ID.qa });

  // Moving back by the settings path records the lead of the stage that was left; the current stage shows none.
  const back = await patch(led, { stage: check.id });
  assert.equal(back.stages[0].pastOwnerId, undefined);
  assert.equal(back.stages[1].pastOwnerId, ID.dev);
  assert.equal(assignment(back), undefined);
  assert.deepEqual((await lines('stage')).at(-1).meta.from, { id: later.id, label: 'Next', owner: { id: ID.dev, name: 'User dev' } });
  // Someone who leaves the channel is dropped from the record.
  assert.equal(past(check.id), ID.qa);
  assert.equal((await call('POST', `/api/rooms/${initial.id}/leave`, {}, T.dev)).status, 200);
  assert.equal((await snapshot(initial)).stages[1].pastOwnerId, undefined);
  assert.equal(past(later.id), undefined);
  // Leaving a stage nobody led forgets its earlier lead, and the notice names no one.
  const again = await patch(back, { stage: later.id });
  assert.equal(again.stages[0].pastOwnerId, undefined);
  assert.equal(past(check.id), undefined);
  assert.deepEqual((await lines('stage')).at(-1).meta.from, { id: check.id, label: 'Check' });
  // Advancing without a nominee still works as before.
  const plain = await patch(again, { stage: check.id });
  const { room: last } = await advance(plain, 'plan', {});
  assert.equal(last.stage, later.id);
  assert.equal(assignment(last), undefined);
});

// The current app takes a stage in one request (`take`): no question to myself, and nothing half done when the connection drops.
test('taking a stage myself, and taking the next stage while advancing, happen in one request', async () => {
  const initial = await makeRoom();
  const [check, later] = initial.stages;
  const lines = async () => (await call('GET', `/api/rooms/${initial.id}`, null, T.plan)).messages.filter(m => m.kind === 'system' && ['stage', 'stage_assign'].includes(m.meta?.event)).map(m => m.meta);
  const take = (room, key, body) => rawCall('POST', `/api/rooms/${room.id}/stage/assignment`, { action: 'nominate', revision: assignment(room)?.revision ?? 0, stageId: room.stage, stageSeq: room.stageSeq, ...body }, T[key]);
  // Only for myself, and only a known way to start. A refused request changes nothing.
  for (const body of [{ targetId: ID.dev, take: 'handoff' }, { targetId: ID.plan, take: 'later' }, { targetId: ID.plan, take: null }]) assert.equal((await take(initial, 'plan', body)).status, 400);
  assert.equal(assignment(await snapshot(initial)), undefined);
  const { room: mine } = await take(initial, 'dev', { targetId: ID.dev, take: 'fresh' });
  assert.deepEqual(assignment(mine), { revision: 1, ownerId: ID.dev, previousId: null, nextId: null, byId: null, mode: 'fresh' });
  assert.equal((await take(mine, 'dev', { targetId: ID.dev, take: 'handoff' })).status, 409);
  // Taking over also settles a nomination that was still waiting.
  const { room: asked } = await assign(mine, 'plan', 'nominate', ID.qa);
  const { room: taken } = await take(asked, 'plan', { targetId: ID.plan, take: 'handoff' });
  assert.deepEqual(assignment(taken), { revision: 3, ownerId: ID.plan, previousId: ID.dev, nextId: null, byId: null, mode: 'handoff' });
  assert.equal((await assign(asked, 'qa', 'handoff')).status, 409);
  const on = (next) => rawCall('POST', `/api/rooms/${initial.id}/stage/advance`, { from: check.id, next }, T.plan);
  for (const next of [{ targetId: ID.dev, take: 'handoff' }, { targetId: ID.plan, take: 'later' }]) assert.equal((await on(next)).status, 400);
  assert.equal((await snapshot(initial)).stage, check.id);
  const { room: moved } = await on({ targetId: ID.plan, take: 'handoff' });
  assert.deepEqual(assignment(moved), { revision: 1, ownerId: ID.plan, previousId: null, nextId: null, byId: null, mode: 'handoff' });
  assert.deepEqual((await lines()).slice(-3), [
    { event: 'stage_assign', action: 'accepted', mode: 'handoff', stage: { id: check.id, label: 'Check' }, by: ID.plan, previous: { id: ID.dev, name: 'User dev' } },
    { event: 'stage', from: { id: check.id, label: 'Check', owner: { id: ID.plan, name: 'User plan' } }, to: { id: later.id, label: 'Next' }, by: ID.plan },
    { event: 'stage_assign', action: 'accepted', mode: 'handoff', stage: { id: later.id, label: 'Next' }, by: ID.plan },
  ]);
});

// The nominee hears about it once (Mac, in-app line and phone push all come from this one notify); nobody else does.
test('nominating notifies only the nominee, once; self-picks, cancels, declines, accepts and muted channels stay quiet', async () => {
  const socks = {};
  for (const key of ['plan', 'dev', 'qa']) socks[key] = await openSocket(WebSocket, base, T[key]);
  const settle = () => new Promise((r) => setTimeout(r, 50));
  const got = (key, kind = 'stage_nominated') => socks[key].events.filter((e) => e.type === 'notify' && e.kind === kind);
  try {
    const initial = await makeRoom();
    const check = initial.stages[0];
    const { room: pending } = await assign(initial, 'plan', 'nominate', ID.dev);
    await settle();
    assert.equal(got('dev').length, 1);
    assert.deepEqual(got('dev')[0], { type: 'notify', kind: 'stage_nominated', roomId: initial.id, roomTitle: 'Assignment', stageId: check.id, stageSeq: initial.stageSeq, stageLabel: 'Check', from: 'User plan' });
    assert.deepEqual([got('plan').length, got('qa').length], [0, 0]);
    // Declining, then being picked again right away (only the revision moved) does not ring twice.
    const { room: declined } = await assign(pending, 'dev', 'cancel');
    const { room: again } = await assign(declined, 'plan', 'nominate', ID.dev);
    await settle();
    assert.equal(got('dev').length, 1);
    // Accepting, cancelling and picking myself notify nobody.
    const { room: owned } = await assign(again, 'dev', 'fresh');
    const { room: self } = await assign(owned, 'qa', 'nominate', ID.qa);
    const { room: back } = await assign(self, 'qa', 'cancel');
    const { room: asked } = await assign(back, 'dev', 'nominate', ID.qa);
    await settle();
    assert.deepEqual([got('plan').length, got('dev').length, got('qa').length], [0, 1, 1]);
    const { room: dropped } = await assign(asked, 'dev', 'cancel');
    // A channel the nominee turned notifications down for stays quiet, like the turn and split-request notices.
    assert.equal((await call('PATCH', `/api/rooms/${initial.id}/prefs`, { muted: true }, T.plan)).status, 200);
    await assign(dropped, 'qa', 'nominate', ID.plan);
    await settle();
    assert.equal(got('plan').length, 0);
  } finally { for (const s of Object.values(socks)) s.close(); }
});

test('advancing with a nominee sends the nominee one notice instead of "your turn"; others still get their turn', async () => {
  const socks = {};
  for (const key of ['plan', 'dev', 'qa']) socks[key] = await openSocket(WebSocket, base, T[key]);
  const settle = () => new Promise((r) => setTimeout(r, 50));
  const got = (key, kind) => socks[key].events.filter((e) => e.type === 'notify' && e.kind === kind);
  try {
    const make = async () => (await call('POST', '/api/rooms', {
      title: 'Advance', kind: 'feature', role: 'Lead', stages: [{ label: 'Check', roles: ['Lead'] }, { label: 'Build', roles: ['dev', 'qa'] }, { label: 'Ship' }],
      invite: ['dev', 'qa'].map(key => ({ userId: ID[key], role: key })),
    }, T.plan)).room;
    // Without a nominee everyone who answers the new stage hears it is their turn.
    const plain = await make();
    assert.equal((await rawCall('POST', `/api/rooms/${plain.id}/stage/advance`, { from: plain.stage }, T.plan)).status, 200);
    await settle();
    assert.deepEqual([got('dev', 'turn').length, got('qa', 'turn').length], [1, 1]);
    const room = await make();
    const moved = await rawCall('POST', `/api/rooms/${room.id}/stage/advance`, { from: room.stage, next: { targetId: ID.dev, suggest: 'handoff' } }, T.plan);
    assert.equal(moved.status, 200);
    await settle();
    assert.deepEqual(got('dev', 'stage_nominated').map((e) => [e.roomId, e.stageLabel, e.from]), [[room.id, 'Build', 'User plan']]);
    assert.deepEqual([got('dev', 'turn').length, got('qa', 'turn').length], [1, 2]);
    assert.equal(got('qa', 'stage_nominated').length + got('plan', 'stage_nominated').length, 0);
    // Advancing while nominating myself notifies nobody about the nomination.
    const mine = await make();
    assert.equal((await rawCall('POST', `/api/rooms/${mine.id}/stage/advance`, { from: mine.stage, next: { targetId: ID.plan } }, T.plan)).status, 200);
    await settle();
    assert.equal(got('plan', 'stage_nominated').length, 0);
  } finally { for (const s of Object.values(socks)) s.close(); }
});

// Runs before the test below, which disables two of the accounts for the rest of the file.
test('a nominee declining leaves one channel notice; cancelling or stepping back from a self-pick leaves none', async () => {
  const initial = await makeRoom();
  const notices = async () => (await call('GET', `/api/rooms/${initial.id}`, null, T.plan)).messages
    .filter(m => m.kind === 'system' && m.meta?.event === 'stage_assign');
  const { room: pending } = await assign(initial, 'plan', 'nominate', ID.dev);
  const { room: canceled } = await assign(pending, 'plan', 'cancel');
  assert.deepEqual(await notices(), []);
  const { room: mine } = await assign(canceled, 'qa', 'nominate', ID.qa);
  const { room: back } = await assign(mine, 'qa', 'cancel');
  assert.deepEqual(await notices(), []);
  const { room: again } = await assign(back, 'plan', 'nominate', ID.dev);
  const declined = await assign(again, 'dev', 'cancel');
  assert.equal(declined.status, 200);
  assert.equal(assignment(declined.room).nextId, null);
  const [line, ...rest] = await notices();
  assert.equal(rest.length, 0);
  assert.equal(line.authorId, ID.dev);
  assert.equal(line.body, '‘Check’ 단계의 담당자 지정을 거절했어요.');
  assert.deepEqual(line.meta, { event: 'stage_assign', action: 'declined', stage: { id: initial.stage, label: 'Check' }, by: ID.dev, from: ID.plan });
  // A stale second decline changes nothing and adds no line.
  assert.equal((await assign(again, 'dev', 'cancel')).status, 409);
  assert.equal((await notices()).length, 1);
});

test('leaving and rejoining or disabling a member cannot restore a pending assignment', async () => {
  const room = await makeRoom();
  const { room: pending } = await assign(room, 'plan', 'nominate', ID.dev);
  assert.equal((await call('POST', `/api/rooms/${room.id}/leave`, {}, T.dev)).status, 200);
  assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: ID.dev }, T.plan)).status, 200);
  assert.equal((await assign(pending, 'dev', 'fresh')).status, 409);
  const cleared = await snapshot(room);
  assert.equal(assignment(cleared).nextId, null);
  const { room: renewed } = await assign(cleared, 'plan', 'nominate', ID.dev);
  const { room: owned } = await assign(renewed, 'dev', 'fresh');
  await assign(owned, 'plan', 'nominate', ID.qa);
  for (const id of [ID.dev, ID.qa]) assert.equal((await call('POST', `/api/admin/users/${id}`, { status: 'disabled' }, T.admin)).status, 200);
  const disabled = await snapshot(room);
  assert.deepEqual(assignment(disabled), { revision: 7, ownerId: null, previousId: null, nextId: null, byId: null, mode: null });
  assert.equal((await assign(disabled, 'plan', 'nominate', ID.dev)).status, 400);
});
