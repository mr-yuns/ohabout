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
