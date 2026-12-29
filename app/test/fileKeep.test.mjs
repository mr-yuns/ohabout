// 붙여 두고 보내지 않은 파일의 보관(electron/fileKeep.mjs): 잠가 두기, 한도·공간 부족, 껐다 켜기, 주인 없는 파일, 로그아웃·계정 바꾸기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { decryptBytes, encryptBytes } from '../electron/e2ee.mjs';
import { FileKeep } from '../electron/fileKeep.mjs';

const uuid = () => crypto.randomUUID();
function mac(o = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'file-keep-'));
  const key = crypto.randomBytes(32);
  const about = (kind) => ({ roomId: 1, kind, keyVersion: 1 });
  const warns = [];
  const box = { dir, warns, scope: dir };
  box.start = (more = {}) => {
    const keep = new FileKeep({
      dir: () => box.scope, seal: async (id, b) => encryptBytes(key, b, about(`f.${id}`)), open: async (id, b) => decryptBytes(key, b, about(`f.${id}`)),
      sealList: (b) => encryptBytes(key, b, about('files')), openList: (b) => decryptBytes(key, b, about('files')), warn: (t, e) => warns.push([t, e?.code]), ...o, ...more,
    });
    keep.load();
    return keep;
  };
  box.names = () => { try { return readdirSync(join(dir, 'files')).sort(); } catch { return []; } };
  return box;
}
const bytes = (n, fill = 7) => Buffer.alloc(n, fill);
const info = (name) => ({ placeOk: '', group: 'room', roomId: 5, name, mime: 'text/plain' });

test('내용도 이름도 잠가서 두고, 앱을 껐다 켜도 붙인 순서대로 그대로 꺼냄', async () => {
  const m = mac(); const [a, b] = [uuid(), uuid()];
  const k = m.start();
  await k.put(a, Buffer.from('계약서 내용'), info('계약서.txt'));
  await k.put(b, Buffer.from('견적 내용'), info('견적.txt'));
  k.note(a, { up: 'srv-1', ups: ['srv-0', 'srv-1'] });
  assert.deepEqual(m.names(), [`${a}.bin`, `${b}.bin`, 'list.bin'].sort());
  for (const n of m.names()) assert.ok(!/계약|견적|srv-1/.test(readFileSync(join(m.dir, 'files', n), 'utf8')), n);
  const later = m.start();
  assert.deepEqual(later.list().map((r) => [r.id, r.name, r.roomId]), [[a, '계약서.txt', 5], [b, '견적.txt', 5]]);
  assert.equal((await later.read(a)).toString(), '계약서 내용');
  assert.deepEqual([later.byUp(5, 'srv-0')?.id, later.byUp(5, 'srv-1')?.id, later.byUp(6, 'srv-1')], [a, a, null], '다시 올려 번호가 바뀌어도 찾고, 다른 방에서는 찾지 못함');
  later.drop([a, b]);
  assert.deepEqual(m.names(), []);
  assert.deepEqual(m.warns, []);
});

test('한도를 넘으면 붙일 때 바로 알리고 아무것도 남기지 않음(쓰는 중인 것까지 셈)', async () => {
  const m = mac({ max: 100 }); const k = m.start(); const a = uuid();
  const first = k.put(a, bytes(60), info('a'));
  await assert.rejects(k.put(uuid(), bytes(60), info('b')), { code: 'keep_full' });
  await first;
  assert.throws(() => k.check(41), { code: 'keep_full' });
  k.check(40);
  assert.deepEqual(m.names(), [`${a}.bin`, 'list.bin'].sort());
  k.drop([a]);
  k.check(100);
});

test('저장 공간이 모자라거나 쓰지 못하면 까닭이 든 오류를 던지고 쓰다 만 것을 치움', async () => {
  for (const [code, want] of [['ENOSPC', 'no_space'], ['EDQUOT', 'no_space'], ['EACCES', 'keep_failed']]) {
    const m = mac(); const a = uuid();
    const k = m.start({ seal: async () => { throw Object.assign(new Error(code), { code }); } });
    await assert.rejects(k.put(a, bytes(5), info('a')), (e) => e.code === want && !!e.message && !e.message.includes(code), code);
    assert.deepEqual([k.get(a), m.names()], [null, []]);
    k.check(1);
  }
});

test('남기는 사이에 빼거나 로그인이 끝나면 다 쓴 뒤에도 남지 않음', async () => {
  const m = mac(); let go;
  const gate = new Promise((r) => { go = r; });
  const k = m.start({ seal: async (id, b) => { await gate; return b; } });
  const [a, b] = [uuid(), uuid()];
  const one = k.put(a, bytes(5), info('a')); const two = k.put(b, bytes(5), info('b'));
  k.drop([a]); k.close();
  go();
  assert.deepEqual([await one, await two], [null, null]);
  assert.deepEqual([k.list(), m.names().filter((n) => n.endsWith('.bin'))], [[], []]);
});

test('주인 없는 파일: 목록에 없는 것은 켤 때, 화면이 가리키지 않는 것은 알려 줄 때 치우고, 이번에 새로 붙인 것은 두지 않은 채 지우지 않음', async () => {
  const m = mac(); const [a, b, c, stray] = [uuid(), uuid(), uuid(), uuid()];
  const k = m.start();
  await k.put(a, bytes(3), info('a')); await k.put(b, bytes(3), info('b'));
  writeFileSync(join(m.dir, 'files', `${stray}.bin`), 'x'); writeFileSync(join(m.dir, 'files', `${stray}.bin.tmp`), 'x');
  const later = m.start();
  assert.deepEqual(m.names(), [`${a}.bin`, `${b}.bin`, 'list.bin'].sort());
  await later.put(c, bytes(3), info('c'));
  later.only([a]);
  assert.deepEqual(later.list().map((r) => r.id), [a, c]);
  later.only([]);
  assert.deepEqual(later.list().map((r) => r.id), [a, c], '한 번 확인한 것은 다시 묻지 않음(창을 새로 고쳐도 붙여 둔 것이 사라지지 않게)');
});

test('로그아웃하면 폴더째 지우고, 만료·계정 바꾸기는 남겨 둔 채 다른 계정에 보이지 않음', async () => {
  const m = mac(); const a = uuid(); const k = m.start();
  await k.put(a, bytes(3), info('a'));
  k.close();
  m.scope = mkdtempSync(join(tmpdir(), 'file-keep-other-')); k.load();
  assert.deepEqual([k.list(), await k.read(a)], [[], null]);
  m.scope = m.dir; k.load();
  assert.equal(k.list().length, 1);
  k.clear();
  assert.deepEqual([k.list(), existsSync(join(m.dir, 'files'))], [[], false]);
});

test('잠글 수 없는 Mac 이면 디스크에 쓰지 않고, 목록이 깨졌으면 까닭을 기록하고 새로 시작함', async () => {
  const m = mac(); m.scope = '';
  const none = m.start();
  assert.deepEqual([none.ready, await none.put(uuid(), bytes(3), info('a')), m.names()], [false, null, []]);
  m.scope = m.dir;
  const k = m.start(); const a = uuid();
  await k.put(a, bytes(3), info('a'));
  writeFileSync(join(m.dir, 'files', 'list.bin'), 'broken');
  const later = m.start();
  assert.deepEqual([later.list(), m.names().filter((n) => n !== 'list.bin'), m.warns.length], [[], [], 1]);
  await later.put(a, bytes(3), info('a'));
  assert.equal(m.start().list().length, 1);
});
