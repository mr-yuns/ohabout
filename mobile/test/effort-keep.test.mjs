// 폰 모델 고르기(AiChip.jsx ModelPane·topChoice): 마지막에 고른 추론 강도 이어 쓰기
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { load, phone } from './support/screen.mjs';

const chip = await load('ui/AiChip.jsx');

test('단계가 없는 모델에는 기억한 추론 강도를 보이지 않고, 단계가 있는 모델로 돌아오면 마지막에 고른 강도로 저장', async (t) => {
  const choices = [{ id: 'opus', name: 'Opus', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }, { id: 'haiku', name: 'Haiku' }, { id: 'mini', name: 'Mini', efforts: ['low', 'medium'], defaultEffort: 'medium' }];
  assert.equal(chip.topChoice(choices, { model: 'haiku', effort: 'high' }).effort, '');
  assert.equal(chip.topChoice(choices, { model: 'mini', effort: 'high' }).effort, 'medium', '그 모델에 없는 단계면 실제로 쓰는 단계');
  assert.equal(chip.topChoice(choices, { model: 'opus', effort: 'high' }).effort, 'high');
  assert.equal(chip.topChoice(choices, { model: 'opus', effort: '', usualEffort: 'low' }).effort, 'low', '고르지 않았으면 Mac 이 그 작업의 폴더로 푼 단계');
  assert.equal(chip.topChoice(choices, { model: 'opus', effort: 'high', usualEffort: 'low' }).effort, 'high');
  assert.equal(chip.topChoice(choices, { model: 'mini', effort: '', usualEffort: 'high' }).effort, 'medium', '그 모델에 없는 단계는 보이지 않음');
  const c = await phone(t);
  const saved = [];
  const Pane = () => {
    const [opts, setOpts] = React.useState({ model: 'opus', effort: 'high' });
    return React.createElement(chip.ModelPane, { ai: 'claude', ais: [{ id: 'claude', choices }], opts, save: async (p) => { saved.push(p); setOpts((o) => ({ ...o, ...p })); return true; } });
  };
  await c.open(Pane, {});
  for (const i of [1, 0]) { await act(async () => { await c.propsOf(c.all('input').filter((x) => c.propsOf(x).type === 'radio')[i]).onChange(); }); await c.settle(); }
  assert.deepEqual(saved, [{ model: 'haiku', effort: '' }, { model: 'opus', effort: 'high' }]);
});
