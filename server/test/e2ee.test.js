// 종단간 암호화의 암호 계산 시험: 고정된 입력 → 기대 값, 바꾸면 풀리지 않음, 다른 방·종류·열쇠 번호로 옮기면 풀리지 않음.
// 기대 값(support/e2ee-vectors.json)은 이 코드와 따로, 파이썬 cryptography 로 계산했습니다(support/e2ee-vectors.py).
// 시험하는 파일은 app/electron/e2ee.mjs 의 사본(support/e2ee.mjs)입니다. 두 파일이 같은지는 앱 시험이 확인합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as e2ee from './support/e2ee.mjs';

const V = JSON.parse(readFileSync(new URL('./support/e2ee-vectors.json', import.meta.url), 'utf8'));
const hex = (s) => Buffer.from(s, 'hex');
const fails = (fn, code = 'decrypt_failed') => assert.throws(fn, (e) => e instanceof e2ee.E2eeError && e.code === code);
// base64url 글자 하나를 다른 글자로 바꿉니다(잠긴 값을 건드린 것처럼).
const flip = (text, at) => text.slice(0, at) + (text[at] === 'A' ? 'B' : 'A') + text.slice(at + 1);
const nonce = hex(V.lock.nonce);
const alice = hex(V.pairs.alicePrivate);
const bob = hex(V.pairs.bobPrivate);
const key = hex(V.seal.key);

test('비밀번호 → 로그인용 값·열쇠 푸는 값: 알려진 입력에 기대 값이 나오고, 두 값은 서로 다름', async () => {
  for (const v of [V.kdf, V.kdfKo]) {
    const r = await e2ee.derivePasswordKeys(v.password, v.salt, v.N);
    assert.equal(r.loginKey, v.loginKey);
    assert.equal(r.unlockKey.toString('hex'), v.unlockKey);
    assert.notEqual(Buffer.from(r.loginKey, 'base64url').toString('hex'), v.unlockKey);
  }
  // 같은 글자를 풀어 쓴 꼴(NFD)로 넣어도 같은 값
  assert.equal((await e2ee.derivePasswordKeys(V.kdfKo.password.normalize('NFD'), V.kdfKo.salt, V.kdfKo.N)).loginKey, V.kdfKo.loginKey);
  // 비밀번호·소금값·세기 가운데 하나만 달라도 다른 값
  assert.notEqual((await e2ee.derivePasswordKeys(V.kdf.password + '!', V.kdf.salt, V.kdf.N)).loginKey, V.kdf.loginKey);
  assert.notEqual((await e2ee.derivePasswordKeys(V.kdf.password, V.kdfKo.salt, V.kdf.N)).loginKey, V.kdf.loginKey);
  assert.notEqual((await e2ee.derivePasswordKeys(V.kdf.password, V.kdf.salt, V.kdf.N * 2)).loginKey, V.kdf.loginKey);
  // 모양이 틀린 소금값·세기는 계산하지 않음
  await assert.rejects(e2ee.derivePasswordKeys('x', 'zz', 16384), { code: 'bad_format' });
  await assert.rejects(e2ee.derivePasswordKeys('x', V.kdf.salt, 1024), { code: 'bad_format' });
  await assert.rejects(e2ee.derivePasswordKeys('x', V.kdf.salt, 20000), { code: 'bad_format' });
});

test('새 비밀번호 확인: 6자 이상, 200자 이하, 메일과 같으면 안 됨', () => {
  assert.equal(e2ee.checkPassword('sixsix', 'a@example.com'), 'sixsix');
  for (const [pw, mail] of [['five5', ''], ['a'.repeat(201), ''], ['someone@example.com', 'Someone@Example.com'], ['longlocalpart', 'longlocalpart@example.com']]) {
    fails(() => e2ee.checkPassword(pw, mail), 'weak_password');
  }
  assert.match((() => { try { e2ee.checkPassword('short', '', '새 비밀번호'); } catch (e) { return e.message; } return ''; })(), /새 비밀번호는 6자 이상/);
});

test('열쇠 쌍: 개인 열쇠에서 공개 열쇠가 나오고(RFC 7748 값), 새로 만들 때마다 다름', () => {
  assert.equal(e2ee.publicKeyOf(alice), V.pairs.alicePublic);
  assert.equal(e2ee.publicKeyOf(bob), V.pairs.bobPublic);
  const [a, b] = [e2ee.generateKeyPair(), e2ee.generateKeyPair()];
  assert.equal(a.privateKey.length, 32);
  assert.equal(e2ee.publicKeyOf(a.privateKey), a.publicKey);
  assert.notEqual(a.publicKey, b.publicKey);
  assert.equal(e2ee.isPublicKey(a.publicKey), true);
  for (const bad of ['', 'abc', a.publicKey + 'A', a.publicKey.slice(1) + '=', null, 12]) assert.equal(e2ee.isPublicKey(bad), false);
});

test('개인 열쇠 잠그기: 기대 값이 나오고, 맞는 열쇠 푸는 값으로만 풀림', () => {
  const unlock = hex(V.kdf.unlockKey);
  const locked = e2ee.lockPrivateKey(alice, unlock, V.pairs.alicePublic, { nonce });
  assert.equal(locked, V.lock.locked);
  assert.deepEqual(e2ee.unlockPrivateKey(locked, unlock, V.pairs.alicePublic), alice);
  // nonce 를 주지 않으면 잠글 때마다 다른 값
  assert.notEqual(e2ee.lockPrivateKey(alice, unlock, V.pairs.alicePublic), e2ee.lockPrivateKey(alice, unlock, V.pairs.alicePublic));
  fails(() => e2ee.unlockPrivateKey(locked, hex(V.kdfKo.unlockKey), V.pairs.alicePublic)); // 다른 비밀번호
  fails(() => e2ee.unlockPrivateKey(locked, unlock, V.pairs.bobPublic)); // 다른 열쇠 쌍의 것으로 바꿔 끼움
  fails(() => e2ee.unlockPrivateKey(flip(locked, locked.length - 3), unlock, V.pairs.alicePublic)); // 내용을 건드림
  fails(() => e2ee.unlockPrivateKey('v2.' + locked.slice(3), unlock, V.pairs.alicePublic), 'bad_format');
});

test('열쇠를 다른 사람용으로 잠그기: 기대 값이 나오고, 받는 사람만, 같은 공간·방 번호로만 풀림', () => {
  const sealed = e2ee.sealKey(key, V.pairs.bobPublic, V.seal.context, { ephemeralPrivateKey: alice, nonce });
  assert.equal(sealed, V.seal.sealed);
  assert.deepEqual(e2ee.openKey(sealed, bob, V.seal.context), key);
  assert.equal(V.seal.context, e2ee.keyContext.room(7, 2));
  // 잠글 때마다 일회용 열쇠가 달라 결과도 다르고, 그래도 풀림
  const again = e2ee.sealKey(key, V.pairs.bobPublic, V.seal.context);
  assert.notEqual(again, sealed);
  assert.notEqual(again.split('.')[1], sealed.split('.')[1]);
  assert.deepEqual(e2ee.openKey(again, bob, V.seal.context), key);
  fails(() => e2ee.openKey(sealed, alice, V.seal.context)); // 받는 사람이 아님
  fails(() => e2ee.openKey(sealed, bob, e2ee.keyContext.room(8, 2))); // 다른 방의 열쇠로 바꿔 끼움
  fails(() => e2ee.openKey(sealed, bob, e2ee.keyContext.room(7, 3))); // 다른 열쇠 번호
  fails(() => e2ee.openKey(sealed, bob, e2ee.keyContext.space(7, 2))); // 방 열쇠를 공간 열쇠 자리에
  const [v, eph, n, body] = sealed.split('.');
  fails(() => e2ee.openKey([v, eph, n, flip(body, 5)].join('.'), bob, V.seal.context)); // 내용을 건드림
  fails(() => e2ee.openKey([v, eph, flip(n, 2), body].join('.'), bob, V.seal.context)); // nonce 를 건드림
  fails(() => e2ee.openKey([v, V.pairs.bobPublic, n, body].join('.'), bob, V.seal.context)); // 일회용 공개 열쇠를 바꿈
  fails(() => e2ee.openKey([v, eph, n].join('.'), bob, V.seal.context), 'bad_format');
  fails(() => e2ee.sealKey(Buffer.alloc(16), V.pairs.bobPublic, V.seal.context), 'bad_key');
  fails(() => e2ee.keyContext.room(0, 1), 'bad_format');
});

test('방 열쇠를 공간 열쇠로 잠그기: 기대 값이 나오고, 같은 공간 열쇠·같은 번호로만 풀림', () => {
  const spaceKey = hex(V.wrap.spaceKey);
  const wrapped = e2ee.wrapKey(key, spaceKey, V.wrap.context, { nonce });
  assert.equal(wrapped, V.wrap.wrapped);
  assert.equal(V.wrap.context, e2ee.keyContext.roomBySpace(7, 2, 3, 1));
  assert.deepEqual(e2ee.unwrapKey(wrapped, spaceKey, V.wrap.context), key);
  fails(() => e2ee.unwrapKey(wrapped, key, V.wrap.context)); // 다른 열쇠
  fails(() => e2ee.unwrapKey(wrapped, spaceKey, e2ee.keyContext.roomBySpace(7, 2, 3, 2))); // 다른 공간 열쇠 번호
  fails(() => e2ee.unwrapKey(wrapped, spaceKey, e2ee.keyContext.roomBySpace(9, 2, 3, 1))); // 다른 방
  fails(() => e2ee.unwrapKey(flip(wrapped, 30), spaceKey, V.wrap.context));
});

test('글 잠그기: 기대 값이 나오고, 바꾸면 풀리지 않고, 다른 방 번호·종류·열쇠 번호로는 풀리지 않음', () => {
  const sealed = e2ee.encryptText(key, V.text.text, V.text.about, { nonce });
  assert.equal(sealed, V.text.sealed);
  assert.equal(e2ee.decryptText(key, sealed, V.text.about), V.text.text);
  // 글마다 새 nonce: 같은 글을 두 번 잠가도 다른 값
  const [a, b] = [e2ee.encryptText(key, V.text.text, V.text.about), e2ee.encryptText(key, V.text.text, V.text.about)];
  assert.notEqual(a, b);
  assert.notEqual(a.split('.')[1], b.split('.')[1]);
  assert.equal(e2ee.decryptText(key, a, V.text.about), V.text.text);
  assert.ok(!sealed.includes('ohabout')); // 잠긴 글에 원문이 보이지 않음
  for (let at = 3; at < sealed.length; at += 7) if (sealed[at] !== '.') fails(() => e2ee.decryptText(key, flip(sealed, at), V.text.about)); // 어디를 바꿔도 풀리지 않음
  fails(() => e2ee.decryptText(key, sealed, { ...V.text.about, roomId: 8 })); // 다른 방으로 옮겨 붙임
  fails(() => e2ee.decryptText(key, sealed, { ...V.text.about, kind: 'question' })); // 다른 종류의 글로
  fails(() => e2ee.decryptText(key, sealed, { ...V.text.about, keyVersion: 3 })); // 다른 열쇠 번호로
  fails(() => e2ee.decryptText(hex(V.wrap.spaceKey), sealed, V.text.about)); // 다른 열쇠
  fails(() => e2ee.decryptText(key, sealed.slice(0, -4), V.text.about)); // 끝을 자름
  fails(() => e2ee.decryptText(key, 'plain text', V.text.about), 'bad_format');
  fails(() => e2ee.encryptText(key, 'x', { roomId: 7, kind: 'a|b', keyVersion: 1 }), 'bad_format');
  fails(() => e2ee.encryptText(key, 'x', { roomId: '7', kind: 'chat', keyVersion: 1 }), 'bad_format');
  assert.equal(e2ee.decryptText(key, e2ee.encryptText(key, '', V.text.about), V.text.about), ''); // 빈 글
});

test('바이트 잠그기(첨부): 기대 값이 나오고, 바꾸거나 다른 방 번호면 풀리지 않음', () => {
  const data = hex(V.bytes.dataHex);
  const blob = e2ee.encryptBytes(key, data, V.bytes.about, { nonce });
  assert.equal(blob.toString('hex'), V.bytes.blobHex);
  assert.equal(blob.length, data.length + 12 + 16);
  assert.deepEqual(e2ee.decryptBytes(key, blob, V.bytes.about), data);
  for (const at of [0, 11, 12, 100, blob.length - 1]) {
    const bad = Buffer.from(blob);
    bad[at] ^= 1;
    fails(() => e2ee.decryptBytes(key, bad, V.bytes.about));
  }
  fails(() => e2ee.decryptBytes(key, blob, { ...V.bytes.about, roomId: 70 }));
  fails(() => e2ee.decryptBytes(key, blob, { ...V.bytes.about, kind: 'chat' })); // 글 자리에 첨부를
  fails(() => e2ee.decryptBytes(key, blob.subarray(0, 20), V.bytes.about), 'bad_format');
  const big = Buffer.alloc(3 * 1024 * 1024, 7);
  assert.deepEqual(e2ee.decryptBytes(key, e2ee.encryptBytes(key, big, V.bytes.about), V.bytes.about), big);
});

test('계정에 올릴 값 묶음: 새 열쇠 쌍을 만들고, 비밀번호를 바꿔도 같은 개인 열쇠를 다시 잠금', async () => {
  const made = await e2ee.passwordBundle('first-password-1', { N: e2ee.KDF_MIN_N });
  const up = made.upload;
  assert.deepEqual(Object.keys(up).sort(), ['encPrivateKey', 'encSignKey', 'kdfN', 'kdfSalt', 'loginKey', 'publicKey', 'signPublicKey']);
  // 서명 열쇠도 같은 방식으로 잠겨 있고, 올리는 값에 그대로 들어 있지 않음
  assert.ok(!JSON.stringify(up).includes(made.signKey.toString('base64url')));
  assert.match(up.kdfSalt, /^[0-9a-f]{32}$/);
  assert.match(up.loginKey, /^[A-Za-z0-9_-]{43}$/);
  // 올리는 값에 개인 열쇠나 비밀번호가 그대로 들어 있지 않음
  assert.ok(!JSON.stringify(up).includes(made.privateKey.toString('base64url')));
  assert.ok(!JSON.stringify(up).includes('first-password-1'));
  const keys = await e2ee.derivePasswordKeys('first-password-1', up.kdfSalt, up.kdfN);
  assert.equal(keys.loginKey, up.loginKey);
  assert.deepEqual(e2ee.unlockPrivateKey(up.encPrivateKey, keys.unlockKey, up.publicKey), made.privateKey);
  // 로그인용 값만으로는 개인 열쇠가 풀리지 않음
  fails(() => e2ee.unlockPrivateKey(up.encPrivateKey, Buffer.from(up.loginKey, 'base64url'), up.publicKey));
  // 비밀번호 변경: 소금값·로그인용 값은 바뀌고 열쇠 쌍은 그대로
  const changed = await e2ee.passwordBundle('second-password-2', { privateKey: made.privateKey, signKey: made.signKey, N: e2ee.KDF_MIN_N });
  assert.equal(changed.upload.publicKey, up.publicKey);
  assert.equal(changed.upload.signPublicKey, up.signPublicKey);
  assert.notEqual(changed.upload.kdfSalt, up.kdfSalt);
  assert.notEqual(changed.upload.loginKey, up.loginKey);
  const next = await e2ee.derivePasswordKeys('second-password-2', changed.upload.kdfSalt, changed.upload.kdfN);
  assert.deepEqual(e2ee.unlockPrivateKey(changed.upload.encPrivateKey, next.unlockKey, up.publicKey), made.privateKey);
  fails(() => e2ee.unlockPrivateKey(changed.upload.encPrivateKey, keys.unlockKey, up.publicKey)); // 옛 비밀번호로는 풀리지 않음
  assert.deepEqual(e2ee.unlockSignKey(changed.upload.encSignKey, next.unlockKey, up.signPublicKey), made.signKey);
  fails(() => e2ee.unlockSignKey(changed.upload.encSignKey, keys.unlockKey, up.signPublicKey));
  fails(() => e2ee.unlockSignKey(up.encPrivateKey, keys.unlockKey, up.signPublicKey)); // 개인 열쇠 자리의 값을 서명 열쇠로 풀 수 없음
});
