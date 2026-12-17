// 로컬 ohabout 서버의 실제 WebSocket 중계를 포함한 모바일 ↔ Mac 승인 왕복.
// 실행 의존성은 inert fake이며, 운영 서버·계정·Mac은 사용하지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO } from '../../../server/test/support/client.js';
import * as e2ee from '../../../app/core/e2ee.mjs';
import { RemoteAi as MacRemoteAi } from '../../../app/electron/remoteAi.mjs';
import { RemoteAi as MobileRemoteAi } from '../../src/bridge/remote.js';
import { ApprovalQueue } from '../../src/ui/aiFeed.js';

// ws is an optional integration dependency. Resolve it from server/package.json
// so the default mobile unit-test install never needs server/node_modules.
const serverRequire = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = serverRequire('ws');

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (fn, ms = 3000) => {
  const started = Date.now();
  while (!(await fn())) {
    if (Date.now() - started > ms) throw new Error('로컬 WebSocket 왕복이 시간 안에 끝나지 않았어요.');
    await wait(15);
  }
};

async function setupServer() {
  const srv = createRoomServer({ rateLimit: false });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${srv.server.address().port}`;
    const raw = async (method, path, body, token) => {
      const res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, ...(await res.json()) };
    };
    const call = appClient(raw);
    const signup = await call('POST', '/api/signup', { email: 'local-remote@example.com', name: '로컬 승인 시험', password: 'password-test-1' });
    const mobileToken = (await call('POST', '/api/login', { email: 'local-remote@example.com', password: 'password-test-1', client: 'mobile', device: 'local-iPhone' })).token;
    const macToken = (await call('POST', '/api/login', { email: 'local-remote@example.com', password: 'password-test-1', device: 'local-Mac' })).token;
    assert.ok(signup.user?.id && mobileToken && macToken);
    return { srv, base, userId: signup.user.id, mobileToken, macToken, stop: () => srv.close() };
  } catch (error) {
    await srv.close();
    throw error;
  }
}

function connect(base, token, device) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    const messages = [];
    socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token, proto: PROTO, device })));
    socket.on('message', (raw) => {
      const message = JSON.parse(raw);
      messages.push(message);
      if (message.type === 'hello') resolve({ socket, messages });
    });
    socket.on('error', reject);
  });
}

async function withRemotePair({ info, pending, calls, extraDeps = {} }, run) {
  const t = await setupServer();
  const pair = e2ee.generateKeyPair();
  const me = { userId: t.userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  let phone;
  let macSocket;
  try {
    phone = await connect(t.base, t.mobileToken, 'local-iPhone');
    macSocket = await connect(t.base, t.macToken, 'local-Mac');
    const mac = new MacRemoteAi({
      device: () => 'mac-test',
      send: (message) => macSocket.socket.send(JSON.stringify({ type: 'remote', ...message })),
      me: () => me,
      prefs: () => ({ remoteAi: true, remoteApprovals: true }),
      deps: {
        ...extraDeps, info,
        approvalItems: () => [...pending.values()],
        approvalItem: (id) => pending.get(id) || null,
        respondApproval: (id, answer) => { calls.push([id, answer]); pending.delete(id); return true; },
      },
      log: { info() {}, warn() {}, error() {} },
      timers: { set: (fn) => ({ fn }), clear() {} },
    });
    const mobile = new MobileRemoteAi({
      authorizeAi: () => true,
      send: (message) => phone.socket.send(JSON.stringify({ type: 'remote', ...message })),
      me: () => me,
    });
    phone.socket.on('message', (raw) => {
      const message = JSON.parse(raw);
      if (message.type === 'remote' || message.type === 'remote_error') mobile.onMessage(message);
      if (message.type === 'mac_status') mobile.onMessage(message);
    });
    macSocket.socket.on('message', (raw) => {
      const message = JSON.parse(raw);
      if (message.type === 'remote') mac.onMessage(message);
    });
    await until(() => mobile.mac?.device === 'local-Mac');

    await run({ mobile, mac, phone, macSocket });
  } finally {
    phone?.socket.close();
    macSocket?.socket.close();
    await t.stop();
  }
}

test('실제 로컬 서버 WebSocket을 거친 모바일 승인 요청·응답·종료', async () => {
  const approval = { id: 91, roomId: 'claude:local', roomTitle: '로컬 승인 시험', ai: 'claude', tool: 'Read', summary: 'README를 읽어요.', detail: 'README.md', context: { kind: 'chat' } };
  const pending = new Map([[approval.id, approval]]);
  const calls = [];
  const info = async () => ({ device: 'local-Mac', ais: [{ id: 'claude', ok: true }], folders: [], defaultFolder: '' });
  await withRemotePair({ info, pending, calls }, async ({ mobile, mac, macSocket }) => {
    const status = mobile.info();
    await until(() => macSocket.messages.some((m) => m.type === 'remote'));
    assert.deepEqual(await status, { device: 'local-Mac', ais: [{ id: 'claude', ok: true }], folders: [], defaultFolder: '', approvals: true });

    const closedIds = [];
    mobile.on('approval_closed', ({ id }) => closedIds.push(id));
    const queue = new ApprovalQueue({ remote: mobile, onNew: () => {} });
    queue.start();
    mac.approval(approval, true);
    await until(() => queue.state.list.some((item) => item.id === approval.id));
    assert.equal(queue.state.list[0].canRespond, true);
    assert.equal(await queue.respond(queue.state.list[0], 'once'), true);
    assert.deepEqual(calls, [[91, 'once']]);
    assert.equal(queue.state.list.length, 0);
    mac.approval(approval, false, 'user');
    await until(() => closedIds.includes(approval.id));

    const other = { ...approval, id: 92 };
    pending.set(other.id, other);
    mac.approval(other, true);
    await until(() => queue.state.list.some((item) => item.id === other.id));
    assert.equal(await queue.respond(queue.state.list[0], 'deny'), true);
    assert.deepEqual(calls, [[91, 'once'], [92, 'deny']]);
    assert.equal(queue.state.list.length, 0);
    queue.stop();
  });
});

test('work area inspection is read-only and decision review requires an explicit open on the current Mac', async () => {
  const events = [];
  let has = false;
  const extraDeps = {
    aiProvider: () => 'claude',
    aiConsents: () => ({ grants: [{ provider: 'claude', scope: 'workspace', roomId: 7, version: 1 }] }),
    wsInfo: async () => ({ available: true, has }),
    wsOpen: async (roomId, carry, folder, skipFirst) => {
      events.push(['open', roomId, skipFirst]); has = true;
      return { available: true, has };
    },
    wsReviewDecision: async (roomId, id) => {
      if (!has) throw Object.assign(new Error('Open the work area first'), { code: 'no_workspace' });
      events.push(['review', roomId, id]); return true;
    },
  };
  await withRemotePair({ pending: new Map(), calls: [], extraDeps }, async ({ mobile }) => {
    assert.deepEqual(await mobile.ws.info(7), { available: true, has: false });
    assert.deepEqual(events, []);
    await assert.rejects(mobile.ws.reviewDecision(7, 13), { code: 'no_workspace' });
    const created = await mobile.ws.open(7, { skipFirst: true });
    assert.equal(created.has, true);
    assert.deepEqual(await mobile.ws.reviewDecision(7, 13), { started: true });
    assert.deepEqual(events, [['open', 7, true], ['review', 7, 13]]);
    await assert.rejects(mobile.ws.reviewDecision(7, -1), { code: 'bad_request' });
    assert.equal(events.length, 2);
  });
});

test('follow-up answers through the phone queue need current consent for the exact provider and room', async () => {
  const question = { id: 93, roomId: 7, ai: 'gemini', choice: true, questions: [{ id: 'q', question: 'Language?' }] };
  const pending = new Map([[question.id, question]]);
  const calls = [];
  const grant = { provider: 'gemini', scope: 'workspace', roomId: 7, version: 1 };
  let grants = [{ ...grant, roomId: 9 }];
  const extraDeps = { aiProvider: () => 'gemini', aiConsents: () => ({ grants }) };
  await withRemotePair({ pending, calls, extraDeps }, async ({ mobile, mac }) => {
    const queue = new ApprovalQueue({ remote: mobile, onNew: () => {} });
    queue.start();
    try {
      mac.approval(question, true);
      await until(() => queue.state.list.some((item) => item.id === question.id));
      const answer = { q: 'Korean' };
      await assert.rejects(queue.respond(queue.state.list[0], answer), { code: 'consent_required' });
      assert.deepEqual(calls, []);
      grants = [grant];
      assert.equal(await queue.respond(queue.state.list[0], answer), true);
      assert.deepEqual(calls, [[question.id, answer]]);
    } finally { queue.stop(); }
  });
});
