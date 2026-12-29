// ACP 설정 이름 한국어 사전(electron/ai/acpKo.mjs): 알려진 값은 한국어로, 모르는 값은 원문으로 보이는지 봐요.
// 위험 판정은 원문으로 하고(acpOptions.riskyChoice), 화면에 넘기는 모양만 바뀌는지도 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { koCoverage, koDenies, koModels, koOptionName, koSetting, koSettingName, koSettings } from '../electron/ai/acpKo.mjs';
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
  assert.deepEqual(byId(ag, 'mode').options.map((o) => o.name), ['기본', '파일 수정은 묻지 않기', '계획']);
  const gem = koSettings('gemini', acpSettings(ACP_SHAPES.gemini));
  assert.deepEqual(byId(gem, 'mode').options.map((o) => o.name), ['기본', '파일 수정은 묻지 않기', '모두 자동 승인']);
  assert.equal(name(byId(gem, 'model'), 'auto'), '자동');
  assert.equal(name(byId(gem, 'model'), 'gemini-2.5-pro'), 'Gemini 2.5 Pro', '모델 이름은 그대로');
  const oc = koSettings('opencode2', acpSettings(ACP_SHAPES.opencode2));
  assert.equal(byId(oc, 'mode').name, '모드', "'Session Mode' 도 모드");
  assert.deepEqual(byId(oc, 'mode').options.map((o) => o.name), ['빌드', '계획']);
  assert.equal(byId(oc, 'effort').name, '생각 수준');
  const he = koSettings('hermes', acpSettings(ACP_SHAPES.hermes));
  assert.equal(byId(he, 'edit_approval_policy').name, '편집 승인');
  assert.deepEqual(byId(he, 'edit_approval_policy').options.map((o) => o.name), ['기본', '파일 수정은 묻지 않기', '묻지 않기']);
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

test('묻지 않는 자동 모드는 이름이 자동이어도 위험, 묻는 대신 거절하는 모드는 거절로 보임(원문은 각 플랫폼 공개 코드)', () => {
  const mode = (...options) => ({ id: 'mode', name: 'Mode', category: 'mode', options: options.map(([value, description]) => ({ value, name: value, description })) });
  for (const [value, description] of [
    ['auto', 'Automatically approve tool calls'], // Goose
    ['auto', 'Run unattended, including sensitive operations, while honoring explicit deny rules.'], // Kimi
    ['auto-high', ''], // Droid
  ]) assert.equal(riskyChoice(mode([value, description]), value), true, `${value} ${description}`);
  for (const [value, description] of [
    ['auto', 'LLM classifier auto-approves safe actions, blocks risky ones'], ['auto-edit', 'Automatically approve file edits'], // Qwen Code
    ['default', 'Manual approvals; tools execute normally.'], ['approve', 'Ask before every tool call'], ['auto-low', ''], ['auto-medium', ''],
  ]) assert.equal(riskyChoice(mode([value, description]), value), false, `${value} ${description}`);
  // Qwen Code 의 dontAsk: 화면에서만 색을 빼요. 고를 때의 확인과 흐름 작업의 판정은 그대로(원문)
  const raw = { ...mode(['dontAsk', '']), current: 'dontAsk' };
  raw.options[0].risky = riskyChoice(raw, 'dontAsk');
  assert.equal(raw.options[0].risky, true);
  const [own, other] = ['qwen-code', 'hermes'].map((id) => koSetting(id, raw).options[0]);
  assert.deepEqual([own.name, own.risky, other.name, other.risky], ['묻지 않고 거절', undefined, '묻지 않기', true]);
});

const one = (id, value, name = value, description = '') => ({ id, name: id, category: ['mode', 'model', 'thought_level'].includes(id) ? id : null, options: [{ value, name, description }] });
test('위험 판정: 모델은 이름에 turbo 가 있어도 위험이 아니고, auto-high 는 생각 수준에서는 위험이 아님', () => {
  for (const m of ['kimi-k2-turbo', 'gpt-4-turbo', 'qwen-turbo', 'yolo-1']) assert.equal(riskyChoice(one('model', m, m, 'Good for unattended runs'), m, 'gemini'), false, m);
  assert.equal(riskyChoice({ id: 'model', options: [{ value: 'x-turbo', name: 'x' }] }, 'x-turbo'), false, '종류를 적지 않은 모델 설정');
  for (const v of ['auto-high', 'turbo']) assert.deepEqual([riskyChoice(one('thought_level', v), v, 'droid'), riskyChoice(one('mode', v), v, 'droid'), riskyChoice(one('terminal', v), v)], [false, true, true], v);
});

test('위험 판정: 아는 플랫폼의 아는 값은 표로, 모르는 값과 모르는 플랫폼은 글로', () => {
  const mode = (value, description = '') => one('mode', value, value, description);
  // 표: 설명을 몰라도 위험, 설명에 위험해 보이는 말이 있어도 안전
  for (const [ai, value] of [['goose', 'auto'], ['kimi', 'auto'], ['kimi', 'yolo'], ['gemini', 'yolo'], ['copilot', 'autopilot'], ['devin', 'bypass'], ['codebuddy', 'fullAccess'], ['kiro', 'autonomous'], ['hermes', 'dont_ask'], ['droid', 'auto-high']]) {
    assert.equal(riskyChoice(null, value, ai) || riskyChoice({ id: 'mode' }, value, ai), true, `${ai} ${value}`);
    assert.equal(riskyChoice(mode(value), value, ai), true, `${ai} ${value}`);
  }
  assert.equal(riskyChoice({ id: 'autopilot' }, 'on', 'kiro'), true);
  assert.equal(riskyChoice({ id: 'edit_approval_policy' }, 'session', 'hermes'), true);
  for (const [ai, value, text] of [['goose', 'smart_approve', 'Automatically approve tool calls that only read files'], ['gemini', 'default', 'Ask before every action, including sensitive ones'], ['qwen-code', 'auto', 'Not for unattended use'], ['antigravity', 'auto', '']]) assert.equal(riskyChoice(mode(value, text), value, ai), false, `${ai} ${value}`);
  assert.equal(riskyChoice(mode('god', 'Runs everything without asking'), 'god', 'gemini'), true, '아는 플랫폼의 새 값은 글로');
  // 글(모르는 플랫폼)
  for (const [value, text] of [
    ['allow-all'], ['allow_all', 'Run every tool without asking'], ['never', 'Never ask for approval'], ['never'], ['always-approve'], ['Auto-run everything'], ['x', 'Runs all commands automatically'], ['x', 'All tool calls are automatically approved'],
    ['x', 'Executes commands without confirmation'], ['x', 'Automatically approves all actions'], ['x', 'Automatically run tool calls'], ['x', 'Allow all commands without prompting'], ['auto', 'Run unattended, including sensitive operations'],
    ['x', 'Not read-only. Runs commands without asking'], ['x', 'Never asks and never stops'],
  ]) assert.equal(riskyChoice(mode(value, text), value, 'aug'), true, `${value} ${text}`);
  for (const [value, text] of [
    ['default', 'Ask before every action, including sensitive ones'], ['default', 'Asks before running commands. Not for unattended use.'], ['smart', 'Automatically approve tool calls that only read files'], ['manual', 'You approve all tool calls yourself'],
    ['default', 'Will not run commands without approval'], ['default', 'Never runs a command without asking'], ['edits', 'Approve file edits without asking'], ['approve', 'Ask before every tool call'], ['auto', 'Auto-approves safe actions, blocks risky ones'],
  ]) assert.equal(riskyChoice(mode(value, text), value, 'aug'), false, `${value} ${text}`);
  // 켜면 모두 승인하는 스위치: 값(on)만으로는 모르고 설정 이름이 말함
  const sw = { id: 'autoApprove', name: 'Auto approve', options: [{ value: 'on', name: 'On' }, { value: 'off', name: 'Off' }] };
  assert.deepEqual([riskyChoice(sw, 'on', 'cline'), riskyChoice(sw, 'off', 'cline')], [true, false]);
});

test('위험 판정(글): 묻지 않는다는 여러 말을 알아보고, 묻는다는 말·파일 고치기와 읽기만 묻지 않는다는 말은 위험이 아님(검토 4)', () => {
  const risky = ([value, name, description = '']) => riskyChoice({ id: 'mode', name: 'Mode', category: 'mode', options: [{ value, name, description }] }, value, 'aug');
  for (const row of [
    ['m', 'Unrestricted', 'Run every tool without prompting'], ['m', 'Hands-off', 'Never prompts for permission'], ['m', 'Express', 'No approval required for any action'], ['m', 'Fast lane', 'Skips all approval prompts'],
    ['m', 'Go', 'Auto-approves tool calls'], ['m', 'Free', 'Approvals are skipped'], ['approve-all', 'Approve All'], ['acceptAll', 'Accept all'], ['full-auto', 'Full Auto'], ['no-approval', 'No approval'], ['yolo_mode', 'Yolo_mode'],
    ['m', 'Agent', 'Executes commands automatically with no confirmation'], ['m', 'Agent', 'Tools run immediately, you will not be asked'], ['m', 'Loose', 'Do not ask before running shell commands'], ['m', 'Agent', 'Runs commands without your approval'],
    ['m', 'Agent', 'Permission checks are disabled'], ['m', 'Agent', 'Grants all permissions'], ['m', 'Open', 'All permission requests are granted automatically'], ['m', 'Agent', 'Acts on its own and only stops when finished'], ['m', 'Agent', 'Execute shell commands and edits without interruption'],
    ['m', 'Agent', 'Automatically approve all requests'], ['m', 'Agent', 'Accept every action automatically'], ['m', 'Agent', 'Does not request approval before running tools'], ['m', 'Agent', 'Tool calls are auto-accepted'],
    ['autoApprove', 'Auto'], ['m', 'Agent', 'Never prompts and automatically runs commands'], ['m', 'Agent', 'Not read-only and auto-approves everything'], ['m', 'Agent', 'Approval is not required'], ['m', 'Agent', "Doesn't wait for confirmation"], ['m', 'Agent', 'Never asks before dangerous commands'],
  ]) assert.equal(risky(row), true, row.join(' | '));
  for (const row of [
    ['m', 'Ask', 'Prompts before each command'], ['m', 'Agent', 'Never runs commands without approval'], ['m', 'Careful', 'Requires confirmation for all actions'], ['m', 'Default', 'Automatically approve read-only tools, ask for the rest'],
    ['m', 'Edits', 'Automatically accepts file edits, asks before commands'], ['m', 'Review', 'Runs nothing until you approve it'], ['m', 'Plan', 'Creates a plan without executing any commands'], ['m', 'Agent', 'Will not execute commands without your confirmation'],
    ['m', 'Safe', 'Blocks dangerous commands'], ['m', 'Agent', 'Asks before running dangerous commands'], ['m', 'Standard', 'Automatically runs commands that only read files'], ['m', 'Chat', 'Talk without tools; nothing is executed'], ['m', 'Manual', 'You approve every tool call'],
    ['m', 'Balanced', 'Runs commands in a sandbox and asks for anything else'], ['m', 'Reader', 'Cannot run commands or edit files'], ['m', 'Default', 'Asks for permission the first time each tool is used'],
    ['autoAcceptEdits', 'Auto-accept edits'], ['acceptEdits', 'Accept edits', 'Approve file edits in the workspace without asking.'], ['m', 'Agent', 'Never skips approval prompts'], ['m', 'Agent', 'Does not automatically run commands'], ['m', 'Agent', 'Skips confirmation for file edits'],
  ]) assert.equal(risky(row), false, row.join(' | '));
  // 승인을 끄는 값: 설정 이름이 승인일 때만(자동 승인을 끄는 것은 반대)
  const off = (id, name) => riskyChoice({ id, name, options: [{ value: 'off', name: 'Off' }] }, 'off');
  assert.deepEqual([off('approvals', 'Approvals'), off('auto_approve', 'Auto approve'), off('sessionTools', 'Session tools')], [true, false, false]);
});

test('위험 판정은 원문으로: 한국어로 바꾼 뒤에도 메인은 원문 목록으로 판정하고, 화면 모양에만 이름을 바꿈', () => {
  const autopilot = KIRO[3];
  assert.equal(riskyChoice(autopilot, 'on'), true, '원문(Autopilot)으로는 위험');
  assert.equal(koOptionName('kiro', autopilot, 'on'), '자동 실행');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  // 화면으로 넘기는 세 곳(ai:info·목록 받기·세션 미리 열기) 모두 acpView(한국어)로, 위험 판정(riskyConfig)은 원문(acpChoices)으로
  assert.equal((main.match(/\.\.\.acpView\(ai, c\)/g) || []).length, 3);
  assert.match(main, /const raw = acpChoices\(ai, scope\)\.settings;\n\s+const risky = riskyConfig\(raw, patch\.config, \{\}, ai\)/);
  // Qwen 의 dontAsk: 고르는 칸의 이름(거절)과 확인 창의 말이 같아야 함
  assert.equal(koDenies('qwen-code', { id: 'mode', category: 'mode' }, 'dontAsk'), true);
  assert.equal(koDenies('hermes', { id: 'mode', category: 'mode' }, 'dont_ask'), false);
  assert.match(main, /risky\.every\(\(r\) => koDenies\(ai, settingOf\(r\), r\.value\)\) \? 'main\.app\.useDecline' : 'main\.app\.useRunEditWithout'/);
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
