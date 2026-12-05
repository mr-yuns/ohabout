// 구성원이 아닌 사람에게는 방이 있든 없든 같은 응답: 방 번호를 넣어 부르는 모든 경로에서, 있는 방(구성원이 아님)과 없는 방 번호의 상태 코드·code 가 같아야 합니다.
//   · 방을 읽는 길은 404 no_room, 구성원만 쓰는 길은 403 not_member, 스스로 들어가기(join)는 안내가 필요해 없는 방에도 403 invite_only, 열쇠 요청·건네기는 404 no_key_target.
//   · 경로 목록은 server.js 에서 읽어 옵니다(새 경로가 생기면 이 시험이 함께 봅니다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, fileTransport, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

const PASSWORD = 'password-test-1';
const NO_ROOM = 999999;

test('구성원이 아닌 사람: 있는 방과 없는 방 번호의 응답(상태 코드·code)이 방 번호를 받는 모든 경로에서 같음', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-exist-'));
  const srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, ...json };
  };
  try {
    const call = appClient(raw, { files: fileTransport(() => base) });
    // admin: 서버 관리자, owner: 방을 만든 구성원, out: 같은 공간의 구성원이 아닌 사람, left: 들어왔다가 나간 사람, far: 방이 있는 공간의 구성원이 아닌 사람
    const P = {};
    let orgAdmin = null;
    for (const key of ['admin', 'owner', 'out', 'left', 'far']) {
      await call('POST', '/api/signup', { email: `${key}@example.com`, name: key, password: PASSWORD });
      if (P.admin) {
        const id = (await call('GET', '/api/admin/users', null, P.admin.token)).users.find((u) => u.email === `${key}@example.com`).id;
        if (!orgAdmin) {
          await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, P.admin.token);
          orgAdmin = key;
        } else {
          const approved = await raw('PATCH', `/api/org/users/${id}`, { status: 'active' }, P[orgAdmin].token);
          assert.equal(approved.status, 200, JSON.stringify(approved));
        }
      }
      const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: PASSWORD });
      P[key] = { id: out.user.id, token: out.token };
    }
    await call.syncAll();
    const mk = async (title, extra = {}) => {
      const made = await call('POST', '/api/rooms', { title, ai: 'none', invite: [{ userId: P.left.id }], ...extra }, P.owner.token);
      assert.equal(made.status, 200, JSON.stringify(made.error));
      await call.syncAll();
      assert.equal((await call('POST', `/api/rooms/${made.room.id}/messages`, { body: '글' }, P.owner.token)).status, 200);
      return made.room.id;
    };
    const normal = await mk('보통 방');
    const archived = await mk('보관된 방');
    const space = (await call('POST', '/api/spaces', { name: '둘째 공간' }, P.owner.token)).space.id;
    for (const who of [P.admin, P.left]) assert.equal((await call('POST', `/api/spaces/${space}/members`, { userId: who.id }, P.owner.token)).status, 200);
    await call.syncAll();
    const other = await mk('다른 공간의 방', { spaceId: space });
    const dm = (await call('POST', '/api/dm', { userId: P.left.id }, P.owner.token)).room.id;
    assert.equal((await call('POST', `/api/rooms/${dm}/messages`, { body: '1:1 글' }, P.owner.token)).status, 200);
    for (const room of [normal, archived, other]) assert.equal((await call('POST', `/api/rooms/${room}/leave`, {}, P.left.token)).status, 200);
    assert.equal((await call('PATCH', `/api/rooms/${archived}`, { archived: true }, P.owner.token)).status, 200);

    const src = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
    const routes = [...src.matchAll(/R\('([A-Z]+)', '(\/api\/rooms\/\(\\\\d\+\)[^']*)'/g)].map((m) => [m[1], m[2]]);
    assert.ok(routes.length >= 30, `방 번호를 받는 경로를 찾지 못함: ${routes.length}`);
    // 첨부 경로는 라우트 표 밖에서 처리합니다.
    routes.push(['GET', '/api/rooms/(\\\\d+)/files/abc'], ['POST', '/api/rooms/(\\\\d+)/files'], ['DELETE', '/api/rooms/(\\\\d+)/files/abc']);
    const lastMessage = (room) => srv.db.prepare('SELECT MAX(id) AS id FROM messages WHERE room_id = ?').get(room).id;
    // 본문에 따라 확인 순서가 갈리는 경로가 없는지 보려고, 빈 본문과 그럴듯한 본문 둘 다 보냅니다.
    const bodies = [{}, { ai: 'none', body: 'x', userId: P.out.id, title: 't', stageId: 's', keys: [], version: 1, emoji: '👍', muted: true, lastReadId: 1, tasks: [{ title: 'x' }], outcome: 'approve', requestId: 1, kind: 'chat', archived: true, on: true }];
    const answer = async (method, pattern, room, sub, token) => {
      const path = pattern.split(/\(\\+d\+\)/).reduce((acc, part, i) => acc + (i === 1 ? room : sub) + part);
      const out = [];
      for (const body of method === 'GET' ? [null] : bodies) {
        const r = await raw(method, path, body, token);
        out.push(`${r.status} ${r.error?.code || 'ok'}`);
      }
      return out.join(' | ');
    };
    const cases = [
      ['out', normal], ['out', archived], ['out', other], ['out', dm],
      ['left', normal], ['left', archived], ['left', other],
      ['admin', normal], ['admin', archived], ['admin', dm],
      ['far', other],
    ];
    const differ = [];
    let checked = 0;
    for (const [who, room] of cases) {
      for (const [method, pattern] of routes) {
        const sub = lastMessage(room); // 그 방에 실제로 있는 글 번호(없는 방 번호와 함께 부를 때도 같은 번호)
        const real = await answer(method, pattern, room, sub, P[who].token);
        const none = await answer(method, pattern, NO_ROOM, sub, P[who].token);
        checked += 1;
        assert.ok(!/\bok\b|^5| 5\d\d /.test(real), `${who} ${method} ${pattern}: ${real}`); // 구성원이 아닌 사람의 요청이 받아들여지거나 서버 오류가 나지 않음
        if (real !== none) differ.push(`${who} 방 ${room} ${method} ${pattern}: ${real} ≠ ${none}`);
      }
    }
    assert.deepEqual(differ, []);
    assert.equal(checked, cases.length * routes.length);

    // 대표 경로의 응답 값
    for (const room of [normal, NO_ROOM]) {
      const get = await raw('GET', `/api/rooms/${room}`, null, P.out.token);
      assert.deepEqual([get.status, get.error.code, get.error.message], [404, 'no_room', '채널이나 다이렉트 메시지를 찾을 수 없어요.']);
      const join_ = await raw('POST', `/api/rooms/${room}/join`, { ai: 'none' }, P.out.token);
      assert.deepEqual([join_.status, join_.error.code, join_.error.message], [403, 'invite_only', '초대받은 사람만 들어올 수 있어요.']);
      const post = await raw('POST', `/api/rooms/${room}/messages`, { body: 'x' }, P.out.token);
      assert.deepEqual([post.status, post.error.code], [404, 'no_room']);
      const leave = await raw('POST', `/api/rooms/${room}/leave`, {}, P.out.token);
      assert.deepEqual([leave.status, leave.error.code], [403, 'not_member']);
      const reopen = await raw('POST', `/api/rooms/${room}/reopen`, {}, P.admin.token);
      assert.deepEqual([reopen.status, reopen.error.code], [404, 'no_room']);
      // 열쇠 요청·확인 표시·건네기: 방 번호를 본문으로 받는 경로
      for (const [path, body] of [['/api/keys/requests', {}], ['/api/keys/requests/review', { userId: P.owner.id }], ['/api/keys/grants', { userId: P.owner.id, keys: [] }]]) {
        const r = await raw('POST', path, { kind: 'room', targetId: room, ...body }, P.out.token);
        assert.deepEqual([path, r.status, r.error.code], [path, 404, 'no_key_target']);
      }
    }
    // 구성원 본인에게는 그대로 열림
    assert.equal((await call('GET', `/api/rooms/${normal}`, null, P.owner.token)).status, 200);
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
