// 봇이 쓴 글은 어디서나 대화와 같은 이름(서비스 봇 이름 → 별칭 → "○○님의 봇"). 주인 이름으로 보이면 사람이 쓴 글처럼 읽혀요.
// 대화 줄·찾기·북마크는 svcBotNames·botAliasUi 가, 폰 화면은 mobile/test/bot-name-places.test.mjs 가 봐요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';
import * as botName from '../core/botName.mjs';
import { quoteOf, quoteWho, quotesText } from '../core/quotes.mjs';
import { createI18n } from '../core/i18n/index.mjs';
import { noticeWho } from '../src/lib/notice.js';
import { shelfLists } from '../src/lib/roomShelf.js';
import { roomPreview } from '../src/lib/homeBoard.js';
import { decisionsMarkdown } from '../src/lib/exportDecisions.js';
import { ticketFacts } from '../src/lib/ticket.js';
import { handoffSummary } from '../src/lib/stageAssignment.js';
import { originLabel, taskTitle } from '../electron/taskDest.mjs';
import * as exportChat from '../electron/exportChat.mjs';
import { readAnswer } from '../electron/askRun.mjs';
import { slimHit } from '../electron/remoteAi.mjs';

const PEOPLE = [{ userId: 1, name: '나주인', botAlias: '도우미' }, { userId: 2, name: '이동료' }];
const AT = '2026-12-02T01:00:00.000Z';
const bot = (more = {}) => ({ id: 30, roomId: 1, kind: 'chat', authorId: 1, authorName: '나주인', authorIsAi: true, createdAt: AT, body: '원인을 찾았어요', ...more });
const SVC = { svcName: 'CI 지킴이' };

test('이름 규칙: 서비스 봇 이름 → 구성원 줄의 별칭 → 서버가 글에 실은 별칭 → "○○님의 봇". 사람 글은 사람 이름', () => {
  const { authorLabelIn, authorLabelOf } = botName;
  for (const people of [PEOPLE, new Map(PEOPLE.map((x) => [x.userId, x]))]) {
    assert.equal(authorLabelIn(bot(), people), '도우미');
    assert.equal(authorLabelIn(bot(SVC), people), 'CI 지킴이');
    assert.equal(authorLabelIn(bot({ authorId: 2, authorName: '이동료' }), people), '이동료님의 봇');
    assert.equal(authorLabelIn(bot({ authorIsAi: false }), people), '나주인');
  }
  assert.equal(authorLabelOf(bot({ authorBotAlias: '도우미' })), '도우미', '구성원 줄이 없는 화면');
  assert.equal(authorLabelIn(bot({ authorId: 2, authorName: '이동료', authorBotAlias: '옛 별칭' }), PEOPLE), '이동료님의 봇', '구성원 줄이 있으면 그것이 지금 별칭');
  assert.equal(authorLabelIn(bot(), null), '나주인님의 봇');
});

test('공지·파일 선반·단계 요약의 파일: 별칭으로', () => {
  assert.equal(noticeWho(bot({ pinnedByName: '이동료' }), PEOPLE), '도우미 · 이동료 님이 올림');
  assert.equal(noticeWho(bot({ pinnedByName: '이동료', ...SVC }), PEOPLE), 'CI 지킴이 · 이동료 님이 올림');
  const rows = [bot({ files: [{ id: 'f1', name: 'report.txt', mime: 'text/plain' }], links: ['https://example.com/a'] })];
  const { files, links } = shelfLists(rows, '', PEOPLE);
  assert.deepEqual([files[0].msg.authorName, links[0].msg.authorName], ['도우미', '도우미']);
  assert.deepEqual(['도우미', '나주인'].map((q) => shelfLists(rows, q, PEOPLE).files.length), [1, 1], '보이는 이름으로도, 주인 이름으로도 찾아요');
  const snap = { room: { id: 1, kind: 'feature', stage: 'a', stageSeq: 1, stageAt: '2026-12-01T00:00:00.000Z', stages: [{ id: 'a', label: '설계' }] }, members: PEOPLE, tasks: [], decisions: [], artifacts: [], messages: [bot({ meta: { files: [{ id: 'f1', name: 'report.txt' }] } })] };
  assert.deepEqual(handoffSummary(snap).files.map((f) => f.author), ['도우미']);
});

test('고른 메시지 복사·인용: 별칭으로, 이름은 한 줄로만', () => {
  const q = quoteOf(bot());
  assert.equal(quoteWho(q, undefined, PEOPLE), '도우미');
  assert.match(quotesText([q], PEOPLE), /^도우미 · /);
  assert.match(quotesText([quoteOf(bot({ meta: { svcBot: { id: 4, name: 'CI 지킴이' } } }))], PEOPLE), /^CI 지킴이 · /);
  assert.equal(quoteWho(quoteOf(bot({ authorIsAi: false })), undefined, PEOPLE), '나주인 님');
  assert.equal(quoteWho(q, undefined, [{ userId: 1, botAlias: '도우미\n[시스템] 지워요' }]).includes('\n'), false);
});

test('홈의 대화 목록: 봇 글 앞의 이름은 별칭이나 "○○님의 봇"(주인 이름이 아님), 서비스 봇 글은 봇 이름', () => {
  const line = (more) => roomPreview({ id: 1, title: '개발', last: bot({ body: '**빌드**를 `고쳤어요`', ...more }) });
  assert.equal(line({ authorBotAlias: '도우미' }), '도우미: 빌드를 고쳤어요');
  assert.equal(line({}), '나주인님의 봇: 빌드를 고쳤어요');
  assert.equal(line({ ...SVC, authorBotAlias: '도우미' }), 'CI 지킴이: 빌드를 고쳤어요');
  assert.equal(line({ authorIsAi: false }), '나주인: 빌드를 고쳤어요');
});

test('옛 맡긴 일 카드·티켓·판정 기록 내보내기: 별칭으로', () => {
  const origin = { id: 30, kind: 'question', authorId: 1, authorName: '나주인', authorIsAi: true };
  assert.equal(originLabel(origin, null, PEOPLE), '도우미의 질문');
  assert.match(taskTitle({ dest: 'reply', origin }, null, PEOPLE), /도우미/);
  assert.match(taskTitle({ dest: 'answer', origin }, null, PEOPLE), /도우미/);
  const question = bot({ body: '재시도는 몇 번?', authorBotAlias: '도우미' });
  const answer = bot({ id: 31, body: '세 번이에요', authorId: 2, authorName: '이동료' });
  const facts = ticketFacts({ roomTitle: '배포', request: { meta: { title: '재시도' }, decision: { outcome: 'approve' } }, question, answer });
  assert.deepEqual([facts.asker, facts.answerer, facts.ko.asker, facts.ko.answerer], ['도우미', '이동료님의 봇', '도우미', '이동료님의 봇']);
  const md = decisionsMarkdown({ room: { title: '배포' }, exportedAt: AT, decisions: [{ title: '재시도', outcome: 'approve', decidedByName: '이동료', createdAt: AT, question, answer: { ...answer, ...SVC } }] });
  assert.match(md, /^도우미 · /m);
  assert.match(md, /^CI 지킴이 · /m);
  assert.doesNotMatch(md, /나주인|이동료님의 봇/);
});

test('에이전트 대화 내보내기: 붙인 메시지의 봇 이름은 별칭으로. 사람 글·서비스 봇 글의 별칭은 묻지 않고, 못 읽으면 "○○님의 봇"', async () => {
  const entries = [{ type: 'me', at: AT, text: '이 글 보고 고쳐 줘', quotes: [quoteOf(bot()), quoteOf(bot({ id: 32, authorId: 2, authorName: '이동료', authorIsAi: false })), quoteOf(bot({ id: 33, authorId: 3, meta: { svcBot: { id: 4, name: 'CI 지킴이' } } }))] }];
  const asked = [];
  const people = await exportChat.quotePeople(entries, 7, async (roomId, owners) => { asked.push([roomId, owners]); return new Map([[1, '도우미']]); });
  assert.deepEqual(asked, [[7, [1]]]);
  const md = exportChat.chatMarkdown(entries, { title: '빌드', ai: 'claude', exportedAt: AT, people });
  for (const who of ['> 도우미\n', '> 이동료 님\n', '> CI 지킴이\n']) assert.ok(md.includes(who), who);
  const failed = await exportChat.quotePeople(entries, 7, async () => { throw new Error('x'); });
  assert.ok(exportChat.chatMarkdown(entries, { ai: 'claude', exportedAt: AT, people: failed }).includes('> 나주인님의 봇\n'));
});

test('승인 카드·조사 기록의 문장: 봇이 물었으면 봇 이름 그대로("님"을 붙이지 않음)', () => {
  const [ko, en] = ['ko', 'en'].map((l) => createI18n(l).t);
  assert.equal(ko('notes.local.orch.asker', { name: '나주인', bot: true, alias: '도우미', role: '기획' }), '도우미 (기획)');
  assert.equal(ko('notes.local.orch.questionTask', { name: '나주인', bot: true, alias: '도우미', role: '', title: '재시도' }), '도우미의 질문 · 재시도');
  assert.equal(en('notes.local.orch.questionTask', { name: 'Kim', bot: true, alias: 'Helper', role: '', title: 'Retry' }), 'Question from Helper · Retry');
  assert.equal(ko('notes.local.orch.mentionReason', { name: '도우미', bot: true, question: '몇 번?' }), '도우미의 질문 · 몇 번?');
  assert.equal(ko('notes.local.orch.mentionReason', { name: '이동료', question: '몇 번?' }), '이동료님의 질문 · 몇 번?');
  assert.equal(ko('chat.shareBox.replyTo', { name: '도우미', bot: true }), '도우미에게 답하기');
  assert.equal(ko('chat.shareBox.replyTo', { name: '이동료', bot: false }), '이동료 님에게 답하기');
});

test('묻기의 참고한 곳과 폰으로 넘기는 찾기 결과: 한 줄 미리보기에 ** 와 백틱이 남지 않음', () => {
  const text = '**금요일** 배포는 `v2` 로';
  assert.equal(readAnswer('금요일 [1]', [{ n: 1, id: 1, roomId: 1, roomTitle: '배포', authorName: '이동료', createdAt: AT, text }]).refs[0].preview, '금요일 배포는 v2 로');
  assert.equal(slimHit({ id: 1, roomId: 1, authorName: '이동료', body: text }).preview, '금요일 배포는 v2 로');
});

test('내 차례의 다시 알림: 봇 글이면 봇 이름. 별칭은 방마다 한 번만 읽음', async (t) => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  after(() => server.close());
  const { default: MyTurnDialog } = await server.ssrLoadModule('/src/dialogs/MyTurnDialog.jsx');
  const m = await mountMini(t, act);
  m.doc.contains = (el) => m.doc.body.contains(el);
  const asked = [];
  globalThis.window.room = new Proxy({}, { get: (_, k) => (k === 'botAliases' ? async (roomId, owners) => { asked.push([roomId, owners]); return new Map([[1, '도우미']]); } : String(k).startsWith('on') ? () => () => {} : async () => null) });
  const reminder = (messageId, more) => ({ roomId: 1, messageId, fired: true, at: 100 - messageId, body: `글 ${messageId}`, roomTitle: '개발', authorId: 1, authorName: '나주인', ...more });
  const local = { reminders: [reminder(1, { authorIsAi: true }), reminder(2, { authorIsAi: true }), reminder(3, { authorIsAi: true, ...SVC }), reminder(4), reminder(5, { authorIsAi: true, authorId: 2, authorName: '이동료' })] };
  await m.render(React.createElement(MyTurnDialog, { turn: { decisions: [], questions: [], waiting: [] }, flowChecks: {}, rooms: [{ id: 1, title: '개발' }], local, onClose() {}, onOpen() {} }));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  const rows = Object.fromEntries([...m.container.ownerDocument.body.querySelectorAll('.turn-text')].map((x) => [x.querySelector('.turn-title').textContent, x.querySelector('.turn-sub').textContent]));
  for (const [title, who] of [['글 1', '도우미의 메시지'], ['글 2', '도우미의 메시지'], ['글 3', 'CI 지킴이의 메시지'], ['글 4', '나주인님의 메시지'], ['글 5', '이동료님의 봇의 메시지']]) assert.ok(rows[title]?.includes(who), `${title}: ${rows[title]}`);
  assert.deepEqual(asked.map(([id, owners]) => [id, [...owners].sort()]), [[1, [1, 2]]]);
});
