// 홈 대시보드의 "서비스 봇" 카드: 맨 위 내 확인 필요를 모으는 규칙(src/lib/serviceBots.js homeSvcItems)과 그 아래 묶음(homeSvcGroups, test/homeSvcGroups.test.mjs),
// [시키기]·[넘기기]가 봇 홈 탭과 같은 함수·같은 봉한 본문(core/serviceBotInbox.mjs chatAskBody)으로 가는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOME_SVC_KINDS, HOME_SVC_MAX, homeSvcItems, homeSvcLine } from '../src/lib/serviceBots.js';
import { suggestionAsk } from '../core/serviceBotAuto.mjs';
import { chatAskBody, openInbox } from '../core/serviceBotInbox.mjs';
import { generateKeyPair } from '../core/e2ee.mjs';

const NOW = Date.parse('2026-12-03T09:00:00Z');
const iso = (minAgo) => new Date(NOW - minAgo * 60e3).toISOString();
const BOTS = [{ id: 1, name: 'CI 지킴이' }, { id: 2, name: '메일 비서' }];
const look = (id, botId, minAgo, suggestions, marks = {}) => ({ id, botId, kind: 'lookaround', state: 'done', endedAt: iso(minAgo), marks, summary: { look: { suggestions } } });

test('새 서비스 봇의 둘러보기는 템플릿 선택과 관계없이 처음부터 켜져 있다', () => {
  const dialog = readFileSync(new URL('../src/components/ServiceBotDialogs.jsx', import.meta.url), 'utf8');
  assert.match(dialog, /kind: 'lookaround', origin: 'self', schedule: lookAroundSchedule/);
  assert.match(dialog, /kind: t\.kind, origin: 'template'/);
});
const BASE = {
  enabled: true, bots: BOTS, now: NOW,
  asks: [{ id: 'a1', botId: 1, kind: 'svcRun', roomId: 10, createdAt: iso(5) }, { id: 'a2', botId: 2, tool: 'Bash', roomId: null, where: '봇 대화', createdAt: iso(1) }],
  extAsks: [{ id: 7, botId: 1, state: 'pending', createdAt: iso(30) }, { id: 8, botId: 1, state: 'done', createdAt: iso(2) }],
  inbox: { 1: [{ id: 'i1', state: 'expired', kind: 'schedule', roomId: 11, createdAt: iso(60) }, { id: 'i2', state: 'queued', createdAt: iso(1) }] },
  runs: { 2: [look(40, 2, 10, [{ title: 'PR #12 리뷰 답하기', body: '리뷰어가 기다려요' }, { title: '넘긴 것', body: '' }], { s1: 'dismissed' }), { id: 41, botId: 2, kind: 'chat', state: 'running' }] },
};

test('꼭 답해야 할 것만: 승인·PC 작업 확인 → 외부 요청(기다리는 것) → 실행하지 못한 요청 → 둘러보기 제안, 같은 종류는 최근 것부터', () => {
  const { items, total } = homeSvcItems(BASE);
  assert.deepEqual(items.map((x) => x.key), ['ask:a2', 'ask:a1', 'ext:7', 'missed:i1', 'sug:40:0']);
  assert.equal(total, 5);
  assert.deepEqual(items.map((x) => x.botName), ['메일 비서', 'CI 지킴이', 'CI 지킴이', 'CI 지킴이', '메일 비서'], '줄마다 봇 이름');
  // 진행 중인 실행·끝난 외부 요청·기다리는 요청·넘긴 제안은 넣지 않아요
  assert.ok(!items.some((x) => ['ext:8', 'missed:i2', 'sug:40:1'].includes(x.key)));
});

test('기능을 끈 계정·봇이 없는 계정은 늘 비어 있어요(홈에 서비스 봇 카드가 없음)', () => {
  const none = { items: [], total: 0, counts: { ask: 0, ext: 0, suggest: 0, missed: 0 }, kind: 'all' };
  assert.deepEqual(homeSvcItems({ ...BASE, enabled: false }), none);
  assert.deepEqual(homeSvcItems({ ...BASE, bots: [] }), none);
  assert.deepEqual(homeSvcItems({ ...BASE, bots: null }), none);
  assert.deepEqual(homeSvcItems(), none);
  // 지운 봇의 확인 필요는 넣지 않아요
  assert.deepEqual(homeSvcItems({ ...BASE, bots: [{ id: 9, name: '다른 봇' }] }), none);
});

test('종류 거르기: 전체·승인(PC 작업 확인 포함)·외부 요청·제안·실패, 센 수는 늘 모든 종류, 없는 종류를 고르면 전체로', () => {
  assert.deepEqual(HOME_SVC_KINDS.map((k) => k.label), ['전체', '승인', '외부 요청', '제안', '실패']);
  const all = homeSvcItems(BASE);
  assert.deepEqual(all.counts, { ask: 2, ext: 1, suggest: 1, missed: 1 });
  assert.equal(all.kind, 'all');
  const ask = homeSvcItems({ ...BASE, kind: 'ask' });
  assert.deepEqual(ask.items.map((x) => x.key), ['ask:a2', 'ask:a1']);
  assert.equal(ask.kind, 'ask');
  assert.equal(ask.total, 5, '머리의 수는 모든 종류');
  assert.deepEqual(homeSvcItems({ ...BASE, kind: 'suggest' }).items.map((x) => x.key), ['sug:40:0']);
  assert.deepEqual(homeSvcItems({ ...BASE, kind: 'missed' }).items.map((x) => x.key), ['missed:i1']);
  const gone = homeSvcItems({ ...BASE, extAsks: [], kind: 'ext' });
  assert.equal(gone.kind, 'all', '고른 종류가 다 끝나면 전체로(빈 칸에 머물지 않게)');
  assert.equal(gone.items.length, 4);
});

test('줄 수: 기본 5개(폰), Mac 카드는 20개까지 넘겨 받고 total 은 모두 센 수', () => {
  assert.equal(HOME_SVC_MAX, 5);
  const many = { ...BASE, asks: Array.from({ length: 23 }, (_, i) => ({ id: `x${i}`, botId: 1, createdAt: iso(i) })) };
  assert.equal(homeSvcItems(many).items.length, 5);
  assert.equal(homeSvcItems({ ...many, max: 20 }).items.length, 20);
  assert.equal(homeSvcItems(many).total, 26); // 승인 23 + 외부 요청 1 + 못 한 요청 1 + 제안 1
});

test('모두 보기에는 선택한 종류의 모든 항목이 보이고 마지막 항목이 끝나도 다른 종류로 바뀌지 않아요', () => {
  const asks = Array.from({ length: 23 }, (_, i) => ({ id: `x${i}`, botId: 1, createdAt: iso(i) }));
  const full = homeSvcItems({ ...BASE, asks, kind: 'ask', max: Infinity, keepKind: true });
  assert.equal(full.items.length, 23);
  assert.ok(full.items.every((x) => x.kind === 'ask'));
  const empty = homeSvcItems({ ...BASE, asks: [], kind: 'ask', max: Infinity, keepKind: true });
  assert.equal(empty.kind, 'ask');
  assert.deepEqual(empty.items, []);
});

test('워크스페이스: 결과 채널이 지금 워크스페이스에 없는 항목은 빼고, 채널 없는 항목(봇 대화·외부 요청·제안)은 늘 보여요', () => {
  const { items } = homeSvcItems({ ...BASE, roomOk: (id) => id === 99 });
  assert.deepEqual(items.map((x) => x.key), ['ask:a2', 'ext:7', 'sug:40:0']);
});

test('줄 글: 무엇 / 봇 이름 · 어디서 · 언제', () => {
  const { items } = homeSvcItems(BASE);
  const title = (id) => ({ 10: '배포 준비', 11: '인프라' })[id] || '';
  assert.deepEqual(homeSvcLine(items[1], title, NOW), { title: 'Mac 작업 확인', sub: 'CI 지킴이 · 배포 준비 · 5분 전' });
  assert.equal(homeSvcLine(items[0], title, NOW).title, '명령 실행 승인');
  assert.deepEqual(homeSvcLine(items[3], title, NOW), { title: '주인 Mac이 꺼져 있어 실행하지 못했어요', sub: 'CI 지킴이 · 인프라 · 1시간 전' });
  assert.deepEqual(homeSvcLine(items[4], title, NOW), { title: 'PR #12 리뷰 답하기', sub: '메일 비서 · 둘러보기 제안 · 10분 전' });
});

test('[시키기]·[넘기기]: 봇 홈 탭과 홈 카드가 같은 함수(actSuggestion)로, 보내는 글은 suggestionAsk 하나, 봉한 본문은 Mac·폰이 같은 chatAskBody', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const auto = read('../src/components/ServiceBotAuto.jsx');
  assert.match(auto, /export async function actSuggestion\(botId, s, action, svc\) \{\n\s+if \(action === 'asked'\) await window\.room\.svcBotAsk\(botId, suggestionAsk\(s\)\);/);
  assert.equal((auto.match(/svcBotAsk\(/g) || []).length, 1, '보내는 곳은 actSuggestion 한 곳');
  assert.match(auto, /await actSuggestion\(bot\.id, s, 'dismissed', svc\)/);
  assert.match(auto, /await actSuggestion\(bot\.id, s, 'asked', svc\)/);
  const home = read('../src/components/HomeSvc.jsx');
  assert.match(home, /await actSuggestion\(it\.botId, it\.sug, action, svc\)/);
  assert.doesNotMatch(home, /svcBotAsk|\/marks/, '홈 카드는 따로 보내지 않음');
  const ipc = read('../electron/serviceBots/ipc.mjs');
  assert.match(ipc, /chatAskBody\(me\(\), id, \{ text, roomId: room, origin \}, newRemoteId\(\)\)/);
  const phone = read('../../mobile/src/bridge/session.js');
  assert.match(phone, /chatAskBody\(me, id, \{ text: ask\?\.text, origin: ask\?\.origin, roomId \}\)/);
  assert.match(read('../../mobile/src/ui/serviceBots.js'), /if \(action === 'asked'\) await this\.room\.svcAsk\(botId, suggestionAsk\(s\)\);/);
  // App: 기능을 켠 계정만 카드를 넘기고, 워크스페이스 거르기는 지금 워크스페이스의 방으로
  const app = read('../src/App.jsx');
  assert.match(app, /svc=\{svc\.enabled \? <HomeSvc svc=\{svc\} kind=\{prefs\.homeSvcKind \|\| 'all'\} onKind=\{\(v\) => savePrefs\(\{ homeSvcKind: v \}\)\} roomTitle=\{svcRoomTitle\} roomOk=\{svcRoomOk\}/);
});

test('suggestionAsk 글과 chatAskBody 봉함: 주인 열쇠로만 풀리고, 빈 글·너무 긴 글은 받지 않아요', () => {
  const ask = suggestionAsk({ title: 'PR #12 리뷰 답하기', body: '리뷰어가 기다려요' });
  assert.deepEqual(ask, { text: '둘러보기에서 남긴 제안대로 해 주세요.\n\n제안: PR #12 리뷰 답하기\n리뷰어가 기다려요', origin: 'look' });
  const kp = generateKeyPair();
  const me = { userId: 3, publicKey: kp.publicKey, privateKey: kp.privateKey };
  const body = chatAskBody(me, 7, ask, 'AAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(body.kind, 'chat');
  assert.equal(body.roomId, null);
  assert.equal(Object.hasOwn(body, 'origin'), false);
  assert.equal(body.sealed.split('.').length, 9);
  assert.deepEqual(openInbox(body.sealed, me, { botId: 7, inboxId: 'AAAAAAAAAAAAAAAAAAAAAA' }).value, ask);
  const chat = chatAskBody(me, 7, { text: '회의를 정리해 주세요.' });
  assert.deepEqual(openInbox(chat.sealed, me, { botId: 7, inboxId: chat.inboxId }).value, { text: '회의를 정리해 주세요.' });
  assert.match(chatAskBody(me, 7, ask).inboxId, /^[A-Za-z0-9_-]{22}$/);
  assert.throws(() => chatAskBody(me, 7, { text: '  ' }), { code: 'bad_request' });
  assert.throws(() => chatAskBody(me, 7, { text: 'x'.repeat(4001) }), { code: 'bad_request' });
});

test('줄의 단추 칸: 모든 종류가 [⋯ 자리] [둘째] [첫째] 같은 칸이고 제목 줄에 맞춰 위에 붙어요, 종류 거르기는 이 Mac 의 개인 설정에', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const home = read('../src/components/HomeSvc.jsx');
  assert.match(home, /<span className="hsvc-more">\{more\}<\/span>\n\s+<span className="hsvc-second">\{second\}<\/span>\n\s+<span className="hsvc-first">\{first\}<\/span>/);
  assert.doesNotMatch(home, /<ExtAskRow/, '외부 요청도 같은 줄 부품으로');
  const css = read('../src/homeBoard.css');
  assert.match(css, /\.hsvc-row \{ display: flex; align-items: flex-start;/);
  assert.match(css, /\.hsvc-acts \{ flex: none; display: flex; gap: 8px; align-items: center; \}/, '단추 칸은 오른쪽 끝에 붙여 나란히');
  assert.match(css, /\.hsvc-acts \.btn \{ white-space: nowrap; \}/);
  const app = read('../src/App.jsx');
  assert.match(app, /kind=\{prefs\.homeSvcKind \|\| 'all'\} onKind=\{\(v\) => savePrefs\(\{ homeSvcKind: v \}\)\}/);
  assert.match(read('../electron/ipcGuard.mjs'), /if \(\['all', 'ask', 'ext', 'suggest', 'missed'\]\.includes\(patch\.homeSvcKind\)\) out\.homeSvcKind = patch\.homeSvcKind;/);
  assert.match(read('../electron/main.mjs'), /'dmGroupSel', 'homeSvcKind', 'theme'/);
});
