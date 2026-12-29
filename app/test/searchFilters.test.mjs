// ⌘K 거르기 칩(보낸 사람·기간·종류)의 시험: 화면 쪽 순수 함수(src/lib/searchFilters.js)와 이 Mac 색인의 거르기(electron/searchIndex.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SEARCH_KINDS, SEARCH_PERIODS, filterLabel, filterPayload, hasFilter, periodStart } from '../src/lib/searchFilters.js';
import { SearchIndex, filterMatch, searchFilter } from '../electron/searchIndex.mjs';

const DAY = 24 * 60 * 60 * 1000;
const tmp = () => mkdtempSync(join(tmpdir(), 'ohabout-search-filter-'));
function fakeSafeStorage() {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => true, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') };
}

test('칩 목록: 기간은 오늘·최근 7일·최근 30일, 종류는 질문·판정·첨부 있음·AI 답', () => {
  assert.deepEqual(SEARCH_PERIODS.map((p) => p.label), ['오늘', '최근 7일', '최근 30일']);
  // 2026-11 메뉴·창 개편: '판정'만으로는 무엇을 거르는지 알기 어려워 '판정 결과'로
  assert.deepEqual(SEARCH_KINDS.map((k) => k.label), ['질문', '판정 결과', '첨부 있음', '봇 답']);
});

test('기간 시작: 오늘은 이 Mac 시간대의 자정, 최근 7일·30일은 지금에서 그만큼 앞, 고르지 않으면 0', () => {
  const now = new Date(2026, 10, 23, 15, 30, 12);
  assert.equal(periodStart('today', now), new Date(2026, 10, 23, 0, 0, 0, 0).getTime());
  assert.equal(periodStart('week', now), now.getTime() - 7 * DAY);
  assert.equal(periodStart('month', now), now.getTime() - 30 * DAY);
  assert.equal(periodStart('', now), 0);
});

test('보낼 거르기 값과 안내 문구: 고른 칩만 담고, 없으면 보내지 않음', () => {
  const now = new Date(2026, 10, 23, 9, 0, 0);
  const person = { id: 5, name: '이도윤' };
  assert.equal(hasFilter({ person: null, period: '', kind: '' }), false);
  assert.equal(filterPayload({ person: null, period: '', kind: '' }, now), undefined);
  assert.deepEqual(filterPayload({ person, period: 'week', kind: '' }, now), { authorId: 5, authorName: '이도윤', since: now.getTime() - 7 * DAY });
  assert.deepEqual(filterPayload({ person: null, period: '', kind: 'file' }, now), { kind: 'file' });
  assert.equal(filterLabel({ person, period: 'week', kind: '' }), '이도윤 · 최근 7일');
  assert.equal(filterLabel({ person: null, period: 'today', kind: 'ai' }), '오늘 · 봇 답');
});

test('메인 프로세스의 거르기 값 확인: 맞지 않는 값은 버리고, 남는 것이 없으면 null', () => {
  assert.equal(searchFilter(undefined), null);
  assert.equal(searchFilter('from:이도윤'), null);
  assert.equal(searchFilter({ authorId: '5', since: -1, kind: 'bogus' }), null);
  assert.deepEqual(searchFilter({ authorId: 5, authorName: '이도윤', since: 1000, kind: 'question', extra: 1 }), { authorId: 5, authorName: '이도윤', since: 1000, kind: 'question' });
});

// 색인에 넣을 글. 지금 시각에서 며칠 전인지로 시각을 정합니다.
const now = Date.now();
const at = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();
const msg = (id, more) => ({ id, roomId: 1, kind: 'chat', threadId: null, authorId: 6, authorName: '가온', authorIsAi: false, createdAt: at(0), body: `글 ${id} 회의록`, meta: {}, ...more });
const sample = () => [
  msg(1, { authorId: 5, authorName: '이도윤', createdAt: at(10) }), // 열흘 전 이도윤
  msg(2, { kind: 'question', authorId: 5, authorName: '이도윤', createdAt: at(2) }), // 이도윤의 질문
  msg(3, { meta: { files: [{ id: 'f1', name: '근거.csv' }] } }), // 첨부 있음
  msg(4, { authorId: 5, authorName: '이도윤', authorIsAi: true }), // 이도윤님의 AI 답
  msg(5, { kind: 'decision_request', createdAt: at(3), meta: { title: '환불 범위' } }),
  msg(6, { kind: 'decision', parentId: 5, body: '', meta: { title: '환불 범위', note: '10% 까지' } }),
];
const ids = (hits) => hits.map((h) => h.id);

test('보낸 사람을 고르면 그 사람의 서비스 봇 글은 빠지고, 봇 답 칩까지 고르면 나온다', () => {
  const doyun = { authorId: 5, authorName: '이도윤' };
  const said = { ...doyun, createdAt: at(0) };
  assert.deepEqual([said, { ...said, authorIsAi: true }, { ...said, authorIsAi: true, svcName: '배포 알리미' }].map((m) => [filterMatch(m, doyun), filterMatch(m, { ...doyun, kind: 'ai' })]), [[true, false], [true, true], [false, true]]);
  assert.equal(filterMatch({ ...said, authorIsAi: true, svcName: '배포 알리미' }, { since: 1 }), true); // 사람을 고르지 않으면 그대로
});

test('색인 거르기: 칩만 골라도(검색어 없이) 새 글부터 찾고, 검색어와 함께 쓰면 둘 다 맞는 글만', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '기획 방' }]);
  index.put(sample());
  const doyun = { authorId: 5, authorName: '이도윤' };
  // "이도윤 · 최근 7일": 열흘 전 글(1)은 빠지고, 이도윤의 글과 이도윤님의 AI 글
  assert.deepEqual(ids(index.search('', null, 40, null, { ...doyun, since: now - 7 * DAY })), [4, 2]);
  assert.deepEqual(ids(index.search('', null, 40, null, { kind: 'question' })), [2]);
  assert.deepEqual(ids(index.search('', null, 40, null, { kind: 'file' })), [3]);
  assert.deepEqual(ids(index.search('', null, 40, null, { kind: 'ai' })), [4]);
  // 판정: 판정 요청과 그 판정이 함께 걸리면 지금처럼 판정 한 줄만
  assert.deepEqual(ids(index.search('', null, 40, null, { kind: 'decision' })), [6]);
  // 검색어와 함께: 검색어에 맞고 거르기에도 맞는 글만
  assert.deepEqual(ids(index.search('회의록', null, 40, null, doyun)), [4, 2, 1]);
  assert.deepEqual(ids(index.search('회의록', null, 40, null, { ...doyun, since: now - 7 * DAY, kind: 'question' })), [2]);
  // 칩도 검색어도 없으면 지금처럼 찾지 않음
  assert.deepEqual(index.search(''), []);
  // 채널 범위(⌘F)와 함께 씀
  assert.deepEqual(ids(index.search('', null, 40, { roomId: 1, room: true }, { kind: 'file' })), [3]);
  // 화면용 찾기(find)도 같은 결과
  assert.deepEqual(ids(await index.find('', null, 40, null, undefined, { kind: 'question' })), [2]);
  index.close({ wipe: true });
});

test('옛 색인 항목: 글쓴이 번호가 없으면 이름으로 맞추고, 종류·첨부를 모르면 그 칩에서 빠지며, 같은 글을 다시 받으면 채워짐', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '기획 방' }]);
  // 거르기 칩 전의 항목처럼 글쓴이 번호·종류 없이 들어간 글
  index.put([msg(2, { kind: undefined, authorId: undefined, authorName: '이도윤', createdAt: at(2) })]);
  const old = index.entries(1)[0];
  assert.ok(!('kind' in old) && !('authorId' in old));
  assert.deepEqual(ids(index.search('', null, 40, null, { authorId: 5, authorName: '이도윤' })), [2]);
  assert.deepEqual(ids(index.search('', null, 40, null, { authorId: 6, authorName: '가온' })), []);
  assert.deepEqual(ids(index.search('', null, 40, null, { kind: 'question' })), []);
  assert.equal(filterMatch({ authorName: '', createdAt: at(0) }, { authorId: 5, authorName: '' }), false); // 이름도 비면 맞추지 않음
  // 같은 글을 다시 받음(채널을 열거나 지난 글을 다시 받을 때): 종류·글쓴이 번호가 채워져 질문 칩에도 나옴
  index.put([msg(2, { kind: 'question', authorId: 5, authorName: '이도윤', createdAt: at(2) })]);
  assert.deepEqual(ids(index.search('', null, 40, null, { kind: 'question' })), [2]);
  index.close({ wipe: true });
});

test('색인 보관: 종류·글쓴이 번호·첨부 번호는 다시 열어도, 기록을 새로 써도 남음', async () => {
  const dir = tmp();
  const safeStorage = fakeSafeStorage();
  let index = new SearchIndex({ dir, safeStorage, flushMs: 5 });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '기획 방' }]);
  index.put(sample());
  await new Promise((r) => setTimeout(r, 30));
  index.close();
  const check = async () => {
    index = new SearchIndex({ dir, safeStorage });
    await index.open('http://a', 7);
    assert.deepEqual(ids(index.search('', null, 40, null, { kind: 'question', authorId: 5, authorName: '이도윤' })), [2]);
    assert.deepEqual(ids(index.search('', null, 40, null, { kind: 'file' })), [3]);
    assert.deepEqual(index.entries(1).find((m) => m.id === 3).files, ['f1']);
  };
  await check();
  // 기록 끝이 깨지면 지금 상태만 담아 새로 씁니다(#rewrite). 새로 쓴 기록에서도 그대로여야 합니다.
  const scopeDir = index.scope.dir;
  index.close();
  appendFileSync(join(scopeDir, 'index.log'), Buffer.from([0, 0, 0, 9, 1, 2]));
  await check();
  index.close();
  await check();
  index.close({ wipe: true });
});
