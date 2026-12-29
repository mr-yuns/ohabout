// 방 핵심(app/core)의 시험: Node 전용 API 를 쓰지 않는지, 이벤트 도우미·보관소·비밀번호 요청·연결 주입이 Mac 과 같은 동작인지 봅니다.
// 브라우저 환경에서 묶어 돌리는 시험은 coreBrowser.test.mjs, 암호 계산이 node:crypto 판과 같은지는 coreE2ee.test.mjs 에 있습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import * as e2ee from '../core/e2ee.mjs';
import * as account from '../core/account.mjs';
import { Emitter } from '../core/events.mjs';
import { MemoryStore } from '../core/store.mjs';
import { KeyVault } from '../core/keys.mjs';
import { Content } from '../core/content.mjs';
import { Connection } from '../core/connection.mjs';
import { checkApi as guardCheckApi, sameOrigin as guardSameOrigin } from '../electron/ipcGuard.mjs';
import { checkApi, sameOrigin } from '../core/apiPath.mjs';

const CORE = new URL('../core/', import.meta.url);
// 대화방 게임 규칙 모듈은 하위 폴더 games/ 에, 웹훅 프리셋(서명 확인·이벤트 글)은 hookPresets/ 에 모았어요(같은 규칙으로 함께 검사해요).
const sub = (dir) => readdirSync(new URL(`${dir}/`, CORE)).filter((f) => f.endsWith('.mjs')).map((f) => `${dir}/${f}`);
const coreFiles = () => [...readdirSync(CORE).filter((f) => f.endsWith('.mjs')), ...sub('games'), ...sub('games/marble'), ...sub('i18n'), ...sub('hookPresets')];
const source = (f) => readFileSync(new URL(f, CORE), 'utf8');
// 주석을 뺀 코드(주석에 적힌 설명 글은 검사하지 않음)
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|[^:'"`])\/\/.*$/, '$1')).join('\n');

test('방 핵심에는 node: 로 시작하는 import 가 없고, Buffer·process·require 를 쓰지 않으며, 이 폴더와 noble 만 불러옴', () => {
  const files = coreFiles();
  assert.ok(files.length >= 10, files.join(', '));
  for (const f of files) {
    const text = code(source(f));
    const specs = [...text.matchAll(/(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g)].map((m) => m[1] || m[2] || m[3]);
    for (const spec of specs) {
      assert.ok(!spec.startsWith('node:'), `${f}: ${spec}`);
      // 게임 폴더(./games/…)도 방 핵심이라 함께 허용해요(content.mjs·activityRequest.mjs 가 게임 규칙을 불러옴).
      // 3단계: 구슬 경주 규칙(games/marble.mjs)이 결정론 엔진 폴더(./marble/…)를 불러와요.
      // 언어 설정(settings.mjs)이 언어 값 정리(i18n/locale.mjs, 순수 함수)를 불러와요.
      // 이름 뒤 조사(i18n/josa.mjs)는 받침 판단을 roomTerms.mjs 한 곳에 맡겨요.
      // 게임 규칙 모듈(games/, games/marble/)은 글자를 사전에서 풀려고 상위 폴더의 i18n/index.mjs 를 불러와요(server/src/i18n 에도 같은 사본).
      assert.ok((f === 'moderation.mjs' && spec === './moderation.json') || /^\.\/(?:games\/)?(?:marble\/)?(?:i18n\/)?[\w.-]+\.mjs$/.test(spec) || (f.startsWith('i18n/') && /^\.\/(?:ko|en)\/index\.mjs$/.test(spec)) || (f === 'i18n/josa.mjs' && spec === '../roomTerms.mjs') || (f.startsWith('hookPresets/') && spec === '../i18n/index.mjs') || (f.startsWith('games/') && /^(?:\.\.\/){1,2}i18n\/index\.mjs$/.test(spec)) || /^@noble\/(ciphers|hashes|curves)\/[\w./-]+\.js$/.test(spec), `${f}: ${spec} (방 핵심은 같은 폴더의 파일과 noble 만 불러옵니다)`);
    }
    assert.ok(!/\bimport\s*\(/.test(text.replace(/import\s*\(\s*['"][^'"]+['"]\s*\)/g, '')), `${f}: 글자가 아닌 동적 import`);
    for (const word of ['Buffer', 'process', 'require', '__dirname', 'global']) assert.ok(!new RegExp(`\\b${word}\\b(?!This)`).test(text), `${f}: ${word}`);
  }
});

test('Mac 의 옛 경로는 방 핵심을 다시 내보내고, ipcGuard 의 주소 확인은 방 핵심의 것과 같은 함수', async () => {
  for (const name of ['keys', 'account', 'quotes', 'roomLink']) {
    assert.match(readFileSync(new URL(`../electron/${name}.mjs`, import.meta.url), 'utf8'), new RegExp(`export \\* from '\\.\\./core/${name}\\.mjs';`));
  }
  assert.equal(guardCheckApi, checkApi);
  assert.equal(guardSameOrigin, sameOrigin);
  const mac = await import('../electron/content.mjs');
  assert.ok(new mac.Content({ vault: new KeyVault({ api: async () => ({}) }), api: async () => ({}) }) instanceof Content);
});

test('이벤트 도우미: 붙인 순서대로 동기로 부르고, 던지면 위로 던지고, emit 중에 떼어도 이번 목록은 그대로(node:events 와 같게)', () => {
  for (const Make of [Emitter, EventEmitter]) {
    const e = new Make();
    const seen = [];
    const a = (x) => seen.push(`a${x}`);
    const b = (x) => { seen.push(`b${x}`); e.off('go', a); };
    e.on('go', a).on('go', b);
    e.once('go', (x) => seen.push(`once${x}`));
    assert.equal(e.emit('go', 1), true);
    assert.equal(e.emit('go', 2), true);
    assert.equal(e.emit('none'), false);
    assert.deepEqual(seen, ['a1', 'b1', 'once1', 'b2'], Make.name);
    assert.equal(e.listenerCount('go'), 1);
    e.on('boom', () => { throw new Error('받는 쪽 오류'); });
    e.on('boom', () => seen.push('after'));
    assert.throws(() => e.emit('boom'), /받는 쪽 오류/);
    assert.equal(seen.at(-1), 'b2');
    const twice = () => seen.push('t');
    e.on('t', twice).on('t', twice).off('t', twice);
    e.emit('t');
    assert.equal(seen.at(-1), 't');
    assert.equal(e.listenerCount('t'), 1);
    e.removeAllListeners('t');
    assert.equal(e.listenerCount('t'), 0);
  }
});

// IndexedDB 처럼 비동기로 답하는 저장소(쓰기마다 한 번 쉬고 답함)
function fakeBackend() {
  const data = new Map();
  const tick = () => new Promise((r) => setTimeout(r, 1));
  return {
    data,
    fail: false,
    async entries() { await tick(); return [...data]; },
    async set(k, v) { await tick(); if (this.fail) throw new Error('저장소 가득'); data.set(k, v); },
    async delete(k) { await tick(); data.delete(k); },
  };
}

test('메모리 + 비동기 영속 보관소: 바로 답하고 뒤에서 쓰며, 다시 열면 남아 있고, 저장소에는 평문이 없음', async () => {
  const backend = fakeBackend();
  const key = e2ee.newKey();
  const a = new MemoryStore({ backend, key });
  await a.open();
  assert.equal(a.persistent, true);
  assert.equal(a.put(7, 11, { by: 1, mid: 'm1', rev: 0, text: '분기 계약 해지 조건' }), true);
  assert.equal(a.get(7, 11).text, '분기 계약 해지 조건'); // 쓰기를 기다리지 않고 바로 답함
  a.put(7, 12, { by: 2, mid: 'm2', rev: 0, text: '두 번째 글' });
  a.put(7, 12, { by: 2, mid: 'm2', rev: 1, text: '두 번째 글(고침)' });
  // ChatStore 와 같은 규칙: 다른 글 식별자는 덮지 않고 false, 옛 고친 횟수는 넣지 않지만 true
  assert.equal(a.put(7, 12, { by: 2, mid: 'other', rev: 5, text: '바꿔치기' }), false);
  assert.equal(a.put(7, 12, { by: 2, mid: 'm2', rev: 0, text: '옛 내용' }), true);
  assert.equal(a.get(7, 12).text, '두 번째 글(고침)');
  assert.equal(a.writeFile('f1', new Uint8Array([1, 2, 3])), true);
  assert.equal(a.writeFile('../x', new Uint8Array([1])), false);
  await a.flush();
  const stored = [...backend.data.values()].map((v) => new TextDecoder('latin1').decode(v)).join('\n');
  assert.ok(!stored.includes('계약') && !stored.includes('두 번째'), '저장소에 평문이 남음');

  const b = new MemoryStore({ backend, key });
  assert.equal(b.get(7, 11), null);
  await b.open();
  assert.deepEqual([b.get(7, 11).text, b.get(7, 12).text, b.roomIds()], ['분기 계약 해지 조건', '두 번째 글(고침)', [7]]);
  assert.deepEqual([...b.readFile('f1')], [1, 2, 3]);
  // 다른 열쇠로는 풀리지 않아 버리고, 저장소에서도 지움
  const c = new MemoryStore({ backend, key: e2ee.newKey() });
  await c.open();
  assert.equal(c.get(7, 11), null);
  await c.flush();
  assert.deepEqual([...backend.data.keys()], ['f:f1']);
});

test('메모리 + 비동기 영속 보관소: 자리를 바꿔 끼운 줄은 버리고, 방마다 최근 글만 두고, 첨부는 합계 상한을 지킴', async () => {
  const backend = fakeBackend();
  const key = e2ee.newKey();
  const a = new MemoryStore({ backend, key, maxPerRoom: 3, maxFileBytes: 10 });
  await a.open();
  for (let id = 1; id <= 5; id += 1) a.put(7, id, { by: 1, mid: `m${id}`, rev: 0, text: `글 ${id}` });
  assert.deepEqual([...a.rooms.get(7).keys()].sort(), [3, 4, 5]);
  a.writeFile('f1', new Uint8Array(6));
  a.writeFile('f2', new Uint8Array(6));
  assert.deepEqual([a.hasFile('f1'), a.hasFile('f2')], [false, true]);
  assert.equal(a.writeFile('big', new Uint8Array(11)), false);
  await a.flush();
  assert.deepEqual([...backend.data.keys()].sort(), ['f:f2', 'm:7:3', 'm:7:4', 'm:7:5']);
  // 글 4 의 잠긴 값을 글 5 자리에 넣어 봄: 풀리기는 해도 안의 번호가 맞지 않아 버림
  backend.data.set('m:7:5', backend.data.get('m:7:4'));
  backend.data.set('m:8:4', backend.data.get('m:7:4')); // 다른 방 자리(AAD 의 방 번호가 달라 풀리지 않음)
  const b = new MemoryStore({ backend, key, maxPerRoom: 3 });
  await b.open();
  assert.deepEqual([b.get(7, 4)?.text, b.get(7, 5), b.get(8, 4)], ['글 4', null, null]);
  // 지운 글은 그 첨부와 함께 지움
  b.put(7, 6, { by: 1, mid: 'm6', rev: 0, text: '첨부 글', files: [{ id: 'f2' }] });
  b.remove(7, 6);
  await b.flush();
  assert.deepEqual([b.get(7, 6), b.hasFile('f2'), backend.data.has('f:f2')], [null, false, false]);
});

test('메모리 + 비동기 영속 보관소: 저장소에 쓰지 못하면 메모리에만 두고 알림, 저장소가 없으면 처음부터 메모리에만', async () => {
  const backend = fakeBackend();
  const states = [];
  const a = new MemoryStore({ backend, key: e2ee.newKey(), onState: (s) => states.push(s) });
  await a.open();
  backend.fail = true;
  a.put(7, 1, { by: 1, mid: 'a', rev: 0, text: '글' });
  await a.flush();
  assert.deepEqual(states, [{ persistent: false, problem: 'write' }]);
  assert.equal(a.get(7, 1).text, '글'); // 메모리에는 남음
  assert.equal(a.writeFile('f1', new Uint8Array(1)), false);
  const memory = new MemoryStore();
  await memory.open();
  assert.equal(memory.persistent, false);
  assert.equal(memory.put(7, 1, { by: 1, mid: 'a', rev: 0 }), true);
  assert.throws(() => new MemoryStore({ backend }), { code: 'bad_key' });
  await a.wipe();
  assert.equal(a.get(7, 1), null);
});

function vaultWith(roomId) {
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() });
  vault.roomKeys.set(roomId, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}

test('폰처럼 쓰기: 내용 계층 + 메모리 보관소(열 때만 첨부 받기). 다시 연 뒤 서버에 본문이 없는 글과 받아 둔 첨부도 보임', async () => {
  const backend = fakeBackend();
  const key = e2ee.newKey();
  const vault = vaultWith(7);
  const server = new Map();
  const downloads = [];
  const transport = {
    upload: async (path, bytes) => { const id = `f${server.size + 1}`; server.set(id, new Uint8Array(bytes)); return { file: { id } }; },
    download: async (path) => { const id = path.split('/').pop(); downloads.push(id); if (!server.has(id)) throw Object.assign(new Error('없음'), { status: 404 }); return { bytes: server.get(id) }; },
  };
  const store = new MemoryStore({ backend, key });
  await store.open();
  const content = new Content({ vault, store, keepFiles: 'open', api: async () => ({ members: [] }), ...transport });
  const file = await content.uploadFile(7, new TextEncoder().encode('회의록 본문'), { name: '회의록.txt', mime: 'text/plain' });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { body: '회의록 올려요', files: [file.id] });
  const row = { id: 9, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: sent.body, bodyRev: 0, meta: { files: [{ id: file.id, size: 40 }] } };
  const opened = content.openMessage(row);
  assert.deepEqual([opened.body, opened.meta.files[0].name], ['회의록 올려요', '회의록.txt']);
  await content.keeping;
  assert.deepEqual(downloads, []); // 열 때만 받음
  const got = await content.downloadFile(7, file.id);
  assert.ok(got.bytes instanceof Uint8Array);
  assert.equal(new TextDecoder().decode(got.bytes), '회의록 본문');
  assert.deepEqual(downloads, [file.id]);
  await store.flush();

  // 앱을 다시 엶: 서버는 본문을 지웠고(purged) 첨부도 없음. 받아 둔 사본으로 보임
  server.clear();
  const store2 = new MemoryStore({ backend, key });
  await store2.open();
  const again = new Content({ vault, store: store2, keepFiles: 'open', api: async () => ({ members: [] }), ...transport });
  const kept = again.openMessage({ ...row, body: '', purged: true });
  assert.equal(kept.body, '회의록 올려요');
  assert.equal(new TextDecoder().decode((await again.downloadFile(7, file.id)).bytes), '회의록 본문');
});

test('비밀번호가 실린 요청: 비밀번호 대신 로그인용 값을 보내고, 재설정은 임시 비밀번호를 응답에 붙임(Mac 의 main.mjs 가 이 함수를 씀)', async () => {
  assert.equal(account.passwordRequestKind('PATCH', '/api/me', { newPassword: 'x' }), 'change');
  assert.equal(account.passwordRequestKind('PATCH', '/api/me', { name: 'x' }), null);
  assert.equal(account.passwordRequestKind('POST', '/api/admin/users/12/reset-password', undefined), 'reset');
  assert.equal(account.passwordRequestKind('POST', '/api/admin/users/12/reset', undefined), null);
  assert.equal(account.passwordRequestKind('GET', '/api/me', { newPassword: 'x' }), null);

  const N = e2ee.KDF_MIN_N;
  const made = await e2ee.passwordBundle('old-password-1', { N });
  const sent = [];
  const api = async (method, path, body) => {
    sent.push({ method, path, body });
    if (path === '/api/prelogin') return { kdfSalt: made.upload.kdfSalt, kdfN: made.upload.kdfN };
    return { ok: true };
  };
  let checks = 0;
  const result = await account.sendPasswordRequest(api, { method: 'PATCH', path: '/api/me', body: { currentPassword: 'old-password-1', newPassword: 'new-password-2', name: '가온' } }, {
    email: 'a@example.com', privateKey: made.privateKey, signKey: made.signKey, passwordMin: async () => 8, check: () => { checks += 1; }, N, minN: N,
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(checks, 2);
  const patch = sent.find((r) => r.method === 'PATCH');
  assert.equal(patch.body.name, '가온');
  assert.equal(patch.body.currentLoginKey, (await e2ee.derivePasswordKeys('old-password-1', made.upload.kdfSalt, N)).loginKey);
  assert.equal(patch.body.publicKey, made.upload.publicKey);
  assert.ok(!JSON.stringify(sent).includes('password-'), '비밀번호가 서버로 나감');
  const next = await e2ee.derivePasswordKeys('new-password-2', patch.body.kdfSalt, N);
  assert.equal(next.loginKey, patch.body.loginKey);
  assert.deepEqual(e2ee.unlockPrivateKey(patch.body.encPrivateKey, next.unlockKey, made.upload.publicKey), made.privateKey);
  // 서버가 준 새 비밀번호 최소 길이를 따름
  await assert.rejects(account.sendPasswordRequest(api, { method: 'PATCH', path: '/api/me', body: { currentPassword: 'old-password-1', newPassword: 'short12' } }, {
    email: 'a@example.com', privateKey: made.privateKey, signKey: made.signKey, passwordMin: async () => 8, N, minN: N,
  }), { code: 'weak_password' });
  await assert.rejects(account.sendPasswordRequest(api, { method: 'PATCH', path: '/api/me', body: { currentPassword: 'x'.repeat(1001), newPassword: 'new-password-2' } }, {}), { code: 'bad_input', message: '비밀번호가 너무 길어요.' });

  sent.length = 0;
  const reset = await account.sendPasswordRequest(api, { method: 'POST', path: '/api/admin/users/12/reset-password' }, { N });
  assert.match(reset.tempPassword, /^[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(Object.keys(sent[0].body).sort(), ['kdfN', 'kdfSalt', 'loginKey']);
  assert.equal((await e2ee.derivePasswordKeys(reset.tempPassword, sent[0].body.kdfSalt, N)).loginKey, sent[0].body.loginKey);
  // 그사이 계정이 바뀌면(check 가 던짐) 결과를 돌려주지 않음
  await assert.rejects(account.sendPasswordRequest(api, { method: 'POST', path: '/api/admin/users/12/reset-password' }, { N, check: () => { throw Object.assign(new Error('바뀜'), { code: 'session_changed' }); } }), { code: 'session_changed' });
});

test('연결: 넘겨받은 fetch·WebSocket 을 쓰고, 첫 메시지로 인증한 뒤 hello 를 받아야 연결된 것으로 봄. 받은 첨부는 Uint8Array', async () => {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, init });
    if (url.endsWith('/api/health')) return { ok: true, status: 200, json: async () => ({ ok: true, product: 'ohabout', wsAuth: 'message' }) };
    if (url.includes('/files/')) return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([9, 8, 7]).buffer, headers: { get: () => '42' } };
    return { ok: true, status: 200, json: async () => ({ hi: true }) };
  };
  const sockets = [];
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      this.handlers = {};
      sockets.push(this);
      setTimeout(() => { this.readyState = 1; this.fire('open', {}); }, 1);
    }
    addEventListener(name, fn) { (this.handlers[name] ||= []).push(fn); }
    fire(name, e) { for (const fn of this.handlers[name] || []) fn(e); }
    send(text) {
      this.sent.push(JSON.parse(text));
      if (JSON.parse(text).type === 'auth') setTimeout(() => this.fire('message', { data: JSON.stringify({ type: 'hello' }) }), 1);
    }
    close() { this.readyState = 3; }
  }
  const conn = new Connection({ fetch, WebSocket: FakeSocket });
  conn.configure({ serverUrl: 'https://room.test/', token: 'tok' });
  assert.deepEqual(await conn.api('GET', '/api/me'), { hi: true });
  assert.equal(requests[0].init.headers.Authorization, 'Bearer tok');
  await assert.rejects(conn.api('GET', '@evil.test/api'), { code: 'bad_input' });
  const file = await conn.download('/api/rooms/7/files/f1');
  assert.equal(Object.getPrototypeOf(file.bytes), Uint8Array.prototype); // Buffer 가 아닌 Uint8Array
  assert.deepEqual([[...file.bytes], file.messageId], [[9, 8, 7], 42]);
  const connected = new Promise((resolve) => conn.on('status', (s) => s === 'connected' && resolve()));
  const messages = [];
  conn.on('message', (m) => messages.push(m));
  await conn.connect();
  await connected;
  assert.equal(sockets[0].url, 'wss://room.test/ws'); // 주소에 토큰을 싣지 않음
  assert.deepEqual(sockets[0].sent[0], { type: 'auth', token: 'tok', proto: '3', presenceBatch: true }); // presenceBatch: 접속 알림 묶음을 받음(설계 H3b)
  sockets[0].fire('message', { data: JSON.stringify({ type: 'event', event: 'x' }) });
  assert.deepEqual(messages, [{ type: 'hello' }, { type: 'event', event: 'x' }]);
  // 접속 알림 묶음은 예전 presence 사건 하나씩으로 풀어 넘김(받는 쪽은 그대로). 받는 쪽이 하나에서 던져도 나머지는 넘어감
  messages.length = 0;
  const errors = [];
  conn.on('handlerError', (e, type) => errors.push(type));
  let thrown = false;
  conn.on('message', (m) => { if (m.userId === 2 && !thrown) { thrown = true; throw new Error('x'); } });
  sockets[0].fire('message', { data: JSON.stringify({ type: 'presence.batch', items: [{ userId: 2, name: 'b', online: true, spaceIds: [1], listed: true }, null, { userId: 3, name: 'c', online: false, spaceIds: [], listed: false, type: 'other' }] }) });
  assert.deepEqual(messages, [{ userId: 2, name: 'b', online: true, spaceIds: [1], listed: true, type: 'presence' }, { userId: 3, name: 'c', online: false, spaceIds: [], listed: false, type: 'presence' }]);
  assert.deepEqual(errors, ['presence']);
  messages.length = 0;
  sockets[0].fire('message', { data: JSON.stringify({ type: 'presence.batch', items: 'bad' }) });
  assert.deepEqual(messages, []);
  conn.disconnect();
});
