// 열쇠를 기다리는 앱끼리 서로를 깨워 요청을 끝없이 되풀이하지 않아요(S2P-09). 정말 새로운 소식(새 요청, 바뀐 요청, 다시 켠 앱)은 그대로 닿아요.
// 실제 방 서버(메모리 DB)와 실시간 연결에 앱의 열쇠 계층을 붙이고, 가만히 둔 동안의 요청을 세요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { KeyVault } from '../core/keys.mjs';
import { KeyVault as OldVault } from '../../server/test/support/keys-old-app.mjs';
import { N, NEXT, OLD, memory, world } from './support/accountWorld.mjs';
import { until as till } from './support/until.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const POST = 'POST /api/keys/requests', GET = 'GET /api/keys';

// 켜 둔 앱 하나: 실시간 알림을 받아 앱처럼 스스로 맞추고, 보낸 요청과 받은 알림을 적어요. Vault: 업데이트하지 않은 앱이면 OldVault
async function live(t, w, c, Vault = KeyVault) {
  const app = { c, calls: [], heard: [] };
  const api = async (method, path, body) => { app.calls.push(`${method} ${path.split('?')[0]}`); return c.api(method, path, body); };
  const v = (app.vault = new Vault({ api, delayMs: 5, jitterMs: 10, lookMs: 0 }));
  app.asks = [];
  v.on('ask', (a) => app.asks.push(a));
  v.on('problem', () => {});
  const me = structuredClone({ ...c.vault.me }); // 잠그면 열쇠 값이 지워져요
  c.vault.lock();
  v.open({ userId: me.userId, serverId: (await c.api('GET', '/api/health')).serverId, publicKey: me.publicKey, privateKey: me.privateKey, signPublicKey: me.signPublicKey, signKey: me.signKey, ...(c.local ? { local: c.local } : {}) });
  app.connect = () => new Promise((resolve) => {
    const s = (app.socket = new WebSocket(`${w.base.replace('http', 'ws')}/ws`));
    s.onopen = () => s.send(JSON.stringify({ type: 'auth', token: c.token, proto: 3 }));
    s.onmessage = ({ data }) => { const m = JSON.parse(data); if (String(m.type).startsWith('keys.')) app.heard.push(m); v.onServerMessage(m); if (m.type === 'hello') resolve(app); };
  });
  app.reconnect = async () => { const s = app.socket; await new Promise((r) => { s.onclose = r; s.close(); }); return app.connect(); }; // 껐다 켠 것과 같은 알림을 받아요
  app.off = () => { app.socket?.close(); v.lock(); };
  t.after(() => app.off());
  app.count = (what) => app.calls.filter((x) => x === what).length;
  return app.connect();
}

// 열쇠를 가진 사람(owner)은 꺼져 있고, 같은 회사의 사람들이 승인 없이 들어와 전체 워크스페이스 열쇠를 기다려요. held: 앞으로 볼 곳
async function waiting(t, names, Vaults = []) {
  const w = await world(t, { publicEmailDomains: ['public.test'] });
  w.join = async (key, approved = false) => {
    const c = w.device(memory()), email = `${key}@example.com`;
    const { user } = await account.signup(c.api, { email, name: key, title: '', password: OLD }, N);
    if (approved) await w.owner.api('POST', `/api/admin/users/${user.id}`, { status: 'active' }); // 정식 승인: 구성원의 앱이 묻지 않고 건네요
    else if (user.status === 'pending') w.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(user.id); // 서명된 가입 증명이 없어 사람의 확인을 기다려요
    c.email = email;
    return c.start(await account.login(c.api, { email, password: OLD }, N));
  };
  w.owner = await w.join('owner');
  w.space = w.db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  const apps = [];
  for (const [i, name] of names.entries()) apps.push(await live(t, w, await w.join(name), Vaults[i]));
  await till(() => apps.every((a) => a.count(POST)), '첫 요청');
  await wait(400);
  return { w, apps };
}
const clear = (apps) => { for (const a of apps) { a.calls.length = 0; a.heard.length = 0; } };
const sum = (apps, what) => apps.reduce((n, a) => n + a.count(what), 0);

for (const [name, Vaults] of [['지금 앱 둘', [KeyVault, KeyVault]], ['지금 앱 셋', [KeyVault, KeyVault, KeyVault]], ['업데이트하지 않은 앱 둘', [OldVault, OldVault]], ['옛 앱 둘과 지금 앱', [OldVault, KeyVault, OldVault]]]) {
  test(`${name}이 같은 워크스페이스를 기다리며 가만히 있으면 아무 요청도 보내지 않는다`, async (t) => {
    const { apps } = await waiting(t, Vaults.map((_, i) => `mate${i}`), Vaults);
    clear(apps);
    await wait(1500);
    assert.deepEqual([sum(apps, POST), sum(apps, GET)], [0, 0]);
  });
}

test('옛 서버(부를 때마다 모두에게 알림)에 붙어도 지금 앱은 이미 한 요청을 되풀이하지 않아, 상대가 옛 앱이어도 멈춘다', async (t) => {
  for (const Vaults of [[KeyVault, KeyVault], [KeyVault, OldVault]]) {
    const { w, apps } = await waiting(t, ['mate0', 'mate1'], Vaults);
    // 옛 서버 흉내: 요청이 닿을 때마다 상대에게 keys.request 를 보내요
    for (const a of apps) a.c.hooks.after = (method, path) => { if (`${method} ${path}` === POST) for (const b of apps) if (b !== a) b.vault.onServerMessage({ type: 'keys.request', kind: 'space', targetId: w.space, userId: a.c.user.id }); };
    apps[1].vault.sync(); // 하나가 다시 맞춰 옛 서버가 상대를 깨움
    apps[0].vault.onServerMessage({ type: 'keys.request', kind: 'space', targetId: w.space, userId: apps[1].c.user.id });
    await wait(500);
    clear(apps);
    await wait(1000);
    assert.deepEqual([sum(apps, POST), sum(apps, GET)], [0, 0], Vaults[1] === OldVault ? '상대가 옛 앱' : '둘 다 지금 앱');
  }
});

test('필요한 알림은 그대로: 새로 들어온 사람, 나중에 켠 구성원의 앱, 못 쓰는 줄, 새 번호', async (t) => {
  const { w, apps: [a, b] } = await waiting(t, ['mate0', 'mate1']);
  // 구성원의 앱이 나중에 켜짐: 기다리던 두 사람을 모두 봄
  const owner = await live(t, w, w.owner);
  await till(() => owner.asks.length === 2, '켠 앱이 기다리던 두 사람을 물음');
  // 새로 들어온 사람: 켜져 있는 구성원에게 닿음
  const c = await live(t, w, await w.join('mate2'));
  await till(() => owner.asks.length === 3, '새로 들어온 사람');
  // 승인하면 받고, 받은 줄이 못 쓰는 것이라 지웠으면 내용이 처음과 같아도 다시 알려 다시 물음
  const asksOf = (x) => owner.asks.filter((q) => q.userId === x.c.user.id);
  owner.vault.answer(asksOf(a)[0].id, 'grant');
  await till(() => a.vault.spaceKeys.get(w.space)?.has(1), '승인받은 사람이 열쇠를 받음');
  await a.c.api('POST', '/api/keys/requests', { kind: 'space', targetId: w.space, broken: [1] });
  await till(() => asksOf(a).length === 2, '다시 달라는 요청');
  // 새 번호가 생김: 기다리는 사람의 빠진 번호가 늘어 다시 알림
  clear([owner]);
  w.db.prepare('UPDATE spaces SET key_stale = 1 WHERE id = ?').run(w.space);
  await owner.vault.sync();
  await till(() => owner.heard.some((m) => m.type === 'keys.request' && m.userId === b.c.user.id), '새 번호가 빠진 사람');
});

test('기다리던 사람이 다른 팀에 들어가 새로 볼 수 있게 된 구성원에게도 알린다(요청의 내용은 그대로)', async (t) => {
  for (const Vault of [KeyVault, OldVault]) {
    const { w, apps: [a, b] } = await waiting(t, ['mate0', 'mate1'], [Vault, Vault]);
    // 회사가 다르면 전체 워크스페이스의 요청이 보이지 않아요
    w.db.prepare("UPDATE users SET email = 'owner@else.test', is_admin = 0, org_admin = 1 WHERE id = ?").run(w.owner.user.id);
    const { space: company } = await w.owner.api('POST', '/api/spaces', { name: '회사' });
    const { space } = await w.owner.api('POST', '/api/spaces', { name: '함께', parentId: company.id, project: true });
    const owner = await live(t, w, w.owner);
    b.vault.scheduleSync();
    await wait(300);
    assert.equal(owner.asks.length, 0, '회사가 다르면 보이지 않음');
    clear([owner, a, b]);
    await w.owner.api('POST', `/api/spaces/${space.id}/members`, { userId: a.c.user.id });
    await till(() => owner.heard.some((m) => m.type === 'keys.request' && m.targetId === w.space && m.userId === a.c.user.id), '새로 볼 수 있게 된 구성원');
    await wait(300);
    clear([owner, a, b]);
    await wait(500);
    assert.deepEqual([sum([a, b], POST), owner.heard.length], [0, 0], '그 뒤로는 조용함');
  }
});

test('거절당한 사람이 비밀번호를 다시 정해 새 열쇠로 요청하면 다시 알린다', async (t) => {
  const { w, apps: [a] } = await waiting(t, ['mate0']);
  const owner = await live(t, w, w.owner);
  await till(() => owner.asks.length === 1, '물음');
  owner.vault.answer(owner.asks[0].id, 'deny');
  await wait(200);
  clear([owner]);
  a.off();
  await a.c.api('POST', '/api/password/recovery/start', { email: a.c.email });
  const next = w.device(memory());
  await next.start(await account.finishPasswordRecovery(next.api, { email: a.c.email, code: w.code(a.c.email), newPassword: NEXT }, N));
  await till(() => owner.heard.some((m) => m.type === 'keys.request' && m.userId === a.c.user.id), '새 열쇠의 요청');
});

test('알림을 받고도 건네지 못했으면(연결 문제) 다음 알림을 기다리지 않고 스스로 다시 건넨다', async (t) => {
  const { w } = await waiting(t, []);
  const owner = await live(t, w, w.owner);
  let fails = 0;
  w.owner.hooks.before = (method, path) => { if (`${method} ${path}` === 'POST /api/keys/grants' && !fails++) throw new Error('끊김'); };
  const a = await live(t, w, await w.join('mate0', true));
  await till(() => fails === 1, '첫 건네기');
  await till(() => owner.vault.laterAt > Date.now(), '다시 맞출 때를 잡아 둠');
  await till(() => a.vault.spaceKeys.get(w.space)?.has(1), '다시 건넴');
});

// 구성원의 앱(owner)이 첫 건네기에 실패한 채로 두고, 가입이 확인된 사람이 기다려요. tries: owner 가 스스로 다시 한 횟수
async function failedGrant(t, Vault, tries) {
  const { w } = await waiting(t, []), owner = await live(t, w, w.owner, Vault);
  owner.vault.missTries = tries;
  let fails = 0;
  w.owner.hooks.before = (method, path) => { if (`${method} ${path}` === 'POST /api/keys/grants' && !fails++) throw new Error('끊김'); };
  const a = await live(t, w, await w.join('mate0', true));
  await till(() => fails > 0 || owner.asks.length, '알림이 닿음');
  if (owner.asks.length) owner.vault.answer(owner.asks[0].id, 'grant'); // 아주 옛 앱은 가입 확인을 몰라 사람에게 물어요
  await till(() => fails > 0, '첫 건네기');
  await wait(300);
  return { w, owner, a };
}
const got = (w, a) => !!a.vault.spaceKeys.get(w.space)?.has(1);
for (const [name, Vault, tries] of [['업데이트하지 않은 앱', OldVault, 0], ['스스로 다시 하는 다섯 번을 다 쓴 앱', KeyVault, 5]]) {
  test(`구성원(${name})이 건네다 실패했어도, 기다리는 사람이 1분 뒤에 앱을 다시 켜면 다시 알려 받는다`, async (t) => {
    const { w, a, owner } = await failedGrant(t, Vault, tries);
    w.later(61_000);
    await a.reconnect();
    await till(() => got(w, a) || owner.asks.length === 2, '다시 알림');
    if (!got(w, a)) owner.vault.answer(owner.asks[1].id, 'grant'); // 아주 옛 앱은 실패한 승인을 남겨 두지 않아 다시 물어요
    await till(() => got(w, a), '다시 알려 받음');
  });
}

test('같은 요청을 아무리 되풀이해도 구성원에게는 1분에 한 번만 알린다. 서버 시계가 뒤로 가도 멈추지 않는다', async (t) => {
  const { w, apps: [a] } = await waiting(t, ['mate0']), owner = await live(t, w, w.owner);
  const ask = async (n) => { for (let i = 0; i < n; i += 1) await a.c.api('POST', '/api/keys/requests', { kind: 'space', targetId: w.space }); await wait(100); };
  const told = () => owner.heard.filter((m) => m.type === 'keys.request').length;
  await ask(1);
  clear([owner]);
  await ask(20);
  assert.equal(told(), 0, '1분 안');
  w.later(61_000);
  await ask(20);
  assert.equal(told(), 1, '1분이 지남: 한 번만');
  w.later(30_000);
  await ask(20);
  w.later(29_000);
  await ask(20);
  assert.equal(told(), 1, '다시 알린 때부터 1분');
  w.later(-3_600_000);
  await ask(20);
  assert.equal(told(), 2, '시계가 뒤로 감: 한 시간을 기다리지 않음');
});

for (const [name, Vaults] of [['지금 앱 셋', [KeyVault, KeyVault, KeyVault]], ['업데이트하지 않은 앱 셋', [OldVault, OldVault, OldVault]], ['섞인 셋', [OldVault, KeyVault, OldVault]]]) {
  test(`1분이 지나 하나가 다시 켜져도, 기다리는 ${name}은 한 번씩만 돌고 다시 조용해진다`, async (t) => {
    const { w, apps } = await waiting(t, Vaults.map((_, i) => `mate${i}`), Vaults);
    for (let i = 0; i < 2; i += 1) {
      w.later(61_000);
      clear(apps);
      await apps[0].reconnect();
      await wait(700);
      for (const x of apps) assert.ok(x.heard.filter((m) => m.type === 'keys.request').length <= apps.length - 1, '한 사람의 요청은 한 번만 들음');
      clear(apps);
      await wait(1200);
      assert.deepEqual([sum(apps, POST), sum(apps, GET)], [0, 0]);
    }
  });
}

// 기다리는 사람을 owner 가 [승인]하는데, 바로 이어진 목록 읽기(또는 what)가 fails 번 실패해요
async function approveFails(t, fails, what = 'GET /api/keys?') {
  const { w, apps: [a] } = await waiting(t, ['mate0']), owner = await live(t, w, w.owner);
  await till(() => owner.asks.length === 1, '물음');
  await wait(300);
  let n = 0;
  w.owner.hooks.before = (method, path) => { if (`${method} ${path}`.startsWith(what) && n < fails) { n += 1; throw new Error('끊김'); } };
  owner.vault.answer(owner.asks[0].id, 'grant');
  await till(() => n === 1, '첫 읽기');
  await wait(50);
  return { w, a, owner };
}

for (const [name, what] of [['목록을 읽지', 'GET /api/keys?'], ['건네지', 'POST /api/keys/grants']]) test(`[승인]을 누른 순간 ${name} 못했어도 앱이 다시 묻지 않고 스스로 다시 건넨다`, async (t) => {
  const { w, a, owner } = await approveFails(t, 1, what);
  await till(() => got(w, a), '다시 건넴');
  assert.deepEqual([owner.asks.length, [...owner.vault.asks.values()].filter((x) => x.type === 'grant').length], [1, 0], '한 번만 물었고, 건넨 뒤에는 승인을 남겨 두지 않음');
});

test('맞추기가 실패한 뒤에 로그아웃하거나 계정이 바뀌면, 앞 계정의 일을 다시 하지 않는다', async (t) => {
  const { owner: { vault: v } } = await approveFails(t, 1);
  assert.ok(v.laterTimer, '다시 할 때를 잡아 둠');
  v.lock();
  assert.equal(v.laterTimer, null);
  // 읽는 도중에 계정이 바뀜: 앞 계정의 읽기가 뒤늦게 실패해도 새 계정에는 잡지 않음
  const { w, apps: [b] } = await waiting(t, ['mate0']);
  let fail;
  b.c.hooks.before = (method, path) => (method === 'GET' && path.startsWith('/api/keys?') && !fail ? new Promise((_, no) => { fail = no; }) : undefined);
  const vault = b.vault, me = structuredClone({ ...vault.me }), run = vault.sync();
  await till(() => fail, '읽는 중');
  const { serverId } = await b.c.api('GET', '/api/health');
  vault.lock();
  vault.open({ ...me, serverId });
  const tries = vault.missTries;
  fail(new Error('끊김'));
  await assert.rejects(run);
  assert.deepEqual([vault.laterTimer, vault.missTries], [null, tries]);
  assert.ok(w.space);
});

test('서버가 계속 답하지 않으면 다섯 번까지만 스스로 다시 한다', async (t) => {
  const { owner: { vault } } = await approveFails(t, Infinity);
  for (let i = 0; i < 10; i += 1) { clearTimeout(vault.laterTimer); vault.laterTimer = null; await vault.sync().catch(() => {}); }
  assert.equal(vault.laterTimer, null);
});

test('맞추기를 여덟 번 이어 하는 동안 마지막에 온 알림을 버리지 않는다', async (t) => {
  const { w } = await waiting(t, []), { vault } = w.owner;
  let n = 0;
  w.owner.hooks.after = (method, path, json) => { if (method === 'GET' && path.startsWith('/api/keys?') && ++n <= 8) vault.sync(); return json; };
  await vault.sync();
  assert.equal(n, 8);
  assert.ok(vault.laterAt > Date.now(), '여덟째를 읽은 뒤에 온 알림을 다시 읽을 때를 잡아 둠');
});
