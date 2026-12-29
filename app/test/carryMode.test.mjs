// 에이전트 화면 ↔ 채널로 옮긴 작업의 승인 방식: 둘 가운데 좁은 쪽(S2A-54). 옮기는 길 전체는 sessionManage.test.mjs 가 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdMode, narrowerMode, pickedMode, restoreMode, withoutHeld } from '../electron/carryMode.mjs';

test('Claude: 있던 곳이 더 좁을 때만 그 방식을 옮김(고르지 않았으면 내 Claude 설정으로 견줌)', () => {
  const go = (from, to, own = '') => narrowerMode('claude', { permission: from }, { permission: to }, { own });
  assert.deepEqual(go('default', 'auto'), { permission: 'default' });
  assert.deepEqual(go('plan', 'default'), { permission: 'plan' });
  assert.deepEqual(go('auto', 'default'), {}, '받는 곳이 더 좁으면 그대로');
  assert.deepEqual(go('auto', 'auto'), {});
  assert.deepEqual(go('', 'acceptEdits'), { permission: '' }, '고르지 않은 것(매번 묻기)도 그대로 옮김');
  assert.deepEqual(go('', 'acceptEdits', 'bypassPermissions'), {}, '내 설정이 더 느슨하면 받는 곳 것');
  assert.deepEqual(go('default', '', 'auto'), { permission: 'default' });
});

test('Codex: 승인 방식과 계획만 세우기를 따로 견주고, 설정을 모르면 더 느슨한 것으로 봄', () => {
  const go = (from, to, own = '') => narrowerMode('codex', from, to, { own });
  assert.deepEqual(go({ approval: 'read-only' }, { approval: 'auto' }), { approval: 'read-only' });
  assert.deepEqual(go({ approval: 'full-access' }, { approval: 'auto' }), {});
  assert.deepEqual(go({ approval: 'auto', collab: 'plan' }, { approval: 'auto' }), { collab: 'plan' });
  assert.deepEqual(go({ approval: 'auto', collab: 'plan' }, { approval: 'read-only' }), { collab: 'plan' }, '좁은 칸끼리');
  assert.deepEqual(go({ approval: 'auto' }, { approval: 'read-only', collab: 'plan' }), {});
  assert.deepEqual(go({ approval: '' }, { approval: 'auto' }, 'read-only'), { approval: '' }, '내 설정이 읽기만이면 그대로 따름');
  assert.deepEqual(go({ approval: 'auto' }, { approval: '' }), { approval: 'auto' }, '모르는 것으로 넘기지 않음');
  assert.deepEqual(go({ approval: '' }, { approval: 'auto' }), {}, '모르는 것이 채널의 정한 방식을 넓히지 않음');
  assert.deepEqual(go({ approval: '' }, { approval: 'full-access' }), { approval: '' });
});

test('ACP: 승인 방식과 에이전트의 모드를 함께(묻지 않는 모드로 넘기지 않음), 다른 설정은 받는 곳 것 그대로', () => {
  const settings = [
    { id: 'mode', category: 'mode', name: 'Mode', options: [{ value: 'default', name: 'Default' }, { value: 'plan', name: 'Plan' }, { value: 'yolo', name: 'YOLO', description: 'Auto-approves all tools' }] },
    { id: 'thought', category: 'thought_level', name: 'Thinking', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
  ];
  const go = (from, to) => narrowerMode('gemini', from, to, { settings });
  assert.deepEqual(go({ approval: '' }, { approval: 'bypassPermissions' }), { approval: '' });
  assert.deepEqual(go({ approval: 'acceptEdits' }, { approval: '' }), {});
  assert.deepEqual(go({ config: {} }, { config: { mode: 'yolo', thought: 'high' } }), { config: { mode: 'default', thought: 'high' } });
  assert.deepEqual(go({ config: { mode: 'plan', thought: 'low' } }, { config: { thought: 'high' } }), { config: { mode: 'plan', thought: 'high' } });
  assert.deepEqual(go({ config: { mode: 'yolo' } }, { config: { mode: 'plan' } }), {});
  assert.deepEqual(narrowerMode('gemini', { config: {} }, { config: { mode: 'yolo' } }), { config: {} }, '설정 목록을 몰라도 묻지 않는 값은 넘기지 않음');
});

test('가져온 작업에만 좁힘(결정 112): 원래 값을 적어 두고 되돌리면 앞과 똑같음(고르지 않은 칸은 다시 고르지 않은 채로)', () => {
  for (const [own, patch, base] of [
    [{ model: 'opus', permission: 'auto' }, { permission: 'plan' }], [undefined, { permission: 'default' }, { permission: 'auto' }], [{ approval: 'auto' }, { approval: 'read-only', collab: 'plan' }],
    [{ config: { mode: 'code', thought: 'high' } }, { approval: '', config: { mode: 'plan', thought: 'high' } }], [undefined, { config: { mode: 'plan' } }, { config: { mode: 'yolo' } }], [{ config: { mode: 'yolo' } }, { config: {} }],
  ]) {
    const held = holdMode(own, patch, {}, base || own);
    for (const [k, v] of Object.entries(patch)) assert.deepEqual(held.own[k], v);
    assert.deepEqual(restoreMode(held.own, held.before), own);
    const again = holdMode(held.own, { permission: 'x', approval: 'y' }, held.before, held.own); // 도는 중에 또 달라져도 처음 값으로
    assert.deepEqual(restoreMode(again.own, again.before), own);
  }
});

test('사람이 칩에서 바꾼 칸은 채널의 것이 되고, 나머지(모델만 바꿈 등)는 그대로 되돌림', () => {
  const held = holdMode({ model: 'opus', permission: 'auto' }, { permission: 'plan' });
  assert.deepEqual(pickedMode(held.before, held.own, { ...held.own, model: 'haiku' }), held.before);
  assert.equal(pickedMode(held.before, held.own, { ...held.own, permission: 'acceptEdits' }), undefined);
  assert.equal(pickedMode(undefined, {}, {}), undefined);
  const codex = holdMode({ approval: 'auto', collab: '' }, { approval: 'read-only', collab: 'plan' });
  assert.deepEqual(pickedMode(codex.before, codex.own, { ...codex.own, collab: '' }), { approval: 'auto' });
  const acp = holdMode(undefined, { approval: '', config: { mode: 'plan', thought: 'low' } }, {}, { approval: 'acceptEdits', config: { mode: 'code', thought: 'low' } });
  const next = { ...acp.own, config: { mode: 'plan', thought: 'high' } }, left = pickedMode(acp.before, acp.own, next);
  assert.deepEqual(restoreMode(next, left), { config: { mode: 'code', thought: 'high' } }, '고른 생각 수준은 남고 모드만 돌아옴');
});

test('기억(다음 새 작업의 시작 값)에는 좁힌 칸을 넣지 않음', () => {
  const held = holdMode({ approval: 'auto' }, { approval: 'read-only' });
  assert.deepEqual(withoutHeld({ model: 'm', approval: 'read-only' }, held.before, {}), { model: 'm' });
  const acp = holdMode(undefined, { config: { mode: 'plan', thought: 'low' } }, {}, { config: { mode: 'code', thought: 'low' } });
  const next = { config: { mode: 'plan', thought: 'high' } }; // 생각 수준만 고름
  assert.deepEqual(withoutHeld(next, pickedMode(acp.before, acp.own, next), { config: { mode: 'code' } }), { config: { mode: 'code', thought: 'high' } });
  const same = holdMode(undefined, { config: { mode: 'plan' } }, {}, { config: { mode: 'plan' } }); // 채널이 따르던 값과 같아도(S2A-82)
  assert.deepEqual(withoutHeld({ model: 'm', ...same.own }, pickedMode(same.before, same.own, { model: 'm', ...same.own }), { config: { mode: 'code' } }), { model: 'm' }, '그사이 다른 작업에서 고른 모드를 되돌리지 않음');
  assert.deepEqual(withoutHeld({ permission: 'plan' }, undefined, {}), { permission: 'plan' });
});
