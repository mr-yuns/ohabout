// 보냈지만 서버의 답을 받지 못한 글을 앱을 껐다 켜도 남기기(D-18): 잠가 두고, 이어지면 처음 번호로 저절로 한 번 보내요(D-48, 끊고 잇는 흐름은 auto-resend.test.mjs).
// 거절된 글과 옛 판의 줄은 저절로 보내지 않고, 이미 간 글이면 번호로 물어 조용히 지워요.
// 에이전트에게 맡긴 지시도 같아요: 말풍선 줄(↻ | ✕)로 돌아오고, Mac 기록에 이미 있으면 조용히 지워요. 입력칸에는 쓰던 글만 있어요.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MobileRoom } from '../src/bridge/session.js';
import { keepDisk } from '../src/bridge/fileKeep.js';
import { DRAFT_MAX, DraftStore } from '../src/bridge/draftStore.js';
import { roomDraft, sendRow, settleUnsent } from '../src/ui/roomDraft.js';
import { aiDraft } from '../src/ui/aiDraft.js';
import { matchPending, outItem, pendingFor, pendingMessage } from '../../app/src/lib/outbox.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';
import { diskFs } from './support/diskFs.mjs';

const PW = 'correct-horse-1';
const phones = []; // 켠 앱들. 끝날 때 끊어요: 열리지 않은 소켓은 10초 뒤부터 다시 잇기를 되풀이해 시험이 끝나지 않아요
after(() => { for (const room of phones) room.conn.disconnect(); });
async function phone() {
  const server = fakeServer();
  for (const email of ['a@example.com', 'b@example.com']) await server.addUser(email, PW);
  const secure = memorySecure(); const prefs = memoryPrefs(); const backends = memoryBackends(); const disk = diskFs();
  const start = () => { const room = new MobileRoom({
    secure, prefs, push: { start: async () => {}, stop: async () => {} }, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    disk: keepDisk(disk), deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: fakeSockets().FakeSocket, kdf: { N, minN: N },
  }); phones.push(room); return room; };
  const rows = () => [...backends.dbs].flatMap(([db, m]) => [...m].filter(([k]) => k.startsWith('draft:')).map(([k, v]) => ({ db, k: k.slice(6), text: Buffer.from(v).toString('utf8') })));
  return { start, rows, server, backends, secure, disk };
}
const me = { id: 1, name: '나' };
const item = (roomId, threadId = null, extra = {}) => (f, cid) => outItem({ roomId, threadId, body: { kind: 'chat', body: f.text, clientId: cid, ...(f.files.length ? { files: f.files.map((x) => x.id) } : {}), ...(f.replyTo ? { meta: { replyTo: f.replyTo.id } } : {}) }, text: f.text, files: f.files, me, cid, ...extra });
const never = () => new Promise(() => {}); // 답이 오지 않음(이때 앱이 꺼짐)
// 서버에 이미 간 번호를 아는 척하는 방 연결. 물은 주소를 적어 둠
const answers = (room, sent, asked = []) => { room.api = async (m, p) => { asked.push(`${m} ${p}`); const v = sent(p.split('/').at(-1)); if (v instanceof Error) throw v; return { messages: v ? [{ id: 1 }] : [] }; }; return asked; };
const tick = () => new Promise((r) => { setTimeout(r, 5); });
// 서버와 이어짐(이 시험들의 소켓은 열리지 않아요). api: 서버가 할 일
const link = (room, api = room.api) => { Object.defineProperty(room, 'connected', { value: true, configurable: true }); room.api = api; };
const cut = (room) => { delete room.connected; };
const busy = async () => { throw Object.assign(new Error('바쁨'), { code: 'server_busy' }); };
// 4초가 지난 뒤 한 번 더 묻는 것까지
const settleTwice = async (...args) => { await settleUnsent(...args); const now = Date.now; Date.now = () => now() + 5000; try { await settleUnsent(...args); } finally { Date.now = now; } };

test('보낸 글은 답이 올 때까지 잠가서 남기고, 다시 켜면 기다리는 줄로 돌아와 이어지면 처음 번호로 저절로 한 번 감. 거절된 글은 ↻', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const d = roomDraft(one, id, 5);
  d.edit({ text: '회의는 세 시예요', replyTo: { id: 9, body: '언제?' } });
  void d.post(item(5), never);
  await one.drafts.writing; // 멈추기를 기다리지 않고 바로
  assert.deepEqual(p.rows().map((r) => r.k), ['unsent:5/0'], '쓰던 글은 비고 보낼 글만 남음');
  assert.ok(!/회의|언제/.test(p.rows()[0].text));
  const [{ cid }] = d.snapshot().outbox;
  roomDraft(one, id, 5, 7).edit({ text: '스레드 답글' }); link(one);
  await roomDraft(one, id, 5, 7).post(item(5, 7, { also: { rootId: 7, body: '스레드 답글', files: 2 } }), async () => { throw Object.assign(new Error('보관된 채널'), { code: 'archived' }); });
  roomDraft(one, id, 6).edit({ text: '간 글' });
  await roomDraft(one, id, 6).post(item(6), async () => {});
  await one.drafts.writing;
  assert.deepEqual(p.rows().map((r) => r.k).sort(), ['unsent:5/0', 'unsent:5/7'], '답을 받은 글은 지움');

  const two = p.start(); // 앱을 완전히 껐다 켬
  await two.restore();
  const [row] = roomDraft(two, id, 5).snapshot().outbox;
  assert.deepEqual([row.cid, row.state, row.error, row.text, row.body.clientId, row.body.meta.replyTo], [cid, 'queued', '', '회의는 세 시예요', cid, 9]);
  assert.equal(pendingFor(roomDraft(two, id, 5).snapshot().outbox, 5)[0].pending, 'queued', '보내지 못했다고 하지 않고 시계로 기다림');
  assert.equal(pendingFor(roomDraft(two, id, 5, 7).snapshot().outbox, 5, 7)[0].pending, 'failed', '서버가 거절한 글은 바로');
  assert.equal(roomDraft(two, id, 5).snapshot().text, '');
  assert.deepEqual(roomDraft(two, id, 5, 7).snapshot().outbox[0].also, { rootId: 7, body: '스레드 답글', files: 2 });
  await settleUnsent(two, id); await tick();
  assert.equal(roomDraft(two, id, 5).snapshot().outbox.length, 1, '끊겨 있으면 그대로');
  const sent = [];
  link(two, async (m, path, body) => { assert.equal(m, 'POST'); sent.push([path, body.clientId, body.body]); return { messages: [{ id: 1 }] }; });
  await Promise.all([settleUnsent(two, id), settleUnsent(two, id)]); await tick();
  assert.deepEqual(sent, [['/api/rooms/5/messages', cid, '회의는 세 시예요']], '거절됐던 스레드 답글은 저절로 가지 않음');
  roomDraft(two, id, 5, 7).discard(roomDraft(two, id, 5, 7).snapshot().outbox[0].cid);
  await two.drafts.writing;
  assert.deepEqual(p.rows(), []);
});

test('채널에도 보낼 스레드 답글: 답글만 가고 앱이 꺼졌으면 다시 연결될 때 같은 번호로 이어서 사본까지 보내고, 가지 못하면 알림', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const cids = {};
  for (const r of [5, 6, 7]) {
    const d = roomDraft(one, id, r, 9); d.edit({ text: `답글 ${r}` });
    void d.post(item(r, 9, { also: { rootId: 9, body: `답글 ${r}`, files: 1 } }), never); cids[d.snapshot().outbox[0].cid] = r;
  }
  await one.drafts.writing;
  const two = p.start();
  await two.restore();
  const posts = []; let failed = 0;
  link(two, async (m, path, body) => {
    assert.equal(m, 'POST'); posts.push([path, body]);
    if (body.meta?.fromThread && path.includes('/6/')) throw Object.assign(new Error('바쁨'), { code: 'server_busy' });
    if (path.includes('/7/')) throw Object.assign(new Error('지워짐'), { code: 'post_unavailable' });
    return { messages: [{ id: 1 }] }; // 같은 번호면 이미 만든 답글을 돌려줌
  });
  await settleUnsent(two, id, () => { failed += 1; }); await tick();
  const [replies, copies] = [posts.filter(([, x]) => !x.meta?.fromThread), posts.filter(([, x]) => x.meta?.fromThread)];
  assert.deepEqual(replies.map(([, x]) => cids[x.clientId]), [5, 6, 7], '답글은 처음 번호로 한 번씩');
  assert.deepEqual(copies.map(([path, x]) => [path, x.body, x.meta, cids[x.clientId.replace(/-ch$/, '')]]), [
    ['/api/rooms/5/messages', '답글 5', { fromThread: 9, fromThreadFiles: 1 }, 5], ['/api/rooms/6/messages', '답글 6', { fromThread: 9, fromThreadFiles: 1 }, 6],
  ], '답글이 지워진 것은 보내지 않음');
  assert.equal(failed, 1);
  await two.drafts.writing;
  assert.deepEqual(p.rows(), []);
});

test('채널에도 보낼 스레드 답글: 답글은 이벤트로 왔는데 답만 받지 못해도 사본은 한 번 가고, 가지 않은 답글은 사본 없이 줄에서 기다림', async () => {
  const run = async (arrived) => {
    const p = await phone();
    const one = p.start();
    const { id } = await one.login('a@example.com', PW);
    const draft = roomDraft(one, id, 5, 9); draft.edit({ text: '답글' });
    const posts = [];
    one.api = async (m, path, body) => {
      if (m === 'GET') return { messages: arrived ? [{ id: 77 }] : [] };
      posts.push(body.clientId);
      if (body.meta?.fromThread) return { messages: [] };
      if (arrived) draft.markSent(body.clientId, 77);
      throw Object.assign(new Error('끊김'), { code: 'offline' });
    };
    await draft.post(item(5, 9, { also: { rootId: 9, body: '답글', files: 0 } }), (x, still) => sendRow({ room: one, roomId: 5, draft, item: x, still, got: () => assert.fail('받은 글 없음'), onCopyFail: () => assert.fail('알림 없음') }));
    await tick();
    return [posts.length, posts[1] === `${posts[0]}-ch`, draft.snapshot().outbox.map((x) => x.state)];
  };
  assert.deepEqual(await run(true), [2, true, []]);
  assert.deepEqual(await run(false), [1, false, ['queued']]);
});

test('채널에도 보낼 스레드 답글: 실패로 있던 답글이 뒤늦게 이벤트로 오면 번호로 확인해 줄을 빼고 사본을 보내고, 보내는 중이면 응답을 기다림', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const draft = roomDraft(one, id, 5, 9);
  const also = { rootId: 9, body: '답글', files: 0 };
  link(one); // 이어져 있는데 서버가 바빠 실패한 글은 기다리지 않고 ↻
  draft.edit({ text: '답글' });
  await draft.post(item(5, 9, { also }), busy);
  const [failed] = draft.snapshot().outbox;
  assert.equal(failed.state, 'failed');
  const posts = [];
  one.api = async (m, path, body) => { if (m === 'POST') posts.push(body); return { messages: [{ id: 77 }] }; };
  const came = { id: 77, roomId: 5, threadId: 9, authorId: 1, kind: 'chat', body: '답글' };
  assert.equal(matchPending(draft.snapshot().outbox, came, 1), null, '본문만 보고 지우지 않음');
  draft.askSame({ ...came, body: '다른 말' }, 1); assert.ok(!draft.snapshot().outbox[0].back);
  draft.askSame(came, 1); draft.askSame(came, 1);
  assert.equal(pendingFor(draft.snapshot().outbox, 5, 9)[0].pending, 'failed', '묻는 동안 보이던 그대로');
  await tick();
  assert.deepEqual([draft.snapshot().outbox.length, posts.map((b) => [b.clientId, b.meta])], [0, [[`${failed.cid}-ch`, { fromThread: 9 }]]]);
  draft.edit({ text: '답글' }); void draft.post(item(5, 9, { also }), never);
  const [going] = draft.snapshot().outbox;
  draft.markSent(going.cid, 78); await tick();
  assert.deepEqual([draft.snapshot().outbox[0].state, posts.length], ['sent', 1]);
  // 이때 앱이 꺼져도 사본을 잊지 않음(3차 검토 8번)
  await one.drafts.writing;
  assert.deepEqual(p.rows().map((r) => r.k), ['unsent:5/9']);
  const two = p.start(); await two.restore();
  two.api = one.api;
  assert.deepEqual([roomDraft(two, id, 5, 9).snapshot().outbox[0].state, pendingFor(roomDraft(two, id, 5, 9).snapshot().outbox, 5, 9).length], ['sent', 0], '진짜 답글 옆에 같은 말이 또 보이지 않음');
  await settleUnsent(two, id);
  assert.deepEqual([posts.length, posts[1].clientId], [2, `${going.cid}-ch`]);
  await two.drafts.writing;
  assert.deepEqual(p.rows(), []);
});

test('실패로 남은 글도 이미 갔을 수 있으면 다시 연결될 때 묻고, 묻는 사이에 만들어진 글은 한 번 더 물어 끝냄(3차 검토 5·6·7번)', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const draft = roomDraft(one, id, 5);
  link(one);
  for (const code of ['server_busy', 'archived', 'offline']) { draft.edit({ text: code }); await draft.post(item(5), async () => { throw Object.assign(new Error(code), { code }); }); }
  const [b, , a] = draft.snapshot().outbox; const left = () => draft.snapshot().outbox.map((x) => [x.text, x.state]);
  assert.deepEqual(left(), [['server_busy', 'failed'], ['archived', 'failed'], ['offline', 'queued']]);
  const asks = []; const posts = [];
  one.api = async (m, path, body) => { if (m === 'POST') { posts.push(body.clientId); return { messages: [{ id: 2 }] }; } const cid = path.split('/').at(-1); asks.push(cid); if (cid === b.cid && asks.filter((x) => x === cid).length === 1) return { messages: [] }; return { messages: [{ id: 1 }] }; };
  await Promise.all([settleUnsent(one, id), settleUnsent(one, id)]); await tick();
  assert.deepEqual([posts, asks, left()], [[a.cid], [b.cid], [['server_busy', 'failed'], ['archived', 'failed']]], '겹쳐 불러도 한 번씩만: 닿지 못한 글은 보내고, 실패한 글은 묻기만 함');
  await settleTwice(one, id);
  assert.deepEqual([posts.length, asks.length, left()], [1, 2, [['archived', 'failed']]]);
  // 연결된 채 두 번 알 수 없으면 ↻ 를 보이고, 다음 연결 때 다시 물음
  one.api = async () => { throw Object.assign(new Error('x'), { code: 'not_found' }); };
  draft.setOutbox([{ ...a, state: 'failed', back: true, checking: true, inFlight: false }]);
  await settleUnsent(one, id); assert.equal(pendingMessage(draft.snapshot().outbox[0]).pending, 'sending');
  await settleTwice(one, id);
  assert.deepEqual([pendingMessage(draft.snapshot().outbox[0]).pending, draft.snapshot().outbox[0].back], ['failed', true]);
});

test('묻거나 답글을 보내는 사이 계정을 바꾸면 채널 사본이 새 계정으로 가지 않고, 돌아오면 마저 감', async () => {
  const p = await phone();
  const room = p.start();
  const { id: a } = await room.login('a@example.com', PW);
  const also = { rootId: 9, body: '답글', files: 0 };
  const draft = roomDraft(room, a, 5, 9);
  draft.edit({ text: '답글' });
  link(room); await draft.post(item(5, 9, { also }), busy); cut(room);
  await room.drafts.writing;
  const posts = []; let answer;
  room.api = (m, path, body) => { if (m === 'POST') { posts.push(body); return Promise.resolve({ messages: [] }); } return new Promise((r) => { answer = () => r({ messages: [{ id: 1 }] }); }); };
  const asked = settleUnsent(room, a); await tick();
  delete room.api;
  await room.park();
  const { id: b } = await room.login('b@example.com', PW);
  room.api = (m, path, body) => { if (m === 'POST') posts.push(body); return Promise.resolve({ messages: [{ id: 1 }] }); };
  answer(); await asked;
  await settleUnsent(room, b);
  assert.deepEqual(posts, []);
  delete room.api;
  await room.switchTo((await room.accounts()).find((x) => x.userId === a).key);
  room.api = (m, path, body) => { if (m === 'POST') posts.push(body); return Promise.resolve({ messages: [{ id: 1 }] }); };
  await settleUnsent(room, a);
  assert.deepEqual(posts.map((x) => x.meta), [{ fromThread: 9 }]);
  await room.drafts.writing;
  assert.deepEqual(p.rows(), []);
  const src = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(src, /if \(cid\) draft\.markSent\(cid, d\.id\); else if \(listed\) draft\.see\([^;]+\); else draft\.askSame\(d, me\.id\);/);
  assert.match(src, /const deliver = \(item, still, auto = false\) => sendRow\(/);
  assert.match(readFileSync(new URL('../src/ui/roomDraft.js', import.meta.url), 'utf8'), /await got\?\.\(out\);\n\s+if \(!item\.also\) return;\n\s+still\(\);/);
});

test('실패로 남은 글(옛 판이 남긴 줄도)이 서버에 이미 갔으면 다시 연결될 때 처음 번호로 물어 조용히 지우고, 모르면 남겨 다음에 다시 물음', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const cids = {}; link(one);
  for (const r of [5, 6, 7, 8]) { const d = roomDraft(one, id, r); d.edit({ text: `글 ${r}` }); await d.post(item(r), busy); cids[d.snapshot().outbox[0].cid] = r; }
  cut(one); await one.drafts.writing;
  const two = p.start();
  await two.restore();
  const asked = answers(two, (cid) => ({ 5: true, 6: false, 7: Object.assign(new Error('x'), { code: 'post_unavailable' }), 8: Object.assign(new Error('끊김'), { code: 'offline' }) })[cids[cid]]);
  await settleUnsent(two, id);
  const left = (r) => roomDraft(two, id, r).snapshot().outbox.map((x) => x.text);
  assert.deepEqual([5, 6, 7, 8].map(left), [[], ['글 6'], [], ['글 8']], '간 글(그 뒤 지워진 글 포함)만 지움');
  assert.equal(asked.length, 4);
  assert.match(asked[0], /^GET \/api\/rooms\/5\/messages\/sent\/[\w-]{36}$/);
  await two.drafts.writing;
  assert.deepEqual(p.rows().map((r) => r.k), ['unsent:6/0', 'unsent:8/0']);
  const again = answers(two, () => true);
  await settleUnsent(two, id);
  assert.deepEqual(again.map((x) => x.split('/')[3]), ['8'], '모르던 것만 다시 물음');
  assert.deepEqual(left(8), []);
  // 두 번 물어도 없으면 가지 않은 글
  assert.equal(pendingMessage(roomDraft(two, id, 6).snapshot().outbox[0]).pending, 'sending');
  answers(two, () => false); await settleTwice(two, id);
  assert.deepEqual([pendingMessage(roomDraft(two, id, 6).snapshot().outbox[0]).pending, roomDraft(two, id, 6).snapshot().outbox[0].back], ['failed', false]);
  // 같은 말을 새로 보내 이벤트가 와도 간 적 없는 앞의 글은 사라지지 않음(남은 일 3)
  roomDraft(two, id, 6).askSame({ id: 9, authorId: 1, kind: 'chat', roomId: 6, body: '글 6', meta: {} }, 1);
  assert.equal(pendingMessage(roomDraft(two, id, 6).snapshot().outbox[0]).pending, 'failed');
  await settleTwice(two, id);
  assert.deepEqual([pendingMessage(roomDraft(two, id, 6).snapshot().outbox[0]).pending, roomDraft(two, id, 6).snapshot().outbox[0].back], ['failed', false]);
  // 묻는 사이 [다시 보내기]를 누르면 그 답을 따름
  const three = p.start();
  await three.restore();
  const d = roomDraft(three, id, 6);
  let ok; let asks = 0; // 누른 쪽도 먼저 묻지만 묻지 못해 같은 번호로 보냄
  answers(three, () => { if (asks++) return new Error('끊김'); void d.retry(d.snapshot().outbox[0].cid, () => new Promise((r) => { ok = r; })); return true; });
  await settleUnsent(three, id);
  assert.equal(d.snapshot().outbox[0].state, 'sending');
  ok(); await three.drafts.writing;
});

test('보내지 못한 글을 지웠다가 되돌리면 있던 자리에 다시 있고, 잠근 저장에도 다시 적혀 앱을 껐다 켜도 남음(D-19)', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const d = roomDraft(one, id, 5);
  for (const text of ['첫째', '둘째', '셋째']) { d.edit({ text }); await d.post(item(5), async () => { throw Object.assign(new Error('끊김'), { code: 'offline' }); }); }
  const from = Date.now() - 1000;
  d.setOutbox(d.snapshot().outbox.map((x, i) => ({ ...x, createdAt: from + i })));
  const texts = (r) => roomDraft(r, id, 5).snapshot().outbox.map((x) => x.text);
  const [, mid] = d.snapshot().outbox;
  const undo = d.discard(mid.cid);
  await one.drafts.writing;
  const two = p.start(); await two.restore();
  assert.deepEqual(texts(two), ['첫째', '셋째'], '지우면 저장에서도 지움');
  undo(); undo(); // 두 번 눌러도 한 번만
  await one.drafts.writing;
  assert.deepEqual(texts(one), ['첫째', '둘째', '셋째']);
  const three = p.start(); await three.restore();
  assert.deepEqual(texts(three), ['첫째', '둘째', '셋째']);
  const sent = [];
  link(three, async (m, path, body) => { sent.push([body.body, body.clientId]); return { messages: [{ id: 1 }] }; });
  await settleUnsent(three, id); await tick();
  assert.deepEqual([sent.map(([x]) => x), sent[1][1]], [['첫째', '둘째', '셋째'], mid.cid], '되살린 글도 있던 차례에 처음 번호로');
  assert.equal(d.discard('없는 번호'), undefined);
});

test('답장할 원문이 없어져 거절된 글은 다시 보낼 때 원문 없이 보냄', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const d = roomDraft(one, id, 5);
  d.edit({ text: '좋아요', replyTo: { id: 9, body: '언제?' } });
  await d.post(item(5), async () => { throw Object.assign(new Error('원문 없음'), { code: 'reply_unavailable' }); });
  const sent = [];
  await d.retry(d.snapshot().outbox[0].cid, async (x) => { sent.push(x.body); });
  assert.deepEqual([sent[0].body, sent[0].meta?.replyTo], ['좋아요', undefined]);
});

test('답을 받지 못한 질문은 입력칸에 같은 번호로 남고, 이미 갔으면 비움', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  let cid;
  roomDraft(one, id, 5).edit({ text: '이대로 할까요?', askTo: { userId: 2, name: '박서준' } });
  void roomDraft(one, id, 5).send((x) => { cid = x.clientId; return never(); });
  await one.drafts.writing;
  const two = p.start();
  await two.restore();
  answers(two, () => false);
  await settleUnsent(two, id);
  const d = roomDraft(two, id, 5);
  assert.deepEqual([d.snapshot().text, d.snapshot().askTo.userId], ['이대로 할까요?', 2]);
  let again;
  await d.send(async (x) => { again = x.clientId; throw new Error('끊김'); });
  assert.equal(again, cid);
  await two.drafts.flush();
  const three = p.start();
  await three.restore();
  const asked = answers(three, () => true);
  await settleUnsent(three, id);
  assert.equal(asked.length, 1);
  assert.equal(roomDraft(three, id, 5).snapshot().text, '');
  await three.drafts.writing;
  assert.deepEqual(p.rows(), []);
  // 고친 질문은 새 번호
  roomDraft(three, id, 5).edit({ text: '새 질문', askTo: { userId: 2 } });
  await three.drafts.flush();
  const four = p.start();
  await four.restore();
  assert.deepEqual(answers(four, () => true), []);
  await settleUnsent(four, id);
  assert.equal(roomDraft(four, id, 5).snapshot().text, '새 질문');
});

test('답을 받지 못한 질문: 묻는 사이에 만들어졌으면 한 번 더 물어 비우고, 쓰는 중에 답만 잃은 것도 다시 연결되면 물음. 고친 글은 지우지 않음', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const d = roomDraft(one, id, 5);
  const fail = (code) => async () => { throw Object.assign(new Error('끊김'), { code }); };
  for (const code of ['offline', 'server_busy']) {
    d.edit({ text: '이대로 할까요?', askTo: { userId: 2 } }); await d.send(fail(code));
    let n = 0; const asked = answers(one, () => { n += 1; return n > 1; }); // 첫 물음 뒤에 늦게 만들어짐
    await Promise.all([settleUnsent(one, id), settleUnsent(one, id)]);
    assert.deepEqual([asked.length, d.snapshot().text], [1, '이대로 할까요?']);
    await settleTwice(one, id);
    assert.deepEqual([asked.length, d.snapshot().text, d.snapshot().askTo], [2, '', null], code);
  }
  // 두 번 없으면 그대로 두고 더 묻지 않음
  d.edit({ text: '다시 물어요', askTo: { userId: 2 } }); await d.send(fail('offline'));
  let asked = answers(one, () => false); await settleTwice(one, id); await settleTwice(one, id);
  assert.deepEqual([asked.length, d.snapshot().text], [2, '다시 물어요']);
  // 서버가 거절한 질문은 묻지 않고, 묻는 사이 고치면 새 글이라 지우지 않음
  await d.send(fail('archived')); asked = answers(one, () => true); await settleUnsent(one, id); assert.equal(asked.length, 0);
  await d.send(fail('offline'));
  answers(one, () => { d.edit({ text: '고친 질문' }); return true; }); await settleUnsent(one, id);
  assert.equal(d.snapshot().text, '고친 질문');
});

test('기기 보관이 열리기 전에 그려진 입력칸도 열린 뒤에는 남아 있던 글과 이어짐', async () => {
  const p = await phone();
  const room = p.start();
  const { id } = await room.login('a@example.com', PW);
  roomDraft(room, id, 5).edit({ text: '간 척' }); void roomDraft(room, id, 5).post(item(5), never);
  roomDraft(room, id, 6).edit({ text: '쓰던 글' });
  aiDraft(room, id, 'solo:claude:a').set('text', '쓰던 지시');
  await room.drafts.flush();
  const open = room.openBackend;
  // 떠 있던 화면이 여는 도중에 다시 그려짐
  room.openBackend = (n) => { for (const r of [5, 6]) roomDraft(room, id, r); aiDraft(room, id, 'solo:claude:a'); assert.equal(room.drafts, null); return open(n); };
  await room.restore();
  assert.equal(roomDraft(room, id, 5).snapshot().outbox.length, 1);
  assert.equal(roomDraft(room, id, 6).snapshot().text, '쓰던 글');
  assert.equal(aiDraft(room, id, 'solo:claude:a').state.text, '쓰던 지시');
});

test('로그아웃·나간 채널에서 함께 지우고, 계정을 바꾸면 남되 다른 계정에는 안 보임', async () => {
  const p = await phone();
  const room = p.start();
  const post = async (r) => { const id = room.user.id; roomDraft(room, id, r).edit({ text: `글 ${r}` }); void roomDraft(room, id, r).post(item(r), never); await room.drafts.writing; return id; };
  const { id: a } = await room.login('a@example.com', PW);
  await post(5); await post(6);
  room.conn.emit('message', { type: 'event', event: 'room.deleted', roomId: 5, data: {} });
  await room.drafts.writing;
  assert.deepEqual(p.rows().map((r) => r.k), ['unsent:6/0']);
  assert.deepEqual(roomDraft(room, a, 5).snapshot().outbox.length, 0);
  await room.park();
  const { id: b } = await room.login('b@example.com', PW);
  assert.equal(roomDraft(room, b, 6).snapshot().outbox.length, 0);
  await room.switchTo((await room.accounts()).find((x) => x.userId === a).key);
  assert.equal(roomDraft(room, a, 6).snapshot().outbox[0].text, '글 6');
  await room.logout();
  assert.deepEqual(p.rows(), []);
});

// 두 계정에 쓰던 글과 보내지 못한 글을 하나씩 두고, a 는 세워 두고 b 를 쓰는 중
async function twoAccounts() {
  const p = await phone();
  const room = p.start();
  const fill = async (email) => {
    const { id } = await room.login(email, PW);
    roomDraft(room, id, 5).edit({ text: '보낸 글' }); void roomDraft(room, id, 5).post(item(5), never);
    roomDraft(room, id, 6).edit({ text: '쓰던 글' });
    await room.drafts.flush();
    return id;
  };
  const a = await fill('a@example.com');
  await room.park();
  const b = await fill('b@example.com');
  const of = (id) => p.rows().filter((r) => r.db.includes(`-${id}@`)).map((r) => r.k).sort();
  assert.deepEqual([of(a), of(b)], [['chat:6/0', 'unsent:5/0'], ['chat:6/0', 'unsent:5/0']]);
  return { ...p, room, a, b, of, aKey: (await room.accounts()).find((x) => x.userId === a).key };
}

test('두 자리에 남은 계정을 로그아웃하거나 원격으로 로그아웃하면 쓰던 글과 보내지 못한 글도 함께 지우고(만료면 남김), 다른 계정의 것은 둠', async () => {
  for (const end of ['logout', 'device_removed', 'expired']) {
    const { room, server, backends, secure, a, b, of, aKey } = await twoAccounts();
    // 계정을 바꾸다 실패한 순간 끊겨, b 의 로그인이 지금 자리와 세워 둔 자리 두 곳에 남음
    const open = room.openBackend;
    room.openBackend = (n) => { if (!n.startsWith(`ohabout-chats-${a}@`)) return backends.open(n); server.down = true; throw new Error('보관소를 열지 못함'); };
    await assert.rejects(room.switchTo(aKey), /보관소를 열지 못함/);
    room.openBackend = open; server.down = false;
    assert.equal((await room.restore()).status, 'ok');
    assert.ok(JSON.parse(secure.map.get('parked')).some((x) => x.userId === b), '두 자리에 남은 때');
    assert.deepEqual([roomDraft(room, b, 6).snapshot().text, roomDraft(room, b, 5).snapshot().outbox.length], ['쓰던 글', 1], '바꾸지 못했으면 그대로');
    await (end === 'logout' ? room.logout() : room.expire(end));
    const both = ['chat:6/0', 'unsent:5/0'];
    assert.deepEqual([of(a), of(b)], [both, end === 'expired' ? both : []], end);
    assert.deepEqual((await room.accounts()).filter((x) => !x.ended).map((x) => x.userId), [a], '비밀번호 없이 다시 들어갈 자리는 남지 않음');
    assert.equal((await room.switchTo(aKey)).status, 'ok');
    assert.deepEqual([roomDraft(room, a, 6).snapshot().text, roomDraft(room, a, 5).snapshot().outbox[0].text], ['쓰던 글', '보낸 글']);
  }
});

test('세워 둔 계정으로 다시 로그인한 뒤 로그아웃하거나, 세워 둔 계정이 원격으로 로그아웃됐거나, 목록에서 빼면 그 계정의 글을 지움', async () => {
  const one = await twoAccounts();
  await one.room.park();
  await one.room.login('a@example.com', PW);
  roomDraft(one.room, one.a, 7).edit({ text: '다시 로그인해 쓴 글' });
  await one.room.drafts.flush();
  await one.room.logout();
  assert.deepEqual([one.of(one.a), one.of(one.b).length], [[], 2], '다시 로그인한 뒤 로그아웃');

  const two = await twoAccounts();
  const [aToken] = two.server.sessions.keys();
  two.server.sessions.delete(aToken); two.server.ended.set(aToken, 'device_removed');
  assert.equal((await two.room.switchTo(two.aKey)).status, 'expired');
  assert.deepEqual([two.of(two.a), two.of(two.b).length], [[], 2], '세워 둔 동안 원격 로그아웃');

  const three = await twoAccounts();
  await three.room.forgetParked(three.aKey);
  assert.deepEqual([three.of(three.a), three.of(three.b).length], [[], 2], '목록에서 뺌');
});

// 잠근 보관 하나를 껐다 켜며 쓰는 에이전트 대화. say: Mac 기록이 바뀜(loaded: 기록을 읽었는지)
const aiRoom = async (db) => {
  const store = new DraftStore({ backend: { entries: async () => [...db], set: async (k, v) => { db.set(k, v); }, delete: async (k) => { db.delete(k); } }, key: new Uint8Array(32), userId: 1 });
  await store.open();
  return { epoch: 1, drafts: store };
};
const follow = (d) => { const feed = { loaded: false, subscribe: (fn) => { feed.say = (entries, loaded = feed.loaded) => { feed.loaded = loaded; if (loaded) feed.read = { at: Date.now() }; fn({ entries }); }; return () => {}; } }; d.follow(feed); return feed; };
const mine = (text, at = Date.now(), o = {}) => ({ id: `mac-${text}-${at}`, type: 'me', text, at: new Date(at).toISOString(), ...o });
const lost = (tag, text, o = {}) => ({ id: `local-${tag}`, type: 'me', local: true, failed: '끊김', failedCode: 'offline', tag, text, at: new Date().toISOString(), ...o });
const shape = (d) => d.failed.map((e) => [e.text, !!e.lost]);
// 입력칸이 하는 차례(AiParts.jsx submit → run): 적어 두고 칸을 비운 뒤 보내요
const ask = (d, text, o = {}) => { const tag = d.asking({ body: text, typed: text, ...o }); d.set('text', ''); return tag; };

test('에이전트 지시: 답을 받지 못했으면 말풍선 줄로 한 번만 돌아오고 입력칸에는 쓰던 글만 있으며, Mac 이 이미 받았으면 뺌', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const d = aiDraft(one, id, 'solo:claude:a');
  d.answered(ask(d, '받은 지시'));
  await one.drafts.writing;
  assert.deepEqual(p.rows(), [], '받았으면 남기지 않음');
  ask(d, '첫 지시', { list: [{ name: 'a.txt' }] });
  ask(d, '• 둘째 지시', { body: '- 둘째 지시' });
  d.set('text', '쓰던 말');
  await one.drafts.flush();
  assert.ok(p.rows().every((r) => !/지시|쓰던/.test(r.text)), '잠긴 채로만');

  const two = p.start();
  await two.restore();
  const back = aiDraft(two, id, 'solo:claude:a');
  assert.equal(back.state.text, '쓰던 말', '입력칸은 쓰던 글 그대로');
  assert.deepEqual(shape(back), [['첫 지시', true], ['- 둘째 지시', false]], '파일이 남지 않은 줄(옛 판)은 표시만 해 둠');
  assert.ok(back.failed.every((e) => e.back && e.failed && e.local && e.tag), 'Mac 기록과 견줄 때까지 다시 보내지 못함');
  assert.deepEqual([...back.attach.links.values()].map((c) => [c.body, c.typed, c.list, c.img]), [['첫 지시', '첫 지시', [], null], ['- 둘째 지시', '• 둘째 지시', [], null]], '↻ 가 보낼 것');
  // Mac 기록에 이미 있으면 그 줄만 뺌
  const feed = follow(back);
  feed.say([mine('첫 지시', Date.now() - 3600e3, { files: [{ name: 'a.txt' }] }), mine('첫 지시')], false);
  assert.deepEqual(shape(back).length, 2, '예전에 보낸 같은 말이나 파일 없이 보낸 같은 말은 아님');
  assert.ok(back.failed.every((e) => e.back), '기록을 아직 읽지 못함');
  feed.say([mine('첫 지시', Date.now(), { files: [{ name: 'a.txt' }] })], true);
  assert.deepEqual([shape(back), back.failed[0].back, back.attach.links.size], [[['- 둘째 지시', false]], true, 1], '옛 Mac: 기록에 없어도 줄에 서 있을 수 있음');
  assert.deepEqual([back.handOver(), back.failed[0].back], [[], false], '끝내 모르면 사람에게');
  feed.say([mine('- 둘째 지시')]); // 더 불러온 지난 기록·늦게 온 줄
  assert.deepEqual([shape(back), back.state.text], [[], '쓰던 말']);
  await two.drafts.flush();
  const three = p.start();
  await three.restore();
  const last = aiDraft(three, id, 'solo:claude:a');
  assert.deepEqual([shape(last), last.state.text], [[], '쓰던 말'], '다시 돌아오지 않음');
});

test('파일이 남지 않은 줄(옛 판): 가지 않았거나 끝내 알 수 없으면 글만 입력칸에 조용히 돌려놓고(쓰던 글이 있으면 그 뒤에) 줄을 없앰', async () => {
  const db = new Map();
  const first = await aiRoom(db);
  ask(aiDraft(first, 1, 'solo:x'), '• 이 파일도 봐 줘', { body: '- 이 파일도 봐 줘', list: [{ name: 'a.txt' }] });
  await first.drafts.flush();
  const room = await aiRoom(db);
  const d = aiDraft(room, 1, 'solo:x');
  assert.deepEqual(d.failed.map((e) => [e.text, e.back]), [['- 이 파일도 봐 줘', true]]);
  d.set('text', '쓰던 말');
  follow(d).say([], true); assert.equal(d.failed.length, 1);
  d.handOver();
  assert.deepEqual([d.state.text, d.failed.length, d.attach.links.size], ['쓰던 말\n\n• 이 파일도 봐 줘', 0, 0], '쓴 그대로 옮김');
  await room.drafts.flush();
  const again = aiDraft(await aiRoom(db), 1, 'solo:x');
  assert.deepEqual([again.failed.length, again.state.text], [0, '쓰던 말\n\n• 이 파일도 봐 줘'], '한 곳에만 돌아옴');
});

test('그림 한 장만 받는 옛 Mac 도 기록에 그림을 적으므로, 답만 받지 못한 지시의 줄을 지움', async () => {
  const d = aiDraft(await aiRoom(new Map()), 1, 'solo:x');
  const feed = follow(d);
  const tag = ask(d, '이 그림 봐 줘', { img: { name: 'a.png', bytes: new Uint8Array(1) } });
  feed.say([lost(tag, '이 그림 봐 줘')]);
  assert.equal(d.failed.length, 1);
  feed.say([lost(tag, '이 그림 봐 줘'), mine('이 그림 봐 줘', Date.now(), { files: [{ name: 'a.png', image: true }] })]);
  assert.deepEqual([d.failed.length, d.bounced(tag)], [0, 'sent']);
});

test('에이전트 지시가 실패하면 줄에만 있고 입력칸은 비며, 껐다 켜도 줄로 한 번만 돌아옴. 그사이 쓴 글은 그대로', async () => {
  const after = async (act) => { // act 를 하고 앱이 꺼졌다 켜진 뒤 [줄, 입력칸]. act 가 끝난 때에도 같아야 함
    const db = new Map();
    const room = await aiRoom(db);
    const d = aiDraft(room, 1, 'solo:x');
    const feed = follow(d);
    let rows = [];
    const fail = (text, o = {}) => { const tag = o.tag || ask(d, text, o); rows = [...rows, lost(tag, text)]; feed.say(rows); assert.equal(d.bounced(tag), 'row'); d.attach.links.set(tag, { tag, body: text, typed: text, list: o.list || [], img: null }); return tag; };
    const retry = (tag, text) => { rows = rows.filter((e) => e.tag !== tag); feed.say(rows); d.dropTag(tag); return d.asking({ body: text, typed: text }); };
    act({ d, fail, retry, feed });
    const now = [d.failed.map((e) => e.text), d.state.text];
    await room.drafts.flush();
    const back = aiDraft(await aiRoom(db), 1, 'solo:x');
    return { now, back: [back.failed.map((e) => e.text), back.state.text], lost: back.failed.map((e) => !!e.lost) };
  };
  const both = async (act, want) => { const r = await after(act); assert.deepEqual([r.now, r.back], [want, want]); return r; };
  await both(({ fail }) => fail('배포해 줘'), [['배포해 줘'], '']);
  await both(({ fail, retry }) => { const t = retry(fail('배포해 줘'), '배포해 줘'); fail('배포해 줘', { tag: t }); }, [['배포해 줘'], '']);
  await both(({ d, fail }) => { fail('배포해 줘'); d.set('text', '배포해 줘요'); }, [['배포해 줘'], '배포해 줘요']);
  await both(({ d, fail }) => { const t = ask(d, '확인'); d.set('text', '확인'); fail('확인', { tag: t }); }, [['확인'], '확인'], '같은 글을 새로 써도 건드리지 않음');
  await both(({ d, fail, retry }) => { const t = retry(fail('확인'), '확인'); d.set('text', '새 글'); fail('확인', { tag: t }); d.set('files', [{ key: 'f' }]); }, [['확인'], '새 글']);
  assert.deepEqual((await both(({ fail }) => { fail('파일과', { list: [{ key: 'f1', name: 'a.pdf' }] }); fail('글만'); }, [['파일과', '글만'], ''])).lost, [true, false]);
  // ↻ 를 누른 채 답을 받기 전에 꺼짐
  const killed = await after(({ fail, retry }) => { retry(fail('배포해 줘'), '배포해 줘'); });
  assert.deepEqual([killed.now, killed.back], [[[], ''], [['배포해 줘'], '']]);
  // ✕ 로 지우면 돌아오지 않고, [되돌리기]면 줄로 돌아옴
  await both(({ d, fail }) => { fail('배포해 줘'); d.drop(d.failed[0].id); }, [[], '']);
  await both(({ d, fail }) => { fail('배포해 줘'); const id = d.failed[0].id; const undo = d.saved(id); d.drop(id); d.set('text', '다른 글'); undo(); }, [['배포해 줘'], '다른 글']);
});

test('에이전트 지시: 말풍선 줄이 없으면 빈 입력칸에 되돌리고, 그사이 쓴 글이 있으면 건드리지 않고 줄로 둠. Mac 이 받은 글이면 어디에도 되돌리지 않음', async () => {
  const db = new Map();
  const room = await aiRoom(db);
  const d = aiDraft(room, 1, 'solo:x');
  assert.equal(d.bounced(ask(d, '• 배포해 줘', { body: '- 배포해 줘' })), 'composer');
  assert.deepEqual([d.state.text, d.failed.length], ['• 배포해 줘', 0], '쓴 그대로');
  await room.drafts.flush();
  assert.deepEqual([aiDraft(await aiRoom(db), 1, 'solo:x').state.text, aiDraft(await aiRoom(db), 1, 'solo:x').failed.length], ['• 배포해 줘', 0], '한 번만');
  const tag = ask(d, '배포해 줘'); d.set('text', '새 글');
  assert.equal(d.bounced(tag, { failed: '너무 길어요', failedCode: 'too_long' }), 'row');
  assert.deepEqual([d.state.text, d.failed.map((e) => [e.text, e.failed, e.failedCode, e.tag, !!e.back])], ['새 글', [['배포해 줘', '너무 길어요', 'too_long', tag, false]]]);
  d.drop(d.failed[0].id); d.set('text', '');
  const feed = follow(d);
  const went = ask(d, '간 지시');
  feed.say([mine('간 지시')], true); // 보내는 중이던 줄이 Mac 기록의 줄로 바뀐 뒤 답만 끊김
  assert.equal(d.bounced(went), 'sent');
  const long = ask(d, '가'.repeat(30));
  feed.say([mine('가'.repeat(20), Date.now(), { cut: true })]);
  assert.equal(d.bounced(long), 'sent', '길어서 앞부분만 온 기록');
  await room.drafts.flush();
  assert.deepEqual([d.state.text, d.failed.length, db.size], ['', 0, 0]);
  // 로그아웃·지운 작업: 늦게 실패해도 아무것도 되돌리지 않음
  const late = ask(d, '늦은 지시'); d.dispose();
  assert.deepEqual([d.bounced(late), d.state.text, d.failed.length], ['sent', '', 0]);
});

test('50개를 넘으면 쓰던 글부터 지우고, 보내기를 누른 글은 오래됐어도 남김', async () => {
  const db = new Map(); let now = 1e12;
  const make = () => new DraftStore({ backend: { entries: async () => [...db], set: async (k, v) => { db.set(k, v); }, delete: async (k) => { db.delete(k); } }, key: new Uint8Array(32), userId: 1, now: () => now });
  const store = make();
  const put = (scope, value) => { now += 1; store.attach(scope, { read: () => value, clear: () => {} }); store.touch(scope, false, true); };
  const sent = [['unsent:1/0', [{ text: '메시지' }]], ['solo:a', { text: '', asks: [{ text: '지시' }] }], ['chat:2/0', { text: '질문', cid: 'c' }]];
  for (const [scope, value] of sent) put(scope, value);
  for (let i = 0; i < DRAFT_MAX; i++) put(`chat:${i + 10}/0`, { text: '쓰던 글' });
  await store.writing;
  const left = () => [...db.keys()].map((k) => k.slice(6));
  assert.equal(db.size, DRAFT_MAX);
  for (const [scope] of sent) assert.ok(left().includes(scope), scope);
  assert.ok(!left().includes('chat:10/0') && left().includes(`chat:${DRAFT_MAX + 9}/0`), '쓰던 글은 오래된 것부터');
  const again = make(); // 껐다 켠 뒤에도 같음
  await again.open();
  now += 1; again.attach('chat:900/0', { read: () => ({ text: '새 글' }), clear: () => {} }); again.touch('chat:900/0', false, true);
  await again.writing;
  for (const [scope] of sent) assert.ok(left().includes(scope), scope);
});

test('에이전트 지시의 실패 줄을 지우거나 Mac 기록과 맞으면 더 남기지 않음', async () => {
  const db = new Map();
  const store = new DraftStore({ backend: { entries: async () => [...db], set: async (k, v) => { db.set(k, v); }, delete: async (k) => { db.delete(k); } }, key: new Uint8Array(32), userId: 1 });
  await store.open();
  const room = { epoch: 1, drafts: store };
  const d = aiDraft(room, 1, 'solo:x');
  let say; d.follow({ subscribe: (fn) => { say = fn; return () => {}; } });
  const row = (tag) => ({ id: tag, type: 'me', local: true, failed: '끊김', tag, text: tag, at: new Date().toISOString() });
  const fail = async () => { const tag = d.asking({ body: '지시', typed: '지시' }); say({ entries: [row(tag)] }); await store.writing; assert.equal(db.size, 1); return tag; };
  let tag = await fail(); d.drop(tag); await store.writing; assert.equal(db.size, 0, '줄을 지움');
  // 지운 줄을 되돌리면 줄·첨부·잠근 저장이 모두 돌아와요(D-19)
  tag = await fail(); d.attach.links.set(tag, { files: ['f'] });
  const undo = d.saved(tag); d.drop(tag); await store.writing;
  assert.deepEqual([d.failed.length, db.size, d.attach.links.has(tag)], [0, 0, false]);
  undo(); undo(); await store.writing;
  assert.deepEqual([d.failed.map((x) => x.id), db.size, d.attach.links.get(tag)], [[tag], 1, { files: ['f'] }]);
  d.drop(tag); await store.writing; assert.equal(db.size, 0);
  tag = await fail(); d.dropTag(tag); await store.writing; assert.equal(db.size, 0, '다시 보냄');
  await fail(); say({ entries: [] }); await store.writing; assert.equal(db.size, 0, 'Mac 이 받은 줄로 바뀜');
});

test('화면 연결: 칸을 비우기 전에 지시를 적어 두고, 받았으면 지우며, 연결될 때마다 간 글인지 물음', () => {
  const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
  const parts = read('AiParts.jsx');
  assert.match(parts, /const tag = note\(c\);[^\n]*\n\s*setText\(''\);\n\s*setImage\(null\);\n\s*await run\(c, tag\);/);
  assert.match(parts, /await onSend\(c\.body, [^\n]*\n\s*draft\.received\(tag\);/);
  assert.match(read('MobileApp.jsx'), /const connected = phase === 'main' && conn\.status === 'connected';\n\s*const sendable = connected \|\| \(phase === 'main' && conn\.reason === 'limited'\);\n\s*useEffect\(\(\) => \{ if \(sendable && user\?\.id\) settleUnsent\(room, user\.id, \(\) => toast\(tNow\('nav\.app\.postFailed'\), 'bad'\)\); \}, \[room, sendable, user\?\.id, toast\]\);/);
});
