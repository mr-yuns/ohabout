// 회사 기본 워크스페이스와 전체 워크스페이스에는 회사 사람이 저절로 들어가요. 그때 "이전 메시지를 볼 수 있게 할까요?"를 아무에게도 묻지 않아요(소유자 결정 D-32·D-33).
// 실제 방 서버(메모리 DB)에 앱의 계층을 붙여요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { N, NEXT, OLD, memory, world } from './support/accountWorld.mjs';

const round = async (list, n = 3) => { for (let i = 0; i < n; i += 1) for (const c of list) await c.vault.sync(); };
const asked = (list) => list.flatMap((c) => c.asks.map((a) => `${c.email} → ${a.userId} ${a.kind}${a.targetId}`));
const holders = (w, space, version = 1) => w.db.prepare('SELECT user_id FROM space_keys WHERE space_id = ? AND version = ? ORDER BY user_id').all(space, version).map((r) => r.user_id);
const ids = (list) => list.map((c) => c.user.id);
const pause = () => new Promise((r) => setTimeout(r, 5)); // 앞뒤의 때(밀리초)가 갈리게

// 첫 사람은 앱 관리자이자 회사 대표, 나머지는 그 사람이 승인한 직원이에요
async function company(t, names) {
  const w = await world(t, { publicEmailDomains: ['public.test'] }), list = [];
  // way: 승인하는 길. 'org' 는 회사 관리자 화면(열쇠를 싣지 않음), 'admin' 은 앱 관리자 화면(전체 워크스페이스 열쇠를 실음), 'none' 은 DB 에서 상태만 바꿈(승인하지 않음)
  w.join = async (key, way = 'org') => {
    const c = w.device(memory()), email = `${key}@example.com`;
    const { user } = await account.signup(c.api, { email, name: key, title: '', password: OLD }, N);
    if (user.status === 'pending' && way === 'none') w.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(user.id);
    else if (user.status === 'pending') await list[0].req(...(way === 'org' ? ['PATCH', `/api/org/users/${user.id}`] : ['POST', `/api/admin/users/${user.id}`]), { status: 'active' });
    c.email = email;
    return c.start(await account.login(c.api, { email, password: OLD }, N));
  };
  for (const name of names) {
    list.push(await w.join(name));
    if (list.length === 1) await list[0].req('POST', `/api/admin/users/${list[0].user.id}`, { orgAdmin: true });
  }
  await round(list);
  w.home = async (c = list[0], body = { name: '한빛팀' }) => (await c.req('PUT', '/api/org/home', body)).homeSpace.id;
  w.everyone = w.db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  return { w, list };
}

test('회사 기본 워크스페이스를 만든 앱이 바로 첫 열쇠를 만들어, 곧이어 들어온 직원에게 아무것도 묻지 않는다', async (t) => {
  for (const way of ['org', 'admin']) {
    const { w, list: [a] } = await company(t, ['owner']);
    const home = await w.home();
    assert.deepEqual(holders(w, home), [a.user.id], '정한 바로 그때');
    const b = await w.join('mate', way);
    await round([b, a]);
    assert.deepEqual(holders(w, home), ids([a, b]), way);
    assert.deepEqual(asked([a, b]), [], way);
  }
});

test('만든 앱이 그 순간 꺼졌으면 다른 앱이 잠시 기다리고, 그 뒤에 들어온 사람의 앱이 먼저 만들었어도 만든 사람은 다시 켤 때 묻지 않고 받는다', async (t) => {
  const { w, list: [a] } = await company(t, ['owner']);
  const { homeSpace: { id: home } } = await a.api('PUT', '/api/org/home', { name: '한빛팀' }); // 앱의 열쇠 층을 거치지 않음: 옛 앱이거나 답을 받기 전에 꺼짐
  const b = await w.join('mate');
  await round([b]);
  assert.deepEqual(holders(w, home), [], '만든 사람의 앱을 먼저 기다려요');
  assert.ok(b.vault.laterAt > Date.now(), '알림이 없어도 다시 맞춰요');
  w.later(16_000);
  await round([b]);
  assert.deepEqual(holders(w, home), ids([a, b]), '만든 사람도 가입이 확인된 직원이라 첫 열쇠에 함께');
  await round([a, b, a]);
  assert.deepEqual(holders(w, home), ids([a, b]));
  assert.deepEqual(asked([a, b]), []);
});

test('함께 쓰던 직원이 있는 회사가 기본 워크스페이스를 정하면(새로 만들거나 있던 팀을 고름) 모두 묻지 않고 받는다', async (t) => {
  for (const pick of [false, true]) {
    const { w, list } = await company(t, ['owner', 'mate', 'third']);
    const [a, b, c] = list;
    const home = pick ? await w.home(a, { spaceId: (await a.req('POST', '/api/spaces', { name: '기획팀' })).space.id }) : await w.home();
    await round([b, c, a]);
    assert.deepEqual(holders(w, home), ids(list));
    assert.deepEqual(asked(list), [], pick ? '있던 팀' : '새로 만듦');
  }
});

test('회사 전용이던 직원을 전체 워크스페이스에 다시 열면 묻지 않고 받는다', async (t) => {
  const { w, list: [a, b] } = await company(t, ['owner', 'mate']);
  await w.home();
  await round([b, a]);
  await a.req('PATCH', '/api/org/settings', { companyOnly: true }); // 있던 b 도 회사 전용이 돼요
  const c = await w.join('third'); // 처음부터 회사 전용
  await round([a, b, c]);
  assert.ok(!holders(w, w.everyone).includes(c.user.id));
  for (const x of [b, c]) await a.req('PATCH', `/api/org/users/${x.user.id}/scope`, { companyOnly: false });
  await round([b, c, a]);
  const { version } = a.vault.spaces.get(w.everyone);
  assert.deepEqual(holders(w, w.everyone, version), ids([a, b, c]));
  assert.deepEqual(asked([a, b, c]), []);
});

// b 가 다시 로그인한 새 화면. how: 쓰던 비밀번호로 로그인하거나('login'), 이메일 번호로 비밀번호를 다시 정해요('mail')
async function again(w, b, how) {
  b.off();
  const c = w.device(how === 'login' ? b.local : memory());
  c.email = b.email;
  if (how === 'login') return c.start(await account.login(c.api, { email: b.email, password: OLD }, N));
  await c.api('POST', '/api/password/recovery/start', { email: b.email });
  return c.start(await account.finishPasswordRecovery(c.api, { email: b.email, code: w.code(b.email), newPassword: NEXT }, N));
}
const status = (w, list, c, value) => list[0].req('POST', `/api/admin/users/${c.user.id}`, { status: value });

test('중지했다 다시 쓰게 한 직원과 이메일로 비밀번호를 다시 정한 직원도, 그 뒤에 정한 회사 기본 워크스페이스를 묻지 않고 받는다', async (t) => {
  for (const how of ['login', 'mail']) for (const first of ['새로 온 사람', '만든 사람']) {
    const { w, list } = await company(t, ['owner', 'mate']), [a, b] = list;
    if (how === 'login') for (const x of ['disabled', 'active']) await status(w, list, b, x);
    const back = await again(w, b, how);
    await round([back, a]);
    const home = first === '만든 사람' ? await w.home() : (await a.api('PUT', '/api/org/home', { name: '한빛팀' })).homeSpace.id;
    if (first !== '만든 사람') { w.later(16_000); await round([back]); }
    await round([back, a, back]);
    assert.deepEqual(holders(w, home), ids([a, back]), `${how} ${first}`);
    assert.deepEqual(asked([a, back]), [], `${how} ${first}`);
  }
});

test('다시 발급한 가입 증명은 그 뒤에 들어간 곳에만 쓴다: 이미 들어가 있던 곳은 열쇠를 받은 적이 없으면 저절로 열리지 않는다', async (t) => {
  for (const how of ['login', 'mail']) {
    const { w, list } = await company(t, ['owner', 'mate']), [a, b] = list;
    b.off();
    const home = await w.home(); // b 는 꺼져 있고 첫 열쇠를 받지 못한 채 구성원이 됨
    w.db.prepare('DELETE FROM space_keys WHERE space_id = ? AND user_id = ?').run(home, b.user.id);
    w.later(1000);
    if (how === 'login') for (const x of ['disabled', 'active']) await status(w, list, b, x);
    const back = await again(w, b, how), { requests } = await a.api('GET', '/api/keys?people=0');
    assert.deepEqual(requests.filter((r) => r.targetId === home).map((r) => [r.userId, r.signupGrant]), [[b.user.id, undefined]], how);
  }
});

// 관리자가 임시 비밀번호를 만들어 줌(그 사람은 로그아웃됨)
const reset = async (list, c) => list[0].api('POST', `/api/admin/users/${c.user.id}/reset-password`, (await account.tempPassword(N)).upload);
const did = { 중지: (w, list, b) => status(w, list, b, 'disabled'), 다시쓰기: (w, list, b) => status(w, list, b, 'active'), 임시: (w, list, b) => reset(list, b) };

test('자리를 비운 동안(중지·임시 비밀번호) 회사 기본 워크스페이스가 정해졌어도, 돌아온 직원은 묻지 않고 받는다. 그사이 중지·임시 비밀번호·메일 재설정이 겹쳐도 처음 폐기한 때부터로 본다', async (t) => {
  // [기본을 정하기 전, 정한 뒤, 돌아오는 길]
  for (const [before, after, how] of [
    [['중지'], ['다시쓰기'], 'login'],
    [['임시'], [], 'mail'],
    [['임시'], ['임시'], 'mail'],
    [['임시'], ['중지', '다시쓰기'], 'mail'],
    [['임시', '중지'], ['다시쓰기', '임시'], 'mail'],
    [['중지', '다시쓰기', '임시'], ['임시'], 'mail'],
  ]) {
    const { w, list } = await company(t, ['owner', 'mate', 'third']), [a, b, c] = list, name = `${before} → 정함 → ${after} → ${how}`;
    b.off();
    for (const x of before) await did[x](w, list, b);
    await pause();
    const home = await w.home();
    await round([a, c]);
    await pause();
    for (const x of after) await did[x](w, list, b);
    const back = await again(w, b, how);
    await round([back, a, c, back]);
    assert.deepEqual([asked([a, c]), holders(w, home)], [[], ids([a, back, c])], name);
  }
});

test('처음 폐기하기 전부터 있던 곳은, 그 뒤에 중지·임시 비밀번호·메일 재설정이 어떤 순서로 겹쳐도 저절로 열리지 않는다', async (t) => {
  for (const [events, how] of [
    [['중지', '다시쓰기'], 'login'],
    [['임시'], 'mail'],
    [['임시', '중지', '다시쓰기'], 'mail'],
    [['중지', '다시쓰기', '임시', '중지', '다시쓰기'], 'mail'],
    // 다시 발급받았지만 열쇠를 받기 전에 또 폐기되면, 그 폐기가 새 기준이에요
    [['중지', '정함', '다시쓰기'], 'mail'],
    [['중지', '정함', '다시쓰기', '임시'], 'mail'],
  ]) {
    const { w, list } = await company(t, ['owner', 'mate', 'third']), [a, b, c] = list;
    b.off();
    let home = null;
    a.hooks.after = (method, path, json) => (/\/spaces\/\d+\/keys\/members/.test(path) ? { ...json, members: json.members.map(({ signupGrant, ...m }) => m) } : json); // 첫 열쇠를 함께 받지 못함
    const set = async () => { home = await w.home(); assert.ok(!holders(w, home).includes(b.user.id)); await pause(); };
    if (!events.includes('정함')) await set();
    for (const x of events) { if (x === '정함') await set(); else await did[x](w, list, b); await pause(); }
    const back = await again(w, b, how), { requests } = await a.api('GET', '/api/keys?people=0');
    assert.deepEqual(requests.filter((r) => r.targetId === home).map((r) => [r.userId, r.signupGrant]), [[b.user.id, undefined]], `${events} ${how}`);
    await round([back, a, c, back]);
    assert.deepEqual(holders(w, home), ids([a, c]), `${events} ${how}`);
  }
});

test('가입을 승인받은 적이 없는 사람은 이메일로 비밀번호를 다시 정하거나 중지했다 다시 써도 회사 기본 워크스페이스를 저절로 받지 못한다', async (t) => {
  const { w, list } = await company(t, ['owner', 'mate']), [a] = list;
  const fakes = []; // 서버 DB 를 고칠 수 있는 사람이 상태만 바꾼 계정들
  for (const [key, how] of [['fake1', ''], ['fake2', 'login'], ['fake3', 'mail']]) {
    let c = await w.join(key, 'none');
    if (how === 'login') for (const x of ['disabled', 'active']) await status(w, list, c, x);
    if (how) c = await again(w, c, how);
    fakes.push(c);
  }
  const home = await w.home();
  await round([...fakes, ...list]);
  assert.deepEqual(holders(w, home), ids(list));
  assert.deepEqual(a.asks.filter((x) => x.targetId === home).map((x) => x.userId).sort(), ids(fakes).sort());
});

test('전체 워크스페이스에서 열쇠를 가진 것이 확인된 사람이어도, 서버 DB 에서 다른 회사의 기본 워크스페이스에 구성원 줄만 끼운 것이면 저절로 받지 못한다', async (t) => {
  const { w, list } = await company(t, ['owner', 'mate']), [a] = list;
  const out = w.device(memory()), email = 'out@public.test';
  const { user } = await account.signup(out.api, { email, name: 'out', title: '', password: OLD }, N);
  if (user.status === 'pending') await a.req('POST', `/api/admin/users/${user.id}`, { status: 'active' });
  await out.start(await account.login(out.api, { email, password: OLD }, N));
  const home = await w.home();
  await round([out, ...list]);
  assert.ok(holders(w, w.everyone).includes(user.id), '전체 워크스페이스의 열쇠는 가짐');
  w.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)').run(home, user.id, new Date().toISOString());
  list.push(await w.join('third')); // 구성원이 바뀌어 서버가 줄을 다시 읽게
  await round([out, ...list, out]);
  assert.deepEqual(holders(w, home), ids(list));
  assert.ok(a.asks.some((x) => x.targetId === home && x.userId === user.id), '사람에게 물음');
});

// b 가 팀을 만들어 members 만 넣고, 공개 채널에 글을 써요
async function team(b, members) {
  const id = (await b.req('POST', '/api/spaces', { name: '인사팀' })).space.id;
  for (const c of members) await b.req('POST', `/api/spaces/${id}/members`, { userId: c.user.id });
  await round([b, ...members]);
  const room = (await b.req('POST', '/api/rooms', { title: '평가', spaceId: id, visibility: 'public' })).room.id;
  await round([b, ...members]);
  await b.req('POST', `/api/rooms/${room}/messages`, { body: '팀 안에서만 한 말' });
  await round([b, ...members]);
  return { id, room };
}
const read = async (c, room) => {
  await c.req('POST', `/api/rooms/${room}/join-public`, {});
  await round([c], 2);
  return (await c.req('GET', `/api/rooms/${room}`)).messages.filter((m) => m.kind === 'chat').map((m) => (m.locked ? `(${m.locked})` : m.body));
};

test('회사 대표는 자기가 구성원인 워크스페이스만 기본으로 고른다: 남의 팀이나 내보내진 팀을 골라 스스로 들어가거나, 내보낸 사람을 돌려놓지 못한다', async (t) => {
  for (const was of [false, true]) { // was: 대표가 그 팀에 있다가 내보내졌는지
    const { w, list: [a, b, c, d] } = await company(t, ['owner', 'mate', 'third', 'fourth']);
    await a.req('PATCH', `/api/org/admins/${b.user.id}`, { sub: true });
    const { id, room } = await team(b, was ? [c, d, a] : [c, d]);
    for (const x of was ? [d, a] : [d]) await b.req('DELETE', `/api/spaces/${id}/members/${x.user.id}`);
    await round([b, c]);
    await b.req('POST', `/api/rooms/${room}/messages`, { body: '내보낸 뒤에 한 말' });
    assert.deepEqual((await a.api('GET', '/api/org')).homeChoices, [], '고를 곳에 없음');
    await assert.rejects(a.req('PUT', '/api/org/home', { spaceId: id }), { status: 404, code: 'no_space', message: '워크스페이스를 찾을 수 없어요.' });
    await round([a, b, c, d, a]);
    assert.deepEqual(w.db.prepare('SELECT user_id FROM space_members WHERE space_id = ? ORDER BY user_id').all(id).map((r) => r.user_id), ids([b, c]));
    assert.equal((await a.api('GET', '/api/org')).homeSpace, null);
    for (const x of [a, d]) await assert.rejects(read(x, room));
  }
});

test('회사 대표가 자기가 구성원인 팀을 고르는 것은 그대로다', async (t) => {
  const { w, list: [a, b, c] } = await company(t, ['owner', 'mate', 'third']);
  const { id, room } = await team(a, [b]);
  assert.deepEqual((await a.api('GET', '/api/org')).homeChoices, [{ id, name: '인사팀' }]);
  await w.home(a, { spaceId: id });
  await round([c, a, b, c]);
  assert.deepEqual(await read(c, room), ['팀 안에서만 한 말']);
  assert.deepEqual(asked([a, b, c]), []);
});

test('기본 워크스페이스를 새로 만든 앱이 첫 열쇠를 가입이 확인된 직원 모두에게 한 번에 잠가, 사람마다 요청하지 않는다', async (t) => {
  const { w, list } = await company(t, ['owner', 'p1', 'p2', 'p3']);
  const fake = await w.join('fake', 'none'), calls = [];
  for (const c of list) c.hooks.before = (method, path) => { calls.push(`${method} ${path}`); };
  const home = await w.home();
  assert.deepEqual(holders(w, home), ids(list), '가입이 확인되지 않은 사람은 빼고');
  await round(list);
  assert.deepEqual(calls.filter((x) => /POST \/api\/keys\/requests$|grants/.test(x)), []);
  await round([fake, list[0]]);
  assert.deepEqual(list[0].asks.filter((x) => x.targetId === home).map((x) => x.userId), [fake.user.id], '확인되지 않은 사람만 물음');
});

test('열쇠를 받을 사람의 목록: 번호는 모두, 잠긴 줄은 마지막 다섯 개만 준다. 구성원마다 번호가 달라도, 워크스페이스와 채널이 같다', async (t) => {
  const { w, list: [a, b, c] } = await company(t, ['owner', 'mate', 'third']), home = await w.home();
  const room = (await a.req('POST', '/api/rooms', { title: '채널', spaceId: home, invite: [b, c].map((x) => ({ userId: x.user.id })) })).room.id;
  await round([a, b, c]);
  for (const [kind, id] of [['space', home], ['room', room]]) {
    // 번호를 열두 개로 늘려요: b 는 짝수만, c 는 없음. 채널에는 받는 사람이 없는 옛 줄(0)도 있어요
    const table = `${kind}_keys`, one = w.db.prepare(`SELECT * FROM ${table} WHERE ${kind}_id = ? AND user_id = ?`).get(id, a.user.id);
    w.db.prepare(`DELETE FROM ${table} WHERE ${kind}_id = ?`).run(id);
    const put = w.db.prepare(`INSERT INTO ${table} (${kind}_id, version, user_id, wrapped, created_by, sig, prev, proof, held, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, 'x')`);
    for (let v = 12; v > 0; v -= 1) {
      put.run(id, v, a.user.id, `a${v}`, a.user.id, one.sig, v - 1, 'h'.repeat(43));
      if (v % 2 === 0) put.run(id, v, b.user.id, `b${v}`, v === 2 ? c.user.id : a.user.id, one.sig, v - 1, null);
      if (kind === 'room') put.run(id, v, 0, `0${v}`, a.user.id, one.sig, v - 1, null);
    }
    w.db.prepare(`UPDATE ${kind}s SET key_version = 12, key_stale = 0 WHERE id = ?`).run(id);
    const row = (key, v, by = a.user.id) => ({ version: v, wrapped: `${key}${v}`, by, sig: one.sig, prev: v - 1, proof: '' });
    const seen = async (query) => (await a.api('GET', `/api/${kind}s/${id}/keys/members${query}`)).members.map(({ userId, has, rows, held }) => ({ userId, has, rows, held })).sort((x, y) => x.userId - y.userId);
    const all = Array.from({ length: 12 }, (_, i) => i + 1), even = all.filter((v) => v % 2 === 0);
    const want = [
      { userId: a.user.id, has: all, rows: all.slice(-5).map((v) => row('a', v)), held: 'h'.repeat(43) },
      { userId: b.user.id, has: even, rows: even.slice(-5).map((v) => row('b', v)), held: undefined },
      { userId: c.user.id, has: [], rows: [], held: undefined },
    ];
    assert.deepEqual(await seen('?evidence=1'), want, kind);
    assert.deepEqual(await seen(''), want.map(({ userId, has }) => ({ userId, has, rows: undefined, held: undefined })), kind);
    // who: 다섯 줄 밖의 번호를 건넨 사람(c)까지 거슬러 올라감
    assert.deepEqual(await seen(`?evidence=1&who=${b.user.id}`), want, kind);
    assert.deepEqual(await seen(`?evidence=1&who=${a.user.id}`), want.slice(0, 1), kind);
  }
});

test('가입이 확인됐다는 표시(signupGrant)는 새 번호를 만들 때만 목록에 싣는다: 임시 비밀번호를 받은 동료를 짐작하지 못하게', async (t) => {
  const { w, list: [a, b, c] } = await company(t, ['owner', 'mate', 'third']);
  const { homeSpace: { id: home } } = await a.api('PUT', '/api/org/home', { name: '한빛팀' });
  const marked = async (x = a) => (await x.api('GET', `/api/spaces/${home}/keys/members?evidence=1`)).members.filter((m) => m.signupGrant).map((m) => m.userId);
  assert.deepEqual(await marked(), ids([a, b, c]), '첫 번호를 만들 때');
  a.hooks.after = (method, path, json) => (/keys\/members/.test(path) ? { ...json, members: json.members.map(({ signupGrant, ...m }) => m) } : json); // 첫 열쇠를 a 만 받음
  w.later(16_000);
  await a.vault.sync();
  a.hooks = {};
  assert.deepEqual(holders(w, home), [a.user.id]);
  assert.deepEqual(await marked(c), [], '지금 번호를 쓰는 동안');
  w.db.prepare('UPDATE spaces SET key_stale = 1 WHERE id = ?').run(home);
  assert.deepEqual(await marked(), ids([b, c]), '번호를 바꿔야 할 때');
});

test('서버 시계가 뒤로 가도 새 워크스페이스와 채널을 15초 넘게 기다리게 하지 않는다', async (t) => {
  const { w, list: [a, b] } = await company(t, ['owner', 'mate']);
  await a.api('PUT', '/api/org/home', { name: '한빛팀' });
  await a.api('POST', '/api/rooms', { title: '새 채널', invite: [{ userId: b.user.id }] });
  w.later(-3_600_000);
  const { spaces, rooms } = await b.api('GET', '/api/keys?people=0');
  assert.deepEqual([spaces.find((x) => x.orgHome).fresh, rooms[0].fresh], [15_000, 15_000]);
});

test('구성원이 서버가 한 번에 받는 수(2,000명)보다 많아도 첫 열쇠를 만든다: 나는 꼭 넣고, 넘친 사람은 요청으로 받게 남긴다', async (t) => {
  const { w, list: [a, b] } = await company(t, ['owner', 'mate']);
  let sent = null;
  a.hooks.after = (method, path, json) => {
    if (!/\/spaces\/\d+\/keys\/members/.test(path)) return json;
    const mate = json.members.find((m) => m.userId === b.user.id), mine = json.members.find((m) => m.userId === a.user.id);
    return { ...json, members: [mate, ...Array.from({ length: 2100 }, (_, i) => ({ ...mate, userId: 1000 + i })), mine] }; // 목록의 맨 뒤에 내가 있음
  };
  a.hooks.before = (method, path, body) => {
    if (method !== 'POST' || !/\/spaces\/\d+\/keys$/.test(path)) return;
    sent = { n: body.keys.length, bytes: JSON.stringify(body).length, me: body.keys.some((k) => k.userId === a.user.id) };
    body.keys = body.keys.filter((k) => k.userId < 1000); // 꾸민 사람은 서버에 없어요
  };
  const home = await w.home();
  assert.deepEqual([sent.n, sent.me, sent.bytes < 1_000_000], [2000, true, true], `${sent.bytes}바이트`);
  assert.deepEqual(holders(w, home), ids([a, b]));
});
