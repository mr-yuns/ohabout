// 이 Mac 의 방 기억(app/electron/botMemory.mjs, docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"):
//   서버의 잠긴 값이 기준, 이 Mac 의 사본도 잠김(내 열쇠), 오프라인이면 사본에 남겼다가 다음에 올림, 두 Mac 이 동시에 고쳐도 두 줄 모두 남음,
//   200줄 상한, 서버가 낮은 판·다른 키의 값을 주면 거절, 봇이 기억한 줄에 그 답의 글 번호(msg).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import * as e2ee from '../core/e2ee.mjs';
import { addLines, emptyMemory, liveLines, memoryKey, MEMORY_LINES_MAX } from '../core/botMemoryMerge.mjs';
import { BotMemoryStore } from '../core/botMemoryStore.mjs';
import { openAtRest, sealAtRest } from '../core/sealed.mjs';
import { BotMemory } from '../electron/botMemory.mjs';

const pair = e2ee.generateKeyPair();
const me = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey };

function fakeServer() {
  const rows = new Map();
  let online = true;
  const api = async (method, path, body) => {
    if (!online) throw Object.assign(new Error('연결 끊김'), { code: 'offline' });
    const key = path.split('/').pop();
    if (method === 'GET' && path.startsWith('/api/me/sealed?')) return { items: [...rows].map(([k, v]) => ({ key: k, rev: v.rev, updatedAt: 't' })) };
    const row = rows.get(key) || { rev: 0, body: null };
    if (method === 'GET') return { key, ...row };
    if (body.baseRev !== row.rev) throw Object.assign(new Error('stale'), { code: 'stale', detail: { key, ...row } });
    rows.set(key, { rev: body.baseRev + 1, body: body.body });
    return { key, rev: body.baseRev + 1, updatedAt: 't' };
  };
  return { api, rows, setOnline: (v) => { online = v; } };
}
const mac = (srv, dir, extra = {}) => new BotMemory({ api: srv.api, me: () => me, root: () => dir, server: () => 'http://127.0.0.1:1', ...extra });

test('봇이 기억한 줄은 서버에 잠긴 채로 가고, 이 Mac 의 사본도 잠겨 있어요(평문 없음)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'botmem-'));
  try {
    const srv = fakeServer();
    const changes = [];
    const m = mac(srv, dir, { onChange: (roomId, doc) => changes.push([roomId, liveLines(doc).length]) });
    const added = await m.addFromBot(7, [{ text: '점심은 김밥천국', src: [12], vis: 12 }], { msg: 30 });
    assert.equal(added.length, 1);
    assert.equal(added[0].msg, 30);
    const row = srv.rows.get(memoryKey(7));
    assert.equal(row.rev, 1);
    assert.ok(!row.body.includes('김밥'));
    const files = readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.json'));
    assert.equal(files.length, 1);
    assert.ok(!readFileSync(join(dir, files[0]), 'utf8').includes('김밥'), '사본도 잠김');
    assert.ok(changes.length >= 1);
    // 다른 Mac(새 사본)에서 읽어도 같아요
    const other = mac(srv, mkdtempSync(join(tmpdir(), 'botmem-')));
    assert.deepEqual(liveLines((await other.load(7)).doc).map((l) => [l.text, l.src, l.by, l.msg]), [['점심은 김밥천국', [12], 'bot', 30]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('두 Mac 이 같은 판에서 동시에 고쳐도 두 줄이 모두 남아요(409 → 합쳐 다시 보내기)', async () => {
  const srv = fakeServer();
  const a = mac(srv, mkdtempSync(join(tmpdir(), 'botmem-a-')));
  const b = mac(srv, mkdtempSync(join(tmpdir(), 'botmem-b-')));
  await a.edit(7, { op: 'add', text: '공통 줄' });
  await b.load(7);
  await Promise.all([a.edit(7, { op: 'add', text: 'Mac A 줄' }), b.edit(7, { op: 'add', text: 'Mac B 줄' })]);
  const final = await mac(srv, '').load(7);
  assert.deepEqual(liveLines(final.doc).map((l) => l.text).sort(), ['Mac A 줄', 'Mac B 줄', '공통 줄'].sort());
  assert.equal(final.rev, 3);
});

test('오프라인이면 사본에 남겼다가 다시 연결되면 올려요(그 사이 다른 기기의 고침과 합침)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'botmem-'));
  try {
    const srv = fakeServer();
    const m = mac(srv, dir);
    await m.edit(7, { op: 'add', text: '처음 줄' });
    srv.setOnline(false);
    const off = await m.edit(7, { op: 'add', text: '오프라인 줄' });
    assert.equal(off.pending, true);
    srv.setOnline(true);
    await mac(srv, mkdtempSync(join(tmpdir(), 'botmem-'))).edit(7, { op: 'add', text: '폰 줄' });
    // 앱을 다시 켠 것처럼 새 객체(같은 사본 폴더)
    const again = mac(srv, dir);
    const doc = (await again.load(7)).doc;
    assert.deepEqual(liveLines(doc).map((l) => l.text).sort(), ['오프라인 줄', '처음 줄', '폰 줄'].sort());
    assert.equal(srv.rows.get(memoryKey(7)).rev, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('PA7-17 다시 이어지면 화면을 열지 않아도 남은 고침을 올리고, 끊긴 채 연 기억도 새로 받아요', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'botmem-'));
  try {
    const srv = fakeServer();
    const other = mac(srv, mkdtempSync(join(tmpdir(), 'botmem-')));
    await other.edit(8, { op: 'add', text: '예전 줄' });
    const seen = [];
    const m = mac(srv, dir, { onChange: (roomId, doc) => seen.push([roomId, liveLines(doc).map((l) => l.text)]) });
    await m.load(8);
    srv.setOnline(false);
    await m.edit(7, { op: 'add', text: '끊긴 채 적은 줄' });
    await m.load(8);
    srv.setOnline(true);
    await other.edit(8, { op: 'add', text: '그사이 줄' });
    seen.length = 0;
    await m.resend();
    assert.equal(srv.rows.get(memoryKey(7)).rev, 1);
    assert.deepEqual(seen.find(([id]) => id === 8)?.[1].sort(), ['그사이 줄', '예전 줄'].sort());
    // 남은 것이 없으면 서버에 묻지 않아요
    let asked = 0;
    const api = m.api;
    m.api = (...a) => { asked += 1; return api(...a); };
    await m.resend();
    assert.equal(asked, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('PA7-17 끊긴 채 고치고 앱을 껐다 켜도 이어지면 올라가고, 열쇠가 풀리기 전에 불러도 남은 고침을 잃지 않아요', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'botmem-'));
  try {
    const srv = fakeServer();
    srv.setOnline(false);
    await mac(srv, dir).edit(7, { op: 'add', text: '끄기 전에 적은 줄' });
    srv.setOnline(true);
    let unlocked = false;
    const again = mac(srv, dir, { me: () => (unlocked ? me : null) });
    await again.resend();
    await again.load(7);
    assert.equal(srv.rows.size, 0);
    unlocked = true;
    await again.resend();
    assert.equal(srv.rows.get(memoryKey(7)).rev, 1);
    assert.deepEqual(liveLines((await again.load(7)).doc).map((l) => l.text), ['끄기 전에 적은 줄']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('PA7-17 이어져 있는데 저장만 실패했으면 조금 뒤 스스로 다시 올리고, 계정이 바뀌면 그만둬요', async () => {
  const srv = fakeServer();
  const m = mac(srv, mkdtempSync(join(tmpdir(), 'botmem-')), { retry: [20] });
  srv.setOnline(false);
  await m.edit(7, { op: 'add', text: '실패한 줄' });
  srv.setOnline(true);
  for (let i = 0; i < 50 && !srv.rows.size; i += 1) await wait(10);
  assert.equal(srv.rows.get(memoryKey(7))?.rev, 1);
  srv.setOnline(false);
  await m.edit(7, { op: 'add', text: '앞 계정의 줄' });
  m.reset();
  srv.setOnline(true);
  await wait(80);
  assert.equal(srv.rows.get(memoryKey(7)).rev, 1);
});

test('서버가 이 Mac 이 본 것보다 낮은 판(백업으로 되돌림)이면 서버 값을 믿지 않고 이 Mac 의 기억으로 다시 맞춰 알리고, 다른 방의 잠긴 값은 받지 않아요', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'botmem-'));
  try {
    const srv = fakeServer();
    const m = mac(srv, dir);
    await m.edit(7, { op: 'add', text: '하나' });
    await m.edit(7, { op: 'add', text: '둘' });
    // 서버가 판 1로 되돌린 것처럼(줄이 비어 있던 예전 값)
    srv.rows.set(memoryKey(7), { rev: 1, body: sealAtRest({ v: 1, roomId: 7, lines: [] }, me, { key: memoryKey(7), rev: 1 }) });
    const restored = [];
    const again = mac(srv, dir, { onRestored: (roomId, { lost }) => restored.push([roomId, lost]) });
    const r = await again.load(7);
    assert.equal(r.restored, true);
    assert.deepEqual(restored, [[7, 0]], '기록에 남김(사라진 줄이 없어 화면에는 말하지 않음)');
    assert.deepEqual(liveLines(r.doc).map((l) => l.text).sort(), ['둘', '하나'].sort(), '예전 서버 값이 이 Mac 의 줄을 지우지 못함');
    assert.equal(srv.rows.get(memoryKey(7)).rev, 2, '서버의 지금 판 위에 다시 올림');
    // 다시 맞춘 뒤로는 멈춰 있지 않아요: 다음 읽기·고치기가 그대로 돼요
    assert.equal((await again.load(7)).restored, undefined);
    await again.edit(7, { op: 'add', text: '셋' });
    assert.equal(srv.rows.get(memoryKey(7)).rev, 3);
    // 다른 방의 잠긴 값을 바꿔 끼우면 풀리지 않아요
    srv.rows.set(memoryKey(8), { rev: 5, body: sealAtRest({ v: 1, roomId: 7, lines: [] }, me, { key: memoryKey(7), rev: 5 }) });
    await assert.rejects(mac(srv, '').load(8));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('되돌아간 서버와 다시 맞추다 줄 수 상한 때문에 이 Mac 의 줄이 빠지면 그 수를 알려요(그때만 화면에 말함)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'botmem-'));
  try {
    const srv = fakeServer();
    const full = addLines(emptyMemory(7), Array.from({ length: MEMORY_LINES_MAX }, (_, i) => ({ text: `줄 ${i}` })), { now: Date.now() - 60000 }).doc;
    srv.rows.set(memoryKey(7), { rev: 5, body: sealAtRest(full, me, { key: memoryKey(7), rev: 5 }) });
    await mac(srv, dir).load(7);
    const other = addLines(emptyMemory(7), [{ text: '이 Mac 이 모르는 줄' }], { now: Date.now() }).doc;
    srv.rows.set(memoryKey(7), { rev: 2, body: sealAtRest(other, me, { key: memoryKey(7), rev: 2 }) });
    const said = [];
    await mac(srv, dir, { onRestored: (roomId, { lost }) => said.push([roomId, lost]) }).load(7);
    assert.deepEqual(said, [[7, 1]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('나간 대화의 방 기억은 지우지 않고 "나간 방"으로 표시한 뒤 저장 시도를 멈추고, 다시 들어와 고치면 다시 저장해요', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'botmem-'));
  try {
    const srv = fakeServer();
    const m = mac(srv, dir);
    await m.edit(9, { op: 'add', text: '나가기 전 줄' });
    // 대화에서 나감: 서버가 그 방의 저장을 거절해요
    let member = false;
    let puts = 0;
    const api = srv.api;
    srv.api = async (method, path, body) => {
      if (method === 'PUT') { puts++; if (!member) throw Object.assign(new Error('이 대화의 구성원만 저장할 수 있어요.'), { code: 'not_member', status: 403 }); }
      return api(method, path, body);
    };
    const left = mac(srv, dir);
    const r = await left.edit(9, { op: 'add', text: '나간 뒤 줄' });
    assert.equal(r.left, true);
    assert.equal(puts, 1);
    // 다시 읽거나 다른 기기 알림이 와도 다시 올리지 않아요
    const again = mac(srv, dir);
    const read = await again.load(9);
    assert.equal(read.left, true);
    assert.deepEqual(liveLines(read.doc).map((l) => l.text).sort(), ['나가기 전 줄', '나간 뒤 줄'].sort(), '사본은 지우지 않음');
    again.changed({ key: memoryKey(9), rev: 5 });
    await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(puts, 1, '저장 시도를 멈춤');
    const file = readdirSync(dir, { recursive: true }).find((f) => String(f).endsWith('room-9.json'));
    assert.equal(JSON.parse(readFileSync(join(dir, file), 'utf8')).left, true, '나간 방 표시');
    // 다시 들어와 고치면 다시 저장하고 표시가 풀려요
    member = true;
    const back = await again.edit(9, { op: 'add', text: '다시 들어온 줄' });
    assert.equal(back.left, undefined);
    assert.equal(srv.rows.get(memoryKey(9)).rev, 2);
    assert.equal(JSON.parse(readFileSync(join(dir, file), 'utf8')).left, undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('주인이 고치고 지우기, 200줄 상한(오래된 봇 줄부터 뺌), 방 기억이 있는 대화 목록', async () => {
  const srv = fakeServer();
  const m = mac(srv, '');
  const lines = Array.from({ length: MEMORY_LINES_MAX + 5 }, (_, i) => ({ text: `봇 줄 ${i}`, src: [i + 1] }));
  await m.addFromBot(7, lines);
  let doc = (await m.load(7)).doc;
  assert.equal(liveLines(doc).length, MEMORY_LINES_MAX);
  const id = liveLines(doc)[0].id;
  doc = (await m.edit(7, { op: 'edit', id, text: '고친 줄' })).doc;
  assert.equal(liveLines(doc).find((l) => l.id === id).text, '고친 줄');
  assert.equal(liveLines(doc).find((l) => l.id === id).by, 'owner');
  const gone = liveLines(doc).find((l) => l.id === id);
  doc = (await m.edit(7, { op: 'remove', id })).doc;
  assert.ok(!liveLines(doc).some((l) => l.id === id));
  // 지운 뒤 알림의 [되돌리기](C-009): 같은 글이 다시 살아나고 서버 값에도 남아요
  doc = (await m.edit(7, { op: 'restore', line: gone })).doc;
  assert.equal(liveLines(doc).filter((l) => l.text === '고친 줄').length, 1);
  assert.equal(liveLines((await mac(srv, '').load(7)).doc).filter((l) => l.text === '고친 줄').length, 1, '다른 Mac 도 되살린 줄을 봄');
  assert.deepEqual((await m.rooms()).map((x) => x.roomId), [7]);
});

// Account switch A→B on the shared core store (core/botMemoryStore.mjs, Mac and phone): the request session decides whose row it touches,
// and the device copy is per account, like the real app.
function accountServer() {
  const s = { who: null, rows: new Map(), calls: [], writes: [], changes: [], hold: null };
  s.api = async (method, path, body) => {
    const user = s.who.userId;
    const key = path.split('/').pop();
    s.calls.push(`${user} ${method}`);
    const seen = s.rows.get(`${user}:${key}`) || { rev: 0, body: null };
    if (s.hold === method) { s.hold = null; await new Promise((r) => { s.release = r; }); }
    if (method === 'GET') return { key, ...seen };
    const row = s.rows.get(`${user}:${key}`) || { rev: 0, body: null };
    if (body.baseRev !== row.rev) throw Object.assign(new Error('stale'), { code: 'stale', detail: { key, ...row } });
    s.rows.set(`${user}:${key}`, { rev: body.baseRev + 1, body: body.body });
    return { key, rev: body.baseRev + 1, updatedAt: 't' };
  };
  s.store = () => new BotMemoryStore({
    api: s.api, me: () => s.who,
    storage: { read: () => null, write: (roomId, data) => s.writes.push(`${s.who.userId}:${roomId}`) },
    onChange: (roomId, doc) => s.changes.push(liveLines(doc).map((l) => l.text)),
  });
  return s;
}
const memDoc = (texts) => addLines(emptyMemory(12), texts.map((text) => ({ text })), { by: 'owner', now: 1 }).doc;
const pairB = e2ee.generateKeyPair();
const userB = { userId: 9, publicKey: pairB.publicKey, privateKey: pairB.privateKey };

test('account switch: a load that started for A and lands after reset() writes nothing of A into B (memory, device copy, screen)', async () => {
  const s = accountServer();
  s.who = me;
  s.rows.set(`${me.userId}:${memoryKey(12)}`, { rev: 1, body: sealAtRest(memDoc(['A secret']), me, { key: memoryKey(12), rev: 1 }) });
  const m = s.store();
  s.hold = 'GET';
  const p = m.load(12);
  await new Promise((r) => setTimeout(r, 10));
  m.reset();
  s.who = userB;
  s.release();
  const r = await p;
  assert.deepEqual(s.writes, [], 'no device copy written for B');
  assert.deepEqual(s.changes, [], 'B screen not told about A memory');
  assert.deepEqual(m.cached(12), [], 'B in-memory copy is empty');
  assert.equal(r.stale, true);
});

test('account switch: a save of A that comes back 409 after reset() is not merged and re-sent under B', async () => {
  const s = accountServer();
  s.who = me;
  const keyB = `${userB.userId}:${memoryKey(12)}`;
  s.rows.set(keyB, { rev: 1, body: sealAtRest(memDoc(['B own']), userB, { key: memoryKey(12), rev: 1 }) });
  const m = s.store();
  s.hold = 'PUT';
  const p = m.edit(12, { op: 'add', text: 'A secret' });
  await new Promise((r) => setTimeout(r, 20));
  // another device of A wrote meanwhile, so A's PUT comes back 409
  s.rows.set(`${me.userId}:${memoryKey(12)}`, { rev: 1, body: sealAtRest(memDoc(['A other']), me, { key: memoryKey(12), rev: 1 }) });
  const w = s.writes.length;
  const c = s.changes.length;
  m.reset();
  s.who = userB;
  s.release();
  const r = await p;
  assert.deepEqual(s.calls.filter((x) => x.startsWith(`${userB.userId} `)), [], 'nothing fetched or sent under B');
  assert.equal(s.writes.length, w, 'no device copy written for B');
  assert.equal(s.changes.length, c, 'B screen not told');
  assert.deepEqual(liveLines(openAtRest(s.rows.get(keyB).body, userB, { key: memoryKey(12), rev: 1 })).map((l) => l.text), ['B own']);
  assert.deepEqual(m.cached(12), []);
  assert.equal(r.stale, true);
});
