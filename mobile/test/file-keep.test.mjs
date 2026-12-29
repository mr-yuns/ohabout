// 붙인 파일을 기기에 남기는 보관(bridge/fileKeep.js, 2026-12-23): 앱을 어느 때 꺼도 온전한 것만 돌아오고, 주인 없는 것은 남지 않는지
import test from 'node:test';
import assert from 'node:assert/strict';
import { FileKeep, KEEP_MAX, keepDisk } from '../src/bridge/fileKeep.js';
import { DraftStore, DROP_WAIT_MS } from '../src/bridge/draftStore.js';
import { diskFs as fakeFs } from './support/diskFs.mjs';

const key = new Uint8Array(32).fill(7);
const bytes = (n, fill = 1) => new Uint8Array(n).map((_, i) => (i * 31 + fill) & 255);

const keeper = (fs, o = {}) => new FileKeep({ disk: keepDisk(fs).open(o.name || 'ohabout-files-1@a.example.com'), key, userId: 1, ...o });
const settle = () => new Promise((r) => { setTimeout(r, 20); });

test('남긴 파일은 다시 켜도 그대로 읽히고, 디스크에는 잠긴 내용과 번호만 있음', async () => {
  const fs = fakeFs(); const a = keeper(fs); await a.open(new Map());
  const big = bytes(1_000_003); const small = new TextEncoder().encode('비밀 내용입니다');
  await a.put('k1', big); await a.put('k2', small);
  assert.ok([...fs.files].every(([p, d]) => !/비밀|pdf/.test(p) && !Buffer.from(d, 'base64').includes(Buffer.from(small))));
  assert.ok([...fs.files.values()].every((d) => Buffer.from(d, 'base64').length <= 384 * 1024), '조각으로 나눔');
  const b = keeper(fs); await b.open(new Map([['k1', big.length], ['k2', small.length]]));
  assert.deepEqual([Buffer.compare(await b.read('k1'), big), new TextDecoder().decode(await b.read('k2'))], [0, '비밀 내용입니다']);
});

test('쓰다가 꺼진 파일·줄에 없는 파일은 없는 것으로 보고 치움', async () => {
  const fs = fakeFs(); const a = keeper(fs); await a.open(new Map());
  await a.put('whole', bytes(900_000)); await a.put('orphan', bytes(10)); await a.put('half', bytes(900_000));
  fs.files.delete([...fs.files.keys()].find((p) => p.endsWith('half.ok')));
  const b = keeper(fs); await b.open(new Map([['whole', 900_000], ['half', 900_000], ['never', 5]])); await settle();
  assert.deepEqual(['whole', 'half', 'never', 'orphan'].map((k) => b.has(k)), [true, false, false, false]);
  assert.deepEqual([...new Set([...fs.files.keys()].map((p) => p.split('/').at(-1).split('.')[0]))], ['whole']);
});

test('다른 파일로 바꿔 놓거나 다른 계정·열쇠로 열면 내용을 주지 않음', async () => {
  const fs = fakeFs(); const a = keeper(fs); await a.open(new Map());
  await a.put('k1', bytes(20, 1)); await a.put('k2', bytes(20, 2));
  const at = (n) => [...fs.files.keys()].find((p) => p.endsWith(n));
  fs.files.set(at('k1.0'), fs.files.get(at('k2.0')));
  const all = new Map([['k1', 20], ['k2', 20]]);
  const b = keeper(fs); await b.open(all);
  assert.deepEqual([await b.read('k1'), !!(await b.read('k2')), b.has('k1')], [null, true, false]);
  for (const other of [{ userId: 2 }, { key: new Uint8Array(32).fill(8) }]) { const c = keeper(fs, other); await c.open(all); assert.equal(await c.read('k2'), null); }
});

test('한도를 넘거나 쓰지 못하면 붙일 때 바로 까닭을 말하고 반쪽을 남기지 않음', async () => {
  const fs = fakeFs(); const a = keeper(fs, { max: 1000 }); await a.open(new Map());
  await a.put('k1', bytes(600));
  await assert.rejects(a.put('k2', bytes(500)), { code: 'keep_full', message: /보내지 않은 파일이 너무 많아요/ });
  a.drop(['k1']); await a.put('k2', bytes(500)); // 지우면 자리가 남
  fs.full = true;
  await assert.rejects(a.put('k3', bytes(100)), { code: 'keep_failed', message: /저장 공간을 확인해 주세요/ });
  await settle();
  assert.deepEqual([a.has('k2'), a.has('k3'), [...fs.files.keys()].some((p) => p.includes('k3'))], [true, false, false]);
  assert.equal(KEEP_MAX, 500 * 1024 * 1024);
});

test('쓰는 사이에 빼면 남지 않고, 로그아웃한 뒤에는 쓰지 않음. 계정 폴더째 지우기와 없는 계정의 폴더 치우기', async () => {
  const fs = fakeFs(); const disk = keepDisk(fs); const a = keeper(fs); await a.open(new Map());
  const writing = a.put('k1', bytes(2_000_000)); a.drop(['k1']); await writing; await settle();
  assert.deepEqual([a.has('k1'), fs.files.size], [false, 0]);
  await a.stop(); await a.put('k2', bytes(10)); assert.equal(fs.files.size, 0);
  for (const name of ['me@a', 'parked@a', 'gone@a']) { const k = keeper(fs, { name }); await k.open(new Map()); await k.put('x', bytes(5)); }
  await disk.keepOnly(['me@a', 'parked@a']);
  const folders = () => [...new Set([...fs.files.keys()].map((p) => p.split('/')[1]))].sort();
  assert.deepEqual(folders(), ['me_a', 'parked_a']);
  await disk.drop('me@a'); await disk.drop('없던 계정');
  assert.deepEqual(folders(), ['parked_a']);
});

test('폴더를 먼저 만들고 백업에서 빼요: 첫 파일을 쓰기 전에 폴더를 만들고 한 번 더 다가감', async () => {
  const fs = fakeFs(); const calls = [];
  for (const op of ['mkdir', 'readdir', 'writeFile']) { const f = fs[op]; fs[op] = (o) => { calls.push(op); return f(o); }; }
  const a = keeper(fs); await a.open(new Map()); await a.put('k1', bytes(5));
  assert.ok(calls.indexOf('mkdir') >= 0 && calls.indexOf('mkdir') < calls.indexOf('writeFile'));
  assert.ok(calls.slice(calls.indexOf('mkdir') + 1, calls.indexOf('writeFile')).includes('readdir'), calls.join());
});

// 줄과 파일을 함께: 화면(roomDraft.js·aiDraft.js)이 줄에 kept 를 적었을 때 언제 지우는지
function phone() {
  const fs = fakeFs(); const db = new Map();
  const start = async () => {
    const files = keeper(fs);
    const s = new DraftStore({ backend: { entries: async () => [...db], set: async (k, v) => { db.set(k, v); }, delete: async (k) => { db.delete(k); } }, key, userId: 1, files });
    await s.open();
    return { s, files };
  };
  return { fs, db, start };
}
const line = (id) => ({ key: id, name: 'a.jpg', size: 10 });

test('줄에서 빠진 파일: 다른 줄로 옮겨 갔으면 남고, 어디에도 없으면 되돌리기 시간이 지난 뒤 지움. 나간 방은 바로', async (t) => {
  const p = phone(); const { s, files } = await p.start();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const box = { kept: [] }; let out = [];
  s.attach('chat:5/0', { read: () => (box.kept.length ? { text: '', kept: box.kept } : null), clear() { box.kept = []; } });
  s.attach('unsent:5/0', { read: () => (out.length ? out : null), clear() { out = []; } });
  await files.put('a', bytes(10)); await files.put('b', bytes(10));
  box.kept = [line('a'), line('b')]; s.touch('chat:5/0', false, true);
  out = [{ cid: 'c1', kept: [line('a')] }]; s.touch('unsent:5/0', false, true); // 보내기를 누름: a 는 보낼 줄로
  box.kept = []; s.touch('chat:5/0', true, true);
  t.mock.timers.tick(DROP_WAIT_MS - 1);
  assert.deepEqual([files.has('a'), files.has('b')], [true, true], '되돌릴 수 있는 동안');
  t.mock.timers.tick(1);
  assert.deepEqual([files.has('a'), files.has('b')], [true, false]);
  s.dropRoom(5);
  assert.equal(files.has('a'), false, '나간 채널');
});

test('다시 켜면 줄에 적힌 파일만 살아 있고, 줄을 읽지 못하면 파일을 건드리지 않음', async () => {
  const p = phone(); const one = await p.start();
  await one.files.put('a', bytes(10)); await one.files.put('lone', bytes(10));
  one.s.attach('chat:5/0', { read: () => ({ text: '', kept: [line('a')] }), clear() {} }); one.s.touch('chat:5/0', false, true);
  await one.s.stop();
  const two = await p.start(); await settle();
  assert.deepEqual([two.files.has('a'), two.files.has('lone'), two.s.attach('chat:5/0', { read: () => null, clear() {} }).kept.length], [true, false, 1]);
  assert.ok(![...p.fs.files.keys()].some((f) => f.includes('lone')));
  const before = p.fs.files.size;
  const broken = new DraftStore({ backend: { entries: async () => { throw new Error('x'); }, set: async () => {}, delete: async () => {} }, key, userId: 1, files: keeper(p.fs) });
  await broken.open(); await settle();
  assert.equal(p.fs.files.size, before);
});
