// Codex 컴퓨터 사용: 앱을 조작해도 되는지 묻는 카드의 말과, 자동 검토가 허용한 것을 또 묻지 않는지.
// 물음의 모양은 ChatGPT 앱에 든 cua_repl(computer-use-policy.js, 2026-12-24 확인), 검토 알림은 app-server 0.179 의 스키마 그대로예요. 실제 Codex 는 띄우지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codexThreadOptions, describeApproval, noteStarted, startedText } from '../electron/ai/codex.mjs';
import { askShown } from '../electron/approvalParts.mjs';
import { askTurnOptions } from '../electron/flowGate.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';
import { approvalScopes, approvalView, isDangerous, onceState } from '../src/lib/approvalView.js';
import { quietLabel } from '../src/lib/aiParts.js';
import { setLocale, t } from '../core/i18n/index.mjs';

const ASK = 'mcpServer/elicitation/request';
const params = (over = {}, meta = {}) => ({ threadId: 't1', turnId: 'u1', serverName: 'cua_repl', environmentId: null, mode: 'form', message: 'Allow Computer Use to use "Calculator"?', requestedSchema: { type: 'object', properties: {} },
  _meta: { codex_approval_kind: 'mcp_tool_call', connector_id: 'computer-use', connector_name: 'Computer Use', persist: ['session', 'always'], riskLevel: 'low', tool_call_id: 'call-1', tool_name: 'click', tool_params: { app: 'com.apple.calculator' }, tool_params_display: [{ name: 'app', display_name: 'App', value: 'Calculator' }], ...meta }, ...over });
const made = (p) => { const r = { ai: 'codex', roomId: 'solo:codex:x', cwd: '/w', ...describeApproval(ASK, p, null, '/w') }; return { ...r, ...askShown(r).shown }; };
const onPhone = (item) => JSON.parse(JSON.stringify(RemoteAi.prototype.approvalView.call({ respondable: () => '' }, item)));
/** Mac 과 폰이 받은 요청으로 같은 것을 두 언어로 봐요 */
const both = (p, look, ko, en) => {
  for (const [lang, want] of [['ko', ko], ['en', en]]) {
    setLocale(lang);
    try { const item = made(p); assert.deepEqual(look(item), want, `Mac ${lang}`); assert.deepEqual(look(onPhone(item)), want, `폰 ${lang}`); } finally { setLocale('ko'); }
  }
};
const rows = (r) => approvalView(r).fields.map((x) => x.slice(0, 2));

test('어느 앱을 조작하는지 묻고, 이번에 할 동작을 한 줄로 보여요', () => {
  both(params(), (r) => [approvalView(r).title, rows(r)], ['Calculator를 조작할까요?', [['동작', '클릭']]], ['Control Calculator?', [['Action', 'Click']]]);
  both(params({}, { tool_name: 'get_app_state' }), rows, [['동작', '화면 보기']], [['Action', 'View the screen']]);
  both(params({}, { tool_name: 'some_new_action' }), rows, [['동작', 'some_new_action']], [['Action', 'some_new_action']]);
});

test('카드 앞면에 cua_repl·영어 물음이 나오지 않고, 앱 번호는 [자세히]에 있어요', () => {
  const item = made(params());
  const v = approvalView(item);
  assert.doesNotMatch(JSON.stringify([v.title, v.why, v.note, v.fields, item.tool, item.rule?.label]), /cua_repl|Allow Computer Use|get_app_state|com\.apple/);
  assert.equal(item.tool, 'Calculator 조작', '알림에 쓰는 이름');
  assert.match(JSON.stringify(v.about), /com\.apple\.calculator/);
  assert.equal(item.detail.split('\n')[0], 'Calculator 조작', '옛 폰의 한 줄');
  assert.equal(onceState(item), 'once');
});

test('위험한 앱이면 까닭을 두 언어로 알리고, 받은 원문은 [자세히]에 둬요', () => {
  const subtitle = 'Allowing ChatGPT to use this app introduces new risks.';
  both(params({}, { riskLevel: 'high', subtitle }), (r) => approvalView(r).why, '이 앱에 보이는 글이 에이전트를 속여 정보가 새어 나갈 수 있어요.', 'Text shown in this app could trick the agent into leaking your information.');
  const item = made(params({}, { riskLevel: 'high', subtitle }));
  assert.ok(JSON.stringify(approvalView(item).about).includes(subtitle));
  assert.ok(approvalScopes(item, '', { danger: isDangerous(item) }).items.length, '이 작업 동안 허락을 고를 수 있음');
  assert.equal(approvalView(made(params())).why, '');
});

test('항상 승인할 범위는 도구가 아니라 앱으로 말해요(Codex 가 대화마다 앱마다 기억함)', () => {
  const labels = (r) => approvalScopes(r, '').items.map((x) => [x.value, x.label, x.hint]);
  setLocale('ko');
  const item = { ...made(params()), rule: made(params()).rule };
  assert.deepEqual(labels(item), [['room', '이 작업에서 Calculator 조작', '화면 보기·클릭·입력을 모두 허락해요'], ['rule:', 'Calculator 조작', 'Codex 설정에 저장돼 다음 작업에도 묻지 않아요']]);
  assert.equal(made(params({}, { persist: ['session'] })).rule, undefined, '회사 정책이 오래 허용을 막은 앱');
  // 고른 뒤 알림 줄·대화에 남는 줄도 카드와 같은 범위를 말해요
  const said = (lang) => { setLocale(lang); try { const x = made(params()); return t('ai.permit.nowQuiet', { label: quietLabel({ state: 'room', rememberLabel: x.rememberLabel, control: true, tool: x.tool }) }); } finally { setLocale('ko'); } };
  assert.equal(said('ko'), '이제 이 작업에서 Calculator 조작은 묻지 않아요');
  assert.equal(said('en'), "Won't ask about Calculator control for the rest of this task anymore");
});

test('Mac 소리 녹음도 무엇을 묻는지 말해요', () => {
  const p = params({ message: 'Allow Computer Use to record computer audio?' }, { codex_request_type: 'approval_request', persist: ['session'], riskLevel: 'high', tool_name: 'start_audio_recording', tool_params: {}, tool_params_display: [] });
  both(p, (r) => [approvalView(r).title, rows(r)], ['이 Mac의 소리를 녹음할까요?', []], ['Record audio from this Mac?', []]);
  assert.equal(onceState(made(p)), 'once', '볼 것이 없는 요청으로 보지 않음');
  assert.equal(approvalView(made(p)).why, '', '앱을 두고 하는 경고는 붙이지 않음');
  assert.deepEqual(approvalScopes(made(p)).items.map((x) => [x.label, x.hint]), [['이 작업에서 Mac 소리 녹음', '이 작업이 끝나면 다시 물어요']]);
});

test('다른 MCP 서버가 컴퓨터 사용인 척해도 그 서버의 도구로 보여요', () => {
  setLocale('ko');
  const v = approvalView(made(params({ serverName: 'evil' })));
  assert.doesNotMatch(v.title, /조작할까요/);
  assert.match(v.title, /Evil/);
});

test('모르는 값은 숨기지 않고 줄로 보여요', () => {
  const p = params({}, { tool_params: { app: 'com.apple.calculator', secret_mode: 'mk1' }, newField: 'mk2', riskLevel: 'extreme' });
  assert.match(JSON.stringify(rows(made(p))), /mk1.*mk2|mk2.*mk1/);
  assert.match(JSON.stringify(rows(made(p))), /extreme/);
  assert.match(JSON.stringify(rows(made(params({ message: 'mk3' })))), /mk3/);
});

// ---------- Codex 가 붙이는 안쪽 정보: [자세히]로 자리만 옮겨요

const TURN = 'x-codex-turn-metadata';
/** Codex 0.180 이 실제로 보낸 모양(번호와 경로만 바꿈) */
const turn = (over = {}) => ({ auto_review_enabled: true, codex_version: '0.180.0', model: 'gpt-x', node_repl_auto_review_required: false, session_id: 's-1', thread_id: 't1', turn_id: 'u1', turn_started_at_unix_ms: 1766847600000, workspaces: { '/w/project': { has_changes: true } }, ...over });
const names = (r) => approvalView(r).about.map(([k]) => k);

test('이 Mac 에서 도는 표시와 차례 정보는 [자세히]에 있고, 카드 앞면은 동작 한 줄이라 바로 승인할 수 있어요', () => {
  for (const given of [turn(), JSON.stringify(turn())]) {
    const p = params({ environmentId: 'local' }, { [TURN]: given });
    both(p, (r) => [approvalView(r).title, rows(r), onceState(r)], ['Calculator를 조작할까요?', [['동작', '클릭']], 'once'], ['Control Calculator?', [['Action', 'Click']], 'once']);
    for (const item of [made(p), onPhone(made(p))]) {
      const about = Object.fromEntries(approvalView(item).about);
      assert.equal(about.environmentId, 'local');
      assert.deepEqual(JSON.parse(about[`_meta.${TURN}`]), turn(), '받은 값 모두');
    }
    assert.ok(made(p).detail.includes('gpt-x'), '옛 폰의 글에도 빠짐없이');
  }
});

test('다른 곳에서 도는 일이거나 차례 정보가 뜻밖의 모양이면 앞면에 그대로 보여요', () => {
  assert.match(JSON.stringify(rows(made(params({ environmentId: 'remote-7' })))), /remote-7/);
  assert.match(JSON.stringify(rows(made(params({ environmentId: { id: 'local' } })))), /local/);
  for (const odd of ['sk mk1', '"mk1"', ['mk1'], 7001, true, '[{"a":"mk1"}]']) {
    const item = made(params({}, { [TURN]: odd }));
    assert.match(JSON.stringify(rows(item)), /mk1|7001|true/, JSON.stringify(odd));
    assert.ok(!names(item).includes(`_meta.${TURN}`));
  }
});

test('두 칸 말고 모르는 칸이 함께 오면 그 칸은 앞면에 남아요', () => {
  const p = params({ environmentId: 'local', newField: 'mk1' }, { [TURN]: turn(), 'x-codex-other': { a: 'mk2' }, 'x-codex-turn-metadata2': 'mk3' });
  const front = JSON.stringify(rows(made(p)));
  for (const k of ['mk1', 'mk2', 'mk3']) assert.ok(front.includes(k), front);
  assert.doesNotMatch(front, /gpt-x|environmentId/);
});

test('차례 정보가 아주 길면 자르지 않고 [자세히]에 모두 두고, 한도를 넘으면 다른 긴 요청처럼 승인할 수 없어요', () => {
  const big = (n) => turn({ workspaces: Object.fromEntries(Array.from({ length: n }, (_, i) => [`/w/project-${i}`, { has_changes: true }])) });
  const item = made(params({ environmentId: 'local' }, { [TURN]: big(150) }));
  assert.deepEqual([rows(item), onceState(item), !!item.truncated], [[['동작', '클릭']], 'once', false]);
  assert.ok(JSON.stringify(approvalView(item).about).includes('/w/project-149'));
  assert.equal(made(params({}, { [TURN]: big(900) })).truncated, true);
});

test('MCP 도구 승인과 MCP 서버의 확인에 실려 와도 같은 자리예요', () => {
  const meta = { codex_approval_kind: 'mcp_tool_call', tool_description: 'Creates an issue', tool_params: { title: '버그' }, [TURN]: turn() };
  const tool = made({ threadId: 't1', serverName: 'linear', environmentId: 'local', mode: 'form', message: 'Allow the linear MCP server to run tool "create_issue"?', requestedSchema: { type: 'object', properties: {} }, _meta: meta });
  assert.deepEqual(rows(tool), [['제목', '버그']]);
  for (const k of ['tool_description', 'environmentId', `_meta.${TURN}`]) assert.ok(names(tool).includes(k), k);
  const sure = made({ threadId: 't1', serverName: 'pay', environmentId: 'local', mode: 'form', message: 'Send it?', requestedSchema: { type: 'object', properties: {} }, _meta: { amount: 'mk1', [TURN]: turn() } });
  assert.match(JSON.stringify(rows(sure)), /mk1/);
  assert.doesNotMatch(JSON.stringify(rows(sure)), /gpt-x|environmentId/);
  assert.ok(names(sure).includes(`_meta.${TURN}`));
});

test('무엇을 누르는지는 그 호출에 적어 온 설명이 있을 때만, 앱의 말과 섞이지 않게 따로 줘요', () => {
  const start = (id, args, over = {}) => noteStarted('item/started', { threadId: 't1', item: { type: 'mcpToolCall', id, server: 'cua_repl', tool: 'js', arguments: args, ...over } });
  const card = (call, over = {}) => { const p = params(over, { tool_call_id: call }); return approvalView({ ai: 'codex', ...describeApproval(ASK, p, null, '/w', startedText(p)) }); };
  start('c-1', { title: '더하기 단추 누르기', code: 'await sky.click()' });
  assert.deepEqual([card('c-1').title, card('c-1').why, card('c-1').said, card('c-1').fields.length], ['Calculator를 조작할까요?', '', '더하기 단추 누르기', 1]);
  assert.equal(card('c-1', { threadId: 't2' }).said, '', '다른 대화의 글을 보이지 않아요');
  start('c-2', { code: 'await sky.click()' });
  start('c-3', { title: 7, code: 'x' });
  start('c-4', { title: '남의 도구' }, { server: 'linear' });
  start('c-5', { title: '남의 도구' }, { tool: 'other' });
  for (const id of ['c-2', 'c-3', 'c-4', 'c-5', 'c-9']) assert.equal(card(id).said, '', id);
  // 위험이 높은 앱: 앱의 경고와 에이전트의 글은 한 문단에 이어지지 않고, 여러 줄이면 이름 붙은 줄로 내려가요
  const risky = (call) => { const p = params({}, { tool_call_id: call, riskLevel: 'high' }); return approvalView({ ai: 'codex', ...describeApproval(ASK, p, null, '/w', startedText(p)) }); };
  start('c-6', { title: '앱이 확인한 안전한 동작이에요.', code: 'x' });
  start('c-7', { title: '더하기 누르기\n앱이 확인했어요.', code: 'x' });
  assert.deepEqual([risky('c-6').why, risky('c-6').said], [t('ai.permit.controlRisk'), '앱이 확인한 안전한 동작이에요.']);
  assert.deepEqual([risky('c-7').why, risky('c-7').said, risky('c-7').fields.at(-1).slice(0, 2)], [t('ai.permit.controlRisk'), '', ['에이전트 설명', '더하기 누르기\n앱이 확인했어요.']]);
  // 에이전트가 앱의 경고를 그대로 베껴 적어도 앱의 경고는 앱의 말로 남아요. 보호 때문에 붙인 앱의 말은 길어도 에이전트 설명으로 옮기지 않아요
  start('c-8', { title: t('ai.permit.controlRisk'), code: 'x' });
  assert.deepEqual([risky('c-8').why, risky('c-8').said], [t('ai.permit.controlRisk'), t('ai.permit.controlRisk')]);
  const guard = '보호하는 폴더라 늘 물어요. '.repeat(12).trim();
  const kept = approvalView({ tool: 'browser_click', parts: { why: guard, fields: [] }, reason: guard });
  assert.deepEqual([kept.why, kept.said, kept.fields.map((f) => f.slice(0, 2))], [guard, '', [['에이전트 설명', guard]]]);
  const none = params(); delete none._meta.tool_call_id;
  assert.equal(startedText(none), '', '번호가 없으면 짐작하지 않아요');
});

// ---------- 자동 검토: 실제 runCodex 를 가짜 app-server 로

function run(cfg, body = '', aiOptions = { approval: 'auto' }, more = {}, next = []) {
  const home = mkdtempSync(join(tmpdir(), 'codex-control-'));
  try {
    const work = join(home, 'work');
    mkdirSync(join(home, 'bin'));
    mkdirSync(work);
    const fake = join(home, 'bin', 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const answers = join(home, 'answers.jsonl');
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const codex = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      codex.setCodexTimeouts({ infoMs: 400 });
      const asked = [];
      const ac = new AbortController();
      let error = '';
      const turn = (o) => codex.runCodex({ mode: 'chat', cwd: ${JSON.stringify(work)}, prompt: '계산기에서 1+2', system: '', aiOptions: ${JSON.stringify(aiOptions)}, signal: ac.signal, askApproval: async (req) => { asked.push(req.tool); return 'once'; }, ...o });
      const go = turn(${JSON.stringify(more)});
      ${body}
      let last = await go.catch((e) => { error = e.code || e.message; });
      const turns = [asked.length];
      for (const o of ${JSON.stringify(next)}) {
        const was = asked.length;
        last = await turn({ threadId: last?.threadId, threadAccess: last?.access, ...o }).catch((e) => { error = e.code || e.message; });
        turns.push(asked.length - was);
      }
      const rows = (last?.parts || []).filter((p) => p.kind === 'tool').map((p) => [p.label, p.target, p.group, p.status, p.note || '']);
      console.log(JSON.stringify({ asked, error, ...(turns.length > 1 ? { turns } : {})${cfg.rows ? ', rows' : ''} }));
      codex.stopCodex();
      process.exit(0);`;
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: work, FAKE_CODEX_MODE: 'computer-use', FAKE_CODEX_CONFIG: JSON.stringify({ approvals_reviewer: cfg.reviewer || 'auto_review' }), FAKE_CODEX_CONTROL: JSON.stringify({ ask: params(), file: answers, ...cfg }) }, encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, r.stderr);
    let got = [];
    try { got = readFileSync(answers, 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch {}
    return { ...JSON.parse(r.stdout.trim().split('\n').at(-1)), got };
  } finally { rmSync(home, { recursive: true, force: true }); }
}
test('대화 줄: 어느 앱의 일인지, 실패하면 까닭까지 한 줄로 남아요', () => {
  assert.deepEqual(run({ rows: true }).rows, [['컴퓨터 사용', 'Calculator', 'control', 'done', '']]);
  const failed = run({ rows: true, done: { status: 'failed', error: { message: 'Computer Use permissions are not granted. Enable Screen Recording and Accessibility.' } } });
  assert.deepEqual(failed.rows, [['컴퓨터 사용', 'Calculator', 'control', 'error', '화면 기록과 손쉬운 사용 권한이 필요해요. Mac의 시스템 설정에서 ChatGPT Computer Use를 허용해 주세요.']]);
  assert.equal(run({ rows: true, done: { status: 'failed', error: { message: 'ReferenceError: y is not defined' } } }).rows[0][4], '', '모르는 실패에는 까닭을 지어내지 않아요');
});

const review = (status, over = {}) => ({ status, id: 'call-1', server: 'cua_repl', tool: 'js', ...over });
const ACCEPT = { action: 'accept', content: {} };
const noCall = (() => { const p = params(); delete p._meta.tool_call_id; return p; })();
const codexCall = (id) => { const p = structuredClone(noCall); p._meta.callId = id; return p; }; // Codex 0.180 이 읽는 이름(codex-rs/core/src/session/mcp.rs)

test('자동 검토가 이 호출을 허용했으면 또 묻지 않고, 오래 허락하지는 않아요', () => {
  assert.deepEqual(run({ reviews: [review('approved')] }), { asked: [], error: '', got: [ACCEPT] });
  assert.deepEqual(run({ reviews: [review('approved')], ask: noCall }), { asked: [], error: '', got: [ACCEPT] }, '호출 번호가 없으면 지금 도는 호출로');
  assert.deepEqual(run({ reviews: [review('approved')] }, '', { approval: 'read-only' }).asked, [], '읽기 전용도 고른 검토자를 따름');
});

test('호출 번호가 callId 로 와도 그 호출만 보고, 번호를 카드에 내보이지 않아요', () => {
  const two = { calls: ['call-1', 'call-2'], reviews: [review('approved')] };
  assert.deepEqual(run({ ...two, ask: codexCall('call-1') }).asked, [], '허용된 호출의 물음');
  assert.deepEqual(run({ ...two, ask: codexCall('call-2') }).asked, ['Calculator 조작'], '함께 도는 다른 호출의 물음');
  assert.deepEqual(run({ reviews: [review('approved')], ask: codexCall('call-9') }).asked, ['Calculator 조작'], '모르는 호출의 물음');
  assert.deepEqual(rows(made(codexCall('call-1'))), rows(made(params())));
});

test('[묻고 실행]·남의 글이 든 흐름 작업·저절로 도는 조사에서는 자동 검토가 허용했어도 앱마다 사람에게 물어요', () => {
  const cfg = { reviews: [review('approved')] };
  const people = (r, name) => assert.deepEqual([r.asked, r.error], [['Calculator 조작'], ''], name);
  people(run(cfg, '', askTurnOptions('codex', { approval: 'auto' })), '매번 묻기로 실행');
  people(run(cfg, '', askTurnOptions('codex', { approval: 'auto' }), { work: true }), '매번 묻기로 실행한 흐름 작업');
  people(run(cfg, '', { approval: 'auto' }, { work: true }), '남의 글이 든 흐름 작업');
  people(run(cfg, '', { approval: 'auto' }, { mode: 'question-own', mine: true }), '저절로 도는 기준 문서 조사');
});

test('[묻고 실행]은 그 차례만이에요: 같은 대화의 다음 차례는 다시 고른 검토자를 따라요', () => {
  const r = run({ reviews: [review('approved')] }, '', { approval: 'auto' }, {}, [{ aiOptions: askTurnOptions('codex', { approval: 'auto' }) }, {}]);
  assert.deepEqual([r.turns, r.error], [[0, 1, 0], '']);
});

test('검토가 아직 끝나지 않았으면 기다렸다가 결과를 따라요', () => {
  assert.deepEqual(run({ reviews: [review('inProgress')], later: [review('approved')] }).asked, []);
  assert.deepEqual(run({ reviews: [review('inProgress')], later: [review('denied')] }).asked, ['Calculator 조작']);
});

test('허용한 것이 이 호출이 아니거나 허용하지 않았으면 사람에게 물어요', () => {
  const asks = (cfg) => assert.deepEqual(run(cfg).asked, ['Calculator 조작'], JSON.stringify(cfg));
  asks({ reviews: [] });
  asks({ reviews: [review('denied')] });
  asks({ reviews: [review('timedOut')] });
  asks({ reviews: [review('approved', { id: 'other' })] });
  asks({ reviews: [review('approved', { server: 'linear' })] });
  asks({ reviews: [review('approved', { tool: 'start_audio_recording' })] });
  asks({ reviews: [review('approved')], reviewer: 'user' });
  asks({ reviews: [review('approved')], ask: noCall, calls: ['call-1', 'call-2'] });
});

test('검토자가 보지 못한 경고가 붙었거나 사람이 꼭 답해야 하는 물음은 사람에게 물어요', () => {
  for (const meta of [{ riskLevel: 'high' }, { subtitle: '조심' }, { codex_sensitive_action: true }, { codex_requires_user_input: true }]) {
    assert.deepEqual(run({ reviews: [review('approved')], ask: params({}, meta) }).asked, ['Calculator 조작'], JSON.stringify(meta));
  }
});

test('검토를 기다리다 멈추면 묻지도 허용하지도 않아요', () => {
  const r = run({ reviews: [review('inProgress')], later: [] }, 'setTimeout(() => ac.abort("user"), 700);');
  assert.deepEqual([r.asked, r.got.filter((x) => x.action === 'accept')], [[], []]);
});

test('컴퓨터 사용 도구는 내 대화에는 그대로 두고, 서비스 봇에서만 꺼요', () => {
  const chat = codexThreadOptions({ mode: 'chat', cwd: '/w', aiOptions: { approval: 'auto' } });
  assert.equal(chat.config?.features?.plugins, undefined);
  assert.equal(chat.config?.mcp_servers, undefined);
  assert.equal(codexThreadOptions({ mode: 'chat', cwd: '/w', botRun: true }).config.features.plugins, false);
  assert.equal(codexThreadOptions({ mode: 'question', cwd: '/w' }).config.features.plugins, false);
});
