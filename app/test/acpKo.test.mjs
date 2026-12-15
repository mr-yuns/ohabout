// ACP 설정 이름 한국어 사전(electron/ai/acpKo.mjs): 알려진 값은 한국어로, 모르는 값은 원문으로 보이는지 봐요.
// 위험 판정은 원문으로 하고(acpOptions.riskyChoice), 화면에 넘기는 모양만 바뀌는지도 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { koCoverage, koModels, koOptionName, koSetting, koSettingName, koSettings } from '../electron/ai/acpKo.mjs';
import { acpSettings, riskyChoice } from '../electron/ai/acpOptions.mjs';
import { ACP_SHAPES } from './fixtures/acp-shapes.mjs';
import { ACP_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';

const byId = (list, id) => list.find((s) => s.id === id);
const name = (s, v) => s.options.find((o) => o.value === v)?.name;

// 이 Mac 의 kiro-cli 에서 받은 목록(그림 14 의 "Mode" 메뉴)
const KIRO = [
  { id: 'mode', name: 'Mode', category: 'mode', via: 'config', options: [
    { value: 'vibe', name: 'Default', description: 'General coding assistance' }, { value: 'spec', name: 'Spec' }, { value: 'quick-spec', name: 'Quick Spec' },
    { value: 'bug-fix', name: 'Bug Fix', description: 'Structured bug-fix workflow: investigate, diagnose, and resolve bugs' },
    { value: 'plan', name: 'Plan', description: 'Plan-only mode that helps break ideas down into an implementation plan without making any changes' },
    { value: 'autonomous', name: 'Autonomous', description: 'Autonomous agent execution' },
    { value: 'semantic_reviewer', name: 'semantic_reviewer', description: 'Behavioral, narrative code review of a local or PR diff.' },
  ] },
  { id: 'model', name: 'Model', category: 'model', via: 'config', options: [{ value: 'auto', name: 'auto', description: 'Models chosen by task for optimal usage and consistent quality' }, { value: 'claude-sonnet-4.5', name: 'claude-sonnet-4.5', description: 'Claude Sonnet 4.5 model' }, { value: 'deepseek-3.2', name: 'deepseek-3.2', description: 'Experimental preview of DeepSeek V3.2' }] },
  { id: 'memoryReflection', name: 'Memory reflection', category: '', via: 'config', options: [{ value: 'on', name: 'On' }, { value: 'off', name: 'Off' }] },
  { id: 'autopilot', name: 'Autopilot', category: '', via: 'config', options: [{ value: 'on', name: 'Autopilot', description: 'Agent executes tools without confirmation' }, { value: 'off', name: 'Supervised' }] },
  { id: 'contentCollection', name: 'Content Collection', category: '', via: 'config', options: [{ value: 'enabled', name: 'Enabled' }, { value: 'disabled', name: 'Disabled' }] },
];

test('Kiro: 그림의 Mode 메뉴(분류 이름·모드 이름·설명)가 한국어로', () => {
  const [mode, model, memory, autopilot, content] = koSettings('kiro', KIRO);
  assert.equal(mode.name, '모드');
  assert.deepEqual(mode.options.map((o) => o.name), ['기본', '스펙', '빠른 스펙', '버그 수정', '계획', '자율 실행', '동작 중심 코드 검토']);
  assert.match(byId([mode], 'mode').options.find((o) => o.value === 'bug-fix').description, /버그를 고쳐요/);
  for (const o of mode.options) assert.doesNotMatch(`${o.name} ${o.description || ''}`, /[A-Za-z]{5,}/, `${o.value}: 영어 문장이 남지 않음(diff·PR 같은 용어만)`);
  // 원래 값(value)은 그대로, 원래 이름은 rawName 에
  assert.equal(mode.options[0].value, 'vibe');
  assert.equal(mode.options[0].rawName, 'Default');
  // 모델: 일반어(auto)만 바꾸고 모델 이름은 그대로, 설명의 틀만 한국어로
  assert.equal(model.name, '모델');
  assert.equal(name(model, 'auto'), '자동');
  assert.equal(name(model, 'claude-sonnet-4.5'), 'claude-sonnet-4.5');
  assert.equal(model.options[1].description, 'Claude Sonnet 4.5 모델이에요.');
  assert.equal(model.options[2].description, 'DeepSeek V3.2 실험 미리보기예요.');
  // 그 밖의 설정
  assert.deepEqual([memory.name, name(memory, 'on'), name(memory, 'off')], ['기억 돌아보기', '켬', '끔']);
  assert.deepEqual([autopilot.name, name(autopilot, 'on'), name(autopilot, 'off')], ['자동 실행', '자동 실행', '감독']);
  assert.deepEqual([content.name, name(content, 'enabled')], ['콘텐츠 수집', '허용']);
});

test('Antigravity·Gemini·opencode·hermes·goose: 알려진 모드·생각 수준이 한국어로', () => {
  const ag = koSettings('antigravity', acpSettings(ACP_SHAPES.antigravity));
  assert.equal(byId(ag, 'thought_level').name, '생각 수준');
  assert.deepEqual(byId(ag, 'thought_level').options.map((o) => o.name), ['낮음', '보통', '높음']);
  assert.deepEqual(byId(ag, 'mode').options.map((o) => o.name), ['기본', '편집 자동 수락', '계획']);
  const gem = koSettings('gemini', acpSettings(ACP_SHAPES.gemini));
  assert.deepEqual(byId(gem, 'mode').options.map((o) => o.name), ['기본', '편집 자동 수락', '모두 자동 승인']);
  assert.equal(name(byId(gem, 'model'), 'auto'), '자동');
  assert.equal(name(byId(gem, 'model'), 'gemini-2.5-pro'), 'Gemini 2.5 Pro', '모델 이름은 그대로');
  const oc = koSettings('opencode2', acpSettings(ACP_SHAPES.opencode2));
  assert.equal(byId(oc, 'mode').name, '모드', "'Session Mode' 도 모드");
  assert.deepEqual(byId(oc, 'mode').options.map((o) => o.name), ['빌드', '계획']);
  assert.equal(byId(oc, 'effort').name, '생각 수준');
  const he = koSettings('hermes', acpSettings(ACP_SHAPES.hermes));
  assert.equal(byId(he, 'edit_approval_policy').name, '편집 승인');
  assert.deepEqual(byId(he, 'edit_approval_policy').options.map((o) => o.name), ['기본', '편집 자동 수락', '묻지 않기']);
  const go = koSettings('goose', acpSettings(ACP_SHAPES.goose));
  assert.deepEqual(byId(go, 'mode').options.map((o) => o.name), ['자동', '매번 묻기', '대화만']);
});

test('사전에 없는 값·설정은 원문 그대로, 분류 이름은 category 로 한국어', () => {
  const s = koSetting('kiro', { id: 'mode', name: 'Mode', category: 'mode', options: [{ value: 'brand-new-mode', name: 'Brand New', description: 'Something new' }] });
  assert.equal(s.name, '모드');
  assert.deepEqual(s.options[0], { value: 'brand-new-mode', name: 'Brand New', description: 'Something new' });
  const custom = koSetting('cursor', { id: 'zzz_unknown', name: 'Turbo Widget', category: '', options: [{ value: 'alpha', name: 'Alpha' }] });
  assert.equal(custom.name, 'Turbo Widget');
  assert.equal(custom.options[0].name, 'Alpha');
  // category 만 아는 사용자 정의 설정
  assert.equal(koSettingName('cline', { id: 'llm_provider', name: 'LLM provider', category: '_provider' }), '제공자');
  assert.equal(koSettingName('x', { id: 'zz', name: 'Zz', category: 'thought_level' }), '생각 수준');
  // 모델 이름이 고유명사면 그대로(모델 설정이 아닌 곳의 일반어만 바뀜)
  assert.deepEqual(koModels('kiro', [{ id: 'auto', name: 'auto' }, { id: 'glm-5', name: 'glm-5', description: 'GLM-5 model' }]), [
    { id: 'auto', name: '자동', description: '일에 맞춰 모델을 골라 사용량과 품질을 고르게 맞춰요.' }, { id: 'glm-5', name: 'glm-5', description: 'GLM-5 모델이에요.' },
  ]);
});

test('위험 판정은 원문으로: 한국어로 바꾼 뒤에도 메인은 원문 목록으로 판정하고, 화면 모양에만 이름을 바꿈', () => {
  const autopilot = KIRO[3];
  assert.equal(riskyChoice(autopilot, 'on'), true, '원문(Autopilot)으로는 위험');
  assert.equal(koOptionName('kiro', autopilot, 'on'), '자동 실행');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  // 화면으로 넘기는 세 곳(ai:info·목록 받기·세션 미리 열기) 모두 acpView(한국어)로, 위험 판정(riskyConfig)은 원문(acpChoices)으로
  assert.equal((main.match(/\.\.\.acpView\(ai, c\)/g) || []).length, 3);
  assert.match(main, /const raw = acpChoices\(ai, scope\)\.settings;\n\s+const risky = riskyConfig\(raw, patch\.config, \{\}\)/);
  assert.match(main, /koModels\(id, acpModels\(acpCatalog\.get\(id\)\.settings\)\)/, '폰에 보내는 모델 목록도 같은 사전');
});

test('사전 범위: ACP 플랫폼마다 아는 값이 있고(auggie 는 공개 자료가 없어 공통 사전만), 공통 사전이 모드·생각 수준을 덮음', () => {
  const c = koCoverage();
  const known = Object.keys(c.platforms);
  for (const id of ACP_PLATFORM_IDS.filter((x) => x !== 'aug')) assert.ok(known.includes(id), id);
  assert.ok(c.common.mode >= 30 && c.common.thought >= 15);
});

test('폰도 같은 사전: acpKo.mjs 는 node·Electron 을 쓰지 않아 폰 화면이 그대로 가져올 수 있음', () => {
  const text = readFileSync(new URL('../electron/ai/acpKo.mjs', import.meta.url), 'utf8');
  // 번역 모듈(core/i18n)만 불러와요(node·Electron 모듈은 없음).
  assert.deepEqual([...text.matchAll(/^import .* from '(.*)';/gm)].map((m) => m[1]), ['../../core/i18n/index.mjs']);
});
