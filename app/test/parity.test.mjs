// 내 AI 를 Claude Code·Codex 처럼: 앱 명령 목록(플랫폼별), Codex 명령의 요청 글, 지침 파일 찾기, 세션별 설정, 사용량, 되감기 범위
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appSlashItems, findAppCommand, mergeSlashItems, filterSlashItems, opPrompt, CODEX_INIT_PROMPT, claudeSlashItems, findRunnable } from '../electron/aiCommands.mjs';
import { memoryCandidates, memoryList, memoryPath } from '../electron/memoryFiles.mjs';
import { scopedAiOptions, prefsWithAiOptions, storedAiOptions, rememberedAfterSave, fullAccessNeedsConfirm } from '../electron/aiOptions.mjs';
import { readFileSync } from 'node:fs';
import { claudeTokens } from '../electron/ai/claude.mjs';
import { codexTokens } from '../electron/ai/codex.mjs';
import { usageLabel, usageLine, usagePercent, usageTone } from '../src/lib/aiUsage.js';
import { rewindPlan, rewindable, rewindFileCount, claudeForkPoint, REWOUND_LINE } from '../electron/rewind.mjs';
import { opRequest, mentionQuery } from '../electron/ipcGuard.mjs';

test('앱 명령: 플랫폼마다 있는 것만, 홈에서만 갈래 만들기, 이름·다른 이름으로 찾기', () => {
  const claude = appSlashItems('claude').map((i) => i.name);
  const codex = appSlashItems('codex').map((i) => i.name);
  assert.deepEqual(claude, ['clear', 'model', 'permissions', 'resume', 'status', 'effort', 'fast', 'plan', 'memory', 'mcp', 'export', 'btw', 'tasks']);
  assert.deepEqual(codex, ['new', 'model', 'approvals', 'resume', 'status', 'compact', 'review', 'init', 'fast', 'plan', 'goal', 'memory', 'mcp', 'export', 'side', 'ps', 'stop']);
  assert.ok(appSlashItems('claude', { home: true }).some((i) => i.name === 'fork'));
  assert.ok(!claude.includes('compact'), 'Claude 의 /compact 는 Claude Code 가 처리');
  const items = appSlashItems('codex');
  assert.equal(findAppCommand(items, 'clear').name, 'new');
  assert.equal(findAppCommand(items, 'permissions').act, 'mode');
  assert.equal(findAppCommand(items, 'review').op, 'review');
  assert.equal(findAppCommand(items, 'nope'), null);
  assert.equal(findRunnable(items, 'model'), null, '앱 명령은 플랫폼으로 보내는 명령이 아님');
});

test('목록 합치기: 앱 명령과 이름이 겹치는 플랫폼 명령은 앱 것만, 묶음 차례 유지', () => {
  const sdk = claudeSlashItems([{ name: 'compact', description: 'c', builtin: true }, { name: 'status', description: '플랫폼 것', builtin: false }, { name: 'my-skill', description: 's' }], [{ name: 'gh', status: 'connected' }]);
  const all = mergeSlashItems([], [...appSlashItems('claude'), ...sdk]);
  const status = all.filter((i) => i.name === 'status');
  assert.equal(status.length, 1);
  assert.equal(status[0].kind, 'app');
  assert.ok(all.some((i) => i.name === 'compact' && i.kind === 'command'));
  assert.deepEqual(filterSlashItems(all, 'mod').map((i) => i.name), ['model']);
});

test('Codex 명령의 요청 글', () => {
  assert.equal(opPrompt('compact', '/compact'), '');
  assert.equal(opPrompt('review', '/review 보안만 봐 줘'), '보안만 봐 줘');
  assert.equal(opPrompt('review', '/review'), '');
  assert.equal(opPrompt('init', '/init'), CODEX_INIT_PROMPT);
  assert.ok(opPrompt('init', '/init 한국어로').endsWith('덧붙인 말: 한국어로'));
  assert.equal(opRequest({ op: 'review' }), 'review');
  assert.equal(opRequest({}), '');
  assert.throws(() => opRequest({ op: 'rm' }), /명령 이름/);
  assert.equal(mentionQuery('src/a'), 'src/a');
  assert.throws(() => mentionQuery('a\nb'), /검색할 글자/);
  assert.throws(() => mentionQuery({}), /검색할 글자/);
});

test('지침 파일: 정해진 이름만, 바로 가기·폴더는 없는 것으로', () => {
  const home = mkdtempSync(join(tmpdir(), 'mem-home-'));
  const cwd = join(home, 'work');
  try {
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(join(cwd, 'CLAUDE.md'), '# 규칙');
    symlinkSync(join(home, 'secret.txt'), join(cwd, 'CLAUDE.local.md'));
    mkdirSync(join(cwd, '.claude', 'CLAUDE.md'));
    writeFileSync(join(home, '.claude', 'CLAUDE.md'), '# 내 규칙');
    const env = {};
    const list = memoryList('claude', cwd, { home, env });
    assert.deepEqual(list.map((f) => [f.label, f.scope, f.exists, f.rel]), [
      ['CLAUDE.md', 'project', true, 'CLAUDE.md'], ['CLAUDE.local.md', 'project', false, 'CLAUDE.local.md'], ['.claude/CLAUDE.md', 'project', false, '.claude/CLAUDE.md'], ['~/.claude/CLAUDE.md', 'user', true, ''],
    ]);
    assert.equal(memoryPath('claude', cwd, 0, { home, env }), join(cwd, 'CLAUDE.md'));
    assert.throws(() => memoryPath('claude', cwd, 1, { home, env }), /그 파일이 없어요/);
    assert.throws(() => memoryPath('claude', cwd, 99, { home, env }), /그 파일이 없어요/);
    assert.deepEqual(memoryCandidates('codex', cwd, { home, env: { CODEX_HOME: '/x/codex' } }).map((c) => c.path), [join(cwd, 'AGENTS.md'), join(cwd, 'AGENTS.override.md'), '/x/codex/AGENTS.md']);
    assert.deepEqual(memoryCandidates('codex', '', { home, env }).map((c) => c.scope), ['user'], '폴더를 못 쓰면 내 설정 파일만');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('세션별 설정: 그 세션에 기억한 값, 없거나 깨졌으면 AI 별 전역값', () => {
  const prefs = prefsWithAiOptions({}, 'claude', { model: 'opus', effort: 'high', speed: '', thinking: '', permission: 'acceptEdits' });
  assert.equal(scopedAiOptions(prefs, 'claude', undefined).model, 'opus');
  assert.equal(scopedAiOptions(prefs, 'claude', { model: 'sonnet', permission: 'plan' }).permission, 'plan');
  // 승인 방식만 적힌 세션은 모델 등은 전역값을 따름
  assert.deepEqual([scopedAiOptions(prefs, 'claude', { permission: 'default' }).model, scopedAiOptions(prefs, 'claude', { permission: 'default' }).permission], ['opus', 'default']);
  assert.equal(scopedAiOptions(prefs, 'claude', { model: '' }).model, '', '세션이 기본 모델을 고른 것도 지킴');
  assert.equal(scopedAiOptions(prefs, 'claude', { permission: 'bypassPermissions' }).permission, 'bypassPermissions', '모든 권한 건너뛰기도 Claude Code 모드라 그 세션의 값으로');
  assert.equal(scopedAiOptions(prefs, 'claude', { permission: 'weird' }).permission, 'acceptEdits', '모르는 값은 전역값으로');
  assert.equal(scopedAiOptions(prefs, 'claude', 'x').model, 'opus');
});

test('사용량: 토큰·비용 모으기와 한 줄', () => {
  const t = claudeTokens({ total_cost_usd: 0.01234567, modelUsage: { a: { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 900, cacheCreationInputTokens: 5 }, b: { inputTokens: 10, outputTokens: 2 } } });
  assert.deepEqual(t, { input: 110, output: 22, cacheRead: 900, cacheWrite: 5, cost: 0.012346 });
  assert.deepEqual(codexTokens({ inputTokens: 5, outputTokens: 3, cachedInputTokens: 2, reasoningOutputTokens: 1 }), { input: 5, output: 3, cacheRead: 2, cacheWrite: 0, reasoning: 1 });
  assert.equal(usageLine({ ...t }), '입력 110 · 출력 22 · 캐시 읽기 900 · 캐시 쓰기 5 · 약 $0.01');
  assert.equal(usageLine({ input: 1, cost: 0.0012 }), '입력 1 · 약 $0.0012');
  assert.equal(usagePercent({ used: 150, window: 100 }), 100);
  assert.equal(usagePercent({ used: 1 }), 0);
  assert.equal(usageLabel({ used: 27, input: 16, output: 11 }), '이 요청에서 27 토큰');
  assert.equal(usageLabel({ used: 150, window: 200 }), '기록 길이 75%');
  assert.deepEqual([usageTone({ used: 95, window: 100 }), usageTone({ used: 75, window: 100 }), usageTone({ used: 5, window: 100 })], ['danger', 'warn', '']);
});

test('되감기 범위: 고른 말부터 끝까지, 답 줄에 적힌 자리, 되돌릴 파일은 뒤의 것부터', () => {
  const entries = [
    { id: 'm1', type: 'me', text: '첫 말' },
    { id: 'a1', type: 'ai', rewind: { ai: 'claude', sid: 's1', ref: 'u1', me: 'm1' }, undo: { id: 'k1', files: ['a.js'] } },
    { id: 'm2', type: 'me', text: '둘째 말' },
    { id: 'a2', type: 'ai', rewind: { ai: 'claude', sid: 's1', ref: 'u2', me: 'm2' }, undo: { id: 'k2', files: ['b.js', 'c.js'] } },
    { id: 'm3', type: 'me', text: '셋째', steered: true },
    { id: 'a3', type: 'ai', undo: { id: 'k3', files: ['d.js'], done: true } },
  ];
  const p = rewindPlan(entries, 'm1');
  assert.deepEqual(p.rewind, { ai: 'claude', sid: 's1', ref: 'u1', me: 'm1' });
  assert.deepEqual(p.ids, ['m1', 'a1', 'm2', 'a2', 'm3', 'a3']);
  assert.deepEqual(p.undos.map((u) => u.id), ['k2', 'k1'], '되돌린 것은 빼고 뒤의 것부터');
  assert.equal(rewindFileCount(entries, 'm2'), 2);
  assert.deepEqual([...rewindable(entries)], ['m1', 'm2']);
  // 끝난 앞 작업의 말에는 보이지 않음(눌러도 되감을 수 없음): 다른 세션·끝낸 줄 앞. 플랫폼마다 따로, 되감아 새 세션으로 이어진 앞의 말은 그대로
  const turn = (n, ai, sid, x) => ({ id: `a${n}`, type: 'ai', rewind: { ai, sid, ref: `r${n}`, me: `m${n}` }, ...x });
  const line = (x) => ({ id: 'l', type: 'session', text: '', ...x });
  assert.deepEqual([...rewindable([turn(1, 'claude', 's1'), turn(2, 'codex', 'c1'), turn(3, 'claude', 's2')])].sort(), ['m2', 'm3']);
  assert.deepEqual([...rewindable([turn(1, 'claude', 's1'), { id: 'h', type: 'ai', adopted: true, transcript: { ai: 'claude', sid: 's9' } }])], [], '가져온 작업이 지금 것');
  assert.deepEqual([...rewindable([turn(1, 'claude', 's1'), turn(2, 'codex', 'c1'), line({ fresh: 'claude' })])], ['m2'], '새 작업 시작');
  assert.deepEqual([...rewindable([turn(1, 'claude', 's1'), turn(2, 'codex', 'c1'), line({ fresh: 'all' }), turn(3, 'claude', 's3')])], ['m3'], '작업 공간 끝내기');
  assert.deepEqual([...rewindable([turn(1, 'claude', 's2'), turn(2, 'claude', 's1', { rewound: true })])], ['m1'], '되감은 줄은 옛 세션');
  assert.throws(() => rewindPlan(entries, 'm3'), /다시 할 수 없어요/, '답 줄에 자리가 없는 말(이어 넣은 말)');
  assert.throws(() => rewindPlan(entries, 'a1'), /다시 할 수 없어요/);
  assert.throws(() => rewindPlan(entries, 'zz'), /찾지 못했어요/);
  assert.throws(() => rewindPlan([{ ...entries[0], rewound: true }, entries[1]], 'm1'), /다시 할 수 없어요/);
  assert.deepEqual(claudeForkPoint([{ uuid: 'u0' }, { uuid: 'x' }, { uuid: 'u1' }], 'u1'), { upTo: 'x' });
  assert.deepEqual(claudeForkPoint([{ uuid: 'u1' }], 'u1'), { first: true });
  assert.equal(claudeForkPoint([{ uuid: 'a' }], 'u1'), null);
  assert.equal(REWOUND_LINE('  여러 줄\n말 '), '‘여러 줄 말’부터 다시 시작해요.');
});

test('세션 범위 저장: 그 세션에 저장하고 플랫폼마다 마지막으로 고른 값을 기억(전체 접근·모든 권한 건너뛰기는 빼고), 전체 접근 확인은 그 세션에 적힌 값으로', () => {
  const prefs = prefsWithAiOptions({}, 'codex', { model: 'gpt-5', effort: '', speed: '', summary: '', verbosity: '', approval: 'read-only' });
  const chosen = { model: 'gpt-5-mini', effort: 'high', speed: '', summary: 'concise', verbosity: '', approval: 'full-access', collab: 'plan' };
  const g = rememberedAfterSave(prefs, 'codex', chosen);
  assert.deepEqual([g.model, g.effort, g.summary, g.approval, g.collab], ['gpt-5-mini', 'high', 'concise', 'read-only', 'plan'], '모델·추론 강도·켜고 끈 설정은 기억하고 전체 접근은 앞서 기억한 값');
  assert.equal(rememberedAfterSave(prefs, 'codex', { ...chosen, approval: 'auto' }).approval, 'auto');
  const c = rememberedAfterSave(prefsWithAiOptions({}, 'claude', { model: 'claude-fable-5-2', permission: 'acceptEdits' }), 'claude', { model: 'haiku', effort: 'low', permission: 'bypassPermissions' });
  assert.deepEqual([c.model, c.effort, c.permission], ['haiku', 'low', 'acceptEdits']);
  // 옛 기본값이 이미 넓은 방식이었으면(예전 설정에서 확인 창을 거쳐 정함) 그대로 둬요(옮겨 심은 값이 바뀌지 않게).
  assert.equal(rememberedAfterSave(prefsWithAiOptions({}, 'claude', { permission: 'bypassPermissions' }), 'claude', { permission: 'bypassPermissions' }).permission, 'bypassPermissions');
  assert.equal(storedAiOptions(prefsWithAiOptions(prefs, 'codex', g), 'codex').approval, 'read-only');
  // 확인 창: 세션 범위는 그 세션에 적힌 값으로만(전역이 전체 접근이어도 세션이 고른 적 없으면 물음)
  const full = { approval: 'full-access' };
  assert.equal(fullAccessNeedsConfirm('codex', full, { scoped: true, own: undefined, global: { approval: 'full-access' } }), true);
  assert.equal(fullAccessNeedsConfirm('codex', full, { scoped: true, own: { approval: 'full-access' } }), false);
  assert.equal(fullAccessNeedsConfirm('codex', full, { scoped: false, global: { approval: 'read-only' } }), true);
  assert.equal(fullAccessNeedsConfirm('codex', full, { scoped: false, global: { approval: 'full-access' } }), false);
  assert.equal(fullAccessNeedsConfirm('codex', { approval: 'auto' }, {}), false);
  assert.equal(fullAccessNeedsConfirm('claude', full, {}), false);
  // 메인: 범위가 있으면 그 범위에만 저장하고 전역은 승인 방식을 뺀 값만, 범위는 있는 세션·내가 구성원인 채널만
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(scope\) \{\n\s*await saveScopeOptions\(scope, ai, options\);\n\s*rememberOptions\(ai, scope, options\);\n\s*\} else store\.set\('prefs', prefsWithAiOptions\(store\.get\('prefs'\) \|\| \{\}, ai, options\)\);/);
  assert.match(main, /function rememberOptions\(ai, scope, picked\) \{\n\s*if \(scope\?\.use === 'bot'\) return;/, '채널 봇 칸은 기억하지 않음');
  const solo = readFileSync(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8');
  assert.match(solo, /const options = \{ \.\.\.scopedAiOptions\(this\.orch\.prefs\(\), ai, null\), \.\.\.\(model \? \{ model \} : \{\}\) \};/, '새 작업은 기억한 값을 모두 그 작업 칸에 적고 시작');
  // 연결한 모델(llm)의 참여 채널 범위(llmJoinedRooms)를 없애 모두 myRooms(찾기 색인 + 화면이 받은 채널 목록)로 확인합니다.
  assert.equal((main.match(/const scope = aiOptionScope\(ai, rawScope, soloStore, myRooms\);/g) || []).length, 3, '모델 조회·저장·ACP 목록 받기에서 동일한 범위 검사를 적용');
});

test('지침 파일: 폴더 안 폴더가 바로 가기로 밖을 가리키면 그 안의 파일은 없는 것으로, 채널 쪽 통로는 로그인 확인', () => {
  const home = mkdtempSync(join(tmpdir(), 'mem-real-'));
  const cwd = join(home, 'work');
  const outside = join(home, 'outside');
  try {
    mkdirSync(cwd, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'CLAUDE.md'), '밖');
    symlinkSync(outside, join(cwd, '.claude'));
    const list = memoryList('claude', cwd, { home, env: {} });
    assert.equal(list.find((f) => f.label === '.claude/CLAUDE.md').exists, false);
    assert.throws(() => memoryPath('claude', cwd, 2, { home, env: {} }), /그 파일이 없어요/);
    const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /handle\('ai:memory', \(rawRoom, rawAi\) => \{ needUser\(\);/);
    assert.match(main, /handle\('ai:memoryOpen', async \(rawRoom, rawAi, id\) => \{\n\s*needUser\(\);/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
