// 폰 진행 단계 화면(시안 22): 동그라미 · 할 일 시트 · 담당자 · 넘기기 · 단계 고치기를 실제로 눌러 봐요.
import { after, test as once } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { mountMini } from '../../app/test/support/miniDom.mjs';
import { i18nFor } from '../../app/core/i18n/index.mjs';

const { t } = i18nFor('ko');
// 새 채널의 기본은 자동 진행 꺼짐이라, 켬·꺼짐 두 상태로 모두 돌려요
let auto = false;
const both = (states) => (name, fn) => { for (const on of states) once(`${name} (자동 진행 ${on ? '켬' : '꺼짐'})`, async (tt) => { auto = on; await fn(tt); }); };
const test = both([true, false]), whenOn = both([true]), whenOff = both([false]); // 자동 제안 스위치는 자동 진행을 켠 채널에만 있어요
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-stage-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const at = (p) => JSON.stringify(path.join(here, '..', p));
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { default as StageFlow } from ${at('src/ui/StageFlow.jsx')};`,
  `export { StageRows, dropSpot } from ${at('src/ui/StageRows.jsx')};`,
  `export { useStageSaver } from ${at('../app/src/lib/stageEdit.js')};`,
  `export { I18nProvider } from ${at('../app/src/lib/i18n.jsx')};`,
  `export { setLocale } from ${at('../app/core/i18n/index.mjs')};`,
  `export { clearPlanDrafts, keptTexts } from ${at('../app/src/lib/flowDrafts.js')};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({
  entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', define: { 'import.meta.env.DEV': 'false' },
  alias: { '@app': path.join(here, '../../app/src'), '@core': path.join(here, '../../app/core') }, nodePaths: [path.join(here, '../node_modules')], loader: { '.md': 'text', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' }, banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const listen = { addEventListener() {}, removeEventListener() {} };
const reduced = () => ({ matches: true, ...listen }); // 움직임 없이 바로 열리고 닫혀요
globalThis.window ??= { room: {}, ...listen, matchMedia: reduced };
globalThis.document ??= { ...listen, documentElement: { toggleAttribute() {}, hasAttribute: () => true, dataset: {} } };
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ??= clearTimeout;
globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '', overflowY: '' });
const ui = await import(pathToFileURL(out).href);
const h = React.createElement;

const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const event = (el, more = {}) => ({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el, nativeEvent: {}, ...more });
const pause = (ms = 5) => act(async () => { await new Promise((ok) => setTimeout(ok, ms)); });

async function screen(tt, element) {
  const m = await mountMini(tt, act);
  const make = m.doc.createElement;
  m.doc.createElement = (tag) => Object.assign(make(tag), { style: { setProperty() {} }, closest: () => null, matches: () => false, scrollTo() {}, scrollIntoView() {}, setPointerCapture() {}, offsetHeight: 0, scrollTop: 0, getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) });
  Object.assign(m.doc.body, { closest: () => null, focus() {} });
  if (typeof m.doc.documentElement?.style?.getPropertyValue !== 'function') m.doc.documentElement.style = { ...m.doc.documentElement.style, getPropertyValue: () => '', setProperty() {} }; // 확인 카드의 늘어나는 글 상자(AutoTextarea)가 키보드 높이를 읽어요
  Object.assign(m.view, { matchMedia: reduced, room: globalThis.window.room || {} });
  tt.after(() => ui.clearPlanDrafts());
  const all = (sel) => [...m.doc.body.querySelectorAll(sel)];
  const find = (label) => all('button').filter((b) => b.textContent === label || b.getAttribute('aria-label') === label).at(-1);
  const idle = async () => { for (let i = 0; i < 100 && all('button').some((b) => b.getAttribute('aria-busy') === 'true'); i += 1) await pause(20); };
  await m.render(element());
  await pause();
  return {
    all, find, text: () => m.doc.body.textContent,
    press: async (what) => { const b = typeof what === 'string' ? find(what) : what; assert.ok(b, `단추가 있어야 해요: ${what}`); await act(async () => { await props(b).onClick(event(b)); }); await pause(); await idle(); },
    twice: async (what) => { const b = find(what); await act(async () => { props(b).onClick(event(b)); props(b).onClick(event(b)); }); await pause(); await idle(); },
    type: async (el, value) => { assert.ok(el, '칸이 있어야 해요'); await act(async () => { props(el).onChange(event(el, { target: { value } })); }); await pause(); },
    pick: async (label) => { const el = all('label').find((x) => x.textContent.includes(label)); assert.ok(el, `고르는 줄: ${label}`); const input = el.querySelector('input'); await act(async () => { props(input).onChange(event(input, { target: { checked: true } })); }); await pause(); },
  };
}

const PEOPLE = [{ userId: 1, name: '나미래', role: '개발자', ai: 'claude' }, { userId: 2, name: '이동료', role: '디자이너', ai: 'none' }, { userId: 3, name: '박검수', role: 'QA', ai: 'none' }];
const USER = { id: 1, name: '나미래', features: { stageAssignment: true } };
const STAGES = [{ id: 'a', label: '기획 정리', pastOwnerId: 2 }, { id: 'b', label: '화면 그림' }, { id: 'c', label: '만들기' }];
const task = (id, more = {}) => ({ id, roomId: 7, stageId: 'b', stageSeq: 2, title: `할 일 ${id}`, note: '', ownerId: 1, createdBy: 1, status: 'todo', revision: 1, ...more });

/** 화면 하나: 서버와 Mac 은 가짜예요. calls 에 요청이 쌓여요. */
async function flow(tt, { tasks = [], assignment = { ownerId: 1, revision: 1, mode: 'fresh' }, room: more = {}, ws = null, api = null, canWrite = true } = {}) {
  const s = { calls: [], toasts: [], opened: 0, changed: [], snap: null };
  const stages = STAGES.map((x) => (x.id === 'b' && assignment ? { ...x, assignment } : x));
  s.snap = { room: { id: 7, kind: 'feature', flow: auto, stage: 'b', stageSeq: 2, stages, ...more }, me: PEOPLE[0], members: PEOPLE, tasks, passes: [], messages: [], decisions: [], artifacts: [] };
  const answer = async (method, url, body) => {
    s.calls.push([method, url, body]);
    const done = await api?.(method, url, body, s);
    if (done !== undefined) return done;
    const id = Number(url.match(/tasks\/(\d+)$/)?.[1]);
    if (id) s.snap.tasks = s.snap.tasks.map((x) => (x.id === id ? { ...x, ...body, revision: x.revision + 1 } : x));
    else if (url.endsWith('/tasks')) s.snap.tasks = [...s.snap.tasks, ...body.items.map((x, i) => task(90 + i, x))];
    return { tasks: s.snap.tasks };
  };
  // ws.checks: 확인 카드가 있는 Mac(info.flowChecks)의 흐름 상태 재료, ws.fail(op): 그 요청이 던질 오류
  const mac = (op, ...a) => { s.calls.push([op, ...a]); const e = ws.fail?.(op, ...a); if (e) throw e; return { ok: true }; };
  const remote = ws ? {
    mac: { id: 'mac1', ...(ws.checks ? { sid: 'mac1' } : {}) }, on() {}, off() {}, info: async () => ({ flowChecks: !!ws.checks }),
    room: { answerReview: async (...a) => mac('answerReview', ...a) },
    ws: { on: () => () => {}, info: async () => ws.info, flowChecks: async () => ws.checks, ...Object.fromEntries(['flowPlan', 'flowResult', 'flowAssigned', 'flowAnswerPlan', 'flowReplan'].map((op) => [op, async (...a) => mac(op, ...a)])), flowStart: async (...a) => { s.calls.push(['flowStart', ...a]); return ws.start?.() ?? { workspace: ws.info }; }, flowUnqueue: async (...a) => { s.calls.push(['flowUnqueue', ...a]); return { workspace: ws.info }; }, flowAuto: async (...a) => { s.calls.push(['flowAuto', ...a]); if (ws.autoFail) throw new Error(ws.autoFail); return { ...ws.info, flow: { ...ws.info.flow, auto: a[1] } }; } },
  } : { mac: null, macs: [{ sid: 'mac1', device: 'MacBook', online: false }], on() {}, off() {}, ws: { on: () => () => {} } };
  let draw = () => {};
  const patch = (x) => { s.snap = { ...s.snap, ...x }; draw(); };
  const Host = () => { const [, again] = React.useReducer((n) => n + 1, 0); draw = again; return h(ui.StageFlow, {
    open: true, onClose() {}, snap: s.snap, user: USER, stageRoom: s.snap.room, stage: s.snap.room.stages.find((x) => x.id === s.snap.room.stage), room: { api: answer, remote }, canWrite,
    toast: (text) => s.toasts.push(text), onRoom: (room) => patch({ room }), onTasks: (list) => patch({ tasks: list }), onPasses: (passes) => patch({ passes }), onReload: async () => { s.reloads = (s.reloads || 0) + 1; await s.onReload?.(patch); },
    onJump() {}, onChange: async (...a) => { s.changed.push(a); return (await s.onChange?.(...a)) ?? true; }, onWorkspace: () => { s.opened += 1; },
  }); };
  const w = await screen(tt, () => h(Host));
  return Object.assign(w, { s, patch: (x) => act(async () => { patch(x); }), row: (title) => w.all('.sf-tasks > li').find((li) => li.textContent.includes(title)) || w.all('li').find((li) => li.querySelector('.sf-check') && li.textContent.includes(title)) });
}

test('차례: 끝난 단계 한 줄 → 지금 단계(담당자·할 일) → 다음 단계 한 줄, 끝난 단계는 펼치면 그때의 할 일까지', async (tt) => {
  const w = await flow(tt, { tasks: [task(1), task(2, { status: 'done' }), task(9, { stageId: 'a', stageSeq: 1, title: '조사', status: 'done', handoff: '표는 2쪽' })] });
  const text = w.text();
  const order = [t('flow.panel.doneOne', { first: 1, last: 1 }), '화면 그림', '1/2', t('flow.assignment.label'), '나미래', '할 일 1', t('flow.panel.addTask'), t('flow.panel.nextStages', { names: '만들기' }), t('flow.panel.stage.next')].map((x) => text.indexOf(x));
  assert.ok(order.every((x) => x >= 0), text);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  await w.press(w.all('.sf-group-head')[0]);
  assert.ok(w.text().includes(t('flow.assignment.pastOwner', { name: '이동료' })));
  await w.press(w.all('.sf-line').find((b) => b.textContent.includes('기획 정리')));
  await w.press(w.all('.sf-open').find((b) => b.textContent === '조사'));
  assert.ok(w.text().includes('표는 2쪽'), '앞 담당자가 넘긴 글을 폰에서도 읽어요');
});

test('동그라미: 사람이 적은 내 할 일만 눌리고, 누르면 끝나고 다시 누르면 돌아가며, 실패하면 원래대로 까닭을 말해요', async (tt) => {
  let down = false;
  const w = await flow(tt, { tasks: [task(1), task(2, { byAi: true }), task(3, { ownerId: 2 })], api: async (m) => { if (down && m === 'PATCH') throw new Error('연결할 수 없어요.'); } });
  const boxes = () => w.all('button').filter((b) => b.getAttribute('role') === 'checkbox');
  assert.equal(boxes().length, 1, '에이전트의 할 일과 다른 사람의 할 일은 보기만');
  await w.press(boxes()[0]);
  assert.deepEqual(w.s.calls.at(-1), ['PATCH', '/api/rooms/7/tasks/1', { status: 'done', expectedRevision: 1 }]);
  assert.equal(boxes()[0].getAttribute('aria-checked'), 'true');
  await w.press(boxes()[0]);
  assert.equal(w.s.calls.at(-1)[2].status, 'todo');
  down = true;
  await w.press(boxes()[0]);
  assert.equal(boxes()[0].getAttribute('aria-checked'), 'false');
  assert.deepEqual(w.s.toasts, ['연결할 수 없어요.']);
});

test('동그라미: 둘을 잇달아 눌러도 둘 다 끝나고, 같은 것을 두 번 누르면 한 번만 가요', async (tt) => {
  const held = [];
  const w = await flow(tt, { tasks: [task(1), task(2)], api: (m) => (m === 'PATCH' ? new Promise((ok) => { held.push(() => ok(undefined)); }) : undefined) });
  const boxes = () => w.all('button').filter((b) => b.getAttribute('role') === 'checkbox');
  await act(async () => { for (const i of [0, 1, 1]) props(boxes()[i]).onClick(event(boxes()[i])); });
  assert.deepEqual(boxes().map((b) => b.getAttribute('aria-checked')), ['true', 'true']);
  assert.deepEqual(w.s.calls.map((c) => c[1]), ['/api/rooms/7/tasks/1', '/api/rooms/7/tasks/2']);
  await act(async () => { held.forEach((go) => go()); });
  await pause();
  assert.deepEqual(boxes().map((b) => b.getAttribute('aria-checked')), ['true', 'true']);
});

test('할 일 추가: 두 번 눌러도 한 번만 더하고, 실패하면 적은 글이 남아 다시 열어도 있어요', async (tt) => {
  let down = true;
  const w = await flow(tt, { api: async (m) => { if (down && m === 'POST') throw new Error('연결할 수 없어요.'); } });
  const title = () => w.all('input').find((x) => props(x).enterKeyHint === 'done');
  await w.press(t('flow.panel.addTask'));
  assert.equal(props(w.find(t('flow.panel.add.add'))).disabled, true, '제목이 있어야 더해요');
  await w.type(title(), '환불 문구');
  await w.press(t('flow.panel.add.add'));
  assert.deepEqual(w.s.toasts, ['연결할 수 없어요.']);
  assert.equal(props(title()).value, '환불 문구');
  down = false;
  await w.twice(t('flow.panel.add.add'));
  assert.deepEqual(w.s.calls.filter((c) => c[0] === 'POST').slice(1), [['POST', '/api/rooms/7/tasks', { items: [{ stageId: 'b', title: '환불 문구', note: '' }] }]]);
  assert.ok(!title(), '더하면 닫힘');
  assert.equal(ui.keptTexts.size, 0);
  await w.press(t('flow.panel.addTask'));
  assert.equal(props(title()).value, '');
});

test('할 일 수정: 처음 본 값과 함께 저장하고, 다른 사람이 다른 칸을 고쳤으면 합치고 같은 칸이면 하나를 정하게 해요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1, { title: '환불 화면', note: '한 안' })] });
  const title = () => w.all('input').find((x) => props(x).enterKeyHint === 'done');
  const note = () => w.all('textarea')[0];
  await w.press(w.all('.sf-open')[0]);
  await w.type(title(), '환불 화면 다시');
  await w.patch({ tasks: [task(1, { title: '환불 화면', note: '두 안', revision: 2 })] });
  await pause();
  assert.equal(props(title()).value, '환불 화면 다시');
  assert.equal(props(note()).value, '두 안', '내가 고치지 않은 칸은 새 값');
  await w.patch({ tasks: [task(1, { title: '환불 안내', note: '두 안', revision: 3 })] });
  await pause();
  assert.ok(w.text().includes(t('flow.panel.task.conflictCompare')));
  assert.equal(props(w.find(t('common.save'))).disabled, true, '정하기 전에는 저장하지 않아요');
  await w.press(t('flow.panel.conflict.useMine'));
  await w.press(t('common.save'));
  assert.deepEqual(w.s.calls.at(-1), ['PATCH', '/api/rooms/7/tasks/1', { title: '환불 화면 다시', expectedRevision: 3 }]);
  assert.ok(!title());
});

test('저장하는 순간 다른 사람이 먼저 바꿨으면 최신 내용과 합쳐 한 번만 이어서 저장해요', async (tt) => {
  let first = true;
  const w = await flow(tt, { tasks: [task(1, { title: '환불 화면', note: '한 안' })], api: async (m) => { if (m === 'PATCH' && first) { first = false; throw Object.assign(new Error('바뀌었어요.'), { code: 'task_changed' }); } } });
  w.s.onReload = (patch) => patch({ tasks: [task(1, { title: '환불 화면', note: '두 안', revision: 5 })] });
  await w.press(w.all('.sf-open')[0]);
  await w.type(w.all('input').find((x) => props(x).enterKeyHint === 'done'), '환불 화면 다시');
  await w.press(t('common.save'));
  await pause(450);
  assert.deepEqual(w.s.calls.filter((c) => c[0] === 'PATCH').map((c) => c[2]), [{ title: '환불 화면 다시', expectedRevision: 1 }, { title: '환불 화면 다시', expectedRevision: 5 }]);
  assert.deepEqual(w.s.toasts, []);
  assert.equal(ui.keptTexts.size, 0);
});

test('담당자: 한 사람을 고르고 부탁해요. 나를 고르면 한 번에 맡아요', async (tt) => {
  const w = await flow(tt, { assignment: { ownerId: 3, revision: 4, mode: 'fresh' }, api: async (m, url) => (url.endsWith('/stage/assignment') ? { room: null } : undefined) });
  await w.press(w.all('.sf-owner')[0]);
  await w.pick('이동료');
  await w.press(t('mobile.stage.askIt'));
  assert.deepEqual(w.s.calls.at(-1), ['POST', '/api/rooms/7/stage/assignment', { stageId: 'b', stageSeq: 2, revision: 4, action: 'nominate', targetId: 2, suggest: 'handoff' }]);
  await w.press(w.all('.sf-owner')[0]);
  await w.pick('나미래');
  await w.press(t('flow.assignment.takeIt'));
  assert.equal(w.s.calls.at(-1)[2].take, 'handoff');
});

test('나에게 온 부탁: [수락]은 두 번 눌러도 한 번, 권한 대로 이어받기가 켜지고 꺼져 있어요', async (tt) => {
  const w = await flow(tt, { assignment: { ownerId: null, nextId: 1, byId: 2, revision: 5, suggest: 'fresh' }, api: async (m, url) => (url.endsWith('/stage/assignment') ? { room: null } : undefined) });
  assert.ok(w.text().includes(t('flow.assignment.askTitle', { name: '이동료', stage: '화면 그림' })));
  await w.twice(t('flow.assignment.accept'));
  assert.deepEqual(w.s.calls.map((c) => [c[2].action, c[2].revision]), [['fresh', 5]]);
});

test('넘기기: 남은 할 일을 말하고, 같은 시트에서 다음 담당자를 정해 함께 보내요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1)] });
  await w.press(t('flow.panel.stage.next'));
  assert.ok(w.text().includes(t('flow.advance.title', { stage: '만들기' })) || w.text().includes('만들기'), w.text());
  assert.ok(w.text().includes('1개'), '끝나지 않은 할 일');
  await w.press(w.all('.sf-next .nav-row')[0] || w.all('button').find((b) => b.textContent.includes(t('flow.advance.nextOwner'))));
  await w.pick('박검수');
  await w.press(t('flow.line.advance'));
  assert.deepEqual(w.s.changed, [['c', { nominee: { targetId: 3, suggest: 'handoff' }, open: 1 }]]);
});

test('넘기기: 누르는 사이 할 일이 생기면 넘기지 않고, 같은 시트에서 그 수로 다시 물어요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1, { status: 'done' })] });
  w.s.onChange = async (_id, { open }) => (open ? true : { open: 2 });
  await w.press(t('flow.panel.stage.next'));
  assert.ok(!w.text().includes('2개'), w.text());
  await w.press(t('flow.line.advance'));
  assert.ok(w.text().includes('2개'), '새로 생긴 할 일 수를 말해요');
  await w.press(t('flow.line.advance'));
  assert.deepEqual(w.s.changed.map((x) => x[1]), [{ nominee: null, open: 0 }, { nominee: null, open: 2 }]);
});

test('담당 역할이 따로 있는 단계에서 담당이 아니면 [다음 단계로 넘기기]와 [할 일 추가]가 없어요(Mac 과 같음)', async (tt) => {
  const w = await flow(tt, { tasks: [task(1, { ownerId: 3 })], assignment: null, room: { stages: STAGES.map((x) => (x.id === 'b' ? { ...x, roles: ['QA'], assignment: { ownerId: 3, revision: 1, mode: 'fresh' } } : x)) } });
  assert.ok(!w.find(t('flow.panel.stage.next')));
  assert.ok(!w.find(t('flow.panel.addTask')));
  assert.ok(w.find(t('flow.panel.stage.more')), '다른 단계로 바꾸기는 ⋯ 에');
});

test('쓸 수 없는 채널: 바꾸는 단추가 하나도 없어요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1)], canWrite: false });
  for (const label of ['flow.panel.stage.next', 'flow.panel.addTask', 'flow.panel.stage.more']) assert.ok(!w.find(t(label)), label);
  assert.equal(w.all('button').filter((b) => b.getAttribute('role') === 'checkbox').length, 0);
});

const INFO = (more = {}) => ({ has: true, flow: { auto: true, autoEdit: true, incoming: [], results: [], ...more } });

test('되풀이 때문에 시작하지 않은 할 일은 그 줄에 까닭과 [시작]이 보이고, 눌러 바로 시작해요(Mac 과 같음, S2A-20)', async (tt) => {
  const w = await flow(tt, { tasks: [task(1), task(2), task(3)], ws: { info: INFO({ byRepeats: { taskId: 1, n: 1, title: '할 일 1', taskIds: [1, 2] } }) } });
  await pause();
  const held = t('session.repeats.held');
  const row = (n) => w.all('li').filter((li) => li.textContent.includes(`할 일 ${n}`)).at(-1); // 맨 안쪽 줄
  assert.deepEqual([1, 2, 3].map((n) => row(n).textContent.includes(held)), [true, true, false]);
  const go = (n) => row(n).querySelectorAll('button').filter((b) => b.textContent === t('flow.core.startButton'));
  assert.deepEqual([1, 2, 3].map((n) => go(n).length), [1, 1, 0]);
  await w.press(go(2)[0]);
  assert.deepEqual(w.s.calls.at(-1), ['flowStart', 7, 2]);
});

test('결과를 확인할 할 일은 그 줄에 "결과를 확인해 주세요"가 보여요(사람이 적은 할 일도, 도는 중에는 없음)', async (tt) => {
  const results = [{ id: 'r1', taskId: 1, title: '할 일 1', outcome: 'done', stageId: 'b' }, { id: 'r2', taskId: 2, title: '할 일 2', outcome: 'blocked', stageId: 'b' }, { id: 'r3', taskId: 3, title: '할 일 3', outcome: 'done', stageId: 'b', publishPending: true }];
  const say = async (more) => {
    const w = await flow(tt, { tasks: [task(1), task(2), task(3)], ws: { info: INFO({ results, ...more }) } });
    await pause();
    return [1, 2, 3].map((n) => w.all('li').filter((li) => li.textContent.includes(`할 일 ${n}`)).at(-1).querySelector('.nav-sub')?.textContent || '');
  };
  assert.deepEqual(await say(), [t('flow.core.reviewHere'), t('flow.core.checkHere'), '']);
  assert.equal((await say({ running: { kind: 'work', taskId: 1 } }))[0], '');
});

test('기다리는 [시작]이 여럿이면 줄마다 기다린다고 보이고, 그 줄의 [시작 취소]가 그 할 일만 거둬요(S2A-38)', async (tt) => {
  const queued = { taskId: 2, title: '할 일 2', all: [{ taskId: 2, title: '할 일 2' }, { taskId: 3, title: '할 일 3' }] };
  const w = await flow(tt, { tasks: [task(1), task(2), task(3)], ws: { info: INFO({ running: { kind: 'work', taskId: 1 }, queued }) } });
  await pause();
  const row = (n) => w.all('li').filter((li) => li.textContent.includes(`할 일 ${n}`)).at(-1);
  assert.deepEqual([1, 2, 3].map((n) => row(n).textContent.includes(t('flow.core.busy'))), [false, true, true]);
  await w.press(row(3).querySelectorAll('button').find((b) => b.textContent === t('flow.core.unqueue')));
  assert.deepEqual(w.s.calls.at(-1), ['flowUnqueue', 7, 3]);
});

test('[시작]: 에이전트의 할 일마다 보이고, 하나가 도는 동안은 모두 숨고, Mac 이 꺼져 있으면 작업 공간 화면으로 가요', async (tt) => {
  const tasks = [task(1, { byAi: true }), task(2, { byAi: true }), task(3)];
  const w = await flow(tt, { tasks, ws: { info: INFO() } });
  assert.equal(w.all('.sf-go').length, 2, '사람의 할 일에는 줄 끝 단추가 없음');
  await w.press(w.all('.sf-go')[0]);
  assert.deepEqual(w.s.calls.at(-1).slice(0, 3), ['flowStart', 7, 1]);
});

test('[확인하기]는 그 결과의 할 일 줄에만: 다른 할 일은 [시작]으로 걸 수 있어요', async (tt) => {
  const results = [{ id: 'r1', taskId: 1, title: '할 일 1', outcome: 'done', stageId: 'b' }];
  const w = await flow(tt, { tasks: [task(1, { byAi: true }), task(2, { byAi: true })], ws: { info: INFO({ results }) } });
  await pause();
  assert.deepEqual(w.all('.sf-go').map((b) => b.textContent), [t('flow.core.checkButton'), t('flow.core.startButton')]);
  await w.press(w.all('.sf-go')[1]);
  assert.deepEqual(w.s.calls.at(-1).slice(0, 3), ['flowStart', 7, 2]);
});

test('앱을 다시 켠 뒤 혼자 시작하지 않은 할 일은 그 줄에 까닭과 [시작]이 보여요(S2A-49)', async (tt) => {
  const w = await flow(tt, { tasks: [task(1), task(2)], ws: { info: INFO({ lineHeld: [{ taskId: 2, why: 'mode', title: '할 일 2' }] }) } });
  await pause();
  assert.deepEqual(w.all('.sf-go').map((b) => b.textContent), [t('flow.core.startButton')]);
  assert.ok(w.text().includes(t('agents.codex.agentTooWide')));
  await w.press(w.all('.sf-go')[0]);
  assert.deepEqual(w.s.calls.at(-1).slice(0, 3), ['flowStart', 7, 2]);
});

test('[시작 취소]·[멈추기] 뒤 더한 지시가 남은 할 일은 그 줄에 그렇다고 말하고 [시작]을 둬요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1), task(2)], ws: { info: INFO({ noted: [2] }) } });
  await pause();
  assert.deepEqual(w.all('.sf-go').map((b) => b.textContent), [t('flow.core.startButton')]);
  assert.ok(w.text().includes(t('flow.core.noteLeft')));
  await w.press(w.all('.sf-go')[0]);
  assert.deepEqual(w.s.calls.at(-1).slice(0, 3), ['flowStart', 7, 2]);
});

test('[시작]: 하나가 도는 동안은 모두 숨어요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1, { byAi: true, status: 'doing' }), task(2, { byAi: true })], ws: { info: INFO({ running: { kind: 'work', taskId: 1 } }) } });
  assert.equal(w.all('.sf-go').length, 0);
});

test('[시작]: Mac 이 꺼져 있으면 작업 공간 화면으로', async (tt) => {
  const w = await flow(tt, { tasks: [task(1, { byAi: true })] });
  await w.press(w.all('.sf-go')[0]);
  assert.equal(w.s.opened, 1);
});

whenOn('자동 제안 스위치: Mac 이 꺼져 있으면 흐리게 두고 까닭을 말해요', async (tt) => {
  const w = await flow(tt, { ws: null });
  const sw = w.all('button,input').find((b) => b.getAttribute('role') === 'switch');
  assert.ok(w.text().includes(t('mobile.aiParts.macOffShort')), w.text());
  assert.equal(!!props(sw).disabled, true);
});

test('자동 제안 스위치: 폰에서 바꿀 수 없는 옛 Mac 이면 보이지 않아요', async (tt) => {
  const w = await flow(tt, { ws: { info: INFO({ autoEdit: undefined }) } });
  assert.equal(w.all('button,input').filter((b) => b.getAttribute('role') === 'switch').length, 0);
});

test('자동 제안 스위치: 켜도 스스로 제안하지 않는 채널에서는 보이지 않아요(MR-02)', async (tt) => {
  const w = await flow(tt, { ws: { info: INFO({ autoIdle: true }) } });
  assert.equal(w.all('button,input').filter((b) => b.getAttribute('role') === 'switch').length, 0);
});

whenOff('자동 제안 스위치: 자동 진행을 꺼 둔 채널에는 없어요', async (tt) => {
  for (const ws of [null, { info: INFO() }]) assert.equal((await flow(tt, { ws })).all('button,input').filter((b) => b.getAttribute('role') === 'switch').length, 0);
});

whenOn('자동 제안 스위치: 바로 바뀌고, 실패하면 원래 값으로 돌아가며 까닭을 말해요', async (tt) => {
  const ws = { info: INFO() };
  const w = await flow(tt, { ws });
  const sw = () => w.all('button,input').find((b) => b.getAttribute('role') === 'switch');
  const on = () => sw().getAttribute('aria-checked') === 'true' || props(sw()).checked === true;
  const flip = async () => { const b = sw(); await act(async () => { await (props(b).onClick || props(b).onChange)(event(b, { target: { checked: !on() } })); }); await pause(); };
  assert.equal(on(), true);
  await flip();
  assert.deepEqual(w.s.calls.at(-1), ['flowAuto', 7, false]);
  assert.equal(on(), false);
  ws.autoFail = 'Mac에 연결할 수 없어요.';
  await flip();
  assert.equal(on(), false);
  assert.deepEqual(w.s.toasts, ['Mac에 연결할 수 없어요.']);
});

// ---------- 단계 고치기(채널 설정 → 진행 단계)

// 저장하면 새 판의 방이 오는 채널(실제 화면은 room.changed 로 같은 일이 일어나요)
function Rows({ send, tasks = [], current = 'c', stages = STAGES, toast = () => {}, seen = () => {} }) {
  const [info, setInfo] = React.useState({ id: 7, stage: current, planRevision: 1, stages: stages.map(({ id, label }) => ({ id, label })) });
  const [saver, state] = ui.useStageSaver(info, async (patch) => { await send(patch); const next = { ...info, planRevision: info.planRevision + 1, stages: patch.stages }; setInfo(next); return { room: next }; }, true);
  seen(saver);
  return h(ui.StageRows, { saver, state, defaults: [{ label: '기획 정리' }], current, tasks, toast });
}

async function rows(tt, { locale = 'ko', ...more } = {}) {
  ui.setLocale(locale); tt.after(() => ui.setLocale('ko'));
  const sent = []; const toasts = []; let fail = '';
  const w = await screen(tt, () => h(ui.I18nProvider, { locale }, h(Rows, { send: async (x) => { if (fail) throw new Error(fail); sent.push(x); }, toast: (...a) => toasts.push(a), ...more })));
  return Object.assign(w, { sent, toasts, fail: (x) => { fail = x; }, open: (name) => w.press(w.all('button').find((b) => b.textContent.includes(name))), names: () => w.all('.rs-stage-name').map((x) => x.textContent), field: () => w.all('input').find((x) => props(x).enterKeyHint === 'done') });
}

test('단계 고치기: 이름을 바꾸고 [완료]를 누르면 저장하고, 할 일이 있는 단계에는 삭제가 없고 까닭이 있어요', async (tt) => {
  const w = await rows(tt, { tasks: [task(1)] });
  await w.open('화면 그림');
  assert.ok(!w.find(t('mobile.stage.remove')));
  assert.ok(w.text().includes(t('presets.editor.keep')));
  await w.type(w.field(), '화면 시안');
  await w.press(t('presets.editor.done'));
  assert.deepEqual(w.names(), ['기획 정리', '화면 시안', '만들기']);
  assert.deepEqual(w.sent.map((x) => [x.stages.map((s) => s.label), x.expectedStages.length, x.stagesReplace]), [[['기획 정리', '화면 시안', '만들기'], 3, undefined]]);
});

test('단계 삭제: 바로 삭제하고 [되돌리기]로 같은 단계가 돌아오며, 지금 단계는 먼저 물어요', async (tt) => {
  const w = await rows(tt);
  await w.open('화면 그림');
  await w.press(t('mobile.stage.remove'));
  assert.deepEqual(w.sent.at(-1).stages.map((s) => s.id), ['a', 'c']);
  const [text, , , action] = w.toasts[0];
  assert.equal(text, t('presets.editor.removed', { stage: '화면 그림' }));
  await act(async () => { await action.onClick(); });
  await pause();
  assert.deepEqual(w.sent.at(-1).stages.map((s) => s.id), ['a', 'b', 'c']);
  await w.open('만들기');
  await w.press(t('mobile.stage.remove'));
  assert.equal(w.sent.length, 2, '묻기 전에는 삭제하지 않아요');
  assert.ok(w.text().includes(t('presets.editor.goneNow', { stage: '화면 그림' })));
  await w.press(t('room.stageGone.confirm'));
  assert.deepEqual(w.sent.at(-1).stages.map((s) => s.id), ['a', 'b']);
});

test('단계 고치기: 저장하지 못하면 고친 이름이 그대로 남고 까닭이 보여요', async (tt) => {
  const w = await rows(tt);
  w.fail('연결할 수 없어요.');
  await w.open('화면 그림');
  await w.type(w.field(), '화면 시안');
  await w.press(t('presets.editor.done'));
  assert.ok(w.text().includes('연결할 수 없어요.'));
  assert.deepEqual(w.names(), ['기획 정리', '화면 시안', '만들기']);
});

const EN = i18nFor('en').t;
const TWINS = [{ id: 'a', label: '구현' }, { id: 'b', label: 'Review it' }, { id: 'd', label: 'Build' }];
const labels = (x) => x.stages.map((s) => s.label);
const alerts = (w) => w.all('.rs-stage-err').map((x) => x.textContent);

test('영어 화면에서 같아 보이는 단계: [되돌리기]와 그 뒤에 고친 이름이 저장돼요', async (tt) => {
  const w = await rows(tt, { stages: TWINS, current: 'a', locale: 'en' });
  await w.press(w.all('.rs-stage-row')[2]);
  await w.press(EN('mobile.stage.remove'));
  assert.deepEqual(labels(w.sent.at(-1)), ['구현', 'Review it']);
  await act(async () => { await w.toasts[0][3].onClick(); });
  await pause();
  assert.deepEqual(labels(w.sent.at(-1)), ['구현', 'Review it', 'Build']);
  await w.open('Review it');
  await w.type(w.field(), 'Check');
  await w.press(EN('presets.editor.done'));
  assert.deepEqual(labels(w.sent.at(-1)), ['구현', 'Check', 'Build']);
  assert.deepEqual(alerts(w), []);
});

test('영어 화면에서 같아 보이는 이름을 적음: 그 시트에서 까닭을 말하고 [완료]를 막으며, 이미 함께 있던 단계는 막지 않아요', async (tt) => {
  const w = await rows(tt, { stages: TWINS, current: 'a', locale: 'en' });
  await w.press(w.all('.rs-stage-row')[2]);
  assert.ok(!w.find(EN('presets.editor.done')).disabled && !w.text().includes(EN('flow.stageError.duplicate')), '함께 있던 단계를 열어도 말하지 않음');
  await w.press(EN('presets.editor.done'));
  await w.open('Review it');
  await w.type(w.field(), 'build');
  assert.ok(w.text().includes(EN('flow.stageError.duplicate')));
  assert.equal(props(w.find(EN('presets.editor.done'))).disabled, true);
  await w.type(w.field(), 'Check');
  await w.press(EN('presets.editor.done'));
  assert.deepEqual(w.sent.map(labels), [['구현', 'Check', 'Build']]);
});

test('저장하지 못하고 기다리는 단계: 그 줄에 까닭이 보이고(정말 같은 이름), 개수가 넘으면 목록 아래에 보여요', async (tt) => {
  let saver;
  const w = await rows(tt, { seen: (s) => { saver = s; } });
  await act(async () => { saver.edit(saver.state.list.map((s) => (s.id === 'b' ? { ...s, label: '만들기' } : s))); await saver.commit(); });
  assert.equal(w.sent.length, 0);
  assert.deepEqual(alerts(w), [t('flow.stageError.duplicate')]);
  assert.ok(w.all('.rs-stage-row')[1].textContent.includes(t('flow.stageError.duplicate')));
  await act(async () => { saver.drop(); saver.edit([...saver.state.list, ...Array.from({ length: 10 }, (_, i) => ({ label: `새 ${i}` }))]); await saver.commit(); });
  assert.equal(w.sent.length, 0);
  assert.ok(w.text().includes(t('presets.stages.count', { min: 2, max: 12 })));
});

test('놓을 자리: 끈 거리만큼 위아래로, 끝을 넘으면 끝에(높이가 다른 줄도)', () => {
  const rows = [{ top: 0, h: 50 }, { top: 50, h: 80 }, { top: 130, h: 50 }, { top: 180, h: 50 }];
  assert.deepEqual(ui.dropSpot(rows, 0, 45), { to: 1, offset: 80 });
  assert.deepEqual(ui.dropSpot(rows, 0, 999), { to: 3, offset: 180 });
  assert.deepEqual(ui.dropSpot(rows, 3, -999), { to: 0, offset: -180 });
  assert.deepEqual(ui.dropSpot(rows, 2, 10), { to: 2, offset: 0 });
});

// ---------- 확인할 것(WP8, Mac FlowChecks 와 같은 카드): 같은 요청(ws.flowPlan·ws.flowResult·ws.flowAssigned·room.answerReview)으로 보내요
const CHECKS = (more = {}) => ({ plans: [], results: [], answers: [], assigned: [], deferredPlan: null, consults: [], brief: null, planFailed: '', planFailedWhy: '', ...more });
const PLAN = {
  id: 'p1', stageId: 'b', stageLabel: '화면 그림', cards: true, reason: '', memo: '', held: [], notes: [], waits: [], questions: [],
  sources: [{ id: 'S1', kind: 'link', title: '기획서', url: 'https://example.com/spec' }],
  items: [
    { title: '환불 화면 그리기', note: '', why: '기획서에 있어요', done: '', ownerId: null, ownerName: '', certainty: 'doc', evidence: [{ sourceId: 'S1', quote: '환불은 7일 안에' }], sourceQuote: '', sourceUrl: '' },
    { title: '결제 오류 문구', note: '', why: '', done: '', ownerId: null, ownerName: '', certainty: 'missing', evidence: [], sourceQuote: '', sourceUrl: '' },
  ],
};

test('확인할 것: 옛 Mac(확인 카드 없음)에서는 보이지 않아요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1)], ws: { info: INFO() } });
  await pause();
  assert.ok(!w.text().includes(t('flow.panel.checks.title')));
});

test('확인할 것 · 할 일 제안: 자료가 모자란 줄은 골라 두지 않고, 근거를 누르면 따온 말과 출처 주소, [n개 승인]은 고른 줄만 보내요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1)], ws: { info: INFO(), checks: CHECKS({ plans: [PLAN] }) } });
  await pause();
  assert.ok(w.text().includes(t('flow.panel.checks.title')));
  const picks = () => w.all('.fc-pick').map((b) => b.getAttribute('aria-checked'));
  assert.deepEqual(picks(), ['true', 'false']);
  await w.press(w.all('.wc-cite').find((b) => b.textContent === '기획서'));
  assert.ok(w.text().includes('환불은 7일 안에'));
  assert.ok(w.all('.wc-link').some((b) => b.textContent.includes('example.com/spec')), '출처 주소(Mac RoomReferenceLink 와 같음)');
  await w.press(t('flow.panel.addApproved', { n: 1 }));
  assert.ok(w.text().includes(t('flow.panel.leaveRest', { n: 1, rest: 1 }).split('\n')[0].slice(0, 8)), '고르지 않은 줄이 있으면 한 번 물어요');
  await w.press(t('flow.panel.leaveRestGo', { n: 1 }));
  assert.deepEqual(w.s.calls.find((c) => c[0] === 'flowPlan'), ['flowPlan', 7, 'p1', 'approve', { items: [{ title: '환불 화면 그리기', note: '' }], questions: [] }]);
});

test('확인할 것 · 할 일 제안: ⋯ 의 [수정]으로 고쳐 보내고, [할 일 없음]은 고친 글이 있으면 한 번 묻고 거절해요', async (tt) => {
  const w = await flow(tt, { tasks: [task(1)], ws: { info: INFO(), checks: CHECKS({ plans: [{ ...PLAN, items: [PLAN.items[0]] }] }) } });
  await pause();
  await w.press(t('flow.panel.itemMore', { title: '환불 화면 그리기' }));
  await w.press(t('flow.panel.edit'));
  await w.type(w.all('.fc-title-field')[0], '환불 화면 다시 그리기');
  await w.press(t('flow.panel.markNone'));
  await w.press(t('flow.panel.discard'));
  assert.deepEqual(w.s.calls.filter((c) => c[0] === 'flowPlan'), [['flowPlan', 7, 'p1', 'decline', null]]);
});

test('확인할 것 · 결과: 고친 글로 공유하고, 물은 것에 답하면 이어 할 할 일이 있다고 함께 보내요(Mac 과 같은 동의)', async (tt) => {
  const results = [
    { id: 'r1', taskId: 1, stageId: 'b', title: '할 일 1', outcome: 'done', share: '다 했어요', handoff: '', reason: '', memo: '', evidence: '', notes: [], questions: [] },
    { id: 'r2', taskId: 2, stageId: 'b', title: '할 일 2', outcome: 'ask', share: '어느 쪽으로 할까요', handoff: '', reason: '', memo: '', evidence: '', notes: [], questions: [{ to: 1, toName: '나미래', text: 'A와 B 중에?' }] },
  ];
  const w = await flow(tt, { tasks: [task(1), task(2)], ws: { info: INFO({ results }), checks: CHECKS({ results }) } });
  await pause();
  const areas = () => w.all('textarea');
  await w.type(areas()[0], '다 했어요. 시험도 돌렸어요');
  await w.press(w.all('button').find((b) => b.textContent === t('flow.panel.approveShare')));
  assert.deepEqual(w.s.calls.find((c) => c[0] === 'flowResult'), ['flowResult', 7, 'r1', 'share', { share: '다 했어요. 시험도 돌렸어요', handoff: '' }]);
  await w.type(w.all('textarea').find((x) => props(x).placeholder === t('flow.panel.result.answerPh')), 'A로 해 주세요');
  await w.press(t('flow.panel.result.answerContinue'));
  assert.deepEqual(w.s.calls.filter((c) => c[0] === 'flowResult').at(-1), ['flowResult', 7, 'r2', 'answer', { answer: 'A로 해 주세요', task: true }]);
});

test('확인할 것 · 결과가 둘 이상이면 [모두 승인], 할 일 줄의 [확인하기]는 작업 공간으로 가지 않고 이 화면의 카드로', async (tt) => {
  const done = (id, taskId) => ({ id, taskId, stageId: 'b', title: `할 일 ${taskId}`, outcome: 'done', share: `결과 ${taskId}`, handoff: '', reason: '', memo: '', evidence: '', notes: [], questions: [] });
  const results = [done('r1', 1), done('r2', 2)];
  const w = await flow(tt, { tasks: [task(1, { byAi: true }), task(2, { byAi: true })], ws: { info: INFO({ results }), checks: CHECKS({ results }) } });
  await pause();
  await w.press(w.all('.sf-go')[0]);
  assert.equal(w.s.opened, 0, '작업 공간 화면으로 가지 않아요');
  await w.press(t('flow.panel.checks.approveAll', { n: 2 }));
  assert.deepEqual(w.s.calls.filter((c) => c[0] === 'flowResult').map((c) => [c[2], c[4].share]), [['r1', '결과 1'], ['r2', '결과 2']]);
});

test('확인할 것 · 맡긴 할 일: 처음 본 판으로 승인하고, 그사이 바뀌었으면 바뀌었다고 알려요', async (tt) => {
  const assigned = [{ id: 5, stageId: 'b', title: '문구 고치기', note: '', fromName: '이동료', revision: 3 }];
  let changed = true;
  const w = await flow(tt, { tasks: [task(1)], ws: { info: INFO(), checks: CHECKS({ assigned }), fail: (op) => (op === 'flowAssigned' && changed ? Object.assign(new Error('바뀌었어요'), { code: 'changed' }) : null) } });
  await pause();
  await w.press(t('flow.panel.approve'));
  assert.deepEqual(w.s.calls.find((c) => c[0] === 'flowAssigned'), ['flowAssigned', 7, 5, 'approve', { title: '문구 고치기', note: '', expectedRevision: 3 }]);
  assert.ok(w.text().includes(t('flow.panel.assigned.changed')));
  changed = false;
  await w.press(t('flow.panel.decline'));
  assert.deepEqual(w.s.calls.filter((c) => c[0] === 'flowAssigned').at(-1), ['flowAssigned', 7, 5, 'decline', { expectedRevision: 3 }]);
});

test('확인할 것 · 남의 질문에 쓴 답: 고친 글과 받은 표(base)로 공유해요', async (tt) => {
  const answers = [{ id: 'a1', title: '환불 기간?', share: '7일이에요', reason: '', memo: '', base: 'abcd1234' }];
  const w = await flow(tt, { tasks: [task(1)], ws: { info: INFO(), checks: CHECKS({ answers }) } });
  await pause();
  await w.type(w.all('textarea')[0], '7일 안이에요');
  await w.press(t('flow.panel.approveShare'));
  assert.deepEqual(w.s.calls.find((c) => c[0] === 'answerReview'), ['answerReview', 7, 'a1', 'share', { share: '7일 안이에요', edited: true, base: 'abcd1234' }]);
});

test('지금 단계의 내 조건: 답을 보내고 [조건 다시 확인], 판단하지 못했으면 [다시]', async (tt) => {
  const deferredPlan = { id: 'p9', stageId: 'b', held: ['디자인 시안이 오면'], conditionAnswers: [] };
  const w = await flow(tt, { tasks: [task(1)], ws: { info: INFO(), checks: CHECKS({ deferredPlan }) } });
  await pause();
  assert.ok(w.text().includes(t('flow.panel.stage.myConditions')));
  await w.type(w.all('textarea').find((x) => props(x).placeholder === t('flow.panel.cond.placeholder')), '어제 왔어요');
  await w.press(t('flow.panel.cond.submit'));
  assert.deepEqual(w.s.calls.find((c) => c[0] === 'flowAnswerPlan'), ['flowAnswerPlan', 7, 'p9', '디자인 시안이 오면', '어제 왔어요']);
  await w.press(w.all('button').find((b) => b.textContent.includes(t('flow.panel.stage.recheck'))));
  assert.deepEqual(w.s.calls.find((c) => c[0] === 'flowReplan'), ['flowReplan', 7, true]);
  const f = await flow(tt, { tasks: [task(1)], ws: { info: INFO(), checks: CHECKS({ planFailed: 'b' }) } });
  await pause();
  assert.ok(f.text().includes(t('flow.panel.stage.judgeFailed')));
  await f.press(f.all('button').find((b) => b.textContent.includes(t('flow.panel.stage.retry'))));
  assert.deepEqual(f.s.calls.find((c) => c[0] === 'flowReplan'), ['flowReplan', 7, false]);
});
