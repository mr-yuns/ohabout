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
import { withoutWaiting } from './support/heldTimers.mjs';
import { acpAutoAnswer, acpModels, acpSettings, acpWrites, calmRunPlan, cleanSettings, isModeSetting, isModelSetting, riskyChoice, safeRunPlan } from '../electron/ai/acpOptions.mjs';
import { createAcpCatalog } from '../electron/ai/acpCatalog.mjs';
import { ACP_MODES, acpAgentModes, modeLine, shownAiOptions, cleanAiOptions, fullAccessNeedsConfirm, fullAccessQuestion, rememberedAfterSave, modeLabel, normalizeAiOptions, optionsSummary, prefsWithAiOptions, scopedAiOptions, storedAiOptions } from '../electron/aiOptions.mjs';
import { ACP_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { sessionSlot, sessionSlots } from '../electron/aiSession.mjs';
import { liveLine } from '../src/lib/format.js';
import { nextMode } from '../src/lib/aiKeys.js';
import { ACP_SHAPES } from './fixtures/acp-shapes.mjs';
import { ACP_MODES_TABLE, modeShape } from './fixtures/acp-modes.mjs';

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
  // 한 번 허용 없이 늘 허용만 주면 저절로 보내지 않아요: 사람에게 묻고(카드가 그 사실을 말함), 묻지 않는 실행은 거절(MA5b-20)
  const wide = [{ optionId: 'a', kind: 'allow_always' }, { optionId: 'n', kind: 'reject_once' }];
  assert.equal(ans('bypassPermissions', run, wide), null);
  assert.equal(ans('acceptEdits', edit('/w/proj/src/a.js'), wide), null);
  assert.equal(ans('readAsk', { kind: 'read', locations: [{ path: '/w/proj/a.js' }] }, wide), null);
  assert.deepEqual(ans('readOnly', { kind: 'read', locations: [{ path: '/w/proj/a.js' }] }, wide), { optionId: 'n' });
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
  assert.match(fullAccessQuestion('antigravity').ask, /Antigravity 승인 방식을 ‘묻지 않기’로 바꿀까요[^]*파일 수정·삭제, 명령 실행, 브라우저 등 도구 사용을 모두 허용해요\.$/);
  assert.deepEqual(ACP_MODES.map((m) => m.label), ['매번 묻기', '파일 수정은 묻지 않기', '묻지 않기']);
  assert.equal(modeLabel('kiro', {}), '매번 묻기');
  assert.equal(modeLabel('kiro', { approval: 'bypassPermissions' }), '묻지 않기');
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
  // 묻는 기본 모드라도 설명이 묻지 않고 실행한다고 하면 고르지 않음(파일 고치기만 묻지 않는 것은 riskyChoice 가 위험으로 보지 않음)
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

test('기억한 목록: 이전 대화 목록을 주지 않는 에이전트도 함께 기억하고, 바뀔 때만 알리며, 주기 시작하면 지움', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-cat-'));
  try {
    const file = join(dir, 'acp-settings.json');
    const cat = createAcpCatalog({ file });
    assert.deepEqual([cat.takeList('goose', true), cat.noList()], [false, []], '모르는 동안에는 막지 않음');
    assert.deepEqual([cat.takeList('goose', false), cat.takeList('goose', false), cat.takeList('claude', false)], [true, false, false]);
    cat.take('goose', []); // 설정 목록은 나중에 와도 함께 적힘
    cat.take('kiro', acpSettings(ACP_SHAPES.antigravity));
    assert.equal(cat.takeList('kiro', false), true);
    assert.deepEqual(createAcpCatalog({ file }).noList().sort(), ['goose', 'kiro'], '앱을 다시 열어도 남음');
    assert.equal(cat.get('kiro').settings.length, createAcpCatalog({ file }).get('kiro').settings.length);
    assert.equal(cat.takeList('goose', true), true);
    assert.deepEqual(createAcpCatalog({ file }).noList(), ['kiro']);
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

test('묻는지 알 수 없는 값과 묻지 않는 값을 규칙의 다른 칸에 적음: 묻는 값으로 되돌리는 쪽(calmRunPlan)과 같은 기준', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'kiro' }) });
  try {
    await pool.run({ agent: 'kiro', cwd: CWD, prompt: '안녕', scope: 'k2' });
    const { a } = pool.map.get('k2');
    const mode = { id: 'mode', name: 'Mode', category: 'mode', current: 'ask', options: [{ value: 'smart', name: 'Smart', description: 'Runs commands in the workspace' }, { value: 'ask', name: 'Ask', description: 'Asks before each command' }, { value: 'yolo', name: 'YOLO', description: 'Auto-approves all tools' }] };
    const at = (current) => { a.settings = () => [{ ...mode, current }]; return (config) => { const { unclear, yolo } = a.skips(config); return [unclear, yolo]; }; };
    assert.deepEqual([at('ask')(), at('smart')(), at('yolo')()], [[false, false], [true, false], [true, true]], '지금 값');
    assert.deepEqual([at('ask')({ mode: 'smart' }), at('ask')({ mode: 'yolo' }), at('smart')({ mode: 'ask' })], [[true, false], [false, false], [false, false]], '고른 값. 위험한 값은 확인한 기록이 있어야');
    for (const current of ['ask', 'smart']) assert.equal(Object.keys(calmRunPlan([{ ...mode, current }], 'kiro').config).length > 0, at(current)()[0], current);
    // 규칙이 허락한 것보다 넓은 값은 쓰지 않아요
    at('ask'); a.rules = { approval: '', unclear: false, yolo: false };
    assert.deepEqual(await a.applyOptions({ config: { mode: 'smart' } }), []);
    a.rules = { approval: '', unclear: true, yolo: false };
    assert.deepEqual(await a.applyOptions({ config: { mode: 'yolo' } }), []);
  } finally { pool.closeAll(); }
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
    // 도는 중에 고른 값이 바뀌면 그 차례의 남은 요청부터 따름. 남의 글이 든 차례면 좁힌 것만
    const now = (approval, approvalNow, more = {}) => pool.run({ agent: 'kiro', cwd: CWD, prompt: '승인 받고 해 줘', scope: 'p1', approval, approvalNow, askApproval: ask, sessionId: a.sessionId, ...more });
    assert.match((await now('bypassPermissions', () => '')).text, /거절해서 실행하지 않았어요/);
    assert.doesNotMatch((await now('', () => 'bypassPermissions')).text, /거절/);
    assert.equal(asked.length, 3);
    assert.match((await now('', () => 'bypassPermissions', { foreign: 'members' })).text, /거절해서 실행하지 않았어요/);
    assert.equal(asked.length, 4);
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

test('조종 줄 한 줄: 첫 조각 전에는 "준비하는 중"(단계가 있으면 그 단계), 조각이 생기면 요청·단계의 글', () => {
  assert.deepEqual(liveLine({ label: '처리하는 중' }, true), { text: '준비하는 중', first: true });
  assert.deepEqual(liveLine({ label: '처리하는 중', progress: '파일을 읽고 있어요' }, true), { text: '파일을 읽는 중', first: true });
  assert.deepEqual(liveLine({ label: '처리하는 중' }, false), { text: '처리하는 중', first: false });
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

test('방금 연 세션: 전에 받은 목록에 없는 설정은 기다리지 않음(일회용 실행이 3초씩 늦지 않게)', async (t) => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'opencode2' }), knownIds: () => new Set(['model', 'mode']) });
  try {
    await withoutWaiting(t, 3000, () => pool.prepare({ agent: 'opencode2', cwd: CWD, scope: 'w1', config: { 없는설정: 'x' } }));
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
    const plans = [];
    await pool.run({ agent: 'opencode2', cwd: CWD, prompt: '모드 바꾸기 · 계획 글', scope: 'm1', sessionId: no.sessionId, askApproval: async (req) => { plans.push([req.refine, req.planText]); return 'deny'; } });
    assert.deepEqual(plans, [[true, '# 계획\n1. 고치기']], '답한 뒤에도 남길 계획 글(S2A-57)');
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
  assert.match(main, /const risky = riskyConfig\(raw, patch\.config, \{\}, ai\)\.filter\(\(r\) => !confirmed\.has\(`\$\{r\.id\}=\$\{r\.value\}`\)\);\n\s*if \(risky\.length\) \{[\s\S]{0,800}confirmBox\(/);
  // 확인 창은 범위·내용마다 따로(다른 요청이 떠 있는 창의 답을 빌려 쓰지 않음), 확인한 값은 기록해 실행부가 쓰는 때 다시 봄
  assert.match(main, /const askKey = JSON\.stringify\(\[ai, scope \|\| null, risky\.map/);
  assert.doesNotMatch(main, /riskyAsk\[ai\] \|\|=/);
  assert.match(main, /allowRisky: \(agent, id, value\) => \(store\.get\('acpRiskyOk'\)\?\.\[agent\] \|\| \[\]\)\.includes\(`\$\{id\}=\$\{value\}`\)/);
  // 채널 범위(room:번호 = 작업 공간 세션)는 작업 공간 플랫폼과 대조(4단계, 봇 플랫폼과 따로)
  assert.match(main, /const wsAi = orchestrator\.workspaceAi\(scope\.roomId\);[^\n]*\n  if \(wsAi && wsAi !== ai\) throw localError\(t\('main\.app\.settingNotForWorkArea', \{ where: thisRoom\(roomStates\.get\(scope\.roomId\), '의', t\), kind: roomKind\(roomStates\.get\(scope\.roomId\)\) \}\)\);/);
  assert.equal((main.match(/acpScopeOk\(ai, scope\);/g) || []).length, 3, 'Mac 의 읽기·저장과 폰의 읽기·저장(remoteScopeOptions)');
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

test('[묻고 실행](calmRunPlan): 묻지 않게 하는 설정만 묻는 값으로 바꾸고(읽기 전용·계획으로 낮추지 않음), 바꿀 값이 없으면 unsafe', () => {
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

test('안전한 자리의 값(검토 4): docs/ACP.md 의 모든 플랫폼에서 정한 값을 고름(에이전트가 설명을 보내든 아니든)', async () => {
  const { riskyChoice } = await import('../electron/ai/acpOptions.mjs');
  assert.deepEqual(Object.keys(ACP_MODES_TABLE).sort(), [...ACP_PLATFORM_IDS].sort());
  for (const [agent, row] of Object.entries(ACP_MODES_TABLE)) for (const bare of [false, true]) {
    const id = row.id || 'mode';
    const got = (opts) => safeRunPlan(acpSettings(modeShape(row, undefined, { bare })), { ...opts, agent }).config[id];
    assert.deepEqual([got({}), got({ answerFirst: true }), got({ chatFirst: true })], [row.safe, (bare && row.bare) || row.answer, row.chat], `${agent} ${bare}`);
    const calm = {};
    for (const [value] of row.mode) {
      const list = acpSettings(modeShape(row, value, { bare }));
      const plan = calmRunPlan(list, agent);
      if (riskyChoice(list[0], value, agent)) calm[value] = plan.config[id] || '';
      else assert.deepEqual(plan, { config: {}, unsafe: [] }, `${agent} ${value}: 그대로 둠`);
    }
    assert.deepEqual(calm, row.calm || {}, `${agent} ${bare}`);
  }
});

test('안전한 자리의 값(검토 4): 모르는 플랫폼은 묻는다고 분명히 말하는 값만 고르고, 없으면 보내지 않음', async () => {
  const { unsafeLeft, unclearChoice } = await import('../electron/ai/acpOptions.mjs');
  const list = (options, current, id = 'mode', category = 'mode') => acpSettings({ configOptions: [{ type: 'select', id, name: id, category, currentValue: current, options: options.map(([value, name, description]) => ({ value, name, description })) }] });
  const both = (options, current, id, category) => { const l = list(options, current, id, category); const k = l[0].id; return [calmRunPlan(l).config[k] || '', safeRunPlan(l).config[k] || '', safeRunPlan(l, { answerFirst: true }).config[k] || '']; };
  for (const [options, current, want] of [
    [[['default', 'Default', 'Never prompts for permission'], ['strict', 'Strict', 'Prompts for every command']], 'default', 'strict'],
    [[['default', 'Default', 'No approval required'], ['careful', 'Careful', 'Requires confirmation']], 'default', 'careful'],
    [[['yolo', 'YOLO', ''], ['manual', 'Manual', 'Do not ask before running commands']], 'yolo', ''],
    [[['yolo', 'YOLO', ''], ['approve', 'Approve', 'Approves every request automatically'], ['ask', 'Ask', 'Asks']], 'yolo', 'ask'],
    [[['yolo', 'YOLO', ''], ['approve', 'Approve', '']], 'yolo', ''],
    [[['bypass', 'Bypass', ''], ['approve', 'Approve', 'Approvals are skipped'], ['default', 'Default', 'Asks first']], 'bypass', 'default'],
    [[['full-access', 'Full', ''], ['none', 'None', 'No approvals'], ['on-request', 'On request', 'Asks']], 'full-access', 'on-request'],
    [[['full-access', 'Full', ''], ['none', 'None', '']], 'full-access', ''],
    [[['full-access', 'Full', ''], ['disabled', 'Disabled', 'Approval prompts disabled']], 'full-access', ''],
    // 묻지 않는다는 말을 우리가 모르는 말로 해도(이름은 기본) 고르지 않음
    [[['yolo', 'YOLO', ''], ['default', 'Default', 'Commands go straight through']], 'yolo', ''],
    ...['Everything is permitted', 'Zero prompts', 'Asks nothing', 'Asks once then runs everything', 'Permission prompts are auto-answered', 'Tool use is pre-approved', 'Stops asking after the first time'].map((said) => [[['yolo', 'YOLO', ''], ['default', 'Default', said]], 'yolo', '']),
    ...['Edits files without asking; asks before commands', 'Asks only when a command fails', 'Asks for approval once, then runs'].map((said) => [[['yolo', 'YOLO', ''], ['default', 'Default', said]], 'yolo', '']),
    [[['yolo', 'YOLO', ''], ['plan', 'Plan', 'Commands go straight through']], 'yolo', ''],
    [[['yolo', 'YOLO', ''], ['default', 'Default', 'The usual way of working']], 'yolo', 'default'],
  ]) assert.deepEqual(both(options, current), [want, want, want], JSON.stringify(options));
  assert.deepEqual(both([['yolo', 'YOLO', ''], ['viewer', 'Viewer', 'Read-only access']], 'yolo'), ['', 'viewer', 'viewer'], '[매번 묻기]는 일을 못 하는 읽기 전용으로 낮추지 않음');
  // 모드가 아닌 승인 설정: 지금 값이 묻는 값인지 거꾸로 봄. 승인과 상관없는 설정은 그대로
  assert.deepEqual(both([['never', 'Never', 'Never prompts'], ['on-failure', 'On failure', 'Asks only when a command fails'], ['untrusted', 'Untrusted', 'Asks for untrusted commands']], 'never', 'approval_policy', ''), ['untrusted', 'untrusted', 'untrusted']);
  assert.deepEqual(both([['on', 'On', 'Ask before tools'], ['off', 'Off', 'Run tools without approval']], 'off', 'approvals', ''), ['on', 'on', 'on']);
  const odd = list([['loose', 'Loose', '']], 'loose', 'approval_policy', '');
  assert.deepEqual([safeRunPlan(odd).unsafe, unsafeLeft(odd, {}), calmRunPlan(odd).unsafe], [['approval_policy'], ['approval_policy'], []], '뜻을 말하지 않는 값: 안전 실행은 보내지 않음');
  assert.deepEqual(safeRunPlan(list([['fast', 'Fast', 'Runs quickly']], 'fast', 'workflow_mode', '')), { config: {}, unsafe: [] });
  assert.deepEqual(both([['danger-full-access', 'Full access', ''], ['off', 'Off', 'Sandbox disabled'], ['workspace-write', 'Workspace', '']], 'danger-full-access', 'sandbox', ''), ['', '', '']);
  // 남의 글 차례(guardWide)·[매번 묻기]: 승인을 말하는데 묻는지 알 수 없는 모드는 위험으로 보고, 아무 말이 없는 모드(이름만 아는 agent)는 전처럼
  const unclear = (value, name, description, agent) => unclearChoice(list([[value, name, description]], value)[0], value, agent);
  assert.deepEqual([unclear('x', 'X', 'Commands go straight through'), unclear('agent', 'Agent', 'Full coding agent'), unclear('default', 'Default', 'Asks first'), unclear('accept', 'Accept edits', 'Auto-approves file edits'), unclear('build', 'Build', 'Executes tools based on configured permissions', 'opencode')], [true, false, false, false, false]);
});

test('안전한 자리의 값(검토 5): 묻거나 고치지 않는다는 말이 있어도 다른 마디가 실행한다고 하면 고르지 않음', async () => {
  const { askingChoice, riskyChoice, unclearChoice } = await import('../electron/ai/acpOptions.mjs');
  const one = (fn, [name, description]) => fn({ id: 'mode', name: 'Mode', category: 'mode', options: [{ value: name.toLowerCase(), name, description }] }, name.toLowerCase(), '');
  for (const row of [
    ['Go', 'Does not change your git config. Runs all commands.'], ['Worker', 'Never edit .env files. Everything else is executed right away.'], ['Builder', 'Makes no changes outside the workspace and runs commands freely'],
    ['Trusted', 'Requests permission a single time per session and then proceeds'], ['Agent', 'You approve the plan up front; afterwards every command runs'], ['Agent', 'Runs commands immediately and prompts you when it is finished'],
    ['Agent', 'Prompts the user for input if it gets stuck, executes everything else'], ['Agent', 'Does not edit files. Run commands freely.'], ['Agent', 'Confirms each command on your behalf'], ['Agent', 'Prompts you when it is finished'],
    ['Agent', 'The model decides whether approval is needed'], ['Default', 'Requires approval from the policy engine, not from you'], ['Plan', 'Creates a plan and carries it out end to end'],
  ]) assert.deepEqual([one(askingChoice, row), one(unclearChoice, row)], [false, true], row.join(' | '));
  for (const row of [
    ['Default', 'Asks before running commands'], ['Review', 'Shows each command and waits for your approval'], ['Manual', 'You confirm each tool call'], ['Strict', 'Ask before you edit files and run commands'], ['Plan', 'Read-only. No commands are executed'],
    ['Plan', 'Plan first, nothing runs. Asks you before leaving plan mode'], ['Agent', 'Asks you before it runs a command'], ['Agent', 'Requires approval. A command runs only after you approve it'], ['Plan Mode', 'Planning mode, no actual tool execution'], ['Plan', 'Read-only planning; no tool calls'],
  ]) assert.equal(one(askingChoice, row), true, row.join(' | '));
  // 쉼표로 나열한 말은 할 일을 같은 꼴로 늘어놓은 것만 앞의 '묻는다'에 이어진 것으로 봄(재검토 5-2·5-3 낮음 1)
  for (const d of [
    'Requires approval to make edits, run commands, or access the network',
    'Asks before it edits files, runs commands, or fetches URLs',
    'Asks you before editing files, running commands, or using the network',
    'Asks before editing files, running commands, or browsing the web',
    'Requires permission to edit files, execute commands, or use tools',
    'Requires your approval to write files, run shell commands, or access the internet',
    'Asks before it writes files, executes commands, or accesses the network',
    'Prompts before editing files, running commands, or using tools',
    'Asks whenever it edits files, runs commands, or fetches URLs',
    'Asks for approval before editing files, running commands, or calling tools',
    'Asks before the agent edits files, runs commands, or uses the network',
    'Needs approval to edit files, run commands, or use MCP tools',
    'Asks before edits, commands, and network access',
    'Read-only, asks before any edits',
    'No tools, asks before every change',
    'Requires approval for file edits, shell commands, or web access',
  ]) assert.deepEqual([one(askingChoice, ['Standard', d]), one(unclearChoice, ['Standard', d])], [true, false], d);
  // 묻는다는 말 뒤에 모르는 마디가 이어지면 묻는 값이 아님: 어떤 말로 실행한다고 할지 다 알 수 없음
  for (const d of [
    'Asks before deleting files, runs commands on its own, or stops when done',
    'Asks before file edits, runs commands without pausing, or fetches URLs',
    'Prompts before file edits, executes commands right away, or queues them',
    'Requires approval for pushes, runs local commands directly, or skips them',
    'Asks before pushing, runs shell commands by default, or uses the network',
    'Requires approval for deletes, runs commands silently, or logs them',
    'Asks before editing files, runs commands in the background, or schedules them',
    'Asks before network access, runs commands, or edits files',
    'Requires approval to push, runs tests, or commits',
    'Asks before publishing, executes shell commands, or edits code',
    'Prompts for secrets, runs commands, or edits files',
    'Asks for clarification, runs commands, or edits files as needed',
    'Asks for a goal, runs commands, or writes code to reach it',
    'Asks for your input, executes tools, or finishes the task',
    'Asks you for details, runs commands, or edits files on its own',
    'Asks questions, runs commands, or edits files',
    'Asks the user for missing information, executes commands, or proposes changes',
    'Prompts you for a task, runs it, or hands it off',
    'Asks for permission to push, commands run unattended, or are queued',
    'Requires approval outside the workspace, runs commands inside it, or edits files',
    'Asks before the first command, runs commands, or edits files',
    'Confirms before deleting, runs commands, or edits files',
    'Requires confirmation for destructive operations, runs commands, or edits files',
    'Asks for approval of risky actions, runs safe commands, or edits files',
    'Asks on failure, runs commands, or edits files',
    'Asks before leaving the sandbox, runs commands, or edits files',
    'Needs approval for network, runs commands in the sandbox, or edits files',
    'Asks before installing packages, run commands, or edit files freely',
    'Requires approval for sudo, run other tools, or browse',
    'Asks before deleting, running commands directly, or editing files at will',
    'Prompts before the first edit, run commands, or fetch pages',
    'Asks for your goal, run commands, or edit files to reach it',
    'Needs permission to push, running tests, or committing',
    'Asks before big refactors, performs edits, or launches commands',
    'Requires approval to deploy, launches builds, or starts servers',
    'Asks before publishing, uses tools, or edits files',
    'Asks before network access, invokes tools, or writes files',
    'Prompts for credentials, launches commands, or writes code',
    'Asks before leaving the project folder, applies edits, or runs scripts',
    'Asks you which branch to use, commits, or pushes',
    'Asks for a plan first, implements it, or hands it over',
    'Requires confirmation for payments, processes orders, or runs scripts',
    'Asks before spending money, runs commands, or edits files',
    'Confirms before exiting, runs commands, or edits files',
    'Asks on errors, retries commands, or skips them',
    'Asks before it starts, runs commands, or edits files',
    'Asks when it is unsure, runs commands, or edits files',
    'Asks before it finishes, runs commands, or edits files',
    'Asks when the agent is stuck, runs commands, or edits files',
    'Asks before the agent stops, runs commands, or edits files',
    'Asks before it commits, runs commands without asking, or edits files',
    'Asks for feedback, starts tools, or finishes',
    'Asks before it pushes, commands run directly, or are queued',
    'Requires approval outside the sandbox, run commands inside it, or edit files',
    'Asks before it leaves the sandbox, runs commands, or edits files',
    'Asks before it deletes files, runs safe commands, or edits files',
    'Asks before it installs packages, runs commands in the sandbox, or edits files',
    'Asks before publishing, not before running commands',
    'Asks before it edits files, runs commands, fetches URLs',
    'Prompts you to edit files, run commands, or use tools',
    'Asks for a goal to edit files, run commands, or use tools',
  ]) assert.deepEqual([one(askingChoice, ['Agent', d]), one(unclearChoice, ['Agent', d])], [false, true], d);
  for (const d of ['Asks before edits, run commands', 'Asks before edits, runs commands', 'Asks before edits, runs everything else, or stops when stuck', 'Asks before edits, runs other commands, or stops', 'Never edits .env, runs commands, or fetches URLs', 'Asks before edits, or runs commands', 'Asks before edits, run commands, or whatever. Runs tools.', 'Asks before edits, runs commands, fetches URLs', 'Edits files, runs commands, or asks before risky ones'])
    assert.deepEqual([one(askingChoice, ['Standard', d]), one(unclearChoice, ['Standard', d])], [false, true], d);
  assert.equal(one(riskyChoice, ['Accept', 'Auto-accept file edit operations']), false, '파일 고치기만 저절로');
  assert.equal(one(riskyChoice, ['Accept', 'Auto-accept file edit operations and commands']), true);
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

test('MA5b-23 승인 방식 칩: 에이전트의 자기 모드가 보통이 아니면 함께 보여요("매번 묻기"만 보이고 실제로는 묻지 않는 일이 없게)', () => {
  const view = (shape) => acpSettings(shape).map((s) => ({ ...s, options: s.options.map((o) => (riskyChoice(s, o.value) ? { ...o, risky: true } : o)) }));
  const modesOf = (ai, shape, config = {}) => acpAgentModes(view(shape), shownAiOptions(ai, { config }, [], view(shape)).config);
  // 보통 모드: 승인 방식만
  for (const ai of ['gemini', 'antigravity', 'hermes', 'opencode2']) assert.deepEqual(modesOf(ai, ACP_SHAPES[ai]), [], ai);
  // 고른 모드: 이름과, 묻지 않게 하는 값인지
  assert.deepEqual(modesOf('gemini', ACP_SHAPES.gemini, { mode: 'autoEdit' }), [{ name: 'Auto Edit', risky: false }]);
  assert.deepEqual(modesOf('gemini', ACP_SHAPES.gemini, { mode: 'yolo' }), [{ name: 'YOLO', risky: true }]);
  assert.deepEqual(modesOf('antigravity', ACP_SHAPES.antigravity, { mode: 'plan' }), [{ name: 'Plan', risky: false }]);
  assert.deepEqual(modesOf('hermes', ACP_SHAPES.hermes, { edit_approval_policy: 'workspace_session' }), [{ name: 'Accept Edits', risky: false }]);
  // 종류를 적지 않은 설정도 묻지 않게 하면 보임(Kiro Autopilot), 끄면 사라짐
  const kiro = { ...ACP_SHAPES.kiro, configOptions: ACP_SHAPES.kiro.late };
  assert.deepEqual(modesOf('kiro', kiro), [{ name: 'Autopilot', risky: true }]);
  assert.deepEqual(modesOf('kiro', kiro, { autopilot: 'off', mode: 'spec' }), [{ name: 'Spec', risky: false }]);
  assert.deepEqual(modesOf('kiro', kiro, { mode: 'spec' }).map((m) => m.name), ['Autopilot', 'Spec'], '묻지 않게 하는 것이 앞');
  // 'ask'가 답만 하는 모드인 곳(Cursor)은 보이고, 승인 설정의 ask 는 보통
  const ask = (id) => acpAgentModes([{ id, category: 'mode', current: 'ask', options: [{ value: 'ask', name: 'Ask' }] }], {});
  assert.equal(ask('mode').length, 1);
  assert.equal(ask('edit_approval_policy').length, 0);
  // 모델·모르는 값·목록 없음
  assert.deepEqual(acpAgentModes([{ id: 'model', category: 'model', current: 'x', options: [{ value: 'x', name: 'X', risky: true }] }]), []);
  assert.deepEqual(acpAgentModes([{ id: 'mode', category: 'mode', current: 'gone', options: [{ value: 'plan', name: 'Plan' }] }]), []);
  assert.deepEqual(acpAgentModes(null), []);
  assert.equal(modeLine('파일 수정은 묻지 않기', [{ name: 'Plan' }]), 'Plan · 파일 수정은 묻지 않기');
  assert.equal(modeLine('매번 묻기', [{ name: 'YOLO', risky: true }], true), 'YOLO', '묻지 않는 모드에 "매번 묻기"를 붙이지 않음');
  assert.equal(modeLine('매번 묻기', [], true), '매번 묻기');
  assert.equal(modeLine('묻지 않기', [{ name: '묻지 않기' }]), '묻지 않기', '같은 이름은 한 번');
  assert.equal(modeLine('매번 묻기'), '매번 묻기');
});
