// Consult requests: sealing of the question options and the chosen answer, plus the pure consult model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content, KIND } from '../electron/content.mjs';
import { cleanConsult, consultTarget, consultStatus, CONSULT_OPTIONS_MIN, CONSULT_OPTIONS_MAX, ISSUE_MAX, OPTION_TEXT_MAX, IMPACT_MAX, CONSULT_QUOTES_MAX } from '../electron/consult.mjs';

function vaultWith(roomId, version = 1, userId = 1) {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('no server'); } });
  vault.open({ userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(roomId, new Map([[version, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}

const consult = () => ({
  issue: 'Which login flow ships first?',
  why: 'The brief and the chat disagree.',
  options: [
    { label: 'A', text: 'Email link first', impact: 'Two days faster' },
    { label: 'B', text: 'Passkey first', impact: 'Needs a design pass' },
  ],
  quotes: [{ src: 'M12', text: 'let us start with email' }],
  stageId: 'st1',
});

test('seal: consult question sends {v,n} only', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'question', targetUserId: 2, body: 'Which login flow ships first?', consult: consult(), meta: { needsDecision: true } });
  const json = JSON.stringify(sent);
  assert.match(sent.body, /^v1\./);
  assert.deepEqual(sent.meta.consult, { v: 1, n: 2 });
  for (const s of ['Email link', 'Passkey', 'Two days', 'design pass', 'let us start']) assert.ok(!json.includes(s), s);
  // a caller-supplied meta.consult never goes through as is
  const again = await content.seal('POST', '/api/rooms/7/messages', { kind: 'question', body: 'q', consult: consult(), meta: { needsDecision: true, consult: { v: 1, n: 9, options: ['leak'] } } });
  assert.deepEqual(again.meta.consult, { v: 1, n: 2 });
  const plain = await content.seal('POST', '/api/rooms/7/messages', { kind: 'question', body: 'q', meta: { consult: { v: 1, n: 2 } } });
  assert.equal(plain.meta?.consult, undefined);
  await assert.rejects(content.seal('POST', '/api/rooms/7/messages', { kind: 'question', body: 'q', consult: consult() }), { code: 'bad_consult' }); // needsDecision missing
  await assert.rejects(content.seal('POST', '/api/rooms/7/messages', { kind: 'question', asAi: true, body: 'q', consult: consult(), meta: { needsDecision: true } }), { code: 'bad_consult' });
  await assert.rejects(content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: 'q', consult: consult() }), { code: 'bad_consult' });
  await assert.rejects(content.seal('POST', '/api/rooms/7/messages', { kind: 'question', body: 'q', meta: { needsDecision: true }, consult: { ...consult(), options: consult().options.slice(0, 1) } }), { code: 'bad_consult' });
});

function openedQuestion(content, sent, serverMeta) {
  return content.openMessage({ id: 20, roomId: 7, kind: 'question', authorId: 1, keyVersion: 1, body: sent.body, meta: serverMeta ?? sent.meta, authorName: 'Me' });
}

test('open: consult comes back only when the server n matches; otherwise a plain question', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'question', body: 'Which login flow ships first?', consult: consult(), meta: { needsDecision: true } });
  const ok = openedQuestion(content, sent);
  assert.equal(ok.locked, undefined);
  assert.equal(ok.meta.consult.options.length, 2);
  assert.equal(ok.meta.consult.options[1].text, 'Passkey first');
  assert.equal(ok.meta.consult.stageId, 'st1');
  const off = openedQuestion(content, sent, { consult: { v: 1, n: 3 } });
  assert.equal(off.locked, undefined);
  assert.equal(off.meta.consult, undefined);
  assert.equal(off.body, 'Which login flow ships first?');
  assert.equal(openedQuestion(content, sent, {}).meta.consult, undefined);
});

function questionApi(content0) {
  return async (method, path) => {
    if (method === 'GET' && path === '/api/rooms/7/messages/20') return { message: content0.question };
    throw new Error(`unexpected ${method} ${path}`);
  };
}

async function withQuestion(userId = 2) {
  const asker = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  const sent = await asker.seal('POST', '/api/rooms/7/messages', { kind: 'question', body: 'Which login flow ships first?', consult: consult(), meta: { needsDecision: true } });
  // the decider shares the room key
  const vault = vaultWith(7, 1, userId);
  vault.roomKeys.set(7, new Map([[1, asker.vault.roomKey(7, 1)]]));
  const holder = {};
  const decider = new Content({ vault, api: questionApi(holder) });
  holder.question = { id: 20, roomId: 7, kind: 'question', authorId: 1, keyVersion: 1, bodyRev: 3, body: sent.body, meta: sent.meta, authorName: 'Me' };
  return { asker, decider, holder, sent };
}

test('seal answer: sent keys exactly {requestBody, body, keyVersion, expectedRev}; no label in plaintext', async () => {
  const { decider } = await withQuestion();
  const sent = await decider.seal('POST', '/api/rooms/7/consults/20/answer', { choice: 'B', note: 'Passkeys are safer.' });
  assert.deepEqual(Object.keys(sent).sort(), ['body', 'expectedRev', 'keyVersion', 'requestBody']);
  assert.equal(sent.expectedRev, 3);
  assert.match(sent.body, /^v1\./);
  assert.match(sent.requestBody, /^v1\./);
  const json = JSON.stringify(sent);
  for (const s of ['Passkey', 'safer', '"B"']) assert.ok(!json.includes(s), s);
  const opened = decider.openDecision({ id: 5, roomId: 7, requestId: 21, decidedBy: 2, outcome: 'chosen', keyVersion: sent.keyVersion, body: sent.body });
  assert.equal(opened.locked, undefined);
  assert.deepEqual([opened.choice, opened.optionText, opened.note], ['B', 'Passkey first', 'Passkeys are safer.']);
  assert.equal(opened.title, 'Which login flow ships first?');
  assert.equal(decider.openMessage({ id: 21, roomId: 7, kind: 'decision_request', authorId: 2, keyVersion: sent.keyVersion, body: sent.requestBody, meta: {} }).meta.title, 'Which login flow ships first?');
  // other needs a note, a label that does not exist is refused up front
  await assert.rejects(decider.seal('POST', '/api/rooms/7/consults/20/answer', { choice: 'other', note: '  ' }), { code: 'bad_consult' });
  await assert.rejects(decider.seal('POST', '/api/rooms/7/consults/20/answer', { choice: 'C' }), { code: 'bad_consult' });
  const other = await decider.seal('POST', '/api/rooms/7/consults/20/answer', { choice: 'other', note: 'Neither: ship both.' });
  assert.deepEqual(['choice', 'optionText'].map((k) => decider.openDecision({ id: 6, roomId: 7, decidedBy: 2, outcome: 'chosen', keyVersion: 1, body: other.body })[k]), ['other', '']);
  // a question that was not sent as a consult cannot be answered as one
  const asker = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  const plain = await asker.seal('POST', '/api/rooms/7/messages', { kind: 'question', body: 'plain' });
  const holder = { question: { id: 20, roomId: 7, kind: 'question', authorId: 1, keyVersion: 1, bodyRev: 0, body: plain.body, meta: {}, authorName: 'Me' } };
  const d2 = new Content({ vault: decider.vault, api: questionApi(holder) });
  await assert.rejects(d2.seal('POST', '/api/rooms/7/consults/20/answer', { choice: 'A' }), { code: 'bad_consult' });
});

test('seal close: requestBody only', async () => {
  const { decider } = await withQuestion();
  const sent = await decider.seal('POST', '/api/rooms/7/consults/20/close', {});
  assert.deepEqual(Object.keys(sent).sort(), ['expectedRev', 'keyVersion', 'requestBody']);
  assert.equal(sent.expectedRev, 3);
  assert.ok(!JSON.stringify(sent).includes('login'));
});

test('open: choice outside labels -> locked failed; other without note -> failed', async () => {
  const { decider } = await withQuestion();
  const vault = decider.vault;
  const forge = async (value) => ({ id: 9, roomId: 7, decidedBy: 2, outcome: 'chosen', ...(await vault.encryptForRoom(7, KIND.message('decision'), JSON.stringify({ by: 2, mid: 'm1', rev: 0, title: 't', note: '', ...value }))) });
  assert.equal(decider.openDecision(await forge({ choice: 'B', optionText: 'x' })).locked, undefined);
  assert.equal(decider.openDecision(await forge({ choice: 'Z', optionText: 'x' })).locked, 'failed');
  assert.equal(decider.openDecision(await forge({ choice: 'D', optionText: 'x' })).locked, 'failed');
  assert.equal(decider.openDecision(await forge({ choice: 'other', optionText: '', note: '' })).locked, 'failed');
  assert.equal(decider.openDecision(await forge({ choice: 'other', optionText: '', note: 'my reason' })).locked, undefined);
  assert.equal(decider.openDecision(await forge({ optionText: 'x' })).locked, 'failed');
  // callers that know the question pass its labels
  assert.equal(decider.openDecision(await forge({ choice: 'C', optionText: 'x' }), ['A', 'B']).locked, 'failed');
  // the decision message in the room opens the same way
  const msg = async (value) => ({ id: 30, roomId: 7, kind: 'decision', authorId: 2, keyVersion: 1, meta: { outcome: 'chosen' }, authorName: 'D', body: (await forge(value)).body });
  const good = decider.openMessage(await msg({ choice: 'A', optionText: 'Email link first', note: 'n' }));
  assert.deepEqual([good.locked, good.meta.choice, good.meta.optionText], [undefined, 'A', 'Email link first']);
  assert.equal(decider.openMessage(await msg({ choice: 'Q', optionText: 'x' })).locked, 'failed');
  assert.equal(decider.openMessage(await msg({ choice: 'other', optionText: '', note: '' })).locked, 'failed');
});

test('kinds cannot be swapped (decision body as question -> failed)', async () => {
  const { decider, sent: q } = await withQuestion();
  const ans = await decider.seal('POST', '/api/rooms/7/consults/20/answer', { choice: 'A' });
  const asQuestion = decider.openMessage({ id: 41, roomId: 7, kind: 'question', authorId: 2, keyVersion: 1, body: ans.body, meta: { consult: { v: 1, n: 2 } } });
  assert.equal(asQuestion.locked, 'failed');
  assert.equal(asQuestion.meta.consult, undefined);
  const asDecision = decider.openDecision({ id: 5, roomId: 7, decidedBy: 2, outcome: 'chosen', keyVersion: 1, body: q.body });
  assert.equal(asDecision.locked, 'failed');
});

const stages = [{ id: 'a', label: 'Plan', roles: ['기획'] }, { id: 'b', label: 'Build', roles: ['프론트'] }];
const members = [{ userId: 1, role: '프론트' }, { userId: 2, role: '기획' }, { userId: 3, role: '디자인' }];
const row = (stageId, decider, extra = {}) => ({ stageId, produce: 'p', decider, done: 'd', quotes: [], certainty: 'sure', since: 1, ...extra });

test('consultTarget: AI named someone else -> decider + hint; vacant -> emptySeat; solo -> solo', () => {
  const direction = { rev: 1, rows: [row('a', { role: '기획' }), row('b', { userId: 3 })], solo: false };
  // the row is not agreed yet, the decider still counts
  const same = consultTarget({ direction, stages, members, stageId: 'a', named: 2, meId: 1 });
  assert.deepEqual(same, { userId: 2, hint: null, emptySeat: false, solo: false });
  const other = consultTarget({ direction, stages, members, stageId: 'a', named: 3, meId: 1 });
  assert.deepEqual(other, { userId: 2, hint: { named: 3, decider: 2 }, emptySeat: false, solo: false });
  assert.equal(consultTarget({ direction, stages, members, stageId: 'a', named: null, meId: 1 }).userId, 2);
  assert.equal(consultTarget({ direction, stages, members, stageId: 'b', named: null, meId: 1 }).userId, 3);
  // vacant decider
  const vacant = { rev: 1, rows: [row('a', { role: '' })], solo: false };
  assert.deepEqual(consultTarget({ direction: vacant, stages, members, stageId: 'a', named: 3, meId: 1 }), { userId: null, hint: null, emptySeat: true, solo: false });
  const gone = { rev: 1, rows: [row('a', { userId: 99 })], solo: false };
  assert.equal(consultTarget({ direction: gone, stages, members, stageId: 'a', named: null, meId: 1 }).emptySeat, true);
  assert.equal(consultTarget({ direction: null, stages, members, stageId: 'a', named: null, meId: 1 }).emptySeat, true);
  // the asker cannot be the target
  assert.equal(consultTarget({ direction, stages, members, stageId: 'a', named: null, meId: 2 }).userId, null);
  // solo
  const solo = consultTarget({ direction: { ...direction, solo: true }, stages, members: [{ userId: 1, role: '기획' }], stageId: 'a', named: null, meId: 1 });
  assert.deepEqual(solo, { userId: null, hint: null, emptySeat: false, solo: true });
});

test('cleanConsult: 1 or 4 options -> null; long text clipped', () => {
  const opt = (i, extra = {}) => ({ label: 'Z', text: `option ${i}`, impact: 'i', ...extra });
  assert.equal(CONSULT_OPTIONS_MIN, 2);
  assert.equal(CONSULT_OPTIONS_MAX, 3);
  assert.equal(cleanConsult({ issue: 'x', options: [opt(1)] }), null);
  assert.equal(cleanConsult({ issue: 'x', options: [opt(1), opt(2), opt(3), opt(4)] }), null);
  assert.equal(cleanConsult({ issue: '', options: [opt(1), opt(2)] }), null);
  assert.equal(cleanConsult({ issue: 'x', options: [opt(1), { label: 'B', text: ' ', impact: '' }] }), null);
  assert.equal(cleanConsult(null), null);
  const long = 'x'.repeat(900);
  const c = cleanConsult({ issue: long, why: long, stageId: 'st', options: [opt(1, { text: long, impact: long }), opt(2)], quotes: [1, 2, 3, 4, 5].map((i) => ({ src: `M${i}`, text: long })) });
  assert.equal(c.issue.length, ISSUE_MAX);
  assert.equal(c.options[0].text.length, OPTION_TEXT_MAX);
  assert.equal(c.options[0].impact.length, IMPACT_MAX);
  assert.deepEqual(c.options.map((o) => o.label), ['A', 'B']);
  assert.equal(c.quotes.length, CONSULT_QUOTES_MAX);
  assert.equal(c.stageId, 'st');
});

test('consultStatus: server-shaped data; past due stays sent with overdue true', () => {
  const q = { meta: {} };
  const req = { meta: { dueAt: '2026-12-08T00:00:00Z' } };
  const now = Date.parse('2026-12-09T00:00:00Z');
  assert.deepEqual(consultStatus(q, req, null, now), { status: 'sent', overdue: true });
  assert.deepEqual(consultStatus(q, req, null, Date.parse('2026-12-07T00:00:00Z')), { status: 'sent', overdue: false });
  assert.deepEqual(consultStatus({ meta: { dueAt: '2026-12-08T00:00:00Z' } }, null, null, now), { status: 'sent', overdue: true });
  assert.deepEqual(consultStatus(q, { meta: {} }, null, now), { status: 'sent', overdue: false });
  assert.deepEqual(consultStatus(q, req, { outcome: 'closed' }, now), { status: 'closed', overdue: false });
  assert.deepEqual(consultStatus(q, { ...req, decision: { outcome: 'closed' } }, null, now), { status: 'closed', overdue: false });
  assert.deepEqual(consultStatus({ meta: { closed: true } }, req, null, now), { status: 'closed', overdue: false });
  assert.deepEqual(consultStatus(q, req, { outcome: 'chosen' }, now), { status: 'answered', overdue: false });
  assert.deepEqual(consultStatus({ meta: { closed: true } }, req, { outcome: 'chosen' }, now), { status: 'answered', overdue: false });
});

test('open: a request card the server closed (addressee left) is a closed marker, not gone', async () => {
  const { decider } = await withQuestion();
  const marker = { id: 21, roomId: 7, kind: 'decision_request', authorId: 2, keyVersion: 0, body: '', purged: true, meta: { consult: true } };
  const opened = decider.openMessage(marker);
  assert.equal(opened.locked, undefined);
  assert.deepEqual([opened.body, opened.meta.consult, opened.meta.closedByServer], ['', true, true]);
  // other purged cards stay as they were
  assert.equal(decider.openMessage({ ...marker, meta: {} }).meta.closedByServer, undefined);
  assert.equal(decider.openMessage({ ...marker, kind: 'chat' }).meta.closedByServer, undefined);
});

test('open: the answer response opens message, decision and request', async () => {
  const { decider } = await withQuestion();
  const sent = await decider.seal('POST', '/api/rooms/7/consults/20/answer', { choice: 'A' });
  const res = decider.open('POST', '/api/rooms/7/consults/20/answer', {
    decision: { id: 5, roomId: 7, decidedBy: 2, outcome: 'chosen', keyVersion: 1, body: sent.body },
    request: { id: 21, roomId: 7, kind: 'decision_request', authorId: 2, keyVersion: 1, body: sent.requestBody, meta: { consult: true } },
  });
  assert.equal(res.decision.choice, 'A');
  assert.equal(res.request.meta.title, 'Which login flow ships first?');
  assert.equal(res.request.meta.consult, true);
});
