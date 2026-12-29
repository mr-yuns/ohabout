// 질문 카드에서 판정과 사유를 한 번에 보내기(lib/quickDecision.js): 판정할 사람에게만 보이고, 긴 길(스레드 답글 → 판정 카드)과 같은 기록을 남기며,
// 중간에 실패한 뒤 다시 보내도 답글이 두 번 올라가지 않는지. 실제 서버(앱과 같은 잠금 계층)로 긴 길과 나란히 확인합니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoomServer } from '../../server/src/server.js';
import { appClient, PROTO_HEADER } from '../../server/test/support/client.js';
import { directReplyBasis } from '../src/lib/questionStates.js';
import { QUICK_OUTCOMES, directOpenRequest, directOpenRequestId, forgetQuickAttempt, quickAttemptOf, quickAttemptSettled, quickDecisionFor, quickDecisionOpen, quickReasonLocked, sendQuickDecision } from '../src/lib/quickDecision.js';

const question = (extra = {}) => ({ id: 10, roomId: 1, kind: 'question', authorId: 1, targetUserId: 2, bodyRev: 0, body: 'Ship it?', meta: { needsDecision: true, decisionKind: 'review' }, ...extra });

test('판정할 사람(질문을 받은 사람)에게만, 아직 답하지 않은 판정 질문에서만 열린다', () => {
  const q = question();
  assert.equal(quickDecisionFor(q, 2), true);
  assert.equal(quickDecisionFor(q, 1), false); // 질문한 사람
  assert.equal(quickDecisionFor(q, 3), false); // 다른 구성원
  const shared = question({ targetUserId: 2, meta: { needsDecision: true, targets: [{ userId: 2 }, { userId: 3 }] } });
  assert.equal(quickDecisionFor(shared, 3), true);
  for (const off of [{ meta: {} }, { meta: { needsDecision: true, consult: { v: 1 } } }, { meta: { needsDecision: true, closed: true } },
    { meta: { needsDecision: true, closedByServer: true } }, { locked: 'waiting' }, { deleted: true }, { bodyRev: undefined }, { kind: 'chat' }]) {
    assert.equal(quickDecisionFor(question(off), 2), false, JSON.stringify(off));
  }
  for (const state of ['human', 'manual', 'online', 'offline', 'failed', 'closed', 'awaitingReply', 'questionChanged']) {
    assert.equal(quickDecisionOpen(q, 2, { userId: 2, state }), true, state);
  }
  for (const state of ['answered', 'decision', 'decided', 'decisionClosed', 'outdatedDecision', 'left', 'disabled']) {
    assert.equal(quickDecisionOpen(q, 2, { userId: 2, state }), false, state);
  }
  assert.equal(quickDecisionOpen(q, 2, null), false); // 상태를 모르면 열지 않음
  assert.equal(quickDecisionOpen(q, 3, { userId: 3, state: 'human' }), false);
  assert.deepEqual(QUICK_OUTCOMES, ['approve', 'conditional', 'reject']);
});

test('긴 길과 같은 요청을 차례로 보내고, 판정만 실패하면 다시 보낼 때 판정만 보낸다', async () => {
  const q = question({ id: 20 });
  const calls = [];
  let failDecide = 1;
  const api = async (method, path, body) => {
    calls.push(['api', method, path, body]);
    return { messages: [{ id: 21, kind: 'chat', bodyRev: 0 }, { id: 22, kind: 'decision_request', targetUserId: 2, meta: { questionId: 20, direct: true, draftId: 21 } }] };
  };
  const decide = async (request, outcome, note, rev) => {
    calls.push(['decide', request.id, outcome, note, rev]);
    if (failDecide-- > 0) throw Object.assign(new Error('offline'), { code: 'offline' });
    return { ok: true };
  };
  const basis = directReplyBasis(q, 2);
  const input = { api, decide, roomId: 1, question: q, basis, outcome: 'reject', reason: '  Too risky this week  ' };
  await assert.rejects(sendQuickDecision(input), (e) => e.partial === true);
  assert.equal(quickAttemptOf(1, 20).request.id, 22);
  assert.equal(quickAttemptOf(1, 20).reason, 'Too risky this week');
  assert.deepEqual(await sendQuickDecision({ ...input, outcome: 'conditional' }), { ok: true });
  assert.equal(calls.filter((c) => c[0] === 'api').length, 1);
  const [, method, path, body] = calls[0];
  assert.equal(method, 'POST');
  assert.equal(path, '/api/rooms/1/messages');
  // Composer 의 스레드 답글과 같은 모양: kind·threadId·본문 + 질문 판·미리보기(directReplyBasis) + 다시 보내기용 clientId
  assert.deepEqual(Object.keys(body).sort(), ['body', 'clientId', 'expectedQuestionRev', 'kind', 'questionBasis', 'threadId']);
  assert.equal(body.kind, 'chat');
  assert.equal(body.threadId, 20);
  assert.equal(body.body, 'Too risky this week');
  assert.match(body.clientId, /^[A-Za-z0-9_-]{8,64}$/);
  // 조건부 동의는 판정 카드처럼 조건(메모)이 있어야 해서 사유를 메모로도 넘겨요. 동의·반대는 메모 없이(긴 길에서 메모 없이 판정한 것과 같음).
  assert.deepEqual(calls.filter((c) => c[0] === 'decide'), [['decide', 22, 'reject', '', 0], ['decide', 22, 'conditional', 'Too risky this week', 0]]);
  assert.equal(quickAttemptOf(1, 20), null); // 끝나면 시도를 잊음
});

test('답글을 보낸 응답을 받지 못했으면 같은 clientId 로 다시 보내고, 요청이 없거나 더 판정할 수 없으면 시도를 버린다', async () => {
  const q = question({ id: 30 });
  const ids = [];
  let lose = true;
  const api = async (_m, _p, body) => {
    ids.push(body.clientId);
    if (lose) { lose = false; throw Object.assign(new Error('network'), { code: 'network' }); }
    return { messages: [{ id: 31, kind: 'chat', bodyRev: 0 }, { id: 32, kind: 'decision_request', meta: { questionId: 30, direct: true, draftId: 31 } }] };
  };
  const decide = async () => ({ ok: true });
  const input = { api, decide, roomId: 1, question: q, basis: directReplyBasis(q, 2), outcome: 'approve', reason: 'Fine' };
  await assert.rejects(sendQuickDecision(input), (e) => e.code === 'network' && !e.partial);
  await sendQuickDecision(input);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);

  const lone = question({ id: 40 });
  const noRequest = async () => ({ messages: [{ id: 41, kind: 'chat', bodyRev: 0 }] });
  await assert.rejects(sendQuickDecision({ ...input, api: noRequest, question: lone, basis: directReplyBasis(lone, 2) }), (e) => e.code === 'no_request' && e.partial);
  assert.equal(quickAttemptOf(1, 40), null);

  const done = question({ id: 50 });
  const decided = async () => { throw Object.assign(new Error('decided'), { code: 'decided' }); };
  const reply = async () => ({ messages: [{ id: 51, kind: 'chat', bodyRev: 0 }, { id: 52, kind: 'decision_request', meta: { questionId: 50, direct: true, draftId: 51 } }] });
  await assert.rejects(sendQuickDecision({ ...input, api: reply, decide: decided, question: done, basis: directReplyBasis(done, 2) }), (e) => e.partial);
  assert.equal(quickAttemptOf(1, 50), null);

  await assert.rejects(sendQuickDecision({ ...input, question: question({ id: 60 }), reason: '   ' }), (e) => e.code === 'empty');
  await assert.rejects(sendQuickDecision({ ...input, question: question({ id: 61 }), outcome: 'chosen' }), (e) => e.code === 'bad_outcome');
  await assert.rejects(sendQuickDecision({ ...input, question: question({ id: 62 }), basis: undefined }), (e) => e.code === 'question_unavailable');
  forgetQuickAttempt(1, 60);
});

test('실제 서버: 카드에서 한 번에 보낸 결과가 긴 길과 같은 기록을 남기고, 중간 실패 뒤 다시 보내도 답글이 하나다', async (t) => {
  const srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.invalid' });
  t.after(() => srv.close());
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const client = appClient(async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body == null ? undefined : JSON.stringify(body) });
    return { ...await res.json(), status: res.status };
  });
  const call = async (token, method, path, body) => {
    const out = await client(method, path, body, token);
    if (out.status >= 400) throw Object.assign(new Error(`${method} ${path}: ${out.error?.message || out.status}`), out.error);
    return out;
  };
  // 처음 가입한 사람이 앱 관리자, 그가 승인한 첫 회사 사람이 회사 관리자(그 뒤 회사 사람은 회사 관리자가 승인)
  const account = async (name, admin, orgAdmin) => {
    const creds = { name, email: `${name}@example.invalid`, password: `demo-passphrase-${name}` };
    const { user } = await call(null, 'POST', '/api/signup', creds);
    if (orgAdmin) await call(orgAdmin, 'PATCH', `/api/org/users/${user.id}`, { status: 'active' });
    else if (admin) await call(admin, 'POST', `/api/admin/users/${user.id}`, { status: 'active' });
    return { user, token: (await call(null, 'POST', '/api/login', creds)).token };
  };
  const asker = await account('asker');
  const decider = await account('decider', asker.token);
  const viewer = await account('viewer', null, decider.token);
  const { room } = await call(asker.token, 'POST', '/api/rooms', { title: 'Release review', visibility: 'private', ai: 'none', invite: [{ userId: decider.user.id }, { userId: viewer.user.id }] });
  const path = `/api/rooms/${room.id}`;
  for (const p of [decider, viewer]) await call(p.token, 'POST', `${path}/join`, { ai: 'none' });
  const ask = async (body) => (await call(asker.token, 'POST', `${path}/messages`, { kind: 'question', body, targetUserId: decider.user.id, meta: { needsDecision: true, decisionKind: 'review' } })).messages[0];
  const api = (method, p, body) => call(decider.token, method, p, body);
  const decide = (request, outcome, note, expectedAnswerRev) => api('POST', `${path}/decisions`, { requestId: request.id, outcome, note, expectedAnswerRev });

  // 긴 길: 스레드 답글(서버가 판정 요청을 만듦) → 판정 카드에서 조건부 동의(판정 카드는 조건부면 조건 메모가 꼭 있어야 함: 답글과 같은 글을 조건으로)
  const longQ = await ask('Can we ship on Friday?');
  const [reply, request] = (await api('POST', `${path}/messages`, { kind: 'chat', threadId: longQ.id, body: 'Only after the hotfix lands', ...directReplyBasis(longQ, decider.user.id) })).messages;
  await decide(request, 'conditional', 'Only after the hotfix lands', reply.bodyRev);

  // 카드에서 한 번에
  const quickQ = await ask('Can we ship on Monday?');
  assert.equal(quickDecisionFor(quickQ, decider.user.id), true);
  assert.equal(quickDecisionFor(quickQ, viewer.user.id), false);
  assert.equal(quickDecisionFor(quickQ, asker.user.id), false);
  await sendQuickDecision({ api, decide, roomId: room.id, question: quickQ, basis: directReplyBasis(quickQ, decider.user.id), outcome: 'conditional', reason: 'Only after the hotfix lands' });

  const snap = await call(viewer.token, 'GET', `${path}?latest=1`);
  const thread = async (q) => (await call(viewer.token, 'GET', `${path}/threads/${q.id}`)).replies.filter((m) => !m.deleted);
  const recordOf = async (q) => {
    const replies = await thread(q);
    const req = snap.messages.find((m) => m.kind === 'decision_request' && m.meta?.questionId === q.id);
    const post = snap.messages.find((m) => m.kind === 'decision' && m.parentId === req.id);
    const record = snap.decisions.find((d) => d.requestId === req.id);
    const root = snap.messages.find((m) => m.id === q.id);
    return {
      replies: replies.map((m) => ({ kind: m.kind, author: m.authorId, body: m.body, meta: Object.keys(m.meta || {}).sort() })),
      request: { author: req.authorId, target: req.targetUserId, metaKeys: Object.keys(req.meta).sort(), direct: req.meta.direct, kind: req.meta.decisionKind, draftIsReply: req.meta.draftId === replies[0].id, title: req.meta.title },
      post: { author: post.authorId, outcome: post.meta.outcome, metaKeys: Object.keys(post.meta).sort(), title: post.meta.title, note: post.meta.note },
      record: { outcome: record.outcome, title: record.title, note: record.note, decidedBy: record.decidedBy, decisionKind: record.decisionKind },
      onQuestion: (root.questionDecisions || []).map((d) => ({ outcome: d.outcome, targetUserId: d.targetUserId })),
    };
  };
  const longRecord = await recordOf(longQ);
  const quickRecord = await recordOf(quickQ);
  assert.deepEqual(quickRecord, longRecord);
  assert.equal(quickRecord.replies.length, 1);
  assert.equal(quickRecord.record.outcome, 'conditional');
  assert.equal(quickRecord.record.title, 'Only after the hotfix lands');
  assert.equal(quickRecord.record.note, 'Only after the hotfix lands', 'the condition is on the decision record, as on the decision card');
  assert.equal(quickRecord.post.note, 'Only after the hotfix lands');

  // 판정 단계가 한 번 실패: 답글은 하나만 있고 판정은 아직 없음 → 다시 보내면 판정만 보냄
  const flakyQ = await ask('Can we ship next week?');
  let failOnce = true;
  const flaky = async (...args) => {
    if (failOnce) { failOnce = false; throw Object.assign(new Error('offline'), { code: 'offline' }); }
    return decide(...args);
  };
  const input = { api, decide: flaky, roomId: room.id, question: flakyQ, basis: directReplyBasis(flakyQ, decider.user.id), outcome: 'reject', reason: 'Freeze week' };
  await assert.rejects(sendQuickDecision(input), (e) => e.partial === true);
  assert.equal((await thread(flakyQ)).length, 1);
  await sendQuickDecision(input);
  // 답글 응답을 잃어버린 경우: 서버에는 올라갔지만 앱은 실패로 앎 → 같은 clientId 로 다시 보내면 서버가 먼저 받은 답글을 돌려줌
  const lostQ = await ask('Can we ship tomorrow?');
  let lose = true;
  const lossy = async (...args) => {
    const out = await api(...args);
    if (lose && args[0] === 'POST' && args[1].endsWith('/messages')) { lose = false; throw Object.assign(new Error('network'), { code: 'network' }); }
    return out;
  };
  const lostInput = { api: lossy, decide, roomId: room.id, question: lostQ, basis: directReplyBasis(lostQ, decider.user.id), outcome: 'approve', reason: 'Go' };
  await assert.rejects(sendQuickDecision(lostInput), (e) => e.code === 'network');
  await sendQuickDecision(lostInput);
  const after = await call(viewer.token, 'GET', `${path}?latest=1`);
  for (const q of [flakyQ, lostQ]) {
    assert.equal((await thread(q)).length, 1, `one reply for ${q.body}`);
    const requests = after.messages.filter((m) => m.kind === 'decision_request' && m.meta?.questionId === q.id);
    assert.equal(requests.length, 1);
    assert.equal(after.decisions.filter((d) => d.requestId === requests[0].id).length, 1);
  }
  assert.deepEqual(after.decisions.filter((d) => [flakyQ, lostQ].some((q) => after.messages.find((m) => m.id === d.requestId)?.meta?.questionId === q.id)).map((d) => d.outcome).sort(), ['approve', 'reject']);
});

test('답글 응답을 받지 못한 동안에는 사유가 잠기고, 다시 보내면 처음 사유 그대로 보낸다(고친 사유로 옛 답글이 판정되지 않게)', async () => {
  const q = question({ id: 70 });
  const bodies = [];
  const notes = [];
  let lose = true;
  const api = async (_m, _p, body) => {
    bodies.push(body);
    if (lose) { lose = false; throw Object.assign(new Error('network'), { code: 'network' }); }
    return { messages: [{ id: 71, kind: 'chat', bodyRev: 0 }, { id: 72, kind: 'decision_request', meta: { questionId: 70, direct: true, draftId: 71 } }] };
  };
  const decide = async (_r, _o, note) => { notes.push(note); return { ok: true }; };
  const input = { api, decide, roomId: 1, question: q, basis: directReplyBasis(q, 2), outcome: 'conditional', reason: 'After QA signs off' };
  assert.equal(quickReasonLocked(quickAttemptOf(1, 70)), false);
  await assert.rejects(sendQuickDecision(input), (e) => e.code === 'network');
  assert.equal(quickReasonLocked(quickAttemptOf(1, 70)), true, 'locked while we do not know whether the reply landed');
  assert.equal(quickAttemptOf(1, 70).unconfirmed, true);
  await sendQuickDecision({ ...input, reason: 'Edited after the failure' });
  assert.deepEqual(bodies.map((b) => b.body), ['After QA signs off', 'After QA signs off'], 'the same reason both times');
  assert.equal(bodies[0].clientId, bodies[1].clientId);
  assert.deepEqual(notes, ['After QA signs off'], 'the condition note is the reason that was actually posted');
  assert.equal(quickAttemptOf(1, 70), null);
  // 답글이 올라간 시도(request 있음)도 잠김, 시도가 없으면 잠기지 않음
  assert.equal(quickReasonLocked({ request: { id: 1 } }), true);
  assert.equal(quickReasonLocked(null), false);
});

test('조건부 메모는 판정 카드의 메모 상한(500자)까지', async () => {
  const q = question({ id: 75 });
  const notes = [];
  const api = async () => ({ messages: [{ id: 76, kind: 'chat', bodyRev: 0 }, { id: 77, kind: 'decision_request', meta: { questionId: 75, direct: true, draftId: 76 } }] });
  await sendQuickDecision({ api, decide: async (_r, _o, note) => { notes.push(note); }, roomId: 1, question: q, basis: directReplyBasis(q, 2), outcome: 'conditional', reason: 'x'.repeat(600) });
  assert.equal(notes[0], 'x'.repeat(500));
});

test('시도에 든 판정 요청이 판정되면(판정 카드·다른 기기) 빠른 판정 칸을 거둔다', () => {
  const attempt = { request: { id: 9 } };
  assert.equal(quickAttemptSettled(attempt, {}), false);
  assert.equal(quickAttemptSettled(attempt, { request: { id: 9, decision: { outcome: 'approve' } } }), true);
  assert.equal(quickAttemptSettled(attempt, { decided: true }), true);
  assert.equal(quickAttemptSettled(attempt, { row: { state: 'decided' } }), true);
  assert.equal(quickAttemptSettled(attempt, { row: { state: 'decisionClosed' } }), true);
  assert.equal(quickAttemptSettled(attempt, { row: { state: 'decision' } }), false, 'request open: decide again from here');
  assert.equal(quickAttemptSettled({ unconfirmed: true }, { decided: true }), false, 'no request yet');
  assert.equal(quickAttemptSettled(null, { decided: true }), false);
});

test('"답글만으로는 판정이 끝나지 않아요"는 내가 직접 쓴 답글에서 생긴 요청에만(내 AI 초안에서 생긴 요청 아님)', () => {
  const direct = { id: 5, kind: 'decision_request', targetUserId: 2, meta: { questionId: 1, direct: true } };
  const fromDraft = { id: 6, kind: 'decision_request', targetUserId: 2, meta: { questionId: 1, draftId: 4 } };
  assert.equal(directOpenRequest([fromDraft], 2), null);
  assert.equal(directOpenRequest([fromDraft, direct], 2), direct);
  assert.equal(directOpenRequest([direct], 3), null);
  for (const done of [{ decision: { outcome: 'approve' } }, { locked: 'waiting' }, { deleted: true }, { meta: { ...direct.meta, outdatedQuestion: true } }]) {
    assert.equal(directOpenRequest([{ ...direct, ...done }], 2), null, JSON.stringify(done));
  }
  // 폰: 질문의 판정 기록 + 내 차례 목록(서버 /api/my-turn 의 direct)
  const records = [{ requestId: 6, targetUserId: 2 }, { requestId: 5, targetUserId: 2 }];
  assert.equal(directOpenRequestId(records, [{ messageId: 6 }, { messageId: 5, direct: true }], 2), 5);
  assert.equal(directOpenRequestId([{ requestId: 6, targetUserId: 2 }], [{ messageId: 6 }], 2), null, 'from my AI draft');
  assert.equal(directOpenRequestId([{ requestId: 5, targetUserId: 2, outcome: 'approve' }], [{ messageId: 5, direct: true }], 2), null);
  assert.equal(directOpenRequestId([{ requestId: 5, targetUserId: 2, outdatedQuestion: true }], [{ messageId: 5, direct: true }], 2), null);
  assert.equal(directOpenRequestId(records, undefined, 2), null, 'old server: no direct flag, no line');
});

test('화면: 채널 질문 카드에만 붙고(미리보기 없음), 폰도 같은 함수로 보낸다', () => {
  const room = readFileSync(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
  const preview = readFileSync(new URL('../src/components/ChatPreview.jsx', import.meta.url), 'utf8');
  const message = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  const phone = readFileSync(new URL('../../mobile/src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(room, /quickDecision: true/);
  assert.doesNotMatch(preview, /quickDecision/);
  // 받은 사람에게만(내 상태 줄이 있음), 이 방에 글을 쓸 수 있고, 협의 질문·잠긴 글·지운 글이 아닐 때만 답하는 줄이 보임
  assert.match(message, /const myState = toMe \? qstate\?\.find\(\(s\) => s\.userId === user\.id\) \|\| null : null;/);
  assert.match(message, /const answerRow = !!\(ctx\.quickDecision && ctx\.canPost && myState && m\.kind === 'question' && !m\.meta\?\.consult && !m\.locked && !m\.deleted && /);
  assert.match(message, /const decide = !!m\.meta\?\.needsDecision && !m\.meta\.consult;/);
  assert.match(message, /\{decide \? <QuickDecision m=\{m\} row=\{row\} ctx=\{ctx\} tail=/);
  // 답하는 단추가 보이면 같은 뜻의 말뿐인 상태 줄 세 가지는 되풀이하지 않음(2026-12-23 소유자 확정 10번). 까닭이 있는 상태(앱 꺼짐·한도 등)는 그대로
  assert.match(message, /const QUIET_MINE = new Set\(\['awaitingReply', 'human', 'manual'\]\);/);
  assert.match(message, /states\.filter\(\(s\) => !\(answerRow && s\.userId === ctx\.user\.id && QUIET_MINE\.has\(s\.state\)\)\)/);
  assert.match(phone, /sendQuickDecision\(/);
  assert.match(phone, /onQuickDecide=\{canWrite \? quickDecideStable : null\}/);
  // 답글만 쓰고 판정하지 않았으면 스레드 입력칸 위에 한 줄로 알리고 판정 카드로 보냄(Mac 스레드 창·폰 스레드 화면 같음)
  const thread = readFileSync(new URL('../src/components/ThreadPanel.jsx', import.meta.url), 'utf8');
  const routes = readFileSync(new URL('../../mobile/src/ui/routes.jsx', import.meta.url), 'utf8');
  assert.match(thread, /myOpenRequest && <p className="hint">\{t\('chat\.threadPanel\.decisionLeft'\)\}/);
  assert.match(thread, /const myOpenRequest = directOpenRequest\(requests, user\.id\);/);
  assert.match(phone, /directOpenRequestId\(snap\.root\.questionDecisions, turn\.list\?\.decisions, me\.id\)/);
  assert.match(phone, /\{t\('chat\.threadPanel\.decisionLeft'\)\}<\/span>/);
  assert.match(phone, /d\.meta\?\.questionId === threadId && d\.targetUserId === me\.id/);
  assert.match(routes, /onOpenRequest=\{\(requestId\) => c\.openRoom\(p\.roomId, \{ focusId: requestId \}\)\}/);
});

test('Mac 질문 카드: 판정된 시도는 거두고(시도도 버림), 응답을 못 받은 시도는 사유를 잠그고 한 줄로 알린다', () => {
  const message = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  const quick = message.slice(message.indexOf('function QuickDecision('), message.indexOf('// editNow:'));
  assert.match(quick, /quickAttemptSettled\(saved, \{ request: saved\?\.request \? ctx\.getMsg\?\.\(saved\.request\.id\) : null, decided: !!\(saved\?\.request && ctx\.decisionOf\?\.\(saved\.request\.id\)\), row \}\)/);
  assert.match(quick, /useEffect\(\(\) => \{ if \(settled\) forgetQuickAttempt\(roomId, m\.id\); \}/);
  // 판정 단추를 거둔 뒤에도 같은 줄의 [글로 답하기]·⋯ 는 남음
  assert.match(quick, /if \(settled \|\| \(!open && !busy && !replied\)\) return tail \? <div className="decision-actions">\{tail\}<\/div> : null;/);
  assert.match(quick, /disabled=\{busy \|\| locked\}/);
  assert.match(quick, /<p className="decision-hint">\{t\(unconfirmed \? 'chat\.msg\.quickReasonLocked' : 'chat\.msg\.quickHint'\)\}<\/p>/);
});
