// 흐름 참여는 구성원 줄의 agent 칸('on'·'off')으로 판정하고, 칸이 없으면(옛 구성원) 예전 규칙(봇이 켜져 있음)으로 읽습니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { agentOn, flowAble } from '../src/stageRoles.mjs';

let srv, base;
const T = {};
const ID = {};
const PEOPLE = ['plan', 'agent', 'old', 'oldbot', 'offbot'];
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
const ws = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); s.events.push(m); if (m.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const memberOf = async (id, key) => (await call('GET', `/api/rooms/${id}`, null, T.plan)).members.find((m) => m.userId === ID[key]);

async function room(title, joins) {
  const made = await call('POST', '/api/rooms', { title, kind: 'feature', visibility: 'private', stages: [{ label: 'Review' }, { label: 'Decide' }, { label: 'Done' }] }, T.plan);
  assert.equal(made.status, 200);
  const id = made.room.id;
  await call('POST', `/api/rooms/${id}/join`, { role: 'Lead', ai: 'claude' }, T.plan);
  for (const key of Object.keys(joins)) assert.equal((await call('POST', `/api/rooms/${id}/members`, { userId: ID[key], role: key }, T.plan)).status, 200);
  for (const [key, body] of Object.entries(joins)) assert.equal((await call('POST', `/api/rooms/${id}/join`, { role: key, ...body }, T[key])).status, 200);
  return { id, stages: made.room.stages };
}

test('join accepts agent on/off and rejects others', async () => {
  const r = await room('Join agent', { agent: { ai: 'none' } });
  assert.equal((await call('POST', `/api/rooms/${r.id}/join`, { role: 'agent', ai: 'none', agent: 'on' }, T.agent)).status, 200);
  assert.equal((await memberOf(r.id, 'agent')).agent, 'on');
  assert.equal((await call('POST', `/api/rooms/${r.id}/join`, { role: 'agent', ai: 'none', agent: 'x' }, T.agent)).status, 400);
  assert.equal((await call('POST', `/api/rooms/${r.id}/join`, { role: 'agent', ai: 'none' }, T.agent)).status, 200);
  assert.equal((await memberOf(r.id, 'agent')).agent, 'on'); // 없으면 바꾸지 않음
  assert.equal((await call('POST', `/api/rooms/${r.id}/join`, { role: 'agent', ai: 'none', agent: 'off' }, T.agent)).status, 200);
  assert.equal((await memberOf(r.id, 'agent')).agent, 'off');
});

test('the server says it knows the agent rule and lists my agent value with my rooms', async () => {
  assert.equal((await call('GET', '/api/me', null, T.agent)).user.features.agentFlag, true, 'features.agentFlag');
  const r = await room('List agent', { agent: { ai: 'none' } });
  const mine = async () => (await call('GET', '/api/rooms', null, T.agent)).rooms.find((x) => x.id === r.id);
  assert.equal('myAgent' in (await mine()), false, 'an old member row has no agent value');
  assert.equal((await call('POST', `/api/rooms/${r.id}/join`, { role: 'agent', ai: 'none', agent: 'on' }, T.agent)).status, 200);
  assert.equal((await mine()).myAgent, 'on');
  assert.equal((await mine()).myRole, 'agent');
});

test('turn notices follow agent, with the old bot rule as fallback', async () => {
  const r = await room('Turn agent', {
    agent: { ai: 'none', agent: 'on' }, // 봇 꺼짐, 에이전트 켜짐
    old: { ai: 'none' }, // 옛 구성원: 봇 꺼짐 -> 대상 아님
    oldbot: { ai: 'claude' }, // 옛 구성원: 봇 켜짐 -> 대상
    offbot: { ai: 'claude', agent: 'off' }, // 봇이 있어도 에이전트 꺼짐 -> 대상 아님
  });
  const keys = ['agent', 'old', 'oldbot', 'offbot'];
  const socks = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await ws(T[k])])));
  assert.equal((await call('POST', `/api/rooms/${r.id}/stage/advance`, { from: r.stages[0].id }, T.plan)).room.stage, r.stages[1].id);
  await wait();
  const turns = (k) => socks[k].events.filter((e) => e.type === 'notify' && e.kind === 'turn').length;
  assert.deepEqual(keys.map(turns), [1, 0, 1, 0]);
  for (const s of Object.values(socks)) s.close();
});

test('agentOn and flowAble read agent first, then the bot', () => {
  assert.equal(agentOn({ ai: 'none', agent: 'on' }), true);
  assert.equal(agentOn({ ai: 'none' }), false);
  assert.equal(agentOn({ ai: 'claude' }), true);
  assert.equal(agentOn({ ai: 'claude', agent: 'off' }), false);
  assert.equal(flowAble({ ai: 'none', agent: 'on', aiStatus: 'online' }), true);
});
