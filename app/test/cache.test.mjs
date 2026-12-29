// 앱 사본은 캐시(docs/e2ee-design.md 0절): 방 서버가 대화를 보관하므로 앱은 받은 글을 서버에 "받았다"고 알리지 않습니다.
// 서버에서 받은 글은 푸는 대로 이 Mac 의 보관소(사본)에 들어가고, 첨부는 정책에 따라 미리 받거나 열 때만 받습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { ChatStore } from '../electron/chatStore.mjs';
import { SearchFill } from '../electron/searchFill.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fakeSafe = () => {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'keychain', encryptString: (t) => mask(Buffer.from(t, 'utf8')), decryptString: (b) => mask(b).toString('utf8') };
};
async function setup({ keepFiles } = {}) {
  const store = new ChatStore({ dir: mkdtempSync(join(tmpdir(), 'ohabout-cache-')), safeStorage: fakeSafe(), flushMs: 5 });
  await store.open('http://room.test', 1);
  const pair = e2ee.generateKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() });
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  const server = { calls: [], files: new Map(), downloads: [] };
  const content = new Content({
    vault, store, ...(keepFiles ? { keepFiles } : {}),
    api: async (method, path) => { server.calls.push(`${method} ${path}`); return { members: [] }; },
    upload: async (path, bytes) => { const id = `f${server.files.size + 1}`; server.files.set(id, Buffer.from(bytes)); return { file: { id } }; },
    download: async (path) => { const id = path.split('/').pop(); server.downloads.push(id); return { bytes: server.files.get(id) }; },
  });
  const file = await content.uploadFile(7, Buffer.from('첨부 내용'), { name: 'a.txt', mime: 'text/plain' });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { body: '서버에서 받은 글', files: [file.id] });
  const row = { id: 9, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: sent.body, bodyRev: 0, meta: { files: [{ id: file.id, size: 40 }] } };
  return { store, content, server, row, file };
}

test('받은 글을 서버에 알리지 않음: 실시간 이벤트로 온 글은 풀리는 대로 사본에 들어가고, 전달 확인 요청은 나가지 않음', async () => {
  const { store, content, server, row } = await setup();
  const event = content.openEvent({ type: 'event', roomId: 7, event: 'message.created', data: row });
  assert.equal(event.data.body, '서버에서 받은 글');
  assert.equal(store.get(7, 9).text, '서버에서 받은 글');
  await content.keeping;
  assert.ok(!server.calls.some((c) => c.includes('/api/delivery')), server.calls.join(' | '));
  for (const name of ['receive', 'confirm', 'drain']) assert.equal(typeof content[name], 'undefined', name);
  store.close();
});

test('첨부 받기 정책: Mac 은 글을 푸는 대로 미리 받아 두고(always), 열 때만 받는 기기(open)는 그 파일을 열 때 받아 둠', async () => {
  const mac = await setup();
  mac.content.openMessage(mac.row);
  await mac.content.keeping;
  assert.deepEqual([mac.store.hasFile(mac.file.id), mac.server.downloads], [true, [mac.file.id]]);
  // 미리 받아 둔 것이 있으면 다시 받지 않음
  assert.equal((await mac.content.downloadFile(7, mac.file.id)).bytes.toString(), '첨부 내용');
  assert.equal(mac.server.downloads.length, 1);
  mac.store.close();

  const phone = await setup({ keepFiles: 'open' });
  phone.content.openMessage(phone.row);
  await phone.content.keeping;
  assert.deepEqual([phone.store.hasFile(phone.file.id), phone.server.downloads], [false, []]);
  const got = await phone.content.downloadFile(7, phone.file.id);
  assert.deepEqual([got.bytes.toString(), got.name, phone.store.hasFile(phone.file.id)], ['첨부 내용', 'a.txt', true]);
  phone.store.close();
});

test('사본이 없는 기기: 방 목록을 받으면 내가 참여한 방 번호를 알려 주고(onRooms), 받는 동안 busy 로 "지난 대화를 받는 중"을 알림', async () => {
  const seen = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const index = {
    ready: Promise.resolve(), setRooms() {}, cursor: () => ({ head: 0, tail: 0, done: true, at: Date.now() }), setCursor() {}, clearRoom() {}, flush() {},
    threadSeen: () => 0, setThreadSeen() {}, count: 0,
  };
  const fill = new SearchFill({
    index, gapMs: 0, onRooms: (ids) => seen.push(ids),
    request: async (method, path) => {
      if (path === '/api/rooms') { await gate; return { rooms: [{ id: 3, joined: true, spaceId: 1, title: '가' }, { id: 4, joined: false, spaceId: 1, title: '나' }] }; }
      if (path === '/api/rooms?archived=1') return { rooms: [{ id: 5, joined: true, spaceId: 1, title: '보관' }] };
      return { messages: [], hasMore: false };
    },
  });
  assert.equal(fill.busy, false);
  fill.start('connected');
  assert.equal(fill.busy, true); // 받는 동안: 화면이 "지난 대화를 받는 중"을 보임(search:status 의 filling)
  release();
  // CI 에서 느려도 넘어가지 않게 넉넉히(최대 15초) 기다리되, 받으면 곧바로 다음으로
  for (const end = Date.now() + 15000; !seen.length && Date.now() < end;) await new Promise((r) => setTimeout(r, 10));
  fill.stop();
  assert.deepEqual(seen[0], [3, 5]);
  // 방 목록이 아닌 답(200 인데 rooms 가 없음, 한쪽만 목록): 빈 목록으로 보지 않고 그 바퀴를 그만둠(색인·사본을 건드리지 않음)
  for (const bad of [() => ({ status: 'maintenance' }), (path) => (path === '/api/rooms' ? { rooms: [] } : {}), () => null]) {
    const calls = { rooms: 0, set: 0 };
    const f = new SearchFill({ index: { ...index, setRooms() { calls.set += 1; } }, gapMs: 0, retryMs: 60e3, onRooms: () => { calls.rooms += 1; }, request: async (method, path) => bad(path) });
    f.start('rooms');
    await new Promise((r) => setTimeout(r, 60));
    f.stop();
    assert.deepEqual(calls, { rooms: 0, set: 0 });
  }
});

test('메인 프로세스: 전달 확인 모듈이 없고, 나간 방의 사본은 직접 나갔을 때만 바로 지우며, 찾기 상태로 받는 중인지 알려 줌', () => {
  const main = readFileSync(join(here, '../electron/main.mjs'), 'utf8');
  assert.equal(existsSync(join(here, '../electron/delivery.mjs')), false);
  assert.ok(!/delivery/i.test(main));
  assert.ok(!readFileSync(join(here, '../core/connection.mjs'), 'utf8').includes('X-Room-Ack'));
  // 사본을 바로 지우는 것은 내가 이 앱에서 직접 나갔을 때뿐. 방 서버가 "빠졌다"고 알린 것과 목록에 없는 것은 표시만 해 두고 7일 뒤에 지움
  assert.match(main, /if \(leaving\) dropRoomCopy\(Number\(leaving\[1\]\), roomCopyDeps\(\)\);/);
  assert.match(main, /raw\.data\?\.left === orchestrator\.me\.id\) noteLeftRoom\(Number\(raw\.roomId\)\)/);
  assert.match(main, /onRooms: \(ids\) => \{\n    orchestrator\.solo\.setJoined\(ids\);\n    sweepLeft\(ids\)/);
  assert.equal((main.match(/dropRoomCopy\(/g) || []).length, 1);
  assert.match(main, /e\?\.status === 404 && e\?\.code === 'no_room' \? 'gone' : 'unknown'/);
  assert.match(main, /handle\('search:status', \(\) => \(\{ filling: searchFill\.filling,/);
  assert.match(readFileSync(join(here, '../src/dialogs/SearchPalette.jsx'), 'utf8'), /\{bare && filling && <div className="palette-empty" role="status"><LoadingText text=\{historyFilling\(\)\} \/>/);
});

test('연결 직후 쉬는 동안 멈추면(로그아웃): 쉬고 난 뒤 방 목록을 받지 않고 다시 시도도 걸지 않음', async () => {
  const asked = [];
  const index = {
    ready: Promise.resolve(), setRooms() {}, cursor: () => ({ head: 0, tail: 0, done: true, at: Date.now() }), setCursor() {}, clearRoom() {}, flush() {},
    threadSeen: () => 0, setThreadSeen() {}, count: 0,
  };
  const fill = new SearchFill({
    index, gapMs: 0, retryMs: 10, startJitterMs: 40, random: () => 1,
    request: async (method, path) => { asked.push(path); throw new Error('offline'); },
  });
  const keep = setInterval(() => {}, 1000); // 쉬는 타이머가 unref 라 시험 프로세스가 먼저 끝나지 않게
  const run = fill.start('connected');
  fill.stop();
  await run;
  await new Promise((r) => setTimeout(r, 60));
  clearInterval(keep);
  assert.deepEqual(asked, []);
  assert.equal(fill.retryTimer, null);
  assert.equal(fill.busy, false);
});
