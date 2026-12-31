// "기본 설정·기본 모델·기본값" 없이 늘 실제로 쓰는 값이 골라져 보여요(2026-12-18 소유자 결정).
// - 고르지 않은 모델(ACP 는 설정도)은 맨 위 값으로 보이고 그 값으로 실행해요.
// - 고르지 않은 추론 강도는 보통, Codex 답 길이는 짧게, 추론 요약은 끄기(Codex 의 원래 값)가 골라져 보이고 그 값으로 실행해요(2026-12-31 소유자 결정). 내 Claude·Codex 설정에 적어 둔 값이 있으면 그것.
// - 고르지 않은 Codex 승인 방식은 예전처럼 보내지 않아 플랫폼이 정하고, 화면은 그 실제 값을 알 때만 보여 줘요(지어내지 않음).
// - 켜고 끄는 칸의 ''는 실제 상태 이름(보통·생각하며 답하기).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ACP_MODES, CLAUDE_MODES, CODEX_MODES, claudeRunOptions, codexModeNow, codexOwnMode, codexRunOptions, modeLabel, optionChoices, optionsParts, optionsSummary,
  keptEffort, normalizeAiOptions, ownAfterPick, pickerModels, rememberedAfterSave, runAiOptions, shownAiOptions, topAiOptions, usualEffort, usualSetting, withUsualEffort,
} from '../electron/aiOptions.mjs';
import { acpTopWanted, cleanSettings } from '../electron/ai/acpOptions.mjs';
import { koSettings } from '../electron/ai/acpKo.mjs';
import { chatAccess, ownAccess } from '../electron/ai/codex.mjs';
import { claudeOptions, claudeUserEffort } from '../electron/ai/claude.mjs';
import { t } from '../core/i18n/index.mjs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const CLAUDE = [
  { id: 'default', name: 'Default (recommended)', efforts: ['low', 'high'] },
  { id: 'opus', name: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'max'], fast: true, thinkingOff: true },
  { id: 'sonnet', name: 'Sonnet 5', efforts: ['low', 'medium', 'high'], fast: true, thinkingOff: true },
];
const HAIKU = [...CLAUDE, { id: 'haiku', name: 'Haiku' }]; // 추론 강도 단계가 없는 모델까지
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

test('고르지 않은 값: 모델은 보이는 목록의 첫째, 추론 강도는 보통, 답 길이는 짧게, 추론 요약은 끄기로 채우고, 승인 방식은 채우지 않는다', () => {
  assert.deepEqual(pickerModels('claude', CLAUDE).map((m) => m.id), ['opus', 'sonnet']);
  const claude = topAiOptions('claude', { model: '', effort: '', speed: '', thinking: '', permission: '' }, CLAUDE);
  assert.deepEqual(claude, { model: 'opus', effort: 'medium', speed: '', thinking: '', permission: '' }, '"default" 줄이 아니라 보이는 첫 모델, 나머지는 그대로');
  const codex = topAiOptions('codex', { model: '', effort: '', summary: '', verbosity: '', approval: '', collab: '' }, withUsualEffort(CODEX));
  assert.deepEqual(codex, { model: 'gpt', effort: 'medium', summary: 'none', verbosity: 'low', approval: '', collab: '' });
  assert.deepEqual(topAiOptions('codex', { model: 'gpt-mini', effort: 'low', summary: 'none', verbosity: 'high', approval: 'auto' }, CODEX),
    { model: 'gpt-mini', effort: 'low', summary: 'none', verbosity: 'high', approval: 'auto' }, '고른 값은 그대로');
  assert.deepEqual(topAiOptions('claude', { model: '', effort: '' }, []), { model: '', effort: '' }, '목록을 모르면 빈 값 그대로');
});

test('고르지 않은 Claude 추론 강도는 화면에 보이는 보통으로 보낸다', () => {
  const run = runAiOptions('claude', { model: '', effort: '', speed: '', thinking: '', permission: '' }, CLAUDE);
  assert.equal(run.model, 'opus');
  assert.equal(run.effort, 'medium');
  assert.equal(run.effort, shownAiOptions('claude', { model: '', effort: '' }, CLAUDE).effort, '보이는 단계로 실행');
  assert.equal(claudeRunOptions(run).effort, 'medium');
  const options = claudeOptions({ mode: 'chat', cwd: '/tmp', model: run.model, aiOptions: run, testIsolate: null });
  assert.equal(options.effort, 'medium');
  assert.equal(options.model, 'opus');
  assert.equal(claudeOptions({ mode: 'chat', cwd: '/tmp', model: 'opus', aiOptions: { effort: 'high' }, testIsolate: null }).effort, 'high', '고른 단계는 예전처럼 보냄');
});

test('회귀: 고르지 않은 Codex 승인 방식은 내 Codex 설정대로 실행(읽기 전용으로 덮지 않음), 나머지는 화면에 보이는 값으로', () => {
  const run = runAiOptions('codex', { model: '', effort: '', summary: '', verbosity: '', approval: '', collab: '' }, withUsualEffort(CODEX));
  assert.equal(run.approval, '');
  const own = ownAccess({ sandbox_mode: 'danger-full-access', approval_policy: 'on-request', approvals_reviewer: 'user' });
  assert.deepEqual(chatAccess(run.approval, own), own, '내 설정의 샌드박스·승인 방식을 그대로 넘김');
  assert.deepEqual(chatAccess(run.approval, {}), {}, '설정에 값이 없으면 넘기지 않음(app-server 가 폴더 신뢰에 따라 엶)');
  assert.deepEqual(codexRunOptions(run).config, { model_reasoning_effort: 'medium', model_reasoning_summary: 'none', model_verbosity: 'low' });
  assert.deepEqual(chatAccess('read-only', own), { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' }, '고른 프리셋은 예전처럼');
});

test('화면 값(shownAiOptions): 늘 골라져 있음(고른 것 → 내 설정 → 강도 보통·요약 끄기·길이 짧게)', () => {
  assert.equal(shownAiOptions('claude', { model: '', effort: '' }, CLAUDE).effort, 'medium');
  const known = CLAUDE.map((m) => (m.id === 'opus' ? { ...m, defaultEffort: 'high' } : m));
  assert.equal(shownAiOptions('claude', { model: '', effort: '' }, known).effort, 'high');
  assert.equal(shownAiOptions('claude', { model: '', effort: 'max' }, known).effort, 'max', '고른 단계가 먼저');
  assert.equal(shownAiOptions('claude', { model: '', effort: '' }, CLAUDE.map((m) => ({ ...m, defaultEffort: 'xhigh' }))).effort, 'medium', '그 모델이 모르는 단계는 보이지 않음');
  const codex = shownAiOptions('codex', { model: '', effort: '', summary: '', verbosity: '' }, withUsualEffort(CODEX, () => '', { summary: 'detailed', verbosity: 'nope' }));
  assert.deepEqual([codex.model, codex.effort, codex.summary, codex.verbosity], ['gpt', 'medium', 'detailed', 'low']);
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
    assert.equal(claudeUserEffort('opus', join(dir, 'none.json')), '', '파일이 없으면 정한 것이 없음');
    writeFileSync(file, '{ 깨진 글');
    assert.equal(claudeUserEffort('opus', file), '', '깨진 파일은 없는 것과 같음');
    assert.equal(topAiOptions('claude', { model: 'opus', effort: '' }, withUsualEffort(CLAUDE, () => claudeUserEffort('opus', file))).effort, 'medium', '읽지 못해도 비우지 않고 보통');
    // 작업 폴더에 따로 둔 설정이 먼저(settings.local.json → settings.json → 내 설정)
    writeFileSync(file, JSON.stringify({ effortLevel: 'medium', modelSettings: { 'claude-opus-5-6': { effortLevel: 'max' } } }));
    const work = join(dir, 'work');
    mkdirSync(join(work, '.claude'), { recursive: true });
    assert.equal(claudeUserEffort('sonnet', file, work), 'medium', '폴더에 없으면 내 설정');
    assert.equal(claudeUserEffort('opus', file), 'max', '긴 모델 이름으로 적은 것');
    writeFileSync(join(work, '.claude', 'settings.json'), JSON.stringify({ effortLevel: 'high' }));
    assert.equal(claudeUserEffort('sonnet', file, work), 'high');
    writeFileSync(join(work, '.claude', 'settings.local.json'), JSON.stringify({ effortLevel: 'low' }));
    assert.equal(claudeUserEffort('sonnet', file, work), 'low');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('칩·요약 글: "기본 모델" 대신 맨 위 모델 이름, 강도는 보통', () => {
  const p = optionsParts('codex', { model: '', effort: '' }, withUsualEffort(CODEX));
  assert.equal(p.model, 'gpt-5.5');
  assert.equal(p.effort, t('main.aiOptions.effort.medium'));
  assert.deepEqual(optionsParts('claude', {}, CLAUDE), { model: 'Opus 5.5', effort: t('main.aiOptions.effort.medium'), extras: [] });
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

test('보통이 없는 모델은 플랫폼의 기본값, 그것도 없으면 가운데 단계, 단계가 없는 모델은 비워 둔다', () => {
  assert.equal(usualEffort(['minimal', 'low', 'medium', 'high']), 'medium');
  assert.equal(usualEffort(['low', 'high', 'max']), 'high');
  assert.equal(usualEffort(['low', 'high']), 'low');
  assert.equal(usualEffort(['low', 'high', 'max'], 'low'), 'low', '플랫폼의 기본값');
  assert.equal(usualEffort(['low', 'medium', 'high'], 'high'), 'medium', '보통이 있으면 보통이 먼저');
  assert.equal(usualEffort(['low', 'high'], 'nope'), 'low', '그 모델에 없는 기본값은 쓰지 않음');
  assert.deepEqual(withUsualEffort([{ id: 'x', efforts: ['low', 'high', 'max'], defaultEffort: 'max' }]).map((m) => m.defaultEffort), ['max']);
  assert.equal(usualEffort([]), '');
  assert.equal(usualEffort(undefined), '');
  assert.equal(runAiOptions('claude', { model: 'haiku', effort: '' }, [{ id: 'haiku', name: 'Haiku' }]).effort, '');
});

test('모델마다 고르지 않은 강도로 쓸 단계를 적는다: 내 설정에 적은 단계가 있으면 그것, 없으면 플랫폼의 기본값이 아니라 보통', () => {
  assert.deepEqual(withUsualEffort(CODEX).map((m) => m.defaultEffort), ['medium', 'medium']);
  assert.deepEqual(withUsualEffort(CODEX, () => 'minimal').map((m) => m.defaultEffort), ['medium', 'minimal'], '그 모델에 없는 단계면 보통');
  assert.deepEqual(withUsualEffort(CLAUDE, (id) => (id === 'opus' ? 'max' : '')).map((m) => m.defaultEffort), ['low', 'max', 'medium']);
  assert.deepEqual(withUsualEffort(null), []);
  assert.equal(CODEX[1].defaultEffort, 'high', '받은 목록은 바꾸지 않음');
});

test('마지막으로 고른 강도를 기억한다: 그 단계가 없는 모델로 바꿨다가 돌아와도 되살아난다', () => {
  const high = { aiOptions: { claude: { effort: 'high' } }, models: { claude: 'opus' } };
  assert.equal(rememberedAfterSave(high, 'claude', { model: 'haiku', effort: '' }).effort, 'high', '비워진 값으로 덮지 않음');
  assert.equal(rememberedAfterSave(high, 'claude', { model: 'opus', effort: 'low' }).effort, 'low');
  const task = { model: 'opus', effort: 'low' }; // 이 작업에서 고른 값. 다른 작업에서 고른 값(높음)은 여기로 오지 않아요
  const toHaiku = keptEffort(normalizeAiOptions('claude', { model: 'haiku', effort: '' }, HAIKU), task);
  assert.equal(toHaiku.effort, 'low', '단계가 없는 모델로 바꿔도 적어 둠');
  assert.equal(runAiOptions('claude', toHaiku, HAIKU).effort, '', '보이고 실행하는 값에는 없음');
  assert.equal(keptEffort({ model: 'opus', effort: '' }, toHaiku).effort, 'low', '되살림');
  assert.equal(keptEffort({ model: 'opus', effort: 'max' }, toHaiku).effort, 'max', '새로 고른 값이 먼저');
  assert.equal(keptEffort({ model: 'sonnet', effort: '' }, { model: 'opus', effort: '' }).effort, '', '고르지 않은 작업은 그대로(보통으로 보임)');
  assert.deepEqual(keptEffort({ approval: 'auto' }, task), { approval: 'auto' }, '강도를 다루지 않는 저장');
  assert.equal(topAiOptions('claude', { model: 'sonnet', effort: 'max' }, HAIKU).effort, 'medium', '그 모델에 없는 단계면 보통');
});

test('폰에서 고른 칸만 옮기고, 단계가 없는 모델로 바꿨다 돌아와도 고른 추론 강도가 남는다(작업·작업 공간·채널 봇)', () => {
  const pickModel = (own, model) => { const pick = { model, effort: '' }; return ownAfterPick(own, pick, normalizeAiOptions('claude', { ...own, ...pick }, HAIKU), own); };
  const bot = { model: 'opus', effort: 'high', permission: 'plan' };
  const haiku = pickModel(bot, 'haiku');
  assert.deepEqual(haiku, { model: 'haiku', effort: 'high', permission: 'plan' });
  assert.deepEqual(pickModel(haiku, 'opus'), bot);
  assert.deepEqual(ownAfterPick(bot, { effort: 'low' }, { model: 'sonnet', effort: 'low', permission: '' }, bot), { ...bot, effort: 'low' }, '고르지 않은 칸은 그대로');
  assert.deepEqual(ownAfterPick(undefined, { model: 'opus' }, { model: 'opus', effort: 'low' }, undefined), { model: 'opus' }, '물려받은 강도는 적지 않아요');
  assert.equal(src('electron/main.mjs').match(/ownAfterPick\(scopeOwn\(scope, ai\), pick, merged, effortKept\(ai, scope, models\)\)/g).length, 2, '채널 봇과 작업이 같은 길');
});

test('ACP: 고르지 않은 생각 수준은 보통, 보통이 없는 것과 그 밖의 설정은 플랫폼의 값(own), 모르면 가운데·맨 위. 화면과 실행이 같다', () => {
  const thought = (values) => [{ id: 'mode', category: 'mode', options: [{ value: 'medium-safe' }, { value: 'yolo' }] }, { id: 'think', category: 'thought_level', options: values.map((v) => (typeof v === 'string' ? { value: v, name: v } : v)) }];
  for (const [values, want] of [[['low', 'medium', 'high'], 'medium'], [[{ value: 't0', name: 'Low' }, { value: 't1', name: 'Medium' }], 't1'], [['off', 'on'], 'off']]) {
    assert.equal(topAiOptions('kiro', { config: {} }, [], thought(values)).config.think, want);
    assert.deepEqual(acpTopWanted(thought(values), {}).config, { mode: 'medium-safe', think: want });
  }
  const more = (own) => [{ ...thought(['off', 'low', 'high'])[1], ...own }, { id: 'verbosity', options: [{ value: 'full' }, { value: 'brief' }], ...own }];
  assert.deepEqual(topAiOptions('kiro', { config: {} }, [], more({})).config, { think: 'low', verbosity: 'full' }, '플랫폼의 값을 모름');
  assert.deepEqual(topAiOptions('kiro', { config: {} }, [], more({ own: 'high' })).config, { think: 'high', verbosity: 'full' });
  assert.deepEqual(acpTopWanted(more({ own: 'brief' }), {}).config, { think: 'low', verbosity: 'brief' });
  assert.equal(topAiOptions('kiro', { config: {} }, [], [{ ...thought(['low', 'medium', 'high'])[1], own: 'high' }]).config.think, 'medium', '보통이 있으면 보통이 먼저');
  assert.equal(cleanSettings([{ id: 'verbosity', via: 'config', own: 'brief', options: [{ value: 'full' }, { value: 'brief' }] }])[0].own, 'brief', '기억해 둔 목록에도 남음');
  // 화면에 넘기는 목록은 이름이 한국어라, 바꾸기 전에 정한 값(usual)을 함께 보내요
  const ko = koSettings('kiro', thought([{ value: 't0', name: 'Low' }, { value: 't1', name: 'Medium' }]).map((x) => ({ ...x, usual: usualSetting(x) })));
  assert.equal(topAiOptions('kiro', { config: {} }, [], ko).config.think, 't1');
  assert.equal(topAiOptions('kiro', { config: { think: 'high' } }, [], thought(['low', 'medium', 'high'])).config.think, 'high');
});

test('Mac·폰 고르기 칸에 "기본 설정" 줄과 [기본값으로]가 없다', () => {
  for (const file of ['src/components/AiOptionsPanel.jsx', 'src/components/ServiceBotChips.jsx', 'src/components/AiChat.jsx', '../mobile/src/ui/AiChip.jsx', '../mobile/src/ui/AiTaskMeter.jsx']) {
    const s = src(file);
    assert.doesNotMatch(s, /followLabel|ai\.chat\.defaultModel|ai\.chat\.toDefault|'ai\.chat\.default'|effort-reset|pickModel\(''\)/, file);
  }
  assert.doesNotMatch(src('electron/agentPlatforms.mjs'), /followLabel|defaultSettings/);
});
