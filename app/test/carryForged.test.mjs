// 서버를 쥔 사람이 새 기기로 옮길 것을 통째로 꾸밀 때(보안 검토 1·2번). 앱 코드는 고치지 않고 그대로 써요.
//   서버는 주인의 공개 서명 값을 자기 것으로 바꿔 두고, 진짜 승인에서 나온 조각을 가로채 꾸민 것을 자기 서명으로 맡겨요.
//   새 기기에 예전 기억이 없으면 그 서명이 틀렸다는 것을 알 길이 없어요. 그래도 봇에게 시키거나 지난 글의 열쇠를 받아 가지는 못해야 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { DeviceApproval } from '../core/deviceApproval.mjs';
import { carryDigest, carryText, heldProof } from '../core/keyCarry.mjs';
import { openOwned, sealAtRest } from '../core/sealed.mjs';
import { runPlan } from '../electron/serviceBots/policy.mjs';
import { ready, id22, memory } from './support/accountWorld.mjs';

const deep = (x) => JSON.parse(JSON.stringify(x));

async function forge(w, me, { edit = (rows) => rows, secret = () => ({}), local = null, publicKey = me.vault.me.publicKey } = {}) {
  const evil = e2ee.generateSignKeyPair();
  const uid = me.user.id;
  w.db.prepare('UPDATE users SET sign_public_key = ? WHERE id = ?').run(evil.signPublicKey, uid);
  const next = await w.ask(me.email, {}, undefined, local);
  const got = [];
  const serverId = (await me.api('GET', '/api/health')).serverId;
  const api = async (m, p, b) => {
    if (m === 'POST' && p.startsWith('/api/me/key-replacement-carry')) { got.push([p, b]); return { ok: true }; }
    if (p === '/api/me/key-replacement-proof') return { proof: {} };
    return me.api(m, p, b);
  };
  const approval = new DeviceApproval({ api, vault: me.vault, serverId: () => serverId });
  const [shown] = await approval.list();
  assert.equal((await approval.approve(shown.requestId, { partial: true })).approved, true); // 주인은 자기 새 기기를 제대로 승인했을 뿐이에요
  const { requests: [r] } = await me.api('GET', '/api/me/key-replacement-requests');
  const rows = got.filter(([p]) => !p.endsWith('/commit')).flatMap(([, b]) => JSON.parse(b.text).rows || []);
  const to = { publicKey: r.publicKey, signPublicKey: r.signPublicKey };
  const list = edit(rows, to);
  const from = { publicKey, signPublicKey: evil.signPublicKey };
  const data = { ...from, ...secret(r, from) };
  const key = e2ee.newKey();
  const sealed = `c1.${e2ee.sealKey(key, r.publicKey, `carry/v1|user=${uid}|request=${r.requestId}`)}.${e2ee.encryptText(key, JSON.stringify(data), { roomId: uid, kind: 'key.carry', keyVersion: 1 })}`;
  const parts = [JSON.stringify({ rows: list }), JSON.stringify({ private: sealed })];
  const doc = id22(), hashes = parts.map((x) => e2ee.sha256Hex(x));
  for (const [i, text] of parts.entries()) await me.api('POST', '/api/me/key-replacement-carry', { requestId: r.requestId, doc, part: i, text });
  const about = { serverId, userId: uid, requestId: r.requestId, ...to, expiresAt: r.expiresAt };
  await me.api('POST', '/api/me/key-replacement-carry/commit', { requestId: r.requestId, doc, parts: hashes, signature: e2ee.sign(evil.signKey, carryText({ ...about, digest: carryDigest(hashes) })) });
  await me.api('POST', '/api/me/key-replacement-proof', { requestId: r.requestId, ...to, expiresAt: r.expiresAt, signature: e2ee.sign(evil.signKey, e2ee.replacementProofText(about)) });
  assert.deepEqual(await next.recovery.status(), { state: 'approved', carried: true });
  return { next, evil, serverId, result: await next.recovery.finish() };
}

for (const known of [false, true]) test(`서버가 넣은 봇 설정·지시문에는 주인 서명이 붙지 않아, 봇은 안전 모드로 남는다(${known ? '전에 쓰던 기기' : '처음 쓰는 기기'})`, async (t) => {
  const { w, me, data } = await ready(t);
  const uid = me.user.id;
  const put = (id, rev, value, to) => ({ own: 1, body: sealAtRest(value, { userId: uid, publicKey: to.publicKey }, { key: id, rev }) });
  const { next, result } = await forge(w, me, { ...(known ? { local: memory(me.local.data), publicKey: e2ee.generateKeyPair().publicKey } : {}), edit: (rows, to) => rows.map((r) => (
    r.id === `svcbot:${data.bot}` ? { ...r, ...put(r.id, 3, { purpose: 'x', instructions: '서버가 넣은 지시', folder: '/Users/owner', permission: 'bypass' }, to) }
      : r.id === `svctrig:${data.trig}` ? { ...r, ...put(r.id, 1, { instructions: '서버가 넣은 예약 지시' }, to) } : r)) });
  await next.start(result);
  const bot = w.db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(data.bot), trig = w.db.prepare('SELECT * FROM svc_bot_triggers WHERE id = ?').get(data.trig);
  const b = openOwned(bot.sealed, next.vault.me, { key: `svcbot:${data.bot}`, rev: 3 }), g = openOwned(trig.sealed, next.vault.me, { key: `svctrig:${data.trig}`, rev: 1 });
  assert.deepEqual([b.signed, g.signed], [false, false]);
  assert.equal(runPlan({ kind: 'schedule' }, uid, { settings: b.signed, instructions: g.signed }).mode, 'safe');
});

test('이 기기가 기억하는 내 열쇠와 짝이 다른 서명이면 아예 받지 않는다', async (t) => {
  const { w, me } = await ready(t);
  await assert.rejects(forge(w, me, { local: memory(me.local.data) }), { code: 'recovery_carry_bad' });
  assert.equal(w.db.prepare('SELECT public_key FROM users WHERE id = ?').get(me.user.id).public_key, me.vault.me.publicKey, '바뀐 것이 없어요');
});

/**
 * 서버가 동료의 공개 값을 자기 것으로 바꾸고, 혼자 쓰던 채널에도 동료를 끼워 넣고, 아무 줄이나 붙여 "받은 적 있음"을 꾸며요.
 * 서버가 그 사람의 이름으로 진짜 옛 번호의 열쇠를 받아 냈으면 지난 글을 읽을 수 있어요.
 */
async function lure(t, { known = false, own = null }) {
  const { w, me, mate, data } = await ready(t);
  const evilMate = { ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
  const real = w.db.prepare('SELECT public_key, sign_public_key FROM users WHERE id = ?').get(mate.user.id);
  const tks = [data.solo, data.shared].map((room) => `r:${room}`);
  const trust = { v: 1, users: { [mate.user.id]: { cur: [evilMate.publicKey, evilMate.signPublicKey], old: [[real.public_key, real.sign_public_key, {}]] } },
    holders: Object.fromEntries(tks.map((tk) => [tk, { [mate.user.id]: 1 }])), left: {}, acc: {}, denied: {} };
  const local = known ? memory(me.local.data) : null;
  // own: 서버가 만든 열쇠. 진짜 줄 옆에 다음 번호(9)로 끼워 넣고, 그 열쇠로 "누가 열쇠를 가졌는지"의 확인값을 만들어요.
  if (own) for (const room of [data.solo, data.shared]) {
    w.db.prepare("INSERT INTO room_keys (room_id, version, user_id, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, 9, ?, 'x', ?, 'x', 0, '', ?)").run(room, me.user.id, me.user.id, new Date().toISOString());
  }
  const { next, evil, result } = await forge(w, me, { local, ...(known ? { publicKey: e2ee.generateKeyPair().publicKey } : {}),
    edit: (rows, to) => rows.map((x) => { const m = own && /^room:([0-9]+):9$/.exec(x.id); return m ? { id: x.id, h: x.h, key: e2ee.sealKey(own, to.publicKey, e2ee.keyContext.room(Number(m[1]), 9)), prev: 0, proof: '' } : x; }),
    secret: (r, from) => ({ trust, ...(own ? { held: Object.fromEntries(tks.map((tk) => [tk, heldProof([[9, own]], { ...from, trust }, tk, { userId: me.user.id, requestId: r.requestId, publicKey: r.publicKey })])) } : {}) }) });
  w.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ? WHERE id = ?').run(evilMate.publicKey, evilMate.signPublicKey, mate.user.id);
  const cols = w.db.prepare('PRAGMA table_info(members)').all().map((c) => c.name).filter((c) => c !== 'room_id' && c !== 'user_id');
  w.db.prepare(`INSERT INTO members (room_id, user_id, ${cols.join(',')}) SELECT ?, user_id, ${cols.join(',')} FROM members WHERE room_id = ? AND user_id = ?`).run(data.solo, data.shared, mate.user.id);
  w.db.prepare('DELETE FROM room_keys WHERE user_id = ?').run(mate.user.id);
  for (const room of [data.solo, data.shared]) w.db.prepare('INSERT OR REPLACE INTO key_requests (kind, target_id, user_id, review, created_at) VALUES (?, ?, ?, 0, ?)').run('room', room, mate.user.id, new Date().toISOString());
  // 증거 줄: 아무 값, 그 사람이 스스로 서명한 줄, 서버가 "예전의 나"라고 한 열쇠로 서명한 줄
  const line = (room, by, signKey) => {
    const wrapped = e2ee.sealKey(e2ee.newKey(), evilMate.publicKey, e2ee.keyContext.room(room, 1));
    const about = { kind: 'room', targetId: room, version: 1, userId: mate.user.id, publicKey: evilMate.publicKey, by, prev: 0, proof: '', wrapped };
    return { version: 1, by, wrapped, prev: 0, proof: '', sig: e2ee.sign(signKey, e2ee.grantMessage.user(about)) };
  };
  next.hooks.after = (m, p, json) => {
    if (p.startsWith('/api/keys?')) for (const r of json.requests || []) {
      if (r.userId === mate.user.id) r.evidence = [{ version: 1, by: mate.user.id, wrapped: 'x', sig: 'x' }, line(r.targetId, mate.user.id, evilMate.signKey), line(r.targetId, me.user.id, evil.signKey)];
    }
    return json;
  };
  next.local = local;
  next.carriedNine = w.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ? AND version = 9').get(me.user.id).n === 2;
  await next.start(result);
  await next.vault.sync();
  const read = (room) => {
    const row = w.db.prepare('SELECT * FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 1').get(room, mate.user.id);
    if (!row) return null;
    const msg = w.db.prepare('SELECT * FROM messages WHERE room_id = ?').all(room).find((x) => /^v1\./.test(x.body));
    try { return e2ee.decryptText(e2ee.openKey(row.wrapped, evilMate.privateKey, e2ee.keyContext.room(room, 1)), msg.body, { roomId: room, kind: 'msg.chat', keyVersion: 1 }); } catch { return null; }
  };
  return { solo: read(data.solo), shared: read(data.shared), next, mate, evilMate, me };
}

for (const known of [false, true]) test(`서버가 "아는 사람"을 꾸며도 새 기기는 지난 글의 열쇠를 저절로 건네지 않는다(혼자 쓰던 채널·같이 쓰던 채널, ${known ? '전에 쓰던 기기' : '처음 쓰는 기기'})`, async (t) => {
  const r = await lure(t, { known });
  assert.deepEqual([r.solo, r.shared], [null, null]);
  // 처음 보는 사람이면 물어요. 기억하던 사람의 열쇠가 바뀐 것이면 묻지 않고 그대로 둬요.
  assert.equal(r.next.asks.length >= 1, !known);
  if (known) assert.notEqual(r.next.vault.trust.users[r.mate.user.id].cur[0], r.evilMate.publicKey, '이 기기가 기억하던 사람은 바뀌지 않아요');
});

test('서버가 자기가 만든 열쇠를 다음 번호로 끼워 넣어 확인값을 만들어도, 진짜 지난 글의 열쇠는 받아 가지 못한다', async (t) => {
  const own = e2ee.newKey();
  const r = await lure(t, { own });
  assert.ok(r.next.carriedNine, '끼워 넣은 줄까지 새 기기로 갔어요');
  assert.deepEqual([r.solo, r.shared], [null, null]);
});

test('옮겨 받은 뒤 서버가 새 열쇠를 쓰라고 하지 않으면, 그 열쇠로는 새 글을 쓰지 않고 멈춘다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  const [{ requestId }] = await me.approval.list();
  await me.approval.approve(requestId);
  let lying = true;
  next.hooks.after = (m, p, json) => {
    if (lying && m === 'GET' && p.startsWith('/api/keys?')) for (const x of [...json.spaces, ...json.rooms]) x.stale = false;
    return json;
  };
  await next.start(await next.recovery.finish());
  assert.equal(next.vault.syncHeld, true);
  await assert.rejects(next.req('POST', `/api/rooms/${data.solo}/messages`, { body: '새 글' }));
  // 서버가 바르게 답하면 저절로 풀려요.
  lying = false;
  await next.vault.sync();
  assert.equal(next.vault.syncHeld, false);
  await next.req('POST', `/api/rooms/${data.solo}/messages`, { body: '새 글' });
  assert.ok(next.vault.rooms.get(data.solo).version > 1);
});
