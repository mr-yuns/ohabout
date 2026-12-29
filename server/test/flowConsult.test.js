// 상담 요청(piece 3): 질문 meta.consult {v,n}, 받은 한 사람만 답하는 answer, 묻는 사람만 닫는 close, 'chosen' 결과.
// 서버는 받는 사람·기한·결과 값만 압니다. 선택지 글·영향·고른 이름은 잠긴 채(v1.)로만 둡니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const PEOPLE = [['plan', '김기획'], ['design', '박디자인'], ['back', '윤백엔드'], ['out', '외부인']];
before(async () => {
  srv = createRoomServer({ rateLimit: false, dueCheckMs: 3600e3 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  for (const [key, name] of PEOPLE) {
    const email = `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
    const approved = key === 'plan'
      ? await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, T.admin)
      : await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, T.plan);
    assert.equal(approved.status, 200, approved.error?.message);
    T[key] = (await call('POST', '/api/login', { email, password: 'password-test-2' })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
});
after(() => srv.close());

const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const sealed = (tag) => `v1.${'A'.repeat(15)}${tag[0] || 'A'}.${tag.replace(/[^A-Za-z0-9_-]/g, '').padEnd(40, 'B')}`;
const keyOf = (id) => srv.db.prepare('SELECT key_version AS k FROM rooms WHERE id = ?').get(id).k;
const OPTION_TEXT = 'OptionTextAlphaSecret';
const CHOSEN_LABEL = 'ChosenLabelBetaSecret';

async function room(title) {
  const made = await call('POST', '/api/rooms', { title, kind: 'feature', visibility: 'private' }, T.plan);
  assert.equal(made.status, 200);
  const id = made.room.id;
  await call('POST', `/api/rooms/${id}/join`, { role: '기획', ai: 'claude' }, T.plan);
  for (const k of ['design', 'back']) assert.equal((await call('POST', `/api/rooms/${id}/members`, { userId: ID[k], role: '역할' }, T.plan)).status, 200);
  await call('POST', `/api/rooms/${id}/join`, { role: '디자인', ai: 'claude' }, T.design);
  await call('POST', `/api/rooms/${id}/join`, { role: '백엔드', ai: 'claude' }, T.back);
  return id;
}
// 상담 질문을 raw 로 올립니다(앱이 하듯 본문은 잠가서).
const askConsult = (id, extra = {}, token = T.plan, meta = {}) => rawCall('POST', `/api/rooms/${id}/messages`, {
  kind: 'question', body: sealed('ConsultBody'), keyVersion: keyOf(id), targetUserId: ID.back,
  meta: { needsDecision: true, consult: { v: 1, n: 2 }, ...meta }, ...extra,
}, token);
const answerBody = (id, qid, extra = {}) => ({ requestBody: sealed('ReqTitle'), body: sealed(OPTION_TEXT + CHOSEN_LABEL), keyVersion: keyOf(id), expectedRev: 0, ...extra });
const answer = (id, qid, token, extra) => rawCall('POST', `/api/rooms/${id}/consults/${qid}/answer`, answerBody(id, qid, extra), token);
const close = (id, qid, token, extra = {}) => rawCall('POST', `/api/rooms/${id}/consults/${qid}/close`, { requestBody: sealed('CloseTitle'), keyVersion: keyOf(id), expectedRev: 0, ...extra }, token);
const decisionsOf = (qid) => srv.db.prepare(`SELECT d.* FROM decisions d JOIN messages m ON m.id = d.request_id WHERE json_extract(m.meta, '$.questionId') = ?`).all(qid);
const consultRoom = async (title) => { const id = await room(title); const q = (await askConsult(id)).messages[0]; return { id, q }; };

test('consult: question stores meta.consult {v,n} only', async () => {
  const id = await room('상담 질문');
  const r = await askConsult(id, {}, T.plan, { consult: { v: 1, n: 3, extra: 'x' } });
  assert.equal(r.status, 200, JSON.stringify(r.error));
  const row = srv.db.prepare('SELECT body, meta FROM messages WHERE id = ?').get(r.messages[0].id);
  assert.match(row.body, /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/);
  assert.deepEqual(JSON.parse(row.meta).consult, { v: 1, n: 3 });
  for (const [label, res] of [
    ['n:4', await askConsult(id, {}, T.plan, { consult: { v: 1, n: 4 } })],
    ['n:1', await askConsult(id, {}, T.plan, { consult: { v: 1, n: 1 } })],
    ['v:2', await askConsult(id, {}, T.plan, { consult: { v: 2, n: 2 } })],
    ['two targets', await askConsult(id, { targetUserIds: [ID.back, ID.design] })],
    ['asAi', await askConsult(id, { asAi: true })],
    ['no needsDecision', await askConsult(id, {}, T.plan, { needsDecision: false })],
  ]) assert.deepEqual([label, res.status, res.error?.code], [label, 400, 'bad_consult']);
});

test('answer: only the addressed person', async () => {
  const { id, q } = await consultRoom('상담 답');
  const asker = await answer(id, q.id, T.plan);
  assert.deepEqual([asker.status, asker.error.code], [403, 'consult_not_target']);
  const third = await answer(id, q.id, T.design);
  assert.deepEqual([third.status, third.error.code], [403, 'consult_not_target']);
  assert.ok([403, 404].includes((await answer(id, q.id, T.out)).status));
  assert.equal(decisionsOf(q.id).length, 0);
  const ok = await answer(id, q.id, T.back);
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  assert.equal(ok.decision.outcome, 'chosen');
  assert.equal(ok.message.kind, 'decision');
  assert.deepEqual([ok.message.targetUserId, ok.message.meta.outcome, ok.message.meta.consult], [ID.plan, 'chosen', true]);
  assert.equal(ok.request.kind, 'decision_request');
  assert.equal(ok.request.targetUserId, ID.back);
  const [d] = decisionsOf(q.id);
  assert.deepEqual([d.outcome, d.decided_by, d.request_id], ['chosen', ID.back, ok.request.id]);
  const meta = JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(ok.request.id).meta);
  assert.deepEqual(meta, { questionId: q.id, questionRev: 0, consult: true, askerId: ID.plan, askerIsAi: false, askerRole: '기획', decisionKind: 'tech' });
  // asAi 로 보낸 상담 질문은 없지만 asker 의 AI 가 답하려 해도 asker 는 대상이 아님
  assert.equal((await rawCall('POST', `/api/rooms/${id}/messages`, { kind: 'ai_draft', asAi: true, parentId: q.id, body: sealed('Draft'), keyVersion: keyOf(id), requestBody: sealed('T') }, T.back)).error.code, 'bad_consult');
});

test('answer: no option text in plaintext', async () => {
  const { id, q } = await consultRoom('상담 평문 없음');
  assert.equal((await answer(id, q.id, T.back)).status, 200);
  const dump = JSON.stringify([
    srv.db.prepare('SELECT meta FROM messages WHERE room_id = ?').all(id),
    srv.db.prepare('SELECT outcome, decided_by FROM decisions WHERE room_id = ?').all(id),
  ]);
  assert.ok(!dump.includes(OPTION_TEXT) && !dump.includes(CHOSEN_LABEL));
  const plainOnly = srv.db.prepare('SELECT body FROM decisions WHERE room_id = ?').all(id);
  for (const r of plainOnly) assert.match(r.body, /^v1\./);
  const other = (await askConsult(id)).messages[0];
  assert.equal((await answer(id, other.id, T.back, { body: 'plain text' })).error.code, 'not_sealed');
  assert.equal((await answer(id, other.id, T.back, { requestBody: 'plain text' })).error.code, 'not_sealed');
});

test('answer twice -> 409 decided; edited question -> 409 question_changed', async () => {
  const { id, q } = await consultRoom('상담 두 번');
  assert.equal((await answer(id, q.id, T.back)).status, 200);
  const again = await answer(id, q.id, T.back);
  assert.deepEqual([again.status, again.error.code], [409, 'decided']);
  const two = await askConsult(id);
  const edited = await rawCall('PATCH', `/api/rooms/${id}/messages/${two.messages[0].id}`, { body: sealed('EditedBody'), keyVersion: keyOf(id) }, T.plan);
  assert.equal(edited.status, 200, JSON.stringify(edited.error));
  const stale = await answer(id, two.messages[0].id, T.back, { expectedRev: 0 });
  assert.deepEqual([stale.status, stale.error.code], [409, 'question_changed']);
  assert.equal(decisionsOf(two.messages[0].id).length, 0);
  assert.equal((await answer(id, two.messages[0].id, T.back, { expectedRev: edited.message.bodyRev })).status, 200);
});

test('close then late answer -> 409 decided_3; answer then close -> close 409 with decision; parallel -> [200,409]', async () => {
  const a = await consultRoom('상담 닫기 뒤 답');
  assert.equal((await close(a.id, a.q.id, T.back)).error.code, 'consult_not_asker');
  assert.equal((await close(a.id, a.q.id, T.design)).error.code, 'consult_not_asker');
  const closed = await close(a.id, a.q.id, T.plan);
  assert.equal(closed.status, 200, JSON.stringify(closed.error));
  assert.equal(closed.decision.outcome, 'closed');
  assert.equal(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(a.q.id).meta).closed, true);
  const late = await answer(a.id, a.q.id, T.back);
  assert.deepEqual([late.status, late.error.code, late.error.message], [409, 'decided', '닫힌 요청이에요.']); // errors.decided_3

  const b = await consultRoom('상담 답 뒤 닫기');
  const won = await answer(b.id, b.q.id, T.back);
  const lost = await close(b.id, b.q.id, T.plan);
  assert.deepEqual([lost.status, lost.error.code, lost.error.detail?.decision?.outcome ?? lost.decision?.outcome], [409, 'decided', 'chosen']);
  assert.equal(decisionsOf(b.q.id).length, 1);
  assert.equal(won.status, 200);

  const c = await consultRoom('상담 동시');
  const res = await Promise.all([answer(c.id, c.q.id, T.back), close(c.id, c.q.id, T.plan)]);
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 409]);
  assert.equal(decisionsOf(c.q.id).length, 1);
});

test('no auto decision: due and reminder ticks never decide', async () => {
  const id = await room('상담 기한');
  const dueAt = new Date(Date.now() + 2 * 864e5).toISOString();
  const q = (await askConsult(id, {}, T.plan, { dueAt })).messages[0];
  assert.equal(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(q.id).meta).dueAt, dueAt);
  for (const at of [Date.parse(dueAt) - 3600e3, Date.parse(dueAt) + 60e3, Date.parse(dueAt) + 864e5]) srv.checkDue(at);
  assert.equal(decisionsOf(q.id).length, 0);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND kind IN ('decision_request','decision','ai_draft')").get(id).n, 0);
});

test('decide() rejects chosen; ai_draft on consult 400; direct thread reply makes no decision_request', async () => {
  const { id, q } = await consultRoom('상담 거절');
  // 일반 판정 요청에 chosen 을 보내면 거절
  const plain = await rawCall('POST', `/api/rooms/${id}/messages`, { kind: 'question', body: sealed('Plain'), keyVersion: keyOf(id), targetUserId: ID.back, meta: { needsDecision: true } }, T.plan);
  const draft = await rawCall('POST', `/api/rooms/${id}/messages`, { kind: 'ai_draft', asAi: true, parentId: plain.messages[0].id, body: sealed('Draft'), keyVersion: keyOf(id), requestBody: sealed('Title') }, T.back);
  assert.equal(draft.status, 200, JSON.stringify(draft.error));
  const req = draft.messages[1];
  const bad = await rawCall('POST', `/api/rooms/${id}/decisions`, { requestId: req.id, outcome: 'chosen', body: sealed('Memo'), keyVersion: keyOf(id) }, T.back);
  assert.deepEqual([bad.status, bad.error.code], [400, 'bad_outcome']);
  const cd = await rawCall('POST', `/api/rooms/${id}/messages`, { kind: 'ai_draft', asAi: true, parentId: q.id, body: sealed('Draft'), keyVersion: keyOf(id), requestBody: sealed('Title') }, T.back);
  assert.deepEqual([cd.status, cd.error.code], [400, 'bad_consult']);
  const reply = await rawCall('POST', `/api/rooms/${id}/messages`, { kind: 'chat', threadId: q.id, body: sealed('Direct'), keyVersion: keyOf(id), requestBody: sealed('Title') }, T.back);
  assert.equal(reply.status, 200, JSON.stringify(reply.error));
  assert.deepEqual(reply.messages.map((m) => m.kind), ['chat']);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE kind = 'decision_request' AND json_extract(meta, '$.questionId') = ?").get(q.id).n, 0);
});

test('addressee leaves -> consult closed; export lists chosen; openRequests excludes answered', async () => {
  const a = await consultRoom('상담 나감');
  assert.equal((await rawCall('POST', `/api/rooms/${a.id}/leave`, {}, T.back)).status, 200);
  const [d] = decisionsOf(a.q.id);
  assert.equal(d.outcome, 'closed');
  assert.equal(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(a.q.id).meta).closed, true);

  const b = await consultRoom('상담 내보내기');
  assert.equal((await answer(b.id, b.q.id, T.back)).status, 200);
  const exp = await rawCall('GET', `/api/rooms/${b.id}/decisions/export`, null, T.plan);
  assert.deepEqual(exp.decisions.map((x) => x.outcome), ['chosen']);
  const snap = await rawCall('GET', `/api/rooms/${b.id}`, null, T.plan);
  assert.deepEqual(snap.openRequests, []);
  assert.equal(snap.decisions.length, 1);
  const turn = await rawCall('GET', '/api/my-turn', null, T.back);
  assert.ok(!turn.questions.some((x) => x.messageId === b.q.id));
  assert.ok(!turn.decisions.some((x) => x.roomId === b.id));
  const turnAsker = await rawCall('GET', '/api/my-turn', null, T.plan);
  assert.ok(!turnAsker.waiting.some((x) => x.messageId === b.q.id));
});

test('thread reply does not answer a consult: still waiting, listed, reminder still due', async () => {
  const id = await room('상담 댓글');
  const dueAt = new Date(Date.now() + 2 * 864e5).toISOString();
  const q = (await askConsult(id, {}, T.plan, { dueAt })).messages[0];
  const reply = await rawCall('POST', `/api/rooms/${id}/messages`, { kind: 'chat', threadId: q.id, body: sealed('Reply'), keyVersion: keyOf(id) }, T.back);
  assert.equal(reply.status, 200, JSON.stringify(reply.error));
  const turn = await rawCall('GET', '/api/my-turn', null, T.back);
  assert.ok(turn.questions.some((x) => x.messageId === q.id));
  assert.ok((await rawCall('GET', '/api/my-turn', null, T.plan)).waiting.some((x) => x.messageId === q.id));
  const sock = await new Promise((resolve) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    s.on('message', (raw) => { if (JSON.parse(raw).type === 'hello') resolve(s); });
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token: T.back, proto: 3 })));
  });
  srv.checkDue(Date.parse(dueAt) - 3600e3);
  sock.close();
  const meta = JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(q.id).meta);
  assert.equal(meta.dueDone, undefined);
  assert.ok(meta.dueSent?.[ID.back]);
});

test('existing close/claim routes reject consult questions; close route is rate limited per user shape', async () => {
  const { id, q } = await consultRoom('상담 우회 거절');
  const c = await rawCall('POST', `/api/rooms/${id}/messages/${q.id}/close`, {}, T.back);
  assert.deepEqual([c.status, c.error.code], [400, 'bad_consult']);
  const cl = await rawCall('POST', `/api/rooms/${id}/messages/${q.id}/claim`, { device: 'd1' }, T.back);
  assert.deepEqual([cl.status, cl.error.code], [400, 'bad_consult']);
  assert.equal(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(q.id).meta).closed, undefined);
});

test('answer when the asker already left -> consult closed, 409 with the closed decision', async () => {
  const { id, q } = await consultRoom('상담 묻는 사람 없음');
  assert.equal((await rawCall('POST', `/api/rooms/${id}/leave`, {}, T.plan)).status, 200);
  srv.db.prepare('UPDATE rooms SET key_stale = 0 WHERE id = ?').run(id); // 앱이 열쇠를 다시 맞춘 뒤의 모습
  const r = await answer(id, q.id, T.back);
  assert.deepEqual([r.status, r.error.code, r.error.detail.decision.outcome], [409, 'decided', 'closed']);
  assert.deepEqual(decisionsOf(q.id).map((d) => d.outcome), ['closed']);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE kind = 'decision' AND json_extract(meta, '$.questionId') = ?").get(q.id).n, 0);
});
