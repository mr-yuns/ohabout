import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { plainStorage, adoptKeychainFiles } from '../electron/plainStorage.mjs';
import { safeBox } from '../electron/keyStore.mjs';

test('키체인을 쓰지 않는 보관: 넣은 값을 그대로 되읽고, 예전 형식은 열지 않음', async () => {
  const box = safeBox(plainStorage());
  assert.equal(await box.available(), true);
  const sealed = await box.seal('{"v":1}');
  assert.equal(await box.open(sealed), '{"v":1}');
  await assert.rejects(async () => box.open(Buffer.from('v10키체인으로잠근값')));
});

test('예전 판(0.5.0·0.5.1)이 키체인으로 잠근 열쇠는 이 형식으로 옮겨 그때 받아 둔 대화를 그대로 읽고, 풀지 못한 것만 지움(한 번만)', async () => {
  const { ChatStore } = await import('../electron/chatStore.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-plain-'));
  // 옛 앱의 키체인을 흉내 냄: 'v10' 머리를 붙여 뒤집음
  const keychain = {
    isEncryptionAvailable: () => true,
    encryptString: (t) => Buffer.concat([Buffer.from('v10'), Buffer.from([...Buffer.from(t, 'utf8')].reverse())]),
    decryptString: (b) => { if (b.subarray(0, 3).toString() !== 'v10') throw new Error('열 수 없음'); return Buffer.from([...b.subarray(3)].reverse()).toString('utf8'); },
  };
  const old = new ChatStore({ dir: join(dir, 'chats'), safeStorage: keychain });
  await old.open('http://s', 7);
  old.put(1, 5, { by: 2, mid: 'm5', rev: 0, text: '옛 앱이 받아 둔 글' });
  old.close();
  writeFileSync(join(dir, 'session-key.bin'), keychain.encryptString('{"v":2}'));
  // 다른 계정 폴더의 열쇠는 풀 수 없음(다른 키체인)
  mkdirSync(join(dir, 'private', 'abc', '9'), { recursive: true });
  writeFileSync(join(dir, 'private', 'abc', '9', 'key.bin'), Buffer.from('다른 키체인'));
  writeFileSync(join(dir, 'config.json'), '{}');
  const open = async (raw) => keychain.decryptString(raw);
  assert.deepEqual(await adoptKeychainFiles(dir, open), { moved: 2, dropped: 1, kept: 0 });
  const now = new ChatStore({ dir: join(dir, 'chats'), safeStorage: plainStorage() });
  await now.open('http://s', 7);
  assert.equal(now.persistent, true);
  assert.equal(now.get(1, 5)?.text, '옛 앱이 받아 둔 글'); // 지우지 않고 이어서 읽음
  now.close();
  assert.equal(await safeBox(plainStorage()).open(readFileSync(join(dir, 'session-key.bin'))), '{"v":2}');
  assert.ok(!existsSync(join(dir, 'private', 'abc', '9')) && existsSync(join(dir, 'config.json')));
  assert.equal(await adoptKeychainFiles(dir, open), null); // 한 번만
});

test('예전 열쇠를 풀었는데 쓰지 못하면(디스크 가득 등) 대화 보관소를 지우지 않고, 다음 실행에서 다시 옮김', async () => {
  const { ChatStore } = await import('../electron/chatStore.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-plain-'));
  const keychain = {
    isEncryptionAvailable: () => true,
    encryptString: (t) => Buffer.concat([Buffer.from('v10'), Buffer.from([...Buffer.from(t, 'utf8')].reverse())]),
    decryptString: (b) => { if (b.subarray(0, 3).toString() !== 'v10') throw new Error('열 수 없음'); return Buffer.from([...b.subarray(3)].reverse()).toString('utf8'); },
  };
  const old = new ChatStore({ dir: join(dir, 'chats'), safeStorage: keychain });
  await old.open('http://s', 7);
  old.put(1, 5, { by: 2, mid: 'm5', rev: 0, text: '옛 앱이 받아 둔 글' });
  old.close();
  const keyFile = (await import('node:fs')).readdirSync(join(dir, 'chats'), { recursive: true }).map(String).find((p) => p.endsWith('key.bin'));
  const full = join(dir, 'chats', keyFile);
  // 쓰기 자리를 폴더로 막아 쓰기만 실패하게 함
  mkdirSync(`${full}.tmp`);
  writeFileSync(join(`${full}.tmp`, 'x'), '');
  const open = async (raw) => keychain.decryptString(raw);
  assert.deepEqual(await adoptKeychainFiles(dir, open), { moved: 0, dropped: 0, kept: 1 });
  assert.ok(existsSync(full) && existsSync(join(full, '..', 'chats.log')), '열쇠와 대화 기록을 지우지 않음');
  assert.ok(!existsSync(join(dir, 'storage-v2')), '표시를 남기지 않아 다음 실행에서 다시 함');
  assert.ok(!existsSync(`${full}.tmp`), '쓰다 만 자리는 치움');
  // 다음 실행: 쓸 수 있게 되면 옮기고 그때 받아 둔 글을 그대로 읽음
  assert.deepEqual(await adoptKeychainFiles(dir, open), { moved: 1, dropped: 0, kept: 0 });
  const now = new ChatStore({ dir: join(dir, 'chats'), safeStorage: plainStorage() });
  await now.open('http://s', 7);
  assert.equal(now.get(1, 5)?.text, '옛 앱이 받아 둔 글');
  now.close();
  assert.equal(await adoptKeychainFiles(dir, open), null);
});
