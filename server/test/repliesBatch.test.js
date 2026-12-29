// 여러 스레드의 댓글을 한 번에 주는 GET /api/rooms/:id/replies(Mac 의 지난 글 채우기)가
// 스레드 하나를 읽는 경로(GET /api/rooms/:id/threads/:id)와 같은 댓글을 같은 모양으로 주는지 봅니다(차단·지운 댓글·쪽 넘기기·받을 수 없는 원글).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

async function fixture(t) {
  const server = createRoomServer({ rateLimit: false });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  const raw = async (method, route, payload, token) => {
    const response = await fetch(origin + route, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw);
  const password = 'ohabout-replies-local-2026';
  async function join(name) {
    const email = name + '@example.com';
    const signed = await app('POST', '/api/signup', { email, name, password });
    assert.equal(signed.status, 200);
    server.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(signed.user.id); // 가입 승인은 이 시험의 관심이 아니라 바로 켭니다
    const login = await app('POST', '/api/login', { email, password });
    assert.equal(login.status, 200);
    return login;
  }
  const owner = await join('replies-owner');
  const peer = await join('replies-peer');
  const third = await join('replies-third');
  const room = await app('POST', '/api/rooms', { title: 'replies', invite: [{ userId: peer.user.id }, { userId: third.user.id }] }, owner.token);
  const other = await app('POST', '/api/rooms', { title: 'other', invite: [{ userId: peer.user.id }] }, owner.token);
  assert.equal(room.status, 200);
  await app.syncAll();
  return { server, app, raw, join, owner, peer, third, room: room.room, other: other.room };
}

test('여러 스레드 댓글: 스레드마다 읽은 댓글과 같고, 번호순 쪽 넘기기가 이어짐', async (t) => {
  const { app, raw, owner, peer, third, room, other } = await fixture(t);
  const route = '/api/rooms/' + room.id;
  const post = async (who, body) => (await app('POST', route + '/messages', body, who.token)).messages.at(-1);
  const roots = [];
  for (let i = 0; i < 4; i++) roots.push(await post([owner, peer, third][i % 3], { body: 'root ' + i }));
  const replies = [];
  for (let i = 0; i < 18; i++) replies.push(await post([owner, peer, third][i % 3], { kind: 'chat', threadId: roots[i % 4].id, body: 'reply ' + i }));
  // 차단한 사람의 댓글(가려짐)과 지운 댓글
  assert.equal((await raw('PUT', '/api/me/blocks/' + third.user.id, undefined, owner.token)).status, 200);
  assert.equal((await app('DELETE', route + '/messages/' + replies[3].id, undefined, owner.token)).status, 200);
  const otherRoot = (await app('POST', '/api/rooms/' + other.id + '/messages', { body: 'elsewhere' }, owner.token)).messages.at(-1);
  // 원글이 아닌 글(댓글)과 다른 방의 원글은 받지 않음
  const ask = [...roots.map((r) => r.id), replies[0].id, otherRoot.id].join(',');
  const want = [];
  for (const r of roots) want.push(...(await app('GET', route + '/threads/' + r.id, undefined, owner.token)).replies);
  want.sort((a, b) => a.id - b.id);
  assert.ok(want.some((m) => m.blockedByViewer), '가려진 댓글이 있어야 함');
  assert.ok(want.some((m) => m.deleted), '지운 댓글이 있어야 함');
  const got = [];
  let after = 0;
  let pages = 0;
  for (;;) {
    const page = await app('GET', `${route}/replies?roots=${ask}&after=${after}&limit=5`, undefined, owner.token);
    assert.equal(page.status, 200);
    assert.deepEqual(page.roots, roots.map((r) => r.id));
    got.push(...page.replies);
    pages++;
    if (!page.hasNewer) break;
    after = page.replies.at(-1).id;
  }
  assert.equal(pages, Math.ceil(want.length / 5));
  assert.deepEqual(got, want);
  // 한 번에 다 받기(limit 기본 500)
  const all = await app('GET', `${route}/replies?roots=${ask}`, undefined, owner.token);
  assert.deepEqual(all.replies, want);
  assert.equal(all.hasNewer, false);
});

test('여러 스레드 댓글: 구성원이 아니거나 들어오기 전의 원글이면 주지 않고, 잘못된 값은 거절', async (t) => {
  const { app, raw, join, owner, peer, third, room, other } = await fixture(t);
  const route = '/api/rooms/' + room.id;
  const root = (await app('POST', route + '/messages', { body: 'root' }, owner.token)).messages.at(-1);
  await app('POST', route + '/messages', { kind: 'chat', threadId: root.id, body: 'reply' }, peer.token);
  // 구성원이 아닌 방
  assert.equal((await raw('GET', `/api/rooms/${other.id}/replies?roots=${root.id}`, undefined, third.token)).status, 404);
  // 들어오기 전의 원글(시작점 뒤가 아님)은 빼요: 이전 대화를 보이지 않게 한 채널에 나중에 들어온 사람
  assert.equal((await app('PATCH', route, { historyVisible: false }, owner.token)).status, 200);
  const late = await join('replies-late');
  assert.equal((await app('POST', route + '/members', { userId: late.user.id }, owner.token)).status, 200);
  await app.syncAll();
  assert.equal((await raw('GET', `${route}/threads/${root.id}`, undefined, late.token)).status, 404);
  const hidden = await app('GET', `${route}/replies?roots=${root.id}`, undefined, late.token);
  assert.deepEqual([hidden.roots, hidden.replies, hidden.hasNewer], [[], [], false]);
  for (const q of ['', 'roots=', 'roots=a', 'roots=1,,2', `roots=${root.id}&after=-1`, `roots=${root.id}&limit=0`, `roots=${root.id}&limit=501`,
    'roots=' + Array.from({ length: 201 }, (_, i) => i + 1).join(',')]) {
    assert.equal((await raw('GET', `${route}/replies?${q}`, undefined, owner.token)).status, 400, q);
  }
  assert.equal((await raw('GET', '/api/health')).repliesBatch, true);
});
