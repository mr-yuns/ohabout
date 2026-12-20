// Mac 화면의 흐름 작업 시작 줄(FlowStartRow.jsx)과 남의 글 확인 카드(ApprovalDialog.jsx), 3a-2.
// 폰(mobile/test/flow-start.test.mjs)과 같은 글·단추 차례(core/flowStart.mjs)인지, 문구에 괄호 조사·"AI"가 없는지 그려서 봐요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FLOW_START_TEXT, flowStartRow } from '../core/flowStart.mjs';
import { WS_TEXT, discardAllText } from '../core/workspaceText.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-flow-start-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(rel, import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty' } });
  return import(pathToFileURL(out).href);
}
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

test('시작 줄: "할 일이 왔어요" · 「제목」 · 까닭 · [시작] · [지시 더하기] 차례, 도는 중에는 [지시 더하기]만, 카드가 떠 있으면 단추 없음', async () => {
  const { default: FlowStartRow } = await load('../src/components/FlowStartRow.jsx', 'row');
  const flow = { auto: true, incoming: [{ taskId: 10, title: '로그인 버그 고치기', why: 'new' }], results: [], running: null, confirming: null };
  const html = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow, onToast: () => {} }));
  const order = [FLOW_START_TEXT.incomingTitle, '「로그인 버그 고치기」', FLOW_START_TEXT.why.new, `>${FLOW_START_TEXT.startButton}<`, `>${FLOW_START_TEXT.noteButton}<`].map((t) => html.indexOf(t));
  assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), `차례 ${order}`);
  // 자동 진행 안내는 시작 줄에 겹쳐 싣지 않아요(스위치 도움말과 why.new 가 같은 말을 되풀이하지 않게)
  assert.equal((html.match(/\[시작\]/g) || []).length, 1, '[시작] 안내는 한 번');
  assert.ok(!FLOW_START_TEXT.autoHelp.includes('[시작]'), '스위치 도움말은 [시작] 이야기를 하지 않음');
  const noWs = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow, ws: { has: false, available: true }, onToast: () => {} }));
  // 작업 공간이 없을 때: 까닭 줄(why.new)이 이미 '[시작]을 누르면 …에서 시작해요'라고 말하니 '작업 공간을 열고 시작해요'를 겹쳐 싣지 않아요
  assert.ok(!noWs.includes(FLOW_START_TEXT.needWorkspace) && noWs.includes(FLOW_START_TEXT.why.new), '같은 안내를 두 번 싣지 않음');
  const running = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { ...flow, incoming: [], running: { kind: 'work', taskId: 10 }, runningTitle: '로그인 버그 고치기' }, onToast: () => {} }));
  assert.ok(running.includes(FLOW_START_TEXT.running('로그인 버그 고치기')) && !running.includes(`>${FLOW_START_TEXT.startButton}<`));
  const card = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { ...flow, confirming: 10 }, onToast: () => {} }));
  assert.ok(card.includes(FLOW_START_TEXT.confirming) && !card.includes('<button'));
  const review = flowStartRow({ results: [{ taskId: 10, title: '로그인', outcome: 'done' }] });
  assert.deepEqual([review.kind, review.buttons], ['review', ['note']]);
  assert.equal(renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { incoming: [] }, onToast: () => {} })), '');
  assert.equal(renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow, archived: true, onToast: () => {} })), '', '보관한 대화에서는 보이지 않음');
});

test('남의 글 확인 카드: 제목·할 일·대화·플랫폼, [취소]·[실행](위험)·[매번 묻기로 실행](기본) 차례, 플랫폼마다 사실대로 적은 설명(이름 없이 표에서), 채팅 안 카드도 같음', async () => {
  const { default: ApprovalDialog } = await load('../src/dialogs/ApprovalDialog.jsx', 'dialog');
  const { foreignNotes } = await import('../core/flowStart.mjs');
  const { ASK_MODE } = await import('../electron/flowGate.mjs');
  const req = { id: 3, kind: 'flowForeign', roomId: 1, roomTitle: '로그인', ai: 'kiro', tool: '흐름 작업', detail: '로그인 버그 고치기', flow: { title: '로그인 버그 고치기', platform: 'kiro', askMode: ASK_MODE.kiro }, expiresAt: Date.now() + 30 * 60e3 };
  const html = renderToStaticMarkup(React.createElement(ApprovalDialog, { req, more: 0, onAnswer: () => {} }));
  assert.ok(html.includes(FLOW_START_TEXT.foreignTitle.split('. ')[0]));
  for (const t of ['로그인 버그 고치기', 'Kiro', ...foreignNotes(ASK_MODE.kiro).map((l) => l.slice(0, 20))]) assert.ok(html.includes(t), t);
  assert.ok(html.includes(FLOW_START_TEXT.foreignRunNote), '[실행]은 작업 폴더 밖에도 닿을 수 있다는 줄');
  const buttons = ['취소', '실행', '매번 묻기로 실행'].map((t) => html.indexOf(`>${t}<`));
  assert.ok(buttons.every((i, n) => i >= 0 && (n === 0 || i > buttons[n - 1])), `단추 ${buttons}`);
  assert.match(html, /class="btn danger"[^>]*>(<[^>]+>)*실행</, '[실행]은 위험 단추');
  assert.match(html, /class="btn primary"[^>]*>(<[^>]+>)*매번 묻기로 실행</, '기본은 [매번 묻기로 실행]');
  // 플랫폼마다 "매번 묻기"가 하는 일이 달라 설명도 달라요(플랫폼 이름이 아니라 매번 묻기 값으로 고름)
  // 바깥 글만 든 차례는 첫 줄도 그 사실대로(3a-2 2차)
  assert.equal(foreignNotes('', 'external')[0], FLOW_START_TEXT.externalNote);
  const ext = renderToStaticMarkup(React.createElement(ApprovalDialog, { req: { ...req, flow: { ...req.flow, foreign: 'external' } }, more: 0, onAnswer: () => {} }));
  assert.ok(ext.includes(FLOW_START_TEXT.externalTitle.split('. ')[0]) && ext.includes(FLOW_START_TEXT.externalNote.slice(0, 20)) && !ext.includes(FLOW_START_TEXT.foreignNote.slice(0, 20)));
  const asks = new Set(Object.values(ASK_MODE).map((m) => foreignNotes(m)[1]));
  assert.equal(asks.size, new Set(Object.values(ASK_MODE)).size);
  for (const m of Object.values(ASK_MODE)) assert.ok(!/Claude|Codex|Kiro|Gemini|Antigravity|Cursor/.test(foreignNotes(m).join(' ')), '설명에 플랫폼 이름 없음');
  // 채팅 안 카드(AiParts)·폰 시트도 같은 표(FOREIGN_CHOICES·foreignNotes)로 그려요(단추 차례·위험·기본·설명이 한 곳에서)
  for (const rel of ['../src/components/AiParts.jsx', '../../mobile/src/ui/Approvals.jsx']) {
    const src = fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    assert.match(src, /foreignChoices\(t\)\.map\(\(c\) => [^\n]*\$\{c\.primary \? ' primary' : ''\}\$\{c\.danger \? ' danger' : ''\}/, rel);
    assert.match(src, /foreignNotes\([a-z]+\.flow\?\.askMode, [a-z]+\.flow\?\.foreign, t\)/, rel);
  }
  assert.doesNotMatch(html, /\bAI\b/);
  assert.ok(!html.includes('approval-remember') && !html.includes('type="checkbox"'), '항상 승인할 범위(체크 상자 묶음)는 없음');
});

test('문구: 괄호 조사·"AI" 없음, 해요체, 이름 뒤에 조사를 붙이지 않음', () => {
  const texts = [...Object.values(FLOW_START_TEXT).flatMap((v) => (typeof v === 'function' ? [v('로그인')] : typeof v === 'object' ? Object.values(v) : [v])), WS_TEXT.sizing, WS_TEXT.sizingHelp, discardAllText({ closed: 1, failed: [{ name: 'GitHub', why: '' }] }).text];
  for (const t of texts) {
    assert.doesNotMatch(t, /\((을|를|이|가|은|는|와|과)\)/, t);
    assert.doesNotMatch(t, /\bAI\b/, t);
  }
  assert.equal(FLOW_START_TEXT.waitingOther('박동료'), '박동료 님이 시작하기를 기다리는 중');
});

test('3차 C: 지난 단계의 결과·질문은 이번 단계 새 할 일의 [시작]을 숨기지 않고 보조 단추 [확인하기]로, 그 할 일의 것·같은 단계의 것은 [확인하기]로 바꿔요(시작 줄·진행 줄·할 일 줄 같은 기준)', async () => {
  const { flowStartButtons, blocksStart } = await import('../core/flowStart.mjs');
  const { progressLine } = await import('../src/lib/flow.js');
  const incoming = [{ taskId: 10, title: '로그인 버그 고치기', why: 'new', stageId: 's2' }];
  const past = { id: 'r1', taskId: 9, title: '지난 단계 일', outcome: 'ask', stageId: 's1' };
  const row = flowStartRow({ incoming, results: [past] });
  assert.deepEqual([row.kind, row.taskId, row.resultId], ['incoming', 10, 'r1']);
  assert.deepEqual(flowStartButtons(row).map((b) => [b.label, b.primary]), [['시작', true], ['확인하기', false], ['지시 더하기', false]], '[시작]이 주 단추, [확인하기]는 보조');
  const pastDone = flowStartRow({ incoming, results: [{ ...past, outcome: 'done' }] });
  assert.equal(pastDone.kind, 'incoming', '지난 단계의 완료 결과도 막지 않음');
  for (const block of [{ ...past, stageId: 's2' }, { ...past, taskId: 10, stageId: undefined }]) {
    const r = flowStartRow({ incoming, results: [block] });
    assert.deepEqual([r.kind, flowStartButtons(r).map((b) => b.label)], ['check', ['확인하기']], '같은 단계·그 할 일의 것은 막음');
  }
  assert.equal(blocksStart(past, 10, 's2'), false);
  // 그려 보기: Mac 의 시작 줄에 두 단추가 모두 보여요
  const { default: FlowStartRow } = await load('../src/components/FlowStartRow.jsx', 'row3c');
  const html = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { incoming, results: [past] }, onToast: () => {} }));
  assert.ok(html.indexOf('>시작<') > 0 && html.indexOf('>확인하기<') > html.indexOf('>시작<'));
  assert.match(html, /class="btn sm primary"[^>]*>시작</);
  // 진행 줄: 멈춘 할 일과 다른 단계의 확인할 것이면 [시작] + 보조 [확인하기](cta2), 같은 단계면 [확인하기]
  const stages = [{ id: 's1', label: '기획', roles: [] }, { id: 's2', label: '개발', roles: [] }];
  const base = { room: { id: 1, kind: 'feature', stage: 's2', stages, flow: true, stageSeq: 1, archived: false }, members: [{ userId: 1, name: '나', role: '' }], meId: 1, tasks: [{ id: 7, stageId: 's2', ownerId: 1, status: 'todo', title: '멈춘 일', stageSeq: 1 }], passes: [], now: Date.now() };
  const line = progressLine({ ...base, flow: { held: { 7: '멈춤' }, results: [past] } });
  assert.deepEqual([line.cta?.kind, line.cta?.taskId, line.cta2?.kind, line.cta2?.resultId], ['start', 7, 'review', 'r1']);
  const same = progressLine({ ...base, flow: { held: { 7: '멈춤' }, results: [{ ...past, stageId: 's2' }] } });
  assert.deepEqual([same.cta?.kind, same.cta2], ['review', undefined]);
  // 할 일 줄(FlowPanel.jsx)도 같은 기준을 써요
  const panel = fs.readFileSync(new URL('../src/components/FlowPanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /checkFirst = \(flow\?\.results \|\| \[\]\)\.find\(\(r\) => blocksStart\(r, task\.id, stageId\)\)/);
});

test('3차 D: [확인하기]가 카드를 찾지 못하면(진행 현황이 닫힘) 조용히 끝나지 않고 "진행 현황에서 확인해 주세요." 알림, 접힌 칸 안의 카드는 펼쳐서 보여요', async () => {
  const { openFlowResult } = await load('../src/components/FlowStartRow.jsx', 'row3d');
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  try {
    globalThis.CSS = { escape: String };
    globalThis.document = { querySelector: () => null };
    const missed = [];
    assert.equal(openFlowResult('r1', { onMissing: () => missed.push('r1') }), false);
    await new Promise((r) => setTimeout(r, 260));
    assert.deepEqual(missed, ['r1'], '다시 찾아도 없으면 알림');
    assert.equal(FLOW_START_TEXT.checkInFlow, '진행 현황에서 확인해 주세요.');
    // 접힌 칸(details) 안의 카드: 펼치고 초점
    const details = { open: false, parentElement: null };
    const el = { closest: (sel) => (sel === 'details:not([open])' && !details.open ? details : null), scrollIntoView() {}, focus() { el.focused = true; } };
    details.parentElement = { closest: () => null };
    globalThis.document = { querySelector: () => el };
    assert.equal(openFlowResult('r2', { onMissing: () => missed.push('r2') }), true);
    assert.deepEqual([details.open, el.focused, missed.length], [true, true, 1]);
    // 알림을 거는 곳: 시작 줄 [확인하기]·작업 공간 패널·진행 줄
    const src = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    for (const f of ['../src/components/FlowStartRow.jsx', '../src/components/WorkspacePanel.jsx', '../src/App.jsx']) assert.match(src(f), /openFlowResult\([^)]*\{ onMissing: \(\) => (?:onToast\?\.|notify)\(flowStartText\((?:t|tNow)\)\.checkInFlow\)/, f);
  } finally { Object.assign(globalThis, saved); }
});

test('3차 9: 같은 세션 알림·작업 기억 알림은 주황 상자가 아니라 낮은 강조의 줄, 둘이 함께면 한 묶음 안에 두 줄(폰과 같은 차례), 하나만이면 한 줄', async () => {
  const { WorkspaceNotes } = await load('../src/components/WorkspaceParts.jsx', 'notes');
  const both = renderToStaticMarkup(React.createElement(WorkspaceNotes, { roomId: 1, ws: { has: true, sharedNotice: 'members', memoryTaint: 'external' } }));
  assert.equal((both.match(/class="ws-alerts"/g) || []).length, 1, '한 묶음');
  assert.equal((both.match(/class="ws-alert"/g) || []).length, 2, '두 줄');
  assert.ok(both.indexOf(FLOW_START_TEXT.sharedNotice) < both.indexOf(FLOW_START_TEXT.memoryNoticeExternal), '같은 세션 알림 → 작업 기억 알림');
  const order = [FLOW_START_TEXT.memoryOpen, FLOW_START_TEXT.memoryOk].map((t) => both.indexOf(`>${t}<`));
  assert.ok(order[0] > 0 && order[1] > order[0], '[작업 기억 위치 열기] → [확인했어요]');
  const one = renderToStaticMarkup(React.createElement(WorkspaceNotes, { roomId: 1, ws: { has: true, memoryTaint: 'members' } }));
  assert.equal((one.match(/class="ws-alert"/g) || []).length, 1);
  assert.equal(renderToStaticMarkup(React.createElement(WorkspaceNotes, { roomId: 1, ws: { has: true } })), '');
  const css = fs.readFileSync(new URL('../src/components/workspace.css', import.meta.url), 'utf8');
  assert.match(css, /\.ws-alert \{[^}]*flex-wrap: wrap;[^}]*color: var\(--sub\)/, '좁으면 줄바꿈, 낮은 강조');
  assert.doesNotMatch(css, /\.ws-alerts? \{[^}]*warn-bg/, '주황 상자가 아님');
});
