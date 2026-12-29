// 로그인이 만료돼도 보내기 전 글·보내지 못한 글·붙인 파일은 잠근 채 남고, 같은 사람이 다시 로그인하면 이어지는지.
// 스스로 로그아웃·원격 로그아웃·사용 중지·계정 삭제와 다른 사람의 로그인에서는 하나도 남지 않는지.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { e2ee } from '../../app/core/index.mjs';
import { MobileRoom } from '../src/bridge/session.js';
import { keepDisk } from '../src/bridge/fileKeep.js';
import { DRAFT_KEEP_MS } from '../src/bridge/draftStore.js';
import { roomDraft, settleUnsent } from '../src/ui/roomDraft.js';
import { aiDraft } from '../src/ui/aiDraft.js';
import { keepFile, lookAt } from '../src/ui/keptFile.js';
import { outItem } from '../../app/src/lib/outbox.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';
import { diskFs } from './support/diskFs.mjs';
import { until } from '../../app/test/support/until.mjs';

const PW = 'correct-horse-1';
const [A, B, C] = ['a@example.com', 'b@example.com', 'c@example.com'];
const KEEP = ['expired', 'unauthorized', 'session_ended', 'password_changed', 'password_recovered', 'password_reset', 'something_new'];
const ERASE = ['logout', 'device_removed', 'disabled', 'account_deleted'];
const phones = []; // 끝날 때 끊어요: 열리지 않은 소켓은 다시 잇기를 되풀이해 시험이 끝나지 않아요
after(() => { for (const room of phones) room.conn.disconnect(); });
const settle = () => new Promise((r) => { setTimeout(r, 20); });

async function phone() {
  const server = fakeServer();
  for (const email of [A, B, C]) await server.addUser(email, PW);
  const secure = memorySecure(); const prefs = memoryPrefs(); const backends = memoryBackends(); const disk = diskFs(); const sockets = fakeSockets();
  const start = () => { const room = new MobileRoom({
    secure, prefs, push: { start: async () => {}, stop: async () => {} }, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    disk: keepDisk(disk), deviceName: () => '시험 iPhone', fetch: (...x) => (p.fetch || server.fetch)(...x), WebSocket: sockets.FakeSocket, kdf: { N, minN: N },
  }); phones.push(room); return room; };
  const db = (kind, id) => [...backends.dbs].filter(([n, m]) => n.startsWith(`ohabout-${kind}-${id}@`) && m.size).flatMap(([, m]) => [...m.keys()]);
  const p = {
    start, server, secure, prefs, backends, disk, sockets, db,
    /** 이 폰에 남은 것: 글 줄 · 온전한 파일 수 · 남긴 열쇠의 주인들 */
    left: (id) => ({ rows: db('trust', id).filter((k) => k.startsWith('draft')).sort(), files: [...disk.files.keys()].filter((f) => f.endsWith('.ok') && f.includes(`-${id}_`)).length, held: p.held() }),
    held: () => JSON.parse(secure.map.get('held') || '[]').map((x) => x.userId),
    login: async (room, email = A) => (await room.login(email, PW)).id,
    end: (reason) => { for (const t of server.sessions.keys()) { if (reason) server.ended.set(t, reason); } server.sessions.clear(); },
  };
  return p;
}
const C_ID = 3; // 세 번째로 만든 사람
const NONE = { rows: [], files: 0, held: [] };
const kept = (id) => ({ rows: ['draft:chat:5/0', 'draft:solo:claude:a', 'draft:unsent:6/0'], files: 2, held: [id] });

async function attach(room, blob) {
  const f = { key: crypto.randomUUID(), blob, ...(await lookAt(blob)) };
  await keepFile(room.drafts, f, { room: true });
  return f;
}
/** 쓰던 글(파일과 함께), 보내지 못한 글(파일과 함께), 에이전트에게 쓰던 글 */
async function fill(room, id, who = '') {
  roomDraft(room, id, 5).edit({ text: `${who}쓰던 글`, files: [await attach(room, new File([`${who}가 내용`], '가.txt', { type: 'text/plain' }))] });
  const six = roomDraft(room, id, 6);
  six.edit({ text: `${who}못 보낸 글`, files: [await attach(room, new File([`${who}나 내용`], '나.txt', { type: 'text/plain' }))] });
  const me = { id, name: '나' };
  void six.post((f, cid) => outItem({ roomId: 6, threadId: null, body: { kind: 'chat', body: f.text, clientId: cid }, text: f.text, files: f.files, me, cid }), async () => { throw Object.assign(new Error('끊김'), { code: 'offline' }); });
  aiDraft(room, id, 'solo:claude:a').set('text', `${who}시킬 말`);
  await room.drafts.flush(); await settle();
}
async function check(room, id, who = '', why = '') {
  const five = roomDraft(room, id, 5); const six = roomDraft(room, id, 6);
  await five.load(); await six.load();
  const [row, ...more] = six.snapshot().outbox;
  assert.deepEqual([five.snapshot().text, six.snapshot().text, row?.text, row?.state, more.length, aiDraft(room, id, 'solo:claude:a').state.text], [`${who}쓰던 글`, '', `${who}못 보낸 글`, 'queued', 0, `${who}시킬 말`], why);
  assert.deepEqual([await five.snapshot().files[0].blob.text(), await row.uploads[0].blob.text()], [`${who}가 내용`, `${who}나 내용`], why);
}
const blank = (room, id, why) => {
  assert.deepEqual([5, 6].map((r) => { const { text, files, outbox } = roomDraft(room, id, r).snapshot(); return [text, files.length, outbox.length]; }), [['', 0, 0], ['', 0, 0]], why);
  assert.equal(aiDraft(room, id, 'solo:claude:a').state.text, '', why);
};

test('만료: 글·보내지 못한 글·파일이 잠긴 채 남고 로그인과 대화 사본은 지워지며, 다시 로그인하면 그대로이고 이어지면 저절로 한 번 감(D-48)', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); const { token } = room.conn;
  await fill(room, id);
  room.store.put(5, 1, { by: id, mid: 'm1', rev: 0, text: '받은 글' }); await room.store.flush();
  room.vault.local.save({ version: 1, publicKey: 'p', trust: {} }); await settle();
  roomDraft(room, id, 7).edit({ text: '멈추기 전에 끝난 글' }); // 아직 저장하지 않은 글
  const session = JSON.parse(p.secure.map.get('session'));
  await room.expire('expired'); await settle();

  assert.deepEqual(p.left(id), { ...kept(id), rows: [...kept(id).rows, 'draft:chat:7/0'].sort() });
  assert.deepEqual([p.db('chats', id), p.db('trust', id).filter((k) => !k.startsWith('draft:'))], [[], []], '대화 사본과 열쇠 기억은 지움');
  assert.deepEqual([...p.secure.map.keys()], ['held']);
  for (const secret of [token, session.privateKey, session.signKey]) assert.ok(!p.secure.map.get('held').includes(JSON.stringify(secret)), '로그인은 남지 않음');
  const raw = [...p.backends.dbs.values()].flatMap((m) => [...m.values()].map((v) => Buffer.from(v).toString('utf8'))).join() + [...p.disk.files.values()].map((v) => Buffer.from(v, 'base64').toString('utf8')).join();
  assert.ok(!/쓰던|보낸|시킬|내용|멈추기|가\.txt/.test(raw), '평문이 없음');
  assert.deepEqual([room.drafts, room.user, room.vault.unlocked], [null, null, false]);

  const two = p.start(); // 로그인 화면에서 앱을 껐다 켜도
  assert.equal((await two.restore()).status, 'none');
  assert.equal(await p.login(two), id);
  await check(two, id);
  assert.equal(roomDraft(two, id, 7).snapshot().text, '멈추기 전에 끝난 글');
  await settleUnsent(two, id).catch?.(() => {}); await settle();
  assert.equal(p.server.calls.some((c) => c.method === 'POST' && /messages|files/.test(c.path)), false, '이어지기 전에는 보내지 않음');
  assert.deepEqual(p.held(), [], '이어 쓴 뒤에는 로그인과 함께만 둠');
  const three = p.start(); assert.equal((await three.restore()).status, 'ok'); await check(three, id, '', '다시 켬');
  const { cid } = roomDraft(three, id, 6).snapshot().outbox[0]; const sent = []; // 서버와 이어짐(시험의 소켓은 열리지 않아요)
  three.uploadFile = async (_room, bytes, { name }) => { sent.push([name, new TextDecoder().decode(bytes)]); return { id: 's1' }; };
  three.api = async (m, path, body) => { sent.push([m, path, body.clientId, body.body]); return { messages: [{ id: 1 }] }; };
  Object.defineProperty(three, 'connected', { value: true });
  await Promise.all([settleUnsent(three, id), settleUnsent(three, id)]); await until(() => !roomDraft(three, id, 6).snapshot().outbox.length, '보냄');
  assert.deepEqual(sent, [['나.txt', '나 내용'], ['POST', '/api/rooms/6/messages', cid, '못 보낸 글']]);
  await three.drafts.flush(); await settle(); assert.deepEqual(p.left(id).rows, ['draft:chat:5/0', 'draft:chat:7/0', 'draft:solo:claude:a'], '쓰던 글은 그대로');
});

// 까닭이 오는 세 길: 열린 소켓의 4401, 쓰다가 받은 401, 앱을 켤 때의 401
const WAYS = {
  소켓: async (p, room, reason) => { p.end(); await settle(); p.sockets.list.at(-1).fire('close', { code: 4401, reason }); await until(() => !room.user, '끝남'); },
  요청: async (p, room, reason) => { p.end(reason); await assert.rejects(room.api('GET', '/api/me')); await until(() => !room.user, '끝남'); },
  '켤 때': async (p, room, reason) => { p.end(reason); room.conn.disconnect(); assert.equal((await p.start().restore()).status, 'expired'); },
};
for (const [way, act] of Object.entries(WAYS)) {
  test(`까닭(${way}): 만료와 비밀번호 바뀜·모르는 까닭은 남기고, 로그아웃·원격 로그아웃·사용 중지·계정 삭제는 모두 지움`, async () => {
    for (const reason of [...KEEP, ...ERASE]) {
      const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id);
      await act(p, room, reason); await settle();
      assert.equal(p.secure.map.has('session'), false, reason);
      assert.deepEqual(p.left(id), KEEP.includes(reason) ? kept(id) : NONE, reason);
      const next = p.start(); await next.restore(); await p.login(next);
      if (KEEP.includes(reason)) await check(next, id, '', reason); else blank(next, id, reason);
    }
  });
}

test('요청의 401 과 소켓의 4401 이 겹쳐 와도 한 번 남기고, 어느 한쪽이라도 원격 로그아웃이면 모두 지움', async () => {
  for (const [one, two, out] of [['expired', 'session_ended', KEEP], ['expired', 'device_removed', ERASE], ['device_removed', 'expired', ERASE]]) {
    const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id);
    await Promise.all([room.expire(one), room.expire(two)]); await settle();
    assert.deepEqual([p.left(id).rows, p.left(id).files], out === KEEP ? [kept(id).rows, 2] : [[], 0], `${one} ${two}`);
    await p.start().restore(); await settle(); assert.deepEqual(p.left(id), out === KEEP ? kept(id) : NONE);
  }
});

test('스스로 로그아웃하면 모두 지우고, 남긴 것이 없으면 만료돼도 열쇠를 남기지 않음', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room);
  await fill(room, id); await room.expire(); await p.login(room); await check(room, id);
  await room.logout(); await settle();
  assert.deepEqual([p.left(id), p.secure.map.size], [NONE, 0]);
  await p.login(room); blank(room, id); await room.expire(); await settle();
  assert.deepEqual([p.left(id), stored(p)], [NONE, 0], '남길 것이 없음');
});

test('열쇠가 바뀐 로그인(locked)도 같은 사람의 글은 남김', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id);
  p.server.rotateKeys(A); room.conn.disconnect();
  assert.equal((await p.start().restore()).status, 'locked'); await settle();
  assert.deepEqual(p.left(id), kept(id));
});

test('다른 사람이 로그인하면 그때 지우고 보이지 않으며, 그 뒤 앞 사람이 로그인해도 없음', async () => {
  const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a, 'a '); await room.expire(); await settle();
  await assert.rejects(room.login(B, 'wrong-password-1')); assert.deepEqual(p.left(a), kept(a), '로그인하지 못한 사람 때문에 지우지는 않음');
  const b = await p.login(room, B); await settle();
  assert.deepEqual(p.left(a), NONE); blank(room, b, '다른 사람');
  assert.deepEqual(p.db('trust', a), []);
  await room.logout(); await p.login(room); blank(room, a, '지운 뒤');
});

test('기기 보관소가 잠겨 로그인을 읽지 못한 채 끝나면: 만료는 그대로 두고, 원격 로그아웃은 지우며, 다른 사람이 로그인하면 남은 것도 지움', async () => {
  const broken = async (p, act) => { const real = { ...p.secure }; for (const k of ['get', 'set', 'remove']) p.secure[k] = async () => { throw new Error('잠김'); }; await act(); await settle(); Object.assign(p.secure, real); };
  let p = await phone(); let room = p.start(); let id = await p.login(room); await fill(room, id);
  await broken(p, () => room.expire()); await p.login(room); await check(room, id);
  await broken(p, () => room.expire('device_removed')); assert.deepEqual(p.left(id), NONE, '원격 로그아웃');
  await p.login(room); blank(room, id);

  p = await phone(); room = p.start(); id = await p.login(room); await fill(room, id);
  await broken(p, () => room.expire()); const b = await p.login(room, B); await settle();
  assert.deepEqual([p.left(id), p.db('trust', id)], [NONE, []]); blank(room, b);

  // 읽기만 거절해도(지우기는 됨) 로그인 자료를 지우지 않아요: 글을 여는 열쇠가 거기에만 있어요
  p = await phone(); room = p.start(); id = await p.login(room); await fill(room, id); const { get } = p.secure;
  p.secure.get = async () => { throw new Error('잠김'); }; await room.expire(); await settle(); p.secure.get = get;
  assert.deepEqual([p.left(id), p.secure.map.has('session')], [{ rows: kept(id).rows, files: 2, held: [] }, true]); await p.login(room); await check(room, id);
});

/** 기기 보관소가 남길 글의 열쇠를 적지 못하게 함 → 다시 되게 하는 함수 */
const refuse = (p) => { const { set } = p.secure; p.secure.set = async (k, v) => { if (k === 'held') throw new Error('못 씀'); return set(k, v); }; return () => { p.secure.set = set; }; };
const told = (p) => calls(p, '/api/session-ends').flatMap((c) => c.body.wiped || []);
const full = { rows: kept(1).rows, files: 2, held: [] };

test('만료를 적는 순간 기기 보관소가 쓰기를 거절하면 글도 로그인 자료도 지우지 않고, 앞에 오거나 다시 켤 때 이어서 하며, 지웠다고 알리지 않음', async () => {
  for (const way of ['앞에 옴', '다시 켬', '바로 로그인']) {
    const p = await phone(); let room = p.start(); const id = await p.login(room); await fill(room, id); const heal = refuse(p);
    p.end('password_changed'); await room.expire('password_changed'); await settle();
    assert.deepEqual([p.left(id), room.user, p.secure.map.has('session')], [full, null, true], way);
    room.foreground(); await settle(); assert.deepEqual(p.left(id), full, '아직 거절함');
    if (way !== '바로 로그인') {
      heal(); if (way === '앞에 옴') room.foreground(); else { room = p.start(); assert.equal((await room.restore()).status, 'expired'); }
      await settle(); assert.deepEqual([p.left(id), p.secure.map.has('session')], [kept(id), false], way);
    }
    await p.login(room); await check(room, id, '', way); assert.deepEqual(told(p), [], way);
  }
});

test('적지 못한 채로 있는 동안 이 폰을 내보냈으면 지우고, 목록에 없는 사람이 로그인하면 보이지 않고 지움', async () => {
  let p = await phone(), room = p.start(), id = await p.login(room); await fill(room, id); const { token } = room.conn; refuse(p);
  p.end('password_changed'); await room.expire('password_changed'); await settle(); p.server.ended.set(token, 'device_removed'); room.foreground(); await settle();
  assert.deepEqual([p.left(id), stored(p), told(p)], [NONE, 0, [e2ee.sha256Hex(token)]]);

  p = await phone(); room = p.start(); id = await p.login(room); await fill(room, id); refuse(p); p.end(); await room.expire(); await settle();
  const b = await p.login(room, B); await settle(); blank(room, b); assert.deepEqual([p.left(id), p.db('trust', id)], [NONE, []]);
});

test('여러 계정: 적지 못한 계정을 다른 계정의 로그인이 덮지 않고, 세워 둔 줄도 그대로 둬 다음에 이어서 함', async () => {
  const { p, room, a, b, keyOf } = await pair(); p.end(); const heal = refuse(p); await room.expire(); await settle();
  assert.deepEqual(p.left(b).rows.length, 3);
  assert.equal((await room.switchTo(await keyOf(room, a))).status, 'expired'); assert.deepEqual([p.left(a).rows.length, p.secure.map.has('parked')], [3, true], '세워 둔 줄');
  const c = await p.login(room, C); await settle(); blank(room, c); assert.deepEqual([p.left(a).rows.length, p.left(b).rows.length, room.remembered], [3, 3, false]);
  heal(); room.conn.disconnect(); const two = p.start(); assert.equal((await two.restore()).status, 'expired'); await settle();
  await p.login(two, B); await check(two, b, 'b '); await two.park(); await p.login(two); await check(two, a, 'a ');
});

test('열쇠가 바뀐 로그인도 글을 남겨 적지 못했으면 서버의 로그인을 먼저 끝내지 않음(끝내면 다음에 로그아웃한 것으로 보고 지움)', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id); const heal = refuse(p);
  p.server.rotateKeys(A); room.conn.disconnect();
  assert.equal((await p.start().restore()).status, 'locked'); await settle(); assert.deepEqual([p.left(id), calls(p, '/api/logout').length], [full, 0]);
  heal(); assert.equal((await p.start().restore()).status, 'locked'); await settle(); assert.deepEqual([p.left(id), calls(p, '/api/logout').length], [kept(id), 1]);
});

/** 앞사람 a 의 로그인이 기기 보관소에 남은 채 b 가 이번 실행만 로그인한 폰. 만료: a 는 끝났는데 열쇠를 옮겨 적지 못함 · 못 읽음: 켤 때 보관소를 한 번 못 읽음(a 는 로그인된 채) */
async function behind(why) {
  const p = await phone(); let room = p.start(), heal;
  if (why === '만료') { await p.login(room, C); await room.park(); }
  const a = await p.login(room); await fill(room, a, 'a ');
  if (why === '만료') { heal = refuse(p); p.server.sessions.delete(room.conn.token); p.server.ended.set(room.conn.token, 'password_changed'); await room.expire('password_changed'); } else {
    const { get } = p.secure; p.secure.get = async (k) => { if (k === 'session') throw new Error('잠김'); return get(k); }; heal = () => { p.secure.get = get; };
    room.conn.disconnect(); room = p.start(); assert.equal((await room.restore()).status, 'none');
  }
  await settle(); const b = await p.login(room, B); await fill(room, b, 'b '); assert.equal(room.remembered, false);
  return { p, room, a, b, heal };
}
const recover = (p, room, answer) => { // 가짜 서버에는 비밀번호 재설정이 없어, 답만 새 로그인으로 바꿔요
  room.deviceApproval = { reset() {}, renew: async () => { const keys = [e2ee.generateKeyPair(), e2ee.generateSignKeyPair()]; p.server.sessions.set('t-new', answer.id); return { token: 't-new', user: answer, publicKey: keys[0].publicKey, privateKey: keys[0].privateKey, ...keys[1] }; } };
  return room.identityFinish('123456', 'correct-horse-2');
};
const OUT = {
  로그아웃: (r) => r.logout(),
  내보냄: (r, p) => { p.server.ended.set(r.conn.token, 'device_removed'); p.server.sessions.delete(r.conn.token); return r.expire('device_removed'); },
  만료: (r, p) => { p.server.ended.set(r.conn.token, 'password_changed'); p.server.sessions.delete(r.conn.token); return r.expire('password_changed'); },
  '계정 삭제': async (r, p) => {
    const { fetch } = p.server, requestId = 'r-1', { token } = r.conn; r.deletion = { requestId, serverUrl: r.serverUrl, token, userId: r.user.id };
    p.fetch = async (u, i) => (String(u).endsWith('/account-deletion') ? new Response(JSON.stringify({ requestId, state: 'server_removed' }), { status: 200, headers: { 'content-type': 'application/json' } }) : fetch(u, i));
    assert.equal((await r.checkAccountDeletion()).state, 'server_removed'); p.fetch = null;
  },
};
for (const why of ['만료', '못 읽음']) for (const [way, out] of Object.entries(OUT)) for (const healed of [true, false]) {
  test(`이번 실행만 로그인한 사람이 나가도(${way}) 보관소에 남은 앞사람(${why})의 글과 로그인은 그대로이고, 나간 사람의 것만 지움(보관소 ${healed ? '풀림' : '계속 거절'})`, async () => {
    const { p, room, a, b, heal } = await behind(why); if (healed) heal();
    const before = p.secure.map.get('session');
    await out(room, p); await settle();
    assert.deepEqual([p.left(a).rows, p.left(a).files, p.secure.map.get('session')], [full.rows, 2, before]);
    if (way !== '만료') assert.deepEqual([p.db('trust', b), p.left(b).files], [[], 0], '나간 사람의 것은 없음');
    assert.equal(told(p).some((x) => x === e2ee.sha256Hex(JSON.parse(before).token)), false, '앞사람의 것을 지웠다고 알리지 않음');
    heal(); room.conn.disconnect(); const two = p.start(); assert.equal((await two.restore()).status, why === '만료' ? 'expired' : 'ok', why); await settle();
    if (why === '만료') await p.login(two); await check(two, a, 'a ');
  });
}

test('이번 실행만 로그인한 사람이 비밀번호를 새로 정하거나, 나갔다 다시 로그인하거나, 세워 둔 계정으로 바꿔도 앞사람의 글은 남음', async () => {
  for (const go of ['비밀번호', '다시 로그인', '바꾸기']) for (const healed of [true, false]) {
    const { p, room, a, b, heal } = await behind('만료'); if (healed) heal(); const why = `${go} ${healed}`;
    if (go === '비밀번호') await recover(p, room, { id: b, email: B, name: '시험' });
    else { await room.logout(); await settle(); if (go === '다시 로그인') await p.login(room, B); else assert.equal((await room.switchTo((await room.accounts()).find((x) => x.userId === C_ID).key)).status, 'ok'); }
    await settle(); assert.deepEqual([p.left(a).rows, p.left(a).files], [full.rows, 2], why);
    heal(); room.conn.disconnect(); const two = p.start(); await two.restore(); await settle(); await p.login(two); await check(two, a, 'a ', why);
  }
});

test('이번 실행만 다시 로그인한 본인이 로그아웃하면, 그때도 보관소를 읽지 못했어도 다음에 켤 때 모두 지우고 로그인돼 있지 않음. 그 전에 다시 로그인했으면 지우지 않음', async () => {
  const start = async () => {
    const p = await phone(); let room = p.start(); const a = await p.login(room); await fill(room, a); room.conn.disconnect();
    const real = { ...p.secure }; for (const k of ['get', 'set', 'remove']) p.secure[k] = async () => { throw new Error('잠김'); };
    room = p.start(); assert.equal((await room.restore()).status, 'none'); await p.login(room); await room.logout(); await settle(); return { p, room, a, heal: () => Object.assign(p.secure, real) };
  };
  const one = await start(); one.heal(); assert.equal((await one.p.start().restore()).status, 'none'); await settle();
  assert.deepEqual([one.p.left(one.a), stored(one.p)], [NONE, 0]);
  const two = await start(); two.heal(); await two.p.login(two.room); await fill(two.room, two.a); two.room.conn.disconnect();
  const again = two.p.start(); assert.equal((await again.restore()).status, 'ok'); await settle(); await check(again, two.a);
});

test('로그인할 때 이 폰이 아는 옛 로그인의 해시만 함께 보냄. 백업으로 옮긴 새 폰(기기 보관소가 빔)은 하나도 모름', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id); const one = room.conn.token; const sent = () => calls(p, '/api/login').at(-1).body;
  assert.deepEqual(sent().ends, []);
  p.end('password_changed'); await room.expire('password_changed'); await settle(); await p.login(room); assert.deepEqual(sent().ends, [e2ee.sha256Hex(one)], '글이 남아 있던 로그인');
  await room.park(); const two = JSON.parse(p.secure.map.get('parked'))[0].token; await p.login(room, B); assert.deepEqual(sent().ends, [e2ee.sha256Hex(two)], '세워 둔 로그인');
  const q = await phone(); const old = q.start(); await q.login(old); const gone = old.conn.token; q.end('password_changed'); await old.expire('password_changed'); await settle(); await q.login(old);
  assert.deepEqual(calls(q, '/api/login').at(-1).body.ends, [e2ee.sha256Hex(gone)], '남길 것이 없던 로그인');
  const { install } = calls(q, '/api/login').at(-1).body; q.end(); await old.expire(); await settle(); q.secure.map.clear(); await q.login(q.start());
  assert.deepEqual([calls(q, '/api/login').at(-1).body.install, calls(q, '/api/login').at(-1).body.ends], [install, []]);
  const locked = await phone(); locked.secure.get = async () => { throw new Error('잠김'); }; await locked.login(locked.start()); assert.deepEqual(calls(locked, '/api/login').at(-1).body.ends, [], '읽지 못해도 로그인은 됨');
});

test('이메일의 대소문자만 다르면 같은 사람', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id); await room.expire(); await settle();
  const list = JSON.parse(p.secure.map.get('held')); p.secure.map.set('held', JSON.stringify(list.map((x) => ({ ...x, email: 'A@Example.com' }))));
  await p.login(room); await check(room, id);
});

test('여러 계정: 세워 둔 계정이 만료돼도 그 계정의 것이 남고, 계정을 바꾸거나 다른 계정이 로그아웃하거나 새 사람이 로그인해도 그대로임', async () => {
  const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a, 'a ');
  const old = room.conn.token; await room.park();
  const b = await p.login(room, B); await fill(room, b, 'b ');
  p.server.sessions.delete(old);
  const keyOf = async (r, uid) => (await r.accounts()).find((x) => x.userId === uid).key;
  assert.equal((await room.switchTo(await keyOf(room, a))).status, 'expired'); await settle();
  assert.deepEqual([p.left(a), room.user.id], [kept(a), b]); await check(room, b, 'b ', '쓰던 계정은 그대로');
  assert.deepEqual((await room.accounts()).map((x) => [x.userId, x.ended]), [[b, undefined], [a, true]]);
  let two = p.start(); assert.equal((await two.restore()).status, 'ok'); await settle();
  assert.deepEqual(p.left(a), kept(a), 'b 로 다시 켬'); await check(two, b, 'b ');
  await two.park({ email: A }); await p.login(two); await check(two, a, 'a ', '다시 로그인');

  // 지금 계정이 만료되고 세워 둔 계정으로 바꿨다 돌아옴
  await two.expire(); assert.equal((await two.switchTo(await keyOf(two, b))).status, 'ok'); await settle();
  assert.deepEqual(p.left(a), kept(a)); await check(two, b, 'b ', '바꾼 계정');
  await two.logout(); await settle(); assert.deepEqual([p.left(a), p.left(b).rows], [kept(a), []], '다른 계정의 로그아웃');
  await p.login(two); await check(two, a, 'a ', '돌아옴');

  await two.park(); await p.login(two, B); await fill(two, b, 'b '); await two.expire(); await settle();
  await p.login(two, C); await settle();
  assert.deepEqual([p.left(b).rows.length, p.left(a).rows.length, (await two.accounts()).map((x) => [x.userId, x.ended])], [3, 3, [[C_ID, undefined], [a, undefined], [b, true]]], '새 사람: 목록에 있는 계정의 것은 그대로');
});

test('세워 둔 계정이 원격 로그아웃됐거나 내가 뺐으면 지우고, 두 자리에 남은 같은 계정이 만료되면 한 번만 남김', async () => {
  for (const reason of [...ERASE, 'forget']) {
    const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a);
    const old = room.conn.token; await room.park(); await p.login(room, B);
    const { key } = (await room.accounts()).find((x) => x.userId === a);
    if (reason === 'forget') await room.forgetParked(key); else { p.server.sessions.delete(old); p.server.ended.set(old, reason); await room.switchTo(key); }
    await settle(); assert.deepEqual(p.left(a), NONE, reason);
  }
  const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a);
  await room.park(); await p.login(room); await room.expire(); await settle();
  assert.deepEqual([p.left(a), await room.accounts(), p.secure.map.has('parked')], [kept(a), [], false]);
  await p.login(room); await check(room, a);
});

test('남긴 것도 지금의 기한 그대로: 30일이 지난 줄은 켤 때 치우고, 다 치우면 열쇠도 없애며, 주인 없는 파일을 남기지 않음', async (t) => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id);
  const day = 24 * 3600e3; const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: now + 10 * day });
  const later = p.start(); await later.restore();
  roomDraft(later, id, 8).edit({ text: '열흘 뒤의 글' }); await later.drafts.flush();
  await later.expire(); await settle();
  t.mock.timers.setTime(now + DRAFT_KEEP_MS + day);
  await p.start().restore(); await settle();
  assert.deepEqual(p.left(id), { rows: ['draft:chat:8/0'], files: 0, held: [id] });
  t.mock.timers.setTime(now + DRAFT_KEEP_MS + 11 * day);
  await p.start().restore(); await settle();
  assert.deepEqual([p.left(id), stored(p), p.disk.files.size], [NONE, 0, 0]);
});

test('읽을 수 없는 줄이 섞여도 만료한 지 30일이 지나면 통째로 치움', async (t) => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id);
  [...p.backends.dbs].find(([n]) => n.startsWith(`ohabout-trust-${id}@`))[1].set('draft:chat:9/0', new Uint8Array(3));
  await room.expire(); await settle(); assert.deepEqual([p.left(id).files, p.held()], [2, [id]]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + DRAFT_KEEP_MS + 1000 });
  await p.start().restore(); await settle();
  assert.deepEqual([p.left(id), p.disk.files.size], [NONE, 0]);
});

test('앱을 지웠다 다시 깔아 자료만 없어졌거나 적은 열쇠가 상했으면 열쇠를 치우고 평소처럼 로그인함', async () => {
  for (const spoil of [(p) => { p.backends.dbs.clear(); p.disk.files.clear(); }, (p) => p.secure.map.set('held', '{상함'), (p) => p.secure.map.set('held', '[null,{"userId":1}]')]) {
    const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id); await room.expire(); await settle();
    spoil(p); const two = p.start(); assert.equal((await two.restore()).status, 'none'); await settle();
    assert.equal(p.disk.ids().length, 0);
    await p.login(two); await two.expire(); await p.login(two);
    roomDraft(two, id, 5).edit({ text: '새 글' }); await two.expire(); await p.login(two);
    assert.equal(roomDraft(two, id, 5).snapshot().text, '새 글');
  }
});

test('1.0.97 이 남긴 로그인(글 보관이 없던 판)이 만료돼 있어도 평소처럼 지우고 로그인함', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); room.vault.local.save({ version: 1, publicKey: 'p', trust: {} });
  await settle(); room.conn.disconnect(); p.end();
  const two = p.start(); assert.equal((await two.restore()).status, 'expired'); await settle();
  assert.deepEqual([p.left(id), p.db('trust', id), stored(p)], [NONE, [], 0]);
  await p.login(two); await fill(two, id); await two.expire(); await p.login(two); await check(two, id);
});

// ---------- 하다 만 일: 로그아웃하다, 새로 로그인하다 앱이 꺼짐

/** 기기 보관소에 남은 것의 수(지웠다고 알릴 해시는 뺌) */
const stored = (p) => [...p.secure.map.keys()].filter((k) => k !== 'clearedEnds').length;
const calls = (p, path) => p.server.calls.filter((c) => c.path === path);
/** 이 요청의 답을 받기 전에 앱이 꺼짐(서버는 받았음) */
const dieAt = (p, path) => { p.fetch = async (u, i) => { const r = await p.server.fetch(u, i); return String(u).endsWith(path) ? new Promise(() => {}) : r; }; };

test('스스로 로그아웃하는 중에 앱이 꺼지면 다음에 켤 때 서버에 한 번 더 알리고 모두 지움(닿지 못해도, 까닭을 몰라도)', async () => {
  for (const down of [false, true]) {
    const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id); const { token } = room.conn;
    dieAt(p, '/api/logout'); void room.logout(); await until(() => calls(p, '/api/logout').length, '물음'); await settle();
    assert.deepEqual(p.left(id).rows, kept(id).rows, '아직 지우기 전에 꺼짐');
    p.fetch = null; p.server.down = down;
    const two = p.start(); assert.equal((await two.restore()).status, 'none'); await settle();
    assert.deepEqual([p.left(id), [...p.secure.map.keys()], p.disk.files.size], [NONE, down ? ['left'] : [], 0], '닿지 못했으면 끝낼 로그인만 적어 둠');
    if (!down) assert.deepEqual(calls(p, '/api/logout').map((c) => c.token), [token, token]);
    p.server.down = false; two.foreground(); await until(() => !p.secure.map.has('left'), '이어지면 끝냄'); assert.equal(p.server.sessions.has(token), false);
    await p.login(two); blank(two, id);
  }
});

test('로그아웃한다는 표시를 적지 못해도 로그아웃은 됨', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id);
  const { set } = p.secure; p.secure.set = async () => { throw new Error('못 씀'); };
  await room.logout(); await settle(); p.secure.set = set;
  assert.deepEqual([p.left(id), p.secure.map.size, p.server.sessions.size, room.user], [NONE, 0, 0, null]);
});

test('새 사람이 로그인을 저장한 직후 꺼지면 앞 사람이 남긴 것을 다음에 켤 때 마저 지움', async () => {
  for (const seen of [true, false]) { // 앞 사람의 만료를 앱이 알고 남겼을 때 · 앞 로그인이 그대로 저장돼 있을 때
    const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a);
    if (seen) await room.expire(); else room.conn.disconnect();
    await settle();
    const real = { ...p.secure }; const drop = p.backends.drop; let dead = false;
    p.secure.set = async (k, v) => { if (dead) return new Promise(() => {}); await real.set(k, v); if (k === 'session') dead = true; return undefined; };
    p.backends.drop = (n) => (dead ? new Promise(() => {}) : drop(n));
    void p.start().login(B, PW).catch(() => {}); await until(() => dead, '저장함'); await settle();
    Object.assign(p.secure, real); p.backends.drop = drop;
    assert.deepEqual(p.left(a).rows, kept(a).rows, '지우기 전에 꺼짐');
    const two = p.start(); assert.equal((await two.restore()).user.email, B); await settle();
    assert.deepEqual([p.left(a), p.db('trust', a)], [NONE, []]);
    assert.equal(JSON.parse(p.secure.map.get('session')).fresh, undefined);
  }
});

// ---------- 끝난 뒤에 바뀐 까닭

test('먼저 끝난 로그인의 계정이 그 뒤에 지워졌거나 중지됐거나 이 폰을 내보냈으면, 켤 때와 앞에 올 때 해시로만 물어 지움. 모르는 까닭·닿지 못함은 그대로', async () => {
  for (const [when, wake] of [['켤 때', async (p) => { await p.start().restore(); }], ['앞에 올 때', async (p, room) => { room.foreground(); }]]) {
    for (const reason of ['device_removed', 'disabled', 'account_deleted', 'password_changed', 'logout', undefined, '끊김', '옛 서버']) {
      const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id); const { token } = room.conn;
      p.end('password_changed'); await room.expire('password_changed'); await settle();
      if (reason === '끊김') p.server.down = true;
      else if (reason === '옛 서버') p.fetch = async (u, i) => (String(u).endsWith('/session-ends') ? new Response('{"error":{"code":"not_found","message":"x"}}', { status: 404 }) : p.server.fetch(u, i));
      else if (reason) p.server.ended.set(token, reason); else p.server.ended.clear();
      let told = 0; room.on('accounts', () => { told += 1; });
      await wake(p, room); await settle();
      const gone = ['device_removed', 'disabled', 'account_deleted'].includes(reason);
      assert.deepEqual(p.left(id), gone ? NONE : kept(id), `${when} ${reason}`);
      if (when === '앞에 올 때') assert.equal(told, gone ? 1 : 0);
      const asked = calls(p, '/api/session-ends');
      if (!['끊김', '옛 서버'].includes(reason)) assert.deepEqual(asked.map((c) => [c.body, c.token]), [[{ sessions: [e2ee.sha256Hex(token)] }, ''], ...(gone ? [[{ sessions: [], wiped: [e2ee.sha256Hex(token)] }, '']] : [])], '묻고, 지웠으면 지웠다고 알림');
      assert.ok(!JSON.stringify([asked.map((c) => c.body), JSON.parse(p.secure.map.get('held') || '[]')]).includes(JSON.stringify(token)), '로그인 값은 보내지도 두지도 않음');
    }
  }
});

test('끝난 로그인이 남긴 것이 없게 되면 그 해시로 서버에 알림: 지웠을 때, 남길 것이 없었을 때. 남아 있는 동안과 스스로 로그아웃한 것은 알리지 않고, 닿지 못하면 다음에 앞에 올 때 다시', async () => {
  const wiped = (p) => calls(p, '/api/session-ends').flatMap((c) => c.body.wiped || []);
  let p = await phone(), room = p.start(), id = await p.login(room); await fill(room, id); let { token } = room.conn;
  p.end('password_changed'); await room.expire('password_changed'); await settle(); room.foreground(); await settle();
  assert.deepEqual(wiped(p), [], '글이 남아 있음');
  p.server.ended.set(token, 'device_removed');
  const { drop } = p.backends; p.backends.drop = async () => { throw new Error('못 지움'); };
  room.foreground(); await settle(); p.backends.drop = drop;
  assert.deepEqual(wiped(p), [], '지우지 못했으면 지웠다고 하지 않음');

  p = await phone(); room = p.start(); id = await p.login(room); await fill(room, id); ({ token } = room.conn);
  p.end('password_changed'); await room.expire('password_changed'); await settle(); p.server.ended.set(token, 'device_removed');
  const { fetch } = p; p.fetch = async (u, i) => { if (String(u).endsWith('/session-ends') && JSON.parse(i.body).wiped) throw new Error('끊김'); return (fetch || p.server.fetch)(u, i); };
  room.foreground(); await settle();
  assert.deepEqual([p.left(id), wiped(p)], [NONE, []]);
  p.fetch = fetch || p.server.fetch; const two = p.start(); await two.restore(); await settle(); two.foreground(); await settle();
  assert.deepEqual(wiped(p), [e2ee.sha256Hex(token)], '앱을 다시 켜도 한 번 알리고, 앞에 올 때마다 되풀이하지는 않음');
  room.conn.disconnect(); two.conn.disconnect(); await p.start().restore(); await settle(); assert.equal(wiped(p).length, 2, '30일 동안 켤 때 다시 알려, 그 사이 본인이 그 줄을 또 눌렀어도 남은 것 없음으로 돌아옴');
  assert.ok(calls(p, '/api/session-ends').every((c) => c.token === ''), '로그인 값은 보내지 않음');

  for (const [reason, want] of [['password_changed', 1], [undefined, 1], ['device_removed', 1]]) { // 쓰던 글이 없던 폰
    p = await phone(); room = p.start(); await p.login(room); ({ token } = room.conn);
    p.end(reason); await room.expire(reason); await settle();
    assert.deepEqual(wiped(p), Array(want).fill(e2ee.sha256Hex(token)), String(reason));
  }
  p = await phone(); room = p.start(); await p.login(room); await room.logout(); await settle();
  assert.deepEqual(wiped(p), []);
});

test('묻는 사이에 같은 사람이 로그인하면 지우지 않고, 지우는 중에 로그인하면 다 지운 뒤에 엶', async () => {
  let p = await phone(); let room = p.start(); let id = await p.login(room); await fill(room, id); let { token } = room.conn;
  await room.expire(); await settle(); p.server.ended.set(token, 'device_removed');
  let answer; p.fetch = async (u, i) => { const r = await p.server.fetch(u, i); if (String(u).endsWith('/session-ends')) await new Promise((r2) => { answer = r2; }); return r; };
  room.foreground(); await until(() => answer, '물음'); await p.login(room); answer(); await settle();
  await check(room, id, '', '묻는 사이');

  p = await phone(); room = p.start(); id = await p.login(room); await fill(room, id); ({ token } = room.conn);
  await room.expire(); await settle(); p.server.ended.set(token, 'device_removed');
  const { drop } = p.backends; let go; p.backends.drop = async (n) => { if (n.startsWith('ohabout-trust')) await new Promise((r) => { go = r; }); return drop(n); };
  room.foreground(); await until(() => go, '지우는 중');
  const login = p.login(room); await until(() => calls(p, '/api/login').length === 2, '로그인 답'); for (let i = 0; i < 5; i += 1) await settle(); assert.equal(room.user, null, '기다림'); go(); p.backends.drop = drop; await login;
  blank(room, id, '지운 뒤'); roomDraft(room, id, 5).edit({ text: '새 글' }); await room.drafts.flush();
  await room.expire(); await p.login(room); assert.equal(roomDraft(room, id, 5).snapshot().text, '새 글');
});

test('세워 둔 계정도 켤 때 물어, 이 폰을 내보냈으면 목록과 글을 지우고 지금 계정은 그대로임', async () => {
  const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a, 'a '); const old = room.conn.token; await room.park();
  const b = await p.login(room, B); await fill(room, b, 'b '); room.conn.disconnect();
  p.server.sessions.delete(old); p.server.ended.set(old, 'device_removed');
  const two = p.start(); assert.equal((await two.restore()).status, 'ok'); await settle();
  assert.deepEqual([p.left(a), (await two.accounts()).map((x) => x.userId)], [NONE, [b]]); await check(two, b, 'b ');
});

test('서버가 사용자 번호를 글자로 줘도 같은 사람의 글은 남음', async () => {
  const p = await phone(); const room = p.start(); const id = await p.login(room); await fill(room, id); await room.expire(); await settle();
  const list = JSON.parse(p.secure.map.get('held')); p.secure.map.set('held', JSON.stringify(list.map((x) => ({ ...x, userId: String(x.userId) }))));
  const two = p.start(); await two.restore(); await p.login(two); await check(two, id); await settle(); assert.deepEqual(p.held(), []);
});

// ---------- 여러 계정: 이 폰에 저장된 계정이면 만료돼도 목록에 '다시 로그인' 줄로 남음

const list = async (room) => (await room.accounts()).map((x) => `${x.email[0]}${x.current ? '*' : ''}${x.ended ? '!' : ''}`).join(' ');
/** a 를 세워 두고 b 로 로그인한 폰. 두 사람 모두 글이 있음 */
async function pair() {
  const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a, 'a '); const old = room.conn.token; await room.park();
  const b = await p.login(room, B); await fill(room, b, 'b ');
  return { p, room, a, b, old, keyOf: async (r, id) => (await r.accounts()).find((x) => x.userId === id).key };
}

test('두 계정이 모두 만료돼도 둘 다 줄로 남고, 어느 쪽부터 로그인하든 다른 쪽의 글이 그대로 돌아옴(앱이 켜져 있든 꺼져 있든)', async () => {
  for (const off of [false, true]) for (const first of [A, B]) {
    const { p, room, a, b, keyOf } = await pair(); p.end();
    let two = room;
    if (off) { room.conn.disconnect(); two = p.start(); assert.equal((await two.restore()).status, 'expired'); } else await room.expire();
    await settle(); assert.equal(await list(two), 'a b!');
    assert.equal((await two.switchTo(await keyOf(two, a))).status, 'expired'); await settle();
    assert.equal(await list(two), 'b! a!'); assert.equal(p.secure.map.has('parked'), false);
    assert.equal(JSON.stringify([...p.secure.map.values()]).includes('privateKey'), false, '토큰과 개인 열쇠는 없음');
    two.prefs.set('lastEmail', ''); assert.deepEqual(await two.switchTo(await keyOf(two, b)), { status: 'expired', email: B, stayed: false }); assert.equal(two.prefs.get('lastEmail'), B, '이메일이 채워짐');
    const [one, other] = first === A ? [a, b] : [b, a]; const who = (id) => (id === a ? 'a ' : 'b '); const mail = (id) => (id === a ? A : B);
    assert.equal(await p.login(two, mail(one)), one); await check(two, one, who(one));
    assert.equal(await list(two), `${who(one)[0]}* ${who(other)[0]}!`);
    await two.park({ email: mail(other) }); await p.login(two, mail(other)); await check(two, other, who(other)); assert.equal(await list(two), `${who(other)[0]}* ${who(one)[0]}`);
  }
});

test('혼자 쓰던 폰은 만료돼도 목록에 줄이 생기지 않고, 다른 사람이 로그인하면 지움. 목록에 있는 계정은 새 사람이 로그인해도 남음', async () => {
  let p = await phone(); let room = p.start(); let a = await p.login(room); await fill(room, a); await room.expire(); await settle();
  assert.deepEqual([await list(room), p.left(a)], ['', kept(a)]); assert.equal(JSON.parse(p.secure.map.get('held'))[0].listed, undefined);
  await p.login(room, B); await settle(); assert.deepEqual([p.left(a), await list(room)], [NONE, 'b*']);

  const two = await pair(); ({ p, room, a } = two); p.end(); await room.expire(); await room.switchTo(await two.keyOf(room, a)); await settle();
  const c = await p.login(room, C); await settle(); blank(room, c); assert.deepEqual([await list(room), p.left(a).rows.length, p.left(two.b).rows.length], ['c* b! a!', 3, 3]);
  await room.logout(); assert.deepEqual([await list(room), p.left(a).rows.length], ['b! a!', 3], '다른 사람의 로그아웃');
});

test("'다시 로그인' 줄을 빼면 글·파일·열쇠도 지우고 다른 계정의 것은 그대로임", async () => {
  const { p, room, a, b, keyOf } = await pair(); p.end(); await room.expire(); await room.switchTo(await keyOf(room, a)); await settle();
  assert.equal(await room.forgetParked(await keyOf(room, a)), true); await settle();
  assert.deepEqual([p.left(a), p.db('trust', a), await list(room)], [{ ...NONE, held: [b] }, [], 'b!']);
  await p.login(room); blank(room, a); await room.park(); await p.login(room, B); await check(room, b, 'b ');
  assert.equal(await room.forgetParked('없는 계정'), false);
});

test('세워 둔 계정을 빼는 중에 앱이 꺼져도 열 수 없는 글이 남지 않음', async () => {
  const { p, room, a, keyOf } = await pair(); dieAt(p, '/api/logout');
  void room.forgetParked(await keyOf(room, a)); await until(() => calls(p, '/api/logout').length, '물음'); room.conn.disconnect(); p.fetch = null;
  const two = p.start(); await two.restore(); await settle(); assert.deepEqual([p.left(a), p.db('trust', a), await list(two)], [NONE, [], 'b*']);
});

test('글이 없는 계정도 줄은 남고, 30일이 지나거나 계정이 없어지면 줄도 빠짐', async (t) => {
  const p = await phone(); const room = p.start(); const a = await p.login(room); await room.park(); await p.login(room, B); const { token } = room.conn; await room.expire(); await settle();
  assert.equal(await list(room), 'a b!'); assert.deepEqual(p.held(), [2]); assert.equal(JSON.parse(p.secure.map.get('held'))[0].storeKey, undefined);
  p.server.sessions.delete(token); p.server.ended.set(token, 'account_deleted'); room.foreground(); await settle(); assert.equal(await list(room), 'a');
  const key = (await room.accounts())[0].key; p.end(); await room.switchTo(key); await settle(); assert.equal(await list(room), 'a!');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + DRAFT_KEEP_MS - 1000 }); let next = p.start(); await next.restore(); assert.equal(await list(next), 'a!');
  t.mock.timers.setTime(Date.now() + 5000); next = p.start(); await next.restore(); await settle(); assert.deepEqual([await list(next), p.held(), p.left(a)], ['', [], NONE]);
});

test('끝난 것을 모른 채 다른 사람이 로그인해도, 목록에 있던 계정이면 줄과 글이 남음', async () => {
  const { p, room, a, b } = await pair(); room.conn.disconnect(); p.server.down = true;
  const two = p.start(); assert.equal((await two.restore()).status, 'offline'); p.server.down = false;
  await p.login(two, C); await settle();
  assert.deepEqual([await list(two), p.left(a).rows.length, p.left(b).rows.length, p.db('chats', b)], ['c* a b!', 3, 3, []]);
});

test('끝난 것을 서버에 물어 안 계정은 바꿔 보지 않고 바로 비밀번호로 로그인해도 글이 그대로 돌아옴', async () => {
  const { p, room, a, old } = await pair(); await room.park(); p.server.sessions.delete(old); p.server.ended.set(old, 'expired');
  assert.equal(Object.keys(await room.accountsExpired()).length, 1);
  assert.equal(await p.login(room), a); await check(room, a, 'a '); assert.equal(await list(room), 'a* b');
});

// ---------- 같은 계정의 옛 로그인이 남아 있을 때(재확인 H1)

/** 옛 로그인(old)이 끝난 까닭을 앞에 올 때와 다시 켤 때 알게 함 → 그 뒤의 방 */
const learn = async (p, room, how) => {
  if (how === '앞에 옴') { room.foreground(); await settle(); return room; }
  room.conn.disconnect(); const two = p.start(); await two.restore(); await settle(); return two;
};
const GONE = ['device_removed', 'disabled', 'account_deleted'];

test('세워 둔 계정으로 다시 로그인하면 열쇠를 이어받아 글이 이어지고, 옛 줄은 빠지며 서버의 옛 로그인만 끝남', async () => {
  for (const fail of [false, true]) {
    const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a); const old = room.conn.token; await room.park();
    if (fail) p.fetch = async (u, i) => { if (String(u).endsWith('/api/logout')) throw new Error('끊김'); return p.server.fetch(u, i); };
    await p.login(room); await settle(); await check(room, a); p.fetch = null;
    assert.equal(p.secure.map.has('parked'), false); assert.notEqual(room.conn.token, old);
    assert.deepEqual([p.server.sessions.has(old), p.server.sessions.has(room.conn.token)], [fail, true], '지금 로그인은 그대로');
    const two = p.start(); assert.equal((await two.restore()).status, 'ok'); await check(two, a);
  }
});

test('로그인을 저장한 뒤 옛 줄을 빼기 전에 꺼져도 다음에 켤 때 마저 빼고 글은 그대로임', async () => {
  const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a); const old = room.conn.token; await room.park();
  const { set, remove } = p.secure; p.secure.remove = (k) => (k === 'parked' ? new Promise(() => {}) : remove(k));
  void room.login(A, PW); await until(() => p.secure.map.has('session') && !p.secure.map.has('held'), '저장'); await settle(); room.conn.disconnect(); Object.assign(p.secure, { set, remove });
  assert.ok(p.secure.map.has('parked')); const two = p.start(); assert.equal((await two.restore()).status, 'ok'); await settle();
  assert.deepEqual([p.secure.map.has('parked'), p.server.sessions.has(old)], [false, false]); await check(two, a);
});

test('옛 로그인이 기기 목록에서 빠지거나 중지·삭제로 끝나도, 같은 계정으로 로그인해 쓰는 글과 파일은 그대로임', async () => {
  for (const reason of GONE) for (const how of ['앞에 옴', '다시 켬', '연결되지 않은 채 다시 켬']) for (const where of ['parked', 'held']) {
    const why = `${reason} ${how} ${where}`; const p = await phone(); const room = p.start(); const a = await p.login(room); const old = room.conn.token; let left;
    if (where === 'parked') { await room.park(); left = p.secure.map.get('parked'); } else { await fill(room, a); await room.expire(); await settle(); left = p.secure.map.get('held'); }
    await p.login(room); if (where === 'parked') await fill(room, a); await settle();
    p.secure.map.set(where, left); // 이미 이렇게 남아 있던 폰(옛 판, 줄을 빼지 못함)
    p.server.sessions.delete(old); p.server.ended.set(old, reason);
    if (how.startsWith('연결')) p.fetch = async (u, i) => { if (!String(u).endsWith('/api/session-ends')) throw new Error('끊김'); return p.server.fetch(u, i); };
    const now = await learn(p, room, how); p.fetch = null;
    assert.deepEqual([p.left(a), p.secure.map.has(where)], [{ ...kept(a), held: [] }, false], why);
    if (now.user) await check(now, a, '', why);
  }
});

test('만료 줄을 치우지 못한 채 그 계정을 세워 두었으면, 옛 로그인이 끝나도 줄만 치우고 글과 파일은 둠', async () => {
  for (const reason of GONE) for (const how of ['앞에 옴', '다시 켬']) for (const unread of [false, true]) {
    const why = `${reason} ${how} 못 읽음 ${unread}`; const p = await phone(); const room = p.start(); const a = await p.login(room); const old = room.conn.token;
    await fill(room, a); await room.expire(); await settle(); const left = p.secure.map.get('held');
    await p.login(room); await room.park(); await room.login(B, PW); await settle(); p.secure.map.set('held', left);
    p.server.sessions.delete(old); p.server.ended.set(old, reason);
    const { get } = p.secure; if (unread) p.fetch = async (u, i) => { const r = await p.server.fetch(u, i); if (String(u).endsWith('/api/session-ends')) p.secure.get = async (k) => { if (k === 'parked') throw new Error('잠김'); return get(k); }; return r; };
    const now = await learn(p, room, how); p.fetch = null; p.secure.get = get;
    assert.deepEqual([p.left(a), p.secure.map.has('held')], [{ ...kept(a), held: [] }, false], why);
    const key = (await now.accounts()).find((x) => x.userId === a)?.key; assert.equal((await now.switchTo(key)).status, 'ok', why); await check(now, a, '', why);
  }
});

test('세워 둔 다른 계정이 끝난 것은 그대로 지움: 지금 계정의 것은 남음', async () => {
  for (const reason of GONE) for (const how of ['앞에 옴', '다시 켬']) {
    const { p, room, a, b, old } = await pair(); p.server.sessions.delete(old); p.server.ended.set(old, reason);
    const now = await learn(p, room, how); assert.deepEqual([p.left(a), p.left(b).rows.length, await list(now)], [NONE, 3, 'b*']);
  }
});

test('서버를 되돌려 같은 번호가 다른 사람에게 갔으면 잇지 않고 지움. 이메일을 적지 않던 옛 값은 이어짐', async () => {
  for (const [where, email] of [['held', 'gone@example.com'], ['parked', 'gone@example.com'], ['held', undefined]]) {
    const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a);
    if (where === 'held') { await room.expire(); await settle(); } else await room.park();
    const list0 = JSON.parse(p.secure.map.get(where)); assert.equal(list0[0].email, A); list0[0].email = email; p.secure.map.set(where, JSON.stringify(list0));
    await p.login(room); await settle();
    if (email) { blank(room, a, where); assert.deepEqual([p.left(a), p.db('trust', a).filter((k) => k.startsWith('draft'))], [NONE, []]); } else await check(room, a);
    assert.deepEqual([p.held(), p.secure.map.has('parked')], [[], false]);
  }
});

// ---------- 넷째 묶음과 함께: 끝내지 못한 로그아웃(#endLogin)과 이 폰에만 적어 둔 값

const OWN = (p, id) => [`bookmarks:${p.start().serverUrl}#${id}`, `shared.${id}`, `recentRooms:${id}`];
const mark = (p, id) => { for (const k of OWN(p, id)) p.prefs.set(k, '[1]'); };
const marked = (p, id) => OWN(p, id).filter((k) => p.prefs.get(k)).length;

test('다시 로그인할 때 옛 로그인을 서버에서 끝내지 못했으면 적어 두었다가, 이어지면 그것만 끝내고 글은 그대로임', async () => {
  for (const crash of [false, true]) {
    const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a); const old = room.conn.token; await room.park();
    p.fetch = async (u, i) => { if (String(u).endsWith('/api/logout')) throw new Error('끊김'); return p.server.fetch(u, i); };
    await p.login(room); await settle(); assert.equal(p.server.sessions.has(old), true); assert.ok(p.secure.map.get('left').includes(old));
    p.fetch = null; let now = room;
    if (crash) { room.conn.disconnect(); now = p.start(); await now.restore(); } else room.foreground();
    await until(() => !p.secure.map.has('left'), '끝냄'); await settle();
    assert.deepEqual([p.server.sessions.has(old), p.server.sessions.has(now.conn.token)], [false, true]); await check(now, a);
  }
});

test('이 폰에만 적어 둔 값(북마크·대화 그룹 이름·최근 대화): 옛 로그인만 끝나면 두고, 계정의 것을 지우거나 만료되거나 다른 사람이 번호를 이어받으면 평소 자리에서 지움', async () => {
  for (const reason of GONE) {
    const p = await phone(); const room = p.start(); const a = await p.login(room); const old = room.conn.token; await room.park(); const left = p.secure.map.get('parked');
    await p.login(room); await fill(room, a); mark(p, a); p.secure.map.set('parked', left); p.server.sessions.delete(old); p.server.ended.set(old, reason);
    room.foreground(); await until(() => !p.secure.map.has('parked'), '줄을 치움'); await settle();
    assert.equal(marked(p, a), 3, reason); await check(room, a);
    await room.expire(); await settle(); assert.deepEqual([marked(p, a), p.held().length], [0, 1], '만료');
  }
  const { p, room, a, b, old } = await pair(); mark(p, a); mark(p, b); p.server.sessions.delete(old); p.server.ended.set(old, 'device_removed'); room.foreground(); await settle();
  assert.deepEqual([marked(p, a), marked(p, b)], [0, 3], '세워 둔 다른 계정이 내보내짐');
  const q = await phone(); const one = q.start(); const id = await q.login(one); await fill(one, id); await one.park(); mark(q, id);
  const list0 = JSON.parse(q.secure.map.get('parked')); list0[0].email = 'gone@example.com'; q.secure.map.set('parked', JSON.stringify(list0));
  await q.login(one); await settle(); assert.equal(marked(q, id), 0, '번호를 이어받은 다른 사람');
});

// ---------- 북마크와 올리지 못한 설정 변경: 글과 같은 규칙

const MARKS = [{ roomId: 7, messageId: 11, threadId: null }, { roomId: 8, messageId: 12, threadId: 3 }];
const GROUPS = { values: { chatGroups: [{ id: 'g', name: '비밀 그룹', roomIds: [7] }] }, dirty: { chatGroups: '2026-12-01T00:00:00.000Z' } };
const own = (p, id, { marks = MARKS, shared = GROUPS } = {}) => { const [b, s] = OWN(p, id); if (marks) p.prefs.set(b, JSON.stringify(marks)); if (shared) p.prefs.set(s, JSON.stringify(shared)); };
const seen = (p, id) => OWN(p, id).slice(0, 2).map((k) => JSON.parse(p.prefs.get(k) || 'null'));
const locked = (p, id) => p.db('trust', id).includes('own-prefs');

test('북마크·못 올린 설정: 만료되면 글이 없어도 잠긴 채 남고, 같은 사람이 로그인하면(다시 켜도) 돌아옴', async () => {
  for (const reason of ['expired', 'password_changed', undefined]) for (const boot of [false, true]) for (const what of [{}, { shared: null }, { marks: null }, { marks: MARKS.map((r) => ({ ...r, at: 5 })), shared: null }]) { // 마지막: 모두 올린 북마크(서버를 되돌려 로그인이 끝난 때)
    const why = `${reason} ${boot} ${JSON.stringify(what)}`; const p = await phone(); let room = p.start(); const a = await p.login(room); own(p, a, what); const was = seen(p, a);
    await room.expire(reason); await settle();
    assert.deepEqual([seen(p, a), locked(p, a), p.held(), await room.accounts()], [[null, null], true, [a], []], why);
    const raw = [...p.backends.dbs.values()].flatMap((m) => [...m.values()].map((v) => Buffer.from(v).toString('utf8'))).join() + [...p.secure.map.values()].join(); assert.doesNotMatch(raw, /비밀 그룹|messageId/, '평문이 없음');
    if (boot) { room = p.start(); await room.restore(); await settle(); assert.ok(locked(p, a), why); }
    let then; room.on('user', (u) => { if (u) then = seen(p, a); });
    await p.login(room); assert.deepEqual([seen(p, a), locked(p, a), p.held()], [was, false, []], why);
    assert.deepEqual(then, was, '화면이 읽기 전에');
    if (what.marks !== null) assert.equal(room.bookmarks.has(8, 12), true);
    room.conn.disconnect(); const two = p.start(); await two.restore(); assert.deepEqual(seen(p, a), was, '그 뒤 다시 켜도');
  }
});

test('북마크·못 올린 설정: 이미 서버에 있는 설정은 남기지 않고, 로그아웃·내보냄·중지·삭제면 모두 지움', async () => {
  const p = await phone(); const room = p.start(); const a = await p.login(room); own(p, a, { marks: [], shared: { ...GROUPS, dirty: {} } }); await room.expire(); await settle();
  assert.deepEqual([locked(p, a), p.held(), seen(p, a)], [false, [], [null, null]]);
  for (const reason of ['logout', ...GONE]) for (const late of [false, true]) {
    if (late && reason === 'logout') continue; // 먼저 만료되고, 까닭은 뒤늦게 앎
    const q = await phone(); let one = q.start(); const id = await q.login(one); own(q, id); const { token } = one.conn;
    if (late) { await one.expire(); await settle(); assert.ok(locked(q, id)); q.server.sessions.delete(token); q.server.ended.set(token, reason); one = q.start(); await one.restore(); } else if (reason === 'logout') await one.logout(); else await one.expire(reason);
    await settle(); assert.deepEqual([locked(q, id), q.held(), seen(q, id)], [false, [], [null, null]], `${reason} ${late}`);
    await q.login(one); assert.deepEqual(seen(q, id), [null, null]);
  }
});

test('북마크·못 올린 설정: 다른 사람이 로그인하면 지우고 보이지 않음. 계정 목록의 계정은 남아 각자 제 것만 돌아옴. 30일이 지나면 지움', async () => {
  const p = await phone(); let room = p.start(); const a = await p.login(room); own(p, a); await room.expire(); await settle();
  const b = await p.login(room, B); await settle(); assert.deepEqual([locked(p, a), p.held(), seen(p, a), seen(p, b), room.bookmarks.refs()], [false, [], [null, null], [null, null], []]);
  await room.logout(); await p.login(room); assert.deepEqual(seen(p, a), [null, null]);

  for (const how of ['지금 계정', '세워 둔 계정']) {
    const q = await pair(); own(q.p, q.a); own(q.p, q.b, { marks: [{ roomId: 9, messageId: 1, threadId: null }], shared: null }); const [wasA, wasB] = [seen(q.p, q.a), seen(q.p, q.b)];
    const [gone, was, mail, other, stay] = how === '지금 계정' ? [q.b, wasB, B, q.a, wasA] : [q.a, wasA, A, q.b, wasB];
    if (how === '지금 계정') await q.room.expire(); else { q.p.server.sessions.delete(q.old); q.p.server.ended.set(q.old, 'expired'); await q.room.switchTo((await q.room.accounts()).find((x) => x.userId === q.a).key); }
    await settle(); assert.deepEqual([seen(q.p, gone), locked(q.p, gone), seen(q.p, other)], [[null, null], true, stay], how);
    if (how === '세워 둔 계정') await q.room.park();
    await q.p.login(q.room, C); await settle(); assert.deepEqual([locked(q.p, gone), seen(q.p, C_ID)], [true, [null, null]], '새 사람'); await q.room.park();
    await q.p.login(q.room, mail); assert.deepEqual([seen(q.p, gone), seen(q.p, other)], [was, stay], how);
  }

  const r = await phone(); room = r.start(); const id = await r.login(room); own(r, id); await room.expire(); await settle();
  const list = JSON.parse(r.secure.map.get('held')); list[0].at -= 31 * 24 * 3600e3; r.secure.map.set('held', JSON.stringify(list));
  const two = r.start(); await two.restore(); await settle(); assert.deepEqual([locked(r, id), r.held()], [false, []]); await r.login(two); assert.deepEqual(seen(r, id), [null, null]);
});

test('북마크·못 올린 설정: 만료 줄(열쇠 없음)이 남은 채 세워 둔 계정이 만료돼도, 그 뒤의 글과 북마크가 돌아옴', async () => {
  const { p, room, a, old } = await pair(); const parked = JSON.parse(p.secure.map.get('parked'))[0];
  p.secure.map.set('held', JSON.stringify([{ serverUrl: parked.serverUrl, userId: a, email: A, at: Date.now(), listed: true, name: '', tone: null }])); own(p, a); const was = seen(p, a);
  p.server.sessions.delete(old); p.server.ended.set(old, 'expired'); await room.switchTo((await room.accounts()).find((x) => x.userId === a).key); await settle();
  await room.park(); await p.login(room); assert.deepEqual(seen(p, a), was); await check(room, a, 'a ');
});

test('북마크·못 올린 설정: 열쇠를 읽지 못한 실행에서 새로 넣은 북마크와 잠가 둔 것이 합쳐짐', async () => {
  const p = await phone(); let room = p.start(); const a = await p.login(room); own(p, a); await room.expire(); await settle();
  const { get } = p.secure; p.secure.get = async () => { throw new Error('잠김'); }; room = p.start(); await p.login(room); assert.deepEqual([seen(p, a), locked(p, a)], [[null, null], true]);
  const more = { roomId: 7, messageId: 99, threadId: null }; own(p, a, { marks: [more, MARKS[0]], shared: null }); room.conn.disconnect(); p.secure.get = get;
  room = p.start(); await p.login(room); assert.deepEqual(seen(p, a), [[more, ...MARKS], GROUPS]);
});

test('북마크를 잠가 두지 못해도 글과 파일은 그대로 남음', async () => {
  for (const op of ['entries', 'set']) {
    const p = await phone(); const room = p.start(); const a = await p.login(room); await fill(room, a); own(p, a); const { open } = p.backends; let failed = 0;
    p.backends.open = (n) => { const b = open(n); if (!n.includes('-trust-')) return b; const was = b[op].bind(b); return { ...b, entries: (...x) => b.entries(...x), set: (...x) => b.set(...x), delete: (...x) => b.delete(...x), close: () => b.close?.(), [op]: async (...x) => { if (!failed) { failed += 1; throw new Error('못 씀'); } return was(...x); } }; };
    await room.expire(); await settle(); p.backends.open = open;
    assert.deepEqual([failed, p.left(a)], [1, { ...kept(a), held: [a] }], op); await p.login(room); await check(room, a, '', op);
  }
});

// ---------- 기기 보관소가 읽기·쓰기·지우기를 거절하는 동안 나가고 들어옴(session.js 맨 위의 표)

/** 거절할 일을 골라 두는 폰: jam({ get, set, remove: 거절할 칸을 고르는 함수 }), jam() 이면 풀림. again: 앱을 껐다 켬 */
async function jammed() {
  const p = await phone(), real = { ...p.secure }; let F = {}; p.down = false;
  for (const op of ['get', 'set', 'remove']) p.secure[op] = async (k, v) => { if (F[op]?.(k)) throw new Error('잠김'); return real[op](k, v); };
  p.fetch = async (u, i) => { if (p.down) throw new TypeError('끊김'); const token = (i?.headers?.Authorization || '').replace(/^Bearer /, ''); if (String(u).endsWith('/api/logout') && p.server.sessions.has(token)) p.server.ended.set(token, 'logout'); return p.server.fetch(u, i); };
  const again = async (room) => { room.conn.disconnect(); const next = p.start(); const { status } = await next.restore(); await settle(); return [next, status]; };
  const kick = (room, why) => { const { token } = room.conn; p.server.sessions.delete(token); p.server.ended.set(token, why); return room.expire(why).then(settle); };
  return { p, room: p.start(), jam: (f = {}) => { F = f; }, again, kick };
}
const every = () => true, only = (key) => (k) => k === key;
const listed = async (room) => (await room.accounts()).filter((x) => !x.current).map((x) => `${x.email[0]}${x.ended ? ' 끝남' : ''}`);
const textOf = async (room, id) => { const d = roomDraft(room, id, 5); await d.load(); return d.snapshot().text; };

test('보관소가 거절하는 동안 로그아웃하거나 내보내졌으면, 풀린 뒤 다시 켜도 저절로 로그인되지 않고 글도 서버의 로그인도 남지 않음', async () => {
  for (const down of [true, false]) { // 저장된 로그인에서 로그아웃하는데 쓰기와 지우기가 안 됨
    const { p, room, jam, again } = await jammed(); const a = await p.login(room); await fill(room, a);
    jam({ set: every, remove: every }); p.down = down; await room.logout(); await settle(); jam(); p.down = false;
    const [next, status] = await again(room); assert.deepEqual([status, next.user, p.left(a), stored(p), p.server.sessions.size, p.prefs.get('loggedOut')], ['none', null, NONE, 0, 0, null], `끊김 ${down}`);
  }
  for (const why of ['로그아웃', '내보냄']) { // 켤 때 못 읽어 다시 로그인한 본인: 보관소에는 옛 로그인이 남아 있어요
    const { p, room, jam, again, kick } = await jammed(); const a = await p.login(room); await fill(room, a);
    jam({ get: only('session') }); const [one] = await again(room); await p.login(one);
    if (why === '로그아웃') { await one.logout(); await settle(); } else await kick(one, 'device_removed');
    jam(); const [two, status] = await again(one);
    assert.deepEqual([status, two.user, p.left(a), stored(p), p.server.sessions.size], ['none', null, NONE, 0, 0], why);
  }
  const { p, room, jam, again } = await jammed(); await p.login(room); // 두 사람이 차례로
  jam({ get: every, set: every, remove: every }); const [one] = await again(room);
  await p.login(one); await one.logout(); await p.login(one, B); await one.logout(); await settle(); jam();
  const [two, status] = await again(one); assert.deepEqual([status, two.user, stored(p), p.prefs.get('loggedOut')], ['none', null, 0, null]);
});

test('켤 때 못 읽어 다시 로그인한 본인이 보관소가 풀린 뒤 로그아웃하면 옛 로그인도 서버에서 끝남', async () => {
  const { p, room, jam, again } = await jammed(); await p.login(room); jam({ get: only('session') });
  const [one] = await again(room); await p.login(one); jam(); assert.equal(p.server.sessions.size, 2);
  await one.logout(); await settle(); assert.deepEqual([p.server.sessions.size, stored(p)], [0, 0]);
});

test('거절하는 동안 나간 사람은 계정 목록에도 다시 로그인 줄로도 보이지 않고, 켠 채 다음 사람이 로그인하면 마저 지움', async () => {
  { // 세워 둔 계정으로 다시 로그인했다가 로그아웃
    const { p, room, jam } = await jammed(); await p.login(room); await room.park(); jam({ set: every, remove: every }); await p.login(room);
    let told = 0; room.on('user', (u) => { if (!u) told += 1; }); await room.logout(); await settle();
    assert.deepEqual([told, await listed(room)], [1, []], '거절하는 동안에도'); jam(); assert.deepEqual(await listed(room), []);
    room.foreground(); await settle(); assert.equal(stored(p), 0, '앞에 올 때 마저 지움');
  }
  for (const way of ['저장됨', '메모리로만']) {
    const { p, room, jam, again } = await jammed(); await p.login(room, C); await room.park(); const a = await p.login(room); await fill(room, a); let now = room;
    if (way === '저장됨') jam({ set: every, remove: every }); else { jam({ get: only('session') }); [now] = await again(room); await p.login(now); }
    await now.logout(); await settle(); jam(); const b = await p.login(now, B); await settle(); blank(now, b, way);
    assert.deepEqual([now.remembered, await listed(now), p.left(a)], [true, ['c'], NONE], way);
  }
});

test('앞사람의 저장소가 상해 글을 볼 수 없어도 열쇠는 남기고, 다음 사람의 로그인은 저장됨. 저장소가 나으면 앞사람의 글이 이어짐', async () => {
  for (const how of ['읽기', '열기', '지우기']) {
    const { p, room, again, kick } = await jammed(); await p.login(room, C); await room.park(); const a = await p.login(room); await fill(room, a);
    const { open } = p.backends, bad = () => { throw new Error('상함'); };
    if (how === '지우기') await open.call(p.backends, [...p.backends.dbs.keys()].find((n) => n.startsWith(`ohabout-trust-${a}@`))).set('trust:x', new Uint8Array(3));
    p.backends.open = (n) => {
      if (!n.startsWith(`ohabout-trust-${a}@`)) return open.call(p.backends, n);
      if (how === '열기') bad();
      return { ...open.call(p.backends, n), ...(how === '읽기' ? { entries: async () => bad(), get: async () => bad() } : { delete: async () => bad() }) };
    };
    await kick(room, 'password_changed'); assert.deepEqual(p.held(), [a], how);
    await p.login(room, B); assert.equal(room.remembered, true, how);
    const [next, status] = await again(room); assert.deepEqual([status, next.user.email], ['ok', B], how);
    p.backends.open = open; await next.park(); await p.login(next); await check(next, a, '', how);
  }
});

test('못 읽는 동안 앱을 끄지 않고 몇 번을 다시 로그인해도 앞의 글을 여는 열쇠를 덮지 않음. 다음에 켜서도 못 읽으면 그때 저장함', async () => {
  { const { p, room, jam, again } = await jammed(); await p.login(room, C); await room.park(); const a = await p.login(room); await fill(room, a);
    jam({ get: only('session') }); const [one] = await again(room);
    for (let i = 0; i < 3; i += 1) { await p.login(one, B); assert.equal(one.remembered, false); await one.logout(); }
    jam(); const [two, status] = await again(one); assert.deepEqual([status, two.user.email], ['ok', A]); await check(two, a); }
  { const { p, room, jam, again } = await jammed(); const a = await p.login(room); await fill(room, a); jam({ get: only('session') }); const [one] = await again(room); await p.login(one); // 비밀번호를 바꿈
    p.server.sessions.clear(); for (const t of ['x', JSON.parse(p.secure.map.get('session')).token]) p.server.ended.set(t, 'password_changed');
    await recover(p, one, { id: a, email: A, name: '시험' }); await settle(); assert.equal(one.remembered, false);
    jam(); const [two] = await again(one); await p.login(two); await check(two, a); }
  const { p, room, jam, again } = await jammed(); await p.login(room); jam({ get: only('session') });
  const [one] = await again(room); await p.login(one, B); const [two] = await again(one); await p.login(two, B); assert.deepEqual([one.remembered, two.remembered], [false, true], '영영 못 읽는 것이면 켤 때마다 로그인하게 하지 않음');
});

test('비밀번호를 바꾸는 순간만 보관소를 못 읽어도 쓰던 글이 화면에 그대로임', async () => {
  const { p, room, jam } = await jammed(); const a = await p.login(room); await fill(room, a); jam({ get: only('session') });
  await recover(p, room, { id: a, email: A, name: '시험' }); await settle(); assert.equal(room.remembered, true); await check(room, a);
});

test('남기기로 한 글을 잃지 않음: 로그인 자료를 지우지 못한 채 서버의 로그인을 먼저 끝내지 않고, 못 읽은 목록은 비었다고 보지 않음', async () => {
  { // 열쇠가 바뀐 로그인을 치우는데 지우기만 안 됨
    const { p, room, jam, again } = await jammed(); const a = await p.login(room); await fill(room, a); p.server.rotateKeys(A); jam({ remove: every });
    const [one, status] = await again(room); assert.deepEqual([status, p.left(a), calls(p, '/api/logout').length], ['locked', kept(a), 0]);
    const [two] = await again(one); assert.deepEqual([p.left(a), calls(p, '/api/logout').length], [kept(a), 0]);
    jam(); const [three] = await again(two); assert.deepEqual([p.left(a), calls(p, '/api/logout').length, p.secure.map.has('session')], [kept(a), 1, false]);
    await again(three); assert.deepEqual(p.left(a), kept(a), '앱이 스스로 끝낸 로그인이라 다음에 켜도 남음'); }
  { // 만료되는 순간 세워 둔 목록만 못 읽음
    const { p, room, jam, kick } = await jammed(); await p.login(room, C); await room.park(); const a = await p.login(room); await fill(room, a);
    jam({ get: only('parked') }); await kick(room, 'password_changed'); jam();
    await p.login(room, B); await settle(); assert.deepEqual([p.left(a), (await listed(room)).sort()], [kept(a), ['a 끝남', 'c']]);
    await room.park(); await p.login(room); await check(room, a); }
  { // 세워 둔 목록을 못 읽는 순간 계정을 세워 두어도 있던 줄을 덮지 않음
    const { p, room, jam } = await jammed(); await p.login(room, C); await room.park(); await p.login(room);
    jam({ get: only('parked') }); await assert.rejects(room.park()); jam(); assert.deepEqual([room.user.email, await listed(room)], [A, ['c']]); }
});

test('쓰기와 지우기가 안 되는 폰에서 내보내진 뒤 본인이 다시 로그인해 쓴 글은 다음에 켜도 남음. 다시 나가면 남지 않음', async () => {
  for (const out of [false, true]) {
    const { p, room, jam, again, kick } = await jammed(); const a = await p.login(room); await fill(room, a, '옛 '); jam({ set: every, remove: every });
    await kick(room, 'device_removed'); await p.login(room); blank(room, a); await fill(room, a); assert.equal(room.remembered, false);
    if (out) await kick(room, 'device_removed'); await settle();
    const [one, still] = await again(room); assert.deepEqual([still, one.user, p.left(a).rows], ['none', null, out ? [] : full.rows], '아직 거절함');
    jam(); const [two, status] = await again(one); assert.deepEqual([status, two.user, p.left(a)], ['none', null, out ? NONE : kept(a)]);
    const [three] = await again(two); await p.login(three); if (out) blank(three, a); else await check(three, a);
  }
  // 그 줄을 치우지 못한 채 다음 사람이 로그인해도, 옛 로그인이 되살아나지 않고 글은 남음
  const { p, room, jam, again, kick } = await jammed(); const a = await p.login(room); await fill(room, a); jam({ set: every, remove: every });
  await kick(room, 'device_removed'); await p.login(room); await fill(room, a); jam({ set: only('session'), remove: only('session') });
  const [one] = await again(room); const b = await p.login(one, B); blank(one, b); await one.logout(); jam();
  const [two, status] = await again(one); assert.deepEqual([status, two.user, p.left(a)], ['none', null, kept(a)]); await p.login(two); await check(two, a);
});

test('나간 뒤 글을 지우지 못한 채 본인이 다시 로그인해도 그 글은 보이지 않고, 다음에 켤 때 지움', async () => {
  const { p, room, jam, again } = await jammed(); const a = await p.login(room); await fill(room, a, '옛 ');
  const { drop } = p.backends; p.backends.drop = async () => { throw new Error('못 지움'); }; jam({ set: every, remove: every });
  await room.logout(); await p.login(room); blank(room, a); assert.equal(room.remembered, false);
  p.backends.drop = drop; jam(); await again(room); assert.deepEqual([p.left(a), stored(p)], [NONE, 0]);
});

test('계정이 하나뿐인 폰에 다른 사람이 로그인했는데 저장하지 못했으면, 덮지 못한 앞사람의 로그인과 글은 그대로임. 저장했으면 지움', async () => {
  for (const saved of [false, true]) {
    const { p, room, jam, again } = await jammed(); const a = await p.login(room); await fill(room, a);
    p.down = true; const [one, status] = await again(room); assert.equal(status, 'offline'); p.down = false;
    if (!saved) jam({ set: only('session') }); const b = await p.login(one, B); await settle(); blank(one, b); jam();
    const [two] = await again(one); assert.deepEqual([one.remembered, two.user.email], [saved, saved ? B : A]);
    if (saved) assert.deepEqual([p.left(a), p.server.sessions.size], [NONE, 1]); else await check(two, a);
  }
});

// ---------- 하나뿐인 storeKey 와 계정 수(session.js 맨 위의 표, 규칙 3·6)

const slot = (p, key) => JSON.parse(p.secure.map.get(key) || '[]');
/** 옛 줄(where)이 남은 A 가 다시 로그인했는데 저장하지 못했고, 그 로그인으로 글을 쓴 폰. email: false 면 옛 줄에 이메일이 없음(옛 판) */
async function unsaved(where, { email = true, stuck = 'session' } = {}) {
  const x = await jammed(), { p, room, jam, kick } = x; const a = await p.login(room); await fill(room, a, '옛 '); const old = room.conn.token;
  if (where === 'held') await kick(room, 'password_changed'); else await room.park();
  if (!email) p.secure.map.set(where, JSON.stringify(slot(p, where).map(({ email: _, ...row }) => row)));
  jam({ set: (k) => stuck.includes(k) }); await p.login(room); assert.equal(room.remembered, false); await check(room, a, '옛 ');
  const five = roomDraft(room, a, 5); five.edit({ ...five.snapshot(), text: '새로 쓴 글' }); await room.drafts.flush(); await settle(); jam();
  const drop = (why = 'device_removed') => { p.server.sessions.delete(old); p.server.ended.set(old, why); };
  return { ...x, a, old, drop };
}

test('저장하지 못한 채 다시 로그인해 쓰는 동안 다른 기기에서 옛 로그인을 지워도, 새로 쓴 글을 여는 열쇠는 남아 다음에 켜서 로그인하면 이어짐', async () => {
  for (const where of ['held', 'parked']) for (const why of GONE) for (const email of [true, false]) {
    const at = `${where} ${why} 이메일 ${email}`; const { p, room, again, a, old, drop } = await unsaved(where, { email }); drop(why);
    room.foreground(); await settle(); await settle();
    assert.deepEqual([p.held(), slot(p, 'parked'), slot(p, 'held')[0].end], [[a], [], e2ee.sha256Hex(room.conn.token)], `${at}: 옛 로그인은 치우고 열쇠는 지금 로그인의 것으로`);
    assert.ok(![...p.secure.map.values()].join().includes(`"${old}"`), `${at}: 옛 토큰은 남지 않음`); assert.equal(await textOf(room, a), '새로 쓴 글', at);
    room.foreground(); await settle(); assert.deepEqual(p.held(), [a], `${at}: 앞에 또 와도`);
    const [two, status] = await again(room); assert.equal(status, 'none', at); if (where === 'parked') assert.deepEqual(await listed(two), ['a 끝남'], at);
    await p.login(two); await settle(); assert.deepEqual([two.remembered, await textOf(two, a), p.held()], [true, '새로 쓴 글', []], at);
  }
});

test('저장하지 못한 채 다시 로그인해 글을 쓰고 앱이 꺼진 뒤에 옛 로그인을 지워도, 다음에 켜서 로그인하면 새로 쓴 글이 이어짐. 이번 로그인까지 내보냈거나 계정을 빼면 지움', async () => {
  for (const where of ['held', 'parked', 'session']) for (const why of [...GONE, 'expired']) for (const [then, keep] of [['', true], ['이번 것도 내보냄', false], ['계정을 뺌', false]]) {
    if (where === 'held' && then === '계정을 뺌') continue; // 목록에 없는 계정
    const at = `${where} ${why} ${then}`; let x;
    if (where === 'session') { // 옛 로그인이 session 에 그대로: 켤 때 못 읽어 다시 로그인했고 저장도 못 함
      x = await jammed(); x.a = await x.p.login(x.room); await fill(x.room, x.a, '옛 '); const old = x.room.conn.token; x.room.conn.disconnect();
      x.jam({ set: only('session') }); x.room = x.p.start(); await x.p.login(x.room); assert.equal(x.room.remembered, false, at);
      const five = roomDraft(x.room, x.a, 5); five.edit({ ...five.snapshot(), text: '새로 쓴 글' }); await x.room.drafts.flush(); await settle(); x.jam();
      x.drop = (r) => { x.p.server.sessions.delete(old); x.p.server.ended.set(old, r); };
    } else x = await unsaved(where);
    const { p, room, again, a, drop } = x; const { token } = room.conn; room.conn.disconnect(); drop(why);
    if (then === '이번 것도 내보냄') { p.server.sessions.delete(token); p.server.ended.set(token, 'device_removed'); }
    const [two] = await again(room); await settle(); await settle();
    if (then === '계정을 뺌') { const [row] = await two.accounts(); if (!row) { assert.equal(where, 'session', at); continue; } await two.forgetParked(row.key); await settle(); }
    if (!keep && !(where === 'parked' && why === 'expired' && then === '이번 것도 내보냄')) { assert.deepEqual(p.left(a), NONE, at); continue; } // 세워 둔 옛 로그인이 만료됐을 뿐이면 그 계정의 글로 남음
    await p.login(two); await settle(); assert.deepEqual([two.remembered, await textOf(two, a), p.held()], [true, '새로 쓴 글', []], at);
  }
});

test('이어 쓴 로그인 뒤에 저장까지 된 로그인은, 남겨 둔 줄을 고치지 못했어도 내보내면 글과 열쇠를 지움', async () => {
  for (const where of ['held', 'parked']) {
    const { p, room, jam, again, a, drop } = await unsaved(where); drop(); const [two] = await again(room); await settle(); await settle();
    jam({ set: only('held'), remove: only('held') }); await p.login(two); assert.equal(two.remembered, true, where); jam();
    assert.equal(slot(p, 'held').length, 1, `${where}: 고치지 못한 줄이 남음`);
    const { token } = two.conn; two.conn.disconnect(); p.server.sessions.delete(token); p.server.ended.set(token, 'device_removed');
    const [three] = await again(two); await settle(); await settle(); assert.deepEqual([p.left(a), await listed(three)], [NONE, []], where);
  }
});

test('저장하지 못한 채 다시 로그인한 계정은, 여러 계정을 쓰는 폰에 다른 사람이 로그인해도 글과 목록의 줄이 남음', async () => {
  const x = await jammed(), { p, jam } = x; let { room } = x; await p.login(room, C); await room.park();
  const a = await p.login(room); await fill(room, a, '옛 '); room.conn.disconnect();
  jam({ set: only('session') }); room = p.start(); await p.login(room); assert.equal(room.remembered, false);
  const five = roomDraft(room, a, 5); five.edit({ ...five.snapshot(), text: '새로 쓴 글' }); await room.drafts.flush(); await settle(); jam(); room.conn.disconnect();
  const two = p.start(); await p.login(two, B); await settle(); await settle();
  assert.ok((await listed(two)).includes('a 끝남')); await two.park(); await p.login(two); assert.equal(await textOf(two, a), '새로 쓴 글');
});

test('저장하지 못한 채 다시 로그인한 뒤 목록에서 옛 로그인을 다시 열었는데 그것도 저장하지 못했으면, 그 옛 로그인을 내보낼 때 지움', async () => {
  for (const off of [false, true]) {
    const { p, room, jam, again, a, drop } = await unsaved('parked'); const [two] = await again(room); await settle();
    const [row] = await two.accounts(); jam({ set: only('session') }); assert.equal((await two.switchTo(row.key)).status, 'ok'); jam(); assert.equal(two.remembered, false);
    if (off) two.conn.disconnect(); drop(); if (!off) { two.foreground(); await settle(); await settle(); }
    const [three] = await again(two); await settle(); await settle(); assert.deepEqual([p.left(a), await listed(three)], [NONE, []], off ? '끈 채' : '켠 채');
  }
});

test('저장하지 못한 채 비밀번호까지 새로 정하고 그것도 저장하지 못했으면, 남겨 둔 줄은 새 로그인의 것이라 그것을 내보내면 지움', async () => {
  const { p, room, jam, again, a } = await unsaved('held'); jam({ set: only('session') });
  await recover(p, room, { id: a, email: A, name: '시험' }); await settle(); jam(); assert.equal(room.remembered, false);
  const { token } = room.conn; assert.equal(slot(p, 'held')[0].end, e2ee.sha256Hex(token)); room.conn.disconnect();
  p.server.sessions.delete(token); p.server.ended.set(token, 'device_removed'); await again(room); await settle(); await settle(); assert.deepEqual(p.left(a), NONE);
});

test('그 뒤 이번 로그인까지 내보내거나 스스로 로그아웃하면 남겨 둔 열쇠와 글도 지우고, 만료면 남김', async () => {
  for (const where of ['held', 'parked']) for (const how of ['켠 채 내보냄', '끈 채 내보냄', '로그아웃', '만료']) {
    const at = `${where} ${how}`; const { p, room, again, kick, a, drop } = await unsaved(where); drop(); room.foreground(); await settle(); await settle();
    const { token } = room.conn; let now = room;
    if (how === '켠 채 내보냄') await kick(room, 'device_removed'); else if (how === '로그아웃') await room.logout(); else if (how === '만료') await kick(room, 'expired');
    else { room.conn.disconnect(); p.server.sessions.delete(token); p.server.ended.set(token, 'device_removed'); }
    await settle(); [now] = await again(now); await settle();
    if (how !== '만료') { assert.deepEqual([p.left(a), await listed(now)], [NONE, []], at); continue; }
    await p.login(now); assert.equal(await textOf(now, a), '새로 쓴 글', at);
  }
});

test('번호만 같은 다른 사람이 저장하지 못한 채 로그인해 있으면, 앞사람의 열쇠를 그 사람의 것으로 넘기지 않음', async () => {
  for (const where of ['held', 'parked']) {
    const { p, room, jam, again, kick } = await jammed(); const a = await p.login(room); await fill(room, a, '앞사람 '); const old = room.conn.token;
    if (where === 'held') await kick(room, 'password_changed'); else await room.park();
    p.secure.map.set(where, JSON.stringify(slot(p, where).map((x) => ({ ...x, email: 'gone@example.com' })))); // 서버를 되돌려 번호가 A 에게 다시 쓰임
    jam({ set: only('session') }); await p.login(room); jam(); blank(room, a, where); p.server.sessions.delete(old); p.server.ended.set(old, 'device_removed');
    room.foreground(); await settle(); await settle(); assert.deepEqual([p.held(), slot(p, 'parked')], [[], []], where);
    const [two] = await again(room); await p.login(two); blank(two, a, where); assert.deepEqual(p.left(a), NONE, where);
  }
});

test('열쇠를 옮겨 적지 못하면 세워 둔 줄을 빼지 않고, 다음에 앞에 올 때 이어서 함', async () => {
  const { p, room, jam, again, a, drop } = await unsaved('parked', { stuck: 'session held' }); drop(); jam({ set: only('held') }); room.foreground(); await settle(); await settle();
  assert.deepEqual([slot(p, 'parked').map((x) => x.userId), p.held()], [[a], []]); jam(); room.foreground(); await settle(); await settle();
  assert.deepEqual([slot(p, 'parked'), p.held()], [[], [a]]); const [two] = await again(room); await p.login(two); assert.equal(await textOf(two, a), '새로 쓴 글');
});

test('세워 둔 계정으로 바꾸려다 만료된 것을 안 순간 지금 로그인의 칸을 못 읽어도 그 계정의 글을 여는 열쇠를 버리지 않음', async () => {
  const { p, room, jam, again } = await jammed(); const a = await p.login(room); await fill(room, a); const old = room.conn.token; await room.park(); await p.login(room, B);
  p.server.sessions.delete(old); p.server.ended.set(old, 'password_changed'); const { key } = (await room.accounts()).find((x) => x.userId === a);
  jam({ get: only('session') }); assert.equal((await room.switchTo(key)).status, 'expired'); jam(); assert.equal(room.user.email, B);
  const [two] = await again(room); await two.park(); await p.login(two); await check(two, a);
});

test('계정을 몇 개 세워 두어도 가장 오래된 계정의 글과 로그인이 말없이 사라지지 않음(1.0.97 이 남긴 다섯에 더해도)', async () => {
  for (const from of ['새 판', '1.0.97']) {
    const { p, room, again } = await jammed(); const ids = [], mail = (i) => `n${i}@example.com`; let now = room;
    const add = async (i) => { await p.server.addUser(mail(i), PW); ids.push(await p.login(now, mail(i))); await fill(now, ids[i], `${i} `); };
    for (let i = 0; i < 6; i += 1) { await add(i); if (i < 5) await now.park(); }
    if (from === '1.0.97') { const { email, name, tone, ...session } = JSON.parse(p.secure.map.get('session')); p.secure.map.set('session', JSON.stringify(session)); p.prefs.map.clear(); [now] = await again(now); assert.equal(now.user.email, mail(5)); }
    await now.park(); await add(6); await now.park(); await add(7); await settle();
    [now] = await again(now); assert.deepEqual([(await now.accounts()).length, p.server.sessions.size, slot(p, 'parked').length], [8, 8, 7], from);
    for (const id of ids) {
      const { key, current } = (await now.accounts()).find((x) => x.userId === id); if (!current) assert.equal((await now.switchTo(key)).status, 'ok', `${from} ${id}`);
      await check(now, id, `${ids.indexOf(id)} `, from);
    }
  }
});

test('세워 둔 계정이 다섯일 때 가장 오래된 계정으로 바꾸다 저장하지 못해도 그 계정이 목록과 보관소에 남음', async () => {
  const { p, room, jam, again } = await jammed(); const ids = [];
  for (let i = 0; i < 6; i += 1) { await p.server.addUser(`n${i}@example.com`, PW); ids.push(await p.login(room, `n${i}@example.com`)); await fill(room, ids[i], `${i} `); if (i < 5) await room.park(); }
  const { key } = (await room.accounts()).find((x) => x.userId === ids[0]); jam({ set: only('session') }); assert.equal((await room.switchTo(key)).status, 'ok'); assert.equal(room.remembered, false); jam();
  const [two] = await again(room); assert.deepEqual((await two.accounts()).map((x) => x.userId).sort(), [...ids].sort()); assert.equal((await two.switchTo(key)).status, 'ok'); await check(two, ids[0], '0 ');
});

test('세워 둔 계정이 스물을 넘어도(서버는 한 번에 스물까지 답함) 이 폰을 내보낸 계정은 모두 지움', async () => {
  const { p, room } = await jammed(); const tokens = [];
  for (let i = 0; i < 23; i += 1) { await p.server.addUser(`n${i}@example.com`, PW); await p.login(room, `n${i}@example.com`); tokens.push(room.conn.token); await room.park(); }
  for (const t of [tokens[0], tokens[22]]) { p.server.sessions.delete(t); p.server.ended.set(t, 'device_removed'); }
  room.foreground(); await settle(); await settle(); const left = (await room.accounts()).map((x) => x.email);
  assert.deepEqual([left.length, left.includes('n0@example.com'), left.includes('n22@example.com')], [21, false, false]);
});
