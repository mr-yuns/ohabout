// ACP 세션 설정(모델·모드·생각 수준 등)과 ohabout 승인 방식: 순수 함수(ai/acpOptions.mjs), 저장 모양(aiOptions.mjs), 기억(ai/acpCatalog.mjs),
// 그리고 가짜 ACP 에이전트(test/fixtures/fake-acp-agent.mjs)를 실제로 띄워 받기·바꾸기·대신 쓰는 경로(configOptions·modes·옛 models)를 봅니다.
// 플랫폼 전용 분기 없이 ACP 표준 요청만 쓰는지도 봅니다(Kiro 전용 _kiro/* 확장을 쓰지 않음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { acpAutoAnswer, acpModels, acpSettings, acpWrites, calmRunPlan, cleanSettings, isModeSetting, isModelSetting, safeRunPlan } from '../electron/ai/acpOptions.mjs';
import { createAcpCatalog } from '../electron/ai/acpCatalog.mjs';
import { ACP_MODES, cleanAiOptions, fullAccessNeedsConfirm, fullAccessQuestion, rememberedAfterSave, modeLabel, normalizeAiOptions, optionsSummary, prefsWithAiOptions, scopedAiOptions, storedAiOptions } from '../electron/aiOptions.mjs';
import { ACP_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { sessionSlot, sessionSlots } from '../electron/aiSession.mjs';
import { liveLine } from '../src/lib/format.js';
import { nextMode } from '../src/lib/aiKeys.js';
import { ACP_SHAPES } from './fixtures/acp-shapes.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const fakeSpawn = (env = {}) => (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
const CWD = process.cwd();
const logOf = (file) => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('설정 목록: configOptions 의 select 는 category 와 상관없이 모두, 이름·설명은 에이전트가 준 그대로', () => {
  const kiro = acpSettings({ ...ACP_SHAPES.kiro, configOptions: ACP_SHAPES.kiro.late });
  assert.deepEqual(kiro.map((s) => [s.id, s.via, s.category, s.current]), [['mode', 'config', 'mode', 'vibe'], ['model', 'config', 'model', 'auto'], ['autopilot', 'config', '', 'on']]);
  assert.equal(kiro[0].options[1].description, 'Structured feature development');
  assert.equal(kiro[2].options[1].name, 'Supervised');
  // configOptions 가 모드를 주면 modes 는 쓰지 않음(ACP 문서: configOptions 가 modes 를 대신함)
  assert.equal(kiro.filter(isModeSetting).length, 1);
  // Antigravity: 세 가지를 모두 주면 configOptions 의 모델만(옛 models 의 다른 id 는 쓰지 않음)
  const agy = acpSettings(ACP_SHAPES.antigravity);
  assert.deepEqual(acpModels(agy).map((m) => m.id), ['gemini-4-hydrogen', 'gemini-3.8-flash', 'small']);
  assert.deepEqual(agy.map((s) => s.category), ['model', 'thought_level', 'mode']);
  // Gemini: configOptions 가 없으면 modes → set_mode, 옛 models → set_model
  const gemini = acpSettings(ACP_SHAPES.gemini);
  assert.deepEqual(gemini.map((s) => [s.id, s.via]), [['mode', 'mode'], ['model', 'model']]);
  assert.deepEqual(gemini[0].options.map((o) => o.value), ['default', 'autoEdit', 'yolo']);
  // opencode 2: 모델 값의 '/'
  assert.equal(acpModels(acpSettings(ACP_SHAPES.opencode2))[1].id, 'anthropic/claude-sonnet-4-5');
  // Hermes: 모드 설정 id 가 'mode' 가 아니어도 category 로 모드, modes 는 쓰지 않음. 모델은 옛 models 로
  const hermes = acpSettings(ACP_SHAPES.hermes);
  assert.deepEqual(hermes.map((s) => [s.id, s.via]), [['edit_approval_policy', 'config'], ['reasoning_effort', 'config'], ['model', 'model']]);
  // 묶음 목록은 한 줄로 펴고 묶음 이름을 남김, 사용자 정의 category 도 그대로, boolean 은 받지 않음
  const grouped = acpSettings(ACP_SHAPES.grouped);
  assert.deepEqual(grouped.map((s) => s.id), ['provider', 'model']);
  assert.deepEqual(grouped[1].options.map((o) => [o.value, o.group]), [['sonnet', 'Anthropic'], ['haiku', 'Anthropic'], ['gpt-5', 'OpenAI']]);
  assert.equal(grouped[0].category, '_provider');
  assert.deepEqual(acpSettings(ACP_SHAPES.none), []);
  // 이상한 값은 버림
  assert.deepEqual(acpSettings({ configOptions: [{ type: 'select', id: 'x y', options: [{ value: 'a' }] }, { type: 'select', id: 'ok', options: [{ value: 'bad\nvalue' }] }] }), []);
  assert.equal(isModelSetting({ id: 'model' }), true);
  assert.equal(isModelSetting({ id: 'model', category: 'mode' }), false);
});

test('바꿀 차례: 지금과 다른 것만, 목록에 있는 값만, 모드 → 모델 → 나머지', () => {
  const agy = acpSettings(ACP_SHAPES.antigravity);
  assert.deepEqual(acpWrites(agy, { model: 'gemini-3.8-flash', config: { thought_level: 'low', mode: 'plan', unknown: 'x' } }),
    [{ id: 'mode', via: 'config', value: 'plan' }, { id: 'model', via: 'config', value: 'gemini-3.8-flash' }, { id: 'thought_level', via: 'config', value: 'low' }]);
  assert.deepEqual(acpWrites(agy, { model: 'gemini-4-hydrogen', config: { mode: 'nope' } }), [], '지금 값과 같거나 목록에 없는 값은 건너뜀');
  // 모델은 model 칸으로만(config 의 model 은 무시)
  assert.deepEqual(acpWrites(agy, { config: { model: 'small' } }), []);
  const gemini = acpSettings(ACP_SHAPES.gemini);
  assert.deepEqual(acpWrites(gemini, { model: 'gemini-2.5-pro', config: { mode: 'yolo' } }), [{ id: 'mode', via: 'mode', value: 'yolo' }, { id: 'model', via: 'model', value: 'gemini-2.5-pro' }]);
});

test('승인 방식별 자동 응답: 매번 묻기·편집 자동 수락·모든 권한 건너뛰기, 비밀·보호 파일과 모드 바꾸기는 늘 물음', () => {
  const opts = [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'a', kind: 'allow_always' }, { optionId: 'n', kind: 'reject_once' }];
  const cwd = '/w/proj';
  const edit = (path) => ({ kind: 'edit', locations: [{ path }] });
  const run = { kind: 'execute', rawInput: { command: 'npm test' } };
  const ans = (p, call, o = opts) => acpAutoAnswer(p, call, o, { cwd });
  // 매번 묻기: 늘 물음
  for (const c of [edit('/w/proj/a.js'), run, { kind: 'read', locations: [{ path: '/w/proj/a.js' }] }]) assert.equal(ans('', c), null);
  // 편집 자동 수락: 폴더 안 수정·읽기는 allow_once, 명령·폴더 밖 수정·웹은 물음
  assert.deepEqual(ans('acceptEdits', edit('/w/proj/src/a.js')), { optionId: 'y' });
  assert.deepEqual(ans('acceptEdits', edit('src/a.js')), { optionId: 'y' });
  assert.equal(ans('acceptEdits', edit('/etc/hosts')), null);
  assert.equal(ans('acceptEdits', edit('../x.js')), null);
  assert.equal(ans('acceptEdits', run), null);
  assert.equal(ans('acceptEdits', { kind: 'fetch', rawInput: { url: 'https://x' } }), null);
  assert.deepEqual(ans('acceptEdits', { kind: 'search', rawInput: { pattern: 'x', path: '/w/proj/src' } }), { optionId: 'y' });
  assert.equal(ans('acceptEdits', { kind: 'search', rawInput: { pattern: 'x' } }), null, '경로를 모르는 찾기는 허용하지 않음');
  assert.equal(ans('acceptEdits', { kind: 'edit' }), null, '경로를 모르는 수정은 물음');
  // 경로 키 이름이 플랫폼마다 달라도(absolute_path·dir_path·notebook_path·중첩) 모두 봄. '~' 는 폴더 밖, 비밀 패턴 찾기는 늘 물음
  assert.equal(ans('acceptEdits', { kind: 'read', rawInput: { absolute_path: '/etc/passwd' } }), null);
  assert.equal(ans('acceptEdits', { kind: 'read', rawInput: { dir_path: '/Users/me' } }), null);
  assert.equal(ans('acceptEdits', { kind: 'edit', rawInput: { notebook_path: '/tmp/x.ipynb' } }), null);
  assert.equal(ans('acceptEdits', { kind: 'read', rawInput: { args: { target: '~/notes.txt' } } }), null);
  assert.equal(ans('acceptEdits', { kind: 'read', locations: [{ path: '/w/proj/a.js' }], rawInput: { extra: ['/etc/hosts'] } }), null, '경로 하나라도 밖이면 묻기');
  assert.equal(ans('bypassPermissions', { kind: 'read', rawInput: { absolute_path: '~/.aws/credentials' } }), null, '비밀 파일은 모든 권한 건너뛰기여도 물음');
  assert.equal(ans('bypassPermissions', { kind: 'search', rawInput: { pattern: '**/.env', path: '/w/proj' } }), null, '비밀 파일을 겨냥한 찾기 패턴');
  assert.deepEqual(ans('readOnly', { kind: 'read', rawInput: { file_path: '~/.aws/credentials' } }), { optionId: 'n' });
  assert.deepEqual(ans('readOnly', { kind: 'search', rawInput: { query: 'TODO' } }), { optionId: 'n' }, '남의 질문 조사: 경로 없는 찾기는 거절');
  assert.equal(ans('acceptEdits', { kind: 'read', locations: [{ path: '/w/other/a.js' }] }), null, '편집 자동 수락의 읽기도 폴더 안만');
  // 모든 권한 건너뛰기: 다 허용, 다만 비밀·보호 파일·모드 바꾸기는 물음
  assert.deepEqual(ans('bypassPermissions', run), { optionId: 'y' });
  assert.deepEqual(ans('bypassPermissions', edit('/etc/hosts')), { optionId: 'y' });
  for (const p of ['/w/proj/.env', '/w/proj/.git/hooks/pre-commit', '/w/proj/CLAUDE.md', '/w/proj/.claude/settings.json', '/Users/me/.ssh/id_rsa']) assert.equal(ans('bypassPermissions', edit(p)), null, p);
  assert.equal(ans('bypassPermissions', { kind: 'read', locations: [{ path: '/w/proj/.env' }] }), null);
  assert.equal(ans('bypassPermissions', { kind: 'switch_mode', title: 'Exit plan mode' }), null);
  assert.equal(ans('bypassPermissions', run, [{ optionId: 'n', kind: 'reject_once' }]), null, '허용 선택지가 없으면 물음');
  assert.deepEqual(ans('bypassPermissions', run, [{ optionId: 'a', kind: 'allow_always' }]), { optionId: 'a' });
  // ohabout 이 정하는 방식: 도구 없는 실행은 모두 거절, 남의 질문 조사는 폴더 안 읽기만, 기준 문서 조사는 수정 거절·나머지 물음
  assert.deepEqual(ans('deny', { kind: 'read', locations: [{ path: '/w/proj/a.js' }] }), { optionId: 'n' });
  assert.deepEqual(ans('deny', run, [{ optionId: 'y', kind: 'allow_once' }]), { cancel: true }, '거절 선택지가 없으면 취소');
  assert.deepEqual(ans('readOnly', { kind: 'read', locations: [{ path: '/w/proj/a.js' }] }), { optionId: 'y' });
  assert.deepEqual(ans('readOnly', { kind: 'read', locations: [{ path: '/w/proj/.env' }] }), { optionId: 'n' });
  assert.deepEqual(ans('readOnly', { kind: 'read', locations: [{ path: '/etc/passwd' }] }), { optionId: 'n' });
  assert.deepEqual(ans('readOnly', run), { optionId: 'n' });
  assert.deepEqual(ans('readAsk', edit('/w/proj/a.js')), { optionId: 'n' });
  assert.equal(ans('readAsk', run), null);
  // 옛 맡긴 일의 bypassInside 는 3b 검토 G4 에서 없앴어요: 모르는 방식이라 사람에게 물어요(저절로 허용하지 않음)
  assert.equal(ans('bypassInside', run), null);
});

test('저장 모양: ACP 는 { model, approval, config }, 마지막으로 고른 값을 기억하되 모든 권한 건너뛰기·묻지 않게 하는 설정은 빼고, 모든 권한 건너뛰기는 확인 창', () => {
  assert.deepEqual(cleanAiOptions('kiro', { model: 'auto', approval: 'acceptEdits', config: { mode: 'spec', autopilot: '' }, permission: 'bypassPermissions' }), { model: 'auto', approval: 'acceptEdits', config: { mode: 'spec' } });
  assert.deepEqual(cleanAiOptions('gemini', null), { model: '', approval: '', config: {} });
  const prefs = prefsWithAiOptions({}, 'kiro', { model: 'auto', approval: '', config: { mode: 'vibe' } });
  assert.deepEqual(storedAiOptions(prefs, 'kiro'), { model: 'auto', approval: '', config: { mode: 'vibe' } });
  assert.deepEqual(scopedAiOptions(prefs, 'kiro', { config: { mode: 'plan' } }), { model: 'auto', approval: '', config: { mode: 'plan' } });
  assert.deepEqual(rememberedAfterSave(prefs, 'kiro', { model: 'claude-haiku-4.5', approval: 'acceptEdits', config: { mode: 'plan' } }), { model: 'claude-haiku-4.5', approval: 'acceptEdits', config: { mode: 'plan' } });
  assert.deepEqual(rememberedAfterSave(prefs, 'kiro', { model: 'claude-haiku-4.5', approval: 'bypassPermissions', config: { mode: 'autopilot' } }, ['mode=autopilot']), { model: 'claude-haiku-4.5', approval: '', config: { mode: 'vibe' } });
  assert.equal(fullAccessNeedsConfirm('kiro', { approval: 'bypassPermissions' }, { scoped: false, global: {} }), true);
  assert.equal(fullAccessNeedsConfirm('kiro', { approval: 'acceptEdits' }, {}), false);
  assert.match(fullAccessQuestion('antigravity').ask, /Antigravity의 모든 권한 확인을 건너뛸까요/);
  assert.deepEqual(ACP_MODES.map((m) => m.label), ['매번 묻기', '편집 자동 수락', '모든 권한 건너뛰기']);
  assert.equal(modeLabel('kiro', {}), '매번 묻기');
  assert.equal(modeLabel('kiro', { approval: 'bypassPermissions' }), '모든 권한 건너뛰기');
  assert.equal(optionsSummary('kiro', { model: 'auto' }, [{ id: 'auto', name: 'Auto' }]), 'Auto');
  assert.equal(optionsSummary('kiro', { model: '' }, []), '', '목록을 모르면 이름 없음("기본 모델" 아님)');
  assert.equal(optionsSummary('kiro', { model: '' }, [{ id: 'auto', name: 'Auto' }, { id: 'b', name: 'B' }]), 'Auto', '고르지 않았으면 맨 위 모델');
  // 열린 세션 목록에 없는 모델만 고르지 않음으로(설정은 그대로)
  assert.deepEqual(normalizeAiOptions('kiro', { model: 'gone', config: { mode: 'spec' } }, [{ id: 'auto', name: 'Auto' }]), { model: '', approval: '', config: { mode: 'spec' } });
  assert.equal(nextMode('kiro', '', { acp: true }), 'acceptEdits');
  assert.equal(nextMode('kiro', 'acceptEdits', { acp: true }), '');
  assert.equal(nextMode('kiro', 'bypassPermissions', { acp: true }), '');
  // 채널의 세션 칸
  assert.equal(sessionSlot('kiro'), 'acpSession:kiro');
  assert.deepEqual(sessionSlots('kiro'), ['acpSession:kiro']);
});

test('위험한 에이전트 설정: 승인을 건너뛰는 모드는 확인 창 대상, 일회용 실행은 읽기 전용·계획(없으면 기본) 모드로', async () => {
  const { riskyChoice, riskyConfig, safeModeConfig } = await import('../electron/ai/acpOptions.mjs');
  const gemini = acpSettings(ACP_SHAPES.gemini);
  const mode = gemini.find((s) => s.id === 'mode');
  assert.equal(riskyChoice(mode, 'yolo'), true, 'Gemini YOLO("Auto-approves all tools")');
  assert.equal(riskyChoice(mode, 'autoEdit'), false);
  assert.equal(riskyChoice(mode, 'default'), false);
  const hermes = acpSettings(ACP_SHAPES.hermes).find((s) => s.id === 'edit_approval_policy');
  assert.equal(riskyChoice(hermes, 'session'), true, "Hermes 의 Don't Ask");
  const agy = acpSettings(ACP_SHAPES.antigravity).find((s) => s.id === 'mode');
  assert.equal(riskyChoice(agy, 'accept-edits'), false, '편집만 묻지 않는 모드는 ohabout 의 편집 자동 수락처럼 확인 창 없음');
  const kiro = acpSettings({ configOptions: ACP_SHAPES.kiro.late });
  assert.equal(riskyChoice(kiro.find((s) => s.id === 'autopilot'), 'on'), true, 'Kiro Autopilot');
  assert.equal(riskyChoice(kiro.find((s) => s.id === 'autopilot'), 'off'), false);
  for (const v of ['autonomous', 'bypassPermissions', 'fullAccess', 'trust-all', 'dangerously-skip']) assert.equal(riskyChoice(null, v), true, `목록을 몰라도 값으로: ${v}`);
  assert.deepEqual(riskyConfig(gemini, { mode: 'yolo' }, {}), [{ id: 'mode', value: 'yolo', name: '모드', label: 'YOLO' }]);
  assert.deepEqual(riskyConfig(gemini, { mode: 'yolo' }, { mode: 'yolo' }), [], '이미 그 값이면 묻지 않음');
  assert.deepEqual(riskyConfig(gemini, { mode: 'autoEdit' }, {}), []);
  // 일회용 실행의 모드
  assert.deepEqual(safeModeConfig(kiro), { mode: 'plan' });
  assert.deepEqual(safeModeConfig(gemini), { mode: 'default' });
  assert.deepEqual(safeModeConfig(acpSettings(ACP_SHAPES.opencode2)), { mode: 'plan' });
  assert.deepEqual(safeModeConfig(acpSettings(ACP_SHAPES.hermes)), { edit_approval_policy: 'ask' });
  assert.deepEqual(safeModeConfig([]), {});
  // chatFirst(AI에게 묻기): "대화만" 모드가 있으면 계획보다 먼저 고르고, 없으면 지금처럼
  const both = [{ id: 'mode', name: 'Mode', category: 'mode', current: 'plan', options: [{ value: 'plan', name: 'Plan' }, { value: 'chat', name: 'Chat' }, { value: 'auto', name: 'Auto' }] }];
  assert.deepEqual(safeModeConfig(both), { mode: 'plan' });
  assert.deepEqual(safeModeConfig(both, { chatFirst: true }), { mode: 'chat' });
  assert.deepEqual(safeModeConfig(kiro, { chatFirst: true }), { mode: 'plan' }, 'chat 이 없으면 지금처럼');
  assert.deepEqual(safeRunPlan(both, { chatFirst: true }).config, { mode: 'chat' });
  assert.deepEqual(safeRunPlan(both).config, { mode: 'plan' });
});

// 형식이 정해진 일회용 실행(기준 문서·할 일 제안·질문 조사, platform-parity-findings §3): 계획 문서를 쓰는 plan 모드는 우리가 준 답 형식을 바꿔요.
// answerFirst: 읽기 전용·ask·chat → 에이전트가 보낸 설명이 읽기 전용·수정 없음이라고 하는 plan → 묻는 기본 모드 → plan 차례.
test('answerFirst: 답 형식이 정해진 안전 실행은 답만 하는 모드, 설명이 읽기 전용인 plan, 묻는 기본, plan 차례로 골라요', async () => {
  const { safeModeConfig } = await import('../electron/ai/acpOptions.mjs');
  const pick = (shape, opts = { answerFirst: true }) => safeModeConfig(acpSettings(shape), opts);
  // 녹화한 모양: agy 의 Plan 은 설명이 없고, Default 는 "Ask before edits and commands." → 묻는 기본 모드
  assert.deepEqual(pick(ACP_SHAPES.antigravity), { mode: 'default' });
  assert.deepEqual(pick(ACP_SHAPES.antigravity, {}), { mode: 'plan' }, 'answerFirst 가 아니면 지금처럼');
  // Kiro 의 Plan 은 설명이 "Plan-only mode"(계획만, 고치지 않음) → plan 그대로(검증된 길)
  assert.deepEqual(pick({ configOptions: ACP_SHAPES.kiro.late }), { mode: 'plan' });
  assert.deepEqual(pick(ACP_SHAPES.kiro), { mode: 'plan' });
  // Gemini 모양에는 읽기 전용 모드가 없어요(default·autoEdit·yolo) → 묻는 기본
  assert.deepEqual(pick(ACP_SHAPES.gemini), { mode: 'default' });
  // 읽기 전용 모드가 있으면 그것을 먼저(이름·값으로)
  assert.deepEqual(pick({ modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }, { id: 'read-only', name: 'Read-only' }] } }), { mode: 'read-only' });
  // Cursor(agent·plan·ask, 설명 없음): ask 가 먼저
  const cursor = { modes: { currentModeId: 'agent', availableModes: [{ id: 'agent', name: 'Agent' }, { id: 'plan', name: 'Plan' }, { id: 'ask', name: 'Ask' }] } };
  assert.deepEqual(pick(cursor), { mode: 'ask' });
  assert.deepEqual(pick(cursor, {}), { mode: 'plan' }, 'answerFirst 가 아니면 지금처럼');
  // opencode2(build·plan, 설명 없음): 묻는 기본 모드가 없어 plan
  assert.deepEqual(pick(ACP_SHAPES.opencode2), { mode: 'plan' });
  // hermes: 모드 설정 id 가 edit_approval_policy, 값 ask(이름 Default)
  assert.deepEqual(pick(ACP_SHAPES.hermes), { edit_approval_policy: 'ask' });
  assert.deepEqual(pick(ACP_SHAPES.goose), { mode: 'chat' });
  assert.deepEqual(pick(ACP_SHAPES.unsafe), {}, '승인을 건너뛰는 값은 고르지 않음');
  assert.deepEqual(pick(ACP_SHAPES.grouped), {});
  assert.deepEqual(pick(ACP_SHAPES.none), {});
  // plan 을 앞에 두는 것은 에이전트가 보낸 설명이 읽기 전용·수정 없음이라고 할 때만(이름·플랫폼이 아니라)
  const planned = (description) => ({ modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan', ...(description ? { description } : {}) }] } });
  for (const d of ['Read-only planning', 'readonly', 'Plans without making changes', "Researches but doesn't edit files", 'No edits, plan only']) assert.deepEqual(pick(planned(d)), { mode: 'plan' }, d);
  for (const d of ['', 'Writes a plan file and waits for approval', 'Plan in Markdown']) assert.deepEqual(pick(planned(d)), { mode: 'default' }, d || '(설명 없음)');
  // 계획 모드는 이름이 plan(plan mode·plan-only)일 때만, 설명이 읽기 전용을 부정하면 아님: "plan-and-act" 는 계획 모드가 아니에요
  const act = { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan-and-act', name: 'Plan and act', description: 'Not read-only: edits files directly' }, { id: 'plan', name: 'Plan' }] } };
  assert.deepEqual(pick(act), { mode: 'default' }, 'plan-and-act 를 읽기 전용 계획으로 보지 않음');
  const notRo = (description) => ({ modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan', description }] } });
  for (const d of ['Not read-only: edits files directly', 'Unlike read-only mode, it writes a plan file', "This isn't read-only"]) assert.deepEqual(pick(notRo(d)), { mode: 'default' }, d);
  assert.deepEqual(pick({ modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan_mode', name: 'Plan mode', description: 'Read-only' }] } }), { mode: 'plan_mode' });
  // 묻는 기본 모드라도 설명이 묻지 않고 실행한다고 하면 고르지 않음(RISKY 는 "for all" 이 없는 "without asking" 을 놓침)
  const silent = { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default', description: 'Edits files and runs commands without asking' }, { id: 'plan', name: 'Plan' }] } };
  assert.deepEqual(pick(silent), { mode: 'plan' }, '다음 차례(plan)로');
  assert.deepEqual(pick(silent, {}), { mode: 'plan' }, 'answerFirst 가 아니어도');
  const autoOk = { modes: { currentModeId: 'normal', availableModes: [{ id: 'normal', name: 'Normal', description: 'Auto-approves reads and edits' }] } };
  assert.deepEqual(pick(autoOk), {}, 'auto-approve 설명의 기본 모드는 고를 것이 없음(실행 거절)');
  // 설명이 읽기 전용이어도 승인을 건너뛰는 plan 은 고르지 않음
  const riskyPlan = { modes: { currentModeId: 'x', availableModes: [{ id: 'plan', name: 'Plan', description: 'Read-only, auto-approves all tools' }, { id: 'yolo', name: 'YOLO' }] } };
  assert.deepEqual(pick(riskyPlan), {});
  // chatFirst 는 그대로: chat 이 있으면 먼저
  assert.deepEqual(pick(ACP_SHAPES.goose, { chatFirst: true }), { mode: 'chat' });
  // safeRunPlan 도 같은 옵션을 넘겨요(Kiro Autopilot 은 지금처럼 끔)
  assert.deepEqual(safeRunPlan(acpSettings(ACP_SHAPES.antigravity), { answerFirst: true }), { config: { mode: 'default' }, unsafe: [] });
  assert.deepEqual(safeRunPlan(acpSettings({ configOptions: ACP_SHAPES.kiro.late }), { answerFirst: true }), { config: { mode: 'plan', autopilot: 'off' }, unsafe: [] });
});

test('기억한 목록: 플랫폼별 마지막 목록을 파일에 두고, 지금 값은 빼고 돌려주며 빈 목록도 "주지 않음"으로 기억', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-cat-'));
  try {
    const file = join(dir, 'acp-settings.json');
    const cat = createAcpCatalog({ file, now: () => 5 });
    assert.equal(cat.get('kiro').state, 'none');
    cat.take('kiro', acpSettings(ACP_SHAPES.antigravity));
    cat.take('goose', []);
    cat.take('claude', acpSettings(ACP_SHAPES.antigravity)); // ACP 가 아닌 것은 넣지 않음
    const again = createAcpCatalog({ file });
    assert.equal(again.get('kiro').state, 'saved');
    assert.equal(again.get('kiro').settings[0].current, undefined);
    assert.deepEqual(again.get('goose'), { settings: [], at: 5, state: 'saved' });
    assert.equal(again.get('claude').state, 'none');
    writeFileSync(file, '{ broken');
    assert.equal(createAcpCatalog({ file }).get('kiro').state, 'none');
    assert.deepEqual(cleanSettings([{ id: 'x', via: 'evil', options: [{ value: 'a' }] }]), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('실제 주고받기(configOptions): 보내기 전에 모드·모델·생각 수준을 set_config_option 으로, 응답의 새 목록을 받아 기억', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-log-'));
  const file = join(dir, 'log');
  const seen = [];
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'antigravity', FAKE_ACP_LOG: file }), onSettings: (agent, list) => seen.push([agent, list]) });
  try {
    const r = await pool.run({ agent: 'antigravity', cwd: CWD, prompt: '안녕', scope: 'a1', model: 'small', config: { mode: 'plan', thought_level: 'medium' } });
    const sets = logOf(file).filter((m) => m.method.startsWith('session/set'));
    assert.deepEqual(sets.map((m) => [m.method, m.params.configId, m.params.value]), [['session/set_config_option', 'mode', 'plan'], ['session/set_config_option', 'model', 'small']],
      'thought_level 은 모델을 바꾼 응답에서 medium 이 사라져 쓰지 않음(응답의 새 목록을 따름)');
    assert.ok(sets.every((m) => typeof m.params.sessionId === 'string'));
    assert.ok(!logOf(file).some((m) => /^_/.test(m.method)), '플랫폼 전용 확장 요청을 쓰지 않음');
    assert.equal(r.settings.find((s) => s.id === 'mode').current, 'plan');
    assert.deepEqual(r.settings.find((s) => s.id === 'thought_level').options.map((o) => o.value), ['low']);
    assert.equal(seen.at(-1)[0], 'antigravity');
    assert.equal(pool.settings('a1').find((s) => s.id === 'model').current, 'small');
    // 열린 세션에 바로 쓰기(화면에서 고른 즉시)
    await pool.apply('a1', { model: 'gemini-3.8-flash', config: {} });
    assert.equal(pool.settings('a1').find((s) => s.id === 'model').current, 'gemini-3.8-flash');
    assert.equal(pool.settings('없는 범위'), null);
  } finally { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }
});

test('실제 주고받기(Kiro 모양): 모델이 응답 뒤 config_option_update 로 와도 기다렸다가 바꿈', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-log-'));
  const file = join(dir, 'log');
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'kiro', FAKE_ACP_LOG: file }) });
  try {
    const r = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '안녕', scope: 'k1', model: 'claude-haiku-4.5', config: { autopilot: 'off' } });
    const sets = logOf(file).filter((m) => m.method === 'session/set_config_option').map((m) => [m.params.configId, m.params.value]);
    assert.deepEqual(sets, [['model', 'claude-haiku-4.5'], ['autopilot', 'off']]);
    assert.deepEqual(r.settings.map((s) => s.id), ['mode', 'model', 'autopilot']);
  } finally { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }
});

test('실제 주고받기(대신 쓰는 경로): configOptions 가 없으면 modes 는 set_mode, 옛 models 는 set_model, 아무것도 없으면 요청 없음', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-log-'));
  try {
    const file = join(dir, 'gemini');
    const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'gemini', FAKE_ACP_LOG: file }) });
    const r = await pool.run({ agent: 'gemini', cwd: CWD, prompt: '안녕', scope: 'g1', model: 'gemini-2.5-pro', config: { mode: 'autoEdit' } });
    pool.closeAll();
    assert.deepEqual(logOf(file).filter((m) => m.method.startsWith('session/set')).map((m) => [m.method, m.params.modeId || m.params.modelId]), [['session/set_mode', 'autoEdit'], ['session/set_model', 'gemini-2.5-pro']]);
    assert.equal(r.settings.find((s) => s.id === 'mode').current, 'autoEdit');
    const none = join(dir, 'none');
    const pool2 = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'none', FAKE_ACP_LOG: none }) });
    const r2 = await pool2.run({ agent: 'goose', cwd: CWD, prompt: '안녕', scope: 'n1', model: 'x', config: { mode: 'y' } });
    pool2.closeAll();
    assert.deepEqual(r2.settings, []);
    assert.ok(!logOf(none).some((m) => m.method.startsWith('session/set')));
    // 승인을 건너뛰게 하는 값(Hermes 의 Don't Ask)은 쓰는 때 다시 보고, 사람이 확인한 기록이 없으면 쓰지 않고 알림
    const bad = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'hermes' }) });
    const r3 = await bad.run({ agent: 'hermes', cwd: CWD, prompt: '안녕', scope: 'h1', model: 'm2', config: { edit_approval_policy: 'session' } });
    bad.closeAll();
    assert.equal(r3.settings.find((s) => s.id === 'edit_approval_policy').current, 'ask');
    assert.equal(r3.settings.find((s) => s.id === 'model').current, 'm2');
    assert.ok(r3.parts.some((p) => p.kind === 'notice' && /확인하지 않은 위험한 설정\(편집 승인\)/.test(p.text)));
    const ok = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'hermes' }), allowRisky: (agent, id, v) => agent === 'hermes' && id === 'edit_approval_policy' && v === 'session' });
    const r4 = await ok.run({ agent: 'hermes', cwd: CWD, prompt: '안녕', scope: 'h2', config: { edit_approval_policy: 'session' } });
    ok.closeAll();
    assert.equal(r4.settings.find((s) => s.id === 'edit_approval_policy').current, 'session', '확인 기록이 있으면 씀');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('실제 주고받기(승인 방식): 편집 자동 수락은 폴더 안 수정을 묻지 않고, 명령·비밀 파일은 승인 카드로', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn() });
  try {
    const asked = [];
    const ask = async (q) => { asked.push(q.kind); return 'deny'; };
    const a = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '수정 승인', scope: 'p1', approval: 'acceptEdits', askApproval: ask });
    assert.match(a.text, /수정 답: yes/);
    assert.deepEqual(asked, []);
    const b = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '비밀 승인', scope: 'p1', approval: 'bypassPermissions', askApproval: ask, sessionId: a.sessionId });
    assert.match(b.text, /수정 답: no/);
    assert.deepEqual(asked, ['file'], '.env 수정은 모든 권한 건너뛰기여도 물음');
    const c = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '승인 받고 해 줘', scope: 'p1', approval: 'acceptEdits', askApproval: ask, sessionId: a.sessionId });
    assert.match(c.text, /거절해서 실행하지 않았어요/);
    assert.deepEqual(asked, ['file', 'command']);
    const d = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '승인 받고 해 줘', scope: 'p1', approval: 'bypassPermissions', askApproval: ask, sessionId: a.sessionId });
    assert.doesNotMatch(d.text, /거절/);
    assert.equal(asked.length, 2);
  } finally { pool.closeAll(); }
});

test('일회용 실행(요약·심판): 빈 폴더에서 권한은 모두 거절, 지침은 첫 말 앞에, 끝나면 session/close 후 프로세스를 닫음', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-once-'));
  const file = join(dir, 'log');
  const empty = join(dir, 'empty');
  mkdirSync(empty);
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_LOG: file }) });
  try {
    let asked = 0;
    const r = await pool.run({ agent: 'kiro', cwd: empty, prompt: '승인 받고 해 줘', once: true, approval: 'deny', system: '도구를 쓰지 마세요.', askApproval: async () => { asked++; return 'once'; } });
    assert.equal(asked, 0);
    assert.match(r.text, /거절해서 실행하지 않았어요\(no\)/);
    const log = logOf(file);
    assert.match(log.find((m) => m.method === 'session/prompt').params.prompt[0].text, /^도구를 쓰지 마세요\.\n\n---\n\n/);
    assert.ok(log.some((m) => m.method === 'session/close'));
    assert.equal(pool.map.size, 0, '프로세스를 남기지 않음');
  } finally { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }
});

test('보내기 전 목록 받기(prepare): 세션을 열고 고른 값을 쓴 뒤 같은 세션을 다음 보내기가 이어 씀', async () => {
  let spawned = 0;
  const pool = new AcpPool({ spawnAgent: (...a) => { spawned++; return fakeSpawn({ FAKE_ACP_SHAPE: 'opencode2' })(...a); } });
  try {
    const p = await pool.prepare({ agent: 'opencode2', cwd: CWD, scope: 'o1', config: { mode: 'plan' } });
    assert.equal(p.settings.find((s) => s.id === 'mode').current, 'plan');
    const r = await pool.run({ agent: 'opencode2', cwd: CWD, prompt: '안녕', scope: 'o1' });
    assert.equal(r.sessionId, p.sessionId);
    assert.equal(spawned, 1);
  } finally { pool.closeAll(); }
});

test('조종 줄 한 줄: 첫 조각 전에는 반짝 글씨로 "준비하는 중"(단계가 있으면 그 단계), 조각이 생기면 정지 글', () => {
  assert.deepEqual(liveLine({ label: '처리하는 중' }, true), { text: '준비하는 중', shimmer: true });
  assert.deepEqual(liveLine({ label: '처리하는 중', progress: '파일을 읽고 있어요' }, true), { text: '파일을 읽는 중', shimmer: true });
  assert.deepEqual(liveLine({ label: '처리하는 중' }, false), { text: '처리하는 중', shimmer: false });
});

test('서버의 채널 AI 검사는 앱의 ACP 플랫폼 id 를 모두 받음(id 형식으로 검사, parityPlatforms.test.mjs 에 모든 플랫폼)', () => {
  const server = readFileSync(new URL('../../server/src/server.js', import.meta.url), 'utf8');
  const re = new RegExp(server.match(/export const AI_ID = \/(.+)\/;/)[1]);
  for (const id of ACP_PLATFORM_IDS) assert.ok(re.test(id), id);
});

test('남의 글을 다루는 실행(safe): 고른 모드를 넘기지 않고 계획 모드로 맞춤', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-safe-'));
  const file = join(dir, 'log');
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'gemini', FAKE_ACP_LOG: file }) });
  try {
    await pool.run({ agent: 'gemini', cwd: dir, prompt: '요약', once: true, safe: true, approval: 'deny', model: 'gemini-2.5-pro', config: { mode: 'yolo' } });
    const sets = logOf(file).filter((m) => m.method.startsWith('session/set')).map((m) => [m.method, m.params.modeId || m.params.modelId]);
    assert.deepEqual(sets, [['session/set_model', 'gemini-2.5-pro']], 'yolo 는 쓰지 않고, 이미 기본(default) 모드라 바꾸지 않음');
  } finally { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }
});

test('고른 즉시 쓰는 사이에 보내도 "일하는 중"으로 실패하지 않고 그 쓰기를 기다림', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'antigravity', FAKE_ACP_STEP_MS: '5' }) });
  try {
    const first = await pool.run({ agent: 'antigravity', cwd: CWD, prompt: '하나', scope: 'q1' });
    const writing = pool.apply('q1', { model: 'gemini-3.8-flash', config: { mode: 'plan' } });
    const r = await pool.run({ agent: 'antigravity', cwd: CWD, prompt: '둘', scope: 'q1', sessionId: first.sessionId, model: 'gemini-3.8-flash', config: { mode: 'plan' } });
    await writing;
    assert.equal(r.settings.find((s) => s.id === 'mode').current, 'plan');
  } finally { pool.closeAll(); }
});

test('방금 연 세션: 전에 받은 목록에 없는 설정은 기다리지 않음(일회용 실행이 3초씩 늦지 않게)', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'opencode2' }), knownIds: () => new Set(['model', 'mode']) });
  try {
    const t = Date.now();
    await pool.prepare({ agent: 'opencode2', cwd: CWD, scope: 'w1', config: { 없는설정: 'x' } });
    assert.ok(Date.now() - t < 2000, `${Date.now() - t}ms`);
  } finally { pool.closeAll(); }
});

test('지침: 부른 쪽이 그 세션에 보내지 않았다고 하면 이어 쓰는 세션에도 붙이고, 보냈으면 붙이지 않음', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-sys-'));
  const file = join(dir, 'log');
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_LOG: file }) });
  try {
    const a = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '이어서', scope: 's1', sessionId: 'old-9', system: '채널 지침', systemSent: false });
    assert.equal(a.systemSent, true);
    const b = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '또', scope: 's1', sessionId: 'old-9', system: '채널 지침', systemSent: true });
    assert.equal(b.systemSent, true);
    const prompts = logOf(file).filter((m) => m.method === 'session/prompt').map((m) => m.params.prompt[0].text);
    assert.match(prompts[0], /^채널 지침\n\n---\n\n이어서/);
    assert.equal(prompts[1], '또');
  } finally { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }
});

test('에이전트가 바꾼 모드: 사람이 모드 바꾸기를 허용했으면 끝난 뒤의 모드를 돌려줘 저장하게 하고, 거절했으면 돌려주지 않음', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'opencode2' }) });
  try {
    const shape = ACP_SHAPES.opencode2; // 가짜 에이전트는 mode 를 'vibe' 로 바꿈(목록에 없어도 지금 값으로 알림)
    const no = await pool.run({ agent: 'opencode2', cwd: CWD, prompt: '모드 바꾸기', scope: 'm1', askApproval: async () => 'deny' });
    assert.match(no.text, /모드 답: no/);
    assert.equal(no.modes, undefined);
    const yes = await pool.run({ agent: 'opencode2', cwd: CWD, prompt: '모드 바꾸기', scope: 'm1', sessionId: no.sessionId, askApproval: async () => 'once' });
    assert.match(yes.text, /모드 답: yes/);
    assert.deepEqual(yes.modes, { mode: 'vibe' });
    assert.ok(shape);
  } finally { pool.closeAll(); }
});

test('IPC 지킴: 대화의 에이전트와 다른 AI 의 설정은 받지 않고, 위험 설정은 메인 프로세스 확인 창을 거치며, 없앤 "남의 글 다루기" 키는 받지도 읽지도 않음', async () => {
  const { aiOptionScope, cleanPrefs, loweredSecurity, withoutRetiredPrefs } = await import('../electron/ipcGuard.mjs');
  const soloStore = { get: (k) => (k === 'solo:kiro:new-1' ? { ai: 'kiro', cwd: '/w' } : null) };
  assert.deepEqual(aiOptionScope('kiro', { key: 'solo:kiro:new-1' }, soloStore, new Set()), { key: 'solo:kiro:new-1' });
  assert.throws(() => aiOptionScope('gemini', { key: 'solo:kiro:new-1' }, soloStore, new Set()), /맞지 않는/);
  // 3a-2: 흐름 작업이 작업 공간으로 옮겨 가 스위치를 없앴어요. 화면·폰이 보내도 저장하지 않고, 옛 설정 파일에 남은 키는 읽고 버려요.
  const OLD = 'acpOthersRuns';
  assert.equal(Object.hasOwn(cleanPrefs({ [OLD]: true, dnd: true }), OLD), false);
  assert.equal(loweredSecurity({}, { [OLD]: true }).length, 0);
  assert.deepEqual(withoutRetiredPrefs({ [OLD]: true, dnd: false }), { dnd: false });
  assert.equal(withoutRetiredPrefs({ dnd: false }).dnd, false);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const risky = riskyConfig\(raw, patch\.config, \{\}\)\.filter\(\(r\) => !confirmed\.has\(`\$\{r\.id\}=\$\{r\.value\}`\)\);\n\s*if \(risky\.length\) \{[\s\S]{0,600}confirmBox\(/);
  // 확인 창은 범위·내용마다 따로(다른 요청이 떠 있는 창의 답을 빌려 쓰지 않음), 확인한 값은 기록해 실행부가 쓰는 때 다시 봄
  assert.match(main, /const askKey = JSON\.stringify\(\[ai, scope \|\| null, risky\.map/);
  assert.doesNotMatch(main, /riskyAsk\[ai\] \|\|=/);
  assert.match(main, /allowRisky: \(agent, id, value\) => \(store\.get\('acpRiskyOk'\)\?\.\[agent\] \|\| \[\]\)\.includes\(`\$\{id\}=\$\{value\}`\)/);
  // 채널 범위(room:번호 = 작업 공간 세션)는 작업 공간 플랫폼과 대조(4단계, 봇 플랫폼과 따로)
  assert.match(main, /const wsAi = orchestrator\.workspaceAi\(scope\.roomId\);[^\n]*\n  if \(wsAi && wsAi !== ai\) throw localError\(t\('main\.app\.settingNotForWorkArea', \{ where: thisRoom\(roomStates\.get\(scope\.roomId\), '의', t\), kind: roomKind\(roomStates\.get\(scope\.roomId\)\) \}\)\);/);
  assert.equal((main.match(/acpScopeOk\(ai, scope\);/g) || []).length, 2);
  assert.match(main, /if \(!answer\.ok\) throw Object\.assign\(localError\(t\('main\.app\.settingWasntChanged'\)\), \{ code: 'cancelled' \}\);/);
});

test('남의 글을 다루는 실행의 안전 계획: 모든 설정의 지금 값을 다시 보고, 확정하지 못하면 거절', async () => {
  const { safeRunPlan, unsafeLeft } = await import('../electron/ai/acpOptions.mjs');
  // Kiro: category 가 없는 Autopilot=on 도 위험으로 보고 Supervised(off)로
  const kiro = acpSettings({ configOptions: ACP_SHAPES.kiro.late });
  assert.deepEqual(safeRunPlan(kiro), { config: { mode: 'plan', autopilot: 'off' }, unsafe: [] });
  // goose: modes 의 auto 가 지금 값이어도 chat(도구 없음)으로
  assert.deepEqual(safeRunPlan(acpSettings(ACP_SHAPES.goose)), { config: { mode: 'chat' }, unsafe: [] });
  // 안전한 값이 없으면 unsafe
  assert.deepEqual(safeRunPlan(acpSettings(ACP_SHAPES.unsafe)).unsafe, ['Mode']);
  assert.deepEqual(unsafeLeft(kiro, { mode: 'plan' }), ['Mode', 'Autopilot'], '맞추기 전');
  assert.deepEqual(safeRunPlan([]), { config: {}, unsafe: [] });
});

test('실제 주고받기(safe): Kiro 모양은 계획 모드·Autopilot off 로 맞춘 뒤 보내고, goose 는 chat 으로, 안전하게 못 맞추면 보내지 않음', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-safe2-'));
  try {
    const file = join(dir, 'kiro');
    // 전에 받은 목록(mode·model·autopilot)이 다 올 때까지 기다린 뒤 계획(응답 뒤 갱신 알림이 앞서 쓴 값을 덮지 않게)
    const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'kiro', FAKE_ACP_LOG: file }), knownIds: () => new Set(['mode', 'model', 'autopilot']) });
    const r = await pool.run({ agent: 'kiro', cwd: dir, prompt: '요약', once: true, safe: true, approval: 'deny' });
    assert.deepEqual([r.settings.find((x) => x.id === 'mode').current, r.settings.find((x) => x.id === 'autopilot').current], ['plan', 'off']);
    pool.closeAll();
    assert.deepEqual(logOf(file).filter((m) => m.method === 'session/set_config_option').map((m) => [m.params.configId, m.params.value]), [['mode', 'plan'], ['autopilot', 'off']]);
    assert.ok(r.text);
    const gfile = join(dir, 'goose');
    const gp = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'goose', FAKE_ACP_LOG: gfile }) });
    await gp.run({ agent: 'goose', cwd: dir, prompt: '요약', once: true, safe: true, approval: 'deny' });
    gp.closeAll();
    assert.deepEqual(logOf(gfile).filter((m) => m.method === 'session/set_mode').map((m) => m.params.modeId), ['chat']);
    const ufile = join(dir, 'unsafe');
    const up = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'unsafe', FAKE_ACP_LOG: ufile }) });
    await assert.rejects(up.run({ agent: 'kiro', cwd: dir, prompt: '요약', once: true, safe: true, approval: 'deny' }), /묻지 않고 실행하지 않는 설정으로 바꾸지 못해 이 일을 하지 않았어요\(모드\)/);
    up.closeAll();
    assert.ok(!logOf(ufile).some((m) => m.method === 'session/prompt'), '보내지 않음');
    assert.equal(up.map.size, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('흐름 작업 전용 승인 방식은 없어요(3a-2): 모르는 정책 이름은 묻기(null)로, 고른 방식만 저절로 답해요', () => {
  const opts = [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }];
  const OLD = 'askGuarded';
  // 예전 정책 이름을 넘겨도 특별 취급 없이 매번 묻기와 같아요(사람에게 물음)
  for (const call of [{ kind: 'read', locations: [{ path: '/w/proj/a.js' }] }, { kind: 'read', locations: [{ path: '/etc/hosts' }] }, { kind: 'execute', rawInput: { command: 'ls' } }]) {
    assert.equal(acpAutoAnswer(OLD, call, opts, { cwd: '/w/proj' }), null, JSON.stringify(call));
    assert.equal(acpAutoAnswer('', call, opts, { cwd: '/w/proj' }), null);
  }
  // 모든 권한 건너뛰기여도 비밀 파일은 물어요(어느 방식이든)
  assert.equal(acpAutoAnswer('bypassPermissions', { kind: 'read', rawInput: { absolute_path: '/w/proj/.env' } }, opts, { cwd: '/w/proj' }), null);
  assert.deepEqual(acpAutoAnswer('bypassPermissions', { kind: 'execute', rawInput: { command: 'npm test' } }, opts, { cwd: '/w/proj' }), { optionId: 'y' });
});

test('[매번 묻기로 실행](calmRunPlan): 묻지 않게 하는 설정만 묻는 값으로 바꾸고(읽기 전용·계획으로 낮추지 않음), 바꿀 값이 없으면 unsafe', () => {
  const kiro = [{ id: 'mode', name: 'Mode', category: 'mode', current: 'vibe', options: [{ value: 'vibe', name: 'Vibe' }, { value: 'plan', name: 'Plan' }] }, { id: 'autopilot', name: 'Autopilot', category: '', current: 'on', options: [{ value: 'on', name: 'Autopilot' }, { value: 'off', name: 'Off' }] }];
  assert.deepEqual(calmRunPlan(kiro), { config: { autopilot: 'off' }, unsafe: [] });
  const gemini = [{ id: 'mode', name: 'Mode', category: 'mode', current: 'yolo', options: [{ value: 'default', name: 'Default' }, { value: 'autoEdit', name: 'Auto edit' }, { value: 'yolo', name: 'YOLO', description: 'Auto-approves all tools' }, { value: 'plan', name: 'Plan' }] }];
  assert.deepEqual(calmRunPlan(gemini), { config: { mode: 'default' }, unsafe: [] });
  assert.deepEqual(calmRunPlan([{ id: 'mode', name: 'Mode', category: 'mode', current: 'yolo', options: [{ value: 'yolo', name: 'YOLO' }] }]), { config: {}, unsafe: ['Mode'] });
  assert.deepEqual(calmRunPlan([{ id: 'mode', name: 'Mode', current: 'default', options: [{ value: 'default' }, { value: 'yolo' }] }]), { config: {}, unsafe: [] }, '이미 묻는 값이면 그대로');
  // 묻는 값(기본·묻기·끔 계열)이 없으면 아무 값이나(autoEdit 등) 고르지 않고 맞출 수 없는 설정으로 둬요(3a-2 검토)
  assert.deepEqual(calmRunPlan([{ id: 'mode', name: 'Mode', current: 'yolo', options: [{ value: 'yolo', name: 'YOLO' }, { value: 'autoEdit', name: 'Auto Edit' }, { value: 'plan', name: 'Plan' }] }]), { config: {}, unsafe: ['Mode'] });
  // turbo(터미널 명령을 묻지 않고 바로 실행)도 묻지 않게 하는 값으로 봐요
  assert.deepEqual(calmRunPlan([{ id: 'exec', name: 'Terminal auto execution', current: 'turbo', options: [{ value: 'off', name: 'Off' }, { value: 'turbo', name: 'Turbo' }] }]), { config: { exec: 'off' }, unsafe: [] });
  assert.deepEqual(calmRunPlan([{ id: 'exec', name: 'Terminal auto execution', current: 'turbo', options: [{ value: 'auto', name: 'Auto' }, { value: 'turbo', name: 'Turbo' }] }]), { config: {}, unsafe: ['Terminal auto execution'] });
});

// ── 2b: 안전 모드(남의 글을 다루는 일회용 실행)는 늘 safe(safeRunPlan) + 정책 deny·readOnly 이고, 안전 실행은 일회용 safe 실행에서만 받아요.
test('2b 안전 모드: deny 는 어떤 도구 요청도 거절하고, readOnly 는 폴더 안 읽기만(비밀 파일·폴더 밖은 거절)', () => {
  const opts = [{ optionId: 'a', kind: 'allow_once' }, { optionId: 'r', kind: 'reject_once' }];
  for (const call of [{ kind: 'read', locations: [{ path: '/w/src/a.js' }] }, { kind: 'execute', rawInput: { command: 'cat ~/.ssh/id_rsa' } }, { kind: 'edit', locations: [{ path: '/w/a.js' }] }, { kind: 'fetch', rawInput: { url: 'https://x' } }]) {
    assert.deepEqual(acpAutoAnswer('deny', call, opts, { cwd: '/w' }), { optionId: 'r' }, JSON.stringify(call));
  }
  assert.deepEqual(acpAutoAnswer('readOnly', { kind: 'read', locations: [{ path: '/w/src/a.js' }] }, opts, { cwd: '/w' }), { optionId: 'a' });
  assert.deepEqual(acpAutoAnswer('readOnly', { kind: 'read', locations: [{ path: '/w/.env' }] }, opts, { cwd: '/w' }), { optionId: 'r' });
  assert.deepEqual(acpAutoAnswer('readOnly', { kind: 'read', locations: [{ path: '/Users/me/.ssh/id_rsa' }] }, opts, { cwd: '/w' }), { optionId: 'r' });
  assert.deepEqual(acpAutoAnswer('readOnly', { kind: 'execute', rawInput: { command: 'ls' } }, opts, { cwd: '/w' }), { optionId: 'r' });
  // safeRunPlan: 승인을 건너뛰는 설정은 끄고, 안전한 모드가 없으면 실행하지 않음(unsafe)
  const kiro = [{ id: 'mode', name: 'Mode', category: 'mode', current: 'vibe', options: [{ value: 'vibe', name: 'Vibe' }, { value: 'plan', name: 'Plan' }] }, { id: 'autopilot', name: 'Autopilot', category: '', current: 'on', options: [{ value: 'on', name: 'Autopilot' }, { value: 'off', name: 'Off' }] }];
  assert.deepEqual(safeRunPlan(kiro), { config: { mode: 'plan', autopilot: 'off' }, unsafe: [] });
  assert.deepEqual(safeRunPlan([{ id: 'mode', name: 'Mode', category: 'mode', current: 'yolo', options: [{ value: 'yolo', name: 'YOLO', description: 'Auto-approves all tools' }] }]).unsafe, ['Mode']);
});

test('2b 안전 실행 인자: 일회용 safe 실행에서만 받고, 실행부에 isolation 을 넘겨요', async () => {
  const { AcpPool } = await import('../electron/ai/acp.mjs');
  const seen = [];
  const pool = new AcpPool({ spawnAgent: async (agent, cwd, o) => { seen.push(o); throw Object.assign(new Error('멈춤'), { friendly: true }); } });
  await assert.rejects(pool.run({ agent: 'kiro', cwd: '/tmp', prompt: 'x', once: false, safe: true, isolation: { readDirs: [] } }), /일회용 안전 실행에서만/);
  await assert.rejects(pool.run({ agent: 'kiro', cwd: '/tmp', prompt: 'x', once: true, safe: false, isolation: { readDirs: [] } }), /일회용 안전 실행에서만/);
  await assert.rejects(pool.run({ agent: 'kiro', cwd: '/tmp', prompt: 'x', once: true, safe: true, approval: 'deny', isolation: { readDirs: ['/w'] } }), /멈춤/);
  assert.deepEqual(seen, [{ isolation: { readDirs: ['/w'] } }]);
  pool.closeAll();
});
