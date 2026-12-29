import test from 'node:test';
import assert from 'node:assert/strict';
import { approvedDecisionContext, decisionReviewInput } from '../electron/workspaceDecision.mjs';
import { contextLine } from '../electron/botContext.mjs';
import { summaryLine } from '../electron/prompts.mjs';
import { createI18n } from '../core/i18n/index.mjs';

const roomId = 12;
const detail = (requestId, changes = {}) => ({
  roomId, requestId, outcome: 'approve', replyTruncated: true, question: { id: 8 },
  answer: { roomId, kind: 'chat', body: 'full original answer' }, ...changes,
});
const summaries = (...ids) => ids.map(requestId => ({ requestId, replyTruncated: true }));

test('short decisions never fetch; only displayed long decisions are expanded from current-room exports', async () => {
  const paths = [];
  const read = async path => { paths.push(path); return { decisions: [detail(7)] }; };
  assert.equal(await approvedDecisionContext(read, roomId, [{ requestId: 6 }]), '');
  const context = await approvedDecisionContext(read, roomId, summaries(7));
  assert.deepEqual(paths, ['/api/rooms/12/decisions/export?requestId=7']);
  assert.match(context, /full original answer/);
  assert.match(context, /<room_message_[^>]+>/);
});

test('use the decision-time answer after an edit; deleted, locked, inaccessible or unrelated answers stay unavailable', async () => {
  const read = async changes => approvedDecisionContext(async () => ({
    decisions: [detail(7, { answer: { roomId, kind: 'chat', body: 'different current draft' }, ...changes })],
  }), roomId, summaries(7));
  const restored = await read({ answerChanged: true, approvedAnswerText: 'original agreed condition' });
  assert.match(restored, /original agreed condition/);
  assert.doesNotMatch(restored, /different current draft/);
  for (const changes of [
    { answerChanged: true, approvedAnswerText: null }, { locked: 'blocked' }, { question: null },
    { answer: { roomId, kind: 'chat', body: 'different current draft', locked: 'blocked' } },
    { answer: { roomId, kind: 'chat', body: 'different current draft', deleted: true } },
    { question: { id: 8, deleted: true } }, { question: { id: 8, locked: true } },
    { roomId: roomId + 1 }, { requestId: 8 }, { outcome: 'closed' },
  ]) {
    const text = await read(changes);
    assert.match(text, /#7/);
    assert.doesNotMatch(text, /different current draft/);
  }
  assert.match(await approvedDecisionContext(async () => { throw new Error('network'); }, roomId, summaries(7)), /#7/);
});

test('limit lookup count and prompt size, and identify details not included by request ID', async () => {
  const calls = [];
  const read = async path => {
    const id = Number(path.split('=').pop());
    calls.push(id);
    return { decisions: [detail(id, { answer: { roomId, kind: 'chat', body: 'x'.repeat(5000) + 'Keep the last condition.' } })] };
  };
  const text = await approvedDecisionContext(read, roomId, summaries(10, 9, 8, 7));
  assert.deepEqual(calls, [10, 9, 8]);
  assert.ok(text.length < 14000);
  assert.match(text, /#7/);
  assert.match(text, /excerpt/);
  assert.match(text, /Keep the last condition/);
});

test('a long approval can use unused detail space without losing its middle condition', async () => {
  const body = 'a'.repeat(3000) + '<middle condition>' + 'b'.repeat(3000);
  const text = await approvedDecisionContext(async () => ({
    decisions: [detail(1, { answer: { roomId, kind: 'chat', body } }), detail(2)],
  }), roomId, summaries(1, 2));
  assert.match(text, /#1: full decided answer/);
  assert.match(text, /&lt;middle condition&gt;/);
  assert.doesNotMatch(text, /excerpt/);
});

test('a later turn backfills deferred answers and retries a transient error once without resending completed details', async () => {
  const calls = [];
  const read = async path => {
    const id = Number(path.split('=').pop());
    calls.push(id);
    if (id === 2) throw new Error('offline');
    return { decisions: [detail(id)] };
  };
  let prior = [];
  for (let i = 0; i < 3; i++) {
    const rows = summaries(1, 2, 3, 4);
    const text = await approvedDecisionContext(read, roomId, rows, prior);
    if (i === 2) assert.equal(text, '');
    prior = rows;
  }
  assert.deepEqual(calls, [1, 2, 3, 4, 2]);
});

test('retry waiting details while leaving blocked records unavailable', async () => {
  const reads = [];
  let prior = [];
  for (let i = 0; i < 4; i++) {
    const rows = summaries(1, 2);
    const text = await approvedDecisionContext(async path => {
      const id = Number(path.split('=').pop());
      reads.push(id);
      const locked = id === 2 ? 'blocked' : i < 2 ? 'waiting' : null;
      return { decisions: [detail(id, { answer: { roomId, kind: 'chat', body: 'approved text ' + id, locked } })] };
    }, roomId, rows, prior);
    if (i === 2) assert.match(text, /approved text 1/);
    else assert.doesNotMatch(text, /approved text/);
    assert.doesNotMatch(text, /approved text 2/);
    prior = rows;
  }
  assert.deepEqual(reads, [1, 2, 1, 1]);
});

test('fresh session shares the current turn request budget but never inherits old delivery status', async () => {
  const reads = [], turnReads = new Map();
  const read = async path => {
    const id = Number(path.split('=').pop());
    reads.push(id);
    return { decisions: [detail(id)] };
  };
  const previous = summaries(4, 3, 2).map(row => ({ ...row, detail: 'done' }));
  const current = summaries(4, 3, 2, 1), fresh = summaries(4, 3, 2, 1);
  await approvedDecisionContext(read, roomId, current, previous, turnReads);
  assert.deepEqual(reads, [1]);
  const text = await approvedDecisionContext(read, roomId, fresh, [], turnReads);
  assert.deepEqual(reads, [1, 4, 3]);
  assert.match(text, /#2: summary only/);
  await approvedDecisionContext(read, roomId, summaries(4, 3, 2, 1), fresh);
  assert.deepEqual(reads, [1, 4, 3, 2]);
});

// 답과 함께 남는 판정은 셋이에요. 조건은 흔히 답의 뒤쪽에 있어 500자 뒤가 빠지면 조건을 모르고 일해요.
for (const outcome of ['approve', 'conditional', 'reject']) {
  test(`a long ${outcome} answer reaches the agent past the 500-character summary and is never called approved`, async () => {
    const body = 'a'.repeat(700) + ' 조건: 롤백 담당을 정한다';
    const read = async () => ({ decisions: [detail(7, { outcome, answer: { roomId, kind: 'chat', body } })] });
    const text = await approvedDecisionContext(read, roomId, summaries(7));
    assert.match(text, /롤백 담당을 정한다/);
    assert.doesNotMatch(text, /approv/i);
    const cut = await approvedDecisionContext(async () => ({ decisions: [detail(7, { outcome, answer: { roomId, kind: 'chat', body: 'a'.repeat(13000) } })] }), roomId, summaries(7));
    assert.match(cut, /excerpt/);
    assert.doesNotMatch(cut, /approv/i);
    const none = await approvedDecisionContext(async () => ({ decisions: [detail(7, { outcome, locked: 'blocked' })] }), roomId, summaries(7));
    assert.match(none, /#7: .*unavailable/);
    assert.doesNotMatch(none, /approv/i);
  });
}

test('a reply recorded without a verdict is stored as approve, but no line for the agent calls it approved or agreed', async () => {
  const meta = { title: '금요일 배포', outcome: 'approve', choice: 'reply', note: '반대해요. 월요일에 해요.', decisionKind: 'review' };
  const m = { id: 5, kind: 'decision', authorName: '이도윤', authorId: 2, createdAt: '2026-11-11T01:02:00.000Z', body: meta.note, meta };
  for (const line of [summaryLine(m), contextLine(m)]) {
    assert.match(line, /답변으로 정함/);
    assert.match(line, /월요일에 해요/);
    assert.doesNotMatch(line, /approve|가능|판정:? 동의/);
  }
  const request = { id: 12, roomId, kind: 'decision_request', meta: { askerId: 1, questionId: 10, questionRev: 0 }, decision: { outcome: 'approve' } };
  const record = { requestId: 12, question: { id: 10, body: '금요일에 배포할까요?' }, answer: { body: meta.note }, outcome: 'approve', choice: 'reply' };
  const { context } = await decisionReviewInput(async (path) => (path.includes('/export?') ? { decisions: [record] } : { message: request }), roomId, 12, 1);
  assert.match(context, /월요일에 해요/);
  assert.doesNotMatch(context, /approve/);
});

test('lines about a decision use the same words as the decision list (never the stored code)', () => {
  const at = '2026-11-11T01:02:00.000Z';
  const say = (meta) => { const m = { id: 5, kind: 'decision', authorName: '이도윤', authorId: 2, createdAt: at, body: 'x', meta: { title: '배포', note: '', ...meta } }; return [summaryLine(m), contextLine(m)]; };
  for (const [meta, word] of [[{ decisionKind: 'review', outcome: 'reject' }, /반대/], [{ decisionKind: 'review', outcome: 'conditional' }, /조건부 동의/], [{ decisionKind: 'tech', outcome: 'reject' }, /불가/], [{ outcome: 'chosen', choice: 'B', optionText: '월요일' }, /B안 선택 — 월요일/]]) {
    for (const line of say(meta)) { assert.match(line, word); assert.doesNotMatch(line, /reject|conditional|chosen/); }
  }
});

test('the request that resumes work from a decision does not assume that changes were agreed', () => {
  for (const [locale, wrong] of [['ko', /합의|승인|동의/], ['en', /agreed|approved/i]]) assert.doesNotMatch(createI18n(locale).t('chat.shareBox.resumeRequest'), wrong);
});
