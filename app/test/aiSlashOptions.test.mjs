// 내 AI 입력칸의 "/" 목록(명령·스킬·MCP)과 세부 설정(추론 강도·속도 등)의 순수 함수 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { SLASH_COMMANDS } from '../src/lib/slash.js';
import { afterSaved, noteSaving, saveWait } from '../src/lib/saveWait.js';
import {
  claudeSlashItems, codexSlashItems, mergeSlashItems, filterSlashItems, parseSlashInput, findRunnable,
  guardPrompt, commandRequest, mcpFillText, validCommandName, CLAUDE_WITHHELD,
} from '../electron/aiCommands.mjs';
import {
  cleanAiOptions, storedAiOptions, prefsWithAiOptions, optionChoices, normalizeAiOptions, optionsSummary, runAiOptions,
  claudeRunOptions, codexRunOptions, CLAUDE_MODES, CODEX_MODES, claudeMode, workMode, modeLabel, codexPreset, fullAccessNeedsConfirm, fullAccessQuestion,
} from '../electron/aiOptions.mjs';
import { aiOptionsPatch, slashRequest } from '../electron/ipcGuard.mjs';
import { claudeOptions } from '../electron/ai/claude.mjs';
import { codexThreadOptions, codexInput } from '../electron/ai/codex.mjs';

test('모델·승인 방식을 저장하는 중에 누른 보내기는 저장이 끝나면 이어서 가고, 저장하지 못했으면 가지 않는다', async () => {
  const saves = saveWait();
  const ref = { current: null };
  const log = [];
  const send = () => afterSaved(ref).then(() => log.push('보냄'), (e) => log.push(e.code));
  await send();
  assert.deepEqual(log, ['보냄'], '저장하는 것이 없으면 바로');
  noteSaving(ref, saves.begin());
  const waiting = send();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(log.length, 1, '저장이 끝나기 전에는 가지 않음');
  assert.equal(saves.begin(), ref.current, '이어서 또 바꾸면 마지막 저장까지 한 약속');
  saves.end(true);
  await waiting;
  assert.deepEqual(log, ['보냄', '보냄']);
  noteSaving(ref, saves.begin());
  const failed = send();
  saves.end(false);
  await failed;
  assert.deepEqual(log, ['보냄', '보냄', 'cancelled'], '고르지 않은 설정으로 일하지 않게 멈춤');
  assert.equal(ref.current, null);
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /onSaving\?\.\(saves\.current\.begin\(\)\);[\s\S]*?const saved = await request;[\s\S]*?ok = true;[\s\S]*?finally \{\s+if \(mine === seq\.current\) \{\s+saveInFlight\.current = null;\s+saves\.current\.end\(ok, \{ quiet \}\);/);
  assert.match(chat, /async function chatWithSavedOptions\([^\n]+\{[\s\S]*?\n\s+await afterSaved\(optionsSaved\);\n\s+await sendLine\.open\(\);\n\s+if \(!still\(\)\) throw [^\n]+\n\s+heldAsks\.go\(ask\);\n\s+return api\.chat/, '저장이 끝난 뒤에만, 거두지 않은 요청만 넘김');
  assert.match(chat, /async function submit\([^\n]+\{[\s\S]*?await chatWithSavedOptions\(ask, body, fileIds,/);
  assert.match(chat, /<AiMeter[^\n]+onSaving=\{setOptionsSaving\}/);
});

test('모델을 읽는 중에 누른 메뉴·단축키는 다시 누르게 하지 않고 다 읽으면 한 번만 이어서 한다', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /if \(!openReq\?\.n \|\| ranReq\.current === openReq\.n\) return;[\s\S]*?if \(!info && !menuBtn\) return;\n\s+ranReq\.current = openReq\.n;/);
  assert.match(chat, /\}, \[openReq\?\.n, !!info\]\);/);
});

// supportedCommands()·mcpServerStatus() 가 실제로 돌려준 모양을 줄인 것
const CLAUDE_COMMANDS = [
  { name: 'compact', description: 'Free up context', argumentHint: '', builtin: true },
  { name: 'clear', description: 'Start a new session', argumentHint: '', builtin: true },
  { name: 'config', description: 'Set a setting', argumentHint: '', builtin: true },
  { name: 'model', description: 'Set the AI model', argumentHint: '', builtin: true },
  { name: 'code-review', description: 'Review the current diff', argumentHint: '[level]', builtin: true },
  { name: 'brand-new-setting', description: '새 버전에 생긴 내장 명령', argumentHint: '', builtin: true },
  { name: 'oh-my-claudecode:ask', description: '(omc) Ask an advisor', argumentHint: '', aliases: ['ask'] },
  { name: 'oh-my-claudecode:ralph', description: '(omc) Loop until done', argumentHint: '<task>', aliases: ['ralph'] },
  { name: 'mcp__wiki__summarize', description: 'Wiki prompt', argumentHint: '' },
  { name: '질문', description: '같은 이름의 사용자 명령', argumentHint: '' },
  { name: '../evil', description: '이상한 이름', argumentHint: '' },
];
const CLAUDE_MCP = [
  { name: 'plugin:acme-wiki:docs', status: 'connected' },
  { name: 'claude.ai Gmail', status: 'needs-auth' },
  { name: 'off', status: 'disabled' },
];
const CLAUDE_MODELS = [
  { id: 'default', name: 'Default', isDefault: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], fast: false, thinkingOff: false },
  { id: 'opus', name: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], fast: true, thinkingOff: false },
  { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', efforts: ['low', 'medium', 'high', 'max'], fast: false, thinkingOff: true },
  { id: 'claude-haiku-4-5', name: 'Haiku 4.5', efforts: [], fast: false, thinkingOff: true },
];
const CODEX_MODELS = [
  { id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', isDefault: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'low', tiers: [{ id: 'priority', name: 'Fast' }] },
  { id: 'gpt-6-luna', name: 'GPT-6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium', tiers: [] },
];

test('"/" 목록(Claude): 내장 명령은 "명령", 플러그인·사용자 것은 "스킬", MCP 프롬프트·서버는 "MCP" 이고 앱이 대신 하는 명령은 뺌', () => {
  const items = claudeSlashItems(CLAUDE_COMMANDS, CLAUDE_MCP);
  const by = Object.fromEntries(items.map((i) => [`${i.kind}:${i.name}`, i]));
  assert.equal(by['command:compact'].group, 'command');
  assert.equal(by['command:code-review'].hint, '[level]');
  // Claude Code 가 알려 준 내장 명령은 모두(새 판에 생긴 것도). 앱이 같은 일을 하는 것(clear·model)과 뺀 것만 빠짐
  for (const shown of ['config', 'brand-new-setting']) assert.equal(by[`command:${shown}`].group, 'command', shown);
  for (const hidden of ['clear', 'model']) assert.equal(by[`command:${hidden}`], undefined, hidden);
  assert.deepEqual(claudeSlashItems([...CLAUDE_WITHHELD].map((name) => ({ name, builtin: true }))), []);
  assert.equal(by['command:oh-my-claudecode:ralph'].group, 'skill');
  assert.equal(by['command:mcp__wiki__summarize'].group, 'mcp');
  assert.equal(by['command:../evil'], undefined); // 이름 모양이 맞지 않으면 뺌
  assert.equal(by['server:plugin:acme-wiki:docs'].desc, '연결됨');
  // 말씨 기준(docs/glossary.md): 짧은 상태 표시는 명사형('로그인이 필요해요' → '로그인 필요')
  assert.equal(by['server:claude.ai Gmail'].desc, '로그인 필요');
  assert.equal(by['server:off'], undefined); // 꺼 둔 서버는 뺌
});

test('"/" 목록(Codex): 켜 둔 스킬만 경로와 함께, MCP 서버는 도구·인증 상태로 연결 여부를 보여 줌', () => {
  const items = codexSlashItems(
    [{ cwd: '/w', skills: [
      { name: 'analyze', description: '긴 설명', interface: { shortDescription: '짧은 설명' }, path: '/Users/me/.codex/skills/analyze/SKILL.md', enabled: true },
      { name: 'off-skill', description: '', path: '/x/SKILL.md', enabled: false },
      { name: 'relative', description: '', path: 'skills/SKILL.md', enabled: true },
    ], errors: [] }],
    [
      { name: 'mybook', runtimeStatus: null, tools: { a: {}, b: {} }, toolsError: null, authStatus: 'unsupported' },
      { name: 'broken', runtimeStatus: null, tools: {}, toolsError: 'boom', authStatus: 'unknown' },
    ],
  );
  assert.deepEqual(items.map((i) => [i.group, i.name]), [['skill', 'analyze'], ['mcp', 'mybook'], ['mcp', 'broken']]);
  assert.equal(items[0].desc, '짧은 설명');
  assert.equal(items[0].path, '/Users/me/.codex/skills/analyze/SKILL.md');
  assert.equal(items[1].desc, '연결됨');
  assert.equal(items[2].desc, '연결 안 됨');
});

test('"/" 목록 합치기: ohabout 묶음이 맨 위이고, 이름·다른 이름이 겹치면 ohabout 것이 이김', () => {
  const merged = mergeSlashItems(SLASH_COMMANDS, claudeSlashItems(CLAUDE_COMMANDS, CLAUDE_MCP));
  assert.deepEqual(merged.slice(0, 2).map((i) => [i.group, i.name]), [['ohabout', '질문'], ['ohabout', '판정']]);
  assert.equal(merged.filter((i) => i.name === '질문').length, 1); // 같은 이름의 사용자 명령은 빠짐
  const ask = merged.find((i) => i.name === 'oh-my-claudecode:ask');
  assert.deepEqual(ask.aliases, []); // "/ask" 는 ohabout 단축어(질문)이므로 다른 이름에서 뺌
  assert.equal(findRunnable(merged, 'ask'), null);
  // 묶음 차례: ohabout → 명령 → 스킬 → MCP
  const order = [...new Set(merged.map((i) => i.group))];
  assert.deepEqual(order, ['ohabout', 'command', 'skill', 'mcp']);
});

test('"/" 목록 거르기: 앞부분·"플러그인:" 뒤 이름이 맞는 것이 먼저이고, 설명 글로는 찾지 않음', () => {
  const merged = mergeSlashItems(SLASH_COMMANDS, claudeSlashItems(CLAUDE_COMMANDS, CLAUDE_MCP));
  assert.deepEqual(filterSlashItems(merged, 'ral').map((i) => i.name), ['oh-my-claudecode:ralph']);
  assert.ok(filterSlashItems(merged, 'wiki').some((i) => i.kind === 'server' && i.name === 'plugin:acme-wiki:docs'));
  assert.deepEqual(filterSlashItems(merged, 'diff'), []); // #82 설명 글로는 찾지 않음(이름으로만)
  assert.deepEqual(filterSlashItems(merged, '판').map((i) => i.name), ['판정']); // #82 설명에 "판"이 든 다른 항목은 나오지 않음
  assert.equal(filterSlashItems(merged, 'view')[0].name, 'code-review'); // 이름 가운데에 든 글자로는 찾음
  assert.equal(filterSlashItems(merged, '지')[0].name, '질문'); // 한글 낱자 입력 중에도 맞춤
  assert.equal(filterSlashItems(merged, '').length, merged.length);
  assert.equal(filterSlashItems(merged, '', 3).length, 3);
  assert.deepEqual(filterSlashItems(merged, 'zzzz'), []);
});

test('명령 입력 나누기와 고른 명령 찾기: MCP 서버 줄과 ohabout 단축어는 명령으로 보내지 않음', () => {
  assert.deepEqual(parseSlashInput('/compact'), { name: 'compact', args: '' });
  assert.deepEqual(parseSlashInput('/oh-my-claudecode:ralph 테스트 고쳐 줘\n둘째 줄'), { name: 'oh-my-claudecode:ralph', args: '테스트 고쳐 줘\n둘째 줄' });
  assert.equal(parseSlashInput('글 /compact'), null);
  assert.equal(parseSlashInput('/usr/local 보기'), null);
  const items = mergeSlashItems(SLASH_COMMANDS, claudeSlashItems(CLAUDE_COMMANDS, CLAUDE_MCP));
  assert.equal(findRunnable(items, 'compact').name, 'compact');
  assert.equal(findRunnable(items, 'ralph').name, 'oh-my-claudecode:ralph'); // 다른 이름으로도
  assert.equal(findRunnable(items, 'plugin:acme-wiki:docs'), null);
  assert.equal(findRunnable(items, '질문'), null);
  assert.equal(mcpFillText('mybook'), '/mybook 도구를 써서 ');
  assert.ok(validCommandName('mcp__wiki__summarize') && validCommandName('mybook:개인-위키'));
  assert.ok(!validCommandName('a b') && !validCommandName('-x') && !validCommandName('a/b') && !validCommandName('a\u0000'));
});

test('고른 명령을 넘기는 모양: Claude 는 "/이름 인자", Codex 도 "/이름 인자" 와 스킬 입력 항목', () => {
  const claude = commandRequest('claude', { kind: 'command', name: 'compact' }, '', '');
  assert.deepEqual(claude, { prompt: '/compact', skills: [] });
  assert.equal(commandRequest('claude', { kind: 'command', name: 'code-review' }, 'high', '붙인 파일: a.png').prompt, '/code-review high\n\n붙인 파일: a.png');
  const codex = commandRequest('codex', { kind: 'skill', name: 'analyze', path: '/s/analyze/SKILL.md' }, '이 저장소');
  assert.deepEqual(codex, { prompt: '/analyze 이 저장소', skills: [{ name: 'analyze', path: '/s/analyze/SKILL.md' }] });
  assert.throws(() => commandRequest('codex', { kind: 'server', name: 'mybook' }), /스킬만/);
  assert.deepEqual(codexInput('chat', '/analyze', [], codex.skills).map((i) => i.type), ['text', 'skill']);
});

test('경계: 방에서 온 글이나 앱이 만든 글은 "/" 로 시작해도 명령으로 실행되지 않음', () => {
  assert.equal(guardPrompt('/compact').startsWith('/'), false);
  assert.equal(guardPrompt('  /clear 지워').trimStart().startsWith('/'), false);
  assert.match(guardPrompt('/compact'), /\/compact$/); // 글 자체는 그대로 남김
  assert.equal(guardPrompt('보통 글'), '보통 글');
  // 질문 조사·요약에서는 스킬 입력 항목을 넣지 않음
  const skills = [{ name: 'analyze', path: '/s/SKILL.md' }];
  assert.deepEqual(codexInput('question', '/analyze', [], skills).map((i) => i.type), ['text']);
  assert.deepEqual(codexInput('summary', '/analyze', [], skills).map((i) => i.type), ['text']);
  // 화면에서 온 요청: { command: true, ai } 를 함께 보낸 경우에만 명령
  assert.equal(slashRequest('/compact', undefined), null);
  assert.equal(slashRequest('/compact', { command: 'yes' }), null);
  assert.deepEqual(slashRequest('/compact 지금', { command: true, ai: 'claude' }), { ai: 'claude', name: 'compact' });
  assert.throws(() => slashRequest('그냥 글', { command: true, ai: 'claude' }), /명령 이름/);
  assert.throws(() => slashRequest('/compact', { command: true, ai: 'gemini' }), /플랫폼 이름/);
});

test('경계(조정부): 명령은 내 비공개 대화(chat)에서만 쓰고, 질문 조사·요약 프롬프트는 늘 guardPrompt 를 거침', () => {
  const src = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(src, /const cmd = mode === 'chat' && command \? command : null;/);
  // Codex 앱 명령(/compact·/review)의 글은 감싸지 않고 넘기되, op 는 내 비공개 대화(chat)이고 AI 가 Codex 일 때만 받음
  // attachLive(스스로 시작한 차례를 받아 감)는 보낼 글이 없음
  assert.match(src, /const special = \['compact', 'review', 'goal'\]\.includes\(op\)/);
  assert.match(src, /attachLive \? '' : cmd \? cmd\.prompt : special \? prompt : guardPrompt\(prompt\)/);
  assert.match(src, /if \(op && \(mode !== 'chat' \|\| me\.ai !== 'codex'\)\) throw friendly\(/);
  // runAi 에 command 를 넘기는 곳은 chat() 하나뿐
  assert.equal((src.match(/command: run,/g) || []).length, 1);
  const investigate = src.slice(src.indexOf('  async investigate('), src.indexOf('\n  }\n', src.indexOf('  async investigate(')));
  assert.doesNotMatch(investigate, /command/);
  // 메인: 명령 이름은 그 AI 의 실제 목록에서 다시 찾음
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /findRunnable\(await slashItems\(roomId, want\.ai\), want\.name\)/);
});

test('세부 설정 받기: 아는 키·값 모양만 통과하고 임의 옵션은 넣을 수 없음', () => {
  assert.deepEqual(cleanAiOptions('claude', { model: 'opus', effort: 'high', speed: 'fast', permissionMode: 'bypassPermissions', env: { X: 1 } }),
    { model: 'opus', effort: 'high', speed: 'fast', thinking: '', permission: '' });
  // 승인 방식: Claude Code 권한 모드 그대로(모든 권한 건너뛰기 포함). 묻지 않고 거절(dontAsk)은 앱 메뉴에 없음(내 설정이면 따름)
  for (const m of ['default', 'acceptEdits', 'auto', 'plan', 'bypassPermissions']) assert.equal(aiOptionsPatch('claude', { permission: m }).permission, m, m);
  for (const m of ['dontAsk', 'AUTO', 'weird']) assert.throws(() => aiOptionsPatch('claude', { permission: m }), /승인 방식/, m);
  assert.throws(() => aiOptionsPatch('claude', { permission: 'accept-edits!' }), /설정 값/);
  // Codex 승인 프리셋: 읽기 전용·자동·전체 접근, 빈 값은 내 Codex 설정 따르기
  for (const m of ['read-only', 'auto', 'full-access', '']) assert.equal(aiOptionsPatch('codex', { approval: m }).approval, m, m);
  for (const m of ['danger-full-access', 'never', 'yolo']) assert.throws(() => aiOptionsPatch('codex', { approval: m }), /승인 방식/, m);
  assert.equal(cleanAiOptions('claude', { approval: 'full-access' }).approval, undefined); // AI 마다 자기 키만
  assert.throws(() => aiOptionsPatch('claude', { effort: 'ultra' }), /추론 강도/);
  assert.throws(() => aiOptionsPatch('claude', { model: 'a b' }), /설정 값/);
  assert.throws(() => aiOptionsPatch('codex', { verbosity: { $ne: 1 } }), /설정 값/);
  assert.throws(() => aiOptionsPatch('codex', { summary: 'everything' }), /추론 요약/);
  assert.throws(() => aiOptionsPatch('amp', {}), /플랫폼 이름/); // 터미널로만 여는 에이전트
  // ACP 에이전트: 모델·승인 방식(ACP_MODES)·에이전트 설정(config: { id: 값 }) 모양만
  assert.deepEqual(aiOptionsPatch('gemini', { model: 'opencode/beam-free', approval: 'acceptEdits', config: { mode: 'autoEdit', thinking_level: 'high' }, env: 1 }),
    { model: 'opencode/beam-free', approval: 'acceptEdits', config: { mode: 'autoEdit', thinking_level: 'high' } });
  assert.throws(() => aiOptionsPatch('kiro', { approval: 'full-access' }), /승인 방식/);
  assert.throws(() => aiOptionsPatch('kiro', { config: { mode: { $ne: 1 } } }), /설정 값/);
  assert.throws(() => aiOptionsPatch('kiro', { config: JSON.parse('{"__proto__":"x"}') }), /설정 값/);
  assert.throws(() => aiOptionsPatch('kiro', { config: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`k${i}`, 'v'])) }), /설정 값/);
  assert.deepEqual(aiOptionsPatch('codex', { effort: 'ultra', speed: 'priority' }), { model: '', effort: 'ultra', speed: 'priority', summary: '', verbosity: '', approval: '', collab: '' });
});

test('세부 설정 저장: 옛 prefs.models 와 호환되고 AI 별로 따로 남음', () => {
  assert.deepEqual(storedAiOptions({ models: { claude: 'opus' } }, 'claude'), { model: 'opus', effort: '', speed: '', thinking: '', permission: '' });
  assert.deepEqual(storedAiOptions({}, 'codex'), { model: '', effort: '', speed: '', summary: '', verbosity: '', approval: '', collab: '' });
  // 고른 승인 방식은 AI 별로 이 Mac 에 남고, 다시 읽어도 그대로
  const kept = prefsWithAiOptions(prefsWithAiOptions({}, 'claude', { model: '', effort: '', speed: '', thinking: '', permission: 'auto' }), 'codex', { model: '', effort: '', speed: '', summary: '', verbosity: '', approval: 'full-access' });
  assert.deepEqual([storedAiOptions(kept, 'claude').permission, storedAiOptions(kept, 'codex').approval], ['auto', 'full-access']);
  // 저장된 값이 맞지 않으면(옛 판의 값 등) 기본값으로
  assert.equal(storedAiOptions({ aiOptions: { codex: { approval: 'yolo' } } }, 'codex').approval, '');
  assert.equal(storedAiOptions({ models: { claude: 'bad name!' }, aiOptions: { claude: { effort: 'nope!' } } }, 'claude').model, '');
  const next = prefsWithAiOptions({ dnd: true, models: { codex: 'gpt-6-luna' } }, 'claude', { model: 'opus', effort: 'high', speed: '', thinking: '', permission: '' });
  assert.equal(next.dnd, true);
  assert.deepEqual(next.models, { codex: 'gpt-6-luna', claude: 'opus' }); // 옛 자리에도 모델을 남김
  assert.deepEqual(next.aiOptions.claude, { effort: 'high', speed: '', thinking: '', permission: '' });
  assert.deepEqual(storedAiOptions(next, 'claude'), { model: 'opus', effort: 'high', speed: '', thinking: '', permission: '' });
});

test('모델별 허용 값: 고른 모델이 지원하는 것만 보이고, 바꿔서 지원하지 않게 된 값은 고르지 않음(맨 위 값)으로 돌아감', () => {
  const opus = optionChoices('claude', CLAUDE_MODELS, 'opus');
  assert.deepEqual(opus.effort.map((c) => c.value), ['low', 'medium', 'high', 'xhigh', 'max']); // "기본 설정" 줄 없음(2026-12-18)
  assert.deepEqual(opus.speed.map((c) => c.label), ['보통', '빠르게']); // 켜고 끄는 칸의 빈 값은 실제 상태 이름
  assert.equal(opus.thinking, undefined); // 생각 끄기를 지원하지 않는 모델
  assert.equal(opus.permission, undefined); // 승인 방식은 세부 설정 팝오버가 아니라 따로 된 단추에서 고름
  assert.equal(optionChoices('codex', CODEX_MODELS, '').approval, undefined);
  const haiku = optionChoices('claude', CLAUDE_MODELS, 'claude-haiku-4-5');
  assert.equal(haiku.effort, undefined);
  assert.equal(haiku.speed, undefined);
  assert.deepEqual(haiku.thinking.map((c) => c.value), ['', 'off']);
  // Opus 에서 빠르게·강도 xhigh 를 고른 뒤 Sonnet 4.6 으로 바꾸면 두 값 모두 고르지 않음으로(보통·그 모델의 맨 위 단계)
  assert.deepEqual(normalizeAiOptions('claude', { model: 'claude-sonnet-4-6', effort: 'xhigh', speed: 'fast', thinking: '', permission: 'plan' }, CLAUDE_MODELS),
    { model: 'claude-sonnet-4-6', effort: '', speed: '', thinking: '', permission: 'plan' });
  // 목록에 없는 모델은 고르지 않음으로, 그때는 맨 위 모델(Opus)의 지원 단계를 따름
  assert.equal(normalizeAiOptions('claude', { model: 'gone', effort: 'max' }, CLAUDE_MODELS).effort, 'max');
  assert.equal(normalizeAiOptions('claude', { model: 'gone' }, CLAUDE_MODELS).model, '');
  // 모델 목록을 못 읽었으면 값을 지우지 않음
  assert.equal(normalizeAiOptions('claude', { model: 'opus', speed: 'fast' }, []).speed, 'fast');
  const sol = optionChoices('codex', CODEX_MODELS, '');
  assert.ok(sol.effort.some((c) => c.value === 'ultra'));
  assert.deepEqual(sol.speed.map((c) => [c.value, c.label]), [['', '보통'], ['priority', '빠르게']]);
  assert.deepEqual(sol.summary.map((c) => c.value), ['auto', 'concise', 'detailed', 'none']);
  assert.deepEqual(sol.verbosity.map((c) => c.value), ['low', 'medium', 'high']);
  assert.deepEqual(normalizeAiOptions('codex', { model: 'gpt-6-luna', effort: 'ultra', speed: 'priority', summary: 'concise', approval: 'auto' }, CODEX_MODELS),
    { model: 'gpt-6-luna', effort: '', speed: '', summary: 'concise', verbosity: '', approval: 'auto', collab: '' }); // 승인 방식은 모델을 바꿔도 그대로
  assert.equal(normalizeAiOptions('claude', { model: 'claude-haiku-4-5', permission: 'acceptEdits' }, CLAUDE_MODELS).permission, 'acceptEdits');
});

test('모델 줄 요약은 짧게 한 줄', () => {
  assert.equal(optionsSummary('claude', { model: 'opus', effort: 'high', speed: 'fast', thinking: '', permission: '' }, CLAUDE_MODELS), 'Opus 5.5 · 강도 높음 · 빠르게');
  // 고르지 않았으면 "기본 모델"이 아니라 맨 위 모델. Claude 는 그 모델이 쓰는 단계를 모르면(ai:info 가 defaultEffort 를 채우지 않음) 강도를 보이지 않음
  assert.equal(optionsSummary('claude', { model: '', effort: '', speed: '', thinking: '', permission: '' }, CLAUDE_MODELS), 'Opus 5.5');
  assert.equal(optionsSummary('claude', { model: '' }, CLAUDE_MODELS.map((m) => (m.id === 'opus' ? { ...m, defaultEffort: 'xhigh' } : m))), 'Opus 5.5 · 강도 매우 높음', '알면 그 단계');
  assert.equal(optionsSummary('codex', { model: 'gpt-6.1-sol', effort: 'ultra', speed: 'priority', summary: '', verbosity: 'low' }, CODEX_MODELS), 'GPT-6.1-Sol · 강도 최고 · 빠르게 · 답 짧게');
  assert.equal(optionsSummary('claude', { model: '', permission: 'plan' }, CLAUDE_MODELS), 'Opus 5.5'); // 승인 방식은 옆 단추에 보임
});

test('모델 칸 조각: 내 봇 선택 창은 모델(+그 밖의 값)과 추론 강도를 줄마다 보여요', async () => {
  const { optionsParts } = await import('../electron/aiOptions.mjs');
  assert.deepEqual(optionsParts('claude', { model: 'opus', effort: 'high', speed: 'fast', thinking: 'off' }, CLAUDE_MODELS), { model: 'Opus 5.5', effort: '높음', extras: ['빠르게', '생각 없이'] });
  assert.deepEqual(optionsParts('codex', { model: '', effort: '', summary: '', verbosity: 'low' }, CODEX_MODELS), { model: 'GPT-6.1-Sol', effort: '낮음', extras: ['답 짧게'] }); // 맨 위 모델과 그 모델의 기본 단계
  assert.deepEqual(optionsParts('kiro', { model: 'auto', effort: 'high' }, [{ id: 'auto', name: 'Auto' }]), { model: 'Auto', effort: '', extras: [] }); // ACP 는 모델 이름만
});

test('승인 방식: 실행부마다 그 도구의 모드와 이름, 고르지 않으면 Claude 는 내 설정의 defaultMode, Codex 는 내 설정이 실제로 여는 방식', () => {
  // Claude: Claude Code permissionMode 와 1:1, 모든 권한 건너뛰기도 있음(위험 표시, 고를 때 메인 확인 창)
  assert.deepEqual(CLAUDE_MODES.map((m) => [m.value, m.label, !!m.danger]), [['default', '매번 묻기', false], ['acceptEdits', '파일 수정은 묻지 않기', false], ['auto', '알아서 판단', false], ['plan', '계획만 세우기', false], ['bypassPermissions', '묻지 않기', true]]);
  assert.ok(CLAUDE_MODES.every((m) => m.desc && !m.desc.includes('\n')));
  // Codex: 읽기 전용 · 자동 · 전체 접근(위험 표시) · 계획 모드(#9, 실험 API 를 알려 줄 때만 메뉴에, 승인 방식과 따로 둠). "내 Codex 설정 따르기"는 없음(2026-12-18)
  assert.deepEqual(CODEX_MODES.map((m) => [m.value, m.label, !!m.danger, !!m.collab]), [['read-only', '읽기 전용', false, false], ['auto', '알아서 판단', false, false], ['full-access', '묻지 않기', true, false], ['plan', '계획만 세우기', false, true]]);
  assert.deepEqual([codexPreset('read-only'), codexPreset('auto'), codexPreset('full-access'), codexPreset(''), codexPreset('toString')],
    [{ sandbox: 'read-only', approvalPolicy: 'on-request' }, { sandbox: 'workspace-write', approvalPolicy: 'on-request' }, { sandbox: 'danger-full-access', approvalPolicy: 'never' }, null, null]); // '' 는 내 Codex 설정대로
  // Claude 기본값: 고른 것 > 내 Claude 설정의 defaultMode(따르는 것만) > 매번 묻기
  // 내 Claude 설정의 defaultMode 는 Claude Code 가 받는 것 모두 따름(모든 권한 건너뛰기 포함)
  assert.deepEqual(['', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions', 'weird'].map((u) => claudeMode({}, u)), ['default', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions', 'default']);
  assert.equal(claudeMode({ permission: 'default' }, 'auto'), 'default'); // 한 번 고르면 그 값
  assert.equal(claudeMode({ permission: 'bypassPermissions' }, ''), 'bypassPermissions');
  // 보호를 크게 낮추는 방식으로 바꿀 때만 메인 확인 창(Codex 전체 접근, Claude 모든 권한 건너뛰기)
  assert.deepEqual([fullAccessNeedsConfirm('claude', { permission: 'bypassPermissions' }, { global: {} }), fullAccessNeedsConfirm('claude', { permission: 'bypassPermissions' }, { global: { permission: 'bypassPermissions' } }), fullAccessNeedsConfirm('claude', { permission: 'auto' }), fullAccessNeedsConfirm('codex', { approval: 'full-access' }, { scoped: true, own: {} }), fullAccessNeedsConfirm('codex', { approval: 'auto' })], [true, false, false, true, false]);
  // 흐름 작업: 계획 모드·묻지 않고 거절은 매번 묻기로
  assert.deepEqual(['default', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions'].map(workMode), ['default', 'acceptEdits', 'auto', 'default', 'default', 'bypassPermissions'], '흐름 작업: 계획·묻지 않고 거절만 매번 묻기로(모든 권한 건너뛰기는 [실행]을 거친 차례)');
  // 모델 줄 단추에 보일 이름(지금 모드가 늘 보임)
  assert.deepEqual([modeLabel('claude', {}, ''), modeLabel('claude', {}, 'auto'), modeLabel('claude', { permission: 'plan' }, 'auto'), modeLabel('claude', {}, 'dontAsk')], ['매번 묻기', '알아서 판단', '계획만 세우기', '묻지 않고 거절']);
  assert.deepEqual([modeLabel('codex', {}), modeLabel('codex', { approval: 'full-access' }), modeLabel('codex', { approval: 'auto', collab: 'plan' })], ['Codex 설정을 읽지 못함', '묻지 않기', '계획만 세우기']);
  // 고르지 않은 Codex: 내 설정이 실제로 여는 방식의 이름("내 Codex 설정 따르기" 아님)
  assert.deepEqual(['read-only', 'auto', 'full-access', 'by-trust', 'write-ask', 'profile'].map((own) => modeLabel('codex', {}, own)),
    ['읽기 전용', '알아서 판단', '묻지 않기', '읽기 전용 또는 알아서 판단(폴더 신뢰에 따라)', '작업 폴더 쓰기 · 자주 묻기', 'Codex 권한 프로필']);
});

test('머리글의 AI 이름으로 여는 내 AI 선택 창: 일하는 중·승인 대기면 AI를 못 바꾸고, 저장은 한 함수(saveMine)로만', async () => {
  const { aiCheckLabel } = await import('../src/lib/format.js'); // 바꿀 수 없는 까닭은 roomBotChip 시험이 봐요
  // 쓸 수 있음 표시는 내 역할과 AI 창과 같은 함수: 설치 안 됨·로그인 필요는 막고 까닭을 보임, 확인 중에도 고를 수 없음
  assert.deepEqual([aiCheckLabel({ available: false }, 'Codex').ok, aiCheckLabel({ available: true, login: 'needed' }, 'Codex').ok, aiCheckLabel({ available: true }, 'Codex').ok, aiCheckLabel(null).pending], [false, false, true, true]);
  const panel = readFileSync(new URL('../src/components/WorkspacePanel.jsx', import.meta.url), 'utf8');
  const setup = readFileSync(new URL('../src/components/BotChip.jsx', import.meta.url), 'utf8');
  const rows = readFileSync(new URL('../src/components/PlatformRows.jsx', import.meta.url), 'utf8');
  // 플랫폼 줄: 쓸 수 없거나 바쁠 때 막고(보관된 채널은 blocked), '사용 안 함'도 여기서 고름(쓰는 중에 바쁘면 막음)
  assert.match(rows, /disabled: saving \|\| !!blocked \|\| \(k !== current && \(!!busyReason \|\| !s\.ok \|\| !!s\.pending\)\),/);
  assert.match(setup, /platformRows\(check, ai, \{ busyReason, blocked, saving, following \}\)/);
  // 말씨 기준(docs/glossary.md): '안 씀' → '사용 안 함'
  assert.match(setup, /\{ id: 'none', icon: 'none', label: '사용 안 함', note: '내가 직접 답해요', on: !usesAi, divider: true, disabled: saving \|\| archived \|\| \(usesAi && !!busyReason\) \}/);
  // 채팅방 봇의 칸은 채널 입력칸의 내 봇 칩(BotChip.jsx)이 열고, 작업 공간 패널에는 봇 칩이 없음(작업 공간 플랫폼·모델만)
  assert.doesNotMatch(panel, /AiSwitch|AiSetupMenu|openNonce/);
  // ‘내 역할과 AI’ 창으로 보내는 링크는 없음. 봇 창은 플랫폼·모델만(역할은 채널 정보, 폴더·스위치는 작업 공간 패널, agentSettingsUi.test.mjs)
  assert.doesNotMatch(panel + setup, /‘내 역할과 AI’에서|onOpenJoin/);
  for (const part of ['<Head label="내 역할"', '<Head label="참고 폴더"', '<Head label="추가 폴더"', '공유하기 전에 내가 확인']) assert.ok(!setup.includes(part), part);
  // 폴더는 메인 프로세스의 고르기 창·확인 창을 그대로 거침(화면이 경로를 글자로 넘기지 않음)
  const folderPick = readFileSync(new URL('../src/components/FolderPick.jsx', import.meta.url), 'utf8');
  assert.match(folderPick, /const p = await window\.room\.pickFolder\(\);\n\s*return p \? window\.room\.setFolder\(roomId, p, false\) : null;/);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const dialogs = readFileSync(new URL('../src/dialogs/RoomDialogs.jsx', import.meta.url), 'utf8');
  const { saveMine } = await import('../src/lib/roomAi.js');
  const calls = [];
  await saveMine({ api: (...args) => calls.push(args), markAiChosen: id => calls.push(id) }, 2, { ai: 'codex' });
  assert.deepEqual(calls, [['POST', '/api/rooms/2/join', { role: '', ai: 'codex' }], 2]);
  // 봇 플랫폼은 머리글 봇 칩에서만 저장해요(흐름 시작 창은 작업 공간 플랫폼을 보여 주기만 하고 봇을 바꾸지 않음, flowAgentGate.test.mjs).
  assert.match(app, /onMine=\{snap\.room\.archived \? undefined : async \(mine\) => \{\n\s*await saveMine\(window\.room, snap\.room\.id, mine\);\n\s*await Promise\.all\(\[reloadHere\(snap\.room\.id\), loadRooms\(\)\]\);/);
  // 분할 화면 미리보기 칸의 봇 칩(previewChat)은 누를 수 없는 모양뿐이라 저장하지 않음(NOOP_ASYNC)
  assert.match(app, /botChip: s\.me \? <BotChip [^\n]*onMine=\{s\.room\.archived \? undefined : NOOP_ASYNC\} onFollow=\{NOOP_ASYNC\}/);
  assert.equal((app.match(/onMine=(?!\{s\.room\.archived \? undefined : NOOP_ASYNC\})/g) || []).length, 1, 'only the bot chip saves the bot platform');
  assert.doesNotMatch(app + dialogs, /JoinDialog|BrowseDialog|들어가기<\/button>/);
  assert.equal((app + dialogs + panel + setup).match(/\/join`/g), null, 'join 요청은 saveMine 한 곳에서만');
  // 봇이 필요한 동작('join')은 창을 띄우지 않고 머리글 내 봇 칩의 선택 창을 펼침(방 메뉴의 내 역할·진행 줄의 정하기는 채널 정보·작업 공간으로)
  assert.match(app, /if \(type === 'join'\) \{\n\s*if \(!snapRef\.current\?\.me\) return;\n\s*setAiSetup\(Date\.now\(\)\);[^\n]*\n\s*return;/);
  assert.match(app, /<BotChip key=\{snap\.room\.id\} snap=\{snap\} prefs=\{prefs\} features=\{user\.features\}[\s\S]*?openNonce=\{aiSetup\} closeNonce=\{aiSetupClose\} onSetupClose=\{\(\) => settleAiWait\(true\)\}/);
  assert.equal((app.match(/setOverlay\(\{ type: 'join' \}\)|type: kind === 'guide' \? 'roomSettings' : 'join'/g) || []).length, 0);
});

test('화면: 승인 방식 단추·메뉴(제목만, 도움말 없음)·전체 접근 확인 창', () => {
  // 모델·승인 방식 줄은 채널의 내 AI 창과 홈의 세션이 함께 쓰는 공통 부품(AiChat.jsx)에 있음
  const src = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(src, /className=\{`picker mode-picker/); // 모델 줄의 따로 된 단추(지금 모드 이름)
  assert.match(src, /<div className="mode-head"><span className="menu-label">승인 방식<\/span><\/div>/); // 메뉴 머리는 제목만
  assert.doesNotMatch(src, /HelpTip|MODE_HELP|SCOPE_HELP/);
  // 전체 접근은 메인 프로세스가 저장할 때 확인 창을 띄움(화면에는 확인 창을 따로 두지 않아 두 번 묻지 않음). 거절하면 알림 없이 되돌림
  assert.doesNotMatch(src, /setAskFull/);
  assert.match(src, /if \(e\.code !== 'cancelled'\) onToast\(e\.message, null, 'error'\)/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  // 견주는 값은 그 세션의 지금 값(세션별 설정, 없으면 AI 별 전역값)
  assert.match(main, /if \(fullAccessNeedsConfirm\(ai, patch, \{ scoped: !!scope, own: scopeOwn\(scope, ai\), global: storedAiOptions\(store\.get\('prefs'\) \|\| \{\}, ai\) \}\)\) \{\n(?:\s*\/\/.*\n)*\s*const q = fullAccessQuestion\(ai\);\n\s*fullAccessAsk\[ai\] \|\|= confirmBox\(\{ message: q\.ask \}\)/);
  assert.match(main, /const answer = await fullAccessAsk\[ai\];/); // 떠 있는 동안 또 오면 같은 창의 답을 기다림(두 번 뜨지 않음)
  // 확인 창 글은 aiOptions.mjs 의 fullAccessQuestion(Claude·Codex·ACP 에이전트)
  assert.match(fullAccessQuestion('claude').ask, /Claude Code 승인 방식을 ‘묻지 않기’로 바꿀까요\?/);
  assert.match(fullAccessQuestion('kiro').ask, /Kiro 승인 방식을 ‘묻지 않기’로 바꿀까요\?/);
});

test('Claude 실행 옵션: 강도·생각 끄기·빠른 모드는 모든 모드에, 승인 방식은 내 대화·흐름 작업에서만', () => {
  const opts = { effort: 'high', speed: 'fast', thinking: 'off', permission: 'plan' };
  assert.deepEqual(claudeRunOptions(opts, 'chat'), { effort: 'high', thinking: { type: 'disabled' }, fastMode: true, permissionMode: 'plan' });
  assert.equal(claudeRunOptions(opts, 'question').permissionMode, undefined);
  assert.deepEqual(claudeRunOptions({}, 'chat'), {});
  // 고른 승인 방식이 그대로 permissionMode 로(내 설정보다 먼저). 질문 조사·요약은 늘 기본
  for (const m of ['default', 'acceptEdits', 'auto', 'plan']) {
    assert.equal(claudeOptions({ mode: 'chat', cwd: '/w', system: 's', aiOptions: { permission: m }, userMode: 'acceptEdits' }).permissionMode, m, m);
    for (const iso of ['question', 'question-own', 'summary']) assert.equal(claudeOptions({ mode: iso, cwd: '/w', system: 's', aiOptions: { permission: m } }).permissionMode, 'default', `${iso} ${m}`);
  }
  // 흐름 작업도 고른 승인 방식을 따르되 계획 모드는 매번 묻기
  assert.deepEqual(['default', 'acceptEdits', 'auto', 'plan'].map((m) => claudeOptions({ mode: 'chat', cwd: '/w', system: 's', aiOptions: { permission: m }, work: true }).permissionMode), ['default', 'acceptEdits', 'auto', 'default']);
  assert.equal(claudeOptions({ mode: 'chat', cwd: '/w', system: 's', aiOptions: { permission: 'auto' } }).allowDangerouslySkipPermissions, undefined);
  // 모든 권한 건너뛰기: Claude Code 모드 그대로 넘기고 SDK 가 요구하는 표시를 함께(고른 것·내 설정 모두). 질문 조사는 그대로 기본
  const bypass = claudeOptions({ mode: 'chat', cwd: '/w', system: 's', aiOptions: { permission: 'bypassPermissions' } });
  assert.deepEqual([bypass.permissionMode, bypass.allowDangerouslySkipPermissions], ['bypassPermissions', true]);
  assert.equal(claudeOptions({ mode: 'chat', cwd: '/w', system: 's', userMode: 'bypassPermissions' }).permissionMode, 'bypassPermissions');
  assert.deepEqual([claudeOptions({ mode: 'question', cwd: '/w', system: 's', aiOptions: { permission: 'bypassPermissions' } }).permissionMode, claudeOptions({ mode: 'question', cwd: '/w', system: 's', aiOptions: { permission: 'bypassPermissions' } }).allowDangerouslySkipPermissions], ['default', undefined]);
  const chat = claudeOptions({ mode: 'chat', cwd: '/w', system: 's', aiOptions: opts });
  assert.equal(chat.effort, 'high');
  assert.deepEqual(chat.thinking, { type: 'disabled' });
  assert.deepEqual(chat.settings, { fastMode: true, autoContinueAtUsageLimit: false });
  assert.equal(chat.permissionMode, 'plan');
  assert.deepEqual(chat.settingSources, ['user', 'project', 'local']); // 내 설정 그대로
  // 질문 조사: 같은 강도·속도를 쓰되 격리 설정과 권한 흐름은 그대로
  const q = claudeOptions({ mode: 'question', cwd: '/w', system: 's', aiOptions: opts });
  assert.equal(q.permissionMode, 'default');
  assert.equal(q.effort, 'high');
  assert.equal(q.settings.fastMode, true);
  assert.equal(q.settings.autoMemoryEnabled, false);
  assert.ok(q.settings.permissions.deny.length > 0);
  assert.deepEqual(q.settingSources, []);
  const own = claudeOptions({ mode: 'question-own', cwd: '/w', system: 's', aiOptions: opts });
  assert.equal(own.permissionMode, 'default');
  assert.ok(own.settings.permissions.deny.length > 0 && own.settings.fastMode === true);
  // 설정이 없으면 예전과 같은 옵션
  const plain = claudeOptions({ mode: 'chat', cwd: '/w', system: 's' });
  assert.deepEqual(plain.settings, { autoContinueAtUsageLimit: false }); // 한도 뒤 이어 가기는 앱이 함(limitWait.mjs)
  assert.equal(plain.effort, undefined);
});

test('Codex 실행 옵션: config 와 serviceTier 로 넘기고, 격리 설정을 덮어쓰지 않음', () => {
  const opts = { effort: 'high', speed: 'priority', summary: 'concise', verbosity: 'low' };
  assert.deepEqual(codexRunOptions(opts), { config: { model_reasoning_effort: 'high', model_reasoning_summary: 'concise', model_verbosity: 'low' }, serviceTier: 'priority' });
  assert.deepEqual(codexRunOptions({}), { config: {} });
  const chat = codexThreadOptions({ mode: 'chat', cwd: '/w', system: 's', model: 'gpt-6-luna', aiOptions: opts });
  assert.equal(chat.serviceTier, 'priority');
  assert.equal(chat.config.model_reasoning_effort, 'high');
  assert.equal(chat.config.default_permissions, undefined); // 내 Codex 설정 따르기: 앱이 범위를 정하지 않음
  // 내 대화의 프리셋은 Codex 의 샌드박스·승인 방식 그대로(앱의 권한 프로필로 읽기 범위를 좁히지 않음)
  for (const [approval, sandbox, policy] of [['read-only', 'read-only', 'on-request'], ['auto', 'workspace-write', 'on-request'], ['full-access', 'danger-full-access', 'never']]) {
    const o = codexThreadOptions({ mode: 'chat', cwd: '/w', system: 's', aiOptions: { ...opts, approval } });
    assert.deepEqual([o.sandbox, o.approvalPolicy, o.config.default_permissions, o.config.permissions], [sandbox, policy, undefined, undefined], approval);
  }
  // 작업 흐름(내가 승인한 할 일)은 그대로 앱의 쓰기 프로필
  assert.equal(codexThreadOptions({ mode: 'chat', work: true, cwd: '/w', system: 's', aiOptions: { approval: 'full-access' } }).config.default_permissions, 'ohabout');
  const q = codexThreadOptions({ mode: 'question', cwd: '/w', system: 's', aiOptions: opts, extras: { mcpServers: ['a'] } });
  assert.equal(q.config.model_verbosity, 'low');
  assert.equal(q.approvalPolicy, 'never');
  assert.deepEqual(q.config.mcp_servers, { a: { enabled: false } });
  assert.equal(codexThreadOptions({ mode: 'chat', cwd: '/w', system: 's' }).serviceTier, undefined);
});

test('실행할 때의 AI 설정: 모델 목록이 있으면 맞추고, 목록을 일시적으로 못 읽으면 저장한 값을 유지', () => {
  const saved = { model: 'claude-sonnet-4-6', effort: 'xhigh', speed: 'fast', thinking: 'off', permission: 'plan' };
  assert.equal(runAiOptions('codex', { approval: 'auto' }, null).approval, 'auto'); // 승인 방식은 모델 목록과 상관없이 그대로
  // 맞춘 뒤 모델에 맞지 않게 된 강도는 고르지 않음('')으로 두고 보내지 않아요(Claude Code 가 정함, 'low' 를 지어내지 않음)
  assert.deepEqual(runAiOptions('claude', saved, CLAUDE_MODELS), normalizeAiOptions('claude', saved, CLAUDE_MODELS));
  assert.equal(runAiOptions('claude', saved, CLAUDE_MODELS).effort, '');
  assert.equal(runAiOptions('claude', saved, CLAUDE_MODELS).speed, ''); // 이 모델은 빠른 모드를 지원하지 않음
  assert.deepEqual(runAiOptions('claude', saved, null), saved);
  assert.deepEqual(runAiOptions('codex', { model: 'gpt-6-luna', effort: 'ultra', speed: 'priority', summary: 'concise' }, []), { model: 'gpt-6-luna', effort: 'ultra', speed: 'priority', summary: 'concise', verbosity: '', approval: '', collab: '' }); // 고르지 않은 승인 방식은 '' 그대로(내 Codex 설정대로)
});

test('AI 고르는 줄: 쓸 수 있는 것에는 글이 없고, 쓸 수 없거나 모르는 것에만 까닭을 적어요', async () => {
  const { aiCheckLabel, aiPickNote } = await import('../src/lib/format.js');
  const note = (info) => aiPickNote(aiCheckLabel(info, 'Codex'));
  assert.deepEqual([{ available: true }, { available: false }, { available: true, login: 'needed' }, { available: true, login: 'unknown' }, { connected: false }, null].map(note),
    ['', '설치 필요', '로그인 필요', '로그인 확인 불가', '연결 안 됨', '확인 중']);
  const rows = readFileSync(new URL('../src/components/PlatformRows.jsx', import.meta.url), 'utf8');
  assert.match(rows, /note: now \? .* : aiPickNote\(s\),/, 'Mac 의 채널 봇·작업 공간·서비스 봇이 함께 쓰는 줄');
});
