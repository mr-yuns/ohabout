// 투표(#11): 만들기·투표·바꾸기·거두기·마감·권한, 서버에는 질문·선택지 글자가 남지 않음
// 사다리 게임(#12): 서버를 거쳐도 다른 구성원이 같은 사다리로 풀고, 서버에는 이름·결과가 남지 않음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token, viewing) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') { if (viewing) s.send(JSON.stringify({ type: 'view', roomId: viewing })); resolve(s); }
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'plan@example.com', name: '정기획', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '윤백엔드'], ['pub@example.com', '한퍼블'], ['out@example.com', '외부인']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.plan = (await call('POST', '/api/login', { email: 'plan@example.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.plan)).users.filter((u) => u.status === 'pending')) {
    if (u.email === 'back@example.com') await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: true }, T.plan);
  }
  for (const k of ['back', 'pub', 'out']) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  for (const k of ['pub', 'out']) {
    const user = (await call('GET', '/api/admin/users', null, T.plan)).users.find((u) => u.email === `${k}@example.com`);
    await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active', spaceKeys: [] }, T.back);
    T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  T.room = (await call('POST', '/api/rooms', { title: '투표 시험', visibility: 'private', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan)).room.id;
});
after(() => srv.close?.());

const R = () => `/api/rooms/${T.room}`;
const create = (token, poll, extra = {}) => call('POST', `${R()}/messages`, { kind: 'chat', body: '', poll, ...extra }, token);
const vote = (token, id, choices) => call('POST', `${R()}/messages/${id}/poll`, { choices }, token);
const find = async (token, id) => (await call('GET', R(), null, token)).messages.find((m) => m.id === id);
const tally = (m) => Object.fromEntries((m.poll?.votes || []).map((v) => [v.choice, v.users.map((u) => u.name)]));

test('하나만 고르는 투표: 만들고, 고르고, 바꾸고, 거두고, 실시간으로 알림', async () => {
  const sBack = await ws(T.back, T.room);
  const made = await create(T.plan, { question: '점심 메뉴', options: ['국밥', '피자', '샐러드'] });
  const m = made.messages[0];
  // 앱이 푼 글: 질문·선택지는 meta.poll 에, 본문은 옛 앱용 글자
  assert.deepEqual(m.meta.poll, { question: '점심 메뉴', options: ['국밥', '피자', '샐러드'], multi: false });
  assert.equal(m.body, '📊 투표: 점심 메뉴\n1. 국밥\n2. 피자\n3. 샐러드');
  // 서버 DB 에는 선택지 수만 평문으로, 글자는 남지 않음
  const row = srv.db.prepare('SELECT body, meta FROM messages WHERE id = ?').get(m.id);
  assert.deepEqual(JSON.parse(row.meta).poll, { options: 3 });
  assert.ok(!row.body.includes('국밥') && !row.meta.includes('국밥') && !row.meta.includes('점심'));

  assert.deepEqual((await vote(T.back, m.id, [1])).poll.votes, [{ choice: 1, users: [{ id: ID.back, name: '윤백엔드' }] }]);
  await vote(T.pub, m.id, [1]);
  await vote(T.plan, m.id, [0]);
  assert.deepEqual(tally(await find(T.pub, m.id)), { 0: ['정기획'], 1: ['윤백엔드', '한퍼블'] });
  // 바꾸면 예전 표는 빠짐, 빈 목록이면 거둠
  await vote(T.back, m.id, [2]);
  await vote(T.pub, m.id, []);
  assert.deepEqual(tally(await find(T.plan, m.id)), { 0: ['정기획'], 2: ['윤백엔드'] });
  // 하나만 고르는 투표에 둘을 고르거나, 없는 선택지
  assert.equal((await vote(T.back, m.id, [0, 1])).error.code, 'bad_choice');
  assert.equal((await vote(T.back, m.id, [3])).error.code, 'bad_choice');
  assert.equal((await vote(T.back, m.id, ['0'])).error.code, 'bad_choice');
  // 구성원이 아니면 할 수 없음
  assert.equal((await vote(T.out, m.id, [0])).status, 404);
  await wait(60);
  assert.ok(sBack.events.filter((e) => e.event === 'message.updated' && e.data.id === m.id).length >= 4);
  sBack.close();
});

test('여러 개 고르기·마감(만든 사람만)·마감 뒤에는 투표할 수 없음·고칠 수 없음', async () => {
  const m = (await create(T.plan, { question: '회의 가능한 요일', options: ['월', '화', '수'], multi: true })).messages[0];
  assert.equal(m.meta.poll.multi, true);
  await vote(T.back, m.id, [0, 2, 2]);
  await vote(T.pub, m.id, [2]);
  assert.deepEqual(tally(await find(T.plan, m.id)), { 0: ['윤백엔드'], 2: ['윤백엔드', '한퍼블'] });
  assert.equal((await call('POST', `${R()}/messages/${m.id}/poll/close`, {}, T.back)).error.code, 'not_author');
  const closed = await call('POST', `${R()}/messages/${m.id}/poll/close`, {}, T.plan);
  assert.ok(closed.closedAt);
  assert.equal((await find(T.back, m.id)).meta.poll.closedAt, closed.closedAt);
  assert.equal((await vote(T.back, m.id, [1])).error.code, 'poll_closed');
  assert.deepEqual(tally(await find(T.plan, m.id)), { 0: ['윤백엔드'], 2: ['윤백엔드', '한퍼블'] });
  assert.equal((await call('PATCH', `${R()}/messages/${m.id}`, { body: '바꿈' }, T.plan)).error.code, 'not_editable');
  // 지우면 결과도 보이지 않음
  await call('DELETE', `${R()}/messages/${m.id}`, null, T.plan);
  assert.deepEqual((await find(T.plan, m.id)).poll?.votes ?? [], []);
});

test('모양 확인: 앱과 서버 양쪽', async () => {
  assert.equal((await create(T.plan, { question: '', options: ['a', 'b'] })).error.code, 'bad_poll');
  assert.equal((await create(T.plan, { question: 'q', options: ['a'] })).error.code, 'bad_poll');
  assert.equal((await create(T.plan, { question: 'q', options: ['a', 'a'] })).error.code, 'bad_poll');
  assert.equal((await create(T.plan, { question: 'q', options: Array.from({ length: 11 }, (_, i) => `${i}`) })).error.code, 'bad_poll');
  const root = (await call('POST', `${R()}/messages`, { kind: 'chat', body: '원글' }, T.plan)).messages[0];
  assert.equal((await create(T.plan, { question: 'q', options: ['a', 'b'] }, { threadId: root.id })).error.code, 'bad_poll');
  // 앱을 거치지 않은 요청도 서버가 막음
  const raw = (meta) => rawCall('POST', `${R()}/messages`, { kind: 'chat', body: 'v1.' + 'A'.repeat(16) + '.' + 'A'.repeat(32), keyVersion: 1, meta }, T.plan);
  for (const poll of [{ options: 1 }, { options: 11 }, { options: 2, multi: 'yes' }, [2]]) assert.equal((await raw({ poll })).error?.code, 'bad_poll');
  // 투표가 아닌 글에는 투표할 수 없음
  assert.equal((await vote(T.back, root.id, [0])).error.code, 'not_poll');
});

test('사다리 게임: 다른 구성원이 같은 사다리로 풀고, 서버에는 참가자·결과가 남지 않으며, 고칠 수 없음', async () => {
  const ladder = { title: '커피 살 사람', players: ['정기획', '윤백엔드', '한퍼블'], results: ['커피', '꽝', '꽝'], rows: 4, rungs: [[0, 0], [1, 1], [3, 0]] };
  const m = (await call('POST', `${R()}/messages`, { kind: 'chat', body: '', ladder }, T.plan)).messages[0];
  const seen = await find(T.back, m.id);
  assert.deepEqual(seen.meta.ladder, ladder);
  assert.equal(seen.body, '🪜 사다리 게임: 커피 살 사람\n참가: 정기획, 윤백엔드, 한퍼블\n결과: 커피 · 꽝 2개\n(새 Mac 앱에서 사다리를 탈 수 있어요)');
  const row = srv.db.prepare('SELECT body, meta FROM messages WHERE id = ?').get(m.id);
  assert.ok(!/커피|윤백엔드|ladder|rungs/.test(row.body + row.meta), row.meta);
  assert.equal((await call('PATCH', `${R()}/messages/${m.id}`, { body: '바꿈' }, T.plan)).error.code, 'not_editable');
});


test('예약 마감: 경계 직전에는 투표할 수 있고 마감 순간부터 투표·변경·취소를 거부하며 결과는 남습니다', async (t) => {
  const start = Date.now();
  t.mock.timers.enable({apis:['Date'],now:start});
  const closesAt = new Date(start+60000).toISOString();
  const made = await create(T.plan,{question:'마감 시험',options:['하나','둘'],closesAt});
  const m = made.messages[0];
  assert.equal(m.meta.poll.closesAt,closesAt);
  assert.equal(m.meta.poll.closedAt,undefined);
  assert.deepEqual(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(m.id).meta).poll,{options:2,closesAt});
  t.mock.timers.tick(59999);
  assert.equal((await vote(T.back,m.id,[0])).status,200);
  t.mock.timers.tick(1);
  for (const [token,choices] of [[T.pub,[1]],[T.back,[1]],[T.back,[]]]) {
    assert.equal((await vote(token,m.id,choices)).error.code,'poll_closed');
  }
  const ended = await find(T.pub,m.id);
  assert.equal(ended.meta.poll.closedAt,closesAt);
  assert.deepEqual(tally(ended),{0:['윤백엔드']});
  // 마감 계산은 저장된 시각으로 하므로 별도 타이머나 DB 갱신에 기대지 않습니다.
  assert.equal(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(m.id).meta).poll.closedAt,undefined);
  assert.equal((await call('POST',R()+'/messages/'+m.id+'/poll/close',{},T.plan)).closedAt,closesAt);
});

test('예약 시각 전 수동 마감과 잘못된 마감 시각 거절', async () => {
  const closesAt = new Date(Date.now()+3600000).toISOString();
  const m = (await create(T.plan,{question:'조기 마감',options:['예','아니요'],closesAt})).messages[0];
  const closed = await call('POST',R()+'/messages/'+m.id+'/poll/close',{},T.plan);
  assert.ok(Date.parse(closed.closedAt)<Date.parse(closesAt));
  assert.equal((await vote(T.back,m.id,[0])).error.code,'poll_closed');
  for (const value of ['no','2030-02-30T08:00:00Z','2030-11-25T08:00',new Date(Date.now()-1).toISOString(),null]) {
    const raw = await rawCall('POST',R()+'/messages',{kind:'chat',body:'v1.'+'A'.repeat(16)+'.'+'A'.repeat(32),keyVersion:1,meta:{poll:{options:2,closesAt:value}}},T.plan);
    assert.equal(raw.error?.code,'bad_poll');
  }
});
