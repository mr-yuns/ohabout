// ACP 세션을 열기 전 확인 카드 미리 보기(flowGate.acpWidePredict, 3a-2 후속): 첫 차례가 실행부에서 멈췄다가 카드로 이어지지 않게.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acpWidePredict } from '../electron/flowGate.mjs';

const mode = (current) => ({ id: 'mode', name: 'Mode', current, options: [{ value: 'autopilot', name: 'Autopilot' }, { value: 'supervised', name: 'Supervised' }] });

test('미리 보기: 열린 세션은 지금 값, 받아 둔 목록은 ohabout 이 쓸 값을 얹어 봄, 모르면 false(실행부가 지킴)', () => {
  assert.equal(acpWidePredict({ settings: [mode('autopilot')], live: true }), true);
  assert.equal(acpWidePredict({ settings: [mode('supervised')], live: true }, { mode: 'autopilot' }), false, '열린 세션은 지금 값 그대로');
  assert.equal(acpWidePredict({ settings: [mode('autopilot')], live: false }), true, '받아 둔 기본값이 묻지 않음');
  assert.equal(acpWidePredict({ settings: [mode('autopilot')], live: false }, { mode: 'supervised' }), false, 'ohabout 이 묻는 값을 씀');
  assert.equal(acpWidePredict({ settings: [mode('supervised')], live: false }, { mode: 'autopilot' }), true, 'ohabout 이 묻지 않는 값을 씀');
  const unclear = { ...mode('straight'), options: [{ value: 'straight', name: 'Straight', description: 'Commands go straight through' }] };
  assert.equal(acpWidePredict({ settings: [unclear], live: true }, {}, 'aug'), true, '묻는지 알 수 없는 모드도 실행부와 같게');
  assert.equal(acpWidePredict(null), false);
  assert.equal(acpWidePredict({ settings: 'x' }), false);
});
