// 폰의 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 폰 다리(src/bridge/session.js)가 Mac 과 같은 규칙(app/core/botMemoryStore.mjs)으로
// 서버의 잠긴 값을 읽고 고쳐요. 폰에서 고친 것을 Mac 이 같은 값으로 보고, Mac 이 바꾸면 폰이 sealed.changed 로 다시 읽어요.
// 두 기기가 같은 판에서 따로 더해도 두 줄이 모두 남고, 폰의 사본도 잠긴 채로 남아요(평문 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MobileRoom } from '../src/bridge/session.js';
import { BotMemoryStore } from '../../app/core/botMemoryStore.mjs';
import { liveLines } from '../../app/core/botMemoryMerge.mjs';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure, tick } from './support/fakes.mjs';

async function phone() {
  const server = fakeServer();
  await server.addUser('a@example.com', 'correct-horse-1');
  const sockets = fakeSockets();
  const backends = memoryBackends();
  const prefs = memoryPrefs();
  const room = new MobileRoom({
    secure: memorySecure(), prefs, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: sockets.FakeSocket, kdf: { N, minN: N },
  });
  await room.login('a@example.com', 'correct-horse-1');
  for (let i = 0; i < 3; i += 1) await tick();
  return { room, server, sockets, prefs };
}
// 같은 사용자의 Mac: 같은 열쇠로 같은 서버 값을 읽고 써요(Mac 은 파일 사본, 여기서는 메모리).
const macOf = (room) => {
  const me = room.vault.me;
  const saved = new Map();
  return new BotMemoryStore({ api: (m, p, b) => room.api(m, p, b), me: () => ({ userId: me.userId, publicKey: me.publicKey, privateKey: me.privateKey }), storage: { read: (id) => saved.get(id) || null, write: (id, d) => saved.set(id, d) } });
};

test('폰에서 방 기억을 고치면 Mac 이 같은 값을 보고, 서버와 폰 사본에는 평문이 없어요', async () => {
  const { room, server, prefs } = await phone();
  const r = await room.botMemoryEdit({ roomId: 12, op: 'add', text: '점심은 김밥천국으로 정함' });
  assert.deepEqual(r.lines.map((l) => [l.text, l.by]), [['점심은 김밥천국으로 정함', 'owner']]);
  const row = [...server.sealed.values()][0];
  assert.equal(row.rev, 1);
  assert.ok(!row.body.includes('김밥'));
  assert.ok([...prefs.map.values()].every((v) => !String(v).includes('김밥')), '폰 사본도 잠김');
  const mac = macOf(room);
  assert.deepEqual(liveLines((await mac.load(12)).doc).map((l) => l.text), ['점심은 김밥천국으로 정함']);
  // 폰에서 고치고 지우기 → Mac 에 같은 값
  const id = r.lines[0].id;
  await room.botMemoryEdit({ roomId: 12, op: 'edit', id, text: '점심은 분식집으로 바꿈' });
  assert.deepEqual(liveLines((await mac.load(12)).doc).map((l) => l.text), ['점심은 분식집으로 바꿈']);
  const gone = (await room.botMemory(12)).lines[0];
  await room.botMemoryEdit({ roomId: 12, op: 'remove', id });
  assert.deepEqual(liveLines((await mac.load(12)).doc), []);
  // 지운 뒤 알림의 [되돌리기](C-009): 같은 글이 다시 살아나 Mac 도 봐요. 되살릴 줄이 없으면 거절
  const back = await room.botMemoryEdit({ roomId: 12, op: 'restore', line: gone });
  assert.deepEqual(back.lines.map((l) => [l.text, l.by]), [['점심은 분식집으로 바꿈', 'owner']]);
  assert.deepEqual(liveLines((await mac.load(12)).doc).map((l) => l.text), ['점심은 분식집으로 바꿈']);
  await assert.rejects(room.botMemoryEdit({ roomId: 12, op: 'restore' }), (e) => e.code === 'bad_input');
  await room.botMemoryEdit({ roomId: 12, op: 'remove', id: back.lines[0].id });
  assert.deepEqual((await room.botMemoryRooms()).map((x) => x.roomId), [12]);
});

test('Mac 이 바꾸면 폰이 sealed.changed 를 받아 다시 읽고 화면에 알려요', async () => {
  const { room, sockets } = await phone();
  const ws = sockets.list.at(-1);
  ws.open();
  await room.botMemory(12);
  const seen = [];
  room.on('botMemory', (x) => seen.push(x));
  const mac = macOf(room);
  const out = await mac.edit(12, { op: 'add', text: 'Mac에서 더한 줄' });
  ws.fire('message', { data: JSON.stringify({ type: 'sealed.changed', key: 'botmem:12', rev: out.rev, updatedAt: 't' }) });
  for (let i = 0; i < 10 && !seen.length; i += 1) await tick();
  assert.deepEqual(seen.at(-1).lines.map((l) => l.text), ['Mac에서 더한 줄']);
  assert.equal(seen.at(-1).roomId, 12);
});

test('폰과 Mac 이 같은 판에서 동시에 더해도 두 줄이 모두 남아요(409 → 줄 단위로 합쳐 다시 보내기)', async () => {
  const { room } = await phone();
  await room.botMemoryEdit({ roomId: 5, op: 'add', text: '공통 줄' });
  const mac = macOf(room);
  await mac.load(5);
  await Promise.all([room.botMemoryEdit({ roomId: 5, op: 'add', text: '폰 줄' }), mac.edit(5, { op: 'add', text: 'Mac 줄' })]);
  const final = await room.botMemory(5);
  assert.deepEqual(final.lines.map((l) => l.text).sort(), ['Mac 줄', '공통 줄', '폰 줄'].sort());
  assert.deepEqual(liveLines((await mac.load(5)).doc).map((l) => l.text).sort(), ['Mac 줄', '공통 줄', '폰 줄'].sort());
});

test('로그아웃하면 메모리의 방 기억을 비우고, 잘못된 요청은 거절해요', async () => {
  const { room } = await phone();
  await room.botMemoryEdit({ roomId: 7, op: 'add', text: '남길 줄' });
  await assert.rejects(room.botMemoryEdit({ roomId: 7, op: 'drop' }), (e) => e.code === 'bad_input');
  await assert.rejects(room.botMemory(0), (e) => e.code === 'bad_input');
  await room.logout();
  assert.equal(room.botMem.mem.size, 0);
});

test('PA7-17 끊긴 채 고친 기억은 화면을 열지 않아도 다시 이어지면 올라가고, 올린 뒤에는 남은 표시를 지워요', async () => {
  const { room, server, sockets, prefs } = await phone();
  server.down = true;
  const r = await room.botMemoryEdit({ roomId: 12, op: 'add', text: '끊긴 채 적은 줄' });
  assert.equal(r.lines.length, 1);
  assert.equal(server.sealed?.size || 0, 0);
  const waiting = [...prefs.map.keys()].filter((k) => /^botmem:.*:waiting$/.test(k));
  assert.equal(waiting.length, 1);
  server.down = false;
  sockets.list.at(-1).open(); // hello
  for (let i = 0; i < 20 && !server.sealed?.size; i += 1) await tick();
  assert.equal([...(server.sealed?.values() || [])][0]?.rev, 1);
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(prefs.map.get(waiting[0]) ?? null, null);
});

test('내 방식(설정 › 봇 › 내 방식): 폰이 Mac 과 같은 저장소로 읽고 고쳐 Mac 이 같은 값을 봐요. 모르는 고치기·위치는 거절', async () => {
  const { MyStyleStore } = await import('../../app/core/myStyleStore.mjs');
  const { addItems, liveItems } = await import('../../app/core/myStyle.mjs');
  const { room, server } = await phone();
  const me = room.vault.me;
  const mac = new MyStyleStore({ api: (m, p, b) => room.api(m, p, b), me: () => ({ userId: me.userId, publicKey: me.publicKey, privateKey: me.privateKey }), storage: null });
  await mac.update((doc) => addItems(doc, [{ when: { stageRole: '기획', position: 'any' }, produceKind: '기획안', deciderRole: '디자인', doneKind: '한 안 선택' }], { by: 'learned', now: Date.now() }).doc);
  const seen = await room.myStyle();
  assert.deepEqual([seen.items.map((x) => x.produceKind), seen.mutedCount, seen.learn], [['기획안'], 0, true]);
  const id = seen.items[0].id;
  const edited = await room.myStyleEdit({ op: 'edit', id, fields: { when: { stageRole: '기획', position: 'any' }, produceKind: '화면 시안', deciderRole: '디자인', doneKind: '' } });
  assert.deepEqual(edited.items.map((x) => x.produceKind), ['화면 시안']);
  assert.ok([...server.sealed.values()].every((row) => !row.body.includes('화면 시안')), '서버에는 잠긴 값만');
  mac.state = null;
  assert.deepEqual(liveItems((await mac.load()).doc).map((x) => x.produceKind), ['화면 시안']);
  assert.deepEqual((await room.myStyleEdit({ op: 'remove', id })).items, []);
  assert.deepEqual((await room.myStyleEdit({ op: 'restore', id })).items.map((x) => x.produceKind), ['화면 시안']);
  assert.equal((await room.myStyleEdit({ op: 'learn', on: false })).learn, false);
  await assert.rejects(room.myStyleEdit({ op: 'drop' }), (e) => e.code === 'bad_input');
  await assert.rejects(room.myStyleEdit({ op: 'edit', id, fields: { when: { position: 'top' }, produceKind: 'a', deciderRole: 'b' } }), (e) => e.code === 'bad_input');
  await assert.rejects(room.myStyleEdit({ op: 'edit', id }), (e) => e.code === 'bad_input');
});
