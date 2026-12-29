// 서비스 봇 글의 이름 표시(서비스 봇 v2, 표시 고침): Mac 의 요약·미리보기·알림·찾기·인용·맥락이 서비스 봇 글을 "○○님의 봇"이 아니라 봇 이름으로 보여요.
// 서버 쪽(대화 목록 마지막 글·알림 보낸이·고정 글)은 server/test/svcBotNames.test.js, 폰 쪽은 mobile/test/svc-bot-names.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authorLabelOf, botFields, senderOwner, senderSubject, svcNameField, svcNameOf } from '../core/botName.mjs';
import { cleanQuotes, quoteCheck, quoteOf, quoteWho, quotesText } from '../core/quotes.mjs';
import { lastPreview } from '../src/lib/roomItems.js';
import { noticeWho } from '../src/lib/notice.js';
import { shelfLists } from '../src/lib/roomShelf.js';
import { newMessageToast, shouldTellMain } from '../src/lib/newMessage.js';
import { localTurn } from '../src/lib/myTurn.js';
import { SearchIndex } from '../electron/searchIndex.mjs';
import { shelf } from '../electron/roomShelf.mjs';
import { summaryLine } from '../electron/prompts.mjs';
import { contextLine } from '../electron/botContext.mjs';
import { handoffEntry } from '../electron/workspaceHandoff.mjs';
import { collectAttachments } from '../electron/attachments.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SVC = { svcBot: { id: 4, name: 'CI 지킴이' } };
// 주인(나주인)이 올린 서비스 봇 글과 사람의 봇 글
const svcMsg = (more = {}) => ({ id: 30, roomId: 1, kind: 'chat', authorId: 1, authorName: '나주인', authorIsAi: true, createdAt: '2026-12-02T01:00:00.000Z', body: '원인을 찾았어요', meta: { ...SVC }, ...more });
const botMsg = (more = {}) => ({ ...svcMsg(), meta: {}, ...more });

test('공용 이름 규칙: 온전한 글(meta.svcBot)과 줄인 사본(svcName) 모두 봇 이름, 사람 글은 표지를 보지 않음', () => {
  assert.equal(authorLabelOf(svcMsg()), 'CI 지킴이');
  assert.equal(authorLabelOf({ authorIsAi: true, authorName: '나주인', svcName: 'CI 지킴이', authorBotAlias: '도우미' }, { botAlias: '도우미' }), 'CI 지킴이', '별칭보다 봇 이름');
  assert.equal(authorLabelOf(botMsg(), { botAlias: '도우미' }), '도우미');
  assert.equal(authorLabelOf({ authorIsAi: false, authorName: '나주인', svcName: 'CI 지킴이' }), '나주인');
  assert.equal(svcNameOf({ authorIsAi: true, svcName: '  CI\n 지킴이 ' }), 'CI 지킴이');
  assert.deepEqual(svcNameField(botMsg()), {});
  assert.deepEqual(svcNameField(svcMsg()), { svcName: 'CI 지킴이' });
  // 알림 주어: 서버 폰 알림(svc_needs_owner)과 같은 "서비스 봇 ‘이름’이/가"
  assert.equal(senderSubject('CI 지킴이', true, true), '서비스 봇 ‘CI 지킴이’가');
  assert.equal(senderSubject('배포봇', true, true), '서비스 봇 ‘배포봇’이');
  assert.equal(senderOwner('CI 지킴이', true, true), '서비스 봇 ‘CI 지킴이’의');
  assert.equal(senderSubject('도우미', true), '도우미가', '사람의 봇은 그대로');
});

test('대화 목록 마지막 글: 서버가 실은 별칭이 있어도 서비스 봇 이름, 실시간 새 글도 svcName 을 실음', () => {
  assert.equal(lastPreview({ kind: 'chat', authorName: '나주인', authorIsAi: true, svcName: 'CI 지킴이', body: '빌드 고침' }), 'CI 지킴이: 빌드 고침');
  assert.equal(lastPreview({ kind: 'chat', authorName: '나주인', authorIsAi: true, authorBotAlias: '도우미', body: '안녕' }), '도우미: 안녕');
  assert.match(read('src/lib/roomListEvents.js'), /\? liveLast\(data\)/);
  assert.match(read('src/lib/roomItems.js'), /authorIsAi: data\.authorIsAi, \.\.\.svcNameField\(data\),/);
});

test('고정 글 줄·파일 선반·책갈피·다시 알림: 서비스 봇 글은 봇 이름', () => {
  assert.equal(noticeWho({ authorIsAi: true, authorName: '나주인', svcName: 'CI 지킴이', pinnedByName: '이동료' }), 'CI 지킴이 · 이동료 님이 올림');
  assert.equal(noticeWho({ authorIsAi: true, authorName: '나주인', pinnedByName: '나주인' }), '나주인님의 봇');
  const { files } = shelfLists([{ id: 30, authorName: '나주인', authorIsAi: true, svcName: 'CI 지킴이', createdAt: '2026-12-02T01:00:00.000Z', files: [{ id: 'f1', name: 'report.txt', mime: 'text/plain' }], links: [] }]);
  assert.equal(files[0].msg.authorName, 'CI 지킴이');
  // 봇 이름으로도 찾아요
  assert.equal(shelfLists([{ id: 30, authorName: '나주인', authorIsAi: true, svcName: 'CI 지킴이', files: [{ id: 'f1', name: 'a.txt' }], links: [] }], '지킴이').files.length, 1);
  // 전자 쪽 선반은 색인의 svcName 을 옮겨요
  const rows = shelf([{ id: 30, authorName: '나주인', authorIsAi: true, svcName: 'CI 지킴이', createdAt: 'x', files: ['f1'] }], () => ({ text: 'https://example.com', files: [{ id: 'f1', name: 'a.txt', mime: 'text/plain' }] })).rows;
  assert.equal(rows[0].svcName, 'CI 지킴이');
  // 다시 알림(내 차례): "CI 지킴이의 메시지"
  const [item] = localTurn({ reminders: [{ roomId: 1, messageId: 30, fired: true, at: 1, body: '원인', roomTitle: '개발', authorName: '나주인', authorIsAi: true, svcName: 'CI 지킴이' }] }).reminders; // 그린 이름은 botNamePlaces.test.mjs
  assert.equal(item.svcName, 'CI 지킴이');
  assert.match(read('electron/bookmarks.mjs'), /authorName: message\.authorName, \.\.\.botFields\(message\)/); // 그린 이름은 botAliasUi.test.mjs
  assert.deepEqual([{ authorIsAi: true, svcName: 'CI 지킴이', authorBotAlias: '도우미' }, { authorIsAi: true, authorBotAlias: '도우미' }, { authorIsAi: true }, { svcName: 'CI 지킴이', authorBotAlias: '도우미' }, undefined].map(botFields),
    [{ authorIsAi: true, svcName: 'CI 지킴이' }, { authorIsAi: true, authorBotAlias: '도우미' }, { authorIsAi: true }, {}, {}]);
  assert.match(read('electron/main.mjs'), /authorName: indexed\?\.authorName, authorId: indexed\?\.authorId, \.\.\.botFields\(indexed\)/);
});

test('새 글 알림(macOS 알림·앱 안 토스트·최근 알림 목록): 봇 이름 + 서비스 봇', () => {
  const room = { id: 1, joined: true, title: '개발' };
  const user = { id: 2 };
  const info = shouldTellMain({ ...svcMsg(), authorBotAlias: '도우미' }, room, user);
  assert.equal(info.from, 'CI 지킴이');
  assert.equal(info.fromBot, true);
  assert.equal(info.fromSvc, true);
  assert.match(newMessageToast(info), /^서비스 봇 ‘CI 지킴이’\n/, '푼 내용이 있으면 이름과 내용');
  assert.match(newMessageToast({ ...info, body: '' }), /서비스 봇 ‘CI 지킴이’가 새 메시지를 보냈어요/);
  // 서버 알림(소켓 notify)의 fromSvc 도 같은 문구
  const personal = shouldTellMain({ ...botMsg(), authorBotAlias: '도우미' }, room, user);
  assert.equal(personal.from, '도우미');
  assert.equal(personal.fromSvc, undefined);
  assert.match(read('electron/notifyTitle.mjs'), /chat: \(m\) => \(m\.keyword \? t\('alerts\.newMessage\.keywordFrom', \{ \.\.\.sender\(m\), keyword: m\.keyword \}\)/);
});

test('고른 글(인용): 서비스 봇 글은 svcName 을 싣고 지키며, 꾸민 봇 이름은 원문과 다름으로 잡힘', () => {
  const q = quoteOf(svcMsg());
  assert.equal(q.svcName, 'CI 지킴이');
  assert.equal(quoteWho(q), 'CI 지킴이');
  assert.equal(quoteWho(quoteOf(botMsg())), '나주인님의 봇');
  assert.match(quotesText([q]), /^CI 지킴이 · /);
  assert.equal(cleanQuotes([q])[0].svcName, 'CI 지킴이');
  assert.equal(cleanQuotes([{ ...quoteOf(botMsg({ authorIsAi: false, meta: {} })), svcName: '가짜 봇' }])[0].svcName, undefined, '사람 글에는 봇 이름을 붙이지 못함');
  assert.equal(quoteCheck(q, svcMsg()).state, 'ok');
  const forged = { ...quoteOf(botMsg()), svcName: 'CI 지킴이' };
  const check = quoteCheck(forged, botMsg());
  assert.equal(check.state, 'diff');
  assert.equal(check.svcName, undefined);
});

test('찾기 색인: 서비스 봇 이름을 적고 다시 열어도 남으며, 찾기 결과에 실음', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-svcname-'));
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => mask(Buffer.from(s, 'utf8')), decryptString: (b) => mask(b).toString('utf8') };
  const index = new SearchIndex({ dir, safeStorage });
  t.after(() => { index.close(); rmSync(dir, { recursive: true, force: true }); });
  await index.open('http://a', 2);
  index.setRooms([{ id: 1, spaceId: 10, title: '개발' }]);
  index.put([svcMsg({ body: '빌드 원인을 찾았어요' }), botMsg({ id: 31, body: '빌드 이야기' })]);
  const hits = await index.find('빌드');
  assert.equal(hits.find((h) => h.id === 30).svcName, 'CI 지킴이');
  assert.equal(hits.find((h) => h.id === 31).svcName, undefined);
  index.flush();
  await index.open('http://a', 2);
  assert.equal(index.byRoom.get(1).get(30).svcName, 'CI 지킴이', '다시 열어도 남음');
  // 이름이 바뀐 같은 글은 다시 적어요
  index.put([svcMsg({ body: '빌드 원인을 찾았어요', meta: { svcBot: { id: 4, name: '빌드 지킴이' } } })]);
  assert.equal(index.byRoom.get(1).get(30).svcName, '빌드 지킴이');
  assert.match(read('src/dialogs/SearchPalette.jsx'), /\{authorLabelOf\(m, \{ botAlias: aliasOf\(m\) \}, t\)\}/);
});

test('AI 맥락·작업 공간 일지·첨부: 서비스 봇 글은 "봇 이름(서비스 봇)"', () => {
  assert.match(summaryLine(svcMsg()), /CI 지킴이\(서비스 봇\)/);
  assert.doesNotMatch(summaryLine(svcMsg()), /나주인님의 봇/);
  assert.match(contextLine(svcMsg(), [{ userId: 1, name: '나주인', botAlias: '도우미' }]), /CI 지킴이\(서비스 봇\)/);
  assert.match(contextLine(botMsg(), [{ userId: 1, name: '나주인', botAlias: '도우미' }]), /도우미\(봇\)/);
  const card = { id: 40, authorId: 2, authorIsAi: true, meta: { botHandoff: { title: '빌드 고치기' } } };
  const entry = handoffEntry({ card, source: svcMsg(), quoted: svcMsg({ id: 29 }), meId: 2 });
  assert.equal(entry.requesterName, 'CI 지킴이(서비스 봇)');
  assert.equal(entry.quotes[0].who, 'CI 지킴이(서비스 봇)');
  const { files } = collectAttachments(botMsg({ authorIsAi: false, meta: {} }), [svcMsg({ meta: { ...SVC, files: [{ id: 'f1', name: 'log.txt', size: 3 }] } })]);
  assert.equal(files[0].from, 'CI 지킴이');
  // 서비스 봇 실행기가 읽는 답장 원문·인용도 봇 이름
  const runner = read('electron/serviceBots/runner.mjs');
  assert.match(runner, /author: authorLabelOf\(q\)/);
  assert.match(runner, /author: quoteWho\(q, koT\)/);
});

test('답장 머리(입력칸 초안을 되살릴 때)도 봇 이름', () => {
  assert.match(read('src/components/Composer.jsx'), /authorName:authorLabelOf\(message, members\.find\(\(x\) => x\.userId === message\.authorId\), tNow\)/);
});
