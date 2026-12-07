// 폰의 "파일 N개를 바꿨어요"와 Mac 의 "파일 N개 바뀜"이 같은 셈인지(배포 전 확인 G: Mac 44 · 폰 40).
// Mac 은 고친 파일 조각(parts)과 폴더 견주기(changed)를 경로마다 한 번 세고(aiParts.changedFiles), 폴더 견주기는 조각이 알린 경로를 빼고 찾아요(folderChanges reported).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slimEntry } from '../electron/remoteAi.mjs';
import { changedFiles } from '../src/lib/aiParts.js';

const diff = (path, extra = {}) => ({ id: `d:${path}`, kind: 'diff', file: path.split('/').pop(), path, added: 1, removed: 0, status: 'done', ...extra });

test('폰 기록 줄의 바뀐 파일 수 = Mac 카드의 수(고친 파일 조각 + 폴더 견주기, 같은 경로는 한 번)', () => {
  const parts = [diff('/w/src/cart.js'), diff('/w/src/cart.test.js'), diff('/w/src/cart.js'), { id: 't', kind: 'text', text: '끝' }, diff('/w/x.js', { status: 'error' })];
  const changed = [diff('/w/package-lock.json', { id: 'scan:package-lock.json' }), diff('/w/node_modules/a/index.js', { id: 'scan:node_modules/a/index.js' })];
  const e = { id: 'a1', type: 'ai', text: '끝', parts, changed };
  const mac = changedFiles(parts, changed).files.length;
  assert.equal(mac, 4);
  assert.equal(slimEntry(e).changed, mac);
  assert.equal(slimEntry({ id: 'a2', type: 'ai', text: '끝', parts: [diff('/w/a.js')] }).changed, 1, '폴더 견주기가 없어도 고친 파일을 셈');
  assert.equal(slimEntry({ id: 'a3', type: 'ai', text: '끝' }).changed, undefined, '없으면 넣지 않음');
});
