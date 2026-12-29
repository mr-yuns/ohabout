// 넘기기 카드(3b, docs/ACP.md "봇 → 작업 공간 넘기기")의 잠그기·풀기와 화면 모양(core/content.mjs·core/botHandoff.mjs, Mac·폰 같음):
//   제목·요약은 본문과 함께 방 열쇠로 잠기고 서버로는 상태만, 서버가 준 meta 의 글자는 쓰지 않음, 봇 호출 답이 아닌 글에는 붙지 않음,
//   카드 모양(단추는 주인에게만·묻는 동안만, 남이 부른 요청이면 강조 단추 없음, 상태가 바뀌어도 머리·제목·요약은 그대로), 줄바꿈·긴 글·숨은 문자.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content, cleanHandoffSummary, cleanHandoffTitle } from '../electron/content.mjs';
import { HANDOFF_ROOM_TEXT, HANDOFF_TEXT, handoffCard, handoffChanged, handoffDead, handoffErrorText } from '../core/botHandoff.mjs';

function vaultWith(roomId, userId = 1) {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(roomId, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}

test('잠그기: 제목·요약은 잠긴 본문 안에만, 서버로는 { state: ask, open? }만. 봇 호출 답이 아닌 글·사람 글에는 붙일 수 없어요', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', asAi: true, body: '확인이 필요해요.', clientId: 'ai-mention-5-1', aiMentionDevice: 'd', aiMentionRevision: 0, meta: { aiMentionReplyTo: 5, botHandoff: { title: '로그인 비밀 작업', summary: '토큰 만료 처리', open: true, state: 'done', result: 9 } } });
  assert.deepEqual(sent.meta.botHandoff, { state: 'ask', open: true }, '앱이 넘긴 state·result 는 버리고 ask 로');
  assert.ok(!/로그인 비밀 작업|토큰 만료/.test(JSON.stringify(sent)), '제목·요약은 평문으로 나가지 않음');
  const code = (b) => content.seal('POST', '/api/rooms/7/messages', b).then(() => 'ok', (e) => e.code);
  assert.equal(await code({ kind: 'chat', body: 'x', meta: { botHandoff: { title: 't' } } }), 'bad_bot_handoff', '사람 글');
  assert.equal(await code({ kind: 'chat', asAi: true, body: 'x', meta: { botHandoff: { title: 't' } } }), 'bad_bot_handoff', '봇 호출 답이 아닌 봇 글');
  assert.equal(await code({ kind: 'chat', asAi: true, body: 'x', clientId: 'ai-mention-5-1', aiMentionDevice: 'd', aiMentionRevision: 0, meta: { aiMentionReplyTo: 5, botHandoff: { title: '‮​ ' } } }), 'bad_bot_handoff', '보이는 제목이 없음');
  // [채팅에 공유]의 카드 답글: 카드와 같은 자리여야(본문 카드면 replyTo 가 그 카드, 스레드 카드면 같은 스레드의 댓글)
  assert.equal(await code({ kind: 'chat', asAi: true, body: '결과', meta: { replyTo: 9, botHandoffOf: 9 } }), 'ok');
  assert.equal(await code({ kind: 'chat', asAi: true, body: '결과', meta: { replyTo: 8, botHandoffOf: 9 } }), 'bad_bot_handoff');
  assert.equal(await code({ kind: 'chat', asAi: true, body: '결과', threadId: 3, meta: { botHandoffOf: 9 } }), 'ok');
  // 봇이 다시 쓰지 못했거나 담당자가 고친 결과는 담당자 이름(사람 글)으로 올라가요(에이전트 → 봇 → 채널). 자리 검사는 같아요.
  assert.equal(await code({ kind: 'chat', body: '결과', meta: { replyTo: 9, botHandoffOf: 9 } }), 'ok', '사람 글');
  assert.equal(await code({ kind: 'chat', body: '결과', meta: { replyTo: 8, botHandoffOf: 9 } }), 'bad_bot_handoff', '사람 글도 카드와 같은 자리');
});

test('인용 제외 안내는 잠근 카드에서만 읽고 수락 전에 보여요', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  for (const quoteOmitted of [true, false]) {
    const botHandoff = { title: '로그인', quoteOmitted, prints: [{ id: 5, h: 'a'.repeat(64) }] };
    const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', asAi: true, body: '확인이 필요해요.', clientId: 'ai-mention-5-1', aiMentionDevice: 'd', aiMentionRevision: 0, meta: { aiMentionReplyTo: 5, botHandoff } });
    assert.deepEqual(sent.meta.botHandoff, { state: 'ask' });
    sent.meta.botHandoff.quoteOmitted = !quoteOmitted;
    const msg = content.openMessage({ id: quoteOmitted ? 41 : 42, roomId: 7, kind: 'chat', authorId: 1, authorIsAi: true, keyVersion: 1, body: sent.body, meta: sent.meta });
    const card = handoffCard(msg.meta.botHandoff, { mine: true });
    assert.equal(card.hint.includes(HANDOFF_TEXT.quoteOmitted), quoteOmitted);
  }
});

test('풀기: 서버 상태 + 잠긴 제목·요약이 함께 있는 봇 글만 카드로, 서버가 준 글자는 믿지 않고, 잠긴 값을 열 수 없으면 카드 없음', async () => {
  const vault = vaultWith(7);
  let stored = null;
  const content = new Content({ vault, api: async () => ({ message: stored, members: [] }) });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', asAi: true, body: '확인이 필요해요.', clientId: 'ai-mention-5-1', aiMentionDevice: 'd', aiMentionRevision: 0, meta: { aiMentionReplyTo: 5, botHandoff: { title: '로그인\n버그', summary: '줄1\n\n\n줄2' } } });
  const msg = (meta, extra = {}) => content.openMessage({ id: 40 + (extra.n || 0), roomId: 7, kind: 'chat', authorId: 1, authorIsAi: true, keyVersion: 1, body: sent.body, meta, ...extra });
  const open = msg({ aiMentionReplyTo: 5, botHandoff: { state: 'accepted', at: 'x', title: '서버가 꾸민 제목', summary: '서버가 꾸민 요약' } });
  assert.deepEqual(open.meta.botHandoff, { state: 'accepted', title: '로그인 버그', summary: '줄1\n줄2' }, '글자는 잠긴 값에서만, 빈 줄은 줄임');
  assert.equal(msg({ aiMentionReplyTo: 5, botHandoff: { state: 'done', result: 77 } }, { n: 0 }).meta.botHandoff.result, 77);
  assert.equal(msg({ aiMentionReplyTo: 5, botHandoff: { state: 'weird' } }).meta.botHandoff, undefined, '모르는 상태');
  assert.equal(msg({ aiMentionReplyTo: 5 }).meta.botHandoff, undefined, '서버 상태가 없으면 카드 없음');
  assert.equal(content.openMessage({ id: 41, roomId: 7, kind: 'chat', authorId: 1, authorIsAi: false, keyVersion: 1, body: sent.body, meta: { botHandoff: { state: 'ask' } } }).meta.botHandoff, undefined, '사람 글이면 카드 없음');
  assert.equal(content.openMessage({ id: 42, roomId: 7, kind: 'chat', authorId: 1, authorIsAi: true, keyVersion: 1, body: 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', meta: { botHandoff: { state: 'ask', title: '꾸밈' } } }).meta.botHandoff, undefined, '열 수 없는 글');
});

test('요청 글 지문(F1)은 잠긴 덩어리에만, 시도 표(F2)는 봇 주인의 기기에서만 풀려요(다른 구성원 화면으로 넘기지 않음)', async () => {
  const H = 'a'.repeat(64);
  const owner = new Content({ vault: vaultWith(7, 1), api: async () => ({ members: [] }) });
  const sent = await owner.seal('POST', '/api/rooms/7/messages', { kind: 'chat', asAi: true, body: '확인이 필요해요.', clientId: 'ai-mention-5-1', aiMentionDevice: 'd', aiMentionRevision: 0, meta: { aiMentionReplyTo: 5, botHandoff: { title: '로그인', summary: '요약', prints: [{ id: 5, h: H }, { id: 4, h: 'b'.repeat(64) }] } } });
  assert.deepEqual(sent.meta.botHandoff, { state: 'ask' }, '서버로는 상태만(지문은 평문으로 가지 않음)');
  assert.ok(!JSON.stringify(sent).includes(H));
  const meta = { aiMentionReplyTo: 5, botHandoff: { state: 'accepted', token: 'T'.repeat(24) } };
  const opened = owner.openMessage({ id: 40, roomId: 7, kind: 'chat', authorId: 1, authorIsAi: true, keyVersion: 1, body: sent.body, meta });
  assert.deepEqual(opened.meta.botHandoff.prints, [{ id: 5, h: H }, { id: 4, h: 'b'.repeat(64) }]);
  assert.equal(opened.meta.botHandoff.token, 'T'.repeat(24), '봇 주인의 기기에는 시도 표');
  // 다른 구성원(같은 방 열쇠): 시도 표 없음
  const peerVault = vaultWith(7, 2);
  peerVault.roomKeys.set(7, owner.vault.roomKeys.get(7));
  const peer = new Content({ vault: peerVault, api: async () => ({ members: [] }) });
  const seen = peer.openMessage({ id: 40, roomId: 7, kind: 'chat', authorId: 1, authorIsAi: true, keyVersion: 1, body: sent.body, meta });
  assert.equal(seen.meta.botHandoff.state, 'accepted');
  assert.equal(seen.meta.botHandoff.token, undefined, '다른 구성원 화면에는 시도 표가 없음');
  // 꼴이 틀린 지문은 통째로 버림(닫힌 쪽: 넘길 때 지문이 없는 카드로 봄)
  const bad = await owner.seal('POST', '/api/rooms/7/messages', { kind: 'chat', asAi: true, body: 'x', clientId: 'ai-mention-6-1', aiMentionDevice: 'd', aiMentionRevision: 0, meta: { aiMentionReplyTo: 6, botHandoff: { title: 't', prints: [{ id: 5, h: H }, { id: 'x', h: H }] } } });
  const badOpen = owner.openMessage({ id: 41, roomId: 7, kind: 'chat', authorId: 1, authorIsAi: true, keyVersion: 1, body: bad.body, meta: { aiMentionReplyTo: 6, botHandoff: { state: 'ask' } } });
  assert.equal(badOpen.meta.botHandoff.prints, undefined);
});

test('카드 모양(Mac·폰 같은 원본): 단추는 주인에게만·묻는 동안만, 남이 부른 요청이면 강조 없음, 상태가 바뀌면 맨 아래 줄만 바뀜', () => {
  const h = { state: 'ask', title: '로그인 버그 고치기', summary: '토큰 만료' };
  const mine = handoffCard(h, { mine: true, owner: '김담당', room: false });
  assert.deepEqual(mine.buttons.map((b) => [b.label, b.primary]), [['아니요', false], ['넘기기', true]]);
  assert.equal(mine.hint, HANDOFF_ROOM_TEXT.mineHint(false));
  assert.equal(mine.hint, '결과는 나에게만 보여요.');
  const other = handoffCard(h, { mine: true, owner: '김담당', requester: '박동료', byOther: true });
  assert.deepEqual(other.buttons.map((b) => b.primary), [false, false], '남의 요청은 강조 단추 없음(주인이 읽고 고르게)');
  assert.equal(other.requester, '박동료님의 요청');
  assert.equal(other.hint, HANDOFF_TEXT.otherHint);
  const viewer = handoffCard(h, { mine: false, owner: '김담당' });
  assert.deepEqual([viewer.buttons, viewer.status], [[], '김담당 님이 넘길지 정하기를 기다려요.'], '다른 구성원은 상태만');
  const open = handoffCard({ ...h, open: true }, { mine: true, room: false });
  assert.deepEqual([open.head, open.buttons.at(-1).label], ['이 채널에서 작업 공간을 열까요?', '작업 공간 열기']);
  assert.equal(handoffCard({ ...h, open: true }, { mine: true }).head, '이곳에서 작업 공간을 열까요?', '방을 주지 않으면 종류 없는 말');
  // 카드가 있는 곳의 종류로: 다이렉트 메시지·모름(종류 없는 말)
  assert.equal(handoffCard({ ...h, open: true }, { mine: true, room: { kind: 'dm' } }).head, '이 다이렉트 메시지에서 작업 공간을 열까요?');
  assert.equal(handoffCard({ ...h, open: true }, { mine: true, room: null }).head, '이곳에서 작업 공간을 열까요?');
  assert.equal(handoffCard({ ...h, open: true }, { mine: true, room: 'dm' }).hint, '열면 이 요청으로 바로 작업을 시작해요.');
  for (const [state, mineText, otherText] of [['accepted', HANDOFF_TEXT.accepted, '김담당님의 작업 공간으로 넘겼어요.'], ['declined', HANDOFF_TEXT.declined, HANDOFF_TEXT.declined], ['done', HANDOFF_TEXT.done, HANDOFF_TEXT.done]]) {
    const a = handoffCard({ ...h, state, result: 9 }, { mine: true, owner: '김담당' });
    const b = handoffCard({ ...h, state }, { mine: false, owner: '김담당' });
    assert.deepEqual([a.buttons, a.status, b.status, a.head, a.title, a.summary], [[], mineText, otherText, HANDOFF_TEXT.summaryLabel, mine.title, mine.summary], `${state}: 제목·요약은 그대로, 머리는 묻는 말 대신 무엇인지`);
  }
  assert.equal(handoffCard({ ...h, title: '' }), null);
  assert.equal(handoffCard({ ...h, state: 'x' }), null);
  // 숨은 문자·긴 글: 제목 한 줄 60자, 요약 6줄 600자, 제어·bidi·zero-width 없음
  assert.equal(cleanHandoffTitle('a‮b​c\nd'), 'a b c d');
  assert.equal(cleanHandoffTitle('가'.repeat(80)).length, 61);
  const s = cleanHandoffSummary(Array.from({ length: 9 }, (_, i) => `줄${i}⁦`).join('\r\n'));
  assert.deepEqual(s.split('\n').length, 6);
  assert.ok(s.endsWith('…') && !/[⁦\r]/.test(s));
  assert.ok(cleanHandoffSummary('나'.repeat(900)).length <= 601);
  assert.equal(handoffErrorText({ code: 'handoff_accepted' }), HANDOFF_TEXT.alreadyAccepted);
  assert.equal(handoffErrorText({ code: 'x', message: '까닭' }), '까닭');
});

test('부른 글이 카드 뒤에 바뀌면 카드는 단추 대신 그 말만 보여요(누를 수 없음), 그 밖의 오류는 단추를 남겨요', () => {
  const h = { state: 'ask', title: '로그인 버그 고치기', summary: '토큰 만료 처리' };
  const card = { id: 9, createdAt: '2026-12-01T09:00:00Z', meta: { aiMentionReplyTo: 5, botHandoff: h } };
  assert.equal(handoffChanged({ id: 5, editedAt: '2026-12-01T09:01:00Z' }, card), HANDOFF_TEXT.changed);
  assert.equal(handoffChanged({ id: 5, deleted: true }, card), HANDOFF_TEXT.gone);
  assert.equal(handoffChanged({ id: 5, editedAt: '2026-12-01T08:59:00Z' }, card), '', '카드보다 먼저 고친 글은 그대로');
  assert.equal(handoffChanged({ id: 6, editedAt: '2026-12-01T09:01:00Z' }, card), '', '다른 글');
  assert.equal(handoffChanged(null, card), '');
  const dead = handoffCard(h, { mine: true, owner: '김담당', dead: HANDOFF_TEXT.changed });
  assert.deepEqual([dead.buttons, dead.status, dead.hint], [[], '요청이 바뀌었어요.', '']);
  assert.equal(handoffCard({ ...h, state: 'accepted' }, { mine: true, owner: '김담당', dead: HANDOFF_TEXT.changed }).status, HANDOFF_TEXT.accepted, '이미 넘긴 카드는 넘긴 상태 그대로');
  assert.equal(handoffDead({ code: 'handoff_changed' }), HANDOFF_TEXT.changed);
  assert.equal(handoffDead({ code: 'timeout' }), '');
});

test('넘겨받은 일의 결과 공유(DM-120): 주 단추 글자를 흐린 색으로 덮지 않고, 말은 [채널에 공유]·[다이렉트 메시지에 공유], 오른쪽 끝. 고친 글은 버리기 전에 물음', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const css = src('src/styles.css');
  assert.match(css, /\.ai-panel \.ai-reply-actions \.btn:not\(\.primary\) \{/);
  assert.doesNotMatch(css, /\.ai-panel \.ai-reply-actions \.btn \{/);
  assert.match(src('src/components/handoff.css'), /\.handoff-post-actions \{[^}]*justify-content: flex-end/);
  const view = src('src/components/HandoffParts.jsx');
  assert.match(view, /postCancel\}<\/button>\s*<BusyButton className="btn sm primary"[^\n]*\{handoffRoomText\(t\)\.postButton\(dm\)\}<\/BusyButton>/);
  assert.match(view, /const cancel = \(\) => \(text\.trim\(\) && text !== shareText\([^\n]*\) \? setLeave\(true\) : setText\(null\)\);/);
  const phone = src('../mobile/src/ui/HandoffCard.jsx');
  assert.match(phone, /className="btn lg primary"[^\n]*\{handoffRoomText\(t\)\.postButton\(place\)\}<\/Busy>/);
  assert.match(phone, /const sharing = new Map\(\);/, '폰은 시트로 고치고, 닫거나 채널에 다녀와도 고친 글이 남아요(PA4-18). 그래서 묻지 않아요');
  assert.match(phone, /<textarea data-scratch value=\{now\}/);
});
