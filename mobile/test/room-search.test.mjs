import assert from 'node:assert/strict';
import test from 'node:test';
import { filterRoomHits, findRoomMessageBatch, findRoomMessageHit, refreshRoomSearchHit, searchPace } from '../src/ui/roomSearch.js';

const row = (id, body, rest = {}) => ({ id, body, authorName: '테스트', ...rest });
const options = { roomId: 5, query: 'ㄱㅇ' };

test('방 검색은 복호화된 여러 페이지를 가져와 한국어 초성을 찾고 검색어는 서버에 보내지 않는다', async () => {
  const calls = [];
  const pages = [
    { me: { userId: 7 }, messages: [row(9, '검색 전'), row(10, '**공유** 알림'), row(11, '공유 시스템 안내', { kind: 'system' })], hasMore: true },
    { messages: [row(7, '공유', { deleted: true }), row(8, '공유', { locked: 'waiting' })], hasMore: true },
    { messages: [row(6, '이전 공유')], hasMore: false },
  ];
  const api = async (...args) => { calls.push(args); return pages.shift(); };
  const result = await findRoomMessageBatch({ api }, options);
  assert.deepEqual(calls, [
    ['GET', '/api/rooms/5?latest=1&limit=60'],
    ['GET', '/api/rooms/5?before=9&limit=60'],
    ['GET', '/api/rooms/5?before=7&limit=60'],
  ]);
  assert.deepEqual(result.hits.map((hit) => [hit.id, hit.snippet]), [[10, '공유 알림'], [6, '이전 공유']]);
  assert.equal(result.before, null);
  assert.equal(result.partial, true);
});

test('스레드의 원글은 처음 한 번, 오래된 답글은 이전 페이지의 위치부터 검색한다', async () => {
  const calls = [];
  const room = {
    api: async (...args) => {
      calls.push(args);
      const before = Number(new URL(args[1], 'https://example.invalid').searchParams.get('before'));
      const id = before ? before - 1 : 30;
      return { root: row(4, '공유 원글'), replies: [row(id, '공유 답글')], hasMore: id > 26 };
    },
  };
  const start = await findRoomMessageBatch(room, { ...options, threadId: 4 });
  const end = await findRoomMessageBatch(room, { ...options, threadId: 4, before: start.before });
  assert.equal(start.before, 28);
  assert.deepEqual(start.hits.map((hit) => hit.id), [4, 30, 29, 28]);
  assert.deepEqual(end.hits.map((hit) => hit.id), [27, 26]);
  assert.equal(end.before, null);
  assert.equal(calls[0][1], '/api/rooms/5/threads/4?latest=1&limit=60');
  assert.equal(calls[3][1], '/api/rooms/5/threads/4?before=28&limit=60');
});

test('방 읽기 권한과 커서가 잘못되면 본문을 보여 주지 않는다', async () => {
  await assert.rejects(findRoomMessageBatch({ api: async () => ({ me: null, messages: [row(10, '공유')] }) }, options), { code: 'not_member' });
  const room = { api: async () => ({ messages: [row(10, '공유')], hasMore: true }) };
  await assert.rejects(findRoomMessageBatch(room, { ...options, before: 10 }), { code: 'search_window' });
});

test('검색이 취소되면 현재 응답도 버리고 다음 기록을 가져오지 않는다', async () => {
  const abort = new AbortController();
  let calls = 0;
  const api = async () => {
    calls++;
    abort.abort();
    return { messages: [row(10, '공유')], hasMore: true };
  };
  await assert.rejects(findRoomMessageBatch({ api }, { ...options, signal: abort.signal }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('실시간 답글 수 갱신은 일치하는 결과를 유지하고 수정이나 삭제는 최신 내용을 반영한다', () => {
  const message = row(10, '공유 알림', { bodyRev: 3 });
  const hit = findRoomMessageHit(message, '공유');
  assert.deepEqual(refreshRoomSearchHit(hit, { ...message, thread: { count: 2 } }, '공유'), hit);
  assert.equal(refreshRoomSearchHit(hit, row(10, '옛 판', { bodyRev: 2 }), '공유'), hit);
  assert.equal(refreshRoomSearchHit(hit, row(10, '내용 바뀜', { bodyRev: 4 }), '공유'), null);
  assert.equal(refreshRoomSearchHit(hit, { ...message, deleted: true }, '공유'), null);
});

test('방 검색 결과의 글 조각: AI 투표·사다리 블록은 JSON 대신 "[투표 제안]"으로, JSON 안의 낱말로는 찾히지 않습니다', () => {
  const body = '점심 투표예요.\n```ohabout-activity\n{"kind":"poll","question":"점심","options":["국밥","피자"]}\n```';
  const hit = findRoomMessageHit(row(20, body), '점심');
  assert.equal(hit.snippet, '점심 투표예요. [투표 제안]');
  assert.equal(findRoomMessageHit(row(21, body), '국밥'), null);
  assert.equal(findRoomMessageHit(row(22, body), 'kind'), null);
});

test('폰 대화 목록·복사·고른 글은 블록을 짧은 표시로 바꾸는 공통 함수를 씁니다', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (rel) => readFileSync(new URL(`../src/ui/${rel}`, import.meta.url), 'utf8');
  // 대화 목록은 알림·Mac 과 같은 한 줄 정리(plainPreview, 안에서 activityPlainText 를 부름)를 씁니다.
  // 2026-11 점검: 따로 만든 정리는 줄바꿈이 합쳐진 마지막 글에서 `-activity {"kind":…}` 원문을 남겼습니다.
  // 본문은 보는 사람 언어로 고른 뒤(core/l10n.mjs messageText, Task 3.2) 같은 정리를 지나요.
  assert.match(read('Rooms.jsx'), /const body = plainPreview\(cardLine\(last, messageText\(last, t, LAST_PREVIEW_MAX\)\)\)/);
  const { plainPreview } = await import('../../app/core/notificationPreview.mjs');
  const flat = '점심 후보를 정해 주세요. ```ohabout-activity {"kind":"poll","question":"점심","options":[]} ``` 끝';
  assert.doesNotMatch(plainPreview(flat), /kind|activity|\{/);
  assert.match(read('RoomScreen.jsx'), /copyText\(activityPlainText\(messageText\(m, t\), t\)\)/);
  assert.match(read('Message.jsx'), /\{activityPlainText\(q\.text, t\)\}/);
  // 제안을 읽지 못한 블록은 본문 그대로 그려 마크다운이 짧은 표시로 바꿉니다.
  assert.match(read('Message.jsx'), /const activityPreview = parsedActivity\?\.kind \? parsedActivity : null;/);
});


test('폰 채널 검색에서 보낸 사람과 기간은 함께 적용되고 페이지를 더 불러와도 유지된다', () => {
  const now = new Date(2026, 11, 11, 15);
  const hit = (id, authorId, daysAgo) => findRoomMessageHit(row(id, '공유', {
    authorId, createdAt: new Date(2026, 11, 11 - daysAgo, 13).toISOString(),
  }), '공유');
  const hits = [hit(7, 1, 0), hit(6, 2, 0), hit(5, 1, 1), hit(4, 1, 8)];
  const ids = (authorId, period) => filterRoomHits(hits, authorId, period, now).map((h) => h.id);
  assert.deepEqual(ids(1, 'today'), [7]);
  assert.deepEqual(ids(1, 'week'), [7, 5]);
  assert.deepEqual(ids(2, ''), [6]);
  assert.deepEqual(ids(null, ''), [7, 6, 5, 4]);
  assert.deepEqual(filterRoomHits([...hits, hit(3, 1, 4)], 1, 'week', now).map((h) => h.id), [7, 5, 3]);
});

test('채널 안 찾기의 보낸 사람: 그 사람의 서비스 봇 글은 넣지 않고, 봇 답 칩을 함께 고르면 나옴(정함 178, 홈 찾기·Mac 과 같음)', () => {
  const at = '2026-12-27T01:00:00Z';
  const hits = [row(1, '빌드', { authorId: 5, createdAt: at }), row(2, '빌드', { authorId: 5, createdAt: at, authorIsAi: true }), row(3, '빌드', { authorId: 5, createdAt: at, authorIsAi: true, meta: { svcBot: { id: 4, name: '배포 알리미' } } })].map((m) => findRoomMessageHit(m, '빌드'));
  const ids = (authorId, kind) => filterRoomHits(hits, authorId, '', new Date(at), kind).map((h) => h.id);
  assert.deepEqual(ids(5, ''), [1, 2]);
  assert.deepEqual(ids(5, 'ai'), [2, 3]);
  assert.deepEqual(ids(null, ''), [1, 2, 3]);
});

/** 기다림을 시계로만 세는 속도 조절 */
const paced = () => {
  const clock = { t: 0, waits: [] };
  clock.pace = searchPace({ now: () => clock.t, sleep: async (ms, signal) => { signal?.throwIfAborted(); clock.waits.push(ms); clock.t += ms; } });
  return clock;
};

test('이어 찾기는 어느 1분에도 200번을 넘지 않아요(서버는 한 사람을 1분에 600번으로 막고 Mac 과 함께 세요)', async () => {
  const clock = paced(); const at = []; let id = 1e6;
  const room = { api: async () => { at.push(clock.t); clock.t += 30; id -= 60; return { messages: [row(id, '다른 글')], hasMore: true }; } };
  let before = null;
  for (let i = 0; i < 200; i += 1) before = (await findRoomMessageBatch(room, { ...options, before, pace: clock.pace })).before;
  assert.equal(at.length, 600);
  const most = Math.max(...at.map((from) => at.filter((t) => t >= from && t < from + 60e3).length));
  assert.ok(most <= 200, `1분에 ${most}번`);
  assert.ok(at[11] < 1000, '처음 몇 쪽은 기다리지 않아요');
});

test('서버가 잠시 막으면(429) 알려 준 만큼 조용히 기다렸다 같은 자리부터 이어요', async () => {
  const clock = paced(); const calls = []; let blocked = 2;
  const room = { api: async (_m, path) => {
    calls.push([clock.t, path]);
    if (calls.length > 1 && blocked) { blocked -= 1; throw Object.assign(new Error('요청이 너무 많아요.'), { status: 429, code: 'too_fast', ...(blocked ? { retryAfter: 7 } : {}) }); }
    return calls.length === 1 ? { messages: [row(9, '공유')], hasMore: true } : { messages: [row(1, '공유')], hasMore: false };
  } };
  const out = await findRoomMessageBatch(room, { ...options, pace: clock.pace });
  assert.deepEqual(out.hits.map((hit) => hit.id), [9, 1]);
  assert.deepEqual(calls.map(([, path]) => path), ['/api/rooms/5?latest=1&limit=60', ...Array(3).fill('/api/rooms/5?before=9&limit=60')]);
  assert.ok(calls[2][0] - calls[1][0] >= 7000, '알려 준 7초');
  assert.ok(calls[3][0] - calls[2][0] >= 10_000, '모르면(옛 서버) 넉넉히');
  // 기다리는 동안 닫으면 그만둬요
  const stop = new AbortController(); let asked = 0;
  const shut = searchPace({ now: () => 0, sleep: async (_ms, signal) => { stop.abort(); signal.throwIfAborted(); } });
  await assert.rejects(findRoomMessageBatch({ api: async () => { asked += 1; throw Object.assign(new Error('x'), { status: 429 }); } }, { ...options, signal: stop.signal, pace: shut }), { name: 'AbortError' });
  assert.equal(asked, 1);
});

test('화면이 가려져 있으면 이어 찾지 않고, 다시 보이면 이어요', async () => {
  const heard = new Set(); const doc = { hidden: true, addEventListener: (_k, fn) => heard.add(fn), removeEventListener: (_k, fn) => heard.delete(fn) };
  let asked = 0; const room = { api: async () => { asked += 1; return { messages: [row(1, '공유')], hasMore: false }; } };
  const pace = searchPace({ now: () => 0, sleep: async () => {}, page: () => doc });
  const run = findRoomMessageBatch(room, { ...options, pace });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(asked, 0);
  doc.hidden = false; for (const fn of [...heard]) fn();
  assert.equal((await run).hits.length, 1);
  assert.equal(heard.size, 0);
});
