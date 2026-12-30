// 새 기기 로그인 요청의 폰 쪽(QA MR-09·PA7-29): 푸시를 눌렀을 때 갈 곳과 ☰ 점·설정 톱니 배지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pushRoute } from '../src/ui/pushRoute.js';
import { pushTarget } from '../src/bridge/push.js';
import { tabCounts } from '../src/ui/navLists.js';

test('폰 푸시를 누르면 그 요청으로 가고, ☰ 점과 설정 톱니 배지로 세며, 다른 계정·모양이 틀린 푸시는 버림', () => {
  const data = { kind: 'device_request', recipientId: 7, notificationSession: 'a'.repeat(24) };
  const target = pushTarget(data);
  assert.equal(target.kind, 'device_request');
  assert.equal(target.recipientId, 7);
  assert.deepEqual(pushRoute(target), { to: 'device' });
  assert.equal(pushTarget({ ...data, notificationSession: 'x' }), null);
  assert.equal(pushTarget({ ...data, kind: 'device_other' }), null);
  assert.equal(tabCounts({ rooms: [], devices: 2 }).devices, 2);
  const ui = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
  assert.match(ui('SideMenu.jsx'), /<IconButton icon="Gear"[^\n]*badge=\{devices\}/);
  assert.match(ui('ListRoot.jsx'), /dot=\{\(c\.counts\?\.devices \|\| 0\) > 0\}/);
});
