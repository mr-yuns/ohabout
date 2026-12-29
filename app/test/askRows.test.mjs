// 승인한 요청은 그 도구의 줄과 한 줄로(src/lib/askRows.js, 정함 151·166). 짝은 호출 번호로만 짓고, 모르면 두 줄 그대로예요.
// 번호를 싣는 자리(Claude·Codex·ACP·조정부)와 쓰는 자리(목록·셈·찾기·내보내기·폰 자료)를 함께 봐요. 실제 AI 는 띄우지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { askHomes, askRow, isGiven, joinAsks, splitAsks, toldAsks } from '../src/lib/askRows.js';
import * as aiParts from '../src/lib/aiParts.js';
import { carriedParts, didSummary, quietTurn, stepRows } from '../src/lib/turnProgress.js';
import { splitParts } from '../src/lib/steerOrder.js';
import { entryMatches } from '../src/lib/chatFind.js';
import { chatMarkdown } from '../electron/exportChat.mjs';
import { capParts, slimPart, slimTurnParts } from '../electron/remoteAi.mjs';
import { Orchestrator } from '../electron/orchestrator.mjs';
import { runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { AcpPool, updateTranslator } from '../electron/ai/acp.mjs';
import * as codex from '../electron/ai/codex.mjs';
import { askShown } from '../electron/approvalParts.mjs';

const { askedOnce, askedText, groupLabel, groupParts, nestParts, runCounts } = aiParts;
const tool = (id, x = {}) => ({ id, kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: `run ${id}`, status: 'done', ...x });
const click = (id, x = {}) => tool(id, { tool: 'mcp__claude-in-chrome__computer', group: 'browser', label: '브라우저', target: '클릭', input: '{"action":"left_click"}', ...x });
const diff = (id, x = {}) => ({ id, kind: 'diff', file: `${id}.js`, path: `/w/${id}.js`, added: 1, removed: 0, diff: '+a', status: 'done', ...x });
const ask = (n, call, state = 'once', x = {}) => ({ id: `a${n}`, kind: 'approval', approvalId: n, tool: 'Bash', summary: `run ${call}`, state, expiresAt: null, ...(call ? { call } : {}), ...x });
const isRow = (p) => ['tool', 'diff', 'approval'].includes(p.kind);
const rowIds = (parts) => joinAsks(parts).filter(isRow).map((p) => p.id);

test('승인한 요청은 그 도구의 줄로 들어가고, 번호로만 짝지어요(글이 같거나 바로 옆이어도 번호가 없으면 두 줄)', () => {
  assert.deepEqual(rowIds([tool('t1'), ask(1, 't1')]), ['t1']);
  assert.deepEqual(rowIds([ask(1, 't2', 'room'), tool('t1'), tool('t2')]), ['t1', 't2'], '승인이 도구보다 먼저여도, 사이에 다른 일이 있어도');
  assert.deepEqual(rowIds([tool('t1'), ask(1, '')]), ['t1', 'a1'], '옛 기록');
  assert.deepEqual(rowIds([tool('t1'), ask(1, 't9')]), ['t1', 'a1'], '그 번호의 도구가 없음');
  for (const state of ['stopped', 'pending', 'timeout']) assert.deepEqual(rowIds([tool('t1'), ask(1, 't1', state)]), ['t1', 'a1'], state);
  assert.deepEqual(rowIds([tool('t1'), ask(1, 't1', 'once', { plan: true })]), ['t1', 'a1'], '계획 승인');
  assert.deepEqual(rowIds([tool('t1'), ask(1, 't1', 'once', { tool: 'ExitPlanMode' })]), ['t1', 'a1'], '계획 끝내기');
  const none = [tool('t1'), ask(1, '')];
  assert.equal(joinAsks(none), none, '묶을 것이 없으면 받은 목록 그대로');
});

test('거절한 요청도 그 도구의 줄로(번호가 맞고 도구가 돌지 않고 끝났을 때만). 옛 기록은 두 줄 그대로', () => {
  for (const status of ['denied', 'error']) {
    const list = joinAsks([tool('t1', { status }), ask(1, 't1', 'deny')]);
    assert.deepEqual([list.length, list[0].status], [1, 'denied'], status); // Codex 는 거절한 MCP·컴퓨터 사용을 실패로 알려요
  }
  for (const status of ['done', 'running', 'stopped']) assert.deepEqual(rowIds([tool('t1', { status }), ask(1, 't1', 'deny')]), ['t1', 'a1'], status);
  assert.deepEqual(rowIds([tool('t1', { status: 'denied' }), ask(1, '', 'deny')]), ['t1', 'a1'], '번호 없음');
  assert.equal(joinAsks([tool('t1', { status: 'error' }), ask(1, 't1')])[0].status, 'error', '승인한 뒤 실패한 것은 실패');
  assert.deepEqual([...askHomes([diff('i1:0', { status: 'denied' }), diff('i1:1', { status: 'done' }), ask(1, 'i1', 'deny')])], [['a1', ['i1:0']]]);
});

const names = (parts) => stepRows(parts).map((r) => [r.name, r.end].filter(Boolean).join(' › '));
test('거절한 일은 "거절함 · …" 한 줄이고 "명령 N개 실행"에 세지 않아요. 앞뒤의 같은 일은 이어서 묶어요', () => {
  const no = [tool('t2', { status: 'denied', target: '묶음 지우기' }), ask(2, 't2', 'deny', { summary: '에이전트 설명: 묶음 지우기' })];
  assert.deepEqual(names([tool('t1'), ask(1, 't1'), tool('t3'), ...no]), ['명령 2개 실행', '거절함 · 묶음 지우기']);
  assert.deepEqual(names([tool('t1'), ...no, tool('t3')]), ['명령 2개 실행', '거절함 · 묶음 지우기'], '가운데를 거절');
  assert.deepEqual(names([{ id: 's', kind: 'text', text: '시험을 돌려 볼게요.' }, tool('t1'), ...no, tool('t3')]), ['시험을 돌려 볼게요. › 명령 2개', '거절함 · 묶음 지우기'], '말에 딸린 일');
  assert.deepEqual(names([tool('t1'), no[0], tool('t3')]), ['명령 2개 실행', '거절함 · 묶음 지우기'], '묻지 않고 규칙이 거절');
  assert.deepEqual(names([diff('f', { status: 'denied' }), ask(1, 'f', 'deny')]), ['거절함 · f.js']);
  const clicks = names([click('c1', { status: 'denied' }), ask(1, 'c1', 'deny', { site: 'a.com' })]);
  assert.match(clicks.join(), /^거절함 · 브라우저 · 클릭 · a\.com$/);
  assert.deepEqual(names([tool('g', { group: 'agent', target: '점검', status: 'denied' }), ask(1, 'g', 'deny')]), ['거절함 · 점검'], '맡기지 않은 보조 에이전트');
  const both = tool('k', { group: 'control', status: 'error', target: '' });
  assert.deepEqual(names([both, ask(1, 'k', 'deny', { control: true, tool: '계산기' })]).length, 1, 'Codex 컴퓨터 사용');
  assert.equal(didSummary([both, ask(1, 'k', 'deny', { control: true, tool: '계산기' })]), '1개 거절함', '실패로 또 세지 않음');
});

test('짝을 모르는 옛 거절 기록은 전처럼: 묶음 그대로, "거절함"은 승인 줄에만 한 번', () => {
  const old = [tool('t1'), tool('t2', { status: 'denied', target: '묶음 지우기' }), ask(2, '', 'deny', { summary: '묶음 지우기' })];
  const rows = names(old);
  assert.deepEqual(rows, ['명령 2개 실행', '거절함 · 묶음 지우기']);
  assert.equal(groupParts(old)[0].kind, 'group');
});

test('묶은 줄의 이름표·끝난 일의 셈·내보낸 글에서도 거절한 것은 한 일이 아니에요', () => {
  const parts = [tool('t1'), tool('t2', { status: 'denied' }), ask(2, 't2', 'deny'), tool('t3')];
  const [g, no] = groupParts(joinAsks(parts));
  assert.deepEqual([g.items.map((p) => p.id), no.id], [['t1', 't3'], 't2']);
  assert.equal(groupLabel(g), '명령 2개 실행함');
  assert.equal(didSummary(parts), '명령 2개 실행, 1개 거절함');
  const slim = slimTurnParts({ type: 'ai', text: '끝', parts }).parts;
  assert.deepEqual([didSummary(slim), ...names(slim)], [didSummary(parts), ...names(parts)], '폰');
  assert.deepEqual(names(parts.map((p) => slimPart(p))), names(parts), '도는 중인 폰');
  const md = chatMarkdown([{ id: 'e1', type: 'ai', at: '2026-12-27T00:00:00.000Z', text: '끝', parts: [diff('f', { status: 'denied' }), ask(1, 'f', 'deny')] }], { title: 'x' });
  assert.match(md, /f\.js .*\(거절함\)/);
  assert.equal(md.split('거절함').length, 2, md);
});

test('거절한 명령에는 걸린 시간을 붙이지 않아요(돌지 않았고, 그 시간은 내 답을 기다린 시간)', () => {
  assert.match(aiParts.toolMeta(tool('t1', { ms: 4200 })), /4\.2초/);
  assert.equal(aiParts.toolMeta(tool('t1', { ms: 4200, status: 'denied' })), '');
});

test('펼친 자리에는 승인한 것만 적어요. 한 호출이 여러 앱을 물었으면 거절한 앱도', () => {
  const [one] = joinAsks([tool('t1', { status: 'denied' }), ask(1, 't1', 'deny')]);
  assert.deepEqual(toldAsks(one), []);
  const [many] = joinAsks([tool('c1', { group: 'control', status: 'error', target: '메모' }), ask(1, 'c1', 'once', { control: true, tool: '계산기' }), ask(2, 'c1', 'deny', { control: true, tool: '메모' })]);
  assert.deepEqual(toldAsks(many).map((a) => a.tool), ['계산기', '메모']);
});

test('한 호출이 고친 파일 여럿이면 파일 줄마다, 도구 조각이 있으면 그 줄에만. 비슷한 번호는 섞이지 않아요', () => {
  assert.deepEqual([...askHomes([diff('i1:0'), diff('i1:1'), diff('i10:0'), ask(1, 'i1')])], [['a1', ['i1:0', 'i1:1']]]);
  assert.deepEqual([...askHomes([tool('e1'), diff('e1#0'), ask(1, 'e1')])], [['a1', ['e1']]]);
  assert.deepEqual([...askHomes([tool('kid/t1', { parent: 'kid' }), tool('t1'), ask(1, 'kid/t1')])], [['a1', ['kid/t1']]], '보조 에이전트 안');
});

test('승인 줄에만 있던 짧은 정보: 사이트는 도구 이름 뒤에(이미 있으면 그대로), 컴퓨터 사용은 승인한 앱을 모두', () => {
  const [row] = stepRows([click('t1'), ask(1, 't1', 'once', { site: 'localhost:7970' })]);
  assert.match(row.name, /클릭 · localhost:7970$/);
  const [open] = stepRows([click('t1', { tool: 'mcp__claude-in-chrome__navigate', target: 'localhost:7970 열기', input: '' }), ask(1, 't1', 'once', { site: 'localhost:7970' })]);
  assert.equal(open.name.split('localhost:7970').length, 2, open.name);
  const apps = joinAsks([tool('c1', { group: 'control', target: '메모' }), ask(1, 'c1', 'once', { control: true, tool: '계산기' }), ask(2, 'c1', 'room', { control: true, tool: '메모' })]);
  assert.deepEqual([apps.length, apps[0].target, apps[0].asked.length], [1, '계산기, 메모', 2]);
});

test('컴퓨터 사용: 진짜 카드의 이름("Calculator 조작")과 앱 이름이 겹치지 않아요. 폰도 같고, 앱 칸이 없는 예전 기록도', async () => {
  const about = (app) => codex.describeApproval('mcpServer/elicitation/request', { serverName: 'cua_repl', message: `Allow Computer Use to use "${app}"?`, _meta: { codex_approval_kind: 'mcp_tool_call', connector_id: 'computer-use', persist: ['session'], tool_call_id: 'c1', tool_name: 'click', tool_params: { app }, tool_params_display: [{ name: 'app', value: app }] } });
  const answer = async (id, app, said) => {
    const part = {};
    const req = { ...about(app), call: 'c1' };
    const self = { running: new Map(), planShow() {}, progress() {}, live: { change: (s, i, p) => Object.assign(part, p), flush() {}, patch: (s, i, k, p) => Object.assign(part, p) }, askApproval: async (r) => { r.onRequest({ id, kind: 'tool', tool: req.tool, ...askShown(req).shown }); return said; } };
    await Orchestrator.prototype.approvalFor.call(self, 'solo:codex:a', { streamId: 's', title: 'x', cwd: '/w', context: { kind: 'chat' } })(req);
    return part;
  };
  const row = (x) => tool('c1', { tool: 'cua_repl', group: 'control', label: '컴퓨터 사용', target: 'Notes', input: '', ...x });
  const [calc, notes] = [await answer(1, 'Calculator', 'once'), await answer(2, 'Notes', 'once')];
  assert.equal(notes.tool, 'Notes 조작');
  assert.equal(joinAsks([row(), notes])[0].target, 'Notes');
  assert.equal(joinAsks([row(), calc, notes])[0].target, 'Calculator, Notes');
  const old = ({ app, ...p }) => p;
  assert.equal(joinAsks([row(), old(notes)])[0].target, 'Notes');
  const no = await answer(3, 'Notes', 'deny');
  assert.match(stepRows([row({ status: 'error' }), no])[0].name, /^거절함 · .*Notes$/);
  assert.equal(stepRows([row({ status: 'error' }), no])[0].name.split('Notes').length, 2);
  const phone = slimTurnParts({ type: 'ai', text: '끝', parts: [row(), calc, notes] }).parts;
  assert.equal(joinAsks(phone)[0].target, 'Calculator, Notes', '폰');
});

test('셈은 묶기 전과 같고("브라우저 2번 사용함, 승인 2번"), 줄에는 승인이라고 적지 않아요', () => {
  const parts = [click('t1'), ask(1, 't1'), click('t2'), ask(2, 't2')];
  const bare = parts.map(({ call, ...p }) => p);
  assert.equal(didSummary(parts), didSummary(bare));
  assert.equal(didSummary(joinAsks(parts)), didSummary(bare));
  assert.deepEqual(runCounts(joinAsks(parts)), runCounts(bare));
  assert.match(quietTurn(parts).label, /2번.*승인 2번/);
  const [g] = groupParts(joinAsks(parts));
  assert.match(groupLabel(g), /승인 2번/);
  for (const r of stepRows([{ id: 's', kind: 'text', text: '눌러 볼게요.' }, ...parts])) assert.doesNotMatch(`${r.name} ${r.sub || ''} ${r.end || ''}`, /승인/);
});

test('펼친 자리의 글: 이번만·계속(범위)·되돌린 뒤. 같은 글은 한 번만, 되돌리기는 승인마다 하나', () => {
  assert.equal(askedText(ask(1, 't')), '이번만 승인했어요');
  const rule = ask(1, 't', 'rule', { ruleLabel: 'npm test', undo: 'u1' });
  assert.match(askedText(rule), /npm test/);
  assert.notEqual(askedText(rule), askedText(rule, { undone: true }));
  assert.equal(askedOnce([ask(1, 't'), ask(2, 't')]).length, 1);
  assert.equal(askedOnce([rule, { ...rule, id: 'a2', approvalId: 2, undo: 'u2' }]).length, 2);
  assert.equal(askedOnce([rule, { ...rule }]).length, 1, '한 승인에 되돌리기는 하나(한 호출이 같은 파일을 두 군데 고친 때)');
});

test('같은 조각이면 묶은 조각도 같은 객체(새 조각이 붙어도 앞선 줄을 다시 그리지 않음), 원본은 바뀌지 않아요', () => {
  const parts = [tool('t1'), ask(1, 't1')];
  const before = JSON.stringify(parts);
  const first = joinAsks(parts);
  assert.equal(joinAsks(parts), first);
  assert.equal(joinAsks([...parts, tool('t2')])[0], first[0]);
  assert.notEqual(joinAsks([{ ...parts[0], output: 'x' }, parts[1]])[0], first[0]);
  assert.equal(JSON.stringify(parts), before);
  assert.deepEqual(splitAsks(first).map((p) => p.id), ['t1', 'a1']);
});

test('끼워 넣은 말로 나뉘어도 승인은 도구가 있는 쪽에, 이어진 차례로 번호가 바뀌어도 짝이 남아요', () => {
  const parts = [tool('t1'), ask(1, 't1'), tool('t2')];
  assert.deepEqual(splitParts(parts, ['t1']).map((s) => s.map((p) => p.id)), [['t1', 'a1'], ['t2']]);
  const carried = carriedParts({ id: 'e1', parts }, [{ id: 'e2', parts: [tool('t1')] }]);
  assert.equal(joinAsks(carried).filter(isRow).length, 2, carried.map((p) => `${p.id}<${p.call || ''}`).join());
});

test('찾기와 내보내기도 같은 규칙: 사이트로 찾으면 한 항목, 내보낸 글의 도구 줄에 사이트', () => {
  const parts = [click('t1'), ask(1, 't1', 'once', { tool: 'mcp__claude-in-chrome__computer', summary: '클릭 · localhost:7970', site: 'localhost:7970' })];
  assert.equal(entryMatches([{ id: 'e1', type: 'ai', text: '끝', parts }], '클릭 · localhost:7970'), 1);
  assert.equal(entryMatches([{ id: 'e1', type: 'ai', text: '끝', parts }], '이번만 승인'), 1);
  const md = chatMarkdown([{ id: 'e1', type: 'ai', at: '2026-12-27T00:00:00.000Z', text: '끝', parts }], { title: 'x' });
  assert.match(md, /클릭 · localhost:7970/);
});

// 무작위 차례: 도구 여럿이 한꺼번에 돌고, 승인·거절·멈춤·기다림이 섞이고, 답이 늦게 오고, 번호가 없거나 모르는 번호인 승인도 있어요
function rng(seed) { let s = seed; return (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); }; }
function randomTurn(seed) {
  const r = rng(seed), works = [], asks = [];
  for (let i = 0; i < 1 + r(9); i++) {
    const call = `c${i}`, shape = r(5), kid = works.length && r(4) === 0 ? works.find((w) => w.group === 'agent' && !w.parent)?.id : null;
    if (shape === 0) works.push(...Array.from({ length: 1 + r(3) }, (_, k) => diff(`${call}:${k}`, { call })));
    else works.push(tool(call, { call, status: ['done', 'error', 'running', 'stopped', 'denied'][r(5)], ...(shape === 1 ? { group: 'agent' } : {}), ...(kid ? { parent: kid, sub: true } : {}) }));
    for (let k = r(3); k > 0; k--) {
      const how = r(6);
      asks.push(ask(asks.length + 1, how === 0 ? '' : how === 1 ? `none${i}` : call, ['once', 'room', 'rule', 'deny', 'stopped', 'pending'][r(6)]));
    }
  }
  const mixed = [...works.map(({ call, ...p }) => p)];
  for (const a of asks) mixed.splice(r(mixed.length + 1), 0, a); // 승인이 도구 알림보다 먼저 온 것, 한참 뒤에 답한 것
  const known = new Map(works.map((w) => [w.call, w.status]));
  const joins = (a) => known.has(a.call) && (isGiven(a) || (a.state === 'deny' && ['denied', 'error'].includes(known.get(a.call))));
  return { r, parts: mixed, works: works.length, lone: asks.filter((a) => !joins(a)).length };
}
test('무작위 차례 3,000개: 줄 수 = 도구 수 + 짝 없는 승인 수. 셈은 그대로, 나뉜 묶음·폰 자료도 같아요', () => {
  let joined = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const { r, parts, works, lone } = randomTurn(seed);
    const want = works + lone;
    const all = (list) => { const { top, kids } = nestParts(joinAsks(list)); return [...top, ...[...kids.values()].flat()].filter(isRow); };
    assert.equal(all(parts).length, want, `차례 ${seed}`);
    joined += parts.filter(isRow).length - want;
    assert.equal(new Set(splitAsks(joinAsks(parts)).map((p) => p.id)).size, parts.length, `잃은 조각 ${seed}`);
    // 거절한 요청의 도구가 실패로 끝났으면 거절로만 세요. 그 밖의 셈은 번호가 없는 기록과 같아요
    const no = new Set(parts.filter((p) => p.state === 'deny').map((p) => p.call));
    const bare = parts.map(({ call, ...p }) => (no.has(p.id) && p.status === 'error' ? { ...p, status: 'denied' } : p));
    assert.equal(didSummary(parts), didSummary(bare), `셈 ${seed}`);
    const cuts = [parts[r(parts.length)].id, parts[r(parts.length)].id];
    assert.equal(splitParts(parts, cuts).reduce((n, s) => n + all(s).length, 0), want, `나눔 ${seed}`);
    const steps = stepRows(parts).flatMap((x) => x.parts).filter(isRow);
    assert.equal(new Set(steps.map((p) => p.id)).size, want, `펼친 목록 ${seed}`);
    const phone = slimTurnParts({ type: 'ai', text: '끝', parts });
    if (!phone.partsDropped) assert.equal(all(JSON.parse(JSON.stringify(phone.parts))).length, want, `폰 기록 ${seed}`);
    assert.equal(all(parts.map((p) => slimPart(p)).filter(Boolean)).length, want, `폰 진행 ${seed}`);
  }
  assert.ok(joined > 1000, `묶인 승인이 넉넉히 나왔는지: ${joined}`);
});

test('폰 자료: 승인·거절한 것에 짝을 싣고, 기록 줄은 폰의 번호(p1…)로. 옛 폰이 읽는 칸은 그대로예요', () => {
  const parts = [tool('t1'), ask(1, 't1', 'once', { site: 'a.com' }), tool('t2', { status: 'denied' }), ask(2, 't2', 'deny')];
  const live = parts.map((p) => slimPart(p));
  assert.deepEqual([live[1].call, live[1].site, live[3].call], ['t1', 'a.com', 't2']);
  const { parts: kept } = slimTurnParts({ type: 'ai', text: '끝', parts });
  assert.deepEqual(kept.map((p) => p.id), ['p1', 'p2', 'p3', 'p4']);
  assert.deepEqual([kept[1].calls, kept[1].call, kept[3].calls], [['p1'], undefined, ['p3']]);
  const old = slimTurnParts({ type: 'ai', text: '끝', parts: parts.map(({ call, site, ...p }) => p) }).parts;
  assert.deepEqual(kept.map(({ calls, site, ...p }) => p), old, '새 칸을 빼면 전과 같아요');
});

test('폰 자료를 줄일 때 승인만 남고 그 도구가 빠지지 않아요', () => {
  // 오래 돈 앞쪽 도구를 끝에서야 승인한 차례: 뒤쪽만 남기면 승인만 남아요. 앞에서 끝난 승인은 도구와 함께 빠져요
  const all = [...Array.from({ length: 200 }, (_, i) => tool(`t${i}`)), ask(1, 't1')];
  all.splice(4, 0, ask(2, 't2'));
  const kept = capParts(all, 40).parts.map((p) => p.id);
  assert.ok(kept.length <= 41, String(kept.length));
  assert.deepEqual(['a1', 't1', 'a2', 't2'].map((id) => kept.includes(id)), [true, true, false, false], kept.join());
  const { parts } = slimTurnParts({ type: 'ai', text: '끝', parts: all });
  assert.equal(joinAsks(parts).some((p) => p.kind === 'approval'), false, '폰이 받은 기록에도 짝 없는 승인 줄이 없어요');
});

test('조정부: 요청이 준 번호와 브라우저의 사이트만 승인 조각에. 계획·글이 아닌 번호는 싣지 않아요', async () => {
  const run = async (req, item) => {
    const seen = [];
    const self = { running: new Map(), planShow() {}, live: { change: (s, i, p) => seen.push(p), flush() {}, patch() {} }, progress() {}, askApproval: async (r) => { r.onRequest(item); return 'once'; } };
    await Orchestrator.prototype.approvalFor.call(self, 'solo:claude:a', { streamId: 's', title: 'x', cwd: '/w', context: { kind: 'chat' } })(req);
    return [seen[0].call, seen[0].site];
  };
  assert.deepEqual(await run({ tool: 'Bash', call: 't1' }, { id: 1, kind: 'tool', tool: 'Bash' }), ['t1', undefined]);
  assert.deepEqual(await run({ tool: 'x', call: 't1' }, { id: 1, kind: 'tool', tool: 'x', parts: { ask: 'browse', site: 'localhost:7970' } }), ['t1', 'localhost:7970']);
  assert.deepEqual(await run({ tool: 'Bash' }, { id: 1, kind: 'tool', tool: 'Bash' }), [undefined, undefined]);
  assert.deepEqual(await run({ tool: 'ExitPlanMode', call: 't1' }, { id: 1, kind: 'plan', tool: 'ExitPlanMode' }), [undefined, undefined]);
  assert.deepEqual([askRow({ call: 7 }, {}), askRow({ call: 't', refine: true }, {})], [{}, {}]);
});

test('돌고서 실패한 명령에서 따로 남은 거절 줄은 무엇을 거절했는지 말해요(요약이 없는 Codex 의 명령·파일도)', async () => {
  const settle = async (req, extra = {}, answer = 'deny') => {
    const part = {};
    const waiting = [];
    const { shown } = askShown(req);
    const self = { running: new Map(), planShow() {}, progress() {}, live: { change: (s, i, p) => { Object.assign(part, p); waiting.push(p.summary); }, flush() {}, patch: (s, i, id, p) => Object.assign(part, p) }, askApproval: async (r) => { r.onRequest({ id: 1, kind: 'tool', tool: req.tool, ...shown, ...extra }); r.onSettled('user'); return answer; } };
    await Orchestrator.prototype.approvalFor.call(self, 'solo:codex:a', { streamId: 's', title: 'x', cwd: '/w', context: { kind: 'chat' } })({ ...req, call: 'call-1' });
    return { part, waiting };
  };
  const ran = codex.describeApproval('item/commandExecution/requestApproval', { itemId: 'call-1', command: ['zsh', '-lc', '\n  npm run deploy\necho done'], cwd: '/w' });
  assert.equal(askShown(ran).shown.summary, '', '카드의 요약은 그대로 비어 있어요');
  const { part, waiting } = await settle(ran);
  assert.deepEqual([part.state, part.summary, waiting], ['deny', 'npm run deploy', ['']], '기다리는 동안은 카드가 내용을 보여 주니 답이 난 뒤에만 실어요');
  const list = [{ ...part }, { id: 'call-1', kind: 'tool', tool: 'command', group: 'command', label: '명령 실행', target: 'npm run deploy', input: 'npm run deploy', status: 'error', exit: 126, output: 'permission denied' }];
  const want = (rows) => rows.map((r) => r.name).filter((x) => x.startsWith('거절함'));
  assert.deepEqual(want(stepRows(list)), ['거절함 · npm run deploy']);
  assert.deepEqual(want(stepRows(slimTurnParts({ type: 'ai', text: '끝', parts: list }).parts)), ['거절함 · npm run deploy'], '폰에도 같은 이름');
  assert.equal((await settle({ tool: '파일 수정', detail: 'x', parts: { files: [{ path: '/w/src/a.js' }, { path: '/w/b.js' }] } })).part.summary, 'a.js, b.js');
  assert.equal((await settle({ tool: 'Bash', input: { command: 'ls', description: 'list' } })).part.summary, askShown({ tool: 'Bash', input: { command: 'ls', description: 'list' } }).shown.summary, '있는 요약은 바꾸지 않아요');
  assert.equal((await settle({ tool: '도구', detail: 'x', parts: { command: 'x'.repeat(900) } })).part.summary.length, 200);
  assert.equal((await settle({ tool: 'ExitPlanMode', detail: '계획', parts: { command: 'x' } }, { kind: 'plan', summary: '' })).part.summary, '', '계획 줄에는 싣지 않아요');
});

test('Claude: 승인을 물을 때 그 도구 호출의 번호를 함께 줘요', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-ask-rows-'));
  const asked = [];
  const query = ({ options }) => ({ async *[Symbol.asyncIterator]() {
    await options.canUseTool('Bash', { command: 'npm test' }, { signal: new AbortController().signal, toolUseID: 'toolu_1' });
    await options.canUseTool('mcp__x__do', { a: 1 }, { signal: new AbortController().signal, toolUseID: 'toolu_2', mcpServer: { name: 'x', source: 'dynamic' } });
    yield { type: 'result', subtype: 'success', result: '끝', session_id: 's1' };
  }, interrupt: async () => {}, close: () => {} });
  const undo = setClaudeDepsForTest({ query, locate: async () => '/fake/claude' });
  try {
    for (const mode of ['chat', 'question-own']) await runClaude({ mode, cwd: home, prompt: 'x', system: '', roomAllowed: new Set(), askApproval: async (r) => { asked.push(r.call); return 'once'; } }); // 내 질문 조사는 다른 길로 물어요
  } finally { undo(); rmSync(home, { recursive: true, force: true }); }
  assert.deepEqual(asked, ['toolu_1', 'toolu_2', 'toolu_1', 'toolu_2']);
});

test('Codex: 명령·파일은 그 일의 번호, 컴퓨터 사용은 호출 번호. 더 넓은 권한을 묻는 요청과 다른 도구를 가리키는 번호는 짝짓지 않아요', () => {
  const { askCall, describeApproval } = codex;
  const of = (method, params, more) => askCall(params, describeApproval(method, params, null, '/w'), more);
  assert.equal(of('item/commandExecution/requestApproval', { itemId: 'i1', command: 'npm test', cwd: '/w' }), 'i1');
  assert.equal(of('item/commandExecution/requestApproval', { itemId: 'i1', command: 'npm test', cwd: '/w' }, { prefix: 'kid/' }), 'kid/i1');
  assert.equal(of('execCommandApproval', { callId: 'c1', command: ['npm', 'test'], cwd: '/w' }), 'c1');
  assert.equal(of('item/permissions/requestApproval', { itemId: 'i1', permissions: { network: { enabled: true } } }), '');
  const control = { serverName: 'cua_repl', message: 'Allow Computer Use to use "Calculator"?', _meta: { codex_approval_kind: 'mcp_tool_call', connector_id: 'computer-use', persist: ['session'], tool_call_id: 'k1', tool_name: 'click', tool_params: { app: 'com.apple.calculator' } } };
  assert.equal(of('mcpServer/elicitation/request', control), 'k1');
  const mcp = { request: 'mcpTool', server: 'docs', kind: 'other' }, params = { _meta: { callId: 'm1' } };
  assert.equal(askCall(params, mcp, { parts: [{ id: 'm1', kind: 'tool', tool: 'Bash', label: '명령' }] }), '', '다른 도구의 줄을 가리키는 번호');
  assert.equal(askCall(params, mcp, { parts: [] }), '');
  assert.equal(askCall({ itemId: 'i1' }, null), '');
});

test('ACP: 요청의 도구 번호를 그 조각의 번호로. 아직 모르는 도구면 비어요', async () => {
  const route = updateTranslator(liveFeed(), { cwd: '/w' });
  assert.equal(route.partOf('t1'), '');
  route({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'npm test', kind: 'execute', status: 'pending', rawInput: { command: 'npm test' } });
  assert.equal(route.partOf('t1'), 't1');
  const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  const asked = [];
  try {
    const r = await pool.run({ agent: 'cursor', cwd: process.cwd(), prompt: '승인 받고 해 줘', scope: 'rows', askApproval: async (q) => { asked.push(q.call); return 'once'; } });
    assert.equal(asked.length, 1);
    assert.ok(r.parts.some((p) => p.id === asked[0] && p.kind === 'tool'), `${asked} · ${r.parts.map((p) => p.id)}`);
    assert.equal(joinAsks([...r.parts, ask(1, asked[0])]).some((p) => p.kind === 'approval'), false);
  } finally { pool.closeAll(); }
});
