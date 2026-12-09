// 추론 강도 막대 <-> 단계 값 변환
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effortSteps, effortIndex, effortAt, effortName, effortUnknown } from '../src/lib/effort.js';
import { sortModels } from '../electron/aiOptions.mjs';

const list = [{ value: '', label: '기본값' }, { value: 'low', label: '낮음' }, { value: 'medium', label: '보통' }, { value: 'high', label: '높음' }];

test('단계 목록에서 기본값은 빠진다', () => {
  assert.deepEqual(effortSteps(list).map((s) => s.value), ['low', 'medium', 'high']);
  assert.deepEqual(effortSteps(), []);
});

test('값 <-> 막대 위치', () => {
  const steps = effortSteps(list);
  assert.equal(effortIndex(steps, 'high'), 2);
  assert.equal(effortIndex(steps, ''), 0);
  assert.equal(effortIndex(steps, '', 'medium'), 1); // 기본값이면 모델 기본 단계 자리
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
  assert.equal(effortName(steps, '', 'high'), '높음');
  assert.equal(effortName(steps, ''), '');
});

test('#88 기본값의 단계를 모르면 손잡이를 그리지 않음(낮음으로 보이지 않게)', () => {
  const steps = effortSteps(list);
  assert.equal(effortUnknown(steps, ''), true); // Claude: 모델 기본 강도를 모름
  assert.equal(effortUnknown(steps, '', 'gone'), true);
  assert.equal(effortUnknown(steps, '', 'medium'), false); // Codex: 모델 기본 단계 자리에 흐리게
  assert.equal(effortUnknown(steps, 'low'), false);
});

test('#88 모델 목록: 같은 계열끼리 모으고 계열 안에서는 새 버전이 위', () => {
  const names = (list) => sortModels(list.map((name) => ({ id: name, name }))).map((m) => m.name);
  assert.deepEqual(names(['Opus 5.5', 'Fable 5.2', 'Sonnet 5.5', 'Haiku 5.5', 'Fable 5.1', 'Haiku 4.5', 'Sonnet 5']),
    ['Opus 5.5', 'Fable 5.2', 'Fable 5.1', 'Sonnet 5.5', 'Sonnet 5', 'Haiku 5.5', 'Haiku 4.5']);
  assert.deepEqual(names(['gpt-5.4', 'gpt-5.5', 'gpt-5.10', 'o4-mini', 'custom']), ['gpt-5.10', 'gpt-5.5', 'gpt-5.4', 'o4-mini', 'custom']);
  assert.deepEqual(names(['Sonnet 5', 'Sonnet 5 (1M)']), ['Sonnet 5', 'Sonnet 5 (1M)']); // 버전이 같으면 받은 순서
  assert.deepEqual(sortModels(), []);
});

test('지금 추론 강도 글: 고른 이름, 기본값이면 "기본값 · 모델 기본"', async () => {
  const { effortNowText } = await import('../src/lib/effort.js');
  const steps = effortSteps(list);
  assert.equal(effortNowText(steps, 'high', '', '기본값'), '높음');
  assert.equal(effortNowText(steps, '', 'medium', '기본값'), '기본값 · 보통');
  assert.equal(effortNowText(steps, '', '', 'Default'), 'Default'); // Claude 는 모델 기본 강도를 알려 주지 않음
  assert.equal(effortNowText(steps, 'gone', '', '기본값'), 'gone'); // 목록에 없는 값도 빈칸으로 두지 않음
});
