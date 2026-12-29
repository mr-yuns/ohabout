// 보안 검토 4: 설정 파일(config.json)의 로그인 토큰을 키체인(safeStorage)으로 잠가 두는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfigSecrets, isSealed, viewValue, SEALED_HEAD } from '../electron/configSecrets.mjs';
import { LeftLogins } from '../electron/leftLogins.mjs';

// 키체인 대신 쓰는 가짜(글자를 뒤섞어 평문이 그대로 남지 않게). fail 이면 풀기를 거절(키체인 접근 거절과 같음).
function fakeSafe({ available = true, fail = false } = {}) {
  const flip = (buf) => Buffer.from([...buf].map((b) => b ^ 0x5a));
  return {
    isAsyncEncryptionAvailable: async () => available,
    getSelectedStorageBackend: () => 'unknown',
    encryptStringAsync: async (text) => flip(Buffer.from(String(text), 'utf8')),
    decryptStringAsync: async (buf) => { if (fail) throw new Error('denied'); return { result: flip(buf).toString('utf8'), shouldReEncrypt: false }; },
  };
}

const dir = mkdtempSync(join(tmpdir(), 'ohabout-config-'));
globalThis.__ohaboutFakeSafe = fakeSafe();
registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'electron' ? { url: 'ohabout-test:electron-safe', shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    return url === 'ohabout-test:electron-safe'
      ? { format: 'module', source: `export const app = { getPath: () => ${JSON.stringify(dir)}, isPackaged: false, whenReady: () => Promise.resolve() }; export const safeStorage = globalThis.__ohaboutFakeSafe;`, shortCircuit: true }
      : next(url, context);
  },
});

test('예전 판의 평문 토큰은 켤 때 잠가 다시 쓰고, 새 토큰은 평문으로 디스크에 남지 않음(메모리에서는 그대로 씀)', async () => {
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: 'http://localhost:4610', token: 'tok-AAAA', accounts: [{ id: 'a', userId: 1, token: 'tok-BBBB' }, { id: 'b', userId: 2 }] }));
  const { store } = await import('../electron/store.mjs');
  assert.equal(store.get('token'), 'tok-AAAA');
  const r = await store.openSecrets();
  assert.deepEqual([r.plain, r.failed], [2, 0]);
  const disk = () => readFileSync(join(dir, 'config.json'), 'utf8');
  assert.ok(!disk().includes('tok-AAAA') && !disk().includes('tok-BBBB'), '평문 토큰이 남지 않음');
  const saved = JSON.parse(disk());
  assert.ok(isSealed(saved.token) && isSealed(saved.accounts[0].token));
  assert.equal(saved.accounts[1].token, undefined); // 토큰 없는 항목은 그대로
  assert.equal(saved.serverUrl, 'http://localhost:4610'); // 다른 값은 그대로
  assert.equal(store.get('token'), 'tok-AAAA');
  assert.equal(store.get('accounts')[0].token, 'tok-BBBB');
  // 새 로그인: 잠그기 전에는 칸을 비워 쓰고, 잠근 뒤 다시 씀
  store.set('token', 'tok-CCCC');
  assert.ok(!disk().includes('tok-CCCC'));
  await store.settled();
  assert.ok(!disk().includes('tok-CCCC') && isSealed(JSON.parse(disk()).token));
  assert.equal(store.get('token'), 'tok-CCCC');
  // 다른 설정을 바꿔도 토큰은 잠근 채
  store.set('lastEmail', 'me@example.com');
  await store.settled();
  assert.ok(isSealed(JSON.parse(disk()).token));
});

test('잠가 둔 토큰은 다음에 켤 때 풀리고, 풀지 못하면 지우지 않고 로그인하지 않은 것으로 보임', async () => {
  const seed = createConfigSecrets(fakeSafe());
  const data = { token: 'tok-1', accounts: [{ id: 'a', token: 'tok-2' }] };
  const { out, pending } = seed.diskCopy(data);
  assert.deepEqual([out.token, out.accounts[0].token], ['', '']); // 아직 잠그지 못한 값은 비워 씀
  await seed.seal(pending);
  const disk = seed.diskCopy(data).out;
  assert.ok(isSealed(disk.token) && disk.token.startsWith(SEALED_HEAD) && !disk.token.includes('tok-1'));
  // 다음 켬: 풀림
  const next = createConfigSecrets(fakeSafe());
  const opened = structuredClone(disk);
  assert.deepEqual(await next.openAll(opened), { plain: 0, opened: 2, failed: 0 });
  assert.deepEqual([opened.token, opened.accounts[0].token], ['tok-1', 'tok-2']);
  assert.equal(next.diskCopy(opened).out.token, disk.token); // 다시 쓸 때 같은 잠근 값(다시 잠그지 않음)
  // 키체인 접근을 거절함: 잠긴 값을 그대로 두고, 화면에는 빈 토큰
  const warns = [];
  const denied = createConfigSecrets(fakeSafe({ fail: true }), { warn: (m) => warns.push(m) });
  const kept = structuredClone(disk);
  assert.deepEqual(await denied.openAll(kept), { plain: 0, opened: 0, failed: 2 });
  assert.equal(kept.token, disk.token);
  assert.equal(viewValue('token', kept.token), '');
  assert.equal(viewValue('accounts', kept.accounts)[0].token, '');
  assert.equal(denied.diskCopy(kept).out.token, disk.token); // 디스크에서도 지우지 않음
  assert.ok(warns.length >= 1);
});

test('키체인을 쓸 수 없는 Mac 은 예전처럼 평문(0600)으로 두고 앱 기록에 한 번 남김', async () => {
  const warns = [];
  const off = createConfigSecrets(fakeSafe({ available: false }), { warn: (m) => warns.push(m) });
  const data = { token: 'tok-9' };
  const first = off.diskCopy(data);
  assert.deepEqual(first.pending, ['tok-9']); // 확인 전에는 비워 씀
  await off.seal(first.pending);
  assert.equal(off.mode(), 'off');
  assert.equal(off.diskCopy(data).out.token, 'tok-9');
  await off.seal(['tok-9']);
  assert.equal(warns.length, 1);
  // safeStorage 가 없는 경우(시험의 가짜 Electron 등)도 같음
  const none = createConfigSecrets(undefined);
  await none.seal(['x']);
  assert.equal(none.diskCopy({ token: 'x' }).out.token, 'x');
  // 화면에 돌려주는 값: 평문은 그대로
  assert.equal(viewValue('token', 'tok-9'), 'tok-9');
  assert.equal(viewValue('serverUrl', 'ss1:abc'), 'ss1:abc'); // 토큰이 아닌 칸은 건드리지 않음
});

// 끊긴 채 로그아웃한 로그인(leftLogins)도 서버에서 끝날 때까지 살아 있는 토큰이라 똑같이 잠가요
const SERVER = 'https://room.example.com';
const leftOf = (store, post) => new LeftLogins({ read: () => store.raw('leftLogins'), write: (list) => store.set('leftLogins', list), post, later: () => ({ failed() {}, done() {}, stop() {} }) });

test('끊긴 채 로그아웃한 로그인도 평문으로 디스크에 남지 않고, 껐다 켠 뒤 서버에서 끝나면 지워짐', async () => {
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, token: '', leftLogins: [{ serverUrl: SERVER, token: 'left-OLD' }] }));
  const disk = () => readFileSync(join(dir, 'config.json'), 'utf8');
  const { store } = await import('../electron/store.mjs?left-1');
  await store.openSecrets();
  assert.ok(!disk().includes('left-OLD'), '앞 판이 평문으로 적은 것도 켤 때 잠금');
  await leftOf(store, async () => { throw new Error('offline'); }).end({ serverUrl: SERVER, token: 'left-NEW' });
  assert.ok(!disk().includes('left-NEW'), '잠그기 전에도 평문은 쓰지 않음');
  await store.settled();
  const saved = JSON.parse(disk()).leftLogins;
  assert.equal(saved.length, 2);
  assert.ok(saved.every((s) => isSealed(s.token) && s.serverUrl === SERVER) && !disk().includes('left-'));
  // 껐다 켬
  const { store: next } = await import('../electron/store.mjs?left-2');
  await next.openSecrets();
  const sent = [];
  await leftOf(next, async (s) => { sent.push(s.token); return 200; }).flush();
  await next.settled();
  assert.deepEqual(sent, ['left-OLD', 'left-NEW']);
  assert.deepEqual(JSON.parse(disk()).leftLogins, []);
});

test('아직 풀지 못한 로그인은 보내지도 지우지도 않고, 새로 적어도 그대로 두었다가 풀리면 끝냄', async () => {
  const seed = createConfigSecrets(fakeSafe());
  await seed.seal(['left-1']);
  const locked = seed.diskCopy({ leftLogins: [{ serverUrl: SERVER, token: 'left-1' }] }).out.leftLogins;
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, leftLogins: [...locked, { serverUrl: SERVER, token: '' }] }));
  const disk = () => JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).leftLogins;
  // 앱을 켰지만 아직 openSecrets 가 풀지 못함
  const { store } = await import('../electron/store.mjs?left-3');
  const sent = [];
  let online = false;
  const left = leftOf(store, async (s) => { sent.push(s.token); if (!online) throw new Error('offline'); return 200; });
  await left.flush();
  assert.deepEqual([sent, disk()[0]], [[], locked[0]]);
  assert.deepEqual(store.get('leftLogins').map((s) => s.token), ['', ''], '밖으로는 빈 글자');
  await left.end({ serverUrl: SERVER, token: 'left-2' });
  await store.settled();
  assert.deepEqual([disk().length, disk()[0]], [2, locked[0]], '빈 칸만 버리고 잠긴 것은 그대로');
  // 풀린 뒤
  await store.openSecrets();
  online = true;
  sent.length = 0;
  await left.flush();
  assert.deepEqual([sent, disk()], [['left-1', 'left-2'], []]);
});

test('키체인을 쓸 수 없는 Mac 은 로그아웃한 로그인을 디스크에 남기지 않음(켜져 있는 동안만 다시 끝냄)', async () => {
  const off = createConfigSecrets(fakeSafe({ available: false }));
  const data = { token: 'tok-9', leftLogins: [{ serverUrl: SERVER, token: 'left-9' }] };
  await off.seal(off.diskCopy(data).pending);
  assert.deepEqual(off.diskCopy(data), { out: { token: 'tok-9', leftLogins: [{ serverUrl: SERVER, token: '' }] }, pending: [] });
  assert.equal(data.leftLogins[0].token, 'left-9');
});

test('새 토큰 하나를 잠그지 못해도 이미 잠가 둔 다른 로그인은 평문으로 되돌아가지 않음', async () => {
  let broken = false;
  const safe = fakeSafe();
  const was = safe.encryptStringAsync;
  safe.encryptStringAsync = async (text) => { if (broken) throw new Error('denied'); return was(text); };
  const s = createConfigSecrets(safe);
  const data = { token: '', accounts: [{ id: 'a', token: 'tok-OLD' }], leftLogins: [{ serverUrl: SERVER, token: 'left-OLD' }] };
  await s.seal(s.diskCopy(data).pending);
  broken = true;
  data.token = 'tok-NEW';
  await s.seal(s.diskCopy(data).pending);
  const { out } = s.diskCopy(data);
  assert.equal(out.token, 'tok-NEW', '새 로그인은 끊기지 않게 평문으로 둠');
  assert.ok(isSealed(out.accounts[0].token) && isSealed(out.leftLogins[0].token));
});

test('풀지 못한 계정: 다른 계정을 넣고 빼도 잠긴 토큰이 지워지지 않고, 그 계정을 빼면 풀린 뒤 서버의 로그인도 끝냄', async () => {
  const { savedAccounts } = await import('../electron/savedAccounts.mjs');
  const seed = createConfigSecrets(fakeSafe());
  await seed.seal(['tok-A', 'tok-B']);
  const { accounts } = seed.diskCopy({ accounts: [{ id: 'a', userId: 1, serverUrl: SERVER, token: 'tok-A' }, { id: 'b', userId: 2, serverUrl: SERVER, token: 'tok-B' }] }).out;
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, accounts }));
  const disk = () => JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
  const { store } = await import('../electron/store.mjs?acc-1'); // 아직 풀지 못함
  const saved = savedAccounts(store);
  assert.deepEqual(saved.list().map((a) => [a.id, a.token]), [['a', ''], ['b', '']], '밖으로는 빈 글자');
  saved.put({ id: 'c', userId: 3, serverUrl: SERVER, token: 'tok-C' });
  saved.drop('c');
  await store.settled();
  assert.deepEqual(disk().accounts, accounts);
  // a 를 뺌: 서버에 보낼 수 없으니 잠긴 채 적어 두고, 다음에 켜서 풀리면 끝냄
  await leftOf(store, async () => { throw new Error('보내면 안 됨'); }).end(saved.kept().find((a) => a.id === 'a'));
  saved.drop('a');
  await store.settled();
  assert.deepEqual([disk().accounts, disk().leftLogins], [[accounts[1]], [{ serverUrl: SERVER, token: accounts[0].token }]]);
  const { store: next } = await import('../electron/store.mjs?acc-2');
  await next.openSecrets();
  const sent = [];
  await leftOf(next, async (s) => { sent.push(s.token); return 200; }).flush();
  assert.deepEqual(sent, ['tok-A']);
  assert.equal(savedAccounts(next).list()[0].token, 'tok-B', '남은 계정은 그대로 로그인되어 있음');
});

test('잠그기가 한 번 실패한 토큰만 평문으로 두고 저장할 때마다 키체인을 부르지 않으며, 깰 때 다시 잠금. 그사이의 다른 로그인은 평문이 되지 않음', async () => {
  const safe = globalThis.__ohaboutFakeSafe;
  const was = safe.encryptStringAsync;
  let broken = 'tok-NEW';
  let tries = 0;
  safe.encryptStringAsync = async (text) => { if (text === broken) { tries += 1; throw new Error('denied'); } return was(text); };
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, token: '' }));
    const disk = () => JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    const { store } = await import('../electron/store.mjs?again-1');
    store.set('token', 'tok-NEW');
    await store.settled();
    assert.deepEqual([disk().token, tries], ['tok-NEW', 1], '로그인이 끊기지 않게 둠');
    for (let i = 0; i < 20; i += 1) store.set('lastEmail', `${i}@example.com`);
    await store.settled();
    assert.deepEqual([disk().token, tries], ['tok-NEW', 1], '저장할 때마다 다시 부르지 않음');
    store.set('accounts', [{ id: 'b', userId: 2, serverUrl: SERVER, token: 'tok-B' }]);
    await store.settled();
    assert.ok(isSealed(disk().accounts[0].token), '뒤에 로그인한 다른 계정은 잠금');
    assert.equal(tries, 2, '다른 로그인이 잠겼으니(키체인이 다시 됨) 한 번 더 해 봄');
    await store.sealAgain(); // 잠자기에서 깸: 아직 안 됨
    assert.deepEqual([disk().token, tries], ['tok-NEW', 3]);
    broken = '';
    await store.sealAgain();
    assert.ok(isSealed(disk().token) && !readFileSync(join(dir, 'config.json'), 'utf8').includes('tok-NEW'));
  } finally { safe.encryptStringAsync = was; }
});

test('로그아웃한 로그인은 잠그기가 실패해도 평문으로 적지 않음', async () => {
  const safe = fakeSafe();
  safe.encryptStringAsync = async () => { throw new Error('denied'); };
  const s = createConfigSecrets(safe);
  const data = { token: '', leftLogins: [{ serverUrl: SERVER, token: 'left-1' }] };
  await s.seal(s.diskCopy(data).pending);
  assert.deepEqual(s.diskCopy(data), { out: { token: '', leftLogins: [{ serverUrl: SERVER, token: '' }] }, pending: [] });
});

test('켤 때 키체인을 거절했어도, 다시 물어 허용하면 그 자리에서 풀림', async () => {
  const seed = createConfigSecrets(fakeSafe());
  await seed.seal(['tok-A']);
  const { accounts } = seed.diskCopy({ accounts: [{ id: 'a', userId: 1, serverUrl: SERVER, token: 'tok-A' }] }).out;
  const safe = globalThis.__ohaboutFakeSafe;
  const was = safe.isAsyncEncryptionAvailable;
  let allowed = false;
  safe.isAsyncEncryptionAvailable = async () => allowed;
  try {
    const { savedAccounts } = await import('../electron/savedAccounts.mjs');
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, accounts }));
    const { store } = await import('../electron/store.mjs?ask-1');
    const saved = savedAccounts(store);
    await store.openSecrets();
    assert.equal(saved.sealed('a'), true);
    await store.openSecrets(); // 다시 거절
    assert.equal(saved.sealed('a'), true);
    allowed = true;
    await store.openSecrets();
    assert.deepEqual([saved.sealed('a'), saved.list()[0].token], [false, 'tok-A']);
    store.set('token', 'tok-B');
    await store.settled();
    assert.ok(isSealed(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).token), '그 뒤의 새 로그인도 다시 잠금');
  } finally { safe.isAsyncEncryptionAvailable = was; }
});

test('풀지 못한 계정으로 다시 로그인: 덮이기 전에 옛 로그인을 적어 두고, 풀린 뒤 서버에서 끝냄', async () => {
  const { savedAccounts } = await import('../electron/savedAccounts.mjs');
  const seed = createConfigSecrets(fakeSafe());
  await seed.seal(['tok-OLD']);
  const { accounts } = seed.diskCopy({ accounts: [{ id: 'a', userId: 1, serverUrl: SERVER, token: 'tok-OLD' }] }).out;
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, accounts }));
  const { store } = await import('../electron/store.mjs?over-1'); // 아직 풀지 못함
  const left = leftOf(store, async () => { throw new Error('보내면 안 됨'); });
  const saved = savedAccounts(store, { left: (a) => void left.end(a) });
  saved.put({ ...saved.list()[0], token: 'tok-NEW' });
  saved.put({ ...saved.list()[0], name: '이름만 바꿈' }); // 같은 로그인을 다시 적는 것은 옛 로그인이 아님
  await store.settled();
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).leftLogins, [{ serverUrl: SERVER, token: accounts[0].token }]);
  const { store: next } = await import('../electron/store.mjs?over-2');
  await next.openSecrets();
  const sent = [];
  await leftOf(next, async (s) => { sent.push(s.token); return 200; }).flush();
  assert.deepEqual([sent, savedAccounts(next).list()[0].token], [['tok-OLD'], 'tok-NEW']);
});

test('켤 때 지금 로그인을 풀지 못함: 열쇠 파일을 지우지 않고, 목록에서 골라 이을 수 있게 그 계정의 파일에도 둠', async () => {
  const { keepShut } = await import('../electron/savedAccounts.mjs');
  const { KeyStore } = await import('../electron/keyStore.mjs');
  const e2ee = await import('../electron/e2ee.mjs');
  const [pair, sign] = [e2ee.generateKeyPair(), e2ee.generateSignKeyPair()];
  const file = (name) => new KeyStore({ file: join(dir, name), safeStorage: fakeSafe() });
  const main = file('session-key.bin');
  await main.save({ serverUrl: SERVER, userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  const shut = `${SEALED_HEAD}AAAA`;
  const accounts = [{ id: 'a', userId: 1, base: SERVER, token: shut }, { id: 'b', userId: 2, base: SERVER, token: `${SEALED_HEAD}BBBB` }];
  assert.equal(await keepShut({ token: '', accounts, keyStore: main, accountKeys: file }), false, '로그아웃한 채면 할 일이 없음');
  assert.equal(await keepShut({ token: shut, accounts, keyStore: main, accountKeys: file }), true);
  assert.equal((await main.load({ serverUrl: SERVER })).userId, 1, '다음에 켜면 그대로 이어짐');
  assert.equal((await file('a').load({ serverUrl: SERVER })).publicKey, pair.publicKey);
  assert.equal(await file('b').load({ serverUrl: SERVER }), null);
  assert.equal(await keepShut({ token: `${SEALED_HEAD}CCCC`, accounts, keyStore: main, accountKeys: file }), true, '목록에 없는 옛 로그인도 지우지 않음');
  assert.equal((await main.load({ serverUrl: SERVER })).userId, 1);
});

test('평문으로 있던 토큰은 잠근 값으로 바꿔 쓸 때까지 디스크에서 사라지지 않음(그 사이 꺼져도 로그인이 남게)', async () => {
  const safe = globalThis.__ohaboutFakeSafe;
  const [seal, can] = [safe.encryptStringAsync, safe.isAsyncEncryptionAvailable];
  let go;
  let gate = new Promise((ok) => { go = ok; });
  let allowed = true;
  let asked = 0;
  safe.encryptStringAsync = async (text) => { await gate; return seal(text); };
  safe.isAsyncEncryptionAvailable = async () => { asked += 1; return allowed; };
  const disk = () => JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, token: 'tok-A' }));
    const { store } = await import('../electron/store.mjs?bare-1');
    const opening = store.openSecrets();
    store.set('lastEmail', 'me@example.com'); // 잠그는 중에 다른 설정을 저장
    assert.equal(disk().token, 'tok-A');
    go();
    await opening;
    assert.ok(isSealed(disk().token));
    // 키체인을 쓸 수 없던 실행: 깰 때 한 번 다시 물어, 되면 잠금
    allowed = false;
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, token: 'tok-B' }));
    const { store: next } = await import('../electron/store.mjs?bare-2');
    await next.openSecrets();
    asked = 0;
    for (let i = 0; i < 5; i += 1) next.set('lastEmail', `${i}@example.com`);
    await next.sealAgain();
    assert.deepEqual([disk().token, asked], ['tok-B', 1]);
    allowed = true;
    gate = new Promise((ok) => { go = ok; });
    const sealing = next.sealAgain();
    await new Promise((ok) => setTimeout(ok, 0));
    next.set('lastEmail', 'you@example.com');
    assert.equal(disk().token, 'tok-B', '잠그는 순간에도 빈칸이 되지 않음');
    go();
    await sealing;
    assert.ok(isSealed(disk().token));
    asked = 0;
    await next.sealAgain();
    assert.equal(asked, 0, '모두 잠겼으면 깰 때 키체인을 부르지 않음');
  } finally { [safe.encryptStringAsync, safe.isAsyncEncryptionAvailable] = [seal, can]; }
});

test('쓸 수 없다던 뒤 겹쳐 불러도 키체인을 한 번만 묻고 한 번씩만 풀며, 늦게 온 허용은 그사이 바뀐 로그인을 덮지 않음', async () => {
  const seed = createConfigSecrets(fakeSafe());
  await seed.seal(['tok-A', 'tok-B']);
  const locked = seed.diskCopy({ token: 'tok-A', accounts: [{ id: 'a', userId: 1, serverUrl: SERVER, token: 'tok-A' }, { id: 'b', userId: 2, serverUrl: SERVER, token: 'tok-B' }] }).out;
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: SERVER, ...locked }));
  const safe = globalThis.__ohaboutFakeSafe;
  const [can, open] = [safe.isAsyncEncryptionAvailable, safe.decryptStringAsync];
  let go;
  let asked = 0;
  let opens = 0;
  try {
    const { store } = await import('../electron/store.mjs?late-1');
    safe.isAsyncEncryptionAvailable = async () => false; // 켤 때는 거절
    await store.openSecrets();
    assert.equal(store.get('token'), '');
    safe.isAsyncEncryptionAvailable = async () => { asked += 1; await new Promise((ok) => { go = ok; }); return true; };
    safe.decryptStringAsync = async (raw) => { opens += 1; return open(raw); };
    const first = store.openSecrets();
    const second = store.openSecrets();
    await new Promise((ok) => setTimeout(ok, 0));
    store.set('token', 'tok-C');
    store.set('accounts', [locked.accounts[1], { id: 'c', userId: 3, serverUrl: SERVER, token: 'tok-C' }]);
    go();
    await Promise.all([first, second]);
    assert.deepEqual([asked, opens], [1, new Set([locked.token, ...locked.accounts.map((a) => a.token)]).size], '묻는 것도 푸는 것도 한 번씩');
    assert.equal(store.get('token'), 'tok-C');
    assert.deepEqual(store.get('accounts').map((a) => [a.id, a.token]), [['b', 'tok-B'], ['c', 'tok-C']], '그사이 뺀 계정은 돌아오지 않음');
    // 묻는 일만 겹쳐도(파일을 거치지 않고) 한 번: 켤 때 쓸 수 없다던 답 뒤에 둘이 함께 다시 물음
    let ok = false;
    const secrets = createConfigSecrets({ ...safe, isAsyncEncryptionAvailable: async () => { asked += 1; await new Promise((done) => setTimeout(done, 5)); return ok; }, decryptStringAsync: open });
    const data = { token: locked.token };
    await secrets.openAll(data);
    [asked, ok] = [0, true];
    await Promise.all([secrets.openAll(data), secrets.openAll(data)]);
    assert.deepEqual([asked, data.token], [1, 'tok-A']);
  } finally { [safe.isAsyncEncryptionAvailable, safe.decryptStringAsync] = [can, open]; }
});

test('목록에서 뺄 계정이 지난 로그인의 주인인지: 값이 달라도(따로 잠김) 열쇠 파일의 계정 번호로 알고, 다른 계정은 건드리지 않음', async () => {
  const { loginOf, keepShut } = await import('../electron/savedAccounts.mjs');
  const { KeyStore } = await import('../electron/keyStore.mjs');
  const e2ee = await import('../electron/e2ee.mjs');
  const [pair, sign] = [e2ee.generateKeyPair(), e2ee.generateSignKeyPair()];
  const file = (name) => new KeyStore({ file: join(dir, name), safeStorage: fakeSafe() });
  const main = file('session-own.bin');
  await main.save({ serverUrl: SERVER, userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  const [a, b] = [{ id: 'own-a', userId: 1, base: SERVER, token: `${SEALED_HEAD}AAAA` }, { id: 'own-b', userId: 2, base: SERVER, token: `${SEALED_HEAD}BBBB` }];
  const other = `${SEALED_HEAD}A2A2`; // 같은 계정의 로그인이지만 따로 잠가 값이 다름
  const look = (account, token, accounts = [a, b]) => loginOf(account, { token, accounts, keyStore: main });
  assert.deepEqual(await look(a, a.token), { token: a.token, keys: true });
  assert.deepEqual(await look(a, other), { token: other, keys: true });
  assert.deepEqual(await look(b, other), { token: '', keys: false });
  assert.deepEqual(await look({ ...a, base: 'https://other.example.com' }, other), { token: '', keys: false }, '다른 서버의 같은 번호는 다른 계정');
  assert.equal((await look(a, '')).token, '', '로그아웃한 채면 지울 것이 없음');
  // 토큰과 열쇠 파일의 주인이 다른 틈(계정을 바꾸거나 로그인하는 중): 토큰은 토큰의 주인 것이고, 남의 열쇠 파일은 지우지 않음
  assert.equal((await look(a, b.token)).token, '', '열쇠 파일이 내 것이어도 토큰이 목록의 다른 계정 것이면 주인이 아님');
  assert.deepEqual(await look(b, b.token), { token: b.token, keys: false }, '토큰은 내 것이지만 열쇠 파일은 다른 사람 것');
  assert.equal((await main.owner()).userId, 1, '보기만 하고 지우지 않음');
  assert.equal(await keepShut({ token: other, accounts: [b, a], keyStore: main, accountKeys: file }), true);
  assert.equal((await file('own-a').load({ serverUrl: SERVER })).userId, 1, '켤 때 복사해 두는 것도 계정 번호로 찾음');
  assert.equal(await file('own-b').owner(), null);
});

test('이을 열쇠 파일 고르기: 지금 열쇠 파일이 이 계정 것이면 그것, 계정을 바꾸는 틈에 꺼져 주인이 어긋났으면 그 계정의 파일', async () => {
  const { keysOf, keysAtStart, keepKeys } = await import('../electron/savedAccounts.mjs');
  const { KeyStore } = await import('../electron/keyStore.mjs');
  const e2ee = await import('../electron/e2ee.mjs');
  const mine = (userId) => { const [pair, sign] = [e2ee.generateKeyPair(), e2ee.generateSignKeyPair()]; return { serverUrl: SERVER, userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign }; };
  const file = (name) => new KeyStore({ file: join(dir, `pick-${name}`), safeStorage: fakeSafe() });
  const [main, accountKeys] = [file('main'), file];
  const [a, b] = [{ id: 'a', userId: 1, base: SERVER, token: 'tok-A' }, { id: 'b', userId: 2, base: SERVER, token: 'tok-B' }];
  const all = { accounts: [a, b], keyStore: main, accountKeys };
  await main.save(mine(1));
  assert.equal(await keysOf(a, all), main, '계정마다 둔 파일은 세워 둘 때만 생겨서, 없다고 로그인이 끝난 것이 아님');
  assert.notEqual(await keysOf(b, all), main);
  const at = (token, base = SERVER) => keysAtStart({ token, base, ...all });
  assert.equal(await at('tok-A'), main);
  assert.equal(await at('tok-B'), main, '그 계정의 파일도 없으면 지금 것 그대로');
  await file('b').save(mine(2));
  assert.equal((await (await at('tok-B')).owner()).userId, 2, '토큰만 새 계정 것');
  assert.equal(await at('tok-B', 'https://other.example.com'), main, '지금 서버의 계정이 아니면 잇지 않음');
  // 다른 계정이 열쇠 파일을 덮기 전에 그 계정의 파일에 둠(지금 들어오는 계정의 옛것은 두지 않음)
  await keepKeys({ token: 'tok-A', ...all, except: 'a' });
  assert.equal(await file('a').owner(), null);
  await keepKeys({ token: '', ...all });
  assert.equal((await file('a').owner()).userId, 1);
  main.clear();
  assert.equal((await (await at('tok-A')).owner()).userId, 1, '세워 두다 꺼져 지금 열쇠 파일이 없음');
});

test('열쇠가 이 Mac 에 없으면 서버에 묻지 않은 것(noKeys)으로, 서버와 다르면 끝난 것으로 가려서 답함', async () => {
  const { KeyStore, restoreSaved } = await import('../electron/keyStore.mjs');
  const keyStore = new KeyStore({ file: join(dir, 'nokeys.bin'), safeStorage: fakeSafe() });
  let asked = 0;
  assert.deepEqual(await restoreSaved({ keyStore, serverUrl: SERVER, api: async () => { asked += 1; } }), { status: 'locked', noKeys: true });
  assert.equal(asked, 0);
  // 계정을 고른 때는 로그인이 끝났는지만 물어요: 끝났다는 답일 때만 끝난 것
  const { keylessLogin } = await import('../electron/savedAccounts.mjs');
  const r = { status: 'locked', noKeys: true };
  const fail = (e) => async () => { throw Object.assign(new Error('x'), e); };
  assert.equal(await keylessLogin(r, async () => ({ user: { id: 1 } })), r);
  assert.equal(await keylessLogin(r, fail({ code: 'network' })), r);
  assert.equal(await keylessLogin(r, fail({ status: 426 })), r);
  assert.deepEqual(await keylessLogin(r, fail({ status: 401, detail: { reason: 'password_changed' } })), { status: 'expired', reason: 'password_changed' });
});
