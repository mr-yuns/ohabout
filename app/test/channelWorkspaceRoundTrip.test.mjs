// Two independent Mac workspaces and the real HTTP server. The platform runners
// return deterministic replies so this tests the app's routing, not a model or a real account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../../server/src/server.js';
import { appClient, PROTO_HEADER } from '../../server/test/support/client.js';
import { Workspaces } from '../electron/workspace.mjs';
import { fakeDisk, until } from './support/flowHarness.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');

test('a channel decision travels between two private platform sessions and resumes the original work', async t => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-channel-roundtrip-'));
  const srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.invalid' });
  const hosts = [];
  t.after(async () => {
    for (const orch of hosts) orch.stop();
    await srv.close();
    rmSync(root, { recursive: true, force: true });
  });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + srv.server.address().port;
  const client = appClient(async (method, path, body, token) => {
    const res = await fetch(origin + path, {
      method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body == null ? undefined : JSON.stringify(body),
    });
    return { ...await res.json(), status: res.status };
  });
  async function api(token, method, path, body) {
    const result = await client(method, path, body, token);
    if (result.status >= 400) throw Object.assign(new Error(method + ' ' + path + ': ' + (result.error?.message || result.status)), result.error);
    return result;
  }
  async function account(name, adminToken, orgAdminToken) {
    const creds = { name, email: name + '@example.invalid', password: 'demo-passphrase-' + name };
    const signup = await api(null, 'POST', '/api/signup', creds);
    if (orgAdminToken) await api(orgAdminToken, 'PATCH', '/api/org/users/' + signup.user.id, { status: 'active' });
    else if (adminToken) await api(adminToken, 'POST', '/api/admin/users/' + signup.user.id, { status: 'active' });
    const login = await api(null, 'POST', '/api/login', creds);
    return { user: login.user, token: login.token };
  }
  const researcher = await account('River');
  const owner = await account('Oak', researcher.token);
  const specialist = await account('June', null, owner.token);
  const snap = await api(researcher.token, 'POST', '/api/rooms', {
    title: 'Returns policy review', kind: 'feature', visibility: 'private', flow: false, ai: 'codex',
    role: 'Operations', invite: [{ userId: owner.user.id }, { userId: specialist.user.id }],
  });
  const id = snap.room.id, path = '/api/rooms/' + id;
  await api(owner.token, 'POST', path + '/join', { ai: 'codex', role: 'Support' });
  await api(specialist.token, 'POST', path + '/join', { ai: 'codex', role: 'Quality' });
  const policy = 'Draft: review returns after a service interruption.';
  await api(researcher.token, 'PATCH', path, { aiGuide: policy });
  function host(person) {
    const folder = join(root, person.user.name);
    mkdirSync(folder);
    const disk = fakeDisk({folder, roomId: id, prefs: { aiAutoAnswer: false }});
    const workspaces = new Workspaces({ root: () => join(folder, 'state'), server: () => origin, userId: () => person.user.id });
    const calls = [];
    const platform = async opts => {
      calls.push(opts);
      const threadId = opts.threadId || 'demo-' + person.user.id;
      opts.onSession?.(threadId);
      return {text: 'Private notes for ' + person.user.name, threadId, parts: [], refs: []};
    };
    const conn = {connected: true, send() {}, api: (method, p, body) => api(person.token, method, p, body)};
    const orch = new Orchestrator({ connection: conn, deviceId: 'mac-' + person.user.id,
      askApproval: async () => 'deny', deps: {store: disk.store, logs: disk.logs, workspaces,
        ownAccess: { codex: async () => ({}) }, sessionApi: { codexName: async () => {} }, runners: { codex: platform }} });
    hosts.push(orch);
    orch.on('error', () => {});
    orch.setUser(person.user);
    orch.setAiAvailability({ codex: { available: true, connected: true } });
    orch.localAgentAllowed = () => true;
    orch.roomAi.set(id, 'codex');
    return { orch, calls, workspaces, log: () => disk.logs.readLog(id) };
  }
  const a = host(researcher), b = host(owner), c = host(specialist);
  assert.equal(a.workspaces.has(id), false);
  assert.equal(b.workspaces.has(id), false);
  assert.equal(a.calls.length + b.calls.length, 0);
  await a.orch.openChannelWorkspace(id);
  assert.equal(a.calls.length, 0, 'opening alone sends nothing (ask first)');
  assert.equal(a.orch.workspaceInfo(id).collaborationStart, 'offered');
  await a.orch.continueChannelWork(id);
  await until(() => a.workspaces.get(id)?.collaborationStart === 'done', 'first private result');
  assert.ok(a.calls.some(c => c.prompt?.includes(policy)), 'the runner received the actual channel policy');
  const sessionA = a.workspaces.session(id, 'codex').id;
  assert.ok(sessionA);
  const question = 'Should we offer an extension to affected customers?';
  const sent = await a.orch.share(id, question, { questionTo: owner.user.id, needsDecision: true, decisionKind: 'review', clientId: 'review-question-1' });
  const q = sent.messages[0];
  assert.equal(q.kind, 'question');
  assert.equal(q.targetUserId, owner.user.id);
  assert.equal(q.meta.workspaceReview, true);
  assert.equal(b.workspaces.has(id), false, 'delivery does not start a recipient session');
  await b.orch.openChannelWorkspace(id, { skipFirst: true });
  let left = 1;
  b.orch.claudeLive.repeats = () => left;
  b.orch.claudeLive.stopRepeats = () => { left = 0; };
  await assert.rejects(b.orch.reviewWorkspaceDecision(id, q.id), { code: 'repeats_left' });
  assert.equal(await b.orch.reviewWorkspaceDecision(id, q.id, { confirmRepeats: async () => false }), false);
  assert.deepEqual([b.calls.length, left], [0, 1]);
  assert.equal(await b.orch.reviewWorkspaceDecision(id, q.id, { confirmRepeats: async () => true }), true);
  await until(() => left === 0, 'the loops stop when the review really runs');
  await until(() => b.log().some(x => x.type === 'ai' && x.decisionReview?.questionId === q.id), 'review on recipient Mac');
  assert.equal(b.calls.length, 1, 'reviewing a directed request does not also run a generic first task');
  assert.ok(b.calls[0].prompt.includes(question));
  assert.notEqual(b.workspaces.get(id).id, a.workspaces.get(id).id);
  // The condition after the 500-character channel summary must reach the next role too.
  const lastCondition = 'Document the outage date before applying the extension.';
  const reply = 'Allow seven extra days when service was unavailable. '.repeat(11) + lastCondition;
  const reference = b.log().find(x => x.type === 'ai' && x.decisionReview?.questionId === q.id).decisionReview;
  const posted = await b.orch.share(id, reply, { replyQuestion: reference, confirmDecision: true, clientId: 'review-answer-1' });
  const request = posted.messages.find(x => x.kind === 'decision_request');
  assert.ok(request);
  assert.equal(posted.decision.outcome, 'approve', 'one confirmed action records the decision');
  await a.orch.reviewWorkspaceDecision(id, request.id);
  await until(() => a.log().filter(row => row.type === 'ai').length === 2, 'resumed work finishes on original Mac');
  assert.ok(a.calls.at(-1).prompt.includes(reply));
  assert.equal(a.calls.at(-1).threadId, sessionA);
  await a.orch.openChannelWorkspace(id);
  assert.equal(a.calls.length, 2, 'reopening the existing session does not repeat the first task');
  assert.equal(a.workspaces.session(id, 'codex').id, sessionA, 'same platform session');
  const published = await api(researcher.token, 'GET', path + '?latest=1');
  assert.equal(published.decisions.filter(x => x.requestId === request.id).length, 1);
  assert.equal(c.calls.length, 0, 'a shared decision does not trigger another member automatically');
  await c.orch.openChannelWorkspace(id);
  assert.equal(c.calls.length, 0, 'the next role also waits for the button');
  await c.orch.continueChannelWork(id);
  await until(() => c.workspaces.get(id)?.collaborationStart === 'done', 'downstream role starts its own work');
  assert.ok(c.calls[0].prompt.includes(reply), 'the next role receives the confirmed policy in its first turn');
  assert.ok(!published.messages.some(x => x.body?.includes('Private notes for')));
});
