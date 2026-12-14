// 서비스 봇 대기열 봉함(core/serviceBotInbox.mjs ↔ server/src/svcSeal.js): 방 서버가 주인 공개 열쇠로 봉한 값을 주인 Mac 이 방 핵심으로 풀고,
// 다른 사람·다른 봇·다른 요청·바뀐 시각이면 풀리지 않음. 방 핵심의 sealInbox 도 같은 모양을 만듦.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair } from '../core/e2ee.mjs';
import { openInbox, sealInbox } from '../core/serviceBotInbox.mjs';
import { sealInbox as serverSeal, svcSecretKey, lockSecret, openSecret } from '../../server/src/svcSeal.js';

const me = (() => { const k = generateKeyPair(); return { userId: 7, publicKey: k.publicKey, privateKey: k.privateKey }; })();
const ID = 'A'.repeat(21) + 'b';

test('서버가 봉한 웹훅 본문을 주인이 풀어요(받은 시각도 함께)', () => {
  const body = serverSeal({ body: { text: '배포 끝' }, event: 'generic' }, me, { botId: 3, inboxId: ID, at: 1_800_000_000_000 });
  assert.equal(body.split('.').length, 9);
  assert.ok(!body.includes('배포'));
  assert.deepEqual(openInbox(body, me, { botId: 3, inboxId: ID }), { value: { body: { text: '배포 끝' }, event: 'generic' }, at: 1_800_000_000_000 });
});

test('다른 사람·다른 봇·다른 요청·바뀐 시각이면 풀리지 않아요', () => {
  const body = serverSeal({ x: 1 }, me, { botId: 3, inboxId: ID, at: 10 });
  const other = (() => { const k = generateKeyPair(); return { userId: 7, publicKey: k.publicKey, privateKey: k.privateKey }; })();
  assert.throws(() => openInbox(body, other, { botId: 3, inboxId: ID }));
  assert.throws(() => openInbox(body, { ...me, userId: 8 }, { botId: 3, inboxId: ID }));
  assert.throws(() => openInbox(body, me, { botId: 4, inboxId: ID }));
  assert.throws(() => openInbox(body, me, { botId: 3, inboxId: 'B'.repeat(22) }));
  assert.throws(() => openInbox(body.replace('i1.10.', 'i1.11.'), me, { botId: 3, inboxId: ID }));
  assert.throws(() => openInbox('i1.10.x', me, { botId: 3, inboxId: ID }));
});

test('방 핵심의 sealInbox 도 같은 모양이고, 서버 보관 열쇠로 잠근 비밀값은 그 주소에서만 풀려요', () => {
  const body = sealInbox({ y: 2 }, me, { botId: 5, inboxId: ID, at: 20 });
  assert.deepEqual(openInbox(body, me, { botId: 5, inboxId: ID }).value, { y: 2 });
  const key = svcSecretKey(':memory:');
  const locked = lockSecret(key, 'hook-a', 'secret-value');
  assert.ok(!locked.includes('secret-value'));
  assert.equal(openSecret(key, 'hook-a', locked), 'secret-value');
  assert.equal(openSecret(key, 'hook-b', locked), null, '다른 주소의 줄로 바꿔 끼우면 풀리지 않음');
  assert.equal(openSecret(svcSecretKey(':memory:'), 'hook-a', locked), null, '다른 서버 열쇠');
});

test('주인 서명 요청(sealOwnerAsk·openOwnerAsk): 사용자·봇·요청 번호·종류·시각·본문에 묶여, 바꾸면 signed:false', async () => {
  const { sealOwnerAsk, openOwnerAsk, chatAskBody, manualAskBody } = await import('../core/serviceBotInbox.mjs');
  const { generateSignKeyPair } = await import('../core/e2ee.mjs');
  const mine = { ...me, ...generateSignKeyPair() };
  const body = sealOwnerAsk({ text: '안녕', s: 'x' }, mine, { botId: 5, inboxId: ID, kind: 'chat', at: 1000 });
  assert.deepEqual(openOwnerAsk(body, mine, { botId: 5, inboxId: ID, kind: 'chat' }), { value: { text: '안녕' }, at: 1000, signed: true, bad: false });
  assert.equal(openOwnerAsk(body, mine, { botId: 5, inboxId: ID, kind: 'manual' }).signed, false, '종류를 바꾸면');
  // 서버가 주인 공개 열쇠로 봉한 요청(서명 없음)
  assert.equal(openOwnerAsk(sealInbox({ text: '안녕' }, me, { botId: 5, inboxId: ID }), mine, { botId: 5, inboxId: ID, kind: 'chat' }).signed, false);
  // 서명을 다른 본문에 옮겨 붙이면
  const { value } = openInbox(body, mine, { botId: 5, inboxId: ID });
  assert.equal(openOwnerAsk(sealInbox({ ...value, text: '다 지워' }, me, { botId: 5, inboxId: ID, at: 1000 }), mine, { botId: 5, inboxId: ID, kind: 'chat' }).signed, false);
  // 시각을 바꿔 다시 봉하면
  assert.equal(openOwnerAsk(sealInbox(value, me, { botId: 5, inboxId: ID, at: 2000 }), mine, { botId: 5, inboxId: ID, kind: 'chat' }).signed, false);
  // 다른 서명 열쇠
  const forger = { ...me, ...generateSignKeyPair() };
  assert.equal(openOwnerAsk(sealOwnerAsk({ text: 'x' }, forger, { botId: 5, inboxId: ID, kind: 'chat' }), mine, { botId: 5, inboxId: ID, kind: 'chat' }).signed, false);
  // 폰·Mac 이 같이 쓰는 본문 만들기도 서명해요
  const chat = chatAskBody(mine, 5, { text: '요약해 줘' }, ID);
  assert.equal(openOwnerAsk(chat.sealed, mine, { botId: 5, inboxId: ID, kind: 'chat' }).signed, true);
  const manual = manualAskBody(mine, 5, { roomId: 9 }, ID);
  assert.deepEqual([manual.kind, manual.inboxId, manual.roomId], ['manual', ID, 9]);
  assert.equal(openOwnerAsk(manual.sealed, mine, { botId: 5, inboxId: ID, kind: 'manual' }).signed, true);
});
