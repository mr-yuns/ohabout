// 이 방의 기준 링크(rooms.link): 방 열쇠로 잠긴 값, 고칠 수 있는 사람, 방에 남는 안내 한 줄, 지우기, 작업 흐름의 바탕(지침이 없어도 넘기기 조건이 찰 수 있음)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '윤백엔드'], ['out@example.com', '외부인']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.admin)).users.filter((u) => u.status === 'pending')) {
    if (u.email === 'back@example.com') await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: true }, T.admin);
  }
  T.back = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).token;
  const outUser = (await call('GET', '/api/admin/users', null, T.admin)).users.find((u) => u.email === 'out@example.com');
  await rawCall('PATCH', `/api/org/users/${outUser.id}`, { status: 'active', spaceKeys: [] }, T.back);
  T.out = (await call('POST', '/api/login', { email: 'out@example.com', password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
});
after(() => srv.close());

const call = appClient(rawCall, { files: fileTransport(() => base) });
async function rawCall(method, path, body, token, at = base) {
  const res = await fetch(at + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const LINK = 'https://jira.example.com/browse/ABC-1234';
const ISSUE = [{ label: '원인 파악', roles: ['프론트', '백엔드'] }, { label: '수정', roles: ['프론트', '백엔드'] }, { label: '검증·완료', roles: ['QA'] }];

test('링크: 방 구성원이 넣고 고치고 지우며, 같은 주소를 다시 보내면 아무것도 바뀌지 않음. 방에 안내 한 줄', async () => {
  const made = await call('POST', '/api/rooms', { title: '로그인 오류', kind: 'feature', visibility: 'private', stages: ISSUE, invite: [{ userId: ID.back, role: '백엔드' }] }, T.admin);
  assert.equal(made.status, 200);
  assert.equal(made.room.link, ''); // 새 방은 링크 없음
  T.room = made.room.id;
  const path = `/api/rooms/${T.room}`;
  const put = await call('PATCH', path, { link: LINK }, T.back);
  assert.equal(put.room.link, LINK);
  assert.notEqual(srv.db.prepare('SELECT link FROM rooms WHERE id = ?').get(T.room).link, LINK); // DB 에는 잠긴 값
  assert.equal(srv.db.prepare('SELECT link_by FROM rooms WHERE id = ?').get(T.room).link_by, ID.back);
  assert.equal((await call('GET', path, null, T.admin)).room.link, LINK); // 다른 구성원이 풀어 읽음
  const lines = async () => (await call('GET', path, null, T.admin)).messages.filter((m) => m.kind === 'system' && m.meta?.event === 'link');
  assert.deepEqual((await lines()).map((m) => [m.body, m.meta.cleared]), [['이 채널의 링크를 넣었어요.', false]]);
  // 같은 주소: 앱이 보내지 않음(안내 줄이 또 남지 않음)
  await call('PATCH', path, { link: ` ${LINK} ` }, T.back);
  assert.equal((await lines()).length, 1);
  await call('PATCH', path, { link: 'https://wiki.example.com/wiki/spaces/SHOP/pages/1/x' }, T.admin);
  assert.equal((await lines()).at(-1).body, '이 채널의 링크를 바꿨어요.');
  // 구성원이 아니면 볼 수도 고칠 수도 없음(비공개 방): 잠근 모양의 값을 직접 보내도 서버가 막음
  assert.equal((await rawCall('PATCH', path, { link: `v1.${'A'.repeat(16)}.${'A'.repeat(40)}`, linkKey: 1 }, T.out)).status, 404);
  // 지우기
  const cleared = await call('PATCH', path, { link: '' }, T.back);
  assert.equal(cleared.room.link, '');
  assert.deepEqual([(await lines()).at(-1).body, (await lines()).at(-1).meta.cleared], ['이 채널의 링크를 삭제했어요.', true]);
  assert.equal(srv.db.prepare('SELECT link, link_key, link_by FROM rooms WHERE id = ?').get(T.room).link_by, null);
});

test('보관된 방에서는 링크를 고칠 수 없음', async () => {
  const path = `/api/rooms/${T.room}`;
  assert.equal((await call('PATCH', path, { archived: true }, T.admin)).status, 200);
  const r = await call('PATCH', path, { link: LINK }, T.back);
  assert.equal(r.status, 409);
  assert.equal((await call('PATCH', path, { archived: false }, T.admin)).status, 200);
});

test('작업 흐름의 바탕: AI 지침 없이 링크만 있어도, 응답한 사람이 없는 단계는 기다리는 시간 뒤 넘길 차례가 됨(지침도 링크도 없으면 안 됨)', async () => {
  // 응답할 사람(백엔드)이 앱을 켜지 않은 방의 두 번째 단계: 링크가 없으면 내 차례에 넘기기 줄이 없고, 링크가 있으면 기다리는 시간 뒤 넘기기 줄이 생김
  // (첫 단계는 막 만든 방이라 스스로 묻지 않는 예외가 있어 두 번째 단계로 봅니다)
  const path = `/api/rooms/${T.room}`;
  const snap = await call('GET', path, null, T.admin);
  assert.equal((await call('PATCH', path, { stage: snap.room.stages[1].id }, T.admin)).status, 200);
  const back = (at) => srv.db.prepare('UPDATE rooms SET stage_at = ?, created_at = ? WHERE id = ?').run(at, at, T.room);
  back(new Date(Date.now() - 3 * 3600e3).toISOString());
  const advances = async () => (await call('GET', '/api/my-turn', null, T.admin)).advances.filter((i) => i.roomId === T.room && !i.pending);
  assert.deepEqual(await advances(), []);
  await call('PATCH', path, { link: LINK }, T.back);
  back(new Date(Date.now() - 3 * 3600e3).toISOString());
  assert.equal((await advances()).length, 1);
});
