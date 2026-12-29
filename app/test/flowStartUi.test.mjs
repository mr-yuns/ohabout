// Mac 화면의 흐름 작업 시작 줄(FlowStartRow.jsx)과 남의 글 확인 카드(ApprovalDialog.jsx), 3a-2.
// 폰(mobile/test/flow-start.test.mjs)과 같은 글·단추 차례(core/flowStart.mjs)인지, 문구에 괄호 조사·"AI"가 없는지 그려서 봐요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { mountMini } from './support/miniDom.mjs';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FLOW_START_TEXT, flowStartRow } from '../core/flowStart.mjs';
import { WS_TEXT, discardAllText } from '../core/workspaceText.mjs';
import { loadMac, mac } from './support/macScreen.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-flow-start-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(rel, import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty' } });
  return import(pathToFileURL(out).href);
}
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

test('시작 줄: "할 일이 왔어요" · 「제목」 · [지시 더하기] · [시작](주 단추가 맨 끝) 차례, 까닭은 새로 온 할 일이 아닐 때만, 도는 중에는 [지시 더하기]만, 카드가 떠 있으면 단추 없음', async () => {
  const { default: FlowStartRow } = await load('../src/components/FlowStartRow.jsx', 'row');
  const flow = { auto: true, incoming: [{ taskId: 10, title: '로그인 버그 고치기', why: 'new' }], results: [], running: null, confirming: null };
  const html = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow, onToast: () => {} }));
  const order = [FLOW_START_TEXT.incomingTitle, '「로그인 버그 고치기」', `>${FLOW_START_TEXT.noteButton}<`, `>${FLOW_START_TEXT.startButton}<`].map((t) => html.indexOf(t));
  assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), `차례 ${order}`);
  // "[시작]을 누르면 … 시작해요"는 바로 옆 단추와 같은 말이라 싣지 않아요(DM-93)
  assert.equal((html.match(/\[시작\]/g) || []).length, 0);
  const again = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { ...flow, incoming: [{ ...flow.incoming[0], why: 'answers' }] }, onToast: () => {} }));
  assert.ok(again.includes(FLOW_START_TEXT.why.answers), '답이 와서 다시 온 것은 까닭을 말함');
  const noWs = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow, ws: { has: false, available: true }, onToast: () => {} }));
  // 작업 공간이 없어도 [시작]이 알아서 열어요. 그렇다고 미리 적지 않아요(D-24)
  assert.equal(noWs, html);
  assert.match(fs.readFileSync(new URL('../src/components/WorkspacePanel.jsx', import.meta.url), 'utf8'), /empty=\{wsGate && todoWaiting \? \(prefill\?\.roomId === room\.id \? <p [^>]*>\{t\('workspace\.core\.room\.startToOpenFill'\)\}<\/p> : <span hidden \/>\)/);
  const running = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { ...flow, incoming: [], running: { kind: 'work', taskId: 10 }, runningTitle: '로그인 버그 고치기' }, onToast: () => {} }));
  assert.ok(running.includes(FLOW_START_TEXT.running('로그인 버그 고치기')) && !running.includes(`>${FLOW_START_TEXT.startButton}<`));
  const card = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { ...flow, confirming: 10 }, onToast: () => {} }));
  assert.ok(card.includes(FLOW_START_TEXT.confirming) && !card.includes('<button'));
  const review = flowStartRow({ results: [{ taskId: 10, title: '로그인', outcome: 'done' }] });
  assert.deepEqual([review.kind, review.buttons], ['review', ['note', 'check']]);
  assert.equal(renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { incoming: [] }, onToast: () => {} })), '');
  assert.equal(renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow, archived: true, onToast: () => {} })), '', '보관한 대화에서는 보이지 않음');
});

test('남의 글 확인 카드: 제목·설명은 한 줄씩, 단추 둘 [취소]·[묻고 실행](기본)과 글자 단추 [묻지 않고 실행](위험), 채팅 안 카드·폰도 같은 표(DP-52)', async () => {
  const { default: ApprovalDialog } = await load('../src/dialogs/ApprovalDialog.jsx', 'dialog');
  const req = { id: 3, kind: 'flowForeign', roomId: 1, roomTitle: '로그인', ai: 'kiro', tool: '흐름 작업', detail: '로그인 버그 고치기', flow: { title: '로그인 버그 고치기', platform: 'kiro', askMode: '' }, expiresAt: Date.now() + 30 * 60e3 };
  const draw = (r) => renderToStaticMarkup(React.createElement(ApprovalDialog, { req: r, more: 0, onAnswer: () => {} }));
  const html = draw(req);
  for (const t of [FLOW_START_TEXT.sharedShort, '로그인 버그 고치기', 'Kiro']) assert.ok(html.includes(t), t);
  assert.equal(html.match(/class="approval-note"/g).length, 1, '설명은 한 줄');
  assert.ok(html.includes(FLOW_START_TEXT.foreignNote));
  assert.match(html, /class="btn text danger-text foot-aside"[^>]*>(<[^>]+>)*묻지 않고 실행</, '되돌릴 수 없는 쪽은 이름이 말하는 글자 단추');
  assert.match(html, /class="btn"[^>]*>(<[^>]+>)*취소</);
  assert.match(html, /class="btn primary"[^>]*>(<[^>]+>)*묻고 실행</, '기본은 [묻고 실행]');
  // Tab 으로 닿는 차례는 문서 차례: 위험한 단추가 맨 뒤, 보이는 자리만 왼쪽 끝(.foot-aside)
  const order = (src) => ['취소', '묻고 실행', '묻지 않고 실행'].map((t) => src.indexOf(`>${t}<`));
  const at = order(html);
  assert.ok(at[0] >= 0 && at[1] > at[0] && at[2] > at[1], `파란 단추는 오른쪽 끝 ${at}`);
  assert.match(fs.readFileSync(fileURLToPath(new URL('../src/styles.css', import.meta.url)), 'utf8'), /:has\(> \.foot-aside\) \{ flex-flow: row-reverse wrap; justify-content: flex-start; \}\n:is\(\.modal-foot, \.ai-approval-foot\):has\(> \.foot-aside\) > \.primary \{ order: -1; \}\n\.foot-aside \{ margin-right: auto; \}/);
  const { ApprovalDock } = await load('../src/components/AiParts.jsx', 'parts');
  const card = order(renderToStaticMarkup(React.createElement(ApprovalDock, { list: [{ id: 3, req, part: { id: 'p', kind: 'approval', state: 'pending' } }], index: 0, onPick() {}, onToast() {} })));
  assert.ok(card[0] >= 0 && card[1] > card[0] && card[2] > card[1], `대화 안 카드도 같은 차례 ${card}`);
  // 바깥 글만 든 차례는 제목도 그 사실대로(3a-2 2차)
  const ext = draw({ ...req, flow: { ...req.flow, foreign: 'external' } });
  assert.ok(ext.includes(FLOW_START_TEXT.externalShort) && !ext.includes(FLOW_START_TEXT.sharedShort));
  // 채팅 안 카드(AiParts)·폰 시트도 같은 표로
  for (const rel of ['../src/components/AiParts.jsx', '../../mobile/src/ui/Approvals.jsx']) {
    const src = fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    assert.match(src, /foreignChoices\(t\)/, rel);
    assert.match(src, /flowStartText\(t\)\.foreignNote/, rel);
    assert.match(src, /text danger-text/, rel);
  }
  assert.doesNotMatch(html, /\bAI\b/);
  assert.ok(!html.includes('approval-remember') && !html.includes('type="checkbox"'), '항상 승인할 범위(체크 상자 묶음)는 없음');
});

test('문구: 괄호 조사·"AI" 없음, 해요체, 이름 뒤에 조사를 붙이지 않음', () => {
  const texts = [...Object.values(FLOW_START_TEXT).flatMap((v) => (typeof v === 'function' ? [v('로그인')] : typeof v === 'object' ? Object.values(v) : [v])), WS_TEXT.sizing, discardAllText({ closed: 1, failed: [{ name: 'GitHub', why: '' }] }).text];
  for (const t of texts) {
    assert.doesNotMatch(t, /\((을|를|이|가|은|는|와|과)\)/, t);
    assert.doesNotMatch(t, /\bAI\b/, t);
  }
  assert.equal(FLOW_START_TEXT.waitingOther('박동료'), '박동료 님이 시작하기를 기다리는 중');
});

test('[확인하기]는 그 결과의 할 일 줄에만: 다른 할 일은 [시작]·[에이전트에게 맡기기] 그대로예요(시작 줄·진행 줄·할 일 줄)', async (t) => {
  const { flowStartButtons } = await import('../core/flowStart.mjs');
  const { progressLine } = await import('../src/lib/flow.js');
  const incoming = [{ taskId: 10, title: '로그인 버그 고치기', why: 'new', stageId: 's2' }];
  const past = { id: 'r1', taskId: 9, title: '지난 단계 일', outcome: 'ask', stageId: 's1' };
  // 시작 줄: 지난 단계의 확인할 것은 새 할 일의 줄에 끼지 않아요. 같은 단계의 것은 그 결과의 할 일 이름으로 줄이 바뀌어요
  for (const outcome of ['ask', 'done']) {
    const row = flowStartRow({ incoming, results: [{ ...past, outcome }] });
    assert.deepEqual([row.kind, row.taskId, row.resultId, flowStartButtons(row).map((b) => [b.label, b.primary])], ['incoming', 10, undefined, [['지시 더하기', false], ['시작', true]]]);
  }
  for (const [block, id] of [[{ ...past, stageId: 's2' }, 9], [{ ...past, taskId: 10, stageId: undefined }, 10]]) {
    const r = flowStartRow({ incoming, results: [block] });
    assert.deepEqual([r.kind, r.taskId, flowStartButtons(r).map((b) => b.label)], ['check', id, ['확인하기']]);
  }
  const { default: FlowStartRow } = await load('../src/components/FlowStartRow.jsx', 'row3c');
  const html = renderToStaticMarkup(React.createElement(FlowStartRow, { roomId: 1, flow: { incoming, results: [past] }, onToast: () => {} }));
  assert.ok(!html.includes('>확인하기<'));
  assert.match(html, /class="btn sm primary"[^>]*>시작</);
  // 진행 줄: 멈춘 할 일의 결과일 때만 [확인하기]
  const stages = [{ id: 's1', label: '기획', roles: [] }, { id: 's2', label: '개발', roles: [] }];
  const base = { room: { id: 1, kind: 'feature', stage: 's2', stages, flow: true, stageSeq: 1, archived: false }, members: [{ userId: 1, name: '나', role: '' }], meId: 1, tasks: [{ id: 7, stageId: 's2', ownerId: 1, status: 'todo', title: '멈춘 일', stageSeq: 1 }], passes: [], now: Date.now() };
  const line = (result) => { const l = progressLine({ ...base, flow: { held: { 7: '멈춤' }, results: [result] } }); return [l.cta?.kind, l.cta?.taskId, l.cta?.resultId, l.cta2]; };
  assert.deepEqual(line(past), ['start', 7, undefined, undefined]);
  assert.deepEqual(line({ ...past, stageId: 's2' }), ['start', 7, undefined, undefined], '같은 단계의 다른 할 일');
  assert.deepEqual(line({ ...past, taskId: 7, stageId: 's2' }), ['review', 7, 'r1', undefined]);
  // 할 일 줄(에이전트가 만든 것은 줄 끝, 사람이 적은 것은 펼친 칸)
  const { TaskRow } = await load('../src/components/FlowPanel.jsx', 'taskrow10');
  const row = (id, byAi) => React.createElement(TaskRow, { task: { id, stageId: 's1', stageSeq: 1, title: `할 일 ${id}`, note: '적어 둔 것', ownerId: 1, createdBy: 1, status: 'todo', revision: 1, byAi }, stageId: 's1', roomId: 1, user: { id: 1 }, mine: true, running: false, canAi: true, reveal,
    flow: { wsReady: true, incoming: [], results: [{ id: 'r', taskId: 10, title: '할 일 10', outcome: 'done', stageId: 's1' }] }, onTasks() {}, onToast() {}, onFlowState() {} });
  const reveal = { nonce: 1 };
  const page = await mountMini(t, act);
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} }); // 초점은 이 시험에서 보지 않아요
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
  const names = async (...x) => { await page.render(React.createElement('ul', { key: x.join() }, row(...x))); return [...page.container.querySelectorAll('button')].map((b) => b.textContent).filter((b) => ['확인하기', '시작', '에이전트에게 맡기기'].includes(b)); };
  assert.deepEqual([await names(10, true), await names(12, true)], [['확인하기'], ['시작']]);
  assert.deepEqual([await names(10, false), await names(12, false)], [['확인하기'], ['에이전트에게 맡기기']]);
});

test('되풀이 때문에 시작하지 않은 할 일은 그 할 일 줄에 까닭과 [시작]이 보여요(사람이 적은 할 일·여럿·되풀이를 멈춘 뒤, S2A-20)', async () => {
  const { TaskRow } = await load('../src/components/FlowPanel.jsx', 'taskrow');
  const task = (id, more = {}) => ({ id, stageId: 's1', stageSeq: 1, title: `할 일 ${id}`, note: '', ownerId: 1, createdBy: 1, status: 'todo', revision: 1, ...more });
  const draw = (flow, x = task(12), more = {}) => renderToStaticMarkup(React.createElement(TaskRow, { task: x, stageId: 's1', roomId: 1, user: { id: 1 }, mine: true, running: false, flow: { wsReady: true, incoming: [], results: [], ...flow }, canAi: true, onTasks() {}, onToast() {}, onFlowState() {}, ...more }));
  const line = (html) => html.slice(0, html.indexOf('</li>'));
  const HELD = '되풀이가 남아 있어 시작하지 않았어요.';
  const held = line(draw({ byRepeats: { taskId: 12, n: 1, taskIds: [12] } }));
  assert.ok(held.includes(HELD), held);
  assert.match(held, /flow-task-go"[^>]*>시작</, '누를 [시작]이 줄 끝에');
  assert.ok(!line(draw({})).includes('>시작<'), '걸어 두지 않은 사람의 할 일은 그대로');
  assert.ok(!line(draw({ byRepeats: { taskId: 13, n: 1, taskIds: [13] } })).includes(HELD), '다른 할 일의 줄에는 없음');
  assert.ok(line(draw({ byRepeats: { taskId: 13, n: 1, taskIds: [13, 12] } })).includes(HELD), '둘째로 멈춘 할 일도 제 줄에');
  const freed = line(draw({ byRepeats: { taskId: 12, n: 0, taskIds: [12] } }));
  assert.ok(!freed.includes(HELD) && />시작</.test(freed), '되풀이를 멈추면 까닭만 사라짐');
  const agent = line(draw({ byRepeats: { taskId: 12, n: 1, taskIds: [12] }, incoming: [{ taskId: 12, why: 'answers' }] }, task(12, { byAi: true })));
  assert.ok(agent.includes(HELD) && !agent.includes(FLOW_START_TEXT.why.answers), '까닭은 하나만');
  const review = line(draw({ byRepeats: { taskId: 12, n: 1, taskIds: [12] }, results: [{ id: 'r', taskId: 10, outcome: 'done', stageId: 's1' }] }));
  assert.ok(review.includes('>시작<') && !review.includes('>확인하기<'), '다른 할 일의 결과가 있어도 걸 수 있음(결과를 확인하면 시작)');
  for (const more of [{}, { incoming: [{ taskId: 12, why: 'answers' }] }]) {
    const queued = line(draw({ byRepeats: { taskId: 12, n: 1, taskIds: [12] }, running: { taskId: 10 }, queued: { taskId: 12, title: '할 일 12' }, ...more }));
    assert.ok(queued.includes(FLOW_START_TEXT.busy), queued);
    assert.ok(!queued.includes(HELD) && !queued.includes(FLOW_START_TEXT.why.answers), '다시 줄에 세웠으면 기다리는 줄 하나만');
  }
  const open = draw({ byRepeats: { taskId: 12, n: 1, taskIds: [12] } }, task(12), { reveal: { nonce: 1 } });
  assert.equal((open.match(/>(시작|에이전트에게 맡기기)</g) || []).length, 1, '같은 일을 하는 단추는 하나');
});

test('앱을 다시 켠 뒤 혼자 시작하지 않은 할 일은 그 줄에 까닭과 [시작]이 보여요(시작 줄도 같음, S2A-49)', async () => {
  const { TaskRow } = await load('../src/components/FlowPanel.jsx', 'taskrow49');
  const { publicFlow } = await import('../electron/remoteAi.mjs');
  const WHY = { cut: '앞의 할 일이 끊겨 시작하지 않았어요.', card: '확인 카드에 답하지 않아 시작하지 않았어요.', platform: '플랫폼이 바뀌어 시작하지 않았어요.', mode: '승인 방식이 달라 멈췄어요.', consent: '에이전트에 보내는 자료 허용을 철회해서 멈췄어요.', changed: '그사이 할 일이 바뀌었어요.', failed: '시작하지 못했어요.' };
  for (const [why, text] of Object.entries(WHY)) {
    const flow = { wsReady: true, incoming: [], results: [], lineHeld: [{ taskId: 12, why, title: '할 일 12', stageId: 's1' }] };
    const draw = (id, f = flow) => renderToStaticMarkup(React.createElement(TaskRow, { task: { id, stageId: 's1', stageSeq: 1, title: `할 일 ${id}`, note: '', ownerId: 1, createdBy: 1, status: 'todo', revision: 1 }, stageId: 's1', roomId: 1, user: { id: 1 }, mine: true, running: false, flow: f, canAi: true, onTasks() {}, onToast() {}, onFlowState() {} }));
    assert.ok(draw(12).includes(text) && />시작</.test(draw(12)), why);
    assert.ok(!draw(13).includes(text) && !/>시작</.test(draw(13)));
    assert.ok(!draw(12, { ...flow, queued: { taskId: 12, title: '할 일 12' } }).includes(text), '다시 걸면 기다리는 줄만');
    const row = flowStartRow(publicFlow(flow));
    assert.deepEqual([row.kind, row.taskId, row.title, row.sub, row.buttons], ['incoming', 12, '할 일 12', text, ['note', 'start']], '폰이 받는 값도 같음');
  }
  // [시작 취소]·[멈추기] 뒤 남은 [지시 더하기]도 같은 자리에(flow.noted). 시작하지 않은 까닭이 있으면 그 뒤에 이어서
  const base = { wsReady: true, results: [], incoming: [{ taskId: 12, title: '할 일 12', why: 'resume', stageId: 's1' }], noted: [12] };
  const draw = (id, f) => renderToStaticMarkup(React.createElement(TaskRow, { task: { id, stageId: 's1', stageSeq: 1, title: `할 일 ${id}`, note: '', ownerId: 1, createdBy: 1, status: 'todo', revision: 1 }, stageId: 's1', roomId: 1, user: { id: 1 }, mine: true, running: f.running?.taskId === id, canAi: true, flow: f, onTasks() {}, onToast() {}, onFlowState() {} }));
  assert.ok(draw(12, base).includes(FLOW_START_TEXT.noteLeft) && />시작</.test(draw(12, base)));
  assert.ok(!draw(13, base).includes(FLOW_START_TEXT.noteLeft) && !/>시작</.test(draw(13, base)));
  assert.ok(!draw(12, { ...base, running: { kind: 'work', taskId: 12 } }).includes(FLOW_START_TEXT.noteLeft), '도는 할 일에는 보이지 않음');
  assert.equal(flowStartRow(publicFlow(base)).sub, FLOW_START_TEXT.noteLeft);
  assert.equal(flowStartRow(publicFlow({ ...base, lineHeld: [{ taskId: 12, why: 'cut', title: '할 일 12' }] })).sub, `${WHY.cut} ${FLOW_START_TEXT.noteLeft}`);
  assert.equal(flowStartRow({ ...base, noted: undefined }).sub, FLOW_START_TEXT.why.resume, '옛 Mac');
  // 자동 진행을 꺼 둔 채널(새 채널의 기본)은 도착 줄이 없어도 남은 지시를 시작 줄에 보여요(Mac·폰)
  const off = { ...base, incoming: [], notedTask: { taskId: 12, title: '할 일 12', stageId: 's1' } };
  for (const f of [off, publicFlow(off)]) { const row = flowStartRow(f); assert.deepEqual([row.kind, row.taskId, row.title, row.sub, row.buttons], ['incoming', 12, '할 일 12', FLOW_START_TEXT.noteLeft, ['note', 'start']]); }
  assert.equal(flowStartRow(publicFlow({ ...off, noted: [], notedTask: null })), null, '남은 지시가 없으면 줄도 없음');
});

test('기다리는 [시작]이 여럿이면 할 일 줄마다 기다린다고 보이고, 시작 줄은 맨 앞의 것과 남은 수를 말하며 그것을 취소해요. 하나만 알려 주는 옛 Mac 의 값도 읽어요(S2A-38)', async () => {
  const { TaskRow } = await load('../src/components/FlowPanel.jsx', 'taskrow38');
  const draw = (id, queued) => renderToStaticMarkup(React.createElement(TaskRow, { task: { id, stageId: 's1', stageSeq: 1, title: `할 일 ${id}`, note: '', ownerId: 1, createdBy: 1, status: 'todo', revision: 1 }, stageId: 's1', roomId: 1, user: { id: 1 }, mine: true, running: false, flow: { wsReady: true, incoming: [], results: [], running: { kind: 'work', taskId: 10 }, queued }, onToast() {}, onTasks() {} }));
  const all = [{ taskId: 12, title: '가' }, { taskId: 13, title: '나' }, { taskId: 14, title: '다' }];
  const many = { ...all[0], all };
  for (const id of [12, 13, 14]) assert.ok(draw(id, many).includes(FLOW_START_TEXT.busy) && draw(id, many).includes(`>${FLOW_START_TEXT.unqueue}<`), `할 일 ${id}`);
  assert.ok(!draw(15, many).includes(FLOW_START_TEXT.busy));
  assert.ok(draw(12, all[0]).includes(FLOW_START_TEXT.busy) && !draw(13, all[0]).includes(FLOW_START_TEXT.busy), '옛 값');
  const running = { running: { kind: 'work', taskId: 10 }, runningTitle: '앞' };
  const row = (flow) => { const r = flowStartRow(flow); return [r.kind, r.sub, r.queuedId, r.more]; };
  assert.deepEqual(row({ ...running, queued: many }), ['running', '「가」 외 2개 · 이어서 시작해요', 12, undefined]);
  assert.deepEqual(row({ ...running, queued: all[0] }), ['running', '「가」 · 이어서 시작해요', 12, undefined]);
  assert.deepEqual(row({ queued: many }), ['queued', '', 12, 2]);
});

test('3차 D: [확인하기]는 막 연 진행 단계에 카드가 그려질 때까지 스스로 찾아가고("진행 현황에서 확인해 주세요"라고 시키지 않음, D-24), 접힌 칸 안의 카드는 펼쳐서 보여요', async () => {
  const { openFlowResult } = await load('../src/components/FlowStartRow.jsx', 'row3d');
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  try {
    globalThis.CSS = { escape: String };
    globalThis.document = { querySelector: () => null };
    const late = { closest: () => null, scrollIntoView() {}, focus() { late.focused = true; } };
    assert.equal(openFlowResult('r1'), false);
    await new Promise((r) => setTimeout(r, 160));
    globalThis.document = { querySelector: () => late };
    await new Promise((r) => setTimeout(r, 160));
    assert.equal(late.focused, true, '늦게 그려진 카드로도 스스로 가요');
    // 접힌 칸(details) 안의 카드: 펼치고 초점
    const details = { open: false, parentElement: null };
    const el = { closest: (sel) => (sel === 'details:not([open])' && !details.open ? details : null), scrollIntoView() {}, focus() { el.focused = true; } };
    details.parentElement = { closest: () => null };
    globalThis.document = { querySelector: () => el };
    assert.equal(openFlowResult('r2'), true);
    assert.deepEqual([details.open, el.focused], [true, true]);
  } finally { Object.assign(globalThis, saved); }
});

test('작업 공간 위쪽 안내: 한 번에 하나, 한 줄만(남의 글 → 작업 기억), 뒤에 남은 것은 "외 1개", 주황 상자가 아님(DM-123)', async () => {
  const { WorkspaceNotes } = await load('../src/components/WorkspaceParts.jsx', 'notes');
  const draw = (ws) => renderToStaticMarkup(React.createElement(WorkspaceNotes, { roomId: 1, ws: { has: true, ...ws } }));
  const both = draw({ sharedNotice: 'members', memoryTaint: 'external' });
  assert.equal((both.match(/class="ws-alert"/g) || []).length, 1);
  assert.ok(both.includes(FLOW_START_TEXT.sharedShort) && both.includes('외 1개') && both.includes(`>${FLOW_START_TEXT.sharedNoticeClose}<`), both);
  assert.ok(!both.includes(FLOW_START_TEXT.memoryExternal) && !both.includes('aria-expanded'), '펼쳐 볼 긴 풀이는 두지 않아요(D-24)');
  const one = draw({ memoryTaint: 'members' });
  assert.ok(one.includes(FLOW_START_TEXT.memoryShort) && one.includes(`>${FLOW_START_TEXT.memoryOk}<`) && !one.includes('외 1개'), one);
  assert.ok(draw({ sharedNotice: 'external' }).includes(FLOW_START_TEXT.externalShort));
  // [확인]은 남의 글 표시를 푸는 자리라, 무엇을 읽은 뒤에 바뀌었는지 까닭을 꼭 말해요(D-24 로 빼지 않는 글)
  assert.match(FLOW_START_TEXT.memoryShort, /다른 사람의 글을 읽은 뒤/);
  assert.match(FLOW_START_TEXT.memoryExternal, /링크나 문서를 읽은 뒤/);
  assert.ok(draw({ memoryTaint: 'external' }).includes(FLOW_START_TEXT.memoryExternal));
  assert.equal(draw({}), '');
  const css = fs.readFileSync(new URL('../src/components/workspace.css', import.meta.url), 'utf8');
  assert.match(css, /\.ws-alert \{[^}]*color: var\(--sub\)/, '낮은 강조');
  assert.doesNotMatch(css, /\.ws-alert[a-z-]* \{[^}]*warn-bg/, '주황 상자가 아님');
});

// [지시 더하기]에 쓰던 글(S2A-64)
const NOTE = 'textarea';
const work10 = { incoming: [], results: [], running: { kind: 'work', taskId: 10 }, runningTitle: '로그인' };
const result10 = (outcome) => ({ incoming: [], running: null, results: [{ id: 'r1', taskId: 10, title: '로그인', outcome }] });
test('[지시 더하기]: 쓰는 사이 같은 할 일의 상태가 바뀌어도 글과 칸이 그대로이고, 그 상태의 길로 보내며, 보낼 수 없는 동안에도 글을 지우지 않음', async (t) => {
  const mods = await loadMac({ Row: 'src/components/FlowStartRow.jsx', clearPlanDrafts: 'src/lib/flowDrafts.js#clearPlanDrafts' });
  t.after(() => mods.clearPlanDrafts());
  const sent = [];
  const m = await mac(t, mods, { room: { flowNote: async (...a) => { sent.push(a); return { how: 'started', state: null }; } } });
  const show = (flow, roomId = 1) => m.open(mods.Row, { key: 'row', roomId, flow, onToast() {} });
  const value = () => m.all(NOTE).map((el) => m.propsOf(el).value);
  await show(work10);
  await m.press(FLOW_START_TEXT.noteButton);
  await m.type(NOTE, '시험도 더해 줘');
  // 차례가 끝나 결과 확인으로: 그대로 두고 다음 차례에 담아 보냄
  await show(result10('done'));
  assert.deepEqual(value(), ['시험도 더해 줘']);
  // 보낼 수 없는 상태(질문을 확인할 때·확인 카드가 떠 있을 때): 글은 그대로, [보내기] 대신 그 줄의 단추
  await show(result10('ask'));
  assert.deepEqual([value(), !!m.button(FLOW_START_TEXT.noteSend), !!m.button(FLOW_START_TEXT.checkButton)], [['시험도 더해 줘'], false, true]);
  await show({ ...work10, running: null, confirming: 10 });
  assert.deepEqual([value(), !!m.button(FLOW_START_TEXT.noteSend)], [['시험도 더해 줘'], false]);
  // 다른 할 일의 줄로 바뀌면 그 글을 보이지 않고, 돌아오면 그대로
  await show({ ...work10, running: { kind: 'work', taskId: 11 }, runningTitle: '둘째' });
  assert.deepEqual(value(), []);
  // 다른 채널에 다녀와도(줄이 사라졌다 다시 그려짐) 그대로, 다른 채널의 같은 번호에는 없음
  await show(work10, 2);
  assert.deepEqual(value(), []);
  await m.draw(null);
  await show(result10('done'));
  assert.deepEqual(value(), ['시험도 더해 줘']);
  // [멈추기]·실패로 줄이 없어진 채널(자동 진행 꺼짐): 그 할 일 이름과 함께 그대로 보이고 보낼 수 있음
  await show({ incoming: [], results: [], running: null });
  assert.deepEqual([value(), m.text().includes('「로그인」')], [['시험도 더해 줘'], true]);
  await m.press(FLOW_START_TEXT.noteSend);
  assert.deepEqual([sent, value()], [[[1, 10, '시험도 더해 줘', null]], []], '보낸 뒤에만 비움');
});

test('[지시 더하기]: 빈 칸은 남기지 않고, [취소]한 글과 채널 자료를 비운 글은 지움', async (t) => {
  const mods = await loadMac({ Row: 'src/components/FlowStartRow.jsx', clearPlanDrafts: 'src/lib/flowDrafts.js#clearPlanDrafts' });
  const m = await mac(t, mods);
  const show = (flow) => m.open(mods.Row, { roomId: 1, flow, onToast() {} });
  const again = async () => { await m.draw(null); await show(work10); return m.all(NOTE).length; };
  await show(work10);
  await m.press(FLOW_START_TEXT.noteButton);
  assert.equal(await again(), 0, '빈 칸');
  await m.press(FLOW_START_TEXT.noteButton);
  await m.type(NOTE, '글');
  await m.press(FLOW_START_TEXT.noteCancel);
  assert.equal(await again(), 0, '[취소]');
  await m.press(FLOW_START_TEXT.noteButton);
  await m.type(NOTE, '글');
  assert.equal(await again(), 1);
  await m.draw(null);
  mods.clearPlanDrafts(1);
  await show(work10);
  assert.equal(m.all(NOTE).length, 0, '방·계정 자료를 비움');
});

test('[지시 더하기]: 보내는 사이 패널을 닫았다 열어도 같은 글을 다시 보낼 수 없고, 끝나면 비며, 못 보냈으면 글과 [보내기]가 돌아옴', async (t) => {
  const mods = await loadMac({ Row: 'src/components/FlowStartRow.jsx', clearPlanDrafts: 'src/lib/flowDrafts.js#clearPlanDrafts' });
  t.after(() => mods.clearPlanDrafts());
  const sent = [];
  let end;
  const m = await mac(t, mods, { room: { flowNote: (...a) => { sent.push(a[2]); return new Promise((ok, no) => { end = { ok, no }; }); } } });
  const show = () => m.open(mods.Row, { roomId: 1, flow: work10, onToast() {} });
  const value = () => m.all(NOTE).map((el) => m.propsOf(el).value);
  const off = () => !!m.propsOf(m.all(NOTE)[0]).disabled;
  const send = async (text) => { await show(); if (!value().length) await m.press(FLOW_START_TEXT.noteButton); await m.type(NOTE, text); await m.press(FLOW_START_TEXT.noteSend); await m.draw(null); await show(); };
  const finish = (how, v) => m.run(async () => { end[how](v); await new Promise((r) => { setTimeout(r, 5); }); });
  await send('시험도');
  assert.deepEqual([value(), off()], [['시험도'], true], '보내는 중');
  await m.press(FLOW_START_TEXT.noteSend); // 도는 단추는 눌러도 받지 않음
  await m.on(NOTE, 'onKeyDown', { key: 'Enter', metaKey: true });
  await finish('ok', { how: 'steered', state: null });
  assert.deepEqual([value(), sent], [[], ['시험도']]);
  // 보내지 못함
  await send('문서도');
  assert.equal(off(), true);
  await finish('no', new Error('x'));
  assert.deepEqual([value(), off()], [['문서도'], false]);
  // 그사이 달라진 글은 지우지 않음
  await send('문서도 더');
  await m.type(NOTE, '새 글');
  await finish('ok', { how: 'steered', state: null });
  assert.deepEqual([value(), off()], [['새 글'], false]);
});

test('[지시 더하기]: 적지 않은 칸은 줄이 없어지면 함께 없어지고, 남은 글을 다 지우고 고쳐 쓰는 사이에는 칸이 그대로', async (t) => {
  const mods = await loadMac({ Row: 'src/components/FlowStartRow.jsx', clearPlanDrafts: 'src/lib/flowDrafts.js#clearPlanDrafts' });
  t.after(() => mods.clearPlanDrafts());
  const m = await mac(t, mods);
  const show = (flow) => m.open(mods.Row, { roomId: 1, flow, onToast() {} });
  const none = { incoming: [], results: [], running: null };
  for (const text of ['', '  \n']) {
    await show(work10);
    if (!m.all(NOTE).length) await m.press(FLOW_START_TEXT.noteButton);
    await m.type(NOTE, text);
    await show(none);
    assert.equal(m.text(), '', JSON.stringify(text));
  }
  await show(work10);
  if (!m.all(NOTE).length) await m.press(FLOW_START_TEXT.noteButton);
  await m.type(NOTE, '글');
  await show(none);
  await m.type(NOTE, '');
  assert.equal(m.all(NOTE).length, 1, '고쳐 쓰는 중');
  await m.type(NOTE, '다시');
  assert.deepEqual(m.all(NOTE).map((el) => m.propsOf(el).value), ['다시']);
});
