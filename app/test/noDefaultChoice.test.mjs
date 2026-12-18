// "기본 설정·기본 모델·기본값" 없이 늘 실제 값 하나가 골라져 보이고 그 값으로 실행(2026-12-18 소유자 결정).
// 고르지 않은 칸('')은 맨 위 값(추론 강도는 모델이 알려 준 기본 단계, 모르면 첫 단계), 켜고 끄는 칸의 ''는 실제 상태 이름(보통·생각하며 답하기).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ACP_MODES, CLAUDE_MODES, CODEX_MODES, codexModeNow, modeLabel, optionChoices, optionsParts, optionsSummary, pickerModels, runAiOptions, topAiOptions,
} from '../electron/aiOptions.mjs';
import { acpTopWanted } from '../electron/ai/acpOptions.mjs';
import { t } from '../core/i18n/index.mjs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const CLAUDE = [
  { id: 'default', name: 'Default (recommended)', efforts: ['low', 'high'] },
  { id: 'opus', name: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'max'], fast: true, thinkingOff: true },
  { id: 'sonnet', name: 'Sonnet 5', efforts: ['low', 'medium', 'high'], fast: true, thinkingOff: true },
];
const CODEX = [
  { id: 'gpt-mini', name: 'gpt-5.4-mini', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  { id: 'gpt', name: 'gpt-5.5', efforts: ['minimal', 'low', 'medium', 'high'], defaultEffort: 'high', tiers: [{ id: 'priority', name: 'Fast' }] },
];
const DEFAULT_WORDS = /기본 설정|기본 모델|기본값|따르기|Default settings|Default model|Follow my/;

test('목록: 모델·추론 강도·추론 요약·답 길이·승인 방식에 "고르지 않음" 줄이 없다', () => {
  for (const [ai, models, id] of [['claude', CLAUDE, 'opus'], ['codex', CODEX, 'gpt']]) {
    const c = optionChoices(ai, models, id);
    for (const key of ['effort', 'summary', 'verbosity']) {
      if (!c[key]) continue;
      assert.ok(c[key].every((x) => x.value !== ''), `${ai} ${key} 에 빈 값 줄 없음`);
    }
    for (const list of Object.values(c)) for (const x of list) assert.doesNotMatch(x.label, DEFAULT_WORDS, `${ai}: ${x.label}`);
  }
  for (const m of [...CLAUDE_MODES, ...CODEX_MODES, ...ACP_MODES]) assert.doesNotMatch(m.label, DEFAULT_WORDS);
  assert.ok(CODEX_MODES.every((m) => m.value !== ''), 'Codex "내 Codex 설정 따르기" 없음');
  assert.equal(CODEX_MODES[0].value, 'read-only');
});

test('켜고 끄는 칸의 빈 값은 실제 상태 이름으로 남는다(보통·생각하며 답하기)', () => {
  const c = optionChoices('claude', CLAUDE, 'opus');
  assert.deepEqual(c.speed.map((x) => x.value), ['', 'fast']);
  assert.equal(c.speed[0].label, t('main.aiOptions.speedNormal'));
  assert.deepEqual(c.thinking.map((x) => x.value), ['', 'off']);
  assert.equal(c.thinking[0].label, t('main.aiOptions.thinkingOn'));
  assert.equal(optionChoices('codex', CODEX, 'gpt').speed[0].label, t('main.aiOptions.speedNormal'));
});

test('맨 위 값: 모델은 보이는 목록의 첫째, 추론 강도는 모델 기본 단계(모르면 첫 단계)', () => {
  assert.deepEqual(pickerModels('claude', CLAUDE).map((m) => m.id), ['opus', 'sonnet']);
  const claude = topAiOptions('claude', { model: '', effort: '', speed: '', thinking: '', permission: '' }, CLAUDE);
  assert.equal(claude.model, 'opus', '"default" 줄이 아니라 보이는 첫 모델');
  assert.equal(claude.effort, 'low', 'Claude 는 기본 단계를 알려 주지 않아 첫 단계');
  assert.equal(claude.speed, '', '보통');
  assert.equal(claude.thinking, '', '생각하기');
  assert.equal(claude.permission, '', 'Claude 승인 방식은 claudeMode 가 실제 모드로 보여 줌');
  const codex = topAiOptions('codex', { model: '', effort: '', summary: '', verbosity: '', approval: '', collab: '' }, CODEX);
  assert.equal(codex.model, 'gpt', 'sortModels 차례의 첫째');
  assert.equal(codex.effort, 'high', 'Codex 가 알려 준 그 모델의 기본 단계');
  assert.equal(codex.summary, 'auto');
  assert.equal(codex.verbosity, 'low');
  assert.equal(codex.approval, 'read-only');
  // 고른 값은 그대로
  assert.deepEqual(topAiOptions('codex', { model: 'gpt-mini', effort: 'low', summary: 'none', verbosity: 'high', approval: 'auto' }, CODEX),
    { model: 'gpt-mini', effort: 'low', summary: 'none', verbosity: 'high', approval: 'auto' });
  // 고른 모델이 바뀌면 그 모델의 기본 단계
  assert.equal(topAiOptions('codex', { model: 'gpt-mini', effort: '' }, CODEX).effort, 'medium');
});

test('목록을 모르면 빈 값 그대로(값을 지어내지 않음), Codex 승인 방식만 고정 목록의 맨 위', () => {
  assert.deepEqual(topAiOptions('claude', { model: '', effort: '' }, []), { model: '', effort: '' });
  assert.equal(topAiOptions('codex', { model: '', approval: '' }, []).approval, 'read-only');
  assert.equal(topAiOptions('codex', { model: '', approval: '' }, []).model, '');
});

test('실행 값(runAiOptions)도 같은 맨 위 값이라 보이는 것이 곧 실행되는 것', () => {
  const run = runAiOptions('codex', { model: '', effort: '', summary: '', verbosity: '', approval: '' }, CODEX);
  assert.equal(run.model, 'gpt');
  assert.equal(run.effort, 'high');
  assert.equal(run.summary, 'auto');
  assert.equal(run.verbosity, 'low');
  assert.equal(run.approval, 'read-only');
  assert.equal(runAiOptions('claude', {}, CLAUDE).model, 'opus');
  assert.equal(runAiOptions('claude', {}, CLAUDE).effort, 'low');
  assert.equal(runAiOptions('claude', {}, null).model, '', '목록을 못 읽으면 빈 값');
  // 저장된 값(입력)은 바꾸지 않음
  const stored = { model: '', effort: '' };
  runAiOptions('claude', stored, CLAUDE);
  assert.deepEqual(stored, { model: '', effort: '' });
});

test('칩·요약 글: "기본 모델" 대신 맨 위 모델 이름과 그 단계 이름', () => {
  const p = optionsParts('codex', { model: '', effort: '' }, CODEX);
  assert.equal(p.model, 'gpt-5.5');
  assert.equal(p.effort, t('main.aiOptions.effort.high'));
  assert.doesNotMatch(optionsSummary('claude', {}, CLAUDE), DEFAULT_WORDS);
  assert.equal(optionsParts('claude', {}, []).model, '', '목록을 모르면 이름을 비움("기본 모델" 아님)');
  assert.equal(codexModeNow({}), 'read-only');
  assert.equal(modeLabel('codex', {}), t('main.aiOptions.codexMode.readOnly.label'));
});

test('ACP: 고르지 않은 모델·에이전트 설정은 목록 맨 위 값으로(화면과 실행이 같은 규칙)', () => {
  const settings = [
    { id: 'mode', category: 'mode', options: [{ value: 'default' }, { value: 'yolo' }] },
    { id: 'model', category: 'model', options: [{ value: 'm1' }, { value: 'm2' }] },
    { id: 'thought', category: 'thought_level', options: [{ value: 'low' }, { value: 'high' }] },
  ];
  const shown = topAiOptions('kiro', { model: '', approval: '', config: { thought: 'high' } }, [{ id: 'm1', name: 'M1' }, { id: 'm2', name: 'M2' }], settings);
  assert.equal(shown.model, 'm1');
  assert.deepEqual(shown.config, { thought: 'high', mode: 'default' }, '고른 것은 그대로, 모델 설정은 config 에 넣지 않음');
  assert.equal(shown.approval, '', 'ACP 승인 방식의 빈 값은 맨 위 "매번 묻기" 그 자체');
  assert.deepEqual(acpTopWanted(settings, { model: '', config: { thought: 'high' } }), { model: 'm1', config: { mode: 'default' } }, '고르지 않은 것만(고른 값은 다시 쓰지 않음)');
  assert.deepEqual(acpTopWanted(settings, { model: '', config: {} }, { withConfig: false }), { model: 'm1', config: {} }, '안전 실행은 모델만 채움');
  assert.deepEqual(acpTopWanted(settings, { model: 'm2', config: { mode: 'yolo', thought: 'low' } }), { model: '', config: {} }, '다 골랐으면 쓸 것 없음');
  assert.deepEqual(acpTopWanted([], { model: '', config: {} }), { model: '', config: {} }, '목록을 모르면 그대로');
});

test('Mac·폰 고르기 칸에 "기본 설정" 줄과 [기본값으로]가 없다', () => {
  for (const file of ['src/components/AiOptionsPanel.jsx', 'src/components/ServiceBotChips.jsx', 'src/components/AiChat.jsx', '../mobile/src/ui/AiChip.jsx', '../mobile/src/ui/AiTaskMeter.jsx']) {
    const s = src(file);
    assert.doesNotMatch(s, /followLabel|ai\.chat\.defaultModel|ai\.chat\.toDefault|'ai\.chat\.default'|effort-reset|pickModel\(''\)/, file);
  }
  assert.doesNotMatch(src('electron/agentPlatforms.mjs'), /followLabel|defaultSettings/);
});
