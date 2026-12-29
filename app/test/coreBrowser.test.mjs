// 방 핵심(app/core)이 브라우저(폰 앱의 웹 화면)에서 도는지 봅니다.
// 1. vite 로 app/core/index.mjs 만 브라우저용으로 묶습니다. node: 모듈이나 Node 내장 모듈을 불러오려 하면 묶기가 실패합니다.
// 2. 묶은 코드를 Node 의 전역(Buffer·process·require·fs)이 없는 vm 환경에서, 웹 화면에 있는 것(웹 crypto·TextEncoder·URL·AbortSignal·타이머)과
//    주입한 fetch·WebSocket 만 주고 돌립니다. 가짜 방 서버의 값은 node:crypto 판과 방 서버 시험 사본(server/test/support)으로 만듭니다.
//    시나리오: 로그인(scrypt N=131072 + 개인 열쇠 풀기) → 받은 방 열쇠 풀기 → Mac 이 잠근 글·첨부 풀기 → 답 잠가 보내기(Mac 쪽이 풂) → 실시간 연결.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtinModules } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import * as N from '../electron/e2ee.mjs';
import { Content as MacContent } from '../../server/test/support/content.mjs';
import { KeyVault as MacVault } from '../../server/test/support/keys.mjs';

const NODE_BUILTINS = new Set(builtinModules);

async function bundleCore() {
  const outDir = mkdtempSync(join(tmpdir(), 'ohabout-core-bundle-'));
  await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [{
      name: 'no-node',
      enforce: 'pre',
      resolveId(id) {
        if (id.startsWith('node:') || NODE_BUILTINS.has(id.split('/')[0])) this.error(`방 핵심이 Node 모듈을 불러옴: ${id}`);
        return null;
      },
    }],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      target: 'es2022',
      lib: { entry: fileURLToPath(new URL('../core/index.mjs', import.meta.url)), formats: ['iife'], name: 'OhaboutCore', fileName: () => 'core.js' },
    },
  });
  const code = readFileSync(join(outDir, 'core.js'), 'utf8');
  rmSync(outDir, { recursive: true, force: true });
  return code;
}

// 웹 화면에 있는 것만 둔 전역. Buffer·process·require 는 없습니다.
function browserContext(extra) {
  const context = {
    crypto: webcrypto, TextEncoder, TextDecoder, URL, AbortSignal, AbortController,
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, console, ...extra,
  };
  context.globalThis = context;
  context.self = context;
  return vm.createContext(context);
}

test('vite 로 방 핵심만 브라우저용으로 묶음(node: 모듈 없음)', async () => {
  const code = await bundleCore();
  assert.ok(code.length > 10000);
  assert.ok(!/require\(|node:|process\.env/.test(code));
});

test('브라우저 환경(웹 crypto, Buffer 없음)에서 로그인·글과 첨부 풀기·답 보내기·실시간 연결', async () => {
  const code = await bundleCore();

  // ---- 가짜 방 서버: 계정과 방 열쇠·글·첨부를 Mac(node:crypto 판·방 서버 시험 사본)이 만든 값으로 둡니다.
  const password = 'correct horse 비밀번호';
  const account = await N.passwordBundle(password); // 새 계정의 세기 그대로(N=131072)
  const macPair = N.generateKeyPair();
  const macSign = N.generateSignKeyPair();
  const roomKey = N.newKey();
  const macVault = new MacVault({ api: async () => { throw new Error('서버 없음'); } });
  macVault.open({ userId: 2, publicKey: macPair.publicKey, privateKey: macPair.privateKey, ...macSign });
  macVault.roomKeys.set(7, new Map([[1, roomKey]]));
  macVault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  const files = new Map();
  const mac = new MacContent({
    vault: macVault,
    api: async () => ({ members: [] }),
    upload: async (path, bytes) => { const id = `f${files.size + 1}`; files.set(id, Buffer.from(bytes)); return { file: { id } }; },
  });
  const attachment = Buffer.alloc(3 * 1024 * 1024, 7);
  attachment.write('첫 줄', 0);
  const file = await mac.uploadFile(7, attachment, { name: '설계.bin', mime: 'application/octet-stream' });
  const sealed = await mac.seal('POST', '/api/rooms/7/messages', { body: 'Mac 에서 잠근 글', files: [file.id] });
  const row = { id: 9, roomId: 7, kind: 'chat', authorId: 2, keyVersion: 1, body: sealed.body, bodyRev: 0, meta: { files: [{ id: file.id, size: 40 }] } };
  const sealedRoomKey = N.sealKey(roomKey, account.upload.publicKey, N.keyContext.room(7, 1));

  const posted = [];
  const requests = [];
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, headers: { get: () => null } });
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ path, body, headers: init.headers });
    if (path === '/api/health') return json({ ok: true, product: 'ohabout', wsAuth: 'message' });
    if (path === '/api/prelogin') return json({ kdfSalt: account.upload.kdfSalt, kdfN: account.upload.kdfN });
    if (path === '/api/login') {
      if (body.loginKey !== account.upload.loginKey) return json({ error: { code: 'bad_login', message: '이메일 또는 비밀번호가 맞지 않아요.' } }, 401);
      return json({ token: 'tok', user: { id: 1, email: body.email }, keys: { publicKey: account.upload.publicKey, encPrivateKey: account.upload.encPrivateKey, signPublicKey: account.upload.signPublicKey, encSignKey: account.upload.encSignKey } });
    }
    if (path === '/api/rooms/7/messages/9') return json({ message: row });
    if (path === `/api/rooms/7/files/${file.id}`) return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(files.get(file.id)).buffer, headers: { get: (h) => (h === 'x-message-id' ? '9' : null) } };
    if (path === '/api/rooms/7/members') return json({ members: [{ userId: 1, name: '폰' }, { userId: 2, name: 'Mac' }] });
    if (path === '/api/rooms/7/messages' && init.method === 'POST') { posted.push(body); return json({ messages: [] }); }
    return json({ error: { code: 'not_found', message: '없음' } }, 404);
  };
  const sockets = [];
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.handlers = {};
      this.sent = [];
      sockets.push(this);
      setTimeout(() => { this.readyState = 1; this.fire('open', {}); }, 1);
    }
    addEventListener(name, fn) { (this.handlers[name] ||= []).push(fn); }
    fire(name, e) { for (const fn of this.handlers[name] || []) fn(e); }
    send(text) {
      const msg = JSON.parse(text);
      this.sent.push(msg);
      if (msg.type === 'auth' && msg.token === 'tok') setTimeout(() => this.fire('message', { data: JSON.stringify({ type: 'hello' }) }), 1);
    }
    close() { this.readyState = 3; }
  }

  // ---- 폰(브라우저 환경)에서 묶은 방 핵심을 돌림
  const context = browserContext({ fetchForCore: fetch, SocketForCore: FakeSocket, sealedRoomKey, row, password });
  vm.runInContext(code, context, { filename: 'core.js' });
  assert.equal(typeof context.Buffer, 'undefined');
  assert.equal(typeof context.process, 'undefined');
  const result = await vm.runInContext(`(async () => {
    const { Connection, KeyVault, Content, MemoryStore, account, e2ee } = OhaboutCore;
    const conn = new Connection({ fetch: fetchForCore, WebSocket: SocketForCore });
    conn.configure({ serverUrl: 'https://room.test', token: '' });
    const api = (method, path, body) => conn.api(method, path, body);
    const started = Date.now();
    const me = await account.login(api, { email: 'phone@example.com', password });
    const loginMs = Date.now() - started;
    conn.configure({ token: me.token });
    const vault = new KeyVault({ api });
    vault.open({ userId: me.user.id, publicKey: me.publicKey, privateKey: me.privateKey, signPublicKey: me.signPublicKey, signKey: me.signKey });
    vault.roomKeys.set(7, new Map([[1, e2ee.openKey(sealedRoomKey, me.privateKey, e2ee.keyContext.room(7, 1))]]));
    vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
    const backend = new Map();
    const store = new MemoryStore({ key: e2ee.newKey(), backend: {
      entries: async () => [...backend], set: async (k, v) => { backend.set(k, v); }, delete: async (k) => { backend.delete(k); },
    } });
    await store.open();
    const content = new Content({ vault, api, store, keepFiles: 'open', upload: (p, b, h) => conn.upload(p, b, h), download: (p) => conn.download(p) });
    const message = (await content.request('GET', '/api/rooms/7/messages/9')).message;
    const got = await content.downloadFile(7, message.meta.files[0].id);
    await content.request('POST', '/api/rooms/7/messages', { body: '폰에서 보낸 답', parentId: 9 });
    await new Promise((resolve) => { conn.on('status', (s) => s === 'connected' && resolve()); conn.connect(); });
    conn.disconnect();
    await store.flush();
    return {
      loginMs, privateKeyIsUint8: me.privateKey.constructor === Uint8Array, body: message.body, fileName: message.meta.files[0].name,
      fileHead: new TextDecoder().decode(got.bytes.subarray(0, 7)), fileLength: got.bytes.length, fileSum: got.bytes.reduce((n, b) => n + b, 0),
      kept: [...backend.keys()].sort(),
    };
  })()`, context);

  assert.equal(result.privateKeyIsUint8, true);
  assert.equal(result.body, 'Mac 에서 잠근 글');
  assert.equal(result.fileName, '설계.bin');
  assert.equal(result.fileHead, '첫 줄');
  assert.equal(result.fileLength, attachment.length);
  assert.equal(result.fileSum, attachment.reduce((n, b) => n + b, 0));
  assert.deepEqual([...result.kept], [`f:${file.id}`, 'm:7:9']); // 연 글과 연 첨부만 기기 사본에 남음
  // 서버로는 비밀번호가 가지 않고, 소켓은 첫 메시지로 인증
  assert.ok(!JSON.stringify(requests).includes(password));
  assert.equal(sockets[0].url, 'wss://room.test/ws');
  assert.deepEqual(sockets[0].sent[0], { type: 'auth', token: 'tok', proto: '3', presenceBatch: true }); // presenceBatch: 접속 알림 묶음을 받음(설계 H3b)
  // 폰이 잠가 보낸 답을 Mac(node:crypto 판)이 풂
  assert.equal(posted.length, 1);
  assert.ok(!JSON.stringify(posted[0]).includes('폰에서 보낸 답'));
  const reply = mac.openMessage({ id: 10, roomId: 7, kind: 'chat', authorId: 1, keyVersion: posted[0].keyVersion, body: posted[0].body, bodyRev: 0, meta: {} });
  assert.equal(reply.body, '폰에서 보낸 답');
  assert.equal(posted[0].parentId, 9);
});
