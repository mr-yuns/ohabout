// 접속 표시가 오래 자리를 비운 뒤에도 바로 돌아오는지 봅니다(잠자기·깨기, 네트워크 끊김, 옛 소켓이 늦게 닫힘).
// 본인의 기기도 자기 접속 표시를 presence 사건으로 받아야 합니다: 앱은 붙을 때 /api/online 을 한 번 읽고 그 뒤로는 presence 사건으로만 고치므로,
// 자리를 비운 채 다시 붙은 뒤 돌아오면(깨어나 잠금을 풂) 본인 화면에는 앱을 다시 켤 때까지 "접속 안 함"으로 남았어요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

const AWAY_MS = 150; // 접속 안 함을 미루는 시간(서버 기본 3초를 시험용으로 줄임)
let srv, base, call, raw;
before(async () => {
  srv = createRoomServer({ rateLimit: false, backupDir: '', presenceAwayMs: AWAY_MS, presencePerMin: 1000 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
});
after(() => srv.close());

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 앱처럼 붙은 뒤 첫 메시지로 인증합니다. extra: 인증에 함께 싣는 값(client·away)
const open = (token, extra = {}) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (m) => { const msg = JSON.parse(m); s.events.push(msg); if (msg.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3, ...extra })));
});
const pong = (s) => new Promise((resolve) => {
  const on = (m) => { if (JSON.parse(m).type === 'pong') { s.off('message', on); resolve(); } };
  s.on('message', on);
  s.send(JSON.stringify({ type: 'ping' }));
});
const closed = (s) => new Promise((resolve) => { if (s.readyState === WebSocket.CLOSED) resolve(); else s.once('close', resolve); s.close(); });

let admin = null;
let n = 0;
async function person(name) {
  n += 1;
  const email = `owner@presence${n}.example.com`; // 사람마다 다른 회사(첫 가입자라 관리자가 승인)
  const r = await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
  if (admin) assert.equal((await raw('PATCH', `/api/admin/users/${r.user.id}`, { status: 'active' }, admin)).status, 200); // 첫 가입자가 관리자
  const token = (await call('POST', '/api/login', { email, password: 'password-test-1' })).token;
  admin ||= token;
  return { id: r.user.id, token };
}
// 이 소켓이 받은 who 의 접속 사건(online 값들)
const seenBy = (s, who) => s.events.filter((e) => e.type === 'presence' && e.userId === who.id).map((e) => e.online);
// 앱이 하듯 /api/online 을 읽고 그 뒤로 presence 사건을 더해 본 지금의 접속 표시(App.jsx loadOnline + presence)
const shownTo = async (s, viewer, who) => {
  const at = s.events.length;
  const listed = (await raw('GET', '/api/online?presence=1', null, viewer.token)).users.some((u) => u.id === who.id);
  const later = s.events.slice(at).filter((e) => e.type === 'presence' && e.userId === who.id);
  return later.length ? later.at(-1).online : listed;
};
const onlineList = async (viewer, who) => (await raw('GET', '/api/online?presence=1', null, viewer.token)).users.some((u) => u.id === who.id);

test('오래 자리를 비움(잠자기·깨기): 잠금을 풀면 다른 사람과 본인의 모든 기기가 접속 중으로 봄', async () => {
  const other = await person('가동료');
  const me = await person('나주인');
  const watcher = await open(other.token);
  // 폰은 뒤에 있어 접속 안 함(앱이 뒤로 가면 away 를 실어 붙음)
  const phone = await open(me.token, { client: 'mobile', away: true });
  const mac1 = await open(me.token);
  await pong(mac1);
  assert.deepEqual(seenBy(watcher, me), [true]);
  // 한동안 입력 없음 → 자리 비움
  mac1.send(JSON.stringify({ type: 'presence', away: true }));
  await pong(mac1);
  await wait(AWAY_MS + 100);
  assert.deepEqual(seenBy(watcher, me), [true, false]);
  // 잠자기: mac1 은 조용히 끊김(서버는 아직 모름). 깨어남: 화면이 잠긴 채 새 소켓으로 다시 붙음(인증에 away)
  const mac2 = await open(me.token, { away: true });
  await pong(mac2);
  // 앱은 다시 붙으면 /api/online 을 한 번 읽음: 아직 자리 비움이라 본인이 없음(맞음)
  const atReconnect = mac2.events.length;
  assert.equal(await onlineList(me, me), false);
  // 옛 소켓의 닫힘이 새 소켓보다 늦게 도착
  await closed(mac1);
  await wait(AWAY_MS + 100);
  assert.deepEqual(seenBy(watcher, me), [true, false], '옛 소켓이 닫혀도 다시 알리지 않음');
  // 잠금을 풀고 다시 씀 → 접속 중
  mac2.send(JSON.stringify({ type: 'presence', away: false }));
  await pong(mac2);
  assert.deepEqual(seenBy(watcher, me), [true, false, true], '다른 사람은 바로 접속 중으로 봄');
  assert.equal(await onlineList(other, me), true);
  // 본인의 Mac(다시 붙은 뒤로는 presence 사건으로만 고침)과 폰도 접속 중으로 알아야 함
  assert.deepEqual(mac2.events.slice(atReconnect).filter((e) => e.type === 'presence' && e.userId === me.id).map((e) => e.online), [true], '본인 Mac 이 자기 접속 표시를 받음');
  assert.equal(seenBy(phone, me).at(-1), true, '본인 폰도 받음');
  assert.equal(await shownTo(mac2, me, me), true);
  for (const s of [watcher, phone, mac2]) s.close();
});

test('네트워크 끊김과 다시 붙기: 서버가 먼저 알아챔(접속 안 함) → 다시 붙으면 모두 접속 중으로 봄', async () => {
  const other = await person('다동료');
  const me = await person('라주인');
  const watcher = await open(other.token);
  const mac1 = await open(me.token);
  await pong(mac1);
  const myOther = await open(me.token, { away: true }); // 본인의 다른 기기(자리 비움)
  await pong(myOther);
  // 서버가 끊김을 먼저 알아챔(심장박동으로 끊음과 같음)
  mac1.terminate();
  await wait(AWAY_MS + 100);
  assert.deepEqual(seenBy(watcher, me), [true, false]);
  assert.equal(seenBy(myOther, me).at(-1), false, '본인의 다른 기기도 접속 안 함을 받음');
  // 네트워크가 돌아와 다시 붙음(쓰는 중)
  const mac2 = await open(me.token);
  await pong(mac2);
  assert.deepEqual(seenBy(watcher, me), [true, false, true]);
  assert.equal(seenBy(myOther, me).at(-1), true, '본인의 다른 기기도 접속 중을 받음');
  assert.equal(await onlineList(other, me), true);
  assert.equal(await onlineList(me, me), true);
  for (const s of [watcher, myOther, mac2]) s.close();
});

test('옛 소켓의 닫힘이 새 소켓보다 늦게 옴: 접속 안 함이 끼어들지 않고, 새 소켓의 상태를 따름', async () => {
  const other = await person('마동료');
  const me = await person('바주인');
  const watcher = await open(other.token);
  const mac1 = await open(me.token);
  await pong(mac1);
  // 쓰는 중에 다시 붙음(조용히 끊긴 것을 앱이 알아채 새로 붙음) → 옛 소켓 닫힘이 나중에
  const mac2 = await open(me.token);
  await pong(mac2);
  await closed(mac1);
  await wait(AWAY_MS + 100);
  assert.deepEqual(seenBy(watcher, me), [true], '잠깐 오간 것은 알리지 않음');
  assert.equal(await onlineList(other, me), true);
  // 옛 소켓은 쓰는 중이었는데 새 소켓은 자리 비움으로 붙음 → 옛 소켓이 닫히면 접속 안 함
  const mac3 = await open(me.token, { away: true });
  await pong(mac3);
  await closed(mac2);
  await wait(AWAY_MS + 100);
  assert.deepEqual(seenBy(watcher, me), [true, false]);
  assert.equal(seenBy(mac3, me).at(-1), false, '본인 Mac 도 접속 안 함을 받음');
  // 돌아옴
  mac3.send(JSON.stringify({ type: 'ping', away: false })); // 확인 신호에 실린 away 로도 바로잡힘
  await pong(mac3);
  assert.deepEqual(seenBy(watcher, me), [true, false, true]);
  assert.equal(seenBy(mac3, me).at(-1), true, '본인 Mac 이 접속 중을 받음');
  for (const s of [watcher, mac3]) s.close();
});

// 받는 사람 고르기(presenceAudience)는 메모리의 공간 구성원으로 해요(설계 H3a). 예전처럼 같은 공간을 하나라도 함께 쓰는 사람과 본인만 받고,
// 공간 구성원이 바뀌면(회사 전용으로 묶기·다시 열기) 그 뒤의 알림부터 바로 따라가야 해요(지우지 않은 캐시가 남으면 안 됨).
test('공간을 함께 쓰지 않는 사람은 접속 알림을 받지 않고, 구성원이 바뀌면 바로 따라감', async () => {
  const outsider = await person('사바깥'); // 다른 회사, 전체 워크스페이스만
  const domain = 'corp-presence.example.com';
  const ownerSignup = await call('POST', '/api/signup', { email: `owner@${domain}`, name: '아대표', password: 'password-test-1' });
  assert.equal((await raw('PATCH', `/api/admin/users/${ownerSignup.user.id}`, { status: 'active' }, admin)).status, 200);
  const owner = { id: ownerSignup.user.id, token: (await call('POST', '/api/login', { email: `owner@${domain}`, password: 'password-test-1' })).token };
  assert.equal((await call('PUT', '/api/org/home', { name: 'Corp' }, owner.token)).status, 200);
  const staffSignup = await call('POST', '/api/signup', { email: `staff@${domain}`, name: '자직원', password: 'password-test-1' });
  assert.equal((await call('PATCH', `/api/org/users/${staffSignup.user.id}`, { status: 'active' }, owner.token)).status, 200);
  const staff = { id: staffSignup.user.id, token: (await call('POST', '/api/login', { email: `staff@${domain}`, password: 'password-test-1' })).token };
  assert.equal((await raw('PATCH', `/api/org/users/${staff.id}/scope`, { companyOnly: true }, owner.token)).status, 200);

  const outSock = await open(outsider.token);
  const ownerSock = await open(owner.token);
  const staffSock = await open(staff.token);
  await pong(staffSock);
  await Promise.all([pong(outSock), pong(ownerSock)]);
  assert.deepEqual(seenBy(ownerSock, staff), [true], '같은 회사 워크스페이스를 쓰는 사람은 받음');
  assert.deepEqual(seenBy(staffSock, staff), [true], '본인도 받음');
  assert.deepEqual(seenBy(outSock, staff), [], '공간을 함께 쓰지 않는 사람은 받지 않음');
  // 거꾸로도 같음: 바깥 사람의 접속 바뀜은 회사 전용 직원에게 가지 않음
  outSock.send(JSON.stringify({ type: 'presence', away: true }));
  await pong(outSock);
  await wait(AWAY_MS + 100);
  await Promise.all([pong(ownerSock), pong(staffSock)]); // 받는 쪽 소켓에 먼저 보낸 사건이 다 도착하게
  assert.deepEqual(seenBy(ownerSock, outsider).at(-1), false);
  assert.deepEqual(seenBy(staffSock, outsider), []);

  // 다시 전체 워크스페이스에 열면(공간 구성원 바뀜) 그 뒤 알림부터 바깥 사람도 받음
  assert.equal((await raw('PATCH', `/api/org/users/${staff.id}/scope`, { companyOnly: false }, owner.token)).status, 200);
  staffSock.send(JSON.stringify({ type: 'presence', away: true }));
  await pong(staffSock);
  await wait(AWAY_MS + 100);
  await pong(outSock);
  const got = outSock.events.filter((e) => e.type === 'presence' && e.userId === staff.id);
  assert.deepEqual(got, [{ type: 'presence', userId: staff.id, name: '자직원', online: false }], '사건 모양은 그대로');
  outSock.send(JSON.stringify({ type: 'presence', away: false }));
  await pong(outSock);
  await pong(staffSock);
  assert.equal(seenBy(staffSock, outsider).at(-1), true);
  // 다시 회사 전용으로 묶으면 또 받지 않음
  assert.equal((await raw('PATCH', `/api/org/users/${staff.id}/scope`, { companyOnly: true }, owner.token)).status, 200);
  const before = seenBy(outSock, staff).length;
  staffSock.send(JSON.stringify({ type: 'presence', away: false }));
  await pong(staffSock);
  await Promise.all([pong(ownerSock), pong(outSock)]);
  assert.equal(seenBy(ownerSock, staff).at(-1), true);
  assert.equal(seenBy(outSock, staff).length, before, '묶은 뒤로는 받지 않음');
  for (const s of [outSock, ownerSock, staffSock]) s.close();
});
