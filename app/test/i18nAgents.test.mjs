// 에이전트 어댑터(electron/ai)가 화면에 내는 글: 영어에서는 한글이 없고, 한국어는 예전 글과 같아요.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setLocale, t, koT } from '../core/i18n/index.mjs';
import { friendlyAiError, limitTime } from '../electron/aiError.mjs';
import { ownError } from '../electron/ai/ownError.mjs';
import { sayProgress, sayText } from '../electron/ai/progressInfo.mjs';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';
import { koSettings, koModels, koOptionName } from '../electron/ai/acpKo.mjs';
import { acpSettings } from '../electron/ai/acpOptions.mjs';
import { ACP_SHAPES } from './fixtures/acp-shapes.mjs';
import { claudeTurn, toolStep, toolLabel, toolKey, showHookEvent, MCP_REMEMBER, guardReason } from '../electron/ai/claude.mjs';
import { ruleText, suggestionText, claudeRuleChoice, codexRuleChoice, DEST_LABEL } from '../electron/ai/permissionRules.mjs';
import { elicitContent } from '../electron/ai/elicit.mjs';
import { AcpPool, elicitQuestions, elicitAnswers, loginHint, describePermission, toolLook } from '../electron/ai/acp.mjs';
import { shellStatus, clipShell, shellContext } from '../electron/ai/shell.mjs';
import { clipOutput, finalParts, timedOutNote } from '../electron/ai/feed.mjs';
import { imageBytes } from '../electron/ai/aiStore.mjs';
import { outputCollector } from '../electron/ai/shellText.mjs';
import { codexPlanChoices, threadScopeProblem, showCodexEvent } from '../electron/ai/codex.mjs';

const require = createRequire(import.meta.url);
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
afterEach(() => setLocale('ko'));

const FIELD = { key: 'k', label: 'Name', type: 'string', required: true };
const LONG = 'x'.repeat(9000);
/** 지금 언어에서 화면에 나오는 글 모음 */
function shown() {
  const out = [];
  for (const [agent, shape] of Object.entries(ACP_SHAPES)) {
    for (const s of koSettings(agent, acpSettings(shape))) {
      out.push(s.name, s.description || '');
      for (const o of s.options || []) out.push(o.name, o.description || '');
    }
  }
  out.push(...koModels('kiro', [{ id: 'auto', name: 'auto', description: 'Models chosen by task for optimal usage and consistent quality' }, { id: 'x', name: 'x', description: 'Experimental preview of X' }, { id: 'y', name: 'y', description: 'The latest Y model' }, { id: 'z', name: 'z', description: 'Z model' }]).map((m) => m.description));
  out.push(koOptionName('kiro', { id: 'mode', category: 'mode' }, 'vibe'));
  for (const n of ['Read', 'Grep', 'Bash', 'Edit', 'mcp__srv__x', 'WebFetch', 'Task', 'Foo']) out.push(toolLabel(n), ...toolStep(n, { file_path: '/a/b', command: 'ls' }).slice(0, 1));
  out.push(MCP_REMEMBER.rememberLabel, MCP_REMEMBER.rememberTip, guardReason());
  for (const r of [{ toolName: 'Bash', ruleContent: '' }, { toolName: 'Bash', ruleContent: 'npm test:*' }, { toolName: 'Bash', ruleContent: 'ls' }, { toolName: 'Read', ruleContent: 'a' }, { toolName: 'Read' },
    { toolName: 'Edit', ruleContent: 'a' }, { toolName: 'Write' }, { toolName: 'WebFetch', ruleContent: 'domain:a.com' }, { toolName: 'WebFetch' }, { toolName: 'WebSearch' },
    { toolName: 'mcp__s__n' }, { toolName: 'mcp__s' }, { toolName: 'Foo' }, { toolName: 'Foo', ruleContent: 'x' }]) out.push(ruleText(r));
  out.push(suggestionText({ type: 'addDirectories', directories: ['/x'] }), suggestionText({ type: 'setMode', mode: 'acceptEdits' }));
  out.push(claudeRuleChoice([{ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Bash', ruleContent: 'ls:*' }], destination: 'localSettings' }]).label);
  out.push(codexRuleChoice({ proposedExecpolicyAmendment: ['git', 'status'] }).label);
  out.push(...Object.keys(DEST_LABEL).map((k) => DEST_LABEL[k]));
  const f = (o) => elicitContent([{ ...FIELD, ...o }], { k: o.value }).error;
  out.push(f({ value: undefined }), f({ value: 'a', minLength: 3 }), f({ value: 'abc', maxLength: 1 }), f({ value: 'a', format: 'email' }), f({ value: 'a', format: 'uri' }),
    f({ type: 'integer', value: '1.5' }), f({ type: 'number', value: 'x' }), f({ type: 'number', value: 9, max: 2 }), f({ type: 'select', value: 'z', options: [{ value: 'a' }] }),
    f({ type: 'multi', value: ['a'], min: 2, options: [{ value: 'a' }] }));
  out.push(...elicitQuestions([{ key: 'b', label: 'B', type: 'boolean' }]).flatMap((q) => q.options.map((o) => o.label)), ...elicitQuestions([], 'm').flatMap((q) => q.options.map((o) => o.label)));
  out.push(elicitAnswers([{ key: 'b', label: 'B', type: 'boolean' }], { b: true }).b, elicitAnswers([], {})._);
  out.push(loginHint('cursor'), describePermission('cursor', { toolCall: { kind: 'execute', title: 'Run' } }).tool, describePermission('cursor', { toolCall: { kind: 'edit', content: [{ type: 'diff', path: '/a', oldText: 'a', newText: 'b' }] } }).detail, toolLook({ kind: 'read', rawInput: { path: '/a' } }).label, toolLook({ kind: 'switch_mode' }).label);
  for (const st of [{ stopped: true }, { timedOut: true }, { exitCode: 0 }, { exitCode: 2 }, { error: 'x' }]) out.push(shellStatus(st));
  out.push(clipShell(LONG), clipOutput(LONG), timedOutNote());
  out.push(...finalParts([{ kind: 'tool', status: 'running' }], '', { ended: 'timeout' }).map((p) => p.note || ''));
  try { imageBytes('nope'); } catch (e) { out.push(e.message); }
  out.push(...codexPlanChoices().flat());
  out.push(threadScopeProblem('chat', { sandbox: { type: 'dangerFullAccess' } }, { work: true, cwd: '/w', approval: 'auto' }), threadScopeProblem('chat', {}, {}));
  return out.filter((x) => typeof x === 'string');
}

test('영어: 에이전트 옵션·진행 줄·오류·승인 카드 글에 한글이 없어요', () => {
  setLocale('en');
  const list = shown();
  assert.ok(list.length > 100, `글 ${list.length}개`);
  assert.deepEqual(list.filter((s) => HANGUL.test(s)), []);
});

test('한국어: 예전 글 그대로', () => {
  setLocale('ko');
  assert.equal(toolLabel('Read'), '파일을 읽고 있어요');
  assert.equal(toolLabel('mcp__srv__x'), 'srv 도구를 쓰고 있어요');
  assert.equal(toolLabel('Foo'), 'Foo 쓰고 있어요');
  assert.deepEqual(toolStep('Bash', { command: 'ls' }).slice(0, 2), ['명령 실행', 'ls']);
  assert.equal(toolStep('Read', { file_path: '/a/b' })[0], '파일 읽기');
  assert.equal(toolStep('mcp__srv__x')[0], 'srv 도구');
  assert.equal(ruleText({ toolName: 'Bash', ruleContent: 'npm test:*' }), '‘npm test’로 시작하는 명령');
  assert.equal(ruleText({ toolName: 'Bash', ruleContent: 'ls' }), '명령 ‘ls’');
  assert.equal(ruleText({ toolName: 'mcp__s__n' }), 's의 n 도구');
  assert.equal(ruleText({ toolName: 'mcp__s' }), 's 도구 전부');
  assert.equal(ruleText({ toolName: 'Foo' }), 'Foo 도구');
  assert.equal(ruleText({ toolName: 'WebFetch', ruleContent: 'domain:a.com' }), 'a.com 웹 페이지 읽기');
  assert.equal(DEST_LABEL.session, '이 작업만');
  assert.equal(DEST_LABEL.projectSettings, '이 프로젝트(공유)');
  assert.equal(codexRuleChoice({ proposedExecpolicyAmendment: ['git', 'status'] }).label, '‘git status’로 시작하는 명령');
  assert.equal(MCP_REMEMBER.rememberLabel, '이 작업 동안 이 도구');
  assert.equal(guardReason(), '보호 파일(.git·.claude·CLAUDE.md 등)이라 늘 물어요.');
  assert.equal(elicitContent([FIELD], {}).error, '‘Name’ 칸을 채워 주세요.');
  assert.equal(elicitContent([{ ...FIELD, type: 'integer' }], { k: '1.5' }).error, '‘Name’ 칸에 정수를 입력해 주세요.');
  assert.equal(elicitContent([{ ...FIELD, type: 'number' }], { k: 'x' }).error, '‘Name’ 칸에 숫자를 입력해 주세요.');
  assert.deepEqual(elicitQuestions([{ key: 'b', label: 'B', type: 'boolean' }])[0].options, [{ label: '예' }, { label: '아니요' }]);
  assert.equal(elicitAnswers([], {})._, '확인');
  assert.equal(loginHint('cursor').includes('에 로그인이 필요해요. 터미널에서 `'), true);
  assert.equal(shellStatus({ exitCode: 3 }), '종료 코드 3');
  assert.equal(shellStatus({ stopped: true }), '멈췄어요');
  assert.equal(shellStatus({ timedOut: true }), '시간이 지나 멈췄어요');
  assert.equal(clipOutput(LONG), `${LONG.slice(0, 2000)}\n… (${(5000).toLocaleString('ko-KR')}자 생략) …\n${LONG.slice(-2000)}`);
  assert.equal(timedOutNote(), '시간이 지나 끝났어요.');
  assert.throws(() => imageBytes('nope'), /이미지 참조가 맞지 않아요\./);
  assert.deepEqual(codexPlanChoices()[1], ['plan-acceptEdits', '자동', '작업 폴더 안은 묻지 않고 고쳐요.']);
});

test('모델에게 가는 셸 맥락은 영어에서도 한국어 그대로', () => {
  setLocale('en');
  const ctx = shellContext([{ command: 'ls', output: 'x'.repeat(40000), exitCode: 0 }], 'b');
  assert.match(ctx, /담당자\(나\)가/);
  assert.match(ctx, /자 생략\) …/);
  assert.match(ctx, /\(종료 코드 0\)/);
});

test('영어에서 진행 줄은 그대로 보여 줄 수 있는 짧은 말(한국어 "~하는 중" 고치기에 걸리지 않음)', () => {
  setLocale('en');
  assert.equal(toolLabel('Read'), 'Reading files');
  assert.equal(toolLabel('mcp__srv__x'), 'Using the srv tool');
});

// ── t('agents.…') 호출이 사전의 {자리표시자}를 다 채우고 키가 있는지 소스에서 봐요.
test('electron/ai 의 t 호출: 키가 있고 자리표시자를 다 채움', () => {
  const { parse } = require('@babel/parser');
  const traverse = require('@babel/traverse').default;
  const flatten = (obj, prefix = '') => Object.entries(obj).reduce((o, [k, v]) => (v && typeof v === 'object' ? Object.assign(o, flatten(v, `${prefix}${k}.`)) : Object.assign(o, { [`${prefix}${k}`]: v })), {});
  const flat = { ko: flatten(ko), en: flatten(en) };
  const needed = (v) => (typeof v === 'string' ? [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]) : [...String(v).matchAll(/\bp\.(\w+)/g)].map((m) => m[1]));
  const dir = new URL('../electron/ai/', import.meta.url).pathname;
  const bad = [];
  let checked = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.mjs'))) {
    const ast = parse(fs.readFileSync(path.join(dir, f), 'utf8'), { sourceType: 'module' });
    traverse(ast, {
      CallExpression(p) {
        const c = p.node.callee;
        if (c.type !== 'Identifier' || !['t', 'tr', 'koT'].includes(c.name)) return;
        const [k, params] = p.node.arguments;
        if (!k || k.type !== 'StringLiteral' || !k.value.startsWith('agents.')) return;
        checked += 1;
        for (const loc of ['ko', 'en']) if (!(k.value in flat[loc])) bad.push(`${f}:${p.node.loc.start.line} ${k.value} 없음(${loc})`);
        const given = new Set((params?.properties || []).map((x) => x.key?.name ?? x.key?.value));
        for (const loc of ['ko', 'en']) for (const n of needed(flat[loc][k.value])) if (!given.has(n)) bad.push(`${f}:${p.node.loc.start.line} ${k.value} 빠진 {${n}}`);
      },
    });
  }
  assert.ok(checked > 100, `검사한 호출 ${checked}`);
  assert.deepEqual(bad, []);
});

test('I1: friendlyAiError 는 어댑터가 쓴 오류를 언어와 상관없이 그대로 보여 주고, 설치 안내는 코드로 골라 이 Mac 의 언어로 써요', () => {
  const own = [ownError(t('agents.codex.exited')), ownError(t('agents.live.busy'), { code: 'live_busy' }), ownError(t('agents.claude.forkFailed'))];
  const missing = ownError(t('agents.claude.notInstalled'), { code: 'missing' });
  setLocale('ko');
  const koOwn = own.map((e) => friendlyAiError(e, 'codex'));
  const koMissing = friendlyAiError(missing, 'claude');
  assert.match(koMissing, /설치를 확인해 주세요/);
  assert.equal(friendlyAiError(new Error('Claude Code가 설치되어 있지 않아요.'), 'claude'), koMissing, '옛 한국어 글도 같은 안내');
  setLocale('en');
  const enOwn = [ownError(t('agents.codex.exited')), ownError(t('agents.live.busy')), ownError(t('agents.claude.forkFailed'))].map((e) => friendlyAiError(e, 'codex'));
  assert.deepEqual(enOwn, ['Codex quit unexpectedly. Try again.', 'The Claude Code task is busy with something else.', "Claude Code couldn't branch the task."]);
  assert.equal(friendlyAiError(ownError(t('agents.claude.notInstalled'), { code: 'missing' }), 'claude'), "Couldn't start Claude Code. Check that it's installed.");
  assert.ok(!koOwn.some((x) => x.includes('알려 준 오류를 그대로')));
  // 공급자의 영어 원문은 그대로 "옮겨요" 문구가 붙어요
  assert.equal(friendlyAiError(new Error('weird provider failure'), 'claude'), 'Claude Code reported this error: weird provider failure');
  setLocale('ko');
  assert.match(friendlyAiError(new Error('weird provider failure'), 'claude'), /알려 준 오류를 그대로 옮겨요/);
});

test('M1: 멈춤 표시는 code 로 알아볼 수 있고 영어에서도 한글이 없어요', () => {
  setLocale('en');
  const e = new AcpPool().explainOnly(null, {}, 'cursor', { aborted: true });
  assert.equal(e.code, 'stopped');
  assert.equal(e.message, 'Stopped');
  setLocale('ko');
  assert.equal(new AcpPool().explainOnly(null, {}, 'cursor', { aborted: true }).message, '멈췄어요');
});

test('I2: 모델이 읽는 셸 출력의 자른 표시는 앱 언어와 상관없이 한국어', () => {
  setLocale('en');
  const raw = 'x'.repeat(20000);
  const display = clipShell(raw, 8000);
  assert.match(display, /characters omitted/);
  const note = clipShell(raw, 8000, koT); // orchestrator 가 다음 요청에 붙이는 쪽
  assert.match(note, /자 생략/);
  assert.doesNotMatch(shellContext([{ command: 'ls', output: note, exitCode: 0 }], 'b'), /characters omitted/);
  const c = outputCollector(1000, koT);
  c.add('y'.repeat(5000));
  assert.match(c.text(), /자 생략/);
});

test('계약: 사용 한도 오류는 code ai_limit 과 resetAt(알 때만), 멈춤은 code stopped', () => {
  const e = new Error('Claude usage limit reached, resets 3pm');
  friendlyAiError(e, 'claude');
  assert.equal(e.code, 'ai_limit');
  const msg = friendlyAiError(e, 'claude');
  assert.equal(e.resetAt, limitTime(msg).limitUntil - 60e3);
  assert.ok(e.resetAt > Date.now() - 1000 && e.resetAt <= Date.now() + 25 * 3600e3);
  const nt = new Error('rate limit exceeded');
  friendlyAiError(nt, 'codex');
  assert.equal(nt.code, 'ai_limit');
  assert.equal(nt.resetAt, undefined);
  const st = ownError('x', { code: 'stopped' });
  friendlyAiError(st, 'claude');
  assert.equal(st.code, 'stopped');
  for (const l of ['ko', 'en']) { setLocale(l); assert.equal(ownError(t('agents.stopped'), { code: 'stopped' }).code, 'stopped'); }
});

test('계약: onProgress(label, info) — info 의 key·params 로 label 을 다시 만들 수 있고 도구는 kind tool', () => {
  const calls = [];
  const cb = (label, info) => calls.push({ label, info });
  const feed = { text() {}, thinking() {}, tool() {}, note() {}, hook() {}, patch() {} };
  showHookEvent(feed, { subtype: 'hook_started', hook_name: 'h', hook_event: 'PreToolUse' }, cb);
  showCodexEvent(feed, 'item/agentMessage/delta', { delta: 'a' }, { onProgress: cb });
  showCodexEvent(feed, 'item/reasoning/summaryTextDelta', { delta: 'a' }, { onProgress: cb });
  sayProgress(cb, ...toolKey('Bash'), 'tool');
  sayProgress(cb, ...toolKey('mcp__srv__x'), 'tool');
  sayText(cb, '다시 시도하고 있어요');
  assert.ok(calls.length >= 5);
  for (const l of ['ko', 'en']) {
    setLocale(l);
    for (const { info } of calls) {
      if (info.key) assert.equal(typeof t(info.key, info.params), 'string');
    }
  }
  const tools = calls.filter((c) => c.info.kind === 'tool');
  assert.equal(tools.length, 2);
  assert.equal(tools[1].info.params.server, 'srv');
  for (const { label, info } of calls.filter((c) => c.info.key)) { setLocale('ko'); assert.equal(label, t(info.key, info.params)); }
  assert.equal(calls.at(-1).info.key, null);
  assert.equal(toolLabel('Bash'), t(...toolKey('Bash')));
});

test('m1: 앱이 쓴 영어 Codex 오류는 "network" 낱말이 있어도 연결 오류로 바뀌지 않아요', () => {
  setLocale('en');
  const e = ownError(`Couldn't start Codex. ${t('agents.codex.sbNetwork')}`);
  assert.match(friendlyAiError(e, 'codex'), /opened this task with network access/i);
  assert.match(friendlyAiError(ownError('x', { code: 'missing' }), 'codex'), /installed/);
});

test('m2: 한도 오류를 두 번 분류해도 같은 답이고 원래 code 는 kind 에 남아요', () => {
  const e = Object.assign(new Error('Codex task failed'), { code: 'codex_turn', providerMessage: 'You hit your usage limit, resets 3pm', own: true });
  const a = friendlyAiError(e, 'codex');
  const b = friendlyAiError(e, 'codex');
  assert.equal(a, b);
  assert.equal(e.code, 'ai_limit');
  assert.equal(e.kind, 'codex_turn');
  assert.match(a, /사용 한도/);
});

test('I3: Claude 가 끝내지 못함(공급자 원문 포함)도 한도·로그인·연결·모델 안내로 분류되고 ai_limit 이 붙어요', () => {
  const mk = (detail) => ownError(t('agents.claude.unfinished', { subtype: 'error_during_execution', detail: ` ${detail}` }), { providerMessage: detail });
  const cases = [
    ['API Error: 429 {"type":"rate_limit_error","message":"You hit your session limit, resets 3pm"}', /사용 한도에 걸렸어요\. 오후 3:00 이후/, /usage limit\. You can try again after 3:00 PM/],
    ['API Error: 401 authentication_error', /로그인이 필요해요/, /need to sign in/],
    ['API Error: 529 overloaded_error', /연결하지 못했어요/, /Couldn't connect/],
    ['model_not_found: claude-x', /이 모델을 사용할 수 없어요/, /This model isn't available/],
  ];
  for (const l of ['ko', 'en']) {
    setLocale(l);
    for (const [detail, ko, en] of cases) {
      const e = mk(detail);
      assert.match(friendlyAiError(e, 'claude'), l === 'ko' ? ko : en, `${l}: ${detail}`);
    }
    const e = mk(cases[0][0]);
    friendlyAiError(e, 'claude');
    assert.equal(e.code, 'ai_limit');
    assert.ok(e.resetAt > 0);
  }
  setLocale('ko');
  assert.equal(friendlyAiError(mk('API Error: 429 rate_limit_error'), 'claude'), 'Claude Code 사용 한도에 걸렸어요. 한도가 풀린 뒤 다시 시도해 주세요.');
  // 원문이 분류에 걸리지 않으면 앱 문장이 그대로
  const plain = mk('something odd');
  assert.equal(friendlyAiError(plain, 'claude'), plain.message.trim());
});

test('m3: claudeTurn().handle 의 끝내지 못함 결과가 공급자 원문을 달고, 429 는 ai_limit·resetAt 과 한국어 안내가 돼요', () => {
  const detail = 'API Error: 429 rate_limit_error You hit your session limit, resets 3pm';
  const err = (() => {
    try { claudeTurn({ mode: 'chat', cwd: '/tmp' }).handle({ type: 'result', subtype: 'error_during_execution', errors: [detail] }); } catch (x) { return x; }
    return null;
  })();
  assert.ok(err, '오류가 던져져야 해요');
  assert.equal(err.providerMessage, detail);
  assert.equal(friendlyAiError(err, 'claude'), 'Claude Code 사용 한도에 걸렸어요. 오후 3:00 이후에 다시 할 수 있어요.');
  assert.equal(err.code, 'ai_limit');
  assert.ok(err.resetAt > 0);
});
