// 이 Mac 의 대화 보관소(chatStore.mjs)와, 내용 계층이 그것을 쓰는 방식의 시험.
// 대화 내용은 각자의 Mac 에 보관하고, 방 서버는 잠긴 글을 정해진 날 수만 갖고 있다가 내용을 지웁니다(docs/e2ee-design.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { ChatStore } from '../electron/chatStore.mjs';

// safeStorage 를 흉내 냅니다(글자를 뒤집어 "잠금"). available 을 false 로 주면 쓸 수 없는 Mac 입니다.
const fakeSafe = (available = true) => ({
  isEncryptionAvailable: () => available,
  getSelectedStorageBackend: () => 'keychain',
  encryptString: (t) => Buffer.from([...Buffer.from(t, 'utf8')].reverse()),
  decryptString: (b) => Buffer.from([...b].reverse()).toString('utf8'),
});
const tmp = () => mkdtempSync(join(tmpdir(), 'ohabout-chats-'));
const allBytes = (dir) => readdirSync(dir, { recursive: true }).map((n) => join(dir, n)).filter((p) => statSync(p).isFile()).map((p) => readFileSync(p).toString('latin1')).join('\n');

function vaultWith(roomId, version = 1) {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(roomId, new Map([[version, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}

test('확인한 계정 삭제는 Mac의 이전 암호화 로그와 첨부를 교체하고 다른 글을 보존한다', async (t) => {
  const dir = tmp();
  const server = 'http://room.test';
  const serverId = 'test-deletion-server';
  const store = new ChatStore({ dir, safeStorage: fakeSafe() });
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  await store.open(server, 1);
  store.put(7, 11, { by: 2, mid: 'former', rev: 0, text: '지울 사본 '.repeat(700), files: [{ id: 'old-file' }] });
  store.put(7, 12, { by: 3, mid: 'stays', rev: 0, text: '동료의 자료' });
  store.put(7, 13, { by: 2, mid: 'forged', rev: 0, text: '남의 파일 번호를 적은 글', files: [{ id: 'hers' }], threadFiles: { reply: 5, files: [{ id: 'his' }, { id: 'copied' }] } });
  store.writeFile('old-file', new Uint8Array([42, 43]));
  store.flush();
  const log = join(ChatStore.scopeDir(dir, server, 1), 'chats.log');
  const size = statSync(log).size;
  const former = e2ee.generateSignKeyPair();
  const vault = vaultWith(7);
  vault.trust = { users: { 2: { cur: ['', former.signPublicKey] } } };
  const requestId = '3d17a429-4db0-4202-a9fd-92a6df860586';
  const signature = e2ee.sign(former.signKey, e2ee.authorDeletionText(serverId, 2, requestId));
  const content = new Content({ vault, store, api: async () => ({ proofs: [{ userId: 2, requestId, signature }] }) });
  const file = (authorId) => ({ roomId: 7, authorId, key: Buffer.alloc(32, 1), name: 'a.txt', mime: 'text/plain' });
  content.files.set('hers', file(3)); content.files.set('his', file(4)); content.copiedFiles.set('7:copied', file(2));
  const result = await content.reconcileDeletedAuthors(serverId);
  assert.deepEqual([[...content.files.keys()], content.copiedFiles.size], [['hers', 'his'], 0], '지운 계정의 파일만 잊고, 그 사람이 번호만 적어 둔 남의 파일은 그대로');
  for (const id of ['hers', 'his']) await assert.rejects(content.downloadFile(7, id), (e) => e.code !== 'gone', id);
  assert.deepEqual(result.authors, [2]);
  assert.equal(content.openMessage({ id: 11, roomId: 7, authorId: 2, body: '늦은 응답', meta: {} }).body, '');
  await assert.rejects(content.downloadFile(7, 'old-file'), { code: 'gone' });
  assert.ok(statSync(log).size < size);
  assert.equal(store.hasFile('old-file'), false);
  store.close();
  await store.open(server, 1);
  assert.equal(store.get(7, 11), null);
  assert.equal(store.get(7, 12).text, '동료의 자료');
});

test('보관소: 넣은 내용이 앱을 다시 열어도 남고, 디스크에는 평문이 없으며, 계정마다 따로임', async () => {
  const dir = tmp();
  const a = new ChatStore({ dir, safeStorage: fakeSafe(), flushMs: 5 });
  await a.open('http://room.test', 1);
  assert.equal(a.persistent, true);
  a.put(7, 11, { by: 1, mid: 'm1', rev: 0, text: '분기 계약 해지 조건을 정리했습니다' });
  a.put(7, 12, { by: 2, mid: 'm2', rev: 0, text: '두 번째 글' });
  a.put(7, 12, { by: 2, mid: 'm2', rev: 1, text: '두 번째 글(고침)' });
  a.put(7, 12, { by: 2, mid: 'm2', rev: 0, text: '두 번째 글' }); // 옛 내용으로는 되돌아가지 않음
  a.remove(7, 11);
  a.put(7, 13, { by: 1, mid: 'm3', rev: 0, text: '세 번째 글' });
  a.close();
  assert.ok(!allBytes(dir).includes('두 번째 글') && !allBytes(dir).includes('세 번째'), '디스크에 평문이 없어야 함');
  for (const p of readdirSync(dir, { recursive: true }).map((n) => join(dir, n)).filter((x) => statSync(x).isFile())) assert.equal(statSync(p).mode & 0o777, 0o600, p);

  const b = new ChatStore({ dir, safeStorage: fakeSafe() });
  await b.open('http://room.test', 1);
  assert.equal(b.get(7, 11), null);
  assert.equal(b.get(7, 12).text, '두 번째 글(고침)');
  assert.equal(b.get(7, 13).text, '세 번째 글');
  // 다른 계정·다른 서버의 보관소에는 보이지 않음
  await b.open('http://room.test', 2);
  assert.equal(b.get(7, 12), null);
  await b.open('http://other.test', 1);
  assert.equal(b.get(7, 12), null);
  // 로그아웃(close)해도 남고, "내 자료 지우기"(wipe)를 해야 사라짐
  await b.open('http://room.test', 1);
  assert.equal(b.get(7, 13).text, '세 번째 글');
  b.wipe();
  await b.open('http://room.test', 1);
  assert.equal(b.get(7, 13), null);
});

test('보관소: safeStorage 를 쓸 수 없으면 디스크에 남기지 않고, 열쇠 파일이 풀리지 않으면 기존 보관소를 덮어쓰지 않음', async () => {
  const dir = tmp();
  const off = new ChatStore({ dir, safeStorage: fakeSafe(false) });
  await off.open('http://room.test', 1);
  off.put(7, 1, { by: 1, mid: 'a', rev: 0, text: '메모리에만' });
  assert.equal(off.persistent, false);
  assert.equal(off.get(7, 1).text, '메모리에만');
  off.close();
  assert.ok(!existsSync(dir) || !allBytes(dir).includes('메모리에만'));

  const dir2 = tmp();
  const a = new ChatStore({ dir: dir2, safeStorage: fakeSafe(), flushMs: 5 });
  await a.open('http://room.test', 1);
  a.put(7, 1, { by: 1, mid: 'a', rev: 0, text: '지켜야 할 글' });
  a.close();
  // 키체인이 다른 값을 돌려주는 Mac(풀리지 않음): 메모리에만 두고 파일은 그대로
  const broken = { ...fakeSafe(), decryptString: () => { throw new Error('키체인 오류'); } };
  const b = new ChatStore({ dir: dir2, safeStorage: broken });
  await b.open('http://room.test', 1);
  assert.equal(b.persistent, false);
  b.put(7, 2, { by: 1, mid: 'b', rev: 0, text: '이번 실행만' });
  b.close();
  const c = new ChatStore({ dir: dir2, safeStorage: fakeSafe() });
  await c.open('http://room.test', 1);
  assert.equal(c.get(7, 1).text, '지켜야 할 글');
});

test('내용 계층: 푼 글을 보관소에 넣고, 서버가 내용을 지운 글은 보관소에서 꺼내 보여 주며, 없으면 "이 Mac 에 없는 글"', async () => {
  const dir = tmp();
  const store = new ChatStore({ dir, safeStorage: fakeSafe(), flushMs: 5 });
  await store.open('http://room.test', 1);
  const vault = vaultWith(7);
  const content = new Content({ vault, store, api: async () => ({ members: [] }) });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'ai_draft', asAi: true, body: '위약금은 절반입니다', meta: { title: '해지 조건', sources: 'contracts/a.md' } });
  const row = { id: 9, roomId: 7, kind: 'ai_draft', authorId: 1, keyVersion: 1, body: sent.body, meta: {}, authorName: '나' };
  assert.equal(content.openMessage(row).body, '위약금은 절반입니다');
  // 서버가 보관 기한이 지나 내용을 지운 뒤(줄은 남고 body 가 비어 옴)
  const purged = { ...row, body: '', purged: true };
  const again = content.openMessage(purged);
  assert.deepEqual([again.body, again.meta.title, again.meta.sources, again.locked, again.purged], ['위약금은 절반입니다', '해지 조건', 'contracts/a.md', undefined, undefined]);
  // 방 열쇠를 잃어도(비밀번호 재설정 등) 이 Mac 에 받아 둔 글은 그대로 읽음
  vault.roomKeys.delete(7);
  assert.equal(content.openMessage(purged).body, '위약금은 절반입니다');
  // 받아 둔 적 없는 글은 "이 Mac 에 없는 글"
  const gone = content.openMessage({ ...purged, id: 10 });
  assert.deepEqual([gone.body, gone.locked], ['', 'gone']);
  // 서버가 "지운 글"이라고만 표시한 것: 화면에는 지운 메시지로 보이지만 이 Mac 에 받아 둔 내용은 남김(서버가 남의 Mac 의 대화를 지우게 하지 못하게)
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  const mid = store.get(7, 9).mid;
  assert.deepEqual([content.openMessage({ ...purged, deleted: true }).body, store.get(7, 9)?.text], ['', '위약금은 절반입니다']);
  // 서명이 붙어 있어도 글쓴이의 서명이 아니거나 다른 글에 붙었던 서명이면 남김
  const other = e2ee.generateSignKeyPair();
  for (const deleteSig of [e2ee.sign(other.signKey, e2ee.deleteMessage({ roomId: 7, messageId: 9, mid })), vault.sign(e2ee.deleteMessage({ roomId: 7, messageId: 8, mid })), vault.sign(e2ee.deleteMessage({ roomId: 7, messageId: 9, mid: 'other' })), 'x']) {
    content.openMessage({ ...purged, deleted: true, deleteSig });
    assert.equal(store.get(7, 9)?.text, '위약금은 절반입니다');
  }
  // 글쓴이의 앱이 지울 때 [방, 글, 글 식별자]에 서명해 올린 값이 확인되면 이 Mac 에서도 지움
  const shown = content.openMessage({ ...purged, deleted: true, deleteSig: vault.sign(e2ee.deleteMessage({ roomId: 7, messageId: 9, mid })) });
  assert.deepEqual([shown.body, shown.deleteSig, store.get(7, 9)], ['', undefined, null]);
  // 서버가 만든 안내 글은 평문 그대로(내용이 지워진 글로 보지 않음)
  assert.equal(content.openMessage({ id: 11, roomId: 7, kind: 'system', authorId: 1, keyVersion: 0, body: '', meta: {} }).locked, undefined);
});

test('내용 계층: 첨부의 잠긴 내용을 이 Mac 에 받아 두고, 서버에서 사라진 뒤에도 엶', async () => {
  const dir = tmp();
  const store = new ChatStore({ dir, safeStorage: fakeSafe(), flushMs: 5 });
  await store.open('http://room.test', 1);
  const vault = vaultWith(7);
  const server = new Map(); // 서버의 첨부(잠긴 바이트)
  let downloads = 0;
  const content = new Content({
    vault, store, api: async () => ({ members: [] }),
    upload: async (path, bytes) => { server.set('f1', Buffer.from(bytes)); return { file: { id: 'f1' } }; },
    download: async (path) => {
      downloads += 1;
      const id = path.split('/').pop();
      if (!server.has(id)) throw Object.assign(new Error('파일을 찾을 수 없어요.'), { code: 'no_file', status: 404 });
      return { bytes: server.get(id), messageId: 9 };
    },
  });
  await content.uploadFile(7, Buffer.from('계약서 본문'), { name: '계약서.txt', mime: 'text/plain' });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { body: '첨부 보냅니다', files: ['f1'] });
  const row = { id: 9, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: sent.body, meta: { files: [{ id: 'f1', size: 0 }] } };
  assert.equal(content.openMessage(row).meta.files[0].name, '계약서.txt');
  await content.keeping; // 뒤에서 받아 두는 일이 끝남
  assert.equal(store.hasFile('f1'), true);
  assert.ok(!allBytes(dir).includes('계약서 본문'), '받아 둔 첨부도 잠긴 채여야 함');
  // 서버가 보관 기한이 지나 첨부와 글 내용을 지움
  server.clear();
  const before = downloads;
  const got = await content.downloadFile(7, 'f1');
  assert.deepEqual([got.bytes.toString(), got.name, got.mime, downloads], ['계약서 본문', '계약서.txt', 'text/plain', before]);
  // 앱을 다시 연 뒤(메모리의 파일 열쇠가 없음)에도, 지워진 글을 보관소에서 꺼내면 첨부를 엶
  content.forget();
  const purged = { ...row, body: '', purged: true };
  assert.equal(content.openMessage(purged).meta.files[0].name, '계약서.txt');
  assert.equal((await content.downloadFile(7, 'f1')).bytes.toString(), '계약서 본문');
  // 이 Mac 에도 서버에도 없는 첨부는 까닭을 알려 줌
  store.removeFile('f1');
  await assert.rejects(content.downloadFile(7, 'f1'), (e) => e.code === 'gone');
});

test('1:1 대화 나가기: 그 방의 시작점까지의 글과 첨부만 지우고, 그 뒤의 글과 다른 방은 그대로(다시 열어도)', async () => {
  const dir = tmp();
  const a = new ChatStore({ dir, safeStorage: fakeSafe(), flushMs: 5 });
  await a.open('http://room.test', 1);
  a.put(5, 1, { by: 1, mid: 'a1', rev: 0, text: '이전 대화', files: [{ id: 'f1' }] });
  a.writeFile('f1', Buffer.from('잠긴 첨부'));
  a.put(5, 2, { by: 2, mid: 'a2', rev: 0, text: '이전 대화 2' });
  a.put(5, 4, { by: 2, mid: 'a4', rev: 0, text: '나간 뒤의 글' });
  a.put(6, 3, { by: 2, mid: 'b3', rev: 0, text: '다른 방' });
  assert.equal(a.clearRoom(5, 3), 2);
  assert.equal(a.hasFile('f1'), false);
  a.close();
  const b = new ChatStore({ dir, safeStorage: fakeSafe() });
  await b.open('http://room.test', 1);
  assert.deepEqual([b.get(5, 1), b.get(5, 2), b.get(5, 4)?.text, b.get(6, 3)?.text], [null, null, '나간 뒤의 글', '다른 방']);
  assert.equal(b.clearRoom(99, 10), 0);
});
