// 추론 강도 막대 <-> 단계 값 변환
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effortSteps, effortIndex, effortAt, effortName } from '../src/lib/effort.js';
import { sortModels } from '../electron/aiOptions.mjs';

const list = [{ value: 'low', label: '낮음' }, { value: 'medium', label: '보통' }, { value: 'high', label: '높음' }];

test('단계 목록(옛 목록의 빈 줄이 섞여 와도 뺌)', () => {
  assert.deepEqual(effortSteps([{ value: '', label: 'x' }, ...list]).map((s) => s.value), ['low', 'medium', 'high']);
  assert.deepEqual(effortSteps(list).map((s) => s.value), ['low', 'medium', 'high']);
  assert.deepEqual(effortSteps(), []);
});

test('값 <-> 막대 위치', () => {
  const steps = effortSteps(list);
  assert.equal(effortIndex(steps, 'high'), 2);
  assert.equal(effortIndex(steps, ''), 0); // 고르지 않았으면 첫 단계(부른 쪽이 보통 topAiOptions 로 실제 단계를 넘김)
  assert.equal(effortIndex(steps, 'gone'), 0);
  assert.equal(effortAt(steps, 1), 'medium');
  assert.equal(effortAt(steps, '2'), 'high');
  assert.equal(effortAt(steps, 9), 'high');
  assert.equal(effortAt(steps, -3), 'low');
  assert.equal(effortAt([], 0), '');
});

test('막대 위 이름', () => {
  const steps = effortSteps(list);
  assert.equal(effortName(steps, 'low'), '낮음');
  assert.equal(effortName(steps, ''), '', '고르지 않았고 플랫폼이 쓰는 단계도 모르면 이름 없음("기본값"도, 첫 단계도 아님)');
  assert.equal(effortName(steps, 'gone'), 'gone', '목록에 없는 값도 빈칸으로 두지 않음');
  assert.equal(effortName([], ''), '');
});

test('#88 모델 목록: 같은 계열끼리 모으고 계열 안에서는 새 버전이 위', () => {
  const names = (list) => sortModels(list.map((name) => ({ id: name, name }))).map((m) => m.name);
  assert.deepEqual(names(['Opus 5.5', 'Fable 5.2', 'Sonnet 5.5', 'Haiku 5.5', 'Fable 5.1', 'Haiku 4.5', 'Sonnet 5']),
    ['Opus 5.5', 'Fable 5.2', 'Fable 5.1', 'Sonnet 5.5', 'Sonnet 5', 'Haiku 5.5', 'Haiku 4.5']);
  assert.deepEqual(names(['gpt-5.4', 'gpt-5.5', 'gpt-5.10', 'o4-mini', 'custom']), ['gpt-5.10', 'gpt-5.5', 'gpt-5.4', 'o4-mini', 'custom']);
  assert.deepEqual(names(['Sonnet 5', 'Sonnet 5 (1M)']), ['Sonnet 5', 'Sonnet 5 (1M)']); // 버전이 같으면 받은 순서
  assert.deepEqual(sortModels(), []);
});
