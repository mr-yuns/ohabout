// 2026-11-21 전수 점검에서 고친 흐름 화면을 실제로 그려 확인합니다(앱의 컴포넌트를 묶어 서버 쪽 렌더).
// - 할 일 제안에 올릴 것이 없으면 [승인]만 꺼지고, 다른 길([할 일 없음으로 표시])은 그대로 눌림
// - 분담 요청 카드는 바뀐 요청을 저절로 보이고, 바뀌기 전 글을 보고 누른 것은 받지 않음
// - "내 차례" 창: 읽는 중·실패(다시 시도)·이전 목록을 새로 읽는 중을 구분해 보임
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-ui-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;
const { FlowChecks, FlowStages } = await bundle('../src/components/FlowPanel.jsx', 'flow.mjs');
const { default: MyTurnDialog } = await bundle('../src/dialogs/MyTurnDialog.jsx', 'turn.mjs');

const me = { userId: 1, name: '나', role: '백엔드', ai: 'claude' };
const snap = (ai = 'claude') => ({
  room: { id: 7, title: '채널', kind: 'feature', flow: true, stage: 's1', stageSeq: 1, stages: [{ id: 's1', label: '구현', roles: ['백엔드'] }, { id: 's2', label: '검토', roles: ['QA'] }] },
  me: { ...me, ai }, members: [{ ...me, ai }, { userId: 2, name: '동료', role: '백엔드', ai: 'codex' }], tasks: [],
});
const flowState = (over = {}) => ({ auto: true, ready: true, plans: [], results: [], answers: [], assigned: [], held: {}, ...over });
const render = (props) => renderToStaticMarkup(h(FlowChecks, { user: { id: 1, name: '나' }, online: null, onOpenThread() {}, onFlowState() {}, onFlowReload() {}, onToast() {}, ...props }));

test('할 일 제안: 올릴 항목이 없으면 [승인]만 꺼지고 다른 길(할 일 없음으로 표시)은 눌려요. 무엇을 누르라고 시키지 않아요(D-24)', () => {
  const plan = { id: 'p1', type: 'plan', status: 'pending', stageId: 's1', stageLabel: '구현', at: '2026-11-21T00:00:00Z', items: [], questions: [] };
  const html = render({ snap: snap(), flow: flowState({ plans: [plan] }) });
  assert.match(html, /올릴 할 일과 질문이 없어요\./);
  assert.doesNotMatch(html, /눌러 주세요/);
  assert.match(html, /<button type="button" class="btn[^"]*">할 일 없음으로 표시<\/button>/);
  assert.match(html, /<button type="button" class="btn primary sm" disabled="">승인<\/button>/);
  assert.match(html, /role="group" aria-label="할 일 제안 검토"/);
  const ok = render({ snap: snap(), flow: flowState({ plans: [{ ...plan, items: [{ title: '나눗셈 추가', note: '' }] }] }) });
  // 처음부터 골라져 있어 한 번에 승인(DM-92). 빼려면 왼쪽 체크를 풀어요
  assert.match(ok, /<button type="button" class="btn primary sm">1개 승인<\/button>/);
  assert.match(ok, /role="checkbox" aria-checked="true" aria-label="나눗셈 추가 등록하기"/);
});

test('할 일 제안: 자료가 모자라거나 이미 같은 할 일이 있는 줄은 골라 두지 않고, 하나도 고르지 않으면 [승인]이 꺼져요', () => {
  const plan = { id: 'p2', type: 'plan', status: 'pending', stageId: 's1', stageLabel: '구현', at: '2026-11-21T00:00:00Z', cards: true, questions: [],
    items: [{ title: '환불 화면', certainty: 'guess', why: '문서에 있어요' }, { title: '정산 확인', certainty: 'missing' }, { title: '시험 추가', certainty: 'doc' }] };
  const s = snap();
  const html = render({ snap: { ...s, tasks: [{ id: 1, stageId: 's1', title: '시험 추가', status: 'todo', ownerId: 2, ownerName: '동료' }] }, flow: flowState({ plans: [plan] }) });
  const picks = [...html.matchAll(/role="checkbox" aria-checked="(true|false)" aria-label="([^"]+) 등록하기"/g)].map((x) => [x[2], x[1]]);
  assert.deepEqual(picks, [['환불 화면', 'true'], ['정산 확인', 'false'], ['시험 추가', 'false']]);
  assert.match(html, />1개 승인</);
  assert.equal((html.match(/btn[^"]*primary/g) || []).length, 1, '카드의 주 단추는 하나');
  const none = render({ snap: snap(), flow: flowState({ plans: [{ ...plan, id: 'p3', items: [plan.items[1]] }] }) });
  assert.match(none, /<button type="button" class="btn primary sm" disabled="">승인<\/button>/);
  assert.doesNotMatch(none, /선택해 주세요/);
});

test('분담 요청: AI·자동 진행 여부와 상관없이 같은 카드([거절]·[승인]), 승인하면 어떻게 되는지 따로 적지 않아요(D-24)', () => {
  const assigned = [{ id: 11, type: 'assigned', stageId: 's1', title: '시험 추가', note: '', from: 2, fromName: '동료', at: '2026-11-21T00:00:00Z' }];
  for (const html of [render({ snap: snap(), flow: flowState({ assigned }) }), render({ snap: snap(), flow: flowState({ assigned, auto: false }) }), render({ snap: snap('none'), flow: flowState({ assigned }) })]) {
    assert.match(html, /class="btn danger sm">거절<[\s\S]*class="btn primary sm">승인</);
    assert.doesNotMatch(html, /승인하면/);
  }
});

test('내 차례 창: 처음 읽는 중, 실패하면 가운데 한마디와 [다시 시도], 이전 목록을 새로 읽는 중을 구분', () => {
  const base = { flowChecks: {}, rooms: [], onClose() {}, onOpen() {}, onRetry() {} };
  const first = renderToStaticMarkup(h(MyTurnDialog, { ...base, turn: null, loading: true }));
  assert.match(first, /불러오는 중/);
  assert.doesNotMatch(first, /모두 처리했어요/);
  const failed = renderToStaticMarkup(h(MyTurnDialog, { ...base, turn: null, loading: false, error: '연결이 끊겼어요.' }));
  // 보일 것이 없는 창이라 가운데 짧은 글 + 글자 [다시 시도] 하나(그림 없음, 2026-12-23)
  assert.match(failed, /class="load-fail[^"]*" role="alert"/);
  assert.equal((failed.match(/다시 시도/g) || []).length, 1);
  assert.equal((failed.match(/불러오지 못했어요/g) || []).length, 1, '한 번만 말해요(G8)');
  assert.doesNotMatch(failed, /<button[^>]*retry-btn[^>]*><svg/);
  assert.doesNotMatch(failed, /모두 처리했어요|불러오는 중/);
  const turn = { mine: [], waiting: [] };
  const refreshing = renderToStaticMarkup(h(MyTurnDialog, { ...base, turn, loading: true }));
  // 2026-11 불러오기 표시 통일: 표시 옆 짧은 글은 "~하는 중"(마침표 없음)이고 앞에 작은 스피너(LoadingText)가 붙어요.
  assert.match(refreshing, /<i class="spin sm" aria-hidden="true"><\/i>최신 내용을 불러오는 중</);
  const done = renderToStaticMarkup(h(MyTurnDialog, { ...base, turn, loading: false }));
  assert.match(done, /모두 처리했어요</);
  // 둘 다 비면 묶음 제목·0 배지·묶음마다의 빈 글 없이 빈 상태 하나만(G8)
  assert.doesNotMatch(done, /내가 할 일|기다리는 중|판정하거나 답할 것이 없어요/);
  assert.equal((first.match(/불러오는 중/g) || []).length, 1, '처음 읽는 중에는 표시 하나');
  assert.doesNotMatch(done, /불러오는 중/);
});

test('내 차례 줄의 기한은 짧게(폰의 받은 질문 줄과 같은 말), 화면 낭독은 "기한 …" 온 글', () => {
  const item = { type: 'decision', messageId: 9, roomId: 3, roomTitle: '배포 준비', from: '이동료', createdAt: '2026-12-01T00:00:00Z', title: '올릴까요?', dueAt: new Date(Date.now() - 72 * 3600e3).toISOString() };
  const html = renderToStaticMarkup(h(MyTurnDialog, { flowChecks: {}, rooms: [], onClose() {}, onOpen() {}, onRetry() {}, loading: false, turn: { decisions: [item], questions: [], waiting: [] } }));
  assert.match(html, /<span class="due-chip over" title="[^"]+"><svg[\s\S]*?<\/svg><span role="text" aria-label="기한 3일 지남 · [^"]+까지였어요">3일 지남<\/span><\/span>/);
});

test('할 일 동그라미: 사람이 더한 내 할 일만 눌러 끝내고, 에이전트가 만든 할 일은 진행 표시만(D-19)', () => {
  const s = snap();
  s.tasks = [
    { id: 1, stageId: 's1', stageSeq: 1, title: '사람이 더한 일', ownerId: 1, ownerName: '나', status: 'todo', revision: 0 },
    { id: 2, stageId: 's1', stageSeq: 1, title: '에이전트가 만든 일', ownerId: 1, ownerName: '나', status: 'doing', revision: 0, byAi: true },
    { id: 3, stageId: 's1', stageSeq: 1, title: '에이전트가 끝낸 일', ownerId: 1, ownerName: '나', status: 'done', revision: 0, byAi: true },
  ];
  const html = renderToStaticMarkup(h(FlowStages, { snap: s, user: { id: 1, name: '나' }, online: null, flow: flowState(), local: { roomId: 7, agentAi: 'claude' }, onFlowState() {}, onTasks() {}, onToast() {}, onJump() {}, onOpenThread() {} }));
  assert.deepEqual([...html.matchAll(/role="checkbox"[^>]*aria-label="([^"]*)"/g)].map((m) => /사람이 더한 일/.test(m[1])), [true]);
  assert.equal((html.match(/flow-check still/g) || []).length, 2);
});

test('할 일 줄의 [시작]: 작업 폴더가 없으면 그 자리에서 고르게 하고 이어서 시작한다', async () => {
  const { startFlowTask } = await bundle('../src/components/FlowStartRow.jsx', 'start.mjs');
  const calls = [];
  let folder = false;
  const toasts = [];
  globalThis.window = { room: {
    flowStart: async () => { calls.push('start'); if (!folder) throw Object.assign(new Error('작업 폴더를 선택해 주세요.'), { code: 'no_folder' }); return { incoming: [] }; },
    pickFolder: async () => { calls.push('pick'); return '/work/shop'; },
    setFolder: async (roomId, p) => { calls.push(`set ${roomId} ${p}`); folder = true; return { folder: p }; },
  } };
  assert.ok(await startFlowTask(7, 11, { onToast: (m) => toasts.push(m) }));
  assert.deepEqual(calls, ['start', 'pick', 'set 7 /work/shop', 'start']);
  assert.deepEqual(toasts, [], '시작하면 줄이 바로 바뀌어 따로 알리지 않아요');
  // 고르지 않으면 조용히 그대로
  folder = false; calls.length = 0; toasts.length = 0;
  globalThis.window.room.pickFolder = async () => null;
  assert.equal(await startFlowTask(7, 11, { onToast: (m) => toasts.push(m) }), null);
  assert.deepEqual([calls, toasts], [['start'], []]);
});

test('할 일 줄: 시작할 수 있는 내 할 일마다 펼치지 않아도 줄 끝에 [시작], 채널 정보에 "할 일이 왔어요" 카드를 또 두지 않아요(DM-93)', () => {
  const s = snap();
  const tasks = [{ id: 1, stageId: 's1', title: '환불 화면', status: 'todo', ownerId: 1, ownerName: '나', byAi: true, stageSeq: s.room.stageSeq }, { id: 2, stageId: 's1', title: '정산 확인', status: 'todo', ownerId: 1, ownerName: '나', byAi: true, stageSeq: s.room.stageSeq }];
  const draw = (over) => renderToStaticMarkup(h(FlowStages, { snap: { ...s, tasks }, user: { id: 1, name: '나' }, online: null, flow: flowState({ incoming: [{ taskId: 1, title: '환불 화면', why: 'new' }], ...over }), local: { roomId: 7, agentAi: 'claude' }, onFlowState() {}, onTasks() {}, onToast() {}, onJump() {}, onOpenThread() {} }));
  const html = draw({});
  assert.equal((html.match(/flow-task-go/g) || []).length, 2);
  assert.match(html, /aria-label="환불 화면: 시작"/);
  assert.ok(!html.includes('할 일이 왔어요'));
  assert.ok(draw({ incoming: [{ taskId: 1, title: '환불 화면', why: 'answers' }] }).includes('기다리던 답이 왔어요'));
  assert.ok(!draw({ running: { kind: 'work', taskId: 1 } }).includes('flow-task-go'), '도는 중에는 없음');
});

test('제안·결과 카드: 고친 글이 있을 때만 버리기 전에 묻고, 고르지 않은 할 일이 있으면 등록하기 전에 알려요(MA4a-08)', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { container, doc, render: draw } = await mountMini(t, React.act);
  const calls = [];
  Object.assign(globalThis.window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), room: { flowResolvePlan: async (...a) => { calls.push(a.slice(1)); return {}; }, flowResolveResult: async (...a) => { calls.push(a.slice(1)); } } });
  const plan = { id: 'p8', type: 'plan', status: 'pending', stageId: 's1', stageLabel: '구현', at: '2026-11-21T00:00:00Z', questions: [], items: [{ title: '환불 화면', note: '' }, { title: '정산 확인', note: '' }] };
  await draw(h(FlowChecks, { snap: snap(), user: { id: 1, name: '나' }, online: null, flow: flowState({ plans: [plan] }), onOpenThread() {}, onFlowState() {}, onFlowReload() {}, onToast() {} }));
  const press = (el) => React.act(async () => { el[Object.keys(el).find((k) => k.startsWith('__reactProps'))].onClick({ currentTarget: el, stopPropagation() {}, preventDefault() {} }); });
  const btn = (text) => doc.querySelectorAll('button').find((b) => b.textContent.startsWith(text));
  await press(container.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === '정산 확인 등록하기'));
  await press(btn('1개 승인'));
  assert.equal(calls.length, 0, '묻기 전에는 보내지 않음');
  assert.match(doc.body.textContent, /선택한 1개만 등록하고 나머지 1개는 버릴까요\?/);
  await press(btn('1개 등록'));
  assert.deepEqual([calls[0][1], calls[0][2].items.map((x) => x.title)], ['approve', ['환불 화면']]);
  // 고치지 않았으면 묻지 않고 바로
  await press(btn('할 일 없음으로 표시'));
  assert.equal(calls[1][1], 'decline');
});

test('끝난 단계: 지금 상태(앱 꺼짐·에이전트가 판단)는 보이지 않고, 두고 온 할 일 수는 접힌 줄에 보여요(MA4a-04)', async (t) => {
  const s = snap();
  const done = { ...s, room: { ...s.room, stage: 's2', stages: [{ id: 's1', label: '구현', roles: [] }, { id: 's2', label: '검토', roles: ['QA'] }, { id: 's3', label: '전달', roles: [] }] }, tasks: [{ id: 5, stageId: 's1', title: '문서 고치기', status: 'todo', ownerId: 1, ownerName: '나' }] };
  const base = { user: { id: 1, name: '나' }, online: new Set([1]), flow: flowState(), onFlowState() {}, onTasks() {}, onRoomPatch() {}, onToast() {} };
  const shut = renderToStaticMarkup(h(FlowStages, { snap: done, ...base }));
  assert.match(shut, /1단계 끝남<\/span><span class="flow-group-left">남은 할 일 1개<\/span>/);
  const { mountMini } = await import('./support/miniDom.mjs');
  const { container, render: draw } = await mountMini(t, React.act);
  Object.assign(globalThis.window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), room: {} });
  globalThis.requestAnimationFrame ??= () => 0;
  globalThis.cancelAnimationFrame ??= () => {};
  await draw(h(FlowStages, { snap: done, ...base, taskFocus: { taskId: 5 } }));
  const past = container.querySelectorAll('li').find((li) => /(^| )done( |$)/.test(li.className));
  assert.ok(past.textContent.includes('문서 고치기'), past.textContent);
  for (const word of ['앱 꺼짐', '앱이 꺼져', '각자의 에이전트가']) assert.ok(!past.textContent.includes(word), word);
});

// 누를 수 있는 창 하나를 띄우고, 단추를 누르거나 칸을 고치는 도우미
async function stage(t, room) {
  const { mountMini } = await import('./support/miniDom.mjs');
  const m = await mountMini(t, React.act);
  Object.assign(globalThis.window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), room });
  globalThis.requestAnimationFrame ??= () => 0;
  globalThis.cancelAnimationFrame ??= () => {};
  const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
  return {
    ...m,
    text: () => m.container.textContent,
    button: (label) => m.container.querySelectorAll('button').find((b) => b.textContent.startsWith(label)),
    press: (el) => React.act(async () => { await props(el).onClick({ currentTarget: el, target: el, stopPropagation() {}, preventDefault() {} }); }),
    type: (el, value) => React.act(async () => { props(el).onChange({ target: { value }, currentTarget: { value } }); }),
  };
}
const checks = (flow, over = {}) => h(FlowChecks, { snap: snap(), user: { id: 1, name: '나' }, online: null, flow: flowState(flow), onOpenThread() {}, onFlowState() {}, onFlowReload() {}, onToast() {}, ...over });
const doneResult = (id, over = {}) => ({ id, taskId: 5, title: '환불 화면', outcome: 'done', stageId: 's1', stageLabel: '구현', share: `${id} 결과`, handoff: '', questions: [], at: '2026-11-21T00:00:00Z', ...over });

test('받았는지 모르는 공유는 앱이 같은 요청 번호로 세 번 확인하고, 그래도 모를 때만 [다시 확인]을 보여요(D-24)', async (t) => {
  const calls = [];
  const ui = await stage(t, { flowResolveResult: async (...a) => { calls.push(a.slice(1)); throw new Error('연결할 수 없어요'); } });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = (ms) => React.act(async () => { t.mock.timers.tick(ms); await new Promise(setImmediate); });
  await ui.render(checks({ results: [doneResult('r1', { publishPending: true })] }));
  assert.ok(!ui.button('다시 확인'), '묻는 동안에는 시키지 않음');
  await tick(0);
  await tick(3000);
  assert.ok(!ui.button('다시 확인'));
  await tick(10000);
  await tick(500); // 하는 중 표시가 잠깐 남음
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['r1', 'check'], ['r1', 'check'], ['r1', 'check']], '다시 보내지 않고 확인만');
  assert.ok(ui.button('다시 확인'), ui.text());
  await tick(60000);
  assert.equal(calls.length, 3, '그 뒤로는 스스로 묻지 않음');
});

test('[모두 승인하고 공유]는 카드에서 고친 글을 그대로 올리고, 비워 둔 결과는 남겨요(D-24)', async (t) => {
  const calls = [];
  const ui = await stage(t, { flowResolveResult: async (_room, id, action, body) => { calls.push([id, action, body?.share]); return {}; } });
  await ui.render(checks({ results: [doneResult('b1'), doneResult('b2', { taskId: 6, title: '정산 확인' }), doneResult('b3', { taskId: 7, title: '시험' })] }));
  const boxes = ui.container.querySelectorAll('textarea').filter((x) => x.getAttribute('aria-label') === '채널에 올릴 결과');
  assert.equal(boxes.length, 3);
  await ui.type(boxes[1], '고친 결과');
  await ui.type(boxes[2], '  ');
  await ui.press(ui.button('결과 3개 모두 승인하고 공유'));
  assert.deepEqual(calls, [['b1', 'share', undefined], ['b2', 'share', '고친 결과']]);
});

test('바뀌기 전 분담 요청을 보고 누른 것은 받지 않고, 바뀐 요청을 보인 뒤 그 번호로만 받아요', async (t) => {
  const calls = [];
  const task = { id: 9, title: '새 제목', note: '새 설명', revision: 4, status: 'todo', ownerId: 1, creatorId: 2, assignedBy: 2, createdBy: 2, stageId: 's1' };
  const ui = await stage(t, {
    api: async () => ({ ...snap(), tasks: [task] }), flowState: async () => flowState(),
    flowResolveAssigned: async (_room, id, action, body) => { calls.push([id, action, body.title, body.expectedRevision]); if (body.expectedRevision !== 4) throw Object.assign(new Error('바뀜'), { code: 'task_changed' }); return flowState(); },
  });
  await ui.render(checks({ assigned: [{ id: 9, type: 'assigned', stageId: 's1', title: '옛 제목', note: '', revision: 3, fromName: '동료', at: '2026-11-21T00:00:00Z' }] }));
  const field = () => ui.container.querySelectorAll('input').find((x) => x.className.includes('flow-item-title'));
  await ui.press(ui.container.querySelectorAll('button').find((b) => b.className.includes('primary')));
  assert.deepEqual(calls, [[9, 'approve', '옛 제목', 3]]);
  assert.equal(field().value, '새 제목', '바뀐 내용이 바로 보임');
  await new Promise((r) => setTimeout(r, 450)); // 하는 중 표시가 잠깐 남음
  await React.act(async () => {});
  await ui.press(ui.container.querySelectorAll('button').find((b) => b.className.includes('primary')));
  assert.deepEqual(calls[1], [9, 'approve', '새 제목', 4]);
});

test('기다리는 [시작]은 그 할 일 줄에 보이고 취소할 수 있어요(D-24)', async (t) => {
  const seen = [];
  const ui = await stage(t, { flowUnqueue: async (id, taskId) => { seen.push([id, taskId]); return flowState(); } });
  const s = snap();
  const tasks = [{ id: 5, stageId: 's1', title: '환불 화면', status: 'todo', ownerId: 1, ownerName: '나', byAi: true, revision: 1 }];
  const draw = (more) => ui.render(h(FlowStages, { snap: { ...s, tasks }, user: { id: 1, name: '나' }, online: new Set([1]), flow: flowState({ wsReady: true, queued: { taskId: 5, title: '환불 화면' }, ...more, incoming: [{ taskId: 5, title: '환불 화면', why: 'mine' }] }), onFlowState: (x) => seen.push(!!x), onTasks() {}, onRoomPatch() {}, onToast() {} }));
  await draw({ running: { taskId: 4, title: '취소 화면', kind: 'work' } });
  assert.match(ui.container.textContent, /지금 하는 일이 끝나면 시작해요/);
  await draw({ results: [{ id: 'b1', taskId: 4, title: '취소 화면', at: '2026-11-21T00:00:00Z' }] });
  assert.match(ui.container.textContent, /결과를 확인하면 시작해요/, '일은 끝났고 내 확인만 남았으면 그렇게 말해요');
  assert.ok(!ui.container.querySelectorAll('button').some((b) => b.className.includes('flow-task-go')), '같은 줄에 [시작]을 또 두지 않음');
  await ui.press(ui.button('시작 취소'));
  assert.deepEqual(seen, [[7, 5], true]);
});
