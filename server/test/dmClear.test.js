// 1:1 대화 나가기(이전 대화 지우기)와 1:1 대화 목록 규칙(docs/features.md, docs/e2ee-design.md 0절).
//   · 1:1 대화의 구성원만 나갈 수 있고, 그룹 방에는 쓸 수 없습니다. 구성원은 그대로이고 내 시작점(from_id)만 지금 마지막 글 번호로 올라갑니다.
//   · 나간 뒤에는 그 번호까지의 글을 나에게 주지 않습니다(줄·내용·스레드·고정·판정 기록·안 읽은 수·방 목록의 마지막 글). 상대 쪽은 그대로입니다.
//   · 한 사람만 나갔으면 상대가 계속 볼 수 있게 내용을 서버에 그대로 둡니다. 두 사람 모두 나가 아무도 읽을 수 없게 된 글만 내용·첨부·투표한 표·공감·게임을 지웁니다.
//   · 방 목록의 1:1 대화는 마지막 글(last)로 "나에게 보이는 글이 있는지"를 앱이 판단합니다. 나간 뒤에는 비고, 새 글이 오면 다시 찹니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, fileTransport, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
const start = async () => {
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
};
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-dmclear-'));
  await start();
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base), store: true });
const held = (id) => srv.db.prepare('SELECT body FROM messages WHERE id = ?').get(id).body;
const post = async (roomId, who, body, extra = {}) => {
  const out = await call('POST', `/api/rooms/${roomId}/messages`, { body, ...extra }, P[who].token);
  assert.ok(out.messages, JSON.stringify(out));
  return out.messages[0];
};
const listed = async (who, roomId) => (await call('GET', '/api/rooms', null, P[who].token)).rooms.find((r) => r.id === roomId);
const shown = async (who, roomId) => (await call('GET', `/api/rooms/${roomId}`, null, P[who].token)).messages.filter((m) => m.kind !== 'system').map((m) => m.body);
const clear = (who, roomId) => call('POST', `/api/rooms/${roomId}/clear`, {}, P[who].token);

const P = {};
const T = {};

test('준비: 세 사람, 가온·나래의 1:1 대화와 세 사람의 그룹 방', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜']]) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (key !== 'a') {
      const id = (await call('GET', '/api/admin/users', null, P.a.token)).users.find((u) => u.email === `${key}@example.com`).id;
      if (key === 'b') await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, P.a.token);
      else await rawCall('PATCH', `/api/org/users/${id}`, { status: 'active', spaceKeys: [] }, P.b.token);
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  T.dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
  T.room = (await call('POST', '/api/rooms', { title: '그룹 방', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token)).room.id;
  for (const k of ['b', 'c']) await call('POST', `/api/rooms/${T.room}/join`, { ai: 'none' }, P[k].token);
  await call.syncAll();
});

test('목록 규칙: 글이 없는 1:1 대화는 마지막 글이 비어 있고, 글이 오면 참', async () => {
  // 연 사람·상대 모두 목록에는 있지만 마지막 글이 없음(앱은 이 대화를 열어 둔 동안만 보여 줌)
  assert.equal((await listed('a', T.dm)).last, null);
  assert.equal((await listed('b', T.dm)).last, null);
  T.m1 = await post(T.dm, 'a', '안녕하세요');
  assert.ok((await listed('a', T.dm)).last);
  assert.ok((await listed('b', T.dm)).last);
  assert.equal((await listed('b', T.dm)).fromId, undefined, '나간 것은 상대에게 알리지 않음');
});

test('권한: 1:1 대화의 구성원만, 그룹 방에는 쓸 수 없음', async () => {
  assert.equal((await clear("c", T.dm)).status, 403); // 구성원이 아님
  const group = await clear('a', T.room);
  assert.equal(group.status, 400);
  assert.equal(group.error.code, 'not_dm');
  assert.equal((await call('POST', '/api/rooms/999999/clear', {}, P.a.token)).status, 403);
  assert.equal((await rawCall('POST', `/api/rooms/${T.dm}/clear`, {})).status, 401);
});

test('나가면 내 쪽은 시작점 뒤의 글만, 상대 쪽은 그대로', async () => {
  const root = await post(T.dm, 'b', '스레드 원글');
  await post(T.dm, 'a', '댓글', { threadId: root.id });
  await call('POST', `/api/rooms/${T.dm}/messages/${root.id}/pin`, { on: true }, P.b.token);
  await call('POST', `/api/rooms/${T.dm}/messages/${root.id}/reactions`, { emoji: '👍' }, P.a.token);
  // 1:1 대화의 질문·판정: 판정 기록도 지운 대화의 일부라 나간 사람에게는 주지 않음
  const question = (await call('POST', `/api/rooms/${T.dm}/messages`, { kind: 'question', body: '질문', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  // 1:1 대화에서도 내 AI 를 켠 사람이면 질문에 AI 답을 올리고 판정을 요청할 수 있습니다(시험에서는 DB 로 켬).
  srv.db.prepare("UPDATE members SET ai = 'claude' WHERE room_id = ?").run(T.dm);
  const [, request] = (await call('POST', `/api/rooms/${T.dm}/messages`, { kind: 'ai_draft', asAi: true, parentId: question.id, body: '답', meta: { title: '답 제목' } }, P.b.token)).messages;
  await call('POST', `/api/rooms/${T.dm}/decisions`, { requestId: request.id, outcome: 'conditional', note: '메모' }, P.b.token);
  const before = await call('GET', `/api/rooms/${T.dm}`, null, P.a.token);
  assert.equal(before.decisions.length, 1);

  const out = await clear('a', T.dm);
  assert.equal(out.ok, true);
  assert.ok(out.fromId >= request.id);
  // 내 쪽: 글·고정·판정 기록·스레드·글 하나 읽기 모두 없음, 방 목록의 마지막 글·안 읽은 수도 비움. 구성원은 그대로
  const mine = await call('GET', `/api/rooms/${T.dm}`, null, P.a.token);
  assert.deepEqual(mine.messages.filter((m) => m.kind !== 'system'), []);
  assert.deepEqual(mine.pins, []);
  assert.deepEqual(mine.decisions, []);
  assert.equal(mine.members.length, 2);
  assert.equal((await call('GET', `/api/rooms/${T.dm}/threads/${root.id}`, null, P.a.token)).status, 404);
  assert.equal((await call('GET', `/api/rooms/${T.dm}/messages/${T.m1.id}`, null, P.a.token)).status, 404);
  const row = await listed('a', T.dm);
  assert.deepEqual([row.last, row.unread, row.joined, row.fromId], [null, 0, true, out.fromId]); // fromId: 끊겨 있던 다른 기기가 그 앞 스레드에 쓰던 글을 치움
  // 상대 쪽: 그대로
  const theirs = await call('GET', `/api/rooms/${T.dm}`, null, P.b.token);
  assert.ok(theirs.messages.some((m) => m.body === '안녕하세요'));
  assert.equal(theirs.pins.length, 1);
  assert.equal(theirs.decisions.length, 1);
  assert.ok((await listed('b', T.dm)).last);
  // 상대가 새 글을 보내면 내 목록에 다시 나타나고 그 글만 보임(안 읽음 1)
  await post(T.dm, 'b', '나간 뒤의 글');
  assert.deepEqual(await shown('a', T.dm), ['나간 뒤의 글']);
  const again = await listed('a', T.dm);
  assert.equal(again.last.body, '나간 뒤의 글');
  assert.equal(again.unread, 1);
});

test('반대로 상대가 나가도: 내가 글을 보내면 상대 목록에 다시 나타나고 그 글만 보임', async () => {
  await clear('b', T.dm);
  assert.equal((await listed('b', T.dm)).last, null);
  assert.deepEqual(await shown('b', T.dm), []);
  await post(T.dm, 'a', '다시 보내요');
  assert.deepEqual(await shown('b', T.dm), ['다시 보내요']);
  assert.deepEqual(await shown('a', T.dm), ['나간 뒤의 글', '다시 보내요']);
});

test('한 사람만 나가면 내용이 서버에 남고, 두 사람 모두 나가면 그 글의 내용과 첨부가 지워짐', async () => {
  const dm = (await call('POST', '/api/dm', { userId: P.c.id }, P.a.token)).room.id;
  await call.syncAll();
  const file = await call.content(P.a.token).uploadFile(dm, Buffer.from('1:1 첨부'), { name: '둘만.txt', mime: 'text/plain' });
  const x = await post(dm, 'a', '둘 다 나가면 지워질 글', { files: [file.id] });
  const reply = await post(dm, 'c', '그 글의 댓글', { threadId: x.id });
  const group = await post(T.room, 'a', '그룹 방의 글');
  const path = join(dir, 'files', String(dm), file.id);
  assert.ok(existsSync(path));
  // 다솜만 나감: 가온은 계속 볼 수 있어야 하므로 본문·첨부가 그대로
  await clear('c', dm);
  assert.ok(held(x.id).startsWith('v1.'));
  assert.ok(held(reply.id));
  assert.ok(existsSync(path));
  assert.deepEqual(await shown('a', dm), ['둘 다 나가면 지워질 글']);
  assert.equal((await call.content(P.a.token).downloadFile(dm, file.id)).bytes.toString(), '1:1 첨부');
  // 다솜이 나간 뒤 가온이 쓴 글: 다솜에게 보임
  const y = await post(dm, 'a', '다솜이 나간 뒤의 글');
  // 가온도 나감: x 와 그 댓글은 아무도 읽을 수 없어 내용과 첨부를 지움. y 는 다솜이 볼 수 있어 남음
  await clear('a', dm);
  assert.equal(held(x.id), '');
  assert.equal(held(reply.id), '');
  assert.ok(!existsSync(path));
  assert.equal(srv.db.prepare('SELECT size FROM files WHERE id = ?').get(file.id).size, 0);
  assert.ok(held(y.id));
  assert.deepEqual(await shown('c', dm), ['다솜이 나간 뒤의 글']);
  // 다솜까지 다시 나가면 y 도 지워짐. 줄(누가 언제 썼는지)은 남음
  await clear('c', dm);
  assert.equal(held(y.id), '');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE id IN (?, ?, ?)').get(x.id, reply.id, y.id).n, 3);
  // 그룹 방의 글은 건드리지 않음
  assert.ok(held(group.id));
});

test('예전 DB: 서버를 다시 켜도 나간 시작점이 그대로이고, 예전에 만든 1:1 대화도 나갈 수 있음', async () => {
  // 이 기능 전의 DB 처럼 1:1 대화 구성원의 시작점이 0 인 대화
  const dm = (await call('POST', '/api/dm', { userId: P.c.id }, P.b.token)).room.id;
  await call.syncAll();
  await post(dm, 'b', '예전 대화');
  assert.deepEqual(srv.db.prepare('SELECT from_id FROM members WHERE room_id = ? ORDER BY user_id').all(dm).map((r) => r.from_id), [0, 0]);
  await srv.close();
  await start();
  await clear('b', dm);
  assert.deepEqual(await shown('b', dm), []);
  assert.deepEqual(await shown('c', dm), ['예전 대화']);
  await srv.close();
  await start();
  assert.deepEqual(await shown('b', dm), []);
  assert.deepEqual(await shown('a', T.dm), ['나간 뒤의 글', '다시 보내요']);
});

test('투표한 표: 두 사람 모두 나간 투표의 표만 글 내용과 함께 지워지고, 한 사람만 나갔거나 다른 방이면 그대로', async () => {
  const dm = (await call('POST', '/api/dm', { userId: P.c.id }, P.a.token)).room.id;
  await call.syncAll();
  const poll = { question: '저녁', options: ['국밥', '피자'] };
  const vote = (who, roomId, id, choice) => call('POST', `/api/rooms/${roomId}/messages/${id}/poll`, { choices: [choice] }, P[who].token);
  const votes = (id) => srv.db.prepare('SELECT user_id FROM poll_votes WHERE message_id = ? ORDER BY user_id').all(id).map((v) => v.user_id);
  const make = async (roomId, who, others) => { const m = await post(roomId, who, '', { kind: 'chat', poll }); for (const w of others) assert.equal((await vote(w, roomId, m.id, 0)).status, 200); return m.id; };
  const both = [P.a.id, P.c.id].sort((x, y) => x - y);
  const x = await make(dm, 'a', ['a', 'c']);
  const elsewhere = await make(T.room, 'a', ['a', 'c']);
  const otherDm = await make(T.dm, 'a', ['a', 'b']);
  // 한 사람만 나감: 남은 사람은 투표와 표를 그대로 보고, 고친 표도 받음
  await clear('c', dm);
  assert.deepEqual(votes(x), both);
  assert.ok(held(x));
  const seen = (await call('GET', `/api/rooms/${dm}`, null, P.a.token)).messages.find((m) => m.id === x);
  assert.deepEqual(seen.poll.votes.map((v) => v.users.length), [2]);
  assert.equal((await vote('a', dm, x, 1)).status, 200);
  // 대화가 다시 이어짐: 새 투표는 두 사람 모두 봄
  const y = await make(dm, 'a', ['a', 'c']);
  // 되돌려지면 글도 표도 그대로(한쪽만 지워지지 않게)
  srv.db.exec(`CREATE TRIGGER votes_stop BEFORE DELETE ON poll_votes WHEN OLD.message_id = ${x} BEGIN SELECT RAISE(ABORT, 'stop'); END`);
  assert.equal((await clear('a', dm)).status, 500);
  srv.db.exec('DROP TRIGGER votes_stop');
  assert.ok(held(x));
  assert.deepEqual([votes(x), votes(y)], [both, both]);
  // 두 사람 모두 나감: x 는 내용과 표가 함께 지워지고, 다솜이 아직 보는 y 는 둘 다 그대로
  await clear('a', dm);
  assert.deepEqual([held(x), votes(x)], ['', []]);
  assert.ok(held(y));
  assert.deepEqual(votes(y), both);
  assert.equal((await vote('c', dm, y, 1)).status, 200);
  // 지운 투표에는 다시 쌓이지 않음
  assert.equal((await vote('a', dm, x, 0)).status, 404);
  assert.deepEqual(votes(x), []);
  await clear('c', dm);
  assert.deepEqual([held(y), votes(y)], ['', []]);
  // 다시 이어진 대화의 새 투표, 그룹 방과 다른 1:1 대화의 표는 그대로
  const z = await make(dm, 'c', ['a', 'c']);
  assert.deepEqual([votes(z), votes(elsewhere), votes(otherDm)], [both, both, [P.a.id, P.b.id].sort((p, q) => p - q)]);
});

test('공감·게임: 두 사람 모두 나간 글의 것만 지워지고, 한 사람만 나갔거나 다시 이어진 대화·다른 방이면 그대로', async () => {
  const dm = (await call('POST', '/api/dm', { userId: P.c.id }, P.a.token)).room.id;
  await call.syncAll();
  const count = (table, key, id) => srv.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${key} = ?`).get(id).n;
  const reacted = (id) => count('reactions', 'message_id', id);
  // 게임 하나에 딸린 줄: [게임, 참가자, 수 기록]
  const kept = (id) => [count('games', 'message_id', id), count('game_players', 'game_id', id), count('game_moves', 'game_id', id)];
  const react = async (who, roomId, id) => assert.equal((await call('POST', `/api/rooms/${roomId}/messages/${id}/reactions`, { emoji: '👍' }, P[who].token)).status, 200);
  const omok = async (roomId, by, rival) => {
    const m = await post(roomId, by, '오목', { kind: 'chat', game: { type: 'omok', config: { opponent: P[rival].id } } });
    const joined = await call('POST', `/api/rooms/${roomId}/games/${m.id}/join`, { salt: 'dm-clear-salt-01' }, P[rival].token);
    assert.equal(joined.game.status, 'running', JSON.stringify(joined));
    const mover = joined.game.waiting[0] === P[by].id ? by : rival;
    const moved = await call('POST', `/api/rooms/${roomId}/games/${m.id}/move`, { turnSeq: joined.game.turnSeq, kind: 'place', data: { x: 7, y: 7 } }, P[mover].token);
    assert.equal(moved.status, 200, JSON.stringify(moved));
    return m.id;
  };
  const x = (await post(dm, 'a', '공감 받을 글')).id;
  const reply = (await post(dm, 'c', '그 글의 댓글', { threadId: x })).id;
  const gone = (await post(dm, 'a', '지울 글')).id;
  for (const id of [x, reply, gone]) await react('c', dm, id);
  await call('DELETE', `/api/rooms/${dm}/messages/${gone}`, null, P.a.token);
  const play = await omok(dm, 'a', 'c');
  const elsewhere = (await post(T.room, 'a', '그룹 방의 글')).id;
  await react('c', T.room, elsewhere);
  const elsewhereGame = await omok(T.room, 'a', 'c');
  const otherDm = (await post(T.dm, 'a', '다른 1:1 대화의 글')).id;
  await react('b', T.dm, otherDm);
  const otherGame = await omok(T.dm, 'a', 'b');
  const others = () => [reacted(elsewhere), reacted(otherDm), kept(elsewhereGame), kept(otherGame)];
  const before = others();
  assert.deepEqual(before.slice(0, 2), [1, 1]);
  const full = kept(play);
  assert.deepEqual(full.slice(0, 2), [1, 2]);
  assert.ok(full[2] >= 1);

  // 한 사람만 나감: 남은 사람은 공감과 게임을 그대로 봐요
  await clear('c', dm);
  assert.deepEqual([reacted(x), reacted(reply), kept(play)], [1, 1, full]);
  assert.equal((await call('GET', `/api/rooms/${dm}/games/${play}`, null, P.a.token)).status, 200);
  // 대화가 다시 이어짐: 새 글의 공감과 새 게임
  const y = (await post(dm, 'a', '다시 이어진 글')).id;
  await react('c', dm, y);
  const again = await omok(dm, 'a', 'c');
  const fullAgain = kept(again);

  // 지우다가 되돌려지면 글도 공감도 게임도 그대로
  srv.db.exec(`CREATE TRIGGER games_stop BEFORE DELETE ON games WHEN OLD.message_id = ${play} BEGIN SELECT RAISE(ABORT, 'stop'); END`);
  assert.equal((await clear('a', dm)).status, 500);
  srv.db.exec('DROP TRIGGER games_stop');
  assert.ok(held(x));
  assert.deepEqual([reacted(x), reacted(reply), kept(play)], [1, 1, full]);

  // 예전 서버에서 둘 다 나가 남아 있던 다른 1:1 대화(나래·다솜)의 글: 아무도 볼 수 없지만 이 대화를 나갈 때는 건드리지 않아요
  const oldDm = (await call('POST', '/api/dm', { userId: P.c.id }, P.b.token)).room.id;
  await call.syncAll();
  const old = (await post(oldDm, 'b', '예전에 둘 다 나간 글')).id;
  await react('c', oldDm, old);
  const oldGame = await omok(oldDm, 'b', 'c');
  const fullOld = kept(oldGame);
  srv.db.prepare('UPDATE members SET from_id = ? WHERE room_id = ?').run(oldGame, oldDm);

  // 두 사람 모두 나감: 앞 글의 것만 지워지고, 다솜이 아직 보는 뒤의 글은 그대로. 이미 지운 글에 남아 있던 공감도 함께 지워져요
  const { timers } = srv.gameMemory();
  await clear('a', dm);
  assert.equal(srv.gameMemory().timers, timers - 1, '지운 게임의 마감 타이머도 없어져요');
  assert.deepEqual([held(x), reacted(x), reacted(reply), reacted(gone), kept(play)], ['', 0, 0, 0, [0, 0, 0]]);
  assert.deepEqual([reacted(y), kept(again)], [1, fullAgain]);
  assert.deepEqual([!!held(old), reacted(old), kept(oldGame)], [true, 1, fullOld], '다른 대화의 것은 아무도 볼 수 없어도 그대로');
  assert.equal((await call('GET', `/api/rooms/${dm}/games/${again}`, null, P.c.token)).status, 200);

  // 다솜까지 나가면 뒤의 것도. 줄(누가 언제 썼는지)은 남고, 다른 방의 것은 하나도 줄지 않아요
  await clear('c', dm);
  assert.deepEqual([held(y), reacted(y), kept(again)], ['', 0, [0, 0, 0]]);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE id IN (?, ?, ?, ?)').get(x, reply, y, play).n, 4);
  assert.deepEqual(others(), before);
  await clear('b', oldDm);
  assert.deepEqual([held(old), reacted(old), kept(oldGame)], ['', 0, [0, 0, 0]], '남아 있던 것은 그 대화를 다시 나갈 때 지워져요');
});
