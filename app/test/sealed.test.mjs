// 나만 읽는 잠긴 값(app/core/sealed.mjs, docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 같은 사용자의 기기만 풀고, 5분이 지나도 풀리며(시각 검사 없음),
// 다른 사용자·키·판으로 바꿔 끼우면 거절하고, 서버가 낮은 판을 주면(되돌리기) 받지 않아요. 409 를 받으면 합쳐 다시 보내요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { isSealedKey, loadSealed, openAtRest, revAcceptable, saveSealed, sealAtRest, sealedHead, SEALED_BODY_MAX } from '../core/sealed.mjs';

const pair = e2ee.generateKeyPair();
const me = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey };
const other = (() => { const p = e2ee.generateKeyPair(); return { userId: 8, publicKey: p.publicKey, privateKey: p.privateKey }; })();
const code = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code || e.name; } };
const KEY = 'botmem:12';

test('내 공개 열쇠로 잠그면 같은 사용자만 풀고, 서버가 보는 body 에는 평문이 없어요', () => {
  const value = { v: 1, roomId: 12, lines: [{ id: 'abcdefgh', text: '점심은 김밥천국으로 정했어요', src: [3], at: '2026-11-30T01:00:00.000Z', by: 'bot' }] };
  const body = sealAtRest(value, { userId: me.userId, publicKey: me.publicKey }, { key: KEY, rev: 3 });
  assert.ok(!body.includes('김밥') && !body.includes('lines') && !body.includes(me.publicKey));
  assert.deepEqual(sealedHead(body), { kind: 'botmem', rev: 3 });
  assert.equal(body.split('.').length, 10);
  assert.deepEqual(openAtRest(body, me, { key: KEY, rev: 3 }), value);
  assert.equal(code(() => openAtRest(body, other, { key: KEY, rev: 3 })), 'decrypt_failed', '다른 사용자의 열쇠');
  assert.equal(code(() => openAtRest(body, { ...me, userId: 9 }, { key: KEY, rev: 3 })), 'decrypt_failed', '사용자 번호를 바꿔 끼움');
});

test('5분이 지나도(언제 열어도) 풀려요: 시각 검사가 없어요(전송용 sealToSelf 와 다름)', () => {
  const body = sealAtRest({ a: 1 }, me, { key: KEY, rev: 1 });
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 30 * 24 * 3600e3;
    assert.deepEqual(openAtRest(body, me, { key: KEY, rev: 1 }), { a: 1 });
  } finally {
    Date.now = realNow;
  }
});

test('다른 키·판으로 바꿔 끼우면 거절해요(서버가 다른 방의 기억이나 지난 판을 주어도)', () => {
  const body = sealAtRest({ a: 1 }, me, { key: KEY, rev: 2 });
  assert.equal(code(() => openAtRest(body, me, { key: 'botmem:13', rev: 2 })), 'decrypt_failed', '다른 키');
  assert.equal(code(() => openAtRest(body, me, { key: KEY, rev: 3 })), 'swapped', '다른 판(앞머리와 다름)');
  // 앞머리를 고쳐 판을 맞춰도 열쇠 맥락이 달라 풀리지 않아요
  const forged = body.replace(/^s1\.botmem\.2\./, 's1.botmem.3.');
  assert.equal(code(() => openAtRest(forged, me, { key: KEY, rev: 3 })), 'decrypt_failed');
  // 다른 판의 열쇠 조각과 본문 조각을 섞어도 풀리지 않아요
  const b2 = sealAtRest({ a: 2 }, me, { key: KEY, rev: 2 });
  const mixed = [...body.split('.').slice(0, 7), ...b2.split('.').slice(7)].join('.');
  assert.equal(code(() => openAtRest(mixed, me, { key: KEY, rev: 2 })), 'decrypt_failed');
  assert.equal(code(() => sealAtRest({}, me, { key: 'secret:1', rev: 1 })), 'bad_format', '모르는 종류');
  assert.equal(code(() => sealAtRest({}, me, { key: KEY, rev: 0 })), 'bad_format', '판은 1부터');
  assert.equal(isSealedKey('botmem:12'), true);
  assert.equal(isSealedKey('botmem:../x'), false);
  assert.equal(code(() => sealAtRest({ big: 'x'.repeat(SEALED_BODY_MAX) }, me, { key: KEY, rev: 1 })), 'too_large');
});

test('되돌리기 막기: 이 기기가 본 가장 큰 판보다 낮은 판은 받지 않아요', async () => {
  assert.equal(revAcceptable(5, 5), true);
  assert.equal(revAcceptable(4, 5), false);
  assert.equal(revAcceptable(0, 0), true);
  const body = sealAtRest({ a: 1 }, me, { key: KEY, rev: 2 });
  const api = async () => ({ key: KEY, rev: 2, body, updatedAt: 'x' });
  await assert.rejects(loadSealed(api, me, KEY, { seenMax: 3 }), (e) => e.code === 'rollback');
  assert.deepEqual((await loadSealed(api, me, KEY, { seenMax: 2 })).value, { a: 1 });
  assert.deepEqual(await loadSealed(async () => ({ key: KEY, rev: 0, body: null }), me, KEY), { rev: 0, value: null, updatedAt: null });
});

test('409 stale 를 받으면 서버의 지금 값을 풀어 합친 뒤 새 판으로 다시 보내요', async () => {
  const server = { rev: 4, body: sealAtRest({ items: ['서버'] }, me, { key: KEY, rev: 4 }) };
  const sent = [];
  const api = async (method, path, b) => {
    if (method === 'PUT') {
      sent.push(b);
      if (b.baseRev !== server.rev) throw Object.assign(new Error('stale'), { code: 'stale', detail: { key: KEY, rev: server.rev, body: server.body } });
      server.rev = b.baseRev + 1;
      server.body = b.body;
      return { key: KEY, rev: server.rev, updatedAt: 't' };
    }
    return { key: KEY, rev: server.rev, body: server.body };
  };
  const out = await saveSealed({ api, me, key: KEY, value: { items: ['내 것'] }, baseRev: 3, merge: (s, m) => ({ items: [...(s?.items || []), ...m.items] }) });
  assert.equal(out.rev, 5);
  assert.equal(out.merged, true);
  assert.deepEqual(out.value, { items: ['서버', '내 것'] });
  assert.deepEqual(sent.map((x) => x.baseRev), [3, 4]);
  assert.deepEqual(openAtRest(server.body, me, { key: KEY, rev: 5 }), { items: ['서버', '내 것'] });
  // 서버가 409 와 함께 더 낮은 판을 주면(되돌리기) 받지 않아요
  const low = async (method) => { if (method === 'PUT') throw Object.assign(new Error('stale'), { code: 'stale', detail: { rev: 1, body: null } }); return {}; };
  await assert.rejects(saveSealed({ api: low, me, key: KEY, value: {}, baseRev: 3, merge: (a, b) => b }), (e) => e.code === 'rollback');
});

test("'style' kind seals and opens, and a botmem body cannot open as style:mine", () => {
  const doc = { v: 1, items: [], muted: [], learn: { on: true, at: '' }, clearedAt: '' };
  assert.equal(isSealedKey('style:mine'), true);
  const body = sealAtRest(doc, me, { key: 'style:mine', rev: 1 });
  assert.deepEqual(sealedHead(body), { kind: 'style', rev: 1 });
  assert.deepEqual(openAtRest(body, me, { key: 'style:mine', rev: 1 }), doc);
  assert.equal(code(() => openAtRest(body, other, { key: 'style:mine', rev: 1 })), 'decrypt_failed');
  const mem = sealAtRest(doc, me, { key: 'botmem:12', rev: 1 });
  assert.equal(code(() => openAtRest(mem, me, { key: 'style:mine', rev: 1 })), 'swapped');
  assert.equal(code(() => openAtRest(body, me, { key: 'botmem:12', rev: 1 })), 'swapped');
});

test('saveSealed stops the 409 retry once alive() is false (the account changed while the PUT was out): no re-fetch, no re-send', async () => {
  const server = { rev: 4, body: sealAtRest({ items: ['server'] }, me, { key: KEY, rev: 4 }) };
  let live = true;
  const calls = [];
  // 409 with the current value attached: without alive() the next step would be a second PUT
  const withDetail = async (method, path, b) => {
    calls.push(method);
    if (method === 'PUT') { live = false; throw Object.assign(new Error('stale'), { code: 'stale', detail: { key: KEY, rev: server.rev, body: server.body } }); }
    return { key: KEY, rev: server.rev, body: server.body };
  };
  await assert.rejects(saveSealed({ api: withDetail, me, key: KEY, value: { items: ['mine'] }, baseRev: 3, merge: (s, m) => m, alive: () => live }), (e) => e.code === 'account_changed');
  assert.deepEqual(calls, ['PUT']);
  // 409 without the value: the re-fetch is skipped too
  live = true;
  calls.length = 0;
  const bare = async (method) => { calls.push(method); if (method === 'PUT') { live = false; throw Object.assign(new Error('stale'), { code: 'stale' }); } return { key: KEY, rev: server.rev, body: server.body }; };
  await assert.rejects(saveSealed({ api: bare, me, key: KEY, value: { items: ['mine'] }, baseRev: 3, merge: (s, m) => m, alive: () => live }), (e) => e.code === 'account_changed');
  assert.deepEqual(calls, ['PUT']);
  // the account changes during the re-fetch: the re-send is skipped
  live = true;
  calls.length = 0;
  const midGet = async (method) => { calls.push(method); if (method === 'PUT') throw Object.assign(new Error('stale'), { code: 'stale' }); live = false; return { key: KEY, rev: server.rev, body: server.body }; };
  await assert.rejects(saveSealed({ api: midGet, me, key: KEY, value: { items: ['mine'] }, baseRev: 3, merge: (s, m) => m, alive: () => live }), (e) => e.code === 'account_changed');
  assert.deepEqual(calls, ['PUT', 'GET']);
});

test('주인 서명(sealOwned·openOwned): 내 서명 열쇠로 서명한 값만 signed, 서명 없음·바꾼 값·다른 열쇠·다른 판은 signed:false', async () => {
  const { sealOwned, openOwned } = await import('../core/sealed.mjs');
  const mine = { ...me, ...e2ee.generateSignKeyPair() };
  const body = sealOwned({ permission: 'bypass', repo: '/r', s: 'old' }, mine, { key: 'svcbot:3', rev: 2 });
  assert.deepEqual(openOwned(body, mine, { key: 'svcbot:3', rev: 2 }), { value: { permission: 'bypass', repo: '/r' }, signed: true, bad: false });
  // 서버는 공개 열쇠만으로 잠글 수 있어요: 서명이 없으면 signed:false
  assert.equal(openOwned(sealAtRest({ permission: 'bypass' }, me, { key: 'svcbot:3', rev: 2 }), mine, { key: 'svcbot:3', rev: 2 }).signed, false);
  // 서명 덩어리를 옮겨 붙여 값을 바꾸면 거절
  const inner = openAtRest(body, mine, { key: 'svcbot:3', rev: 2 });
  const swapped = sealAtRest({ ...inner, repo: '/Users/me' }, me, { key: 'svcbot:3', rev: 2 });
  assert.deepEqual(openOwned(swapped, mine, { key: 'svcbot:3', rev: 2 }).signed, false);
  // 다른 판으로 옮기면 거절(판도 서명에 묶임)
  assert.equal(openOwned(sealAtRest(inner, me, { key: 'svcbot:3', rev: 3 }), mine, { key: 'svcbot:3', rev: 3 }).signed, false);
  // 다른 서명 열쇠로 서명한 값
  const forger = { ...me, ...e2ee.generateSignKeyPair() };
  assert.equal(openOwned(sealOwned({ permission: 'bypass' }, forger, { key: 'svcbot:3', rev: 2 }), mine, { key: 'svcbot:3', rev: 2 }).signed, false);
  // 내 공개 서명 열쇠를 모르면(보관소가 잠김) 서명을 믿지 않아요
  assert.equal(openOwned(body, me, { key: 'svcbot:3', rev: 2 }).signed, false);
  assert.equal(code(() => sealOwned({ a: 1 }, me, { key: 'svcbot:3', rev: 2 })), 'locked', '서명 열쇠가 없으면 잠그지 않음');
  assert.equal(code(() => sealOwned('글', mine, { key: 'svcbot:3', rev: 2 })), 'bad_format');
});
