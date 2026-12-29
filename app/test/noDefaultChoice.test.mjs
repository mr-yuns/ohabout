// "기본 설정·기본 모델·기본값" 없이 늘 실제로 쓰는 값이 골라져 보여요(2026-12-18 소유자 결정).
// - 고르지 않은 모델(ACP 는 설정도)은 맨 위 값으로 보이고 그 값으로 실행해요.
// - 고르지 않은 추론 강도·Codex 승인 방식·요약·답 길이는 예전처럼 보내지 않아 플랫폼이 정하고, 화면은 그 실제 값을 알 때만 보여 줘요(지어내지 않음).
// - 켜고 끄는 칸의 ''는 실제 상태 이름(보통·생각하며 답하기).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ACP_MODES, CLAUDE_MODES, CODEX_MODES, claudeRunOptions, codexModeNow, codexOwnMode, codexRunOptions, modeLabel, optionChoices, optionsParts, optionsSummary,
  pickerModels, runAiOptions, shownAiOptions, topAiOptions,
} from '../electron/aiOptions.mjs';
import { acpTopWanted } from '../electron/ai/acpOptions.mjs';
import { chatAccess, ownAccess } from '../electron/ai/codex.mjs';
import { claudeOptions, claudeUserEffort } from '../electron/ai/claude.mjs';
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
  assert.ok(CODEX_MODES.every((m) => m.value !== ''), 'Codex "내 Codex 설정 따르기" 줄 없음');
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

test('맨 위 값: 고르지 않은 모델만 보이는 목록의 첫째로 채우고, 추론 강도·승인 방식·요약·답 길이는 채우지 않는다', () => {
  assert.deepEqual(pickerModels('claude', CLAUDE).map((m) => m.id), ['opus', 'sonnet']);
  const claude = topAiOptions('claude', { model: '', effort: '', speed: '', thinking: '', permission: '' }, CLAUDE);
  assert.deepEqual(claude, { model: 'opus', effort: '', speed: '', thinking: '', permission: '' }, '"default" 줄이 아니라 보이는 첫 모델, 나머지는 그대로');
  const codex = topAiOptions('codex', { model: '', effort: '', summary: '', verbosity: '', approval: '', collab: '' }, CODEX);
  assert.deepEqual(codex, { model: 'gpt', effort: '', summary: '', verbosity: '', approval: '', collab: '' });
  assert.deepEqual(topAiOptions('codex', { model: 'gpt-mini', effort: 'low', summary: 'none', verbosity: 'high', approval: 'auto' }, CODEX),
    { model: 'gpt-mini', effort: 'low', summary: 'none', verbosity: 'high', approval: 'auto' }, '고른 값은 그대로');
  assert.deepEqual(topAiOptions('claude', { model: '', effort: '' }, []), { model: '', effort: '' }, '목록을 모르면 빈 값 그대로');
});

test('회귀: 고르지 않은 Claude 추론 강도는 보내지 않는다("low" 를 지어 보내지 않음, Claude Code 가 내 설정·모델 기본값으로 정함)', () => {
  const run = runAiOptions('claude', { model: '', effort: '', speed: '', thinking: '', permission: '' }, CLAUDE);
  assert.equal(run.model, 'opus');
  assert.equal(run.effort, '');
  assert.equal(Object.hasOwn(claudeRunOptions(run), 'effort'), false);
  const options = claudeOptions({ mode: 'chat', cwd: '/tmp', model: run.model, aiOptions: run, testIsolate: null });
  assert.equal(Object.hasOwn(options, 'effort'), false, 'SDK 옵션에 effort 없음');
  assert.equal(options.model, 'opus');
  assert.equal(claudeOptions({ mode: 'chat', cwd: '/tmp', model: 'opus', aiOptions: { effort: 'high' }, testIsolate: null }).effort, 'high', '고른 단계는 예전처럼 보냄');
});

test('회귀: 고르지 않은 Codex 승인 방식은 내 Codex 설정대로 실행(읽기 전용으로 덮지 않음), 요약·답 길이·강도도 보내지 않음', () => {
  const run = runAiOptions('codex', { model: '', effort: '', summary: '', verbosity: '', approval: '', collab: '' }, CODEX);
  assert.equal(run.approval, '');
  const own = ownAccess({ sandbox_mode: 'danger-full-access', approval_policy: 'on-request', approvals_reviewer: 'user' });
  assert.deepEqual(chatAccess(run.approval, own), own, '내 설정의 샌드박스·승인 방식을 그대로 넘김');
  assert.deepEqual(chatAccess(run.approval, {}), {}, '설정에 값이 없으면 넘기지 않음(app-server 가 폴더 신뢰에 따라 엶)');
  assert.deepEqual(codexRunOptions(run).config, {}, 'model_reasoning_effort·summary·verbosity 를 보내지 않음');
  assert.deepEqual(chatAccess('read-only', own), { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' }, '고른 프리셋은 예전처럼');
});

test('화면 값(shownAiOptions): 플랫폼이 실제 쓰는 값을 알 때만 보여 주고, 모르면 비워 둔다', () => {
  // Claude: SDK 목록에는 기본 단계가 없어 모름 → 강도 없음. ai:info 가 실제 단계(init effort·내 설정)를 defaultEffort 로 알려 주면 그 단계.
  assert.equal(shownAiOptions('claude', { model: '', effort: '' }, CLAUDE).effort, '');
  const known = CLAUDE.map((m) => (m.id === 'opus' ? { ...m, defaultEffort: 'high' } : m));
  assert.equal(shownAiOptions('claude', { model: '', effort: '' }, known).effort, 'high');
  assert.equal(shownAiOptions('claude', { model: '', effort: 'max' }, known).effort, 'max', '고른 단계가 먼저');
  assert.equal(shownAiOptions('claude', { model: '', effort: '' }, CLAUDE.map((m) => ({ ...m, defaultEffort: 'xhigh' }))).effort, '', '그 모델이 모르는 단계는 보이지 않음');
  // Codex: 그 모델의 기본 단계(ai:info 가 내 설정의 model_reasoning_effort 로 바꿔 알려 줌), 요약·답 길이는 내 설정에 있을 때만
  const codex = shownAiOptions('codex', { model: '', effort: '', summary: '', verbosity: '' }, CODEX, [], { summary: 'detailed', verbosity: '' });
  assert.deepEqual([codex.model, codex.effort, codex.summary, codex.verbosity], ['gpt', 'high', 'detailed', '']);
  assert.equal(shownAiOptions('codex', { model: 'gpt-mini' }, CODEX).effort, 'medium');
});

test('Codex 승인 방식: 고르지 않으면 내 설정이 실제로 여는 방식의 이름(codex-cli 0.177.4 thread/start 응답으로 확인)', () => {
  assert.deepEqual([
    {}, { sandbox_mode: 'read-only', approval_policy: 'never' }, { sandbox_mode: 'workspace-write' }, { sandbox_mode: 'workspace-write', approval_policy: 'untrusted' },
    { sandbox_mode: 'danger-full-access' }, { approval_policy: 'never' }, { default_permissions: 'mine' }, null,
  ].map(codexOwnMode), ['by-trust', 'read-only', 'auto', 'write-ask', 'full-access', 'full-access', 'profile', '']);
  assert.equal(codexModeNow({}, 'auto'), 'auto');
  assert.equal(codexModeNow({ approval: 'read-only' }, 'auto'), 'read-only', '고른 것이 먼저');
  assert.equal(codexModeNow({ collab: 'plan' }, 'auto'), 'plan');
  assert.equal(codexModeNow({}), '', '모르면 체크 없음(읽기 전용으로 꾸미지 않음)');
  assert.equal(modeLabel('codex', {}, 'by-trust'), t('main.aiOptions.codexOwn.byTrust'));
  assert.equal(modeLabel('codex', {}, 'full-access'), t('main.aiOptions.codexMode.fullAccess.label'));
  for (const own of ['by-trust', 'write-ask', 'profile', '']) assert.doesNotMatch(modeLabel('codex', {}, own), DEFAULT_WORDS);
});

test('Claude 추론 강도: 실행 전에는 내 Claude 설정의 modelSettings[모델].effortLevel, 없으면 effortLevel', () => {
  const dir = mkdtempSync(join(tmpdir(), 'claude-settings-'));
  try {
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ effortLevel: 'medium', modelSettings: { opus: { effortLevel: 'xhigh' } } }));
    assert.equal(claudeUserEffort('opus', file), 'xhigh');
    assert.equal(claudeUserEffort('sonnet', file), 'medium');
    writeFileSync(file, JSON.stringify({ effortLevel: 'nope' }));
    assert.equal(claudeUserEffort('opus', file), '', '모르는 값은 버림');
    assert.equal(claudeUserEffort('opus', join(dir, 'none.json')), '', '파일이 없으면 모름');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('칩·요약 글: "기본 모델" 대신 맨 위 모델 이름, 강도는 아는 단계만', () => {
  const p = optionsParts('codex', { model: '', effort: '' }, CODEX);
  assert.equal(p.model, 'gpt-5.5');
  assert.equal(p.effort, t('main.aiOptions.effort.high'));
  assert.deepEqual(optionsParts('claude', {}, CLAUDE), { model: 'Opus 5.5', effort: '', extras: [] }, '모르는 강도는 보이지 않음("low" 아님)');
  assert.doesNotMatch(optionsSummary('claude', {}, CLAUDE), DEFAULT_WORDS);
  assert.equal(optionsParts('claude', {}, []).model, '', '목록을 모르면 이름을 비움("기본 모델" 아님)');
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
