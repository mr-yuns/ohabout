// 진행 단계에서 쓰던 글: 접거나 옆 칸을 닫았다 열어도 남고, 버리는 단추는 한 번 묻고, 보낸 뒤에는 비워요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { act } from 'react';
import { forMenus } from './support/menuDom.mjs';
import { mountMini } from './support/miniDom.mjs';
import { i18nFor } from '../core/i18n/index.mjs';

const { t } = i18nFor('ko');
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-kept-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => JSON.stringify(new URL(`../src/${p}`, import.meta.url).pathname);
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [`export { FlowStages } from ${src('components/FlowPanel.jsx')};`, `export { default as FlowDirection } from ${src('components/FlowDirection.jsx')};`, `export { clearPlanDrafts, keptTexts } from ${src('lib/flowDrafts.js')};`].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window ??= { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ??= clearTimeout;
const ui = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const h = React.createElement;

const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const event = (el, more = {}) => ({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el, nativeEvent: {}, ...more });
const rest = () => new Promise((ok) => setTimeout(ok, 5));

/** 화면을 띄워요. again(): 옆 칸을 닫았다가 다시 연 것처럼 새로 그려요. */
async function screen(tt, draw, room = {}) {
  const m = forMenus(tt, await mountMini(tt, act));
  globalThis.window.room = { onEvent: () => () => {}, ...room };
  tt.after(() => ui.clearPlanDrafts());
  let round = 0;
  const again = () => m.render(h('div', { key: round += 1 }, draw()));
  await again();
  const all = (sel) => [...m.doc.body.querySelectorAll(sel)];
  const find = (label) => all('button').find((b) => b.textContent.replace('⌘↵', '') === label) || all('button').find((b) => b.getAttribute('aria-label') === label);
  const idle = async () => { for (let i = 0; i < 100 && all('button').some((b) => b.getAttribute('aria-busy') === 'true'); i += 1) await act(async () => { await new Promise((ok) => setTimeout(ok, 20)); }); }; // 처리 중(0.4초)에는 눌리지 않고 글도 달라요
  return {
    again, all, find, text: () => m.doc.body.textContent,
    field: (label) => all('input,textarea').find((x) => x.getAttribute('aria-label') === label),
    press: async (b) => { assert.ok(b, '단추가 있어야 해요'); await act(async () => { await props(b).onClick(event(b)); await rest(); }); await idle(); },
    type: (el, value) => act(async () => { assert.ok(el, '칸이 있어야 해요'); props(el).onChange({ target: { value }, currentTarget: { value } }); await rest(); }),
    key: (el, key) => act(async () => { props(el).onKeyDown(event(el, { key })); await rest(); }),
  };
}

const ME = { userId: 1, name: '나', role: '백엔드', ai: 'none' };
const TASK = { id: 11, stageId: 's1', stageSeq: 1, title: '환불 화면', note: '', ownerId: 1, ownerName: '나', status: 'todo', revision: 3 };
const snap = () => ({ room: { id: 7, title: '채널', kind: 'feature', flow: false, stage: 's1', stageSeq: 1, stages: [{ id: 's1', label: '구현' }, { id: 's2', label: '검토' }] }, me: ME, members: [ME, { userId: 2, name: '동료', role: 'QA' }], tasks: [TASK], messages: [] });
const stages = () => h(ui.FlowStages, { snap: snap(), user: { id: 1, name: '나' }, online: null, flow: null, local: null, onFlowState() {}, onTasks() {}, onRoomPatch() {}, onToast() {}, onJump() {}, onOpenThread() {} });

test('할 일 추가: 칸을 닫았다 열어도 쓰던 글이 있고, [취소]는 쓰던 글이 있을 때만 묻고, 더하면 비워요', async (tt) => {
  const sent = [];
  const w = await screen(tt, stages, { tasksAdd: async (roomId, list) => { sent.push(list); return []; } });
  const line = () => w.field(t('flow.panel.add.label'));
  await w.press(w.find(t('flow.panel.addTask')));
  await w.type(line(), '결제 취소 문구');
  await w.type(w.field(t('flow.panel.add.noteLabel')), '두 가지로');
  await w.again();
  assert.equal(props(line()).value, '결제 취소 문구', '다시 열면 그대로');
  assert.equal(props(w.field(t('flow.panel.add.noteLabel'))).value, '두 가지로');
  await w.press(w.find(t('flow.panel.cancel')));
  assert.ok(w.text().includes(t('ui.discardAsk').split('\n')[0]), '버리기 전에 물음');
  assert.ok(line(), '묻는 동안 쓰던 칸은 그대로');
  await w.press(w.find(t('common.close')));
  assert.ok(!line());
  await w.press(w.find(t('flow.panel.addTask')));
  assert.equal(props(line()).value, '');
  await w.press(w.find(t('flow.panel.cancel')));
  assert.ok(!line(), '쓴 것이 없으면 묻지 않음');
  await w.press(w.find(t('flow.panel.addTask')));
  await w.type(line(), '결제 취소 문구');
  await w.press(w.find(t('flow.panel.add.add')));
  assert.deepEqual(sent, [[{ stageId: 's1', title: '결제 취소 문구', note: '' }]]);
  assert.equal(props(line()).value, '');
  assert.equal(ui.keptTexts.size, 0);
});

test('긴 할 일 이름: 펼칠 것이 없는 줄도 이름이 잘렸을 때만 눌러서 다 읽고, 빈 칸은 만들지 않아요', async (tt) => {
  const long = { ...TASK, id: 12, byAi: true, status: 'done', title: '결제가 실패했을 때 주문서로 돌아가는 길을 모두 확인하기' };
  const draw = () => h(ui.FlowStages, { snap: { ...snap(), tasks: [long] }, user: { id: 1, name: '나' }, online: null, flow: null, local: null, onFlowState() {}, onTasks() {}, onRoomPatch() {}, onToast() {}, onJump() {}, onOpenThread() {} });
  const w = await screen(tt, draw);
  const row = () => w.all('*').find((el) => el.getAttribute?.('data-task-row') === '12');
  assert.equal(row().tagName, 'DIV', '다 보이면 누를 것이 없어요');
  const proto = Object.getPrototypeOf(row());
  const width = (key, get) => { const old = Object.getOwnPropertyDescriptor(proto, key); Object.defineProperty(proto, key, { configurable: true, get }); tt.after(() => (old ? Object.defineProperty(proto, key, old) : delete proto[key])); };
  width('scrollHeight', () => 54); width('clientHeight', () => 36);
  await w.again();
  assert.equal(row().tagName, 'BUTTON');
  assert.equal(row().getAttribute('aria-expanded'), 'false');
  await w.press(row());
  assert.equal(row().getAttribute('aria-expanded'), 'true');
  assert.ok(row().parentNode.parentNode.className.split(' ').includes('open'), '이름이 모두 보이게');
  assert.equal(w.all('.flow-task-detail').length, 0, '이름만 펼쳐요');
  await w.press(row());
  assert.equal(row().getAttribute('aria-expanded'), 'false');
});

test('긴 할 일 이름: 펼친 채 칸이 넓어진 뒤 접어도(누를 것이 없는 줄이 됨) 초점이 그 줄에 남아요', async (tt) => {
  const long = { ...TASK, id: 12, byAi: true, status: 'done', title: '결제가 실패했을 때 주문서로 돌아가는 길을 모두 확인하기' };
  const draw = () => h(ui.FlowStages, { snap: { ...snap(), tasks: [long] }, user: { id: 1, name: '나' }, online: null, flow: null, local: null, onFlowState() {}, onTasks() {}, onRoomPatch() {}, onToast() {}, onJump() {}, onOpenThread() {} });
  const w = await screen(tt, draw);
  const row = () => w.all('*').find((el) => el.getAttribute?.('data-task-row') === '12');
  const doc = row().ownerDocument;
  const proto = Object.getPrototypeOf(row());
  let tall = 54;
  for (const [key, get] of [['scrollHeight', () => tall], ['clientHeight', () => 36]]) { const old = Object.getOwnPropertyDescriptor(proto, key); Object.defineProperty(proto, key, { configurable: true, get }); tt.after(() => (old ? Object.defineProperty(proto, key, old) : delete proto[key])); }
  await w.again();
  const button = row();
  const focus = (el) => act(async () => { el.focus(); props(el).onFocus?.(event(el)); });
  await focus(button);
  await w.press(button);
  tall = 36; // 칸을 넓힘
  await w.press(button);
  assert.equal(row().tagName, 'DIV');
  assert.equal(doc.activeElement, row(), '새 줄로 옮김');
  // 다른 곳을 보고 있으면 빼앗지 않아요
  tall = 54; await w.again();
  await focus(row());
  await w.press(row());
  const other = w.all('button').find((b) => b !== row());
  await act(async () => { props(row()).onBlur?.(event(row())); other.focus(); });
  tall = 36;
  await w.press(row());
  assert.equal(doc.activeElement, other);
});

test('할 일 수정: 접거나 칸을 닫았다 열어도 고친 글이 있고, 저장하면 처음 본 값과 함께 보내고 비워요', async (tt) => {
  const sent = [];
  const w = await screen(tt, stages, { tasksUpdate: async (roomId, id, patch) => { sent.push(patch); return []; } });
  const title = () => w.field(t('flow.panel.task.editTitle'));
  const row = () => w.all('button').find((b) => b.getAttribute('data-task-row') === '11');
  await w.press(row());
  await w.press(w.find(t('flow.panel.edit'))); // 내 AI 를 쓰지 않는 채널이라 맡길 수 없어 [수정]이 밖에 있어요
  await w.type(title(), '환불 화면 다시');
  await w.again();
  assert.equal(props(title()).value, '환불 화면 다시', '그 줄이 펼쳐진 채로 돌아옴');
  await w.key(w.all('.flow-task-edit')[0], 'Escape');
  assert.ok(w.text().includes(t('flow.panel.discardAsk').split('\n')[0]), 'Esc 도 고친 글이 있으면 물음');
  await w.press(w.all('button').filter((b) => b.textContent === t('common.cancel')).at(-1));
  assert.equal(props(title()).value, '환불 화면 다시');
  await w.press(w.find(t('flow.panel.save')));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, '환불 화면 다시');
  assert.equal(sent[0].expectedRevision, 3);
  assert.equal(ui.keptTexts.size, 0);
});

test('계정이 바뀌거나 그 채널을 떠나면 쓰던 글을 지워요', () => {
  ui.keptTexts.set('add:7', { roomId: 7, value: { text: '가' } });
  ui.keptTexts.set('add:8', { roomId: 8, value: { text: '나' } });
  ui.clearPlanDrafts(7);
  assert.deepEqual([...ui.keptTexts.keys()], ['add:8']);
  ui.clearPlanDrafts();
  assert.equal(ui.keptTexts.size, 0);
});

test('방향 줄의 반대 이유: 접거나 보내지 못해도 그대로 있고, 보내면 비워요', async (tt) => {
  let down = true; const sent = [];
  const api = { flowDirection: async (...a) => { sent.push(a); if (down) throw new Error('서버에 연결할 수 없어요.'); return {}; } };
  const room = { id: 7, stage: 's1', direction: { rev: 1, ai: false, rows: [{ stageId: 's1', produce: '화면 시안 2안', decider: { userId: 1 }, done: '', quotes: [], certainty: 'sure', since: 1 }] }, directionRev: 1, directionBy: 2 };
  const w = await screen(tt, () => h(ui.FlowDirection, { roomId: 7, room, answers: [], members: [ME, { userId: 2, name: '동료' }], stages: [{ id: 's1', label: '구현' }], me: { id: 1 }, flow: { direction: {} }, onToast() {}, onFlowState() {}, api, initialOpen: true }));
  const box = () => w.field(t('flow.direction.objectReason'));
  const send = () => w.all('button').filter((b) => b.textContent === t('flow.direction.object')).at(-1);
  await w.press(send());
  await w.type(box(), '한 안으로 줄여요');
  await w.again();
  assert.equal(props(box()).value, '한 안으로 줄여요', '다시 열면 펼친 채 그대로');
  await w.press(send());
  assert.equal(props(box()).value, '한 안으로 줄여요', '보내지 못하면 그대로');
  down = false;
  await w.press(send());
  assert.equal(sent.length, 2);
  assert.ok(!box());
  assert.ok(!ui.keptTexts.get('object:7:s1')?.value);
});
