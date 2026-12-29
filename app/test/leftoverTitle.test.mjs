// 지운 채널의 남은 작업 폴더(MR-25): 이름은 방의 자료를 지우기 전에 읽어 넘기고, 목록을 읽지 못한 것을 "없음"으로 보이지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Orchestrator } from '../electron/orchestrator.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('방을 버린 뒤에도(이름을 잊음) 부른 쪽이 넘긴 채널 이름을 남은 작업 폴더에 적음', async () => {
  const got = [];
  const orch = { workspaces: { has: () => true, retire: async (id, o) => { got.push([id, o.title]); return { kept: true }; } }, running: new Set(), titles: new Map([[6, '이름을 아는 방']]),
    roomPromptState: new Map(), runners: {}, workspaceMemory: {}, emit() {} };
  const retire = Orchestrator.prototype.retireWorkspace;
  await retire.call(orch, 5, { title: 'Left one' });
  await retire.call(orch, 6);
  await retire.call(orch, 7);
  assert.deepEqual(got, [[5, 'Left one'], [6, '이름을 아는 방'], [7, '']]);
});

test('멈추라고 한 차례가 끝나지 않으면 아직 쓰는 중일 수 있어 폴더를 건드리지 않고, 끝나면 정리함', async () => {
  let retired = 0;
  const running = new Set([5]);
  const orch = { workspaces: { has: () => true, retire: async () => { retired += 1; return { closed: true }; } }, running, cancel() {}, titles: new Map(), roomPromptState: new Map(), runners: {}, workspaceMemory: {}, emit() {} };
  const retire = Orchestrator.prototype.retireWorkspace;
  assert.deepEqual([await retire.call(orch, 5, { waitMs: 150 }), retired], [{ skipped: true }, 0]);
  setTimeout(() => running.delete(5), 60);
  assert.deepEqual([await retire.call(orch, 5, { waitMs: 5000 }), retired], [{ closed: true }, 1]);
});

test('메인: 삭제된 방의 이름은 찾기 색인을 지우기 전에 읽음', () => {
  const main = read('electron/main.mjs');
  const purge = main.slice(main.indexOf('function purgeLocalRoom('), main.indexOf("handle('room:delete'"));
  assert.ok(purge.indexOf('const title = knownRoomTitle(roomId);') > 0 && purge.indexOf('const title = knownRoomTitle(roomId);') < purge.indexOf('purgeRoom(roomId, {'));
  assert.match(purge, /return retireWorkspace\(roomId, title\);/);
  assert.match(main, /const knownRoomTitle = \(roomId\) => roomStates\.get\(roomId\)\?\.title \|\| search\.rooms\.get\(roomId\)\?\.title \|\| '';\nfunction retireWorkspace\(roomId, title = knownRoomTitle\(roomId\)\)/);
});

test('설정의 남은 작업 폴더: 읽지 못하면 실패 글과 다시 시도, 없으면 구획을 보이지 않음', () => {
  const view = read('src/components/LeftoverWorkspaces.jsx');
  assert.match(view, /\.catch\(\(\) => \{ if \(alive\) setFailed\(true\); \}\)/);
  assert.match(view, /if \(!list\?\.length && !failed\) return null;/);
  assert.match(view, /<FailRow local text=\{wsText\(t\)\.leftFailed\} onRetry=/);
});
