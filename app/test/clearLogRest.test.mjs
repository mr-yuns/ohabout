// 작업 기록 지우기: 남긴 줄(확인 대기)을 지우기의 답으로 바로 받아요. 따로 다시 읽다 실패하면 남은 것까지 없는 빈 기록으로 보였어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('ai:clearLog 는 지운 뒤 남은 기록을 돌려주고, 작업 공간은 그 답만 써요', () => {
  const main = read('electron/main.mjs');
  const at = main.indexOf("handle('ai:clearLog'");
  const code = main.slice(at, main.indexOf('\n});', at) + 4);
  const wait = { id: 'a1', type: 'answer', status: 'pending' }; let rows = [{ id: 'm1', type: 'me' }, wait]; let clear;
  const dropped = [];
  const deps = {
    handle: (_, fn) => { clear = fn; }, roomNo: (x) => x, readLog: () => rows, unreadLog: () => false, keptOnClear: (e) => e.status === 'pending', clearLog: () => { rows = [wait]; }, localError: Error, t: (k) => k,
    reviewDrafts: { drop: (...a) => dropped.push(a) }, aiFiles: { clearRoom() {} }, withTouched: (_, value) => value,
    orchestrator: { jobs: new Map(), busyRooms: () => [], clearShellAttachments() {}, pruneTaskPlaces() {}, shellAttachmentLog: () => rows },
  };
  new Function(...Object.keys(deps), code)(...Object.values(deps));
  assert.deepEqual(clear(7), [wait]);
  const panel = read('src/components/WorkspacePanel.jsx');
  assert.match(panel, /setEntries\(await window\.room\.aiClearLog\(room\.id\)\)/);
});
