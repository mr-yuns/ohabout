// 고친 글로 다시 불린 AI 가 새 투표를 올릴 때: 같은 원문의 앞 판 투표 가운데 진행 중인 것은 마감한 뒤 새 투표로 바꿉니다.
import assert from 'node:assert/strict';
import test from 'node:test';
import './support/flowHarness.mjs';
import { activityClientId, closeEarlierPolls, EARLIER_REVS } from '../electron/activityReplace.mjs';
const { Orchestrator } = await import('../electron/orchestrator.mjs');

const NOW = Date.parse('2026-11-29T03:00:00.000Z');
const poll = (id, extra = {}) => ({ id, roomId: 3, kind: 'chat', authorId: 7, authorIsAi: true, body: '', meta: { poll: { options: 2, ...extra } } });

function fakeApi(sent) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    const m = /\/messages\/sent\/(.+)$/.exec(path);
    if (method === 'GET' && m) return { messages: sent[m[1]] || [] };
    if (method === 'POST' && path.endsWith('/poll/close')) return { ok: true };
    throw new Error(`예상하지 못한 요청 ${method} ${path}`);
  };
  return { api, calls };
}

test('앞 판에서 올린 진행 중인 투표만 마감: 마감된 투표·사다리·남의 글·지운 글은 그대로', async () => {
  const { api, calls } = fakeApi({
    [activityClientId(11, 0, 7)]: [poll(20)],
    [activityClientId(11, 1, 7)]: [poll(21, { closedAt: '2026-11-29T02:00:00.000Z' })],
    [activityClientId(11, 2, 7)]: [{ id: 22, authorId: 7, authorIsAi: true, meta: { ladder: { players: 2 } } }],
    [activityClientId(11, 3, 7)]: [poll(23, { closesAt: '2026-11-29T02:59:00.000Z' }), { ...poll(24), authorId: 8 }, { ...poll(25), deleted: true }, { ...poll(26), authorIsAi: false }],
  });
  const closed = await closeEarlierPolls(api, { roomId: 3, messageId: 11, revision: 4, owner: 7, now: NOW });
  assert.deepEqual(closed, [20]);
  assert.deepEqual(calls.filter(([m]) => m === 'POST'), [['POST', '/api/rooms/3/messages/20/poll/close', {}]]);
  // 앞 판(0~3)만 찾고 지금 판(4)은 찾지 않습니다.
  assert.deepEqual(calls.filter(([m]) => m === 'GET').map(([, p]) => p.split('/').at(-1)).sort(), [0, 1, 2, 3].map(r => activityClientId(11, r, 7)).sort());
});

test('처음 판(0)이면 아무것도 찾지 않고, 앞 판은 상한까지만 거슬러 봄', async () => {
  const first = fakeApi({});
  assert.deepEqual(await closeEarlierPolls(first.api, { roomId: 3, messageId: 11, revision: 0, owner: 7 }), []);
  assert.equal(first.calls.length, 0);
  const many = fakeApi({});
  await closeEarlierPolls(many.api, { roomId: 3, messageId: 11, revision: 100, owner: 7 });
  assert.equal(many.calls.length, EARLIER_REVS);
});

test('찾기·마감이 실패해도 멈추지 않고 알림만 남김', async () => {
  const warned = [];
  const api = async (method, path) => {
    if (method === 'GET' && path.endsWith(activityClientId(11, 0, 7))) throw new Error('끊김');
    if (method === 'GET') return { messages: [poll(30)] };
    throw Object.assign(new Error('삭제된 메시지예요.'), { code: 'deleted' });
  };
  assert.deepEqual(await closeEarlierPolls(api, { roomId: 3, messageId: 11, revision: 2, owner: 7, now: NOW, warn: (t) => warned.push(t) }), []);
  assert.equal(warned.length, 1);
});

function harness({ revision, sent }) {
  const calls = [];
  const o = Object.create(Orchestrator.prototype);
  o.me = { id: 7, name: '나' };
  o.deviceId = 'device-a';
  o.roomAi = new Map([[3, 'codex']]);
  o.mentionReady = new Set(['codex']);
  o.mentionJobs = new Set();
  o.slots = { run: fn => fn() };
  o.limiter = { take: () => ({ ok: true }) };
  o.conn = { connected: true, api: async (method, path, body) => {
    calls.push([method, path, body]);
    if (path.startsWith('/api/rooms/3/ai-consents?provider=')) return { authors: [2, 5, 7, 8, 9], callers: [2, 5, 7, 8, 9] };
    if (path.endsWith('/ai-mention-claim')) return { revision };
    const sentId = /\/messages\/sent\/(.+)$/.exec(path)?.[1];
    if (method === 'GET' && sentId) return { messages: sent[sentId] || [] };
    if (path.endsWith('/poll/close')) return { ok: true };
    if (path.endsWith('/messages/11')) return { message: { id: 11, roomId: 3, authorId: 7, authorName: '나', kind: 'chat', bodyRev: revision, body: '@나님의 AI 투표 만들기: 저녁 | 피자 | 국수', meta: { aiMentions: [7] } } };
    if (method === 'GET' && path === '/api/rooms/3') return { room: { id: 3, title: '테스트 방' }, me: { ai: 'codex' }, members: [{ userId: 7, name: '나', ai: 'codex' }], messages: [] };
    return { messages: [{ id: 40 }] };
  } };
  o.roomGuard = () => () => true;
  o.notReadyReason = () => ''; o.notReadyWhy = () => null;
  o.reviewFirst = () => false;
  o.runAi = async () => ({ text: '쓰지 않음' });
  o.askApproval = async () => 'once';
  o.enqueue = async (_room, _label, job) => job(new AbortController().signal);
  return { o, calls };
}

test('고친 글(판 2)에 다시 불린 AI: 앞 판 투표를 마감한 뒤 새 투표를 올리고 원문에 답함', async () => {
  const { o, calls } = harness({ revision: 2, sent: { [activityClientId(11, 0, 7)]: [poll(20)] } });
  await o.answerMention(3, 11);
  const close = calls.findIndex(([m, p]) => m === 'POST' && p === '/api/rooms/3/messages/20/poll/close');
  const post = calls.findIndex(([m, p, b]) => m === 'POST' && p === '/api/rooms/3/messages' && b?.poll);
  assert.ok(close >= 0, '앞 판 투표를 마감해야 함');
  assert.ok(post > close, '마감한 뒤에 새 투표를 올려야 함');
  assert.equal(calls[post][2].clientId, 'ai-activity-11-2-7');
  assert.deepEqual(calls[post][2].poll, { question: '저녁', options: ['피자', '국수'] });
  assert.ok(calls.some(([m, p, b]) => m === 'POST' && p === '/api/rooms/3/messages' && b?.clientId === 'ai-mention-11-7'));
});

test('앞 판 투표를 마감하는 사이 부른 사람이 멈추면 새 투표를 올리지 않음', async () => {
  const { o, calls } = harness({ revision: 2, sent: { [activityClientId(11, 0, 7)]: [poll(20)] } });
  const { api } = o.conn;
  o.conn.api = async (method, path, body) => {
    if (path.endsWith('/poll/close')) for (const stopper of o.mentionAborts.values()) stopper.abort('stopped');
    return api(method, path, body);
  };
  await o.answerMention(3, 11);
  assert.ok(calls.some(([m, p]) => m === 'POST' && p.endsWith('/poll/close')));
  assert.equal(calls.filter(([m, p]) => m === 'POST' && p === '/api/rooms/3/messages').length, 0);
});

test('처음 부른 글(판 0)은 앞 판을 찾지 않고 바로 투표를 올림', async () => {
  const { o, calls } = harness({ revision: 0, sent: {} });
  await o.answerMention(3, 11);
  assert.equal(calls.filter(([m, p]) => m === 'GET' && p.includes('/messages/sent/')).length, 0);
  assert.equal(calls.filter(([m, p]) => m === 'POST' && p.endsWith('/poll/close')).length, 0);
  assert.ok(calls.some(([m, , b]) => m === 'POST' && b?.poll));
});
