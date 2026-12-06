// 알림 판의 모두 읽음: 읽음 표시할 줄 고르기, 실패 세기(스레드 throw·에이전트 false), 세션 바뀜(stale), 50개 초과 안내
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READ_ALL_MAX, freshCount, readAllAlerts, readAllNotice, readableCount } from '../src/lib/readAlerts.js';

const threads = (n) => ({ items: Array.from({ length: n }, (_, i) => ({ roomId: 1, threadId: i + 1, lastId: i + 10 })) });
const agents = (n) => Array.from({ length: n }, (_, i) => ({ key: `a${i}`, unreadReply: `r${i}` }));

test('읽음으로 표시할 수 있는 줄: lastId 가 있는 스레드와 unreadReply 가 있는 에이전트 답만', () => {
  assert.equal(readableCount({ threads: { items: [{ lastId: 5 }, { lastId: 0 }] }, agents: [{ unreadReply: 'x' }, {}] }), 2);
  assert.equal(readableCount({}), 0);
});

test('새 점이 있는 줄 수: 서비스 봇 확인 + 기다리는 외부 요청 + 스레드 + 에이전트', () => {
  assert.equal(freshCount({ svcAsks: [{}], svcExtAsks: [{ state: 'pending' }, { state: 'done' }], threads: threads(2), agents: agents(3) }), 7);
  assert.equal(freshCount({}), 0);
});

test('모두 성공: 스레드는 서버 읽음, 에이전트는 true 를 돌려주면 성공', async () => {
  const seen = [];
  const r = await readAllAlerts({ threads: threads(2), agents: agents(1), readThread: async (t) => { seen.push(`t${t.threadId}`); }, readAgent: async (row) => { seen.push(row.key); return true; } });
  assert.deepEqual(r, { total: 3, done: 3, failed: 0, skipped: 0, stale: false });
  assert.deepEqual(seen, ['t1', 't2', 'a0']);
  assert.deepEqual(readAllNotice(r), { text: '모두 읽음으로 표시했어요.', tone: 'info' });
});

test('실패 세기: 스레드 요청이 throw 하거나 에이전트 읽음이 false 면 실패로 세고 나머지는 계속', async () => {
  const r = await readAllAlerts({ threads: threads(3), agents: agents(2),
    readThread: async (t) => { if (t.threadId === 2) throw new Error('x'); },
    readAgent: async (row) => row.key === 'a0' });
  assert.deepEqual(r, { total: 5, done: 3, failed: 2, skipped: 0, stale: false });
  assert.deepEqual(readAllNotice(r), { text: '3개만 읽음으로 표시했어요. 2개는 표시하지 못했어요. 다시 시도해 주세요.', tone: 'error' });
  assert.deepEqual(readAllNotice({ done: 0, failed: 2, skipped: 0, stale: false }), { text: '읽음으로 표시하지 못했어요. 다시 시도해 주세요.', tone: 'error' });
});

test('세대 확인: 요청 도중 계정·세션이 바뀌면 stale 이라 알리지 않음', async () => {
  let gen = 1;
  const r = await readAllAlerts({ threads: threads(1), agents: [], alive: () => gen === 1, readThread: async () => { gen = 2; } });
  assert.equal(r.stale, true);
  assert.equal(readAllNotice(r), null);
});

test('50개 초과: 앞의 50개만 표시하고 나머지는 건드리지 않으며, 남은 수를 사실대로 알림', async () => {
  let calls = 0;
  const r = await readAllAlerts({ threads: threads(45), agents: agents(10), readThread: async () => { calls++; }, readAgent: async () => { calls++; return true; } });
  assert.equal(calls, READ_ALL_MAX);
  assert.deepEqual(r, { total: 55, done: 50, failed: 0, skipped: 5, stale: false });
  assert.equal(readAllNotice(r).text, '50개를 읽음으로 표시했어요. 한 번에 50개까지만 표시해서 5개가 남았어요. 한 번 더 눌러 주세요.');
  assert.equal(readAllNotice(r).tone, 'info');
});

test('읽을 줄이 없으면 요청 없이 끝', async () => {
  let calls = 0;
  const r = await readAllAlerts({ threads: { items: [] }, agents: [], readThread: async () => { calls++; }, readAgent: async () => { calls++; return true; } });
  assert.equal(calls, 0);
  assert.equal(r.total, 0);
});
