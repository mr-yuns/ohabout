// 원격 내 AI 의 자기 잠금(app/core/remote.mjs): 같은 사용자의 폰·Mac 만 풀고, 변조·방향 섞기·번호/시각 바꾸기·재전송을 거절하는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { RemoteReplay, REMOTE_DIR, isRemoteId, newRemoteId, openFromSelf, openSigned, sealSigned, sealToSelf } from '../core/remote.mjs';
import * as core from '../core/index.mjs';

const pair = e2ee.generateKeyPair();
const me = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey };
const other = (() => { const p = e2ee.generateKeyPair(); return { userId: 8, publicKey: p.publicKey, privateKey: p.privateKey }; })();
const AT = 1_800_000_000_000;
const code = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code || e.name; } };

test('폰이 잠근 요청을 같은 사용자의 Mac 이 풀고, 서버가 보는 body 에는 평문이 없음', () => {
  const req = { op: 'solo.send', args: { key: 'claude:abc', text: '비밀 프로젝트 질문' } };
  const { id, body } = sealToSelf(req, { userId: me.userId, publicKey: me.publicKey }, { dir: REMOTE_DIR.toMac, at: AT });
  assert.ok(isRemoteId(id));
  assert.ok(!body.includes('비밀') && !body.includes('solo.send') && !body.includes(me.publicKey));
  const out = openFromSelf(body, me, { id, dir: REMOTE_DIR.toMac, now: AT + 1000 });
  assert.deepEqual(out.value, req);
  assert.equal(out.at, AT);
  assert.equal(core.sealToSelf, sealToSelf, 'index 에서도 내보냄');
});

test('다른 사용자의 열쇠·바뀐 번호·바뀐 사용자 번호로는 풀리지 않음', () => {
  const { id, body } = sealToSelf({ a: 1 }, me, { dir: 'p2m', at: AT });
  assert.equal(code(() => openFromSelf(body, other, { id, dir: 'p2m', now: AT })), 'decrypt_failed');
  assert.equal(code(() => openFromSelf(body, me, { id: newRemoteId(), dir: 'p2m', now: AT })), 'decrypt_failed');
  assert.equal(code(() => openFromSelf(body, { ...me, userId: 9 }, { id, dir: 'p2m', now: AT })), 'decrypt_failed');
});

test('변조: 본문·열쇠·시각의 한 글자를 바꾸거나 다른 메시지의 본문과 바꿔 끼우면 거절', () => {
  const a = sealToSelf({ op: 'info' }, me, { dir: 'p2m', at: AT });
  const b = sealToSelf({ op: 'solo.stop', args: { key: 'x' } }, me, { dir: 'p2m', at: AT });
  const flip = (s, i) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
  assert.notEqual(code(() => openFromSelf(flip(a.body, a.body.length - 3), me, { id: a.id, dir: 'p2m', now: AT })), 'ok');
  const k = a.body.split('.');
  assert.notEqual(code(() => openFromSelf([...k.slice(0, 5), flip(k[5], 3), ...k.slice(6)].join('.'), me, { id: a.id, dir: 'p2m', now: AT })), 'ok');
  // 본문만 b 의 것으로(열쇠는 a 의 것)
  const swapped = [...k.slice(0, 7), ...b.body.split('.').slice(7)].join('.');
  assert.equal(code(() => openFromSelf(swapped, me, { id: a.id, dir: 'p2m', now: AT })), 'decrypt_failed');
  // 시각만 바꿈(허용 범위 안)
  const moved = [k[0], k[1], String(AT + 1), ...k.slice(3)].join('.');
  assert.equal(code(() => openFromSelf(moved, me, { id: a.id, dir: 'p2m', now: AT })), 'decrypt_failed');
  assert.equal(code(() => openFromSelf('r1.p2m.1.x', me, { id: a.id, dir: 'p2m', now: AT })), 'bad_format');
  assert.equal(code(() => openFromSelf(123, me, { id: a.id, dir: 'p2m', now: AT })), 'bad_format');
});

test('방향 섞기: 폰이 보낸 요청을 폰에 되돌려 보내면(Mac 의 이벤트인 척) 거절, 방향 글자를 바꿔도 거절', () => {
  const a = sealToSelf({ t: 'result' }, me, { dir: 'p2m', at: AT });
  assert.equal(code(() => openFromSelf(a.body, me, { id: a.id, dir: 'm2p', now: AT })), 'wrong_direction');
  const relabeled = a.body.replace(/^r1\.p2m\./, 'r1.m2p.');
  assert.equal(code(() => openFromSelf(relabeled, me, { id: a.id, dir: 'm2p', now: AT })), 'decrypt_failed');
  assert.equal(code(() => sealToSelf({}, me, { dir: 'sideways' })), 'bad_format');
});

test('시각: 5분보다 오래됐거나 앞선 메시지는 거절', () => {
  const a = sealToSelf({ op: 'info' }, me, { dir: 'p2m', at: AT });
  assert.equal(code(() => openFromSelf(a.body, me, { id: a.id, dir: 'p2m', now: AT + 5 * 60e3 + 1 })), 'stale');
  assert.equal(code(() => openFromSelf(a.body, me, { id: a.id, dir: 'p2m', now: AT - 5 * 60e3 - 1 })), 'stale');
  assert.equal(code(() => openFromSelf(a.body, me, { id: a.id, dir: 'p2m', now: AT + 5 * 60e3 })), 'ok');
});

test('재전송: 같은 번호는 한 번만 받고, 기억 시간이 지난 번호는 잊음(그때는 시각 확인이 막음)', () => {
  let t = AT;
  const r = new RemoteReplay({ now: () => t });
  const id = newRemoteId();
  assert.equal(r.accept(id), true);
  assert.equal(r.accept(id), false);
  t += 10 * 60e3 + 1;
  assert.equal(r.accept(newRemoteId()), true);
  assert.equal(r.seen.has(id), false);
  const small = new RemoteReplay({ max: 3, now: () => t });
  for (let i = 0; i < 5; i++) small.accept(`id-number-${i}`);
  assert.equal(small.seen.size, 3);
});

test('메시지 번호 모양: 8~64자의 base64url 글자만', () => {
  assert.ok(isRemoteId(newRemoteId()));
  for (const bad of ['short', 'a'.repeat(65), 'has space!', 12345678, null]) assert.equal(isRemoteId(bad), false, String(bad));
  assert.equal(code(() => sealToSelf({}, me, { dir: 'p2m', id: 'bad id' })), 'bad_format');
  assert.equal(code(() => sealToSelf({}, { userId: 0, publicKey: me.publicKey }, { dir: 'p2m' })), 'bad_key');
});

// ---------- 보낸 기기의 서명
const sk = e2ee.generateSignKeyPair();
const signer = { ...me, signKey: sk.signKey, signPublicKey: sk.signPublicKey };
const req = { op: 'solo.send', args: { key: 'claude:abc', text: '질문', n: [1, { b: 2, a: 1 }] } };

test('서명: 만들고 확인하면 값이 그대로 오고(서명 칸은 빠짐) 보낸·받는 기기가 나옴, 서버가 보는 body 에 서명·열쇠 평문이 없음', () => {
  const { id, body } = sealSigned(req, signer, { dir: 'p2m', from: 'phone-1', to: 'mac-1', at: AT });
  // Random base64url ciphertext can contain the three letters sig. Check the actual JSON field.
  assert.equal(body.split('.').length, 10);
  assert.ok(!body.includes(sk.signPublicKey) && !body.includes('"sig"'));
  const out = openSigned(body, signer, { id, dir: 'p2m', now: AT + 1000 });
  assert.deepEqual(out, { value: req, at: AT, signed: true, from: 'phone-1', to: 'mac-1' });
  assert.equal(core.sealSigned, sealSigned, 'index 에서도 내보냄');
});

test('서명: 서명 열쇠가 없는 쪽은 서명할 수 없고, 모양이 맞지 않는 값·기기 번호는 거절', () => {
  assert.equal(code(() => sealSigned(req, me, { dir: 'p2m' })), 'locked');
  assert.equal(code(() => sealSigned([1], signer, { dir: 'p2m' })), 'bad_format');
  assert.equal(code(() => sealSigned({ ...req, s: 1 }, signer, { dir: 'p2m' })), 'bad_format');
  assert.equal(code(() => sealSigned(req, signer, { dir: 'p2m', to: 'a|b' })), 'bad_format');
});

test('서명 없는 값: 풀리긴 하지만 signed:false (받을지는 받는 쪽이 정함)', () => {
  const { id, body } = sealToSelf(req, me, { dir: 'p2m', at: AT });
  assert.deepEqual(openSigned(body, signer, { id, dir: 'p2m', now: AT }), { value: req, at: AT, signed: false, from: '', to: '' });
});

test('서명 위조: 다른 서명 열쇠·다른 사용자·서명 칸 바꿔 끼우기·지어낸 서명은 던짐', () => {
  const a = sealSigned(req, signer, { dir: 'p2m', from: 'p', to: 'm', at: AT });
  const evil = e2ee.generateSignKeyPair();
  const forged = sealSigned(req, { ...me, ...evil }, { dir: 'p2m', from: 'p', to: 'm', at: AT });
  assert.equal(code(() => openSigned(forged.body, signer, { id: forged.id, dir: 'p2m', now: AT })), 'bad_signature', '다른 서명 열쇠');
  // 받는 쪽이 서버가 알려 준 열쇠(공격자 것)를 쓰면 통과해 버리므로, 확인은 보관소의 내 서명 열쇠로만 한다: 열쇠가 다르면 거절
  assert.equal(code(() => openSigned(a.body, { ...signer, signPublicKey: evil.signPublicKey }, { id: a.id, dir: 'p2m', now: AT })), 'bad_signature');
  assert.equal(code(() => openSigned(a.body, { ...signer, signPublicKey: undefined }, { id: a.id, dir: 'p2m', now: AT })), 'bad_signature', '확인할 열쇠가 없으면 통과시키지 않음');
  const fake = sealToSelf({ ...req, s: { v: 1, from: 'p', to: 'm', sig: e2ee.sign(sk.signKey, 'other text') } }, me, { dir: 'p2m', at: AT });
  assert.equal(code(() => openSigned(fake.body, signer, { id: fake.id, dir: 'p2m', now: AT })), 'bad_signature', '다른 글에 한 서명');
  for (const s of [{ v: 2, from: 'p', to: 'm', sig: 'x' }, { v: 1, from: 'p', to: 'm' }, { v: 1, from: 5, to: 'm', sig: 'x' }, 'x', null]) {
    const w = sealToSelf({ ...req, s }, me, { dir: 'p2m', at: AT });
    assert.equal(code(() => openSigned(w.body, signer, { id: w.id, dir: 'p2m', now: AT })), 'bad_signature');
  }
});

test('서명 범위: 같은 서명 칸을 다른 값·기기 번호·방향·메시지 번호·시각·사용자 자리로 옮겨 붙이면 거절', () => {
  const base = { dir: 'p2m', from: 'p', to: 'm', at: AT, id: newRemoteId() };
  // 진짜 서명 칸을 꺼냅니다. 공개 열쇠를 아는 누구나(서버 포함) 이 칸을 다른 값에 붙여 다시 잠글 수 있어요.
  const real = sealSigned(req, signer, base);
  const { s } = openFromSelf(real.body, me, { id: real.id, dir: 'p2m', now: AT }).value;
  const attempt = (value, o = {}, viewer = signer) => {
    const w = sealToSelf(value, me, { ...base, ...o });
    return code(() => openSigned(w.body, viewer, { id: o.id ?? base.id, dir: o.dir ?? 'p2m', now: AT }));
  };
  assert.equal(attempt({ ...req, s }), 'ok', '원래 자리에서는 통과');
  assert.equal(attempt({ ...req, args: { ...req.args, text: '바꾼 질문' }, s }), 'bad_signature', '본문 바꿈');
  assert.equal(attempt({ ...req, s: { ...s, to: 'other-mac' } }), 'bad_signature', '받는 기기 바꿈');
  assert.equal(attempt({ ...req, s: { ...s, from: 'other-phone' } }), 'bad_signature', '보낸 기기 바꿈');
  assert.equal(attempt({ ...req, s }, { id: newRemoteId() }), 'bad_signature', '메시지 번호 바꿈');
  assert.equal(attempt({ ...req, s }, { at: AT + 1000 }), 'bad_signature', '시각 바꿈');
  assert.equal(attempt({ ...req, s }, { dir: 'm2p' }), 'bad_signature', '방향 바꿈');
  assert.equal(attempt({ ...req, s }, {}, { ...signer, userId: 9 }), 'decrypt_failed', '다른 사용자');
});

test('서명: 시각이 허용 범위 밖이면 서명이 맞아도 거절, 키 순서가 달라도 같은 값이면 확인됨', () => {
  const a = sealSigned(req, signer, { dir: 'p2m', at: AT });
  assert.equal(code(() => openSigned(a.body, signer, { id: a.id, dir: 'p2m', now: AT + 6 * 60e3 })), 'stale');
  const reordered = { args: { n: [1, { a: 1, b: 2 }], text: '질문', key: 'claude:abc' }, op: 'solo.send' };
  const { value } = openFromSelf(a.body, me, { id: a.id, dir: 'p2m', now: AT });
  const w = sealToSelf({ ...reordered, s: value.s }, me, { dir: 'p2m', id: a.id, at: AT });
  assert.equal(openSigned(w.body, signer, { id: a.id, dir: 'p2m', now: AT }).signed, true);
});

test('서명이 있어도 재전송은 RemoteReplay 로 막음(같은 번호는 한 번만)', () => {
  const r = new RemoteReplay({ now: () => AT });
  const a = sealSigned(req, signer, { dir: 'p2m', at: AT });
  assert.equal(openSigned(a.body, signer, { id: a.id, dir: 'p2m', now: AT }).signed, true);
  assert.equal(r.accept(a.id), true);
  assert.equal(r.accept(a.id), false);
});

test('서명: JSON 으로 바뀌는 값(Date·undefined)도 서명한 값과 받는 쪽이 푼 값이 같아 확인됨', () => {
  const when = new Date('2026-12-06T00:00:00Z');
  const a = sealSigned({ op: 'x', args: { when, skip: undefined, n: 1 } }, signer, { dir: 'p2m', at: AT });
  const out = openSigned(a.body, signer, { id: a.id, dir: 'p2m', now: AT });
  assert.equal(out.signed, true);
  assert.deepEqual(out.value, { op: 'x', args: { when: '2026-12-06T00:00:00.000Z', n: 1 } });
});
