// P4 묶음 D(2026-12-14): 알림 거르기·북마크 바로 가기, 찾기 거르기 칩, 봇 기억·메모 다듬기.
// Mac 과 같은 규칙인지(AlertsBell·AlertsList·SearchPalette·searchFilters)를 소스와 함수로 확인해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { filterRoomHits, findRoomMessageBatch, findRoomMessageHit, kindMatch } from '../src/ui/roomSearch.js';
import { ko } from './support/dict.mjs';
import { splitLocked } from '../../app/src/lib/memoRows.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const root = fileURLToPath(new URL('..', import.meta.url));

test('알림 화면: 거르기 칩(모두/안 읽은 것만)과 모두 읽음은 Mac 알림 판과 같은 글, 안 읽은 것만이면 새 점이 있는 줄만', () => {
  const src = read('src/ui/Activity.jsx');
  assert.match(src, /<SlideGroup className="chat-chips activity-chips" role="group" aria-label=\{t\('alerts\.bell\.filter'\)\}/);
  for (const k of ['alerts.bell.all', 'alerts.bell.unreadOnly', 'nav.sort.readAll']) assert.ok(src.includes(`t('${k}')`), k);
  // 안 읽은 것만: 읽은 내 차례(판정·질문·승인·보기 요청)는 빠지고 새 점이 있는 줄만(AlertsList unreadOnly). 서비스 봇 확인도 같은 승인 줄로 나와요(D-41)
  assert.match(src, /const approvalRows = pick\(approvals\.list, approvalRow\);/);
  assert.doesNotMatch(src, /svcBot|askSheetTitle/);
  assert.match(src, /const turnDecisions = pick\(decisions\);/);
  assert.match(src, /const keyAsks = pick\(c\.asks \|\| \[\], viewAskRow\);/);
  assert.match(src, /\{t\('nav\.sort\.noUnread'\)\}/, '안 읽은 것만으로 걸러 비면 "처리할 일이 없어요"라고 하지 않음');
});

test('북마크 목록은 머리 ⋯ 에서(U-107): 알림 화면에는 북마크 바로 가기를 두지 않아요', () => {
  assert.doesNotMatch(read('src/ui/Activity.jsx'), /icon="Bookmark"/);
  assert.match(read('src/ui/ListRoot.jsx'), /icon: 'Bookmark', label: 'chat\.bookmarks\.title', run: \(\) => c\.go\('bookmarks'\)/);
});

test('방 안 찾기 종류 칩(Mac searchIndex filterMatch 와 같은 기준): 질문 · 판정(요청 포함) · 첨부 · 봇 답', () => {
  const hit = (m) => findRoomMessageHit({ id: 1, body: '배포 확인', authorName: '이동료', createdAt: new Date().toISOString(), ...m }, '배포');
  assert.equal(kindMatch(hit({ kind: 'question' }), 'question'), true);
  assert.equal(kindMatch(hit({ kind: 'chat' }), 'question'), false);
  assert.equal(kindMatch(hit({ kind: 'decision_request' }), 'decision'), true);
  assert.equal(kindMatch(hit({ kind: 'decision' }), 'decision'), true);
  assert.equal(kindMatch(hit({ meta: { files: [{ name: 'a.png' }] } }), 'file'), true);
  assert.equal(kindMatch(hit({}), 'file'), false);
  assert.equal(kindMatch(hit({ authorIsAi: true }), 'ai'), true);
  assert.equal(kindMatch(hit({}), ''), true);
  const hits = [hit({ kind: 'question' }), { ...hit({ authorIsAi: true }), id: 2 }];
  assert.deepEqual(filterRoomHits(hits, null, '', new Date(), 'ai').map((h) => h.id), [2]);
});

test('방 안 찾기: 검색어 없이 칩만 골라도 찾고(Mac 과 같음), 치는 중인 낱자 하나로는 찾지 않음', async () => {
  const room = { api: async () => ({ me: { userId: 1 }, messages: [{ id: 3, body: '첫 글', kind: 'question', authorName: 'a' }, { id: 4, body: '둘째 글', authorName: 'b' }], hasMore: false }) };
  const none = await findRoomMessageBatch(room, { roomId: 1, query: '' });
  assert.deepEqual(none.hits, [], '칩도 검색어도 없으면 찾지 않음');
  const all = await findRoomMessageBatch(room, { roomId: 1, query: '', filtered: true });
  assert.deepEqual(all.hits.map((h) => [h.id, h.snippet]), [[4, '둘째 글'], [3, '첫 글']]);
  assert.deepEqual(filterRoomHits(all.hits, null, '', new Date(), 'question').map((h) => h.id), [3]);
  const { contentQuery } = await import('../../app/electron/choseong.mjs');
  assert.deepEqual(['밥', ' a ', 'ㅂ', 'ㅏ', '', 'ㅂㅁ'].map(contentQuery), ['밥', 'a', '', '', '', 'ㅂㅁ']);
  const src = read('src/ui/RoomMessageSearch.jsx');
  assert.match(src, /SEARCH_PERIODS\.map\(/, '오늘 · 최근 7일 · 최근 30일(Mac 과 같은 셋)');
  assert.match(src, /SEARCH_KINDS\.map\(/);
});

test('홈 찾기 거르기: Mac 이 준 결과를 보낸 사람 · 기간 · 봇 답으로 걸러요, 고르면 채널 줄은 숨김(Mac 과 같음), 할 수 있는 일 묶음은 없음(B9)', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { filterHomeHits } = await server.ssrLoadModule('/src/ui/Search.jsx');
    const now = new Date('2026-12-14T12:00:00');
    const hits = [
      { id: 1, authorId: 7, createdAt: '2026-12-14T09:00:00', authorIsAi: false },
      { id: 2, authorId: 8, createdAt: '2026-12-01T09:00:00', authorIsAi: true },
      { id: 3, authorId: 7, createdAt: '2026-12-10T09:00:00', authorIsAi: true },
    ];
    assert.deepEqual(filterHomeHits(hits, { authorId: 7 }, now).map((h) => h.id), [1, 3]);
    assert.deepEqual(filterHomeHits(hits, { period: 'today' }, now).map((h) => h.id), [1]);
    assert.deepEqual(filterHomeHits(hits, { period: 'week' }, now).map((h) => h.id), [1, 3]);
    assert.deepEqual(filterHomeHits(hits, { kind: 'ai' }, now).map((h) => h.id), [2, 3]);
    // 서비스 봇 글은 봇 이름으로 보여서 주인만 고르면 빠지고, 봇 답까지 고르면 나와요
    const bot = { id: 4, authorId: 7, createdAt: '2026-12-14T10:00:00', authorIsAi: true, svcName: '배포 알리미' };
    assert.deepEqual(filterHomeHits([...hits, bot], { authorId: 7 }, now).map((h) => h.id), [1, 3]);
    assert.deepEqual(filterHomeHits([...hits, bot], { authorId: 7, kind: 'ai' }, now).map((h) => h.id), [3, 4]);
  } finally { await server.close(); }
  const src = read('src/ui/Search.jsx');
  assert.match(src, /\{query && rows\.length && !filtered \? \(/);
  assert.doesNotMatch(src, /nav\.search\.actions|acts\.map/, '찾기와 관계없는 할 수 있는 일 묶음은 뺐어요(B9)');
  // 메시지는 처음 5개, [모두 보기]로 Mac 이 준 결과 전부
  assert.match(src, /t\('mobile\.search\.showAll', \{ n: hits\.length \}\)/);
  assert.equal(ko('mobile.search.showAll', { n: 12 }), '메시지 12개 모두 보기');
});

test('홈 찾기 거르기: Mac ⌘K 와 같은 종류 4개, 고른 칩은 Mac 에 보내 걸러 받고, 고른 칩이 남아 있으면 찾는 말 없이도 찾음', () => {
  const src = read('src/ui/Search.jsx');
  assert.match(src, /const HOME_KINDS = SEARCH_KINDS;/);
  assert.match(src, /remote\.ask\.find\(query, spaceId, filter\)/);
  assert.match(src, /const on = \(!!query \|\| !!filter\) && online && typeof remote\.ask\?\.find === 'function'/);
  assert.match(src, /filterPayload\(\{ person: authorId \? \{ id: authorId, name: senderNames\.get\(authorId\) \|\| '' \} : null, period, kind \}\)/);
  assert.match(src, /const showFilters = state === 'on' && \(!!query \|\| filtered\);/, '칩은 글을 친 뒤에(B9)');
  assert.match(src, /if \(!hits\.length\) return null;/, '찾는 말이 없어도 칩으로 찾은 결과를 보임');
  assert.match(src, /const idle = !query && !filtered;[^]*\{idle \? <RecentSearches /, '칩을 고르면 최근 검색은 숨김');
  const bridge = read('src/bridge/remote.js');
  assert.match(bridge, /find: \(query, spaceId = null, filter = null\) => this\.request\('ask\.find', \{ query, spaceId, \.\.\.\(filter \? \{ filter \} : \{\}\) \}\)/);
});

test('봇 기억: 못 불러오면 가운데 [다시 시도], 목록 줄은 채널·다이렉트 메시지 아이콘', () => {
  const src = read('src/ui/BotMemory.jsx');
  assert.match(src, /state\.error \? <ErrorState error=\{state\.error\} onRetry=/, '못 불러오면 가운데 한 줄 + [다시 시도]');
  assert.doesNotMatch(src, /t\('common\.retry'\)/);
  assert.match(src, /icon=\{place\?\.dm \? 'Dm' : 'Channels'\}/);
});

test('내 메모: 시트에 [복사], 내 메모 화면은 메모를 모두 보여요(D3)', () => {
  const src = read('src/ui/HomeMemo.jsx');
  assert.match(src, /<SheetAction icon="Copy"/);
  // 열 수 있는 메모는 모두 줄로, 열 수 없는 메모는 끝의 한 줄을 펴면 모두. 어느 쪽에서도 빠지는 메모가 없어요
  assert.match(src, /const memos = list \|\| \[\];\n  const \{ open, locked \} = splitLocked\(memos\);/);
  assert.match(src, /\{open\.map\(\(m\) => <MemoRow /);
  assert.match(src, /\{showLocked \? locked\.map\(\(m\) => <MemoRow /);
  const all = [{ id: 1 }, { id: 2, locked: true }, { id: 3, pinned: true }, { id: 4, locked: true, pinned: true }];
  const { open, locked } = splitLocked(all);
  assert.deepEqual([open.map((m) => m.id), locked.map((m) => m.id)], [[1, 3], [2, 4]]);
  assert.doesNotMatch(src, /SHOWN|home\.memo\.viewAll/);
});
