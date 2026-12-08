import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectedInInfo, pickablePlatformIds } from '../core/platformPick.mjs';

const ids = ['claude', 'codex', 'gemini', 'cursor'];

test('연결한 플랫폼만 고르게 하고, 지금 고른 플랫폼은 연결이 끊겨도 남김', () => {
  const on = new Set(['claude', 'cursor']);
  assert.deepEqual(pickablePlatformIds(ids, (id) => on.has(id), ''), ['claude', 'cursor']);
  assert.deepEqual(pickablePlatformIds(ids, (id) => on.has(id), 'gemini'), ['claude', 'gemini', 'cursor']);
  assert.deepEqual(pickablePlatformIds(ids, () => false, 'none'), []);
});

test('폰: Mac 정보의 ais 로 연결 여부를 가림(정보가 없으면 아무것도 연결 안 됨)', () => {
  const ais = [{ id: 'claude', connected: true, ok: true }, { id: 'codex', connected: true, ok: false }, { id: 'gemini', ok: true }, { id: 'cursor', connected: false, ok: true }];
  const isOn = connectedInInfo(ais);
  assert.deepEqual(ids.filter(isOn), ['claude', 'codex', 'gemini']); // Mac 처럼 연결만 보면 돼요(로그인이 필요해도 보임)
  assert.deepEqual(ids.filter(connectedInInfo(null)), []);
});

test('지금 고른 플랫폼이 연결돼 있지 않으면 끊김으로 알림(모르는 동안·사용 안 함·미선택은 아님)', async () => {
  const { platformDisconnected } = await import('../core/platformPick.mjs');
  const on = (id) => id === 'claude';
  assert.equal(platformDisconnected('codex', on), true);
  assert.equal(platformDisconnected('claude', on), false);
  assert.equal(platformDisconnected('none', on), false);
  assert.equal(platformDisconnected('', on), false);
  assert.equal(platformDisconnected('codex', null), false);
});

test('Mac 설정: checkAi 를 못 받았거나 실패하면 연결 여부를 모름(끊김으로 보지 않음)', async () => {
  const { connectedInCheck, platformDisconnected } = await import('../core/platformPick.mjs');
  assert.equal(connectedInCheck(null), null);
  assert.equal(connectedInCheck({ failed: true }), null);
  assert.equal(platformDisconnected('codex', connectedInCheck({ failed: true })), false);
  const ok = connectedInCheck({ claude: { connected: true }, codex: { connected: false } });
  assert.equal(platformDisconnected('codex', ok), true);
  assert.equal(platformDisconnected('claude', ok), false);
});
