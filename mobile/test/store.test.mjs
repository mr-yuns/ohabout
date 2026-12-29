// 대화 사본: app/core 의 MemoryStore + IndexedDB 저장소(src/bridge/idb.js). 다시 열면 사본이 돌아오고, 저장소에는 평문이 없으며, 지우면 사라집니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import { MemoryStore, e2ee } from '@core/index.mjs';
import { openBackend, dropBackend } from '../src/bridge/idb.js';
import { trustLocal } from '../src/bridge/session.js';

test('글과 첨부를 잠가 IndexedDB 에 두고, 다시 열면 메모리로 올립니다', async () => {
  const key = e2ee.newKey();
  const backend = openBackend('t-chats-1', indexedDB);
  const store = new MemoryStore({ backend, key });
  await store.open();
  assert.equal(store.persistent, true);
  store.put(7, 101, { by: 3, mid: 'm-101', rev: 0, text: '비밀 회의 내용' });
  store.writeFile('file-1', new Uint8Array([1, 2, 3]));
  await store.flush();
  const rows = await backend.entries();
  assert.deepEqual(rows.map(([k]) => k).sort(), ['f:file-1', 'm:7:101']);
  const sealed = rows.find(([k]) => k === 'm:7:101')[1];
  assert.equal(new TextDecoder().decode(sealed).includes('비밀'), false, '저장소에는 잠긴 바이트만 있습니다');
  backend.close();

  const again = new MemoryStore({ backend: openBackend('t-chats-1', indexedDB), key });
  await again.open();
  assert.equal(again.get(7, 101).text, '비밀 회의 내용');
  assert.deepEqual([...again.readFile('file-1')], [1, 2, 3]);
});

test('다른 열쇠로는 풀리지 않아 버리고, 지우면 데이터베이스가 사라집니다', async () => {
  const backend = openBackend('t-chats-2', indexedDB);
  const store = new MemoryStore({ backend, key: e2ee.newKey() });
  await store.open();
  store.put(1, 1, { by: 1, mid: 'a', rev: 0, text: '하나' });
  await store.flush();
  backend.close();
  const wrong = new MemoryStore({ backend: openBackend('t-chats-2', indexedDB), key: e2ee.newKey() });
  await wrong.open();
  assert.equal(wrong.get(1, 1), null);
  await wrong.flush();
  wrong.backend.close();
  await dropBackend('t-chats-2', indexedDB);
  const names = (await indexedDB.databases()).map((d) => d.name);
  assert.equal(names.includes('t-chats-2'), false);
});

test('열쇠 기억의 기기 사본은 잠가 두고 같은 열쇠로만 읽힙니다', async () => {
  const key = e2ee.newKey();
  const backend = openBackend('t-trust-1', indexedDB);
  const local = trustLocal(backend, key, 5);
  assert.equal(await local.load(), null);
  assert.equal(local.save({ version: 2, pending: false, publicKey: 'pk', trust: { users: {} } }), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual((await local.load()).version, 2);
  assert.equal(await trustLocal(backend, e2ee.newKey(), 5).load(), null);
  assert.equal(await trustLocal(backend, key, 6).load(), null, '다른 사람 번호로는 풀리지 않습니다');
});
