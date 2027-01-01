// 쓰던 글을 앱을 완전히 껐다 켜도 남기기(D-18, bridge/draftStore.js): 잠가 두고, 계정마다 따로이며, 보내기·로그아웃·나가기·지우기에서 사라져요.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MobileRoom } from '../src/bridge/session.js';
import { keepDisk } from '../src/bridge/fileKeep.js';
import { DRAFT_KEEP_MS, DRAFT_MAX, DraftStore } from '../src/bridge/draftStore.js';
import { createRoomPlaces } from '../src/bridge/roomPlaces.js';
import { messageRequest, roomDraft } from '../src/ui/roomDraft.js';
import { leavingRoom } from '../src/ui/roomGone.js';
import { outItem } from '../../app/src/lib/outbox.js';
import { aiDraft, withFailed } from '../src/ui/aiDraft.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';
import { diskFs } from './support/diskFs.mjs';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const PW = 'correct-horse-1';
const phones = []; // 켠 앱들. 끝날 때 끊어요: 열리지 않은 소켓은 10초 뒤부터 다시 잇기를 되풀이해 시험이 끝나지 않아요
after(() => { for (const room of phones) room.conn.disconnect(); });

// 폰 하나: 기기 보관소·저장소·서버는 앱을 껐다 켜도 그대로이고, start() 가 앱을 새로 켠 것
async function phone() {
  const server = fakeServer();
  for (const email of ['a@example.com', 'b@example.com']) await server.addUser(email, PW);
  const secure = memorySecure(); const prefs = memoryPrefs(); const backends = memoryBackends(); const disk = diskFs();
  const start = () => { const room = new MobileRoom({
    secure, prefs, push: { start: async () => {}, stop: async () => {} }, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    disk: keepDisk(disk), deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: fakeSockets().FakeSocket, kdf: { N, minN: N },
  }); phones.push(room); return room; };
  const rows = () => [...backends.dbs].flatMap(([db, m]) => [...m].filter(([k]) => k.startsWith('draft:')).map(([k, v]) => ({ db, k, text: Buffer.from(v).toString('utf8') })));
  return { start, rows, secure, disk, prefs, server };
}
const settle = () => new Promise((r) => { setTimeout(r, 10); }); // 서버에 나간 까닭을 묻고 정리할 때까지
const write = async (room) => { room.background(); await room.drafts.writing; };

test('앱을 껐다 켜도 채널·스레드·에이전트 작업·작업 공간·새 작업의 글이 남고, 기기에는 잠긴 채로만 있음', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  roomDraft(one, id, 5).edit({ text: '채널에 쓰던 말', replyTo: { id: 9, authorName: '박서준', body: '물음' }, aiPicks: [{ userId: 3, name: '내 봇', start: 0, end: 3 }] });
  roomDraft(one, id, 5, 7).edit({ text: '스레드에 쓰던 말', askTo: null });
  aiDraft(one, id, 'solo:claude:a').set('text', '작업에 쓰던 말');
  aiDraft(one, id, 'room:5').set('note', { of: '1:incoming', text: '더할 지시' });
  aiDraft(one, id, 'new').set('text', '새로 맡길 말');
  await write(one);
  assert.equal(p.rows().length, 5);
  for (const r of p.rows()) assert.ok(!/쓰던|맡길|지시|박서준|물음/.test(r.text) && r.db.includes(`-${id}@`), r.k);

  const two = p.start(); // 앱을 완전히 껐다 켬
  assert.equal((await two.restore()).status, 'ok');
  const a = roomDraft(two, id, 5).snapshot();
  assert.deepEqual([a.text, a.replyTo.id, a.replyTo.authorName, a.aiPicks[0].userId, a.files], ['채널에 쓰던 말', 9, '박서준', 3, []]);
  assert.equal(roomDraft(two, id, 5, 7).snapshot().text, '스레드에 쓰던 말');
  assert.equal(aiDraft(two, id, 'solo:claude:a').state.text, '작업에 쓰던 말');
  assert.deepEqual(aiDraft(two, id, 'room:5').state.note, { of: '1:incoming', text: '더할 지시' });
  assert.equal(aiDraft(two, id, 'new').state.text, '새로 맡길 말');
  assert.equal(roomDraft(two, id, 6).snapshot().text, '', '다른 채널');

  // 보내면(비우면) 기다리지 않고 바로 지움
  await roomDraft(two, id, 5).post((x) => ({ cid: 'c', ...x }), async () => {});
  aiDraft(two, id, 'new').set('text', '');
  await two.drafts.writing;
  assert.deepEqual(p.rows().map((r) => r.k).sort(), ['draft:chat:5/7', 'draft:room:5', 'draft:solo:claude:a']);
});

test('쓰던 글의 @이름: 꺼져 있던 사이 그 사람이 이름을 바꿔도 지금 이름으로 고쳐지고, 보낼 글에 그때의 이름이 실려요', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const members = [{ userId: 2, name: '가온' }, { userId: 3, name: '가온유' }];
  roomDraft(one, id, 5).edit({ text: '@가온 @가온유 봐요' });
  roomDraft(one, id, 5).follow(members);
  assert.deepEqual(roomDraft(one, id, 5).snapshot().names, { 2: '가온', 3: '가온유' });
  await write(one);
  const two = p.start();
  await two.restore();
  const draft = roomDraft(two, id, 5), now = [{ userId: 2, name: '졸린 수달' }, members[1]];
  draft.follow(now);
  const { text, names } = draft.snapshot();
  assert.deepEqual([text, names], ['@졸린 수달 @가온유 봐요', { 2: '졸린 수달', 3: '가온유' }]);
  const seen = draft.snapshot();
  draft.follow(now);
  assert.equal(draft.snapshot(), seen, '바뀐 것이 없으면 다시 그리지 않아요');
  const body = messageRequest({ text }, { members: now, meId: 1 });
  assert.deepEqual([body.mentions, body.names], [[2, 3], names]);
  draft.edit({ text: '' });
  draft.follow(now);
  assert.equal(draft.snapshot().names, null);
});

test('로그아웃·원격 로그아웃에서 지우고(만료는 login-expiry-keep.test.mjs), 계정을 바꾸면 남겨 두었다가 돌아오면 다시 보임(다른 계정에는 안 보임)', async () => {
  const p = await phone();
  const room = p.start();
  const fill = async (email) => { const { id } = await room.login(email, PW); roomDraft(room, id, 5).edit({ text: `${email} 의 글` }); await write(room); return id; };
  const a = await fill('a@example.com');
  assert.equal(p.rows().length, 1);
  await room.logout();
  assert.equal(p.rows().length, 0, '로그아웃');
  await fill('a@example.com');
  await room.expire('device_removed');
  assert.equal(p.rows().length, 0, '원격 로그아웃');

  await fill('a@example.com');
  const old = roomDraft(room, a, 5);
  old.edit({ text: '바꾸기 직전에 고친 글' }); // 아직 저장되지 않은 글도 바꿀 때 저장
  await room.park();
  assert.deepEqual(p.rows().map((r) => r.k), ['draft:chat:5/0']);
  assert.ok(!/바꾸기|고친/.test(p.rows()[0].text), '잠긴 채로');
  assert.equal(room.drafts, null);
  const { id: b } = await room.login('b@example.com', PW);
  assert.equal(roomDraft(room, b, 5).snapshot().text, '', '다른 계정');
  old.edit({ text: '닫힌 화면이 늦게 고친 글' });
  await write(room);
  assert.equal(p.rows().length, 1, '앞 계정의 글이 새 계정에 저장되지 않음');
  roomDraft(room, b, 5).edit({ text: 'b 의 글' });

  const key = (await room.accounts()).find((x) => x.userId === a).key;
  assert.equal((await room.switchTo(key)).status, 'ok');
  assert.equal(roomDraft(room, a, 5).snapshot().text, '바꾸기 직전에 고친 글', '돌아오면 다시 보임');
  assert.equal(p.rows().length, 2);

  // 세워 둔 계정을 빼면(로그아웃) 그 계정의 글만 함께 지움
  await room.forgetParked((await room.accounts()).find((x) => x.userId === b).key);
  assert.deepEqual(p.rows().map((r) => r.db.includes(`-${a}@`)), [true]);
  await room.logout();
  assert.equal(p.rows().length, 0);
});

test('나갔거나 내보내진 채널과 다이렉트 메시지·나간 다이렉트 메시지·지워진 채널·지운 작업의 글은 입력칸과 기기에서 모두 지움', async () => {
  const p = await phone();
  const room = p.start();
  const { id } = await room.login('a@example.com', PW);
  const setup = async () => {
    for (const r of [5, 6, 7, 8, 9, 10]) { roomDraft(room, id, r).edit({ text: `글 ${r}` }); roomDraft(room, id, r, 1).edit({ text: `댓글 ${r}` }); }
    aiDraft(room, id, 'room:5').set('text', '작업 공간'); aiDraft(room, id, 'solo:claude:a').set('text', '작업');
    await write(room);
  };
  await setup();
  const say = (m) => room.conn.emit('message', m);
  say({ type: 'event', event: 'member.changed', roomId: 5, data: { left: id } });
  say({ type: 'event', event: 'member.changed', roomId: 6, data: { left: id + 100 } }); // 다른 사람이 나감
  say({ type: 'event', event: 'room.deleted', roomId: 7, data: {} });
  say({ type: 'room.cleared', roomId: 10, fromId: 40 }); // 다이렉트 메시지에서 나감(다른 기기에서 나갔을 때도 이 알림)
  say({ type: 'event', event: 'member.changed', roomId: 8, data: { left: id, removed: true } }); // 내보내짐
  say({ type: 'room.cleared', roomId: 9, fromId: 3 }); // 다이렉트 메시지를 나감
  room.remote.request = async () => ({ ok: 0, total: 1, action: 'delete' });
  await room.remote.solo.manage('delete', 'claude:a'); // 건너뜀
  await room.drafts.writing;
  assert.deepEqual(p.rows().map((r) => r.k).sort(), ['draft:chat:6/0', 'draft:chat:6/1', 'draft:solo:claude:a']);
  assert.equal(roomDraft(room, id, 5).snapshot().text, '', '입력칸도 비움');
  assert.equal(aiDraft(room, id, 'room:5').state.text, '');
  room.remote.request = async () => ({ ok: 1, total: 1, action: 'delete' });
  await room.remote.solo.manage('archive', 'claude:a');
  assert.equal(aiDraft(room, id, 'solo:claude:a').state.text, '작업', '보관은 지우지 않음');
  await room.remote.solo.manage('delete', 'claude:a');
  await room.drafts.writing;
  assert.deepEqual(p.rows().map((r) => r.k).sort(), ['draft:chat:6/0', 'draft:chat:6/1']);

  // 앱이 꺼져 있는 동안 나간 채널: 방 목록을 받으면 지우되, 이번에 쓴 글은 둠
  const next = p.start();
  await next.restore();
  next.vault.emit('changed');
  await next.drafts.writing;
  assert.equal(p.rows().length, 2, '방 목록을 받기 전에는 지우지 않음');
  roomDraft(next, id, 9).edit({ text: '막 만든 채널' });
  next.vault.rooms.set(1, { version: 1, stale: false });
  next.vault.emit('changed');
  await next.drafts.writing;
  assert.equal(p.rows().length, 2, '목록 없이 방금 만든 방만 알 때도 지우지 않음');
  next.vault.rooms.set(1, { spaceId: 1, joined: true });
  next.vault.emit('changed');
  await settle(); await write(next);
  assert.deepEqual(p.rows().map((r) => r.k), ['draft:chat:9/0']);
});

test('나가기: 시작할 때 있던 글만 지우고, 답을 기다리는 사이 새로 쓴 글과 못 나갔을 때의 글은 남김', async () => {
  const p = await phone();
  const room = p.start();
  const { id } = await room.login('a@example.com', PW);
  const text = (r, th) => roomDraft(room, id, r, th).snapshot().text;
  const unsent = (r, th) => roomDraft(room, id, r, th).snapshot().outbox.map((x) => x.text);
  const fail = async (r, th, body) => { const d = roomDraft(room, id, r, th); d.edit({ text: body }); await d.post((f, cid) => outItem({ roomId: r, threadId: th || null, body: { kind: 'chat', body: f.text, clientId: cid }, text: f.text, me: { id, name: '나' }, cid }), async () => { throw Object.assign(new Error('x'), { code: 'forbidden' }); }); };
  let reply;
  const leave = (r) => leavingRoom(r, () => new Promise((ok, no) => { reply = (e) => (e ? no(e) : ok()); }), room.drafts);
  // 서버 알림이 먼저 오고, 다시 열어 똑같은 말까지 새로 쓴 뒤에 나가기의 답이 옴
  roomDraft(room, id, 5).edit({ text: '네' }); await fail(5, 9, '옛 답글');
  let going = leave(5);
  room.conn.emit('message', { type: 'room.cleared', roomId: 5, fromId: 40 });
  assert.deepEqual([text(5), unsent(5, 9)], ['', []]);
  roomDraft(room, id, 5).edit({ text: '네' }); await fail(5, 50, '새 답글');
  reply(); await going;
  assert.deepEqual([text(5), unsent(5, 50)], ['네', ['새 답글']]);
  // 알림이 오지 않아도 있던 글은 지우고, 기다리는 사이 새로 쓰거나 고친 자리는 둠
  roomDraft(room, id, 6).edit({ text: '쓰던 글' }); roomDraft(room, id, 6, 3).edit({ text: '그대로' }); await fail(6, 9, '못 보낸 답글'); await fail(6, 10, '하나'); roomDraft(room, id, 7).edit({ text: '다른 방' });
  going = leave('6');
  roomDraft(room, id, 6).edit({ text: '고쳐 쓴 글' }); await fail(6, 10, '둘');
  reply(); await going;
  assert.deepEqual([text(6), text(6, 3), unsent(6, 9), unsent(6, 10), text(7)], ['고쳐 쓴 글', '', [], ['하나', '둘'], '다른 방']);
  // 기다리는 사이 붙인 파일은 아직 기기에 남기는 중이어도(kept 가 아님) 새로 쓴 것
  roomDraft(room, id, 8).edit({ text: '글' }); going = leave(8);
  roomDraft(room, id, 8).edit({ files: [{ key: 'f1', name: 'a.png', size: 1, blob: null }] });
  reply(); await going;
  assert.deepEqual([text(8), roomDraft(room, id, 8).snapshot().files.map((f) => f.key)], ['글', ['f1']]);
  roomDraft(room, id, 8).edit({ text: '', files: [] });
  // 채널의 에이전트 입력칸도 같음(한 장 자리와 여러 파일)
  const ai = aiDraft(room, id, 'room:8');
  for (const [name, value] of [['files', [{ key: 'f2', name: 'b.txt', size: 1 }]], ['image', { key: 'f3', name: 'c.jpg', size: 1, one: true }]]) {
    ai.set('text', '맡길 글'); going = leave(8); ai.set(name, value);
    reply(); await going;
    assert.deepEqual([ai.state.text, [ai.state[name]].flat().map((f) => f?.key)], ['맡길 글', [[value].flat()[0].key]], name);
    ai.set(name, name === 'files' ? [] : null);
  }
  ai.set('text', '맡길 글'); going = leave(8); reply(); await going;
  assert.equal(ai.state.text, '', '그사이 붙인 것이 없으면 함께 지움');
  // 못 나감
  going = leave(7); reply(new Error('끊김')); await assert.rejects(going);
  assert.equal(text(7), '다른 방');
  await write(room);
  assert.deepEqual(p.rows().map((r) => r.k).sort(), ['draft:chat:5/0', 'draft:chat:6/0', 'draft:chat:7/0', 'draft:unsent:5/50', 'draft:unsent:6/10']);
});

test('끊긴 사이 다른 기기에서 나간 대화: 방 목록의 시작점(fromId)까지의 스레드에 남은 글만 지움', async () => {
  const p = await phone();
  const room = p.start();
  const { id } = await room.login('a@example.com', PW);
  for (const [r, th] of [[5, 0], [5, 40], [5, 41], [6, 40], [7, 40]]) roomDraft(room, id, r, th || null).edit({ text: `글 ${r}/${th}` });
  await write(room);
  room.drafts.dropCleared([{ id: 5, fromId: 40 }, { id: 6, fromId: 0 }, { id: 7 }]); // 7: fromId 를 주지 않는 옛 서버
  await room.drafts.writing;
  assert.deepEqual(p.rows().map((r) => r.k).sort(), ['draft:chat:5/0', 'draft:chat:5/41', 'draft:chat:6/40', 'draft:chat:7/40']);
  assert.equal(roomDraft(room, id, 5, 40).snapshot().text, '');
  assert.match(read('ui/MobileApp.jsx'), /room\.drafts\?\.dropCleared\(rooms\); \}, \[room, rooms\]\)/);
});

test('워크스페이스에서 빠지거나 워크스페이스가 지워짐: 쓰던 글과 보내지 못한 글을 남김. 껐다 켜거나 채널에 아직 초대받지 못했어도 남고, 돌아온 뒤 채널에서 나가면 지움', async () => {
  const p = await phone();
  const room = p.start();
  const { id } = await room.login('a@example.com', PW);
  const list = (s, spaces, rooms) => { // 서버에서 새로 받은 목록
    s.vault.spaces.clear(); for (const x of spaces) s.vault.spaces.set(x, {});
    s.vault.rooms.clear(); for (const [r, spaceId] of rooms) s.vault.rooms.set(r, { spaceId, joined: true });
    s.vault.emit('changed');
  };
  const failed = (r) => ({ cid: `c-${r}`, roomId: r, threadId: null, createdAt: 1, tries: 1, text: '못 보냄', body: { kind: 'chat', body: '못 보냄' }, state: 'failed', files: [] });
  list(room, [1, 3, 4], [[5, 1], [6, 3], [7, 3], [8, 4], [9, 3]]);
  for (const r of [5, 6, 7, 8, 9]) roomDraft(room, id, r).edit({ text: `글 ${r}` });
  roomDraft(room, id, 6).setOutbox([failed(6)]);
  const say = (m) => room.conn.emit('message', m);
  const kept = async (s) => { await settle(); await write(s); return p.rows().map((r) => r.k.replace('draft:', '')).sort(); };
  const all = ['chat:5/0', 'chat:6/0', 'chat:7/0', 'chat:8/0', 'chat:9/0', 'unsent:6/0'];
  // 3 에서 빠짐: 6·7 은 서버가 space 를 붙임. 9 는 회사 전용이 되며 다른 워크스페이스로 옮겨진 다이렉트 메시지
  for (const r of [6, 7]) say({ type: 'event', event: 'member.changed', roomId: r, data: { left: id, space: true } });
  say({ type: 'spaces.changed', removed: true, spaceId: 3 });
  list(room, [1, 4], [[5, 1], [8, 4], [9, 1]]);
  assert.deepEqual(await kept(room), all);
  // 4 는 지워짐(채널마다 알리지 않음)
  say({ type: 'spaces.changed', removed: true, spaceId: 4 });
  list(room, [1], [[5, 1], [9, 1]]);
  assert.deepEqual([await kept(room), roomDraft(room, id, 8).snapshot().text], [all, '글 8']);
  // 껐다 켬. 그사이 5 에서는 나갔음. 3 에는 다시 들어왔지만 채널에는 아직 초대받지 못함
  const next = p.start();
  await next.restore();
  list(next, [1, 3], [[9, 1]]);
  assert.deepEqual(await kept(next), all.slice(1));
  list(next, [1, 3], [[6, 3], [9, 1]]);
  const back = roomDraft(next, id, 6).snapshot();
  assert.deepEqual([back.text, back.outbox.map((x) => [x.state, x.text])], ['글 6', [['failed', '못 보냄']]], '돌아온 채널');
  // 돌아온 뒤 꺼져 있는 동안 나감
  const last = p.start();
  await last.restore();
  list(last, [1, 3], [[9, 1]]);
  assert.deepEqual(await kept(last), ['chat:7/0', 'chat:8/0', 'chat:9/0']);
  const key = `roomPlaces:${last.serverUrl}#${id}`;
  assert.match(p.prefs.get(key), /"7":-/);
  await last.logout();
  assert.equal(p.prefs.get(key), null, '로그아웃하면 기억도 지움');
});

test('나간 까닭을 알려 주는 서버: 스스로 나갔거나 내보내졌거나 지워진 채널의 글만 지우고, 묻지 못했거나 그사이 계정이 바뀌면 그대로 둠', async () => {
  const p = await phone();
  const { server } = p;
  const room = p.start();
  const { id } = await room.login('a@example.com', PW);
  for (const r of [5, 6, 7, 8]) roomDraft(room, id, r).edit({ text: `글 ${r}` });
  await write(room);
  const asked = () => server.calls.filter((c) => c.path === '/api/me/left-rooms').length;
  const open = async () => { const s = p.start(); await s.restore(); return s; };
  const list = async (s, rooms) => { // 서버에서 새로 받은 목록. 워크스페이스 1 에는 그대로 있음
    s.vault.spaces.clear(); s.vault.spaces.set(1, {});
    s.vault.rooms.clear(); for (const r of rooms) s.vault.rooms.set(r, { spaceId: 1, joined: true });
    s.vault.emit('changed');
    await settle(); await s.drafts?.writing;
  };
  const kept = () => p.rows().map((r) => Number(/chat:(\d+)/.exec(r.k)[1])).sort();

  // 묻지 못함: 지우지 않고, 다음 목록에서 다시 물음
  server.leftRooms = async () => { throw new TypeError('fetch failed'); };
  let s = await open();
  await list(s, [5, 6, 7, 8]);
  assert.equal(asked(), 0, '빠진 채널이 없으면 묻지 않음');
  await list(s, [5]);
  assert.deepEqual([kept(), asked() > 0], [[5, 6, 7, 8], true]);
  // 6·7 은 나갔거나 지워짐. 8 은 까닭을 모름(되살릴 수 있음). 5 는 목록에 있어 그대로
  server.leftRooms = async () => [{ roomId: 6, why: 'left', at: 1 }, { roomId: 7, why: 'deleted', at: 1 }, { roomId: 5, why: 'removed', at: 1 }];
  await list(s, [5]);
  assert.deepEqual(kept(), [5, 8]);
  await list(s, [5]);
  const before = asked();
  await list(s, [5]);
  await list(s, [5]);
  assert.equal(asked(), before, '같은 채널은 연결마다 한 번만 물음');
  s.conn.emit('status', 'connected');
  await list(s, [5]);
  assert.deepEqual([kept(), asked()], [[5, 8], before + 1], '다시 연결되면 다시 물음');

  // 답을 기다리는 사이 다른 계정으로 바뀜
  const answer = Promise.withResolvers();
  server.leftRooms = () => answer.promise;
  s = await open();
  await list(s, [5]);
  const b = await s.login('b@example.com', PW);
  roomDraft(s, b.id, 8).edit({ text: '다른 계정의 글' });
  await write(s);
  answer.resolve([{ roomId: 8, why: 'left', at: 1 }]);
  await settle(); await s.drafts.writing;
  assert.equal(roomDraft(s, b.id, 8).snapshot().text, '다른 계정의 글');
});

test('함께 사라진 방의 기억: 워크스페이스에 그대로 있는데 없어진 방은 아니고, 쓰던 글의 기한이 지나면 잊음', () => {
  let text = ''; let now = 1e12; let writes = 0;
  const places = createRoomPlaces({ read: () => text, write: (x) => { text = x; writes += 1; }, now: () => now });
  const rooms = (list) => new Map(list.map(([id, spaceId]) => [id, { spaceId }]));
  places.seen(rooms([[5, 1], [6, 3], [7, 3]]), new Map([[1, {}], [3, {}]]));
  places.seen(rooms([[5, 1], [6, 3], [7, 3]]), new Map([[1, {}], [3, {}]]));
  assert.equal(writes, 1, '바뀐 것이 없으면 다시 적지 않음');
  places.seen(rooms([[6, 3]]), new Map([[3, {}]]));
  assert.deepEqual([...places.away()], [5]);
  places.seen(rooms([]), new Map([[1, {}], [3, {}]]));
  assert.deepEqual([...places.away()], [5], '6 은 채널에서만 빠짐');
  now += DRAFT_KEEP_MS + 1;
  places.seen(rooms([]), new Map([[1, {}]]));
  assert.deepEqual([[...places.away()], text], [[], '{}']);
  text = '상한 것'; assert.equal(places.away().size, 0);
});

// 저장소만: 시계와 쓰기 횟수를 셈
async function store({ now = () => 1e12, key = new Uint8Array(32).fill(7), userId = 1, db = new Map() } = {}) {
  const log = [];
  const backend = { entries: async () => [...db], set: async (k, v) => { log.push(`+${k}`); db.set(k, v); }, delete: async (k) => { log.push(`-${k}`); db.delete(k); } };
  const s = new DraftStore({ backend, key, userId, now });
  await s.open(); await s.writing;
  return { s, db, log };
}
const box = (text) => ({ text, read() { return this.text ? { text: this.text } : null; }, clear() { this.text = ''; } });

test('껐다 켠 뒤에도 서비스 봇 [지금 하기]의 번호만 남은 자리는 이 폰에만 있는 글로 세지 않음', async () => {
  const one = await store();
  one.s.attach('svc:1', { read: () => ({ text: '', note: { now: { askId: 'n1', at: 1, after: 0 } } }), clear() {} });
  one.s.touch('svc:1', false, true);
  await one.s.writing;
  const two = await store({ db: one.db });
  assert.deepEqual([one.db.size, two.s.any], [1, false]);
  two.s.attach('solo:claude:a', box('쓰던 글'));
  two.s.touch('solo:claude:a', false, true);
  assert.equal(two.s.any, true);
});

test('글쇠마다 쓰지 않고 멈췄을 때 한 번만 씀(글쇠 하나는 표시만)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { s, log } = await store();
  const b = box('');
  let reads = 0;
  s.attach('chat:1/0', { read: () => { reads += 1; return b.read(); }, clear() {} });
  for (let i = 0; i < 200; i++) { b.text += '가'; s.touch('chat:1/0', false); t.mock.timers.tick(100); }
  await s.writing;
  assert.deepEqual([log.length, reads], [0, 0], '쓰는 동안에는 잠그지도 쓰지도 않음');
  t.mock.timers.tick(800);
  await s.writing;
  assert.deepEqual([log, reads], [['+draft:chat:1/0'], 1]);
  b.text = ''; s.touch('chat:1/0', true);
  await s.writing;
  assert.deepEqual(log, ['+draft:chat:1/0', '-draft:chat:1/0'], '비우면 바로');
});

test('오래된 글과 넘치는 글은 지우고, 다른 열쇠·계정·자리의 줄은 열리지 않으며 지우지 않고 옆에 둠', async () => {
  let clock = 1e12;
  const now = () => clock;
  const { s, db } = await store({ now });
  for (let i = 0; i < DRAFT_MAX + 3; i++) { clock += 1; s.attach(`chat:${i + 1}/0`, box(`글 ${i}`)); s.touch(`chat:${i + 1}/0`, false); s.flush(); }
  await s.writing;
  assert.equal(db.size, DRAFT_MAX);
  assert.ok(!db.has('draft:chat:1/0') && db.has(`draft:chat:${DRAFT_MAX + 3}/0`), '오래된 것부터');
  const sealed = db.get('draft:chat:10/0');
  const again = async (o, rows) => { const x = await store({ now, db: new Map(rows), ...o }); await x.s.writing; return [x.s.attach('chat:10/0', box(''))?.text ?? null, [...x.db.keys()].map((k) => k.replace(/:\d+:/, ':')).join()]; };
  assert.deepEqual(await again({}, [['draft:chat:10/0', sealed], ['trust', sealed]]), ['글 9', 'draft:chat:10/0,trust'], '열쇠 기억 줄은 건드리지 않음');
  assert.deepEqual(await again({ key: new Uint8Array(32).fill(8) }, [['draft:chat:10/0', sealed]]), [null, 'draft-broken:chat:10/0']);
  assert.deepEqual(await again({ userId: 2 }, [['draft:chat:10/0', sealed]]), [null, 'draft-broken:chat:10/0']);
  assert.deepEqual(await again({}, [['draft:chat:10/0', db.get('draft:chat:11/0')]]), [null, 'draft-broken:chat:10/0'], '자리를 바꿔 끼운 줄');
  clock += DRAFT_KEEP_MS;
  assert.deepEqual(await again({}, [['draft:chat:10/0', sealed]]), [null, ''], '오래된 줄');
  const aside = (n) => [`draft-broken:${clock - n}:chat:${n}/0`, new Uint8Array(3)];
  assert.equal((await again({}, Array.from({ length: DRAFT_MAX + 5 }, (_, i) => aside(i + 1))))[1].split(',').length, DRAFT_MAX, '옆에 둔 것도 넘치면 오래된 것부터');
  assert.equal((await again({}, [['draft-broken:0:chat:1/0', new Uint8Array(3)], ['draft-broken:x', new Uint8Array(3)]]))[1], '', '오래됐거나 이름이 이상한 것');
});

test('저장소를 읽거나 쓰지 못해도 로그인과 입력은 그대로', async () => {
  const s = new DraftStore({ backend: { entries: async () => { throw new Error('x'); }, set: async () => { throw new Error('x'); }, delete: async () => { throw new Error('x'); } }, key: new Uint8Array(32), userId: 1 });
  await s.open();
  s.attach('new', box('글')); s.touch('new', false);
  await s.flush();
  s.touch('new', true);
  await s.stop();
});

test('새 작업 시트: 글과 붙인 파일을 보관에 두어 닫았다 열어도 남고, 보낸 뒤에만 비움', () => {
  const home = read('ui/HomeAi.jsx');
  const box = home.slice(home.indexOf('function StartBox('));
  assert.match(home, /<StartBox [^>]*?key=\{started\.current\.sid\} ask=\{startAsk\} sid=\{started\.current\.sid\} room=\{room\}/);
  assert.match(box, /const draft = aiDraft\(room, room\.user\?\.id, 'new'\);/);
  assert.match(box, /useAiImage\(\(why\) => \{[^\n]*\}, draft\);/);
  assert.match(box, /useAiFiles\(fileRoom\(fileLimits, !!image\) \|\| [^\n]*\}, draft\);/);
  assert.doesNotMatch(box, /filesClearedMac/);
  const begin = box.slice(box.indexOf('const begin = () => {'), box.indexOf('const firstAvailable'));
  assert.doesNotMatch(begin, /setText|setImage|attach\.clear/, '열 때 비우지 않음');
  assert.match(box, /<AutoTextarea ref=\{setField\} data-scratch /, '닫아도 남으니 "버릴까요?"를 묻지 않음');
  // 옮긴 직후 비움(보낸 글이 기기에 남지 않게)
  assert.match(box, /await startTask\(\{\n\s+room, remote, sid, from: draft, ai: kind, cwd, files: attached,/);
  assert.match(box, /await startTask\([\s\S]{0,1700}if \(draft\.snapshot\(\)\.text === text\) \{ setText\(''\); setImage\(null\); attach\.clear\(\); if \(sent\) draft\.forget\(items\); draft\.set\('start', null\); \}\n[^\n]*\n\s+if \(here\) onStarted\(/);
});

test('글 없이 파일만 보내던 중에 앱이 꺼지면: 옛 Mac 의 기록에 같은 파일이 있을 때만 지움', async () => {
  const p = await phone();
  const one = p.start();
  const { id } = await one.login('a@example.com', PW);
  const f = { key: 'f1', name: 'a.png', mime: 'image/png', size: 3, image: true, blob: new File(['abc'], 'a.png', { type: 'image/png' }) };
  const w = aiDraft(one, id, 'solo:claude:a');
  w.asking({ body: '', typed: '', list: [f] }); await w.ready([f]);
  await write(one);
  const two = p.start();
  await two.restore();
  const d = aiDraft(two, id, 'solo:claude:a');
  assert.deepEqual([d.state.text, d.state.files, d.failed.map((e) => [e.text, e.files, !!e.lost])], ['', [], [['', [{ name: 'a.png', image: true }], false]]]);
  let tell = null;
  d.follow({ loaded: true, subscribe: (fn) => { tell = fn; return () => {}; } });
  const mine = (n, files) => ({ id: n, type: 'me', text: '', files, at: new Date().toISOString() });
  const others = [mine('m0'), mine('m1', [{ name: 'b.png' }])];
  tell({ entries: others });
  assert.equal(d.failed.length, 1, '파일이 없거나 다른 파일인 줄은 그것이 아님');
  assert.equal(withFailed(others, d.failed).length, 3);
  tell({ entries: [mine('m2', [{ name: 'a.png', size: 3 }])] });
  assert.equal(d.failed.length, 0, '답만 받지 못한 것');
});

test('워크스페이스와 함께 사라지면 줄이던 동영상을 멈추고, 이 기기에서 계정을 지우면 방이 있던 곳도 지움', () => {
  assert.match(read('ui/MobileApp.jsx'), /if \(gone\?\.why === 'space'\) pauseRooms\(room, gone\.roomIds\);/);
  const session = read('bridge/session.js');
  assert.match(session, /#forgetPrefs\(\{ userId[^\n]*\n[^\n]*\.\.\.\(own \? \[[^\]]*placesKey\(serverUrl, userId\)[^\]]*\] : \[\]\)\];\n    for \(const key of keys\) \{ this\.prefs\.set\(key, ''\);/);
});

test('로그인이 만료됐다가 다시 로그인해도 워크스페이스와 함께 사라진 채널의 글이 남고, 방이 있던 곳은 잠긴 채로만 있다가 돌아옴. 로그아웃하면 모두 지움', async () => {
  const list = (s, spaces, rooms) => { s.vault.spaces.clear(); for (const x of spaces) s.vault.spaces.set(x, {}); s.vault.rooms.clear(); for (const [r, spaceId] of rooms) s.vault.rooms.set(r, { spaceId, joined: true }); s.vault.emit('changed'); };
  const p = await phone(); const room = p.start(); const { id } = await room.login('a@example.com', PW);
  const where = () => p.prefs.get(`roomPlaces:${room.serverUrl}#${id}`) || '';
  list(room, [1, 3], [[5, 1], [6, 3]]);
  roomDraft(room, id, 5).edit({ text: '남은 채널의 글' }); roomDraft(room, id, 6).edit({ text: '빠진 워크스페이스의 글' });
  room.conn.emit('message', { type: 'event', event: 'member.changed', roomId: 6, data: { left: id, space: true } });
  list(room, [1], [[5, 1]]); await write(room);
  await room.expire('expired'); assert.equal(where(), '', '평소 자리에는 없음');
  const off = p.start(); await off.restore(); assert.equal(where(), ''); // 로그인하지 않은 채 껐다 켜도(#tidy) 잠가 둔 것이 남음
  const next = p.start(); await next.login('a@example.com', PW); list(next, [1], [[5, 1]]); await write(next);
  assert.deepEqual([5, 6].map((r) => roomDraft(next, id, r).snapshot().text), ['남은 채널의 글', '빠진 워크스페이스의 글']);
  assert.match(where(), /"6":-/);
  await next.logout(); assert.deepEqual([p.rows(), where()], [[], '']);
});

test('쓰던 글도 북마크도 없으면, 방이 있던 곳만으로 만료된 계정을 남기지 않음', async () => {
  const p = await phone(); const room = p.start(); await room.login('a@example.com', PW);
  room.vault.spaces.set(1, {}); room.vault.rooms.set(5, { spaceId: 1, joined: true }); room.vault.emit('changed');
  await room.expire('expired');
  assert.ok(!(await p.secure.get('held'))?.length, '남긴 계정이 없음');
});

test('만료 뒤 열쇠를 읽지 못한 실행이 끼거나 방이 있던 곳을 잠가 두지 못해도, 워크스페이스와 함께 사라진 채널의 글이 남음', async () => {
  const list = (s, spaces, rooms) => { s.vault.spaces.clear(); for (const x of spaces) s.vault.spaces.set(x, {}); s.vault.rooms.clear(); for (const [r, spaceId] of rooms) s.vault.rooms.set(r, { spaceId, joined: true }); s.vault.emit('changed'); };
  for (const what of ['읽지 못함', '적지 못함']) {
    const p = await phone(); const room = p.start(); const { id } = await room.login('a@example.com', PW);
    list(room, [1, 3], [[5, 1], [6, 3]]);
    roomDraft(room, id, 5).edit({ text: '남은 채널의 글' }); roomDraft(room, id, 6).edit({ text: '빠진 워크스페이스의 글' });
    room.conn.emit('message', { type: 'event', event: 'member.changed', roomId: 6, data: { left: id, space: true } });
    list(room, [1], [[5, 1]]); await write(room);
    if (what === '적지 못함') { const open = room.openBackend; room.openBackend = (n) => { const b = open(n), set = b.set; b.set = async (k, v) => { if (k === 'own-prefs') throw new Error('가득 참'); return set.call(b, k, v); }; return b; }; }
    await room.expire('expired');
    if (what === '읽지 못함') {
      const { get } = p.secure; p.secure.get = async (k) => { if (k === 'held') throw new Error('잠김'); return get(k); };
      const blind = p.start(); await blind.login('a@example.com', PW); list(blind, [1], [[5, 1]]); await new Promise((r) => setTimeout(r, 30));
      p.secure.get = get;
    }
    const next = p.start(); await next.restore(); if (!next.user) await next.login('a@example.com', PW);
    list(next, [1], [[5, 1]]); await write(next);
    assert.deepEqual([5, 6].map((r) => roomDraft(next, id, r).snapshot().text), ['남은 채널의 글', '빠진 워크스페이스의 글'], what);
    await next.logout(); assert.deepEqual([p.rows(), p.prefs.get(`roomPlaces:${next.serverUrl}#${id}`) || ''], [[], ''], what);
  }
});
