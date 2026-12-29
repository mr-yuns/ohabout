// 붙여 두고 보내지 않은 파일을 껐다 켠 뒤 입력칸에 되살리기(src/lib/keptFiles.js + draftUploads.js + roomCache.js createDraftMemo)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closeFiles, noteFiles, reviveFiles, savedFileIds } from '../src/lib/keptFiles.js';
import { addDraftFiles, resumeDraftFiles, retryDraftFile } from '../src/lib/draftUploads.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { popoutDraftMoves, applyDraftMoves } from '../src/lib/draftKey.js';
import { draftFilesKey, outItem, unsentKey, unsentRecords } from '../src/lib/outbox.js';

const KEY = 'draft:http://s:1:5';
const mine = (k) => k.startsWith('draft:http://s:1:') && !k.includes(':popout');
// localStorage 처럼 Object.keys 로 읽는 저장소
const storageOf = (init = {}) => Object.create({ getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }, setItem(k, v) { this[k] = String(v); }, removeItem(k) { delete this[k]; } }, Object.getOwnPropertyDescriptors(init));
const file = (name, size = 3) => ({ name, size, type: 'text/plain', arrayBuffer: async () => new ArrayBuffer(size) });
beforeEach(() => closeFiles());

/** 메인 하나(남겨 둔 파일)와 그 위에서 켜고 끄는 창 */
function app() {
  const disk = new Map(); const uploads = []; const storage = storageOf(); let n = 0;
  const main = { fail: null };
  const open = () => {
    const memo = createDraftMemo({ note: (k, ids) => noteFiles(k, ids, storage), release: (ids) => ids.forEach((id) => disk.delete(id)) });
    const source = {
      keep: async (f) => { disk.set(f.uploadId, { group: 'room', keep: f.uploadId, roomId: 5, id: '', name: f.name, size: 3 }); return true; },
      again: async (id) => { uploads.push(id); if (main.fail) throw main.fail; const row = disk.get(id); row.id ||= `srv-${++n}`; return { ...row }; },
      cancelDraft: (id) => disk.delete(id), discard: (f) => disk.delete(f.keep),
    };
    const start = () => reviveFiles({ mine, storage, list: async () => [...disk.values()], put: (key, files) => resumeDraftFiles(memo, key, source, files) });
    return { memo, source, start, files: () => (memo.take(KEY)?.files || []).map((f) => f.name) };
  };
  return { disk, uploads, storage, main, open };
}
const settle = () => new Promise((r) => setTimeout(r, 10));

test('붙여만 두고 껐다 켜면 같은 순서로 입력칸에 있고, 다시 올리지 않음', async () => {
  const a = app(); const w = a.open(); await w.start();
  await addDraftFiles(w.memo, KEY, w.source, [file('하나.txt'), file('둘.txt')]);
  assert.deepEqual([w.files(), a.uploads.length], [['하나.txt', '둘.txt'], 2]);
  closeFiles();
  const later = a.open(); await later.start(); await settle();
  assert.deepEqual([later.files(), a.uploads.length], [['하나.txt', '둘.txt'], 2]);
  assert.deepEqual(savedFileIds(a.storage), [...a.disk.keys()]);
});

test('일부만 올라간 채 꺼지면 올라간 것은 그대로 두고 나머지만 이어 올림', async () => {
  const a = app(); const w = a.open(); await w.start();
  // 첫 파일만 다 올라가고, 둘째를 올리는 사이에 꺼짐(답이 오지 않음)
  void addDraftFiles(w.memo, KEY, { ...w.source, again: (id) => (a.uploads.length ? new Promise(() => {}) : w.source.again(id)) }, [file('하나.txt'), file('둘.txt'), file('셋.txt')]);
  await settle();
  assert.deepEqual(w.files(), ['하나.txt']);
  assert.equal(a.disk.size, 3, '올리기 전에 모두 남아 있음');
  closeFiles(); // 꺼짐: 여기서부터의 옛 창은 더 적지 못함
  const saved = { ...a.storage };
  a.uploads.length = 0;
  const later = a.open(); await later.start(); await settle();
  assert.deepEqual(later.files(), ['하나.txt', '둘.txt', '셋.txt']);
  assert.equal(a.uploads.length, 2, '올라간 하나는 다시 올리지 않음');
  assert.deepEqual(a.storage[draftFilesKey(KEY)], saved[draftFilesKey(KEY)]);
});

test('올리지 못한 파일도 껐다 켜면 다시 고르지 않고 이어 올리고, 빼면 바로 지움', async () => {
  const a = app(); const w = a.open(); await w.start();
  a.main.fail = Object.assign(new Error('끊김'), { code: 'offline' });
  await addDraftFiles(w.memo, KEY, w.source, [file('하나.txt')]);
  assert.equal(w.memo.failed(KEY).length, 1);
  closeFiles(); a.main.fail = null;
  const later = a.open(); await later.start(); await settle();
  assert.deepEqual([later.files(), later.memo.failed(KEY).length], [['하나.txt'], 0]);
  const [f] = later.memo.take(KEY).files;
  later.source.discard(f); later.memo.forgetFiles(KEY, new Set([f.id])); later.memo.save(KEY, { files: [] });
  assert.deepEqual([a.disk.size, a.storage.getItem(draftFilesKey(KEY))], [0, null]);
});

test('자리가 모자라면 붙일 때 바로 까닭이 보이고 올리지 않으며, 다시 시도하면 처음부터 남김', async () => {
  const a = app(); const w = a.open(); await w.start();
  let full = true;
  const source = { ...w.source, keep: async (f) => { if (full) throw Object.assign(new Error('저장 공간이 부족해요.'), { code: 'no_space' }); return w.source.keep(f); } };
  await addDraftFiles(w.memo, KEY, source, [file('하나.txt')]);
  const [x] = w.memo.failed(KEY);
  assert.deepEqual([x.error, a.uploads.length], ['저장 공간이 부족해요.', 0]);
  full = false;
  await retryDraftFile(w.memo, KEY, source, x.uploadId);
  assert.deepEqual([w.files(), a.disk.size, a.uploads.length], [['하나.txt'], 1, 1]);
});

test('로그인이 만료되거나 계정을 바꾸면 적어 둔 번호가 남고, 다른 계정이 켜도 건드리지 않음', async () => {
  const a = app(); const w = a.open(); await w.start();
  await addDraftFiles(w.memo, KEY, w.source, [file('하나.txt')]);
  const saved = a.storage[draftFilesKey(KEY)];
  closeFiles(); w.memo.drop(); w.memo.save(KEY, { files: [] });
  assert.deepEqual([a.storage[draftFilesKey(KEY)], a.disk.size], [saved, 1]);
  await reviveFiles({ mine: (k) => k.startsWith('draft:http://s:2:'), storage: a.storage, list: async () => [], put: () => assert.fail('남의 파일') });
  assert.equal(a.storage[draftFilesKey(KEY)], saved);
  closeFiles();
  const back = a.open(); await back.start(); await settle();
  assert.deepEqual(back.files(), ['하나.txt']);
});

test('되살리는 사이 새로 붙인 것은 뒤에 두고, 메인이 아직 답하지 못하면 적어 둔 번호를 지우지 않음', async () => {
  const storage = storageOf({ [draftFilesKey(KEY)]: '["k1","k2"]' });
  noteFiles(KEY, ['new'], storage);
  assert.equal(storage[draftFilesKey(KEY)], '["k1","k2"]');
  assert.equal(await reviveFiles({ mine, storage, list: async () => null, put: () => assert.fail() }), null);
  assert.equal(await reviveFiles({ mine, storage, list: async () => { throw new Error('x'); }, put: () => assert.fail() }), null);
  assert.equal(storage[draftFilesKey(KEY)], '["k1","k2"]');
  const got = [];
  await reviveFiles({ mine, storage, list: async () => [{ keep: 'k1', id: '1' }, { keep: 'new', id: '3' }], put: (k, f) => got.push([k, f.map((x) => x.keep)]) });
  assert.deepEqual([storage[draftFilesKey(KEY)], got], ['["k1","new"]', [[KEY, ['k1']]]], '사라진 파일의 번호는 뺌');
});

test('치우지 말아야 할 번호: 입력칸과 보내지 못한 글의 것, 별도 창과 이 Mac 의 다른 계정 것까지 모두 셈', () => {
  const row = outItem({ roomId: 5, body: { kind: 'chat', body: '글', files: ['1'] }, text: '글', files: [{ id: '1', keep: 'k3', name: 'a' }], me: { id: 1 }, cid: 'c-00000001' });
  const storage = storageOf({ [draftFilesKey(KEY)]: '["k1"]', [draftFilesKey(`${KEY}:popout:t3`)]: '["k2"]', [unsentKey(KEY)]: JSON.stringify(unsentRecords([row], 5)), [draftFilesKey('draft:http://s:2:9:ai')]: '["k4"]', [draftFilesKey('draft:http://s:1:6')]: '1', lastRoom: '["no"]' });
  assert.deepEqual(savedFileIds(storage).sort(), ['k1', 'k2', 'k3', 'k4']);
});

test('별도 창을 닫으면 붙여 둔 파일도 주 창의 같은 입력칸으로 옮김(이미 있던 것 뒤에)', () => {
  const storage = storageOf({ [draftFilesKey(KEY)]: '["k1"]', [draftFilesKey(`${KEY}:popout`)]: '["k2","k3"]', [draftFilesKey(`${KEY}:popout:t3`)]: '["k4"]' });
  const moves = popoutDraftMoves(Object.keys(storage), (k) => storage.getItem(k), 'http://s', 1);
  applyDraftMoves(storage, moves);
  assert.deepEqual(moves.files.sort(), [[KEY, ['k2', 'k3']], [`${KEY}:t3`, ['k4']]]);
  assert.deepEqual({ ...storage }, { [draftFilesKey(KEY)]: '["k1","k2","k3"]', [draftFilesKey(`${KEY}:t3`)]: '["k4"]' });
});

test('방에서 나가면 그 방의 남겨 둔 파일도 지움', async () => {
  const a = app(); const w = a.open(); await w.start();
  await addDraftFiles(w.memo, KEY, w.source, [file('하나.txt')]);
  w.memo.drop((k) => k === KEY);
  assert.equal(a.disk.size, 0);
});
