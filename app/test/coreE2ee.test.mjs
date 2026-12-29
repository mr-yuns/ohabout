// 방 핵심의 암호 계산(app/core/e2ee.mjs, 순수 JS)이 node:crypto 판(app/electron/e2ee.mjs)과 같은 입력에 같은 출력을 내는지 봅니다.
// - 고정 시험 벡터: 방 서버 시험의 값(server/test/support/e2ee-vectors.json, 파이썬 cryptography 로 따로 계산)과 RFC 8032 의 Ed25519 값
// - 서로 풀기·서로 확인: 한 판이 잠근 값을 다른 판이 풀고, 한 판의 서명을 다른 판이 확인
// - 무작위 1000번: 같은 열쇠·nonce·일회용 열쇠로 잠근 결과가 글자 하나까지 같은지
// - 받는 범위: 낮은 차수의 X25519·Ed25519 열쇠, 정식이 아닌 서명, 비틀림 성분을 섞은 서명을 두 판이 똑같이 거절하는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes as nodeRandom, randomInt } from 'node:crypto';
import { ed25519, ED25519_TORSION_SUBGROUP } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import * as N from '../electron/e2ee.mjs';
import * as C from '../core/e2ee.mjs';

const V = JSON.parse(readFileSync(new URL('../../server/test/support/e2ee-vectors.json', import.meta.url), 'utf8'));
const hex = (s) => Buffer.from(s, 'hex');
const hexOf = (b) => Buffer.from(b).toString('hex');
const IMPLS = [['node', N], ['core', C]];
// 오류를 견줄 수 있는 모양으로: 던지지 않으면 결과, 던지면 오류 종류와 코드
function outcome(fn) {
  try {
    const v = fn();
    return { ok: v instanceof Uint8Array ? hexOf(v) : v };
  } catch (e) {
    return { error: e instanceof N.E2eeError || e instanceof C.E2eeError ? `E2eeError:${e.code}` : e?.constructor?.name || 'unknown' };
  }
}
async function outcomeAsync(fn) {
  try {
    const v = await fn();
    return { ok: v instanceof Uint8Array ? hexOf(v) : v };
  } catch (e) {
    return { error: e instanceof N.E2eeError || e instanceof C.E2eeError ? `E2eeError:${e.code}` : e?.constructor?.name || 'unknown' };
  }
}
const same = (fn, what) => assert.deepEqual(outcome(() => fn(C)), outcome(() => fn(N)), what);
const sameAsync = async (fn, what) => assert.deepEqual(await outcomeAsync(() => fn(C)), await outcomeAsync(() => fn(N)), what);

test('두 판이 내보내는 이름과 상수가 같음', () => {
  assert.deepEqual(Object.keys(C).sort(), Object.keys(N).sort());
  for (const k of ['KDF_N', 'KDF_MIN_N', 'KDF_MAX_N', 'PASSWORD_MIN', 'PASSWORD_MAX']) assert.equal(C[k], N[k], k);
  assert.equal(C.keyContext.roomBySpace(7, 2, 3, 1), N.keyContext.roomBySpace(7, 2, 3, 1));
});

test('고정 시험 벡터: 비밀번호 계산·열쇠 쌍·잠그기가 두 판 모두 기대 값', async () => {
  for (const [name, E] of IMPLS) {
    for (const v of [V.kdf, V.kdfKo]) {
      const r = await E.derivePasswordKeys(v.password, v.salt, v.N);
      assert.equal(r.loginKey, v.loginKey, name);
      assert.equal(hexOf(r.unlockKey), v.unlockKey, name);
    }
    assert.equal((await E.derivePasswordKeys(V.kdfKo.password.normalize('NFD'), V.kdfKo.salt, V.kdfKo.N)).loginKey, V.kdfKo.loginKey, name);
    assert.equal(E.publicKeyOf(hex(V.pairs.alicePrivate)), V.pairs.alicePublic, name);
    assert.equal(E.publicKeyOf(hex(V.pairs.bobPrivate)), V.pairs.bobPublic, name);
    const nonce = hex(V.lock.nonce);
    assert.equal(E.lockPrivateKey(hex(V.pairs.alicePrivate), hex(V.kdf.unlockKey), V.pairs.alicePublic, { nonce }), V.lock.locked, name);
    assert.equal(hexOf(E.unlockPrivateKey(V.lock.locked, hex(V.kdf.unlockKey), V.pairs.alicePublic)), V.pairs.alicePrivate, name);
    assert.equal(E.sealKey(hex(V.seal.key), V.pairs.bobPublic, V.seal.context, { ephemeralPrivateKey: hex(V.pairs.alicePrivate), nonce: hex(V.seal.nonce) }), V.seal.sealed, name);
    assert.equal(hexOf(E.openKey(V.seal.sealed, hex(V.pairs.bobPrivate), V.seal.context)), V.seal.key, name);
    assert.equal(E.wrapKey(hex(V.seal.key), hex(V.wrap.spaceKey), V.wrap.context, { nonce }), V.wrap.wrapped, name);
    assert.equal(hexOf(E.unwrapKey(V.wrap.wrapped, hex(V.wrap.spaceKey), V.wrap.context)), V.seal.key, name);
    assert.equal(E.encryptText(hex(V.seal.key), V.text.text, V.text.about, { nonce }), V.text.sealed, name);
    assert.equal(E.decryptText(hex(V.seal.key), V.text.sealed, V.text.about), V.text.text, name);
    assert.equal(hexOf(E.encryptBytes(hex(V.seal.key), hex(V.bytes.dataHex), V.bytes.about, { nonce })), V.bytes.blobHex, name);
    assert.equal(hexOf(await E.encryptBytesAsync(hex(V.seal.key), hex(V.bytes.dataHex), V.bytes.about, { nonce })), V.bytes.blobHex, name);
    assert.equal(hexOf(await E.decryptBytesAsync(hex(V.seal.key), hex(V.bytes.blobHex), V.bytes.about)), V.bytes.dataHex, name);
  }
});

// RFC 8032 7.1 의 시험 1·2(메시지는 빈 글과 "r"(0x72))
const RFC8032 = [
  { seed: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', pub: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', msg: '',
    sig: 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b' },
  { seed: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb', pub: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c', msg: 'r',
    sig: '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00' },
];

test('고정 시험 벡터: Ed25519 서명이 RFC 8032 값과 같고 두 판이 서로 확인', () => {
  for (const v of RFC8032) {
    for (const [name, E] of IMPLS) {
      const pub = Buffer.from(v.pub, 'hex').toString('base64url');
      assert.equal(E.signPublicKeyOf(hex(v.seed)), pub, name);
      assert.equal(hexOf(Buffer.from(E.sign(hex(v.seed), v.msg), 'base64url')), v.sig, name);
      assert.equal(E.verify(pub, v.msg, Buffer.from(v.sig, 'hex').toString('base64url')), true, name);
      assert.equal(E.verify(pub, v.msg + 'x', Buffer.from(v.sig, 'hex').toString('base64url')), false, name);
    }
  }
});

test('서로 풀기: 한 판이 만든 계정 값·잠근 값을 다른 판이 풂', async () => {
  for (const [[an, A], [bn, B]] of [[IMPLS[0], IMPLS[1]], [IMPLS[1], IMPLS[0]]]) {
    const made = await A.passwordBundle('first-password-1', { N: A.KDF_MIN_N });
    const keys = await B.derivePasswordKeys('first-password-1', made.upload.kdfSalt, made.upload.kdfN);
    assert.equal(keys.loginKey, made.upload.loginKey, `${an}→${bn}`);
    assert.equal(hexOf(B.unlockPrivateKey(made.upload.encPrivateKey, keys.unlockKey, made.upload.publicKey)), hexOf(made.privateKey));
    assert.equal(hexOf(B.unlockSignKey(made.upload.encSignKey, keys.unlockKey, made.upload.signPublicKey)), hexOf(made.signKey));
    const room = A.newKey();
    const sealed = A.sealKey(room, made.upload.publicKey, A.keyContext.room(3, 1));
    assert.equal(hexOf(B.openKey(sealed, made.privateKey, B.keyContext.room(3, 1))), hexOf(room));
    const about = { roomId: 3, kind: 'chat', keyVersion: 1 };
    assert.equal(B.decryptText(room, A.encryptText(room, '안녕하세요 👋', about), about), '안녕하세요 👋');
    assert.equal(hexOf(B.decryptBytes(room, A.encryptBytes(room, hex('00ff10'), about), about)), '00ff10');
    assert.deepEqual(B.openTrust(made.privateKey, 5, 9, A.sealTrust(made.privateKey, 5, 9, { a: [1, '둘'] })), { a: [1, '둘'] });
    const sig = A.sign(made.signKey, 'grant|x');
    assert.equal(B.verify(made.upload.signPublicKey, 'grant|x', sig), true);
    assert.equal(B.verify(made.upload.signPublicKey, 'grant|y', sig), false);
    const prev = A.newKey();
    const proof = A.chainProof(prev, { kind: 'room', targetId: 3, version: 2, prev: 1 }, room);
    assert.equal(B.checkChainProof(proof, prev, { kind: 'room', targetId: 3, version: 2, prev: 1 }, room), true);
    assert.equal(B.checkChainProof(proof, room, { kind: 'room', targetId: 3, version: 2, prev: 1 }, room), false);
  }
});

const KINDS = ['chat', 'question', 'msg.chat', 'file', 'task', 'room.guide', 'stage.pass', 'local.chats'];
const pick = (list) => list[randomInt(list.length)];
const randomText = () => {
  const pieces = ['', 'a', '한글', '👋', '\n', ' ', '\u0000', '\ud800', 'é', 'é', 'ohabout', '|', '.', '="'];
  let s = '';
  for (let i = randomInt(12); i > 0; i -= 1) s += Math.random() < 0.5 ? pick(pieces) : nodeRandom(randomInt(1, 20)).toString('latin1');
  return s;
};
const randomId = () => (Math.random() < 0.1 ? Number.MAX_SAFE_INTEGER - randomInt(3) : randomInt(1, 1e6));

test('무작위 1000번: 같은 열쇠·nonce·일회용 열쇠로 같은 결과, 서로 풀림', async () => {
  for (let i = 0; i < 1000; i += 1) {
    const key = nodeRandom(32);
    const other = nodeRandom(32);
    const nonce = nodeRandom(12);
    const priv = nodeRandom(32);
    const eph = nodeRandom(32);
    const seed = nodeRandom(32);
    const text = randomText();
    const bytes = nodeRandom(randomInt(0, 600));
    const about = { roomId: randomId(), kind: pick(KINDS), keyVersion: randomId() };
    const pub = N.publicKeyOf(priv);
    assert.equal(C.publicKeyOf(priv), pub);
    const signPub = N.signPublicKeyOf(seed);
    assert.equal(C.signPublicKeyOf(seed), signPub);
    const sealedText = N.encryptText(key, text, about, { nonce });
    assert.equal(C.encryptText(key, text, about, { nonce }), sealedText);
    assert.equal(C.decryptText(key, sealedText, about), N.decryptText(key, sealedText, about));
    const blob = N.encryptBytes(key, bytes, about, { nonce });
    assert.equal(hexOf(C.encryptBytes(key, bytes, about, { nonce })), hexOf(blob));
    assert.equal(hexOf(await C.encryptBytesAsync(key, bytes, about, { nonce })), hexOf(blob));
    assert.equal(hexOf(C.decryptBytes(key, blob, about)), hexOf(bytes));
    assert.equal(hexOf(await C.decryptBytesAsync(key, blob, about)), hexOf(bytes));
    const context = Math.random() < 0.5 ? N.keyContext.room(about.roomId, about.keyVersion) : N.keyContext.space(about.roomId, about.keyVersion);
    const sealed = N.sealKey(key, pub, context, { ephemeralPrivateKey: eph, nonce });
    assert.equal(C.sealKey(key, pub, context, { ephemeralPrivateKey: eph, nonce }), sealed);
    assert.equal(hexOf(C.openKey(sealed, priv, context)), hexOf(key));
    assert.equal(hexOf(N.openKey(C.sealKey(key, pub, context), priv, context)), hexOf(key));
    assert.equal(C.wrapKey(key, other, context, { nonce }), N.wrapKey(key, other, context, { nonce }));
    assert.equal(C.lockPrivateKey(priv, key, pub, { nonce }), N.lockPrivateKey(priv, key, pub, { nonce }));
    assert.equal(C.lockSignKey(seed, key, signPub, { nonce }), N.lockSignKey(seed, key, signPub, { nonce }));
    assert.equal(C.sealTrust(priv, about.roomId, about.keyVersion, { text }, { nonce }), N.sealTrust(priv, about.roomId, about.keyVersion, { text }, { nonce }));
    const signature = N.sign(seed, text);
    assert.equal(C.sign(seed, text), signature);
    assert.equal(C.verify(signPub, text, signature), true);
    assert.equal(C.verify(signPub, text + '.', signature), N.verify(signPub, text + '.', signature));
    const chain = { kind: pick(['room', 'space']), targetId: about.roomId, version: randomId(), prev: randomId() };
    assert.equal(C.chainProof(other, chain, key), N.chainProof(other, chain, key));
    assert.equal(C.keyFingerprint(key), N.keyFingerprint(key));
    assert.equal(C.bundleFingerprint(pub, signPub), N.bundleFingerprint(pub, signPub));
    assert.equal(C.sha256Hex(bytes), N.sha256Hex(bytes));
    assert.equal(C.sha256Hex(text), N.sha256Hex(text));
    assert.equal(await C.sha256HexAsync(bytes), N.sha256Hex(bytes));
    assert.equal(C.toBase64url(bytes), N.toBase64url(bytes));
    // 아무 32바이트나 공개 열쇠로 써 봄: 받는지가 두 판에서 같음
    const anyKey = nodeRandom(32).toString('base64url');
    assert.equal(C.isPublicKey(anyKey), N.isPublicKey(anyKey));
    assert.equal(C.isSignPublicKey(anyKey), N.isSignPublicKey(anyKey));
    assert.equal(C.verify(anyKey, text, signature), N.verify(anyKey, text, signature));
  }
});

test('base64url 풀기: Node 의 Buffer.from(text, "base64url") 과 같은 결과(모르는 글자·= ·끝 글자)', () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_+/= .\n!%가';
  for (let i = 0; i < 5000; i += 1) {
    let s = '';
    for (let n = randomInt(0, 60); n > 0; n -= 1) s += alphabet[randomInt(alphabet.length)];
    assert.equal(hexOf(C.fromBase64url(s)), hexOf(N.fromBase64url(s)), JSON.stringify(s));
  }
  for (const s of ['', 'a', 'ab', 'abc', 'abcd', 'ab=cd', '====', null, undefined, 12]) assert.equal(hexOf(C.fromBase64url(s)), hexOf(N.fromBase64url(s)));
});

test('받는 범위: 낮은 차수의 X25519 공개 열쇠(정식이 아닌 표기 포함)를 두 판이 똑같이 거절', () => {
  const p = 2n ** 255n - 19n;
  const le = (n) => {
    const out = Buffer.alloc(32);
    for (let i = 0; i < 32; i += 1) out[i] = Number((n >> BigInt(8 * i)) & 255n);
    return out;
  };
  const low = [0n, 1n, p - 1n, 325606250916557431795983626356110631294008115727848805560023387167927233504n, 39382357235489614581723060781553021112529911719440698176882885853963445705823n];
  const values = [];
  for (const u of low) {
    values.push(le(u));
    if (u + p < 2n ** 255n) values.push(le(u + p)); // 정식이 아닌 표기(p 를 더함)
    const top = le(u);
    top[31] |= 0x80; // 맨 위 비트(계산에서 버리는 비트)를 켠 것
    values.push(top);
  }
  for (const v of values) {
    const text = v.toString('base64url');
    assert.equal(N.isPublicKey(text), false, v.toString('hex'));
    assert.equal(C.isPublicKey(text), false, v.toString('hex'));
    same((E) => E.openKey(`v1.${text}.${Buffer.alloc(12).toString('base64url')}.${Buffer.alloc(48).toString('base64url')}`, nodeRandom(32), 'room:1:v1'), v.toString('hex'));
  }
  // 정식이 아닌 표기라도 낮은 차수가 아니면 둘 다 받음(p+9 = 9)
  assert.equal(N.isPublicKey(le(p + 9n).toString('base64url')), true);
  assert.equal(C.isPublicKey(le(p + 9n).toString('base64url')), true);
});

test('받는 범위: 낮은 차수의 Ed25519 열쇠, S 가 L 이상인 서명, 비틀림 성분을 섞은 서명을 두 판이 똑같이 거절', () => {
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  const le = (n) => {
    const out = Buffer.alloc(32);
    for (let i = 0; i < 32; i += 1) out[i] = Number((n >> BigInt(8 * i)) & 255n);
    return out;
  };
  const fromLe = (b) => b.reduceRight((n, x) => (n << 8n) | BigInt(x), 0n);
  const seed = nodeRandom(32);
  const pub = N.signPublicKeyOf(seed);
  const sig = Buffer.from(N.sign(seed, 'msg'), 'base64url');
  // S 에 L 을 더한 서명(같은 값의 정식이 아닌 표기)
  const big = Buffer.concat([sig.subarray(0, 32), le(fromLe(sig.subarray(32)) + L)]).toString('base64url');
  assert.equal(N.verify(pub, 'msg', big), false);
  assert.equal(C.verify(pub, 'msg', big), false);
  // 낮은 차수의 공개 서명 열쇠와 그 다른 표기
  for (const t of ED25519_TORSION_SUBGROUP) {
    const text = Buffer.from(t, 'hex').toString('base64url');
    assert.equal(N.isSignPublicKey(text), C.isSignPublicKey(text), t);
    assert.equal(C.isSignPublicKey(text), false, t);
  }
  // 비틀림 성분을 섞은 서명: R' = R + T(차수 8 의 점)로 바꾸고 S' 를 그에 맞게 다시 계산. cofactor 를 곱한 식으로는 맞지만 곱하지 않은 식으로는 틀립니다.
  // OpenSSL(node:crypto)은 거절하고 noble 의 zip215:false 만으로는 받으므로, 방 핵심 판은 곱하지 않은 식도 확인해 Node 와 같게 거절해야 합니다.
  const { scalar, pointBytes } = ed25519.utils.getExtendedPublicKey(seed);
  const r = fromLe(nodeRandom(32)) % L;
  const T = ed25519.Point.fromHex(ED25519_TORSION_SUBGROUP[1]);
  const R2 = ed25519.Point.BASE.multiply(r).add(T).toBytes();
  const msg = Buffer.from('msg');
  const k = fromLe(Buffer.from(sha512(Buffer.concat([R2, pointBytes, msg])))) % L;
  const S2 = (r + k * scalar) % L;
  const torsion = Buffer.concat([R2, le(S2)]);
  assert.equal(ed25519.verify(torsion, msg, pointBytes, { zip215: false }), true, 'noble 의 기본 확인은 받는 서명');
  assert.equal(N.verify(pub, 'msg', torsion.toString('base64url')), false, 'node:crypto 는 거절');
  assert.equal(C.verify(pub, 'msg', torsion.toString('base64url')), false, '방 핵심 판도 거절');
});

test('잘못된 입력: 두 판이 같은 오류 코드를 냄(변조·모양·길이·번호)', async () => {
  const key = nodeRandom(32);
  const about = { roomId: 7, kind: 'chat', keyVersion: 2 };
  const sealed = N.encryptText(key, 'hello', about);
  const blob = N.encryptBytes(key, Buffer.from('file'), about);
  const flip = (t, at) => t.slice(0, at) + (t[at] === 'A' ? 'B' : 'A') + t.slice(at + 1);
  const cases = [
    (E) => E.decryptText(key, flip(sealed, sealed.length - 3), about),
    (E) => E.decryptText(key, sealed, { ...about, roomId: 8 }),
    (E) => E.decryptText(key, sealed, { ...about, kind: 'a|b' }),
    (E) => E.decryptText(key, sealed, { ...about, keyVersion: 0 }),
    (E) => E.decryptText(key, 'plain', about),
    (E) => E.decryptText(key, 'v1.!!.??', about),
    (E) => E.decryptText(key, sealed.slice(0, 10), about),
    (E) => E.decryptText(Buffer.alloc(16), sealed, about),
    (E) => E.decryptText('key', sealed, about),
    (E) => E.encryptText(Buffer.alloc(16), 'x', about),
    (E) => E.encryptText(key, 'x', about, { nonce: Buffer.alloc(8) }),
    (E) => E.decryptBytes(key, blob.subarray(0, 20), about),
    (E) => E.decryptBytes(key, Buffer.concat([blob, Buffer.from([1])]), about),
    (E) => E.unlockPrivateKey('v2.a.b', key, 'x'),
    (E) => E.openKey('v1.a.b', key, 'room:1:v1'),
    (E) => E.openKey(N.sealKey(key, N.generateKeyPair().publicKey, 'room:1:v1'), key, 'room:1:v1'),
    (E) => E.openKey(N.sealKey(key, N.publicKeyOf(key), 'room:1:v1'), Buffer.alloc(31), 'room:1:v1'),
    (E) => E.sealKey(Buffer.alloc(16), N.publicKeyOf(key), 'room:1:v1'),
    (E) => E.sealKey(key, 'short', 'room:1:v1'),
    (E) => E.keyContext.room(0, 1),
    (E) => E.grantMessage.user({ kind: 'x', targetId: 1, version: 1, userId: 1, publicKey: 'p', by: 1, wrapped: 'w' }),
    (E) => E.grantMessage.shared({ roomId: 1, version: 1, spaceId: 1, spaceKeyVersion: 1, by: 1, prev: -1, wrapped: 'w' }),
    (E) => E.chainProof(key, { kind: 'room', targetId: 1, version: 1, prev: 0 }, key),
    (E) => E.checkChainProof('x', key, { kind: 'room', targetId: 1, version: 2, prev: 1 }, key),
    (E) => E.checkPassword('five5'),
    (E) => E.checkPassword('x'.repeat(201)),
    (E) => E.checkPassword('me@example.com', 'ME@example.com'),
    (E) => E.checkPassword('longenough', '', '새 비밀번호', 12),
    (E) => E.openTrust(key, 1, 1, N.sealTrust(key, 1, 2, {})),
    (E) => E.unwrapKey(N.wrapKey(key, key, 'c'), key, 'd'),
    (E) => E.verify(null, 'x', 'y'),
    (E) => E.isPublicKey(12),
    (E) => E.publicKeyOf(Buffer.alloc(10)),
    (E) => E.signPublicKeyOf(new Uint8Array(32)),
    (E) => E.unlockSignKey(N.lockSignKey(key, key, N.signPublicKeyOf(key)), key, N.signPublicKeyOf(nodeRandom(32))),
  ];
  for (const [i, fn] of cases.entries()) same(fn, `경우 ${i}`);
  await sameAsync((E) => E.decryptBytesAsync(key, blob, { ...about, roomId: 9 }), '비동기 풀기: 다른 방');
  await sameAsync((E) => E.decryptBytesAsync(key, blob.subarray(0, 27), about), '비동기 풀기: 짧음');
  await sameAsync((E) => E.decryptBytesAsync(Buffer.alloc(3), blob, about), '비동기 풀기: 열쇠 길이');
  await sameAsync((E) => E.encryptBytesAsync(Buffer.alloc(3), blob, about), '비동기 잠그기: 열쇠 길이');
  await sameAsync((E) => E.encryptBytesAsync(key, blob, { ...about, kind: '' }), '비동기 잠그기: 종류');
  await sameAsync((E) => E.derivePasswordKeys('x', 'zz', 16384), '소금값 모양');
  await sameAsync((E) => E.derivePasswordKeys('x', 'a'.repeat(32), 20000), '세기');
  await sameAsync((E) => E.passwordBundle('pw', { privateKey: key }), '열쇠 하나만');
});

test('새 계정의 세기(N=131072)로 계산한 로그인용 값·열쇠 푸는 값이 두 판에서 같음', async () => {
  const salt = N.newSalt();
  const [c, n] = [await C.derivePasswordKeys('correct horse 비밀번호', salt), await N.derivePasswordKeys('correct horse 비밀번호', salt)];
  assert.equal(c.loginKey, n.loginKey);
  assert.equal(hexOf(c.unlockKey), hexOf(n.unlockKey));
});

test('큰 첨부(20MB): 비동기 경로로 잠그고 푼 값이 node:crypto 판과 같음', async () => {
  const key = nodeRandom(32);
  const nonce = nodeRandom(12);
  const about = { roomId: 3, kind: 'file', keyVersion: 1 };
  const data = nodeRandom(20 * 1024 * 1024);
  const blob = N.encryptBytes(key, data, about, { nonce });
  const ours = await C.encryptBytesAsync(key, data, about, { nonce });
  assert.ok(Buffer.from(ours).equals(blob));
  assert.ok(Buffer.from(await C.decryptBytesAsync(key, blob, about)).equals(data));
  const bad = Buffer.from(blob);
  bad[bad.length - 1] ^= 1;
  await assert.rejects(C.decryptBytesAsync(key, bad, about), { code: 'decrypt_failed' });
});

test('초대 링크: 두 판이 같은 비밀값에서 같은 토큰·열쇠·서명 대상을 내고, 서버가 만든 토큰과 섞이지 않음', () => {
  const seen = new Set();
  for (let i = 0; i < 100; i += 1) {
    const secret = (i % 2 ? N : C).newInviteSecret(), random = nodeRandom(32).toString('base64url');
    assert.deepEqual([C.isInviteSecret(secret), N.isInviteSecret(secret), secret.length], [true, true, 43]);
    assert.deepEqual([C.isInviteSecret(random), N.isInviteSecret(random)], [false, false]);
    same((E) => Object.entries(E.inviteKeys(secret)).map(([name, x]) => [name, typeof x === 'string' ? x : hexOf(x)]));
    const k = N.inviteKeys(secret);
    for (const x of [k.token, k.signKey, k.linkKey, k.boxPrivate, k.boxKey]) { assert.ok(!seen.has(x) && x !== secret); seen.add(x); }
    assert.equal(N.isInviteSecret(k.token) && k.token === secret, false);
    // 뽑은 쌍이 서로 맞는지
    assert.ok(C.verify(k.linkKey, '확인', N.sign(k.signKey, '확인')));
    const key = N.newKey(), context = N.keyContext.room(1, 1);
    assert.deepEqual(Buffer.from(C.openKey(N.sealKey(key, k.boxKey, context), k.boxPrivate, context)), Buffer.from(key));
  }
  const p = { serverId: 'a'.repeat(32), kind: 'room', targetId: 3, version: 2, top: 3, expiresAt: 1800000000000, linkKey: 'L', boxKey: 'B', by: 4, publicKey: 'P', signPublicKey: 'S' };
  same((E) => E.inviteText.pass(p));
  same((E) => E.inviteText.made(E.inviteText.pass(p), '[[1,"가"]]'));
  same((E) => E.inviteText.use({ ...p, userId: 9 }));
});
