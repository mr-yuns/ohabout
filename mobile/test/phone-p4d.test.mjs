// P4 묶음 D(2026-12-14): 알림 거르기·북마크 바로 가기, 찾기 거르기 칩, 서비스 봇 설정 한 화면, 봇 기억·메모 다듬기.
// Mac 과 같은 규칙인지(AlertsBell·AlertsList·SearchPalette·searchFilters·ServiceBotSettingsHub)를 소스와 함수로 확인해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { filterRoomHits, findRoomMessageBatch, findRoomMessageHit, kindMatch } from '../src/ui/roomSearch.js';
import { ko } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const root = fileURLToPath(new URL('..', import.meta.url));

test('알림 화면: 거르기 시트(보기 · 모두/안 읽은 것만 · 모두 읽음)는 Mac 알림 판과 같은 글, 안 읽은 것만이면 새 점이 있는 줄만', () => {
  const src = read('src/ui/Activity.jsx');
  assert.match(src, /<IconButton icon="Sort" label=\{t\('alerts\.bell\.filter'\)\}/);
  assert.match(src, /<p className="sheet-label">\{t\('alerts\.bell\.view'\)\}<\/p>/);
  for (const k of ['alerts.bell.all', 'alerts.bell.unreadOnly', 'nav.sort.readAll']) assert.ok(src.includes(`t('${k}')`), k);
  // 안 읽은 것만: 서비스 봇 확인(새 점) · 새 답글 스레드 · 에이전트 새 답변만 남고, 판정·질문·Mac AI 승인·열쇠 확인 요청은 숨김(AlertsList unreadOnly)
  assert.match(src, /const approvalRows = unreadOnly \? approvals\.list\.filter\(\(a\) => a\.svcBot\) : approvals\.list;/);
  assert.match(src, /const turnDecisions = unreadOnly \? \[\] : decisions;/);
  assert.match(src, /const keyAsks = unreadOnly \? \[\] : c\.asks;/);
  // 거른 채로 있으면 제목 아래 한 줄로 알리고 [모두]로 바로 풀어요
  assert.match(src, /unreadOnly \? <p className="activity-filter-note">/);
});

test('알림 화면 맨 위 북마크 바로 가기(Mac 알림 목록과 같은 자리): 수는 이 폰의 북마크 수, 누르면 북마크 화면', () => {
  const src = read('src/ui/Activity.jsx');
  assert.match(src, /<NavRow icon="Bookmark" tone="t4" title=\{t\('chat\.bookmarks\.title'\)\}.*onClick=\{\(\) => c\.go\('bookmarks'\)\} \/>/);
  assert.match(src, /c\.room\.bookmarks\?\.refs\?\.\(\)\.length/);
  assert.ok(src.indexOf('activity-jump') < src.indexOf('approvalRows.length ?'), '맨 위');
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

test('방 안 찾기: 검색어 없이 칩만 골라도 찾고(Mac 과 같음), 검색어는 두 글자부터', async () => {
  const room = { api: async () => ({ me: { userId: 1 }, messages: [{ id: 3, body: '첫 글', kind: 'question', authorName: 'a' }, { id: 4, body: '둘째 글', authorName: 'b' }], hasMore: false }) };
  const none = await findRoomMessageBatch(room, { roomId: 1, query: '' });
  assert.deepEqual(none.hits, [], '칩도 검색어도 없으면 찾지 않음');
  const all = await findRoomMessageBatch(room, { roomId: 1, query: '', filtered: true });
  assert.deepEqual(all.hits.map((h) => [h.id, h.snippet]), [[4, '둘째 글'], [3, '첫 글']]);
  assert.deepEqual(filterRoomHits(all.hits, null, '', new Date(), 'question').map((h) => h.id), [3]);
  const src = read('src/ui/RoomMessageSearch.jsx');
  assert.match(src, /const usable = \(q\) => \(String\(q \|\| ''\)\.trim\(\)\.length >= 2 \? q : ''\);/);
  assert.match(src, /SEARCH_PERIODS\.map\(/, '오늘 · 최근 7일 · 최근 30일(Mac 과 같은 셋)');
  assert.match(src, /SEARCH_KINDS\.map\(/);
});

test('홈 찾기 거르기: Mac 이 준 결과를 보낸 사람 · 기간 · 봇 답으로 걸러요, 고르면 채널 줄·할 수 있는 일은 숨김(Mac 과 같음)', async () => {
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
  } finally { await server.close(); }
  const src = read('src/ui/Search.jsx');
  assert.match(src, /\{query && rows\.length && !filtered \? \(/);
  assert.match(src, /\{query && !filtered \? \(/);
  // 메시지는 처음 5개, [모두 보기]로 Mac 이 준 결과 전부
  assert.match(src, /t\('mobile\.search\.showAll', \{ n: hits\.length \}\)/);
  assert.equal(ko('mobile.search.showAll', { n: 12 }), '메시지 12개 모두 보기');
});

test('홈 찾기 거르기: Mac ⌘K 와 같은 종류 4개, 고른 칩은 Mac 에 보내 걸러 받고, 찾는 말 없이 칩만 골라도 찾음', () => {
  const src = read('src/ui/Search.jsx');
  assert.match(src, /const HOME_KINDS = SEARCH_KINDS;/);
  assert.match(src, /remote\.ask\.find\(query, spaceId, filter\)/);
  assert.match(src, /if \(\(!query && !filter\) \|\| !online/);
  assert.match(src, /filterPayload\(\{ person: authorId \? \{ id: authorId, name: senderNames\.get\(authorId\) \|\| '' \} : null, period, kind \}\)/);
  assert.match(src, /const showFilters = state === 'on';/);
  assert.match(src, /if \(!hits\.length\) return null;/, '찾는 말이 없어도 칩으로 찾은 결과를 보임');
  assert.match(src, /\{!query && !filtered && recent\.length \? \(/, '칩을 고르면 최근 검색은 숨김');
  const bridge = read('src/bridge/remote.js');
  assert.match(bridge, /find: \(query, spaceId = null, filter = null\) => this\.request\('ask\.find', \{ query, spaceId, \.\.\.\(filter \? \{ filter \} : \{\}\) \}\)/);
});

test('서비스 봇 설정 한 화면: 누가 부를 수 있나(넓히는 고르기는 한 번 더 묻기) · 기록(보기만) · 둔 곳은 연결 묶음', () => {
  const src = read('src/ui/ServiceBotsSettings.jsx');
  assert.match(src, /if \(id === 'room'\) setWiden\(true\);/);
  assert.match(src, /room\.api\('PATCH', `\/api\/svc-bots\/\$\{bot\.id\}`, \{ whoCanAsk, \.\.\.\(askList \? \{ askList \} : \{\}\) \}\)/);
  assert.match(src, /room\.api\('GET', `\/api\/svc-bots\/\$\{bot\.id\}\/audit\?limit=50`\)/);
  assert.ok(src.indexOf("sec('connections'") < src.indexOf("t('bots.st.placeRow')"), '둔 곳은 연결 묶음');
  // 봇 홈: 할 것이 하나도 없으면 Mac 과 같은 한 줄 안내 + [대화 열기], 트리거는 홈에서도 켜고 멈춤
  const svc = read('src/ui/ServiceBots.jsx');
  assert.match(svc, /<p>\{t\('bots\.homeTab\.emptyHint'\)\}<\/p>/);
  assert.match(svc, /triggers\.length \? <TriggerRows /);
});

test('봇 기억: 못 불러오면 [다시 시도], 고치기 칸은 [취소](글 단추) [저장](주 단추), 목록 줄은 채널·다이렉트 메시지 아이콘', () => {
  const src = read('src/ui/BotMemory.jsx');
  assert.match(src, /primary=\{\{ label: t\('common\.retry'\)/);
  assert.match(src, /<button type="button" className="btn text" onClick=\{\(\) => setEditing\(''\)\}>\{t\('common\.cancel'\)\}<\/button>\s*<Busy className="btn primary"/);
  assert.match(src, /icon=\{place\?\.dm \? 'Dm' : 'Channels'\}/);
});

test('내 메모: 시트에 [복사], 다섯 개를 넘으면 Mac 과 같은 [모두 보기 n]', () => {
  const src = read('src/ui/HomeMemo.jsx');
  assert.match(src, /<SheetAction icon="Copy"/);
  assert.match(src, /t\('home\.memo\.viewAll', \{ n: memos\.length \}\)/);
});
