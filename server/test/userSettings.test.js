// 사용자별 설정(GET /api/me/settings · PUT /api/me/settings/:key): 로그인, 허용한 키, 값 검사, 마지막에 쓴 것이 이김, 다른 기기에 알림, 본인만
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'a@example.com', name: '가나', password: 'password-test-1' });
  await call('POST', '/api/signup', { email: 'b@example.com', name: '다라', password: 'password-test-2' });
  T.a = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.a)).users.filter((u) => u.status === 'pending')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: false }, T.a);
  T.b = (await call('POST', '/api/login', { email: 'b@example.com', password: 'password-test-2' })).token;
  T.a2 = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' })).token; // 같은 사람의 다른 기기
});
after(() => srv.close());

const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); s.events.push(m); if (m.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('로그인한 사람만 읽고 쓰고, 처음에는 가입할 때 적은 onboarding 말고는 비어 있음', async () => {
  assert.equal((await call('GET', '/api/me/settings')).status, 401);
  assert.equal((await call('PUT', '/api/me/settings/favoritePeople', { value: [] })).status, 401);
  assert.deepEqual(Object.keys((await call('GET', '/api/me/settings', null, T.a)).settings), ['onboarding']);
});

test('가입하면 onboarding { v: 1, done: false } 가 함께 저장돼요(키가 없는 계정은 앱이 기존 계정으로 봄)', async () => {
  const got = (await call('GET', '/api/me/settings', null, T.a)).settings.onboarding;
  assert.deepEqual(got.value, { v: 1, profile: false, look: false, done: false, at: '' });
  assert.ok(got.updatedAt);
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.b)).settings.onboarding.value.done, false);
});

test('허용한 키(favoritePeople·chatGroups)만 받고 모르는 키는 404', async () => {
  for (const key of ['favoritePeople', 'chatGroups']) {
    const value = [];
    const rr = await call('PUT', `/api/me/settings/${key}`, { value }, T.a);
    assert.equal(rr.status, 200, key + JSON.stringify(rr));
  }
  for (const key of ['labsWork', 'compactChat', 'push', 'defaultAi']) {
    const r = await call('PUT', `/api/me/settings/${key}`, { value: true }, T.a);
    assert.equal(r.status, 404, key);
    assert.equal(r.error.code, 'unknown_setting');
  }
});

test('값 검사: 종류가 틀리면 400, 목록은 정리해 저장(중복·잘못된 값 제거, 이름 20자, 상한)', async () => {
  for (const [key, value] of [['favoritePeople', 'x'], ['favoritePeople', { a: 1 }], ['chatGroups', true], ['chatGroups', null]]) {
    const r = await call('PUT', `/api/me/settings/${key}`, { value }, T.a);
    assert.equal(r.status, 400, `${key}=${JSON.stringify(value)}`);
    assert.equal(r.error.code, 'bad_setting');
  }
  assert.equal((await call('PUT', '/api/me/settings/favoritePeople', {}, T.a)).status, 400); // 값 없음
  const fav = await call('PUT', '/api/me/settings/favoritePeople', { value: [3, 3, 'a', -1, 2.5, 7] }, T.a);
  assert.deepEqual(fav.value, [3, 7]);
  const many = await call('PUT', '/api/me/settings/favoritePeople', { value: Array.from({ length: 600 }, (_, i) => i + 1) }, T.a);
  assert.equal(many.value.length, 500);
  const groups = await call('PUT', '/api/me/settings/chatGroups', { value: [
    { id: 'a', name: ` ${'ㄱ'.repeat(30)} `, roomIds: [1, 1, 'x', 4] }, { id: 'a', name: '중복', roomIds: [] }, { id: '전체', name: '안 됨' }, { id: 'b', name: '  ' }, null, { id: 'c', name: '팀' },
  ] }, T.a);
  assert.deepEqual(groups.value, [{ id: 'a', name: 'ㄱ'.repeat(20), roomIds: [1, 4] }, { id: 'c', name: '팀', roomIds: [] }]);
  const fifty = await call('PUT', '/api/me/settings/chatGroups', { value: Array.from({ length: 60 }, (_, i) => ({ id: `g${i}`, name: `그룹${i}`, roomIds: [] })) }, T.a);
  assert.equal(fifty.value.length, 50);
  const big = await call('PUT', '/api/me/settings/chatGroups', { value: Array.from({ length: 50 }, (_, i) => ({ id: `g${i}`, name: `그룹${i}`, roomIds: Array.from({ length: 500 }, (_, k) => i * 1000 + k + 1) })) }, T.a);
  assert.equal(big.status, 400); // 64KB 넘음
});

test('마지막에 쓴 것이 이김: updatedAt 이 늘 늦어지고, 읽으면 마지막 값. baseUpdatedAt 이 옛것이면 stale 표시', async () => {
  const first = await call('PUT', '/api/me/settings/favoritePeople', { value: [1] }, T.a);
  const second = await call('PUT', '/api/me/settings/favoritePeople', { value: [2], baseUpdatedAt: first.updatedAt }, T.a2);
  assert.ok(second.updatedAt > first.updatedAt);
  assert.equal(second.stale, false);
  const third = await call('PUT', '/api/me/settings/favoritePeople', { value: [3], baseUpdatedAt: first.updatedAt }, T.a); // 앞선 기기가 모르고 고침
  assert.equal(third.stale, true);
  assert.ok(third.updatedAt > second.updatedAt);
  const got = (await call('GET', '/api/me/settings', null, T.a2)).settings;
  assert.deepEqual(got.favoritePeople, { value: [3], updatedAt: third.updatedAt });
});

test('본인만: 다른 사람의 설정은 보이지도 바뀌지도 않음', async () => {
  await call('PUT', '/api/me/settings/favoritePeople', { value: [5] }, T.a);
  assert.deepEqual(Object.keys((await call('GET', '/api/me/settings', null, T.b)).settings), ['onboarding']); // 가입 때 적은 것뿐
  await call('PUT', '/api/me/settings/favoritePeople', { value: [9] }, T.b);
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.a)).settings.favoritePeople.value, [5]);
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.b)).settings.favoritePeople.value, [9]);
});

test('쓰면 같은 사람의 모든 연결에 settings.changed 가 가고, 다른 사람에게는 가지 않음', async () => {
  const [mine, other, stranger] = [await ws(T.a), await ws(T.a2), await ws(T.b)];
  const r = await call('PUT', '/api/me/settings/chatGroups', { value: [{ id: 'x', name: '팀', roomIds: [1] }] }, T.a);
  await wait(80);
  const changed = (s) => s.events.filter((e) => e.type === 'settings.changed');
  assert.deepEqual(changed(other), [{ type: 'settings.changed', key: 'chatGroups', value: [{ id: 'x', name: '팀', roomIds: [1] }], updatedAt: r.updatedAt }]);
  assert.equal(changed(mine).length, 1); // 쓴 기기도 받음(같은 updatedAt 이라 무시할 수 있음)
  assert.equal(changed(stranger).length, 0);
  assert.equal((await call('PUT', '/api/me/settings/nope', { value: 1 }, T.a)).status, 404);
  await wait(40);
  assert.equal(changed(other).length, 1); // 거절된 쓰기는 알리지 않음
  for (const s of [mine, other, stranger]) s.close();
});

test('쓰기 횟수 제한: 1분에 60번까지(rateLimit 를 켠 서버)', async () => {
  const limited = createRoomServer({ rateLimit: true, allowedDomain: 'example.com' });
  await new Promise((r) => limited.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${limited.server.address().port}`;
  try {
    // 가입·로그인은 서버를 따로 열어 검증하기 번거로우니, 인증 없이도 거절 순서를 보는 대신 같은 서버에 로그인해 쓴다.
    const c = appClient(async (method, path, body, token) => {
      const res = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, ...(await res.json()) };
    });
    await c('POST', '/api/signup', { email: 'z@example.com', name: '제로', password: 'password-test-1' });
    const token = (await c('POST', '/api/login', { email: 'z@example.com', password: 'password-test-1' })).token;
    let last;
    for (let i = 0; i < 61; i += 1) last = await c('PUT', '/api/me/settings/favoritePeople', { value: [i % 2] }, token);
    assert.equal(last.status, 429);
    assert.equal(last.error.code, 'too_fast');
  } finally { limited.close(); }
});

test('onboarding(처음 설정 진행): 정리해 저장하고 다른 기기에 알리며, 모양이 틀리면 400', async () => {
  assert.equal((await call('PUT', '/api/me/settings/onboarding', { value: 'done' }, T.b)).status, 400);
  assert.equal((await call('PUT', '/api/me/settings/onboarding', { value: [true] }, T.b)).status, 400);
  const ok = await call('PUT', '/api/me/settings/onboarding', { value: { v: 9, profile: true, look: 'x', done: true, at: '2026-12-06T01:02:03.000Z', extra: 1 } }, T.b);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.value, { v: 1, profile: true, look: false, done: true, at: '2026-12-06T01:02:03.000Z' });
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.b)).settings.onboarding.value, ok.value);
  // 본인만: 다른 사람의 값은 바뀌지 않음(가입 때 적은 그대로)
  assert.equal((await call('GET', '/api/me/settings', null, T.a)).settings.onboarding.value.done, false);
});

test('고른 때(chosenAgo): 나중에 올린 값에 서버 시계로 고른 때를 붙여 돌려주고 알리며, 그다음 바꾸면 사라짐. 서버 시계(now)도 함께', async () => {
  const other = await ws(T.a2);
  const put = (key, body) => call('PUT', `/api/me/settings/${key}`, body, T.a);
  const read = async () => call('GET', '/api/me/settings', null, T.a2);
  const late = await put('theme', { value: { mode: 'dark', accent: 'pink' }, chosenAgo: 60_000 });
  assert.deepEqual([late.status, late.chosenAt], [200, undefined]);
  const chosenAt = new Date(Date.parse(late.updatedAt) - 60_000).toISOString();
  const got = await read();
  assert.deepEqual(got.settings.theme, { value: { mode: 'dark', accent: 'pink' }, updatedAt: late.updatedAt, chosenAt });
  assert.ok(Math.abs(Date.parse(got.now) - Date.now()) < 5000);
  assert.ok(!Object.keys(got.settings).some((key) => key.startsWith('chosen')), '서버만 쓰는 칸은 나가지 않음');
  await wait(60);
  assert.deepEqual(other.events.filter((e) => e.type === 'settings.changed'), [{ type: 'settings.changed', key: 'theme', value: { mode: 'dark', accent: 'pink' }, updatedAt: late.updatedAt, chosenAt }]);
  other.close();
  // 함께 맞추는 옛 키도 같은 때에 고른 것
  const bot = await put('bot', { value: { others: 'off' }, chosenAgo: 60_000 });
  assert.equal(bot.status, 200);
  const pair = (await read()).settings;
  assert.ok(pair.gameReferee.chosenAt && Date.parse(pair.gameReferee.updatedAt) - Date.parse(pair.gameReferee.chosenAt) === 60_000);
  // 옛 앱이나 방금 고른 값: 고른 때가 따로 없음. 모양이 틀린 값은 없는 것으로 봄
  for (const chosenAgo of [undefined, 0, -5, 1.5, 'x', null, 1e300]) {
    assert.equal((await put('theme', { value: { mode: 'light', accent: 'blue' }, chosenAgo })).status, 200);
    assert.equal((await read()).settings.theme.chosenAt, undefined, String(chosenAgo));
  }
  const max = await put('theme', { value: { mode: 'light', accent: 'blue' }, chosenAgo: Number.MAX_SAFE_INTEGER, baseUpdatedAt: (await read()).settings.theme.updatedAt });
  assert.equal(Date.parse(max.updatedAt) - Date.parse((await read()).settings.theme.chosenAt), 365 * 864e5);
});

test('늦게 올라온 값이 지금 값보다 먼저 고른 것이면 쓰지 않고 지금 값을 돌려줌. 지금 값을 보고 올린 것과 1.0.97(chosenAgo 없음)은 그대로 씀', async () => {
  const look = (accent) => ({ mode: 'light', accent });
  const put = (accent, extra) => call('PUT', '/api/me/settings/theme', { value: look(accent), ...extra }, T.a);
  const read = async () => (await call('GET', '/api/me/settings', null, T.a)).settings.theme;
  const base = (await put('blue')).updatedAt;
  await wait(30); // 고른 때(20ms 앞)가 blue 보다 뒤이게
  const pink = await put('pink', { baseUpdatedAt: base, chosenAgo: 20 }); // B: 나중에 고름, 먼저 닿음
  assert.equal(pink.value.accent, 'pink');
  const other = await ws(T.a2);
  const green = await put('green', { baseUpdatedAt: base, chosenAgo: 60_000 }); // A: 먼저 고름, 늦게 닿음
  assert.deepEqual([green.status, green.value, green.updatedAt, green.stale, green.kept], [200, look('pink'), pink.updatedAt, true, true]);
  assert.equal((await put('green', { chosenAgo: 60_000 })).value.accent, 'pink', '바탕을 모르는 것도 같음');
  assert.deepEqual([(await read()).value, (await read()).updatedAt], [look('pink'), pink.updatedAt]);
  await wait(60);
  assert.deepEqual(other.events.filter((e) => e.type === 'settings.changed'), [], '쓰지 않았으면 알리지 않음');
  other.close();
  // 지금 값을 보고도 올린 것(앱이 이미 견줌: 답을 잃은 내 옛 선택)은 씀
  assert.equal((await put('green', { baseUpdatedAt: pink.updatedAt, chosenAgo: 60_000 })).value.accent, 'green');
  // 지금 값의 고른 때(60초 앞)보다 나중에 고른 것은 바탕이 달라도 씀
  assert.equal((await put('teal', { baseUpdatedAt: base, chosenAgo: 30_000 })).value.accent, 'teal');
  // 1.0.97: 고른 때를 보내지 않으면 전과 같이 마지막에 닿은 것
  const old = await put('red', { baseUpdatedAt: base });
  assert.deepEqual([old.value.accent, old.stale, (await read()).value.accent], ['red', true, 'red']);
  // 함께 맞추는 옛 키(gameReferee)도 쓰지 않은 값으로 바뀌지 않음
  const bot = (others, extra) => call('PUT', '/api/me/settings/bot', { value: { others }, ...extra }, T.a);
  await bot('members');
  assert.equal((await bot('off', { chosenAgo: 60_000 })).value.others, 'members');
  assert.equal((await call('GET', '/api/me/settings', null, T.a)).settings.gameReferee.value.allow, true);
});

test('느린 인터넷: 고른 때를 서버 시계로도 보내면(chosenAt) 늦게 닿은 먼저 고른 것이 지고, 어긋난 시각은 지금 고른 것으로 봄', async () => {
  const put = (key, value, extra) => call('PUT', `/api/me/settings/${key}`, { value, chosenAgo: 0, ...extra }, T.a);
  const look = (accent, extra) => put('theme', { mode: 'light', accent }, extra);
  const read = async (key = 'theme') => (await call('GET', '/api/me/settings', null, T.a)).settings[key];
  const at = (ago) => new Date(Date.now() - ago).toISOString();
  const ago = async (key) => { const x = await read(key); return x.chosenAt && Date.parse(x.updatedAt) - Date.parse(x.chosenAt); };
  const about = (x, ms) => x >= ms && x < ms + 1000; // 이 시험의 요청이 가는 시간만큼 커질 수 있음
  const base = (await look('blue')).updatedAt;
  const other = await ws(T.a2);
  await look('pink', { baseUpdatedAt: base, chosenAt: at(2000) }); // 2초 전에 골라 이제 닿음
  assert.ok(about(await ago(), 2000));
  await wait(60);
  assert.deepEqual(Object.keys(other.events.find((e) => e.type === 'settings.changed')), ['type', 'key', 'value', 'updatedAt', 'chosenAt']);
  other.close();
  const green = await look('green', { baseUpdatedAt: base, chosenAt: at(5000) }); // 더 먼저 골랐는데 더 늦게 닿음
  assert.deepEqual([green.value.accent, green.stale, green.kept, (await read()).value.accent], ['pink', true, true, 'pink']);
  const teal = await look('teal', { baseUpdatedAt: base, chosenAt: at(500) });
  assert.deepEqual([teal.value.accent, teal.stale, teal.kept], ['teal', true, undefined]);
  await look('green', { baseUpdatedAt: teal.updatedAt, chosenAgo: 60_000, chosenAt: at(62_000) }); // 끊겼다 이어져 다시 올림
  assert.ok(about(await ago(), 62_000));
  // 앞으로 크게 어긋난 값이 다음 선택을 막지 않음. 너무 옛것·모양이 틀린 것도 없는 것으로 봄
  for (const chosenAt of [at(-3600e3), at(3600e3), '2999-01-01T00:00:00.000Z', 'x', 5, null, ['2026-01-01']]) {
    assert.equal((await look('red', { chosenAt })).value.accent, 'red', String(chosenAt));
    assert.equal((await read()).chosenAt, undefined, String(chosenAt));
    assert.equal((await look('blue', { baseUpdatedAt: base, chosenAt: at(0) })).value.accent, 'blue', String(chosenAt));
  }
  // 1.0.97 이 쓴 값은 언제 골라 언제 닿았는지 몰라, 전처럼 마지막에 닿은 것이 이김. 거꾸로도 같음
  await call('PUT', '/api/me/settings/theme', { value: { mode: 'light', accent: 'orange' } }, T.a);
  assert.equal((await look('green', { baseUpdatedAt: base, chosenAt: at(3000) })).value.accent, 'green');
  assert.equal((await call('PUT', '/api/me/settings/theme', { value: { mode: 'light', accent: 'orange' }, baseUpdatedAt: base }, T.a)).value.accent, 'orange');
  // 함께 맞추는 옛 키도 같은 때에 고른 것
  await put('bot', { others: 'members' }); await put('bot', { others: 'off' }, { chosenAt: at(2000) });
  assert.ok(about(await ago('bot'), 2000) && about(await ago('gameReferee'), 2000));
  assert.equal((await put('gameReferee', { allow: true }, { chosenAt: at(5000) })).kept, true);
});

test('올린 답마다 지금 서버 시계를 함께 줌(그대로 둔 것·지금 값을 돌려준 것도)', async () => {
  const put = (key, value, extra) => call('PUT', `/api/me/settings/${key}`, { value, ...extra }, T.a);
  const out = [await put('theme', { mode: 'light', accent: 'blue' }), await put('theme', { mode: 'light', accent: 'red' }, { chosenAgo: 60_000 }), await put('favoritePeople', [1]), await put('favoritePeople', [1], { was: [] })];
  assert.deepEqual(out.map((x) => [x.kept, Math.abs(Date.parse(x.now) - Date.now()) < 5000]), [[undefined, true], [true, true], [undefined, true], [undefined, true]]);
});

test('서버 시계가 뒤로 간 뒤에도 지금 고른 것이 남고, 고른 때를 앞날로 적지 않음', async () => {
  const user = srv.db.prepare("SELECT id FROM users WHERE email = 'a@example.com'").get().id;
  const put = (accent, extra) => call('PUT', '/api/me/settings/theme', { value: { mode: 'light', accent }, baseUpdatedAt: 'x', chosenAgo: 500, ...extra }, T.a);
  const read = async () => (await call('GET', '/api/me/settings', null, T.a)).settings.theme;
  await call('PUT', '/api/me/settings/theme', { value: { mode: 'light', accent: 'blue' } }, T.a);
  const ahead = new Date(Date.now() + 600e3).toISOString(); // 10분 앞선 시계로 저장한 값
  srv.db.prepare("UPDATE user_settings SET updated_at = ? WHERE user_id = ? AND key = 'theme'").run(ahead, user);
  assert.equal((await put('green')).value.accent, 'green');
  const now = await read();
  assert.ok(now.updatedAt > ahead && Math.abs(Date.parse(now.chosenAt) + 500 - Date.now()) < 5000, '저장한 때는 늘 뒤로 가도 고른 때는 지금에서 셈');
  assert.equal((await put('pink', { chosenAgo: 0, chosenAt: new Date().toISOString() })).value.accent, 'pink', '이어 고른 것도');
  assert.deepEqual([(await put('red', { chosenAgo: 60_000 })).kept, (await read()).value.accent], [true, 'pink'], '먼저 고른 것은 여전히 짐');
  // 잇달아 저장하면 저장한 때가 조금 앞서요(늘 앞 것보다 1ms 뒤): 1초까지는 전과 같이 견주고 거기서 셈
  await call('PUT', '/api/me/settings/theme', { value: { mode: 'light', accent: 'blue' } }, T.a);
  srv.db.prepare("UPDATE user_settings SET updated_at = ? WHERE user_id = ? AND key = 'theme'").run(new Date(Date.now() + 900).toISOString(), user);
  assert.deepEqual([(await put('red', { chosenAgo: 60_000 })).kept, (await read()).value.accent], [true, 'blue']);
  const next = await put('red', { baseUpdatedAt: (await read()).updatedAt });
  assert.equal(Date.parse(next.updatedAt) - Date.parse((await read()).chosenAt), 500);
});

test('끊긴 동안 남아 있던 요청이 몇 분 뒤에 닿아도, 그 뒤에 고른 것을 덮지 않음', async () => {
  const put = (accent, ago, extra) => call('PUT', '/api/me/settings/theme', { value: { mode: 'light', accent }, chosenAgo: 0, chosenAt: new Date(Date.now() - ago).toISOString(), ...extra }, T.a);
  const base = (await put('blue', 0)).updatedAt;
  await put('pink', 5000, { baseUpdatedAt: base });
  for (const late of [70e3, 600e3]) assert.deepEqual([(await put('green', late, { baseUpdatedAt: base })).kept, late], [true, late]);
});

test('목록(was): 고치기 전에 보던 목록을 함께 보내면 더하고 뺀 것만 지금 값에 얹음. was 가 없는 1.0.97 은 전과 같이 덮음', async () => {
  const put = (value, extra) => call('PUT', '/api/me/settings/favoritePeople', { value, ...extra }, T.a);
  const read = async () => (await call('GET', '/api/me/settings', null, T.a)).settings.favoritePeople;
  await put([1, 2, 3]);
  await put([1, 2, 3, 4]); // 다른 기기가 4 를 더함
  const mine = await put([1, 3, 9], { was: [1, 2, 3] }); // 4 를 모르는 채 2 를 빼고 9 를 더함
  assert.deepEqual([mine.status, mine.value, (await read()).value], [200, [1, 3, 4, 9], [1, 3, 4, 9]]);
  // 같은 것을 다시 보내도(답을 잃음) 그대로: 쓰지도 알리지도 않음
  const other = await ws(T.a2);
  const again = await put([1, 3, 9], { was: [1, 2, 3] });
  assert.deepEqual([again.value, again.updatedAt], [[1, 3, 4, 9], mine.updatedAt]);
  await wait(60);
  assert.deepEqual(other.events.filter((e) => e.type === 'settings.changed'), []);
  other.close();
  assert.deepEqual((await put([5], { was: [] })).value, [1, 3, 4, 9, 5], '보던 것을 모르면 더하기만');
  for (const was of [undefined, null, 'x', {}]) assert.deepEqual((await put([1], { was })).value, [1], '1.0.97');
  // 합치니 한도를 넘으면 쓰지 않고 거절
  const groups = (p, k) => Array.from({ length: k }, (_, i) => ({ id: `${p}${i}`, name: `${p}${i}`, roomIds: [1] }));
  const putG = (value, extra) => call('PUT', '/api/me/settings/chatGroups', { value, ...extra }, T.a);
  await putG(groups('a', 30));
  const big = await putG(groups('b', 30), { was: [] });
  assert.deepEqual([big.status, big.error.code], [400, 'bad_setting']);
  assert.equal((await call('GET', '/api/me/settings', null, T.a)).settings.chatGroups.value.length, 30);
  assert.equal((await putG(groups('b', 30), { was: groups('a', 30) })).value.length, 30, '모두 바꿔 끼움');
});
