// 설계 H6(P8) 미리 기억(지문 기록): 구성원 열쇠를 /api/keys/people 에서 받아 지문 기록(key_pins)에 두고, 열쇠 기억(key_trust)에는
// 직접 주고받은 사람만 둡니다. 바뀐 열쇠를 알아보는 일(받지도 건네지도 않음)은 예전과 같아야 해요. 실제 방 서버를 메모리 DB 로 띄워 시험합니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../../server/src/server.js';
import * as e2ee from '../electron/e2ee.mjs';
import * as account from '../electron/account.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { ROOM_PROTO } from '../electron/connection.mjs';

const N = { N: e2ee.KDF_MIN_N, minN: e2ee.KDF_MIN_N };
let srv, base;
const P = {};
const db = (sql, ...args) => srv.db.prepare(sql).all(...args);
const pinOf = (b) => e2ee.sha256Hex(`ohabout/pin|${b.publicKey}|${b.signPublicKey}`).slice(0, 32);

before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  for (const p of Object.values(P)) p?.vault?.lock();
  await srv.close();
});

// 앱의 Connection.api 처럼 부르고, 부른 경로를 적어 둡니다(calls).
function client() {
  const c = { token: '', calls: [], problems: [], asks: [] };
  c.api = async (method, path, body) => {
    c.calls.push(`${method} ${path}`);
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, ...(c.token ? { Authorization: `Bearer ${c.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw Object.assign(new Error(json.error?.message || '오류'), { status: res.status, code: json.error?.code });
    return json;
  };
  c.vault = new KeyVault({ api: c.api, delayMs: 0, jitterMs: 0 });
  c.vault.on('problem', (e) => c.problems.push(e));
  c.vault.on('ask', (ask) => c.asks.push(ask));
  return c;
}
async function login(c, email, password) {
  c.token = '';
  const r = await account.login(c.api, { email, password }, N);
  Object.assign(c, { token: r.token, user: r.user, password });
  c.vault.open({ userId: r.user.id, serverId: (await c.api('GET', '/api/health')).serverId, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey });
  await c.vault.sync();
  return c;
}
async function signup(key, name, password) {
  const c = client();
  const email = `${key}@example.com`;
  const r = await account.signup(c.api, { email, name, title: '', password }, N);
  if (r.user.status === 'pending') {
    // 관리자의 앱이 전체 공간 열쇠를 새 사람용으로 잠가 승인과 함께 보냄(keys.test.mjs 와 같은 길, 회사 관리자 승인)
    const body = await P.admin.vault.beforeApi('POST', `/api/admin/users/${r.user.id}`, { status: 'active' });
    await P.admin.api('PATCH', `/api/org/users/${r.user.id}`, body);
  }
  P[key] = await login(c, email, password);
  if (!P.admin || P.admin === P[key]) srv.db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(r.user.id);
  return P[key];
}
const serverPins = (who) => {
  const row = db('SELECT version, blob FROM key_pins WHERE user_id = ?', who.user.id)[0];
  return row ? e2ee.openPins(who.vault.me.privateKey, who.user.id, row.version, row.blob) : null;
};
const serverTrust = (who) => {
  const row = db('SELECT version, blob FROM key_trust WHERE user_id = ?', who.user.id)[0];
  return row ? e2ee.openTrust(who.vault.me.privateKey, who.user.id, row.version, row.blob) : null;
};
const fresh = (who) => login(client(), who.user.email, who.password); // 같은 사람의 다른 기기(이 기기 사본 없음)
// 이 기기 사본(Mac trustStore·폰 trustLocal 과 같은 손잡이: load·save). JSON 으로 오가게 해 실제 저장처럼 다룸
const memLocal = () => { let kept = null; return { load: () => (kept ? JSON.parse(kept) : null), save: (d) => { kept = JSON.stringify(d); }, peek: () => (kept ? JSON.parse(kept) : null) }; };
async function loginWith(c, who, local) {
  c.token = '';
  const r = await account.login(c.api, { email: who.user.email, password: who.password }, N);
  Object.assign(c, { token: r.token, user: r.user, password: who.password });
  c.vault.open({ userId: r.user.id, serverId: (await c.api('GET', '/api/health')).serverId, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey, local });
  await c.vault.sync();
  return c;
}
// 옛 모양으로 답하는(people 이 든 /api/keys 를 주는) 서버를 흉내 내는 api
const downgrade = (c) => { const real = c.api; c.vault.api = async (m, p, b) => real(m, p === '/api/keys?people=0' ? '/api/keys' : p, b); return () => { c.vault.api = real; }; };

test('구성원 열쇠는 지문 기록에, 열쇠 기억에는 건네준 사람만', async () => {
  const admin = await signup('admin', '관리자', 'admin-password-1');
  const back = await signup('back', '윤백엔드', 'back-password-12');
  const pub = await signup('pub', '한퍼블', 'pub-password-123');
  await back.vault.sync();
  assert.ok(back.calls.includes('GET /api/keys?people=0'), '구성원 열쇠 없이 받음');
  assert.ok(back.calls.some((c) => c.startsWith('GET /api/keys/people?')), '구성원 열쇠는 따로 받음');
  assert.ok(!back.calls.includes('GET /api/keys'));
  // 윤백엔드: 공간 열쇠를 건넨 관리자만 열쇠 기억에, 함께 있는 한퍼블은 지문 기록에만
  assert.deepEqual(Object.keys(back.vault.trust.users).map(Number), [admin.user.id]);
  assert.deepEqual(Object.keys(back.vault.pins.fp).map(Number), [pub.user.id]);
  assert.equal(back.vault.pins.fp[pub.user.id], pinOf(pub.vault.me));
  assert.deepEqual(Object.keys(serverTrust(back).users).map(Number), [admin.user.id]);
  assert.deepEqual(serverPins(back), { v: 1, fp: { [pub.user.id]: pinOf(pub.vault.me) } });
  // 지문 기록의 사람도 서명 확인에 씀(예전엔 열쇠 기억에 있던 값)
  const text = 'hello';
  assert.equal(back.vault.signedByCurrent(pub.user.id, text, e2ee.sign(pub.vault.me.signKey, text)), true);
  assert.equal(back.vault.rememberedSigningKey(pub.user.id), pub.vault.me.signPublicKey);
  // 다음 동기화: peopleAt 이 그대로면 구성원 열쇠를 다시 받지 않음
  back.calls.length = 0;
  await back.vault.sync();
  assert.ok(!back.calls.some((c) => c.startsWith('GET /api/keys/people')), back.calls.join(', '));
  assert.deepEqual(back.problems, []);
});

test('바뀐 열쇠는 예전처럼 알아봄: 쓰던 기기는 바뀐 사람만 받아서, 새 기기는 서버의 지문 기록으로', async () => {
  const { back, pub } = P;
  P.pubOld = { ...pub.vault.me, privateKey: Buffer.from(pub.vault.me.privateKey), signKey: Buffer.from(pub.vault.me.signKey) }; // 잠그면 메모리의 열쇠를 지우므로 사본
  // 서버에서 열쇠 쌍이 바뀜(증거 없는 재설정, 또는 서버가 바꿔 끼움). 서버 쪽 재설정 길은 server/test/keys.test.js 가 봐요.
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  P.pubNew = { publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign };
  srv.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ?, key_replacement_proof = NULL, key_previous = NULL, keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = ?')
    .run(pair.publicKey, sign.signPublicKey, pub.user.id);
  pub.vault.lock();
  const c = { vault: { me: P.pubNew } };
  // 새 열쇠의 앱이 공간 열쇠를 다시 요청(서버는 예전 공개 열쇠로 잠긴 줄을 지움)
  srv.db.prepare('DELETE FROM space_keys WHERE user_id = ?').run(pub.user.id);
  const home = db('SELECT id FROM spaces WHERE is_default = 1')[0].id;
  await pub.api('POST', '/api/keys/requests', { kind: 'space', targetId: home });
  back.calls.length = 0;
  await back.vault.sync();
  assert.ok(back.calls.some((x) => x.startsWith('GET /api/keys/people?since=')), `바뀐 사람만 받음: ${back.calls.join(', ')}`);
  assert.deepEqual(back.vault.changedUsers(), [{ userId: pub.user.id, name: '한퍼블' }]);
  assert.equal(back.vault.pins.fp[pub.user.id], pinOf(P.pubOld), '지문은 예전 그대로');
  assert.ok(back.asks.some((a) => a.userId === pub.user.id && a.reason === 'changed'));
  for (const a of back.asks.filter((x) => x.userId === pub.user.id)) assert.equal(back.vault.answer(a.id, 'grant'), false);
  await back.vault.sync();
  assert.equal(db('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?', pub.user.id)[0].n, 0, '건네지 않음');
  // 새 기기(이 기기 사본 없음): 서버의 지문 기록과 견줘 똑같이 알아봄
  const other = await fresh(back);
  assert.deepEqual(other.vault.changedUsers(), [{ userId: pub.user.id, name: '한퍼블' }]);
  assert.equal(other.vault.trust.users[pub.user.id], undefined);
  assert.equal(other.vault.signedByCurrent(pub.user.id, 'x', e2ee.sign(c.vault.me.signKey, 'x')), false, '바뀐 열쇠의 서명은 믿지 않음');
  other.vault.lock();
});

test('재설정 증거: 앞 열쇠 묶음을 지문과 견줘 확인해야 받아들임(새 기기도)', async () => {
  const { back } = P;
  const pub = { user: P.pub.user, vault: { me: P.pubNew } };
  const old = P.pubOld;
  const proof = {
    serverId: (await back.api('GET', '/api/health')).serverId, userId: pub.user.id,
    publicKey: pub.vault.me.publicKey, signPublicKey: pub.vault.me.signPublicKey, expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const signed = { ...proof, signature: e2ee.sign(old.signKey, e2ee.replacementProofText(proof)) };
  const publish = (previous) => srv.db.prepare('UPDATE users SET key_replacement_proof = ?, key_previous = ?, keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = ?')
    .run(JSON.stringify(signed), JSON.stringify(previous), pub.user.id);
  // 지문과 맞지 않는 앞 열쇠 묶음(서버가 바꿔 끼움): 그 묶음으로 서명을 만들 수 있어도 받아들이지 않음
  const fake = e2ee.generateSignKeyPair();
  {
    const forged = { ...proof, signature: e2ee.sign(fake.signKey, e2ee.replacementProofText(proof)) };
    srv.db.prepare('UPDATE users SET key_replacement_proof = ?, key_previous = ?, keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = ?')
      .run(JSON.stringify(forged), JSON.stringify({ publicKey: old.publicKey, signPublicKey: fake.signPublicKey }), pub.user.id);
    const tricked = await fresh(back);
    assert.deepEqual(tricked.vault.changedUsers(), [{ userId: pub.user.id, name: '한퍼블' }]);
    tricked.vault.lock();
  }
  publish({ publicKey: old.publicKey, signPublicKey: old.signPublicKey });
  // 새 기기: 이 기기에 앞 열쇠가 없어도 서버가 준 앞 열쇠 묶음이 지문과 맞고 증거 서명이 맞으면 받아들임
  const other = await fresh(back);
  assert.deepEqual(other.vault.changedUsers(), []);
  assert.equal(other.vault.trust.users[pub.user.id].cur[0], pub.vault.me.publicKey);
  assert.equal(other.vault.pins.fp[pub.user.id], pinOf(pub.vault.me));
  other.vault.lock();
  // 쓰던 기기: 이 기기에 둔 앞 열쇠로 확인
  await back.vault.sync();
  assert.deepEqual(back.vault.changedUsers(), []);
  assert.equal(back.vault.trust.users[pub.user.id].cur[0], pub.vault.me.publicKey);
  assert.equal(serverPins(back).fp[pub.user.id], pinOf(pub.vault.me));
});

test('서버가 지문 기록을 지우거나 읽을 수 없게 바꿔도 멈추지 않고 이 기기가 아는 지문을 지켜 다시 올림', async () => {
  const { back, admin } = P;
  await signup('qa', '정큐에이', 'qa-password-1234');
  await back.vault.sync();
  const want = { ...back.vault.pins.fp };
  assert.ok(want[P.qa.user.id]);
  srv.db.prepare('UPDATE key_pins SET version = version + 1, blob = ? WHERE user_id = ?').run('v1.AAAA.BBBB', back.user.id);
  await back.vault.sync();
  assert.ok(back.problems.some((e) => e.code === 'trust_broken'));
  assert.equal(back.vault.trustProblem, null, '열쇠 기억처럼 멈추지 않음');
  assert.deepEqual(serverPins(back).fp, want);
  srv.db.prepare('DELETE FROM key_pins WHERE user_id = ?').run(back.user.id);
  await back.vault.sync();
  assert.deepEqual(serverPins(back).fp, want);
  // 다른 기기가 먼저 올렸으면(pins_conflict) 다시 읽어 합침
  const other = await fresh(back);
  assert.deepEqual(other.vault.pins.fp, want);
  other.vault.lock();
  assert.ok(admin.vault.trust.users[back.user.id], '관리자: 가입을 승인하며 건넨 사람은 열쇠 기억에');
});

test('옛 서버(people 을 주고 pins 를 모름): 예전처럼 열쇠 기억에 둠', async () => {
  const { back } = P;
  const c = client();
  const raw = c.api;
  c.api = async (method, path, body) => {
    if (method === 'GET' && path === '/api/keys?people=0') {
      const out = await raw(method, '/api/keys', body);
      return out;
    }
    if (path.startsWith('/api/keys/people') || path === '/api/keys/pins') throw Object.assign(new Error('없는 경로예요.'), { status: 404, code: 'not_found' });
    return raw(method, path, body);
  };
  c.vault = new KeyVault({ api: c.api, delayMs: 0, jitterMs: 0 });
  c.vault.on('problem', (e) => c.problems.push(e));
  await login(c, back.user.email, back.password);
  assert.equal(c.vault.pins, null);
  assert.ok(c.vault.trust.users[P.qa.user.id], '구성원도 열쇠 기억에');
  assert.ok(!c.calls.some((x) => x.startsWith('GET /api/keys/people') || x === 'POST /api/keys/pins'));
  assert.deepEqual(c.problems, []);
  c.vault.lock();
});

// 보안 검토(P8 HIGH-1, poc.test.mjs): 새 모양으로 답하던 서버가 옛 모양으로 내려가면 지문 비교를 건너뛰고 바꿔 끼운 열쇠를 '처음 봄'으로 받던 것
test('보안: 지문 기록을 준 서버가 옛 모양으로 답하면 멈추고, 바꿔 끼운 열쇠를 받아들이지 않음(이번 실행·이 기기 사본 모두)', async () => {
  const { back } = P;
  // 아무와도 열쇠를 직접 주고받지 않은 새 구성원(앞 시험의 옛 서버 기기는 구성원 모두를 열쇠 기억에 넣었으므로 새로 만듦)
  const qa = await signup('ops', '오운영', 'ops-password-1234');
  await back.vault.sync();
  // (가) 이번 실행에서 새 모양을 본 기기
  const before = { ...back.vault.trust.users };
  let restore = () => {};
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const keep = db('SELECT public_key, sign_public_key FROM users WHERE id = ?', qa.user.id)[0];
  srv.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ?, key_replacement_proof = NULL, key_previous = NULL, keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = ?').run(pair.publicKey, sign.signPublicKey, qa.user.id);
  try {
    assert.ok(back.vault.pins.fp[qa.user.id] && !back.vault.trust.users[qa.user.id]);
    restore = downgrade(back);
    back.problems.length = 0;
    const held = [];
    const onHeld = (on) => held.push(on);
    back.vault.on('held', onHeld);
    await back.vault.sync();
    assert.ok(back.problems.some((e) => e.code === 'trust_broken'), '문제로 알림');
    assert.deepEqual([held, back.vault.syncHeld], [[true], true], '멈춘 것을 화면에 알림(맨 위 띠)');
    assert.equal(back.vault.trust.users[qa.user.id], undefined, '바꿔 끼운 열쇠가 열쇠 기억에 들지 않음');
    assert.deepEqual(Object.keys(back.vault.trust.users), Object.keys(before));
    restore();
    await back.vault.sync();
    assert.deepEqual([held, back.vault.syncHeld], [[true, false], false], '새 모양으로 돌아오면 띠를 내림');
    back.vault.off('held', onHeld);
    assert.equal(back.vault.trust.users[qa.user.id], undefined);
    assert.ok(back.vault.changedUsers().some((u) => u.userId === qa.user.id), '새 모양으로 돌아오면 바뀐 열쇠로 알아봄');
    // (나) 앱을 다시 켠 기기(이번 실행에서는 아직 새 모양을 못 봤지만 이 기기 사본에 지문 기록이 있음, 폰 trustLocal 도 같은 손잡이)
    const local = memLocal();
    const c1 = await loginWith(client(), back, local);
    assert.equal(local.peek().pins.server, true);
    assert.ok(local.peek().pins.fp[qa.user.id]);
    c1.vault.lock();
    const c2 = client();
    downgrade(c2);
    await loginWith(c2, back, local);
    assert.ok(c2.problems.some((e) => e.code === 'trust_broken'));
    assert.equal(c2.vault.trust.users[qa.user.id], undefined);
    assert.ok(!c2.calls.includes('POST /api/keys/pins') && !c2.calls.includes('POST /api/keys/trust'), '멈춘 동안 올리지 않음');
    assert.equal(c2.vault.syncHeld, true);
    const lockHeld = [];
    c2.vault.on('held', (on) => lockHeld.push(on));
    c2.vault.lock();
    assert.deepEqual(lockHeld, [false], '로그아웃하면 띠를 내림');
  } finally {
    restore();
    srv.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ? WHERE id = ?').run(keep.public_key, keep.sign_public_key, qa.user.id);
    await back.vault.sync();
  }
});

test('보안: 지문 기록을 합칠 때 이 기기가 아는 지문이 이김(서버가 다른 지문으로 바꿔 끼워도), 정상으로 바뀐 열쇠는 열쇠 기억으로 맞춤', async () => {
  const { back } = P;
  const qa = P.qa;
  const mine = back.vault.pins.fp[qa.user.id];
  assert.ok(mine);
  // 서버가 내가 잠근 적 있는 다른 지문 기록(옛 값)을 다음 번호로 끼움
  const row = db('SELECT version FROM key_pins WHERE user_id = ?', back.user.id)[0];
  const forged = { v: 1, fp: { ...back.vault.pins.fp, [qa.user.id]: 'f'.repeat(32) } };
  srv.db.prepare('UPDATE key_pins SET version = ?, blob = ? WHERE user_id = ?').run(row.version + 1, e2ee.sealPins(back.vault.me.privateKey, back.user.id, row.version + 1, forged), back.user.id);
  await back.vault.sync();
  assert.equal(back.vault.pins.fp[qa.user.id], mine);
  assert.equal(serverPins(back).fp[qa.user.id], mine, '이 기기의 지문으로 다시 올림');
  assert.deepEqual(back.vault.changedUsers().filter((u) => u.userId === qa.user.id), []);
  // 정상으로 바뀐 열쇠(재설정 증거로 받아들여 열쇠 기억에 듦): 다른 기기의 옛 지문이 이겨도 열쇠 기억이 먼저라 '같음'이고 지문도 맞춤
  const pub = P.pub.user.id;
  assert.equal(back.vault.trust.users[pub].cur[0], P.pubNew.publicKey);
  back.vault.pins.fp[pub] = pinOf(P.pubOld);
  back.vault.peopleAt = undefined; // 다음 맞추기에서 구성원 열쇠를 다시 견줌(앱을 다시 켠 것처럼)
  await back.vault.sync();
  assert.deepEqual(back.vault.changedUsers().filter((u) => u.userId === pub), []);
  assert.equal(back.vault.pins.fp[pub], pinOf(P.pubNew));
});

test('보안: 지문 기록이 서버 상한을 넘으면 한 번만 알리고 올리지 않음, 서버 순번이 내려가면 처음부터 다시 받음', async () => {
  const c = await fresh(P.back);
  for (let i = 0; i < 25000; i += 1) c.vault.pins.fp[1_000_000 + i] = 'a'.repeat(32);
  c.vault.pinsDirty = true;
  c.calls.length = 0;
  c.problems.length = 0;
  await c.vault.sync();
  await c.vault.sync();
  assert.equal(c.problems.filter((e) => e.code === 'trust_broken').length, 1, '한 번만');
  assert.ok(!c.calls.includes('POST /api/keys/pins'), '크기를 넘는 것은 올리지 않음');
  // 서버가 풀 수 없는 peopleAt(지어낸 값): 서버가 reset 으로 알리고 앱은 처음부터 끝까지 받음
  c.vault.peopleAt = `k1.${'A'.repeat(40)}`;
  c.calls.length = 0;
  await c.vault.sync();
  assert.ok(c.calls.some((x) => x.includes('since=')), c.calls.join(', '));
  assert.ok(c.calls.includes('GET /api/keys/people?after=0'), c.calls.join(', '));
  c.vault.lock();
});

// 보안 재검토 MEDIUM-A: 이주 직후에는 모든 사람의 keys_seq 가 0 이에요. 0 도 순번이라 미리 받기와 모르는 사람 받기가 빠지면 안 돼요.
test('보안: 이주 직후(모두 keys_seq 0)에도 구성원 열쇠를 미리 받고, 그 뒤 새로 든 사람·바뀐 사람만 받음', async () => {
  const saved = db('SELECT id, keys_seq FROM users');
  try {
    srv.db.prepare('UPDATE users SET keys_seq = 0').run();
    const c = await fresh(P.back);
    const lean = await c.api('GET', '/api/keys?people=0');
    assert.match(lean.peopleAt, /^k2\./, '0 이어도 peopleAt 을 줌');
    assert.ok(c.calls.includes('GET /api/keys/people?after=0'), c.calls.join(', '));
    for (const id of lean.spaces.flatMap((s) => s.members)) if (id !== c.user.id && !c.vault.trust.users[id]) assert.ok(c.vault.pins.fp[id], `${id} 미리 기억`);
    // 바뀐 것이 없으면 다시 받지 않음
    c.calls.length = 0;
    await c.vault.sync();
    assert.ok(!c.calls.some((x) => x.startsWith('GET /api/keys/people')), c.calls.join(', '));
    // 새로 든 사람(가입하면 순번 = 최댓값 + 1 = 1): since 로 그 사람만
    const late = await signup('late', '늦은이', 'late-password-12');
    assert.equal(db('SELECT keys_seq FROM users WHERE id = ?', late.user.id)[0].keys_seq, 1);
    c.calls.length = 0;
    await c.vault.sync();
    assert.ok(c.calls.some((x) => x.startsWith('GET /api/keys/people?since=')), c.calls.join(', '));
    assert.equal(c.vault.pins.fp[late.user.id], pinOf(late.vault.me));
    // 순번은 움직이지 않은 채 구성원만 늘어도(열쇠가 바뀌지 않은 사람이 공간에 듦) 모르는 사람은 ids= 로 받음
    c.vault.pins.fp = Object.fromEntries(Object.entries(c.vault.pins.fp).filter(([id]) => Number(id) !== late.user.id));
    c.calls.length = 0;
    await c.vault.sync();
    assert.ok(c.calls.some((x) => x.startsWith(`GET /api/keys/people?ids=${late.user.id}&`)), c.calls.join(', '));
    assert.equal(c.vault.pins.fp[late.user.id], pinOf(late.vault.me));
    c.vault.lock();
  } finally {
    const up = srv.db.prepare('UPDATE users SET keys_seq = ? WHERE id = ?');
    for (const r of saved) up.run(r.keys_seq, r.id);
  }
});

// 보안 재검토 LOW-A: peopleAt 은 서버만 푸는 값이에요. 순번이 드러나지 않고, 남의 값이나 지어낸 값, 되돌린 서버의 값으로는 since 를 쓸 수 없어요.
test('보안: peopleAt 은 순번을 드러내지 않고, 남의 값·되돌린 서버에서는 처음부터 다시 받으라고 알림', async () => {
  const { back, admin } = P;
  const mine = (await back.api('GET', '/api/keys?people=0')).peopleAt;
  const theirs = (await admin.api('GET', '/api/keys?people=0')).peopleAt;
  assert.match(mine, /^k2\.[A-Za-z0-9_-]{58}$/, '순번 자릿수와 상관없이 늘 같은 길이');
  assert.equal(theirs.length, mine.length);
  assert.equal((await back.api('GET', '/api/keys?people=0')).peopleAt, mine, '바뀌지 않았으면 같은 값');
  const top = db('SELECT MAX(keys_seq) AS m FROM users')[0].m;
  assert.ok(!mine.includes(String(top)) || String(top).length < 2, '순번을 그대로 싣지 않음');
  assert.notEqual(mine, theirs, '사람마다 다른 값');
  // 정상: since 로 바뀐 사람만(없음)
  assert.deepEqual(await back.api('GET', `/api/keys/people?since=${encodeURIComponent(mine)}&after=0`), { people: [], next: null, hasMore: false });
  // 남의 값·지어낸 값·숫자 순번: 처음부터
  for (const since of [theirs, `k1.${'B'.repeat(40)}`, `k1.${mine.slice(3)}`, `k2.${'C'.repeat(58)}`, '0', String(top)]) { // 지난 모양(k1)도 처음부터
    const out = await back.api('GET', `/api/keys/people?since=${encodeURIComponent(since)}&after=0`);
    assert.equal(out.reset, true, since);
    assert.deepEqual(out.people, []);
  }
  // 서버를 되돌림(순번이 받은 값보다 작아짐): 처음부터
  const saved = db('SELECT id, keys_seq FROM users');
  try {
    srv.db.prepare('UPDATE users SET keys_seq = 0').run();
    assert.equal((await back.api('GET', `/api/keys/people?since=${encodeURIComponent(mine)}&after=0`)).reset, true);
  } finally {
    const up = srv.db.prepare('UPDATE users SET keys_seq = ? WHERE id = ?');
    for (const r of saved) up.run(r.keys_seq, r.id);
  }
});

// 보안 재검토 LOW-B: 열쇠 기억에 든 사람의 지문은 기기마다 달라도 열쇠 기억의 지금 열쇠로 맞춰요(두 기기가 번갈아 덮어쓰지 않게).
test('보안: 지문 기록을 합칠 때 열쇠 기억에 든 사람은 열쇠 기억의 열쇠로 맞춤', async () => {
  const { back } = P;
  const trusted = Object.keys(back.vault.trust.users).map(Number).find((id) => id !== back.user.id);
  assert.ok(trusted, '열쇠 기억에 든 사람');
  const cur = back.vault.trust.users[trusted].cur;
  const want = pinOf({ publicKey: cur[0], signPublicKey: cur[1] });
  // 다른 기기가 올린 것처럼 서버 지문 기록과 이 기기 지문 모두를 다른 값으로
  const row = db('SELECT version FROM key_pins WHERE user_id = ?', back.user.id)[0];
  const other = { v: 1, fp: { ...back.vault.pins.fp, [trusted]: 'e'.repeat(32) } };
  srv.db.prepare('UPDATE key_pins SET version = ?, blob = ? WHERE user_id = ?').run(row.version + 1, e2ee.sealPins(back.vault.me.privateKey, back.user.id, row.version + 1, other), back.user.id);
  back.vault.pins.fp[trusted] = 'd'.repeat(32);
  await back.vault.sync();
  assert.equal(back.vault.pins.fp[trusted], want);
  assert.equal(serverPins(back).fp[trusted], want, '맞춘 값으로 다시 올림');
});

// 보안 재검토 2차 LOW-1: 처음부터 받는 요청에 서버가 reset 을 줘도 '끝까지 받음'으로 치지 않아요(peopleAt 을 올리지 않고 다음 맞추기에 다시).
test('보안: since 없는 요청에 서버가 reset 을 주면 끝까지 받은 것으로 치지 않음', async () => {
  const c = client();
  const real = c.api;
  let forged = true;
  c.api = async (m, p, b) => (forged && p.startsWith('/api/keys/people?after=') ? { people: [], next: null, hasMore: false, reset: true } : real(m, p, b));
  c.vault.api = c.api;
  await loginWith(c, P.back, null);
  assert.equal(c.vault.peopleAt, undefined, '받지 못했으니 순번을 올리지 않음');
  forged = false;
  c.calls.length = 0;
  await c.vault.sync();
  assert.ok(c.calls.includes('GET /api/keys/people?after=0'), '다음 맞추기에서 처음부터 다시 받음');
  assert.match(c.vault.peopleAt, /^k2\./);
  c.vault.lock();
});

// 보안 재검토 2차 LOW-2: 서버 쪽 열쇠 기억에만 든 사람(다른 기기가 넣음)의 열쇠가 이 기기가 기억한 지문과 이어지지 않으면 받아들이지 않아요.
// 정상적인 교체(재설정 증거로 받아들임)는 지문과 맞는 앞 열쇠를 '전에 믿던 열쇠'로 남기므로 받아들여요.
test('보안: 열쇠 기억을 합칠 때 지문과 이어지지 않는 다른 기기의 열쇠는 받지 않고, 지문에서 이어진 교체는 받음', async () => {
  const local = memLocal();
  const c = await loginWith(client(), P.back, local);
  const ops = P.ops.user.id;
  const fp = c.vault.pins.fp[ops];
  assert.ok(fp && !c.vault.trust.users[ops], '지문만 기억한 사람');
  const real = [P.ops.vault.me.publicKey, P.ops.vault.me.signPublicKey];
  assert.equal(pinOf({ publicKey: real[0], signPublicKey: real[1] }), fp);
  const fake = e2ee.generateKeyPair();
  const fakeSign = e2ee.generateSignKeyPair();
  const put = (entry) => {
    const row = db('SELECT version FROM key_trust WHERE user_id = ?', c.user.id)[0];
    const value = { ...serverTrust(c), users: { ...serverTrust(c).users, [ops]: entry } };
    srv.db.prepare('UPDATE key_trust SET version = ?, blob = ? WHERE user_id = ?').run(row.version + 1, e2ee.sealTrust(c.vault.me.privateKey, c.user.id, row.version + 1, value), c.user.id);
  };
  // (가) 다른 기기가 처음 본 값으로 믿은 엉뚱한 열쇠(앞 열쇠 없음): 받지 않고 지문을 지키며, 걸러 낸 기억을 다시 올림
  put({ cur: [fake.publicKey, fakeSign.signPublicKey], old: [] });
  await c.vault.sync();
  assert.equal(c.vault.trust.users[ops], undefined);
  assert.equal(c.vault.pins.fp[ops], fp, '이 기기의 지문을 지킴');
  assert.equal(serverTrust(c).users[ops], undefined, '걸러 낸 기억을 다시 올림');
  // (나) 지문과 맞는 앞 열쇠에서 이어진 교체(다른 기기의 #approveKey): 받아들임
  put({ cur: [fake.publicKey, fakeSign.signPublicKey], old: [[real[0], real[1], {}]] });
  await c.vault.sync();
  assert.deepEqual(c.vault.trust.users[ops]?.cur, [fake.publicKey, fakeSign.signPublicKey]);
  c.vault.lock();
  // 뒷정리: 이 시험이 넣은 기억을 지움(뒤 시험이 진짜 열쇠로 견주게)
  const back = P.back;
  const row = db('SELECT version FROM key_trust WHERE user_id = ?', back.user.id)[0];
  const value = serverTrust(back);
  delete value.users[ops];
  srv.db.prepare('UPDATE key_trust SET version = ?, blob = ? WHERE user_id = ?').run(row.version + 1, e2ee.sealTrust(back.vault.me.privateKey, back.user.id, row.version + 1, value), back.user.id);
});
