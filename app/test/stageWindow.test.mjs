// 진행 단계의 화면(시안 04·05): "단계 고치기" 창은 고치는 대로 저장하고, 담당자는 한 번에 정하며, 넘기면서 다음 담당자를 정해요.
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
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-stage-window-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { StageWindow } from ${JSON.stringify(src('components/StageEditor.jsx'))};`,
  `export { default as StageAssignment, StageAsk } from ${JSON.stringify(src('components/StageAssignment.jsx'))};`,
  `export { default as AdvanceConfirm } from ${JSON.stringify(src('components/AdvanceConfirm.jsx'))};`,
  `export { useStageSaver } from ${JSON.stringify(src('lib/stageEdit.js'))};`,
  `export { saveAllLeft } from ${JSON.stringify(src('lib/leaveSave.js'))};`,
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
  `export { default as RoomSettingsPane } from ${JSON.stringify(src('components/RoomSettingsPane.jsx'))};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
globalThis.requestAnimationFrame ||= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ||= clearTimeout;
const ui = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const h = React.createElement;

const mount = async (tt) => forMenus(tt, await mountMini(tt, act));
const wait = (ms = 5) => act(async () => { await new Promise((ok) => setTimeout(ok, ms)); });
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const event = (el, more = {}) => ({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el, nativeEvent: {}, ...more });
function hands(m) {
  const all = (sel) => [...m.doc.body.querySelectorAll(sel)];
  const said = (b) => b.textContent.replace('⌘↵', ''); // 확인 창의 주 단추에는 단축키가 붙어요
  const button = (label) => all('button').find((b) => said(b) === label) || all('button').find((b) => b.getAttribute('aria-label') === label);
  const press = async (b) => { assert.ok(b, '단추가 있어야 해요'); await act(async () => { await props(b).onClick(event(b)); }); await wait(); };
  const type = async (el, value) => { await act(async () => { props(el).onChange(event({ ...el, value }, { target: { value }, currentTarget: { value } })); }); };
  const leave = async (el) => { await act(async () => { props(el).onBlur(event(el)); }); await wait(); };
  return { all, button, press, type, leave, text: () => m.doc.body.textContent };
}

const STAGES = [{ id: 'a', label: '기획 정리' }, { id: 'b', label: '화면 그림', roles: ['디자이너'] }, { id: 'c', label: '만들기' }, { id: 'd', label: '마무리' }];
const DEFAULTS = [{ label: '기획 정리' }, { label: '만들기' }];
const TASKS = [{ id: 't1', stageId: 'b', status: 'todo', title: '시안' }];

async function openWindow(tt, { send, tasks = TASKS, stage = 'c', stages = STAGES, defaults = DEFAULTS, locale = 'ko', onToast } = {}) {
  const m = await mount(tt);
  ui.setLocale(locale); tt.after(() => ui.setLocale('ko'));
  const heard = {}; // 창(window)이 듣는 것
  Object.assign(m.view, { addEventListener: (type, fn) => (heard[type] ||= new Set()).add(fn), removeEventListener: (type, fn) => heard[type]?.delete(fn) });
  const fire = async (type, e) => { await act(async () => { for (const fn of [...(heard[type] || [])]) fn({ button: 0, preventDefault() {}, stopPropagation() {}, ...e }); }); await wait(); };
  const calls = [];
  const room = { id: 7, kind: 'feature', stage, stages, planRevision: 1 };
  let online = true; let now = room; let draw;
  const server = { list: stages, revision: 1 };
  const save = async (patch) => {
    calls.push(patch);
    if (send) await send(patch, server);
    server.list = patch.stages.map((s, i) => ({ id: `n${i}`, ...s }));
    server.revision += 1;
    return { room: { ...room, stages: server.list, planRevision: server.revision } };
  };
  function Host() {
    const [, again] = React.useState(0);
    draw = () => act(async () => { again((n) => n + 1); });
    const [saver, state] = ui.useStageSaver(now, save, online);
    return h(ui.StageWindow, { saver, state, defaults, current: now.stage, tasks, onToast });
  }
  await m.render(h(ui.I18nProvider, { locale }, h(Host)));
  const hand = hands(m);
  await hand.press(hand.all('.stage-open')[0]);
  const rows = () => hand.all('.stage-row');
  return { ...hand, calls, rows, fire, leavePage: async () => { await m.render(null); await wait(); }, roles: (i) => rows()[i].querySelector('.stage-roles-btn'), roleField: () => hand.all('.roles-input')[0]?.querySelector('input'), input: (i) => rows()[i].querySelector('input'), trash: (i) => rows()[i].querySelector('.stage-x'), names: () => rows().map((r) => r.querySelector('input').getAttribute('value') ?? r.querySelector('input').value),
    done: () => hand.button(i18nFor(locale).t('presets.editor.done')), online: async (v) => { online = v; await draw(); await wait(); }, room: async (next) => { now = { ...now, ...next }; await draw(); await wait(); } };
}

test('단계 고치기: 저장 단추 없이 이름은 칸을 떠날 때, 삭제는 바로 저장하고 [되돌리기]로 그대로 돌아와요', async (tt) => {
  const w = await openWindow(tt, { stage: 'a' });
  assert.ok(!w.button(t('common.cancel')) && w.done(), '아래 단추는 [완료] 하나');
  await w.type(w.input(3), '마지막 점검');
  assert.equal(w.calls.length, 0, '적는 동안은 보내지 않음');
  await w.leave(w.input(3));
  assert.deepEqual(w.calls[0].stages.at(-1), { id: 'd', label: '마지막 점검' });
  assert.deepEqual(w.calls[0].expectedStages.map((s) => s.label), STAGES.map((s) => s.label), '고치기 전 목록을 함께 보내 겹침을 알아봄');
  await w.press(w.trash(2));
  assert.deepEqual(w.calls[1].stages.map((s) => s.id), ['a', 'b', 'd']);
  assert.ok(w.text().includes(t('presets.editor.removed', { stage: '만들기' })));
  await w.press(w.button(t('flow.panel.task.undo')));
  assert.deepEqual(w.calls[2].stages.map((s) => s.id), ['a', 'b', 'c', 'd'], '같은 단계가 제자리로');
  assert.ok(!w.text().includes(t('presets.editor.removed', { stage: '만들기' })));
  await w.press(w.done());
  assert.equal(w.rows().length, 0, '창이 닫힘');
  assert.equal(w.calls.length, 3, '바뀐 것이 없으면 다시 보내지 않음');
});

// 메뉴를 닫는 길: Esc · 바깥 누르기 · 연 단추 다시 누르기(메뉴가 단추의 누르기를 먼저 받아 닫아요)
const CLOSE = {
  Esc: (w) => w.fire('keydown', { key: 'Escape' }),
  '바깥 누르기': (w) => w.fire('mousedown', { target: null }),
  '연 단추 다시 누르기': async (w, i) => { const b = w.roles(i); await act(async () => { for (const fn of b.listeners.click) fn({ button: 0, target: { closest: () => b }, preventDefault() {}, stopPropagation() {} }); }); await wait(); },
};
for (const [how, close] of Object.entries(CLOSE)) {
  test(`담당 역할: 직접 적은 역할은 Enter 없이 메뉴를 닫아도 들어가요(${how})`, async (tt) => {
    const w = await openWindow(tt);
    await w.press(w.roles(1));
    const field = w.roleField();
    await w.type(field, '보안 담');
    field.value = '보안 담당'; // 한글을 조합하는 중: 보이는 글자가 아직 화면 상태에 오지 않음
    await close(w, 1);
    assert.equal(w.roleField(), undefined, '메뉴가 닫힘');
    assert.equal(w.calls.length, 1, '한 번만 저장');
    assert.deepEqual(w.calls[0].stages[1], { id: 'b', label: '화면 그림', roles: ['디자이너', '보안 담당'] });
    assert.equal(w.rows().length, 4, '단계 창은 그대로');
  });
}

test('담당 역할: 이미 있는 역할을 적고 닫거나, 적지 않고 닫으면 저장하지 않아요. 조합 중의 Esc 는 메뉴를 닫지 않아요', async (tt) => {
  const w = await openWindow(tt);
  for (const text of [' 디자이너 ', '   ', '']) {
    await w.press(w.roles(1));
    w.roleField().value = text;
    await w.fire('keydown', { key: 'Escape', isComposing: true });
    assert.ok(w.roleField(), '조합만 끝냄');
    await w.fire('keydown', { key: 'Escape' });
    assert.equal(w.roleField(), undefined);
  }
  assert.equal(w.calls.length, 0);
});

test('담당 역할: Enter 로 넣은 뒤 닫아도 두 번 들어가지 않고, 메뉴를 연 채 고른 역할도 남아요', async (tt) => {
  const w = await openWindow(tt, { stages: [{ id: 'a', label: '기획 정리' }, { id: 'b', label: '화면 그림' }] });
  await w.press(w.roles(1));
  const field = w.roleField();
  await w.type(field, '보안 담당');
  field.value = '보안 담당';
  await act(async () => { props(field).onKeyDown(event(field, { key: 'Enter' })); });
  await w.press(w.all('.menu-item')[0]);
  await w.type(w.roleField(), '감사');
  w.roleField().value = '감사';
  await w.fire('keydown', { key: 'Escape' });
  const { roles } = w.calls.at(-1).stages[1];
  assert.equal(roles.length, 3, roles.join());
  assert.equal(new Set(roles).size, 3);
  assert.equal(roles[0], '보안 담당');
  assert.equal(roles[2], '감사');
});

test('단계 이름: 적던 채로 화면이 사라져도(알림을 눌러 다른 대화로 감) 저장해요. 저장한 뒤면 다시 보내지 않아요', async (tt) => {
  const w = await openWindow(tt);
  await w.type(w.input(3), '마지막 점검');
  await w.leavePage();
  assert.deepEqual(w.calls.map((c) => c.stages.at(-1)), [{ id: 'd', label: '마지막 점검' }]);
  const again = await openWindow(tt);
  await again.type(again.input(3), '마지막 점검');
  await again.leave(again.input(3));
  await again.leavePage();
  assert.equal(again.calls.length, 1);
});

test('담당 역할: 적던 채로 화면이 사라져도 단계 이름과 함께 한 번 저장해요(조합 중인 글자까지)', async (tt) => {
  const w = await openWindow(tt);
  await w.type(w.input(3), '마지막 점검');
  await w.press(w.roles(1));
  await w.type(w.roleField(), '보안 담');
  w.roleField().value = '보안 담당';
  await w.leavePage();
  assert.equal(w.calls.length, 1);
  assert.deepEqual([w.calls[0].stages[1], w.calls[0].stages.at(-1)], [{ id: 'b', label: '화면 그림', roles: ['디자이너', '보안 담당'] }, { id: 'd', label: '마지막 점검' }]);
});

test('앱을 끄거나 창을 닫기 전: 적던 이름과 역할을 함께 한 번 저장하고, 실패해도 창에만 까닭이 보이며 알림을 겹쳐 띄우지 않아요', async (tt) => {
  const w = await openWindow(tt);
  await w.type(w.input(3), '마지막 점검');
  await w.press(w.roles(1));
  await w.type(w.roleField(), '보안 담당');
  w.roleField().value = '보안 담당';
  await act(ui.saveAllLeft);
  await w.leavePage();
  assert.equal(w.calls.length, 1);
  assert.deepEqual([w.calls[0].stages[1], w.calls[0].stages.at(-1)], [{ id: 'b', label: '화면 그림', roles: ['디자이너', '보안 담당'] }, { id: 'd', label: '마지막 점검' }]);
  const said = [];
  const bad = await openWindow(tt, { send: async () => { throw Object.assign(new Error('저장하지 못한 까닭'), { code: 'offline' }); }, onToast: (text) => said.push(text) });
  const saving = () => bad.all('[data-autosave]').length;
  assert.equal(saving(), 1);
  await bad.type(bad.input(3), '마지막 점검');
  await act(ui.saveAllLeft);
  assert.match(bad.text(), /저장하지 못한 까닭/);
  assert.deepEqual([said, saving()], [[], 0], '저장하지 못한 것이 남으면 닫을 때 물어요');
});

test('담당 역할: 다섯이 찼거나, 이미 있거나, 적지 않았거나, 그 단계를 다른 사람이 지웠으면 화면이 사라져도 보내지 않아요', async (tt) => {
  const five = ['기획', '디자인', '개발', '검수', '운영'];
  const other = [STAGES[0], STAGES[2], STAGES[3]];
  for (const [what, stages, text, then] of [['다섯', [STAGES[0], { ...STAGES[1], roles: five }, STAGES[2]], '보안'], ['이미 있음', STAGES, '디자이너'], ['적지 않음', STAGES, ' '],
    ['지운 단계', STAGES, '보안', (w) => w.room({ stages: other, planRevision: 2 })]]) await tt.test(what, async (tt) => {
    const w = await openWindow(tt, { stages, tasks: [] });
    await w.press(w.roles(1));
    w.roleField().value = text;
    await then?.(w);
    await w.leavePage();
    assert.deepEqual(w.calls, []);
  });
});

test('떠난 뒤의 실패: 채널에서 내보내진 것(403·404)이면 말하지 않고, 다른 까닭은 알림으로 말해요', async (tt) => {
  for (const [status, code, want] of [[403, 'not_member', []], [404, 'no_room', []], [0, 'offline', ['저장하지 못한 까닭']], [400, 'bad_stage', ['저장하지 못한 까닭']]]) await tt.test(code, async (tt) => {
    const said = [];
    const w = await openWindow(tt, { onToast: (text) => said.push(text), send: async () => { throw Object.assign(new Error('저장하지 못한 까닭'), { status, code }); } });
    await w.type(w.input(3), '마지막 점검');
    await w.leavePage();
    assert.deepEqual([w.calls.length, said], [1, want]);
  });
  await tt.test('이름이 비어 저장할 수 없음', async (tt) => {
    const said = [];
    const w = await openWindow(tt, { onToast: (text) => said.push(text) });
    await w.type(w.input(3), '');
    await w.leavePage();
    assert.deepEqual([w.calls, said], [[], []]);
  });
});

test('할 일이 있는 단계는 삭제하지 못하고 그 줄에 까닭만, 지금 단계는 먼저 물어요', async (tt) => {
  const w = await openWindow(tt);
  assert.equal(w.trash(1).getAttribute('aria-disabled'), 'true');
  await w.press(w.trash(1));
  assert.equal(w.rows()[1].querySelector('.stage-row-keep')?.textContent, t('presets.editor.keep'));
  assert.equal(w.calls.length, 0);
  await w.press(w.trash(2));
  assert.equal(w.rows().length, 4, '묻는 동안은 그대로');
  assert.ok(w.text().includes(t('presets.editor.goneNow', { stage: '화면 그림' })), '다음 지금 단계를 말함');
  await w.press(w.button(t('room.stageGone.confirm')));
  assert.deepEqual(w.calls.map((c) => c.stages.map((s) => s.id)), [['a', 'b', 'd']]);
  assert.ok(!w.button(t('flow.panel.task.undo')), '지금 단계였던 것은 되돌리기를 권하지 않음');
});

for (const [name, tasks, says] of [['할 일이 있는 단계가 없어지면 옮긴다고 말함', TASKS, true], ['없어지는 단계에 할 일이 없으면 말하지 않음', [{ id: 't2', stageId: 'c', status: 'todo' }], false]]) {
  test(`워크스페이스 기본 단계로 바꾸기: 한 번 물어요(${name})`, async (tt) => {
    const w = await openWindow(tt, { tasks });
    await w.press(w.button(t('presets.editor.resetSpace')));
    assert.equal(w.text().includes(t('presets.editor.resetNote')), says);
    await w.press(w.button(t('presets.editor.resetGo')));
    assert.deepEqual(w.calls[0].stages, [{ id: 'a', label: '기획 정리' }, { id: 'c', label: '만들기' }], '이름이 같은 단계는 할 일과 함께 그대로');
    assert.equal(w.calls[0].stagesReplace, true);
    assert.ok(!w.button(t('presets.editor.resetSpace')), '이미 기본 단계면 보이지 않음');
  });
}

test('삭제하는 사이 할 일이 생긴 단계: 그대로 남기고 까닭만, "삭제했어요"라고 말하지 않아요', async (tt) => {
  const w = await openWindow(tt, { send: async (patch, server) => { if (!patch.stages.some((s) => s.id === 'd')) throw Object.assign(new Error('할 일이 있어요.'), { code: 'stage_has_tasks', status: 409, detail: { stages: server.list, busy: ['d'] } }); } });
  await w.press(w.trash(3));
  assert.deepEqual(w.names(), ['기획 정리', '화면 그림', '만들기', '마무리']);
  assert.ok(w.text().includes(t('presets.editor.keep')), w.text());
  assert.ok(!w.text().includes(t('presets.editor.removed', { stage: '마무리' })) && !w.button(t('flow.panel.task.undo')));
});

test('연결이 끊기면 창을 닫지 않고 적은 것을 남기며, 다시 연결되면 스스로 저장해요', async (tt) => {
  let down = true;
  const w = await openWindow(tt, { send: async () => { if (down) throw Object.assign(new Error('서버에 연결할 수 없어요.'), { code: 'offline' }); } });
  await w.type(w.input(0), '조사');
  await w.leave(w.input(0));
  assert.ok(w.text().includes('서버에 연결할 수 없어요.'));
  await w.press(w.done());
  assert.equal(w.rows().length, 4, '저장하지 못했으면 창이 그대로');
  assert.equal(w.names()[0], '조사');
  await w.online(false);
  down = false;
  await w.online(true);
  assert.equal(w.calls.at(-1).stages[0].label, '조사');
  assert.ok(!w.text().includes('서버에 연결할 수 없어요.'));
});

test('끊긴 줄 모를 만큼 짧게 끊긴 것은 조금 뒤 스스로 다시 저장하고, 그동안 까닭이 깜빡이지 않아요', async (tt) => {
  let down = 2;
  const w = await openWindow(tt, { send: async () => { if (down) { down -= 1; throw Object.assign(new Error('서버에 연결할 수 없어요.'), { code: 'offline' }); } } });
  const real = globalThis.setTimeout; const soon = [];
  globalThis.setTimeout = (fn, ms, ...rest) => (ms >= 3000 ? (soon.push([ms, fn]), 0) : real(fn, ms, ...rest));
  tt.after(() => { globalThis.setTimeout = real; });
  await w.type(w.input(0), '조사');
  await w.leave(w.input(0));
  assert.deepEqual([w.calls.length, soon.length, soon[0][0]], [1, 1, 3000]);
  await act(async () => { soon[0][1](); assert.ok(w.text().includes('서버에 연결할 수 없어요.')); });
  assert.deepEqual([w.calls.length, soon.length, soon[1][0]], [2, 2, 6000], '또 못 하면 사이를 늘림');
  await act(async () => { soon[1][1](); });
  assert.equal(w.calls.at(-1).stages[0].label, '조사');
  assert.ok(!w.text().includes('서버에 연결할 수 없어요.'));
  assert.equal(soon.length, 2, '저장했으면 그만');
});

test('다른 사람이 끈 진행 단계는 단계를 고쳐도 다시 켜지지 않고, 내가 방금 켰을 때만 켜는 것도 함께 보내요', async (tt) => {
  const m = await mount(tt);
  const sent = []; let down = false; let hold = null;
  const room = { id: 7, kind: 'feature', stage: 'a', stages: STAGES, planRevision: 1, title: '배포 준비' };
  const api = async (method, url, body) => {
    if (method !== 'PATCH') return { bot: { on: false } };
    sent.push(body);
    if (down) throw Object.assign(new Error('서버에 연결할 수 없어요.'), { code: 'offline' });
    if (body.kind && !body.stages) return new Promise((ok) => { hold = ok; });
    return { room: { ...room, stages: body.stages } };
  };
  Object.assign(m.view, { room: { api, onEvent: () => () => {} } });
  window.room = m.view.room;
  const pane = (more, connected = true) => m.render(h(ui.RoomSettingsPane, { snap: { room: { ...room, ...more }, me: { userId: 1 }, members: [], tasks: [], canEditContext: true }, space: null, startPage: 'stages', connected, onBack() {} }));
  const hand = hands(m);
  await pane({});
  await hand.press(hand.all('.stage-open')[0]);
  down = true;
  const input = () => hand.all('.stage-row')[3].querySelector('input');
  await hand.type(input(), '마지막 점검'); await hand.leave(input());
  assert.equal(sent.length, 1);
  await pane({}, false);
  down = false;
  await pane({ kind: 'discussion', stage: null }, true); // 끊긴 사이 다른 사람이 끔
  await wait();
  assert.equal(sent.length, 2, '적은 단계는 저장해요');
  assert.deepEqual([sent[1].kind, sent[1].stages.at(-1).label], [undefined, '마지막 점검']);
  const toggle = hand.all('button').find((b) => b.getAttribute('role') === 'switch' && b.getAttribute('aria-label') === t('room.dlg.stages'));
  await act(async () => { props(toggle).onClick(event(toggle)); });
  assert.deepEqual(sent[2], { kind: 'feature' });
  await hand.press(hand.all('.stage-open')[0]);
  await hand.type(input(), '정리'); await hand.leave(input());
  assert.equal(sent[3].kind, 'feature', '켠 것이 아직 돌아오지 않았어요');
  await act(async () => { hold({ room }); });
});

test('빈 이름: 새로 더한 빈 줄은 만들지 않고, 비워 둔 이름은 원래 이름으로 두고 닫아요', async (tt) => {
  const w = await openWindow(tt);
  await w.press(w.button(t('presets.editor.add')));
  assert.equal(w.rows().length, 5);
  await w.type(w.input(0), '');
  await w.leave(w.input(0));
  assert.equal(w.calls.length, 0);
  await w.press(w.done());
  assert.equal(w.rows().length, 0);
  assert.equal(w.calls.length, 0, '남은 바뀜이 없음');
});

const EN = i18nFor('en').t;
const TWINS = [{ id: 'a', label: '구현' }, { id: 'b', label: 'Review it' }, { id: 'c', label: 'Build' }];
const rowErr = (w) => w.rows().map((r) => r.querySelector('.stage-row-err')?.textContent || '');

test('영어 화면에서 같아 보이는 단계: [되돌리기]와 다른 줄 고치기가 저장되고 오류가 보이지 않아요', async (tt) => {
  const w = await openWindow(tt, { stages: TWINS, stage: 'a', tasks: [], locale: 'en' });
  await w.press(w.trash(2));
  assert.deepEqual(w.calls.at(-1).stages.map((s) => s.label), ['구현', 'Review it']);
  await w.press(w.button(EN('flow.panel.task.undo')));
  assert.deepEqual(w.calls.at(-1).stages.map((s) => [s.id, s.label]), [['a', '구현'], ['b', 'Review it'], ['c', 'Build']]);
  assert.deepEqual(rowErr(w), ['', '', '']);
  await w.type(w.input(1), 'Check'); await w.leave(w.input(1));
  assert.deepEqual(w.calls.at(-1).stages.map((s) => s.label), ['구현', 'Check', 'Build']);
  await w.press(w.done());
  assert.equal(w.rows().length, 0, '창이 닫힘');
});

test('영어 화면에서 같아 보이는 이름을 적음: 그 줄에만 까닭이 있고, 다른 것은 저장되며, 고치기 전에는 창이 닫히지 않아요', async (tt) => {
  const w = await openWindow(tt, { stages: [...TWINS.slice(0, 2), { id: 'd', label: 'Ship' }], stage: 'a', tasks: [], locale: 'en' });
  await w.type(w.input(1), 'build'); await w.leave(w.input(1));
  assert.deepEqual(rowErr(w), ['', EN('flow.stageError.duplicate'), '']);
  assert.equal(w.calls.length, 0);
  await w.press(w.trash(2));
  assert.deepEqual(w.calls.at(-1).stages.map((s) => s.label), ['구현', 'Review it'], '겹친 이름만 두고 삭제는 저장');
  assert.ok(w.button(EN('flow.panel.task.undo')), '삭제가 저장됐으니 되돌릴 수 있어요');
  await w.press(w.done());
  assert.equal(w.rows().length, 2, '저장하지 못한 이름이 있으면 창이 그대로');
  assert.deepEqual(rowErr(w), ['', EN('flow.stageError.duplicate')]);
  await wait(450); // 눌린 단추는 잠깐(0.4초) 다시 눌리지 않아요
  await w.type(w.input(1), 'Check'); await w.leave(w.input(1));
  await w.press(w.done());
  assert.deepEqual(w.calls.at(-1).stages.map((s) => s.label), ['구현', 'Check']);
  assert.equal(w.rows().length, 0);
});

const MEMBERS = [{ userId: 1, name: '나미래', role: '개발자' }, { userId: 2, name: '이동료', role: '디자이너' }, { userId: 3, name: '박검수', role: 'QA' }];
const USER = { id: 1, name: '나미래', features: { stageAssignment: true } };
const snapOf = (assignment, stage = 'b') => {
  const stages = STAGES.map((s) => (s.id === stage && assignment ? { ...s, assignment } : s));
  return { room: { id: 7, kind: 'feature', flow: true, stage, stageSeq: 4, stages }, me: MEMBERS[0], members: MEMBERS, tasks: [], messages: [], decisions: [], artifacts: [] };
};
async function drawAssign(tt, Part, assignment, { stage = 'b', api } = {}) {
  const m = await mount(tt);
  const calls = []; const toasts = [];
  globalThis.window.room = { api: async (method, url, body) => { calls.push(body); return api ? api(body) : { room: null }; } };
  const snap = snapOf(assignment, stage);
  await m.render(h(Part, { snap, stage: snap.room.stages.find((s) => s.id === stage), user: USER, onRoomPatch() {}, onJump() {}, onToast: (x) => toasts.push(x) }));
  return { ...hands(m), calls, toasts };
}

test('담당자: 사람을 누르면 바로 부탁하고, 나를 고르면 묻지 않고 바로 맡아요', async (tt) => {
  const w = await drawAssign(tt, ui.StageAssignment, { revision: 3, ownerId: 3, nextId: null, byId: null, mode: 'fresh' });
  assert.match(w.text(), new RegExp(`${t('flow.assignment.label')}박.*박검수`));
  const pick = async (name) => { await w.press(w.all('.stage-owner-value')[0]); await w.press(w.all('.menu-item').find((b) => b.textContent.includes(name))); };
  await pick('이동료');
  assert.deepEqual(w.calls[0], { stageId: 'b', stageSeq: 4, revision: 3, action: 'nominate', targetId: 2, suggest: 'handoff' });
  await pick('나미래');
  assert.deepEqual(w.calls[1], { stageId: 'b', stageSeq: 4, revision: 3, action: 'nominate', targetId: 1, take: 'handoff' });
  // 이어받기를 끄고 고르기: 메뉴가 닫히지 않은 채 체크만 바뀜
  await w.press(w.all('.stage-owner-value')[0]);
  await w.press(w.all('.menu-item').find((b) => b.textContent.includes(t('flow.assignment.carry'))));
  await w.press(w.all('.menu-item').find((b) => b.textContent.includes('이동료')));
  assert.equal(w.calls[2].suggest, 'fresh');
});

test('첫 단계에는 이어받을 앞 단계가 없어 묻지 않아요', async (tt) => {
  const w = await drawAssign(tt, ui.StageAssignment, null, { stage: 'a' });
  assert.ok(w.text().includes(t('flow.assignment.none')));
  await w.press(w.all('.stage-owner-value')[0]);
  assert.ok(!w.all('.menu-item').some((b) => b.textContent.includes(t('flow.assignment.carry'))));
  await w.press(w.all('.menu-item').find((b) => b.textContent.includes('나미래')));
  assert.deepEqual([w.calls[0].targetId, w.calls[0].take], [1, 'fresh']);
});

test('나에게 온 부탁: 이어받기 스위치는 부탁한 사람이 권한 대로 시작하고, [수락]·[거절]은 두 번 눌러도 한 번만 가요', async (tt) => {
  let open; const hold = new Promise((ok) => { open = ok; });
  const w = await drawAssign(tt, ui.StageAsk, { revision: 5, ownerId: null, nextId: 1, byId: 2, mode: null, suggest: 'fresh' }, { api: async () => { await hold; throw new Error('이미 바뀌었어요.'); } });
  assert.ok(w.text().includes(t('flow.assignment.askTitle', { name: '이동료', stage: '화면 그림' })));
  const sw = w.all('button').find((b) => b.getAttribute('role') === 'switch');
  assert.equal(sw.getAttribute('aria-checked'), 'false');
  await w.press(sw);
  const accept = w.button(t('flow.assignment.accept'));
  await act(async () => { props(accept).onClick(event(accept)); props(accept).onClick(event(accept)); });
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.calls[0], { stageId: 'b', stageSeq: 4, revision: 5, action: 'handoff' });
  open(); await wait();
  assert.deepEqual(w.toasts, ['이미 바뀌었어요.'], '실패하면 까닭을 말하고 카드는 그대로');
  assert.ok(w.button(t('flow.assignment.decline')));
  // 내가 부탁한 것이나 남에게 간 부탁은 카드가 없음
  const none = await drawAssign(tt, ui.StageAsk, { revision: 5, ownerId: null, nextId: 3, byId: 1, mode: null });
  assert.equal(none.text(), '');
});

test('넘기면서 다음 단계 담당자 정하기: 다른 사람이면 이어받기 스위치, 나면 바로 맡아요', async (tt) => {
  const m = await mount(tt);
  const w = hands(m); const sent = [];
  const { room, members } = snapOf(null);
  const info = (nominee) => ({ open: 4, stage: STAGES[1], next: STAGES[2], nominee });
  const show = (nominee, now = room) => m.render(h(ui.AdvanceConfirm, { key: JSON.stringify(nominee ?? 0), info: info(nominee), room: now, members, user: USER, onClose: () => sent.push('close'), onConfirm: (n) => sent.push(n) }));
  await show(null);
  assert.ok(w.text().includes('4') && w.text().includes(t('flow.advance.nextNone')));
  assert.equal(w.all('.advance-carry').length, 0);
  const go = () => w.press(w.all('button').find((b) => /primary/.test(b.className || b.getAttribute('class') || '')));
  await go();
  assert.equal(sent[0], null, '정하지 않으면 지금처럼 넘김');
  await show({ targetId: 2, suggest: 'fresh' });
  const sw = w.all('button').find((b) => b.getAttribute('role') === 'switch');
  assert.equal(sw.getAttribute('aria-checked'), 'false', '다시 묻는 창은 처음에 정한 대로');
  await w.press(sw); await go();
  assert.deepEqual(sent[1], { targetId: 2, suggest: 'handoff' });
  await show({ targetId: 1, take: 'fresh' });
  assert.equal(w.all('.advance-carry').length, 0);
  await go();
  assert.deepEqual(sent[2], { targetId: 1, take: 'fresh' });
  await show({ targetId: 1, take: 'fresh' }, { ...room, stage: 'c' });
  assert.equal(sent.at(-1), 'close', '묻는 동안 다른 사람이 먼저 넘기면 닫힘');
});
