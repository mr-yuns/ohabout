import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { plainStorage, adoptKeychainFiles, hasKeychainFiles } from '../electron/plainStorage.mjs';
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

// 옛 앱의 키체인을 흉내 냄. ask: 풀 때마다 기다리는 답(키체인 창)
const oldChain = (ask = async () => {}) => {
  const seal = (t) => Buffer.concat([Buffer.from('v10'), Buffer.from([...Buffer.from(t, 'utf8')].reverse())]);
  return { seal, open: async (raw) => { await ask(); if (raw.subarray(0, 3).toString() !== 'v10') throw new Error('열 수 없음'); return Buffer.from([...raw.subarray(3)].reverse()).toString('utf8'); } };
};
const oldMac = (chain) => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-plain-'));
  const room = join(dir, 'chats', 'abc', '7');
  mkdirSync(room, { recursive: true });
  writeFileSync(join(room, 'key.bin'), chain.seal('방 열쇠'));
  writeFileSync(join(room, 'chats.log'), '받아 둔 대화');
  writeFileSync(join(dir, 'session-key.bin'), chain.seal('로그인 열쇠'));
  return { dir, room, login: join(dir, 'session-key.bin') };
};

test('키체인이 묻는 사이: 파일은 그대로이고, 그때 새로 적거나 지운 파일은 늦은 답이 덮거나 되살리지 않음', async () => {
  let answer;
  const chain = oldChain(() => new Promise((ok) => { answer = ok; }));
  const m = oldMac(chain);
  const before = readFileSync(m.login);
  assert.equal(hasKeychainFiles(m.dir), true);
  const work = adoptKeychainFiles(m.dir, chain.open);
  const settle = () => new Promise((ok) => { setTimeout(ok, 5); });
  await settle();
  assert.ok(readFileSync(m.login).equals(before) && !existsSync(join(m.dir, 'storage-v2')), '여기서 꺼져도 다음에 처음부터 다시');
  answer(); await settle(); // 첫 파일은 풀렸지만 둘째를 묻는 중: 아직 아무것도 쓰지 않음
  assert.ok(readFileSync(m.login).equals(before));
  const fresh = await safeBox(plainStorage()).seal('새 로그인의 열쇠');
  writeFileSync(m.login, fresh);
  rmSync(m.room, { recursive: true });
  answer();
  assert.deepEqual(await work, { moved: 0, dropped: 0, kept: 0 });
  assert.ok(readFileSync(m.login).equals(fresh), '새 로그인을 덮지 않음');
  assert.equal(existsSync(m.room), false, '지운 것을 되살리지 않음');
  assert.equal(hasKeychainFiles(m.dir), false);
});

test('늦은 답이 왔을 때 로그인해 쓰는 중이면(ready 가 false) 풀었든 거절했든 하나도 바꾸지 않고 다음 실행에서 옮김', async () => {
  for (const deny of [false, true]) {
    const chain = oldChain(async () => { if (deny) throw new Error('거절'); });
    const m = oldMac(chain);
    assert.deepEqual(await adoptKeychainFiles(m.dir, chain.open, { ready: async () => false }), { moved: 0, dropped: 0, kept: 2 });
    assert.ok(existsSync(join(m.room, 'chats.log')) && hasKeychainFiles(m.dir) && !existsSync(join(m.dir, 'storage-v2')));
    assert.deepEqual(await adoptKeychainFiles(m.dir, oldChain().open), { moved: 2, dropped: 0, kept: 0 });
    assert.equal(hasKeychainFiles(m.dir), false);
  }
});
