// 키보드만으로 승인하기(MA5b-07): 입력칸에서 Tab 으로 승인 카드에 가고, 답한 뒤에는 다음 카드나 입력칸으로 돌아와요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act, useEffect, useRef, useState } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { useDockFocus } = await server.ssrLoadModule('/src/lib/dockFocus.js');
const drafts = await server.ssrLoadModule('/src/lib/promptDraft.js');
const h = React.createElement;

async function open(t) {
  const m = await mountMini(t, act);
  const on = {};
  m.doc.addEventListener = (type, fn) => { (on[type] ||= []).push(fn); };
  m.doc.removeEventListener = (type, fn) => { on[type] = (on[type] || []).filter((x) => x !== fn); };
  const fire = (type, target) => (on[type] || []).forEach((fn) => fn({ target }));
  let tab;
  function Page({ id, scope = 'a', waiting = [id] }) {
    const dockRef = useRef(null);
    const input = useRef(null);
    tab = useDockFocus({ dockRef, input, id, waiting, scope });
    return h('div', null,
      id === null ? null : h('section', { ref: dockRef }, h('div', { key: id, 'data-request-id': id }, h('button', { className: 'yes' }, 'ok'), h('input', { className: 'own' }))),
      h('textarea', { ref: input }), h('a', { className: 'else' }));
  }
  const at = (sel) => m.container.querySelector(sel);
  const focus = (el) => { el.focus(); fire('focusin', el); }; // 브라우저처럼 초점이 가면 알림
  return {
    show: (props) => m.render(h(Page, props)), at, focus, on,
    down: (el) => fire('pointerdown', el),
    active: () => m.doc.activeElement,
    key(key, more = {}) { let stopped = false; const went = tab({ key, preventDefault() { stopped = true; }, ...more }); assert.equal(went, stopped); if (went) fire('focusin', m.doc.activeElement); return went; },
  };
}

test('입력칸에서 Tab: 승인 카드로. 카드에서 막 돌아왔으면 원래대로 보내 둘 사이에 갇히지 않음', async (t) => {
  const p = await open(t);
  await p.show({ id: 1 });
  p.focus(p.at('textarea'));
  assert.equal(p.key('Tab'), true);
  assert.equal(p.active(), p.at('[data-request-id="1"]'), '단추가 아니라 카드에(이어 누른 Enter 가 승인이 되지 않게)');
  p.focus(p.at('.yes'));
  p.focus(p.at('textarea'));
  assert.equal(p.key('Tab'), false, '돌아온 직후의 Tab 은 다음 단추로');
  p.key('a');
  assert.equal(p.key('Tab'), true, '글을 쓰고 나면 다시 카드로');
  for (const more of [{ shiftKey: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }]) { p.focus(p.at('.else')); p.focus(p.at('textarea')); assert.equal(p.key('Tab', more), false, JSON.stringify(more)); }
  await p.show({ id: null });
  assert.equal(p.key('Tab'), false, '기다리는 요청이 없으면 평소의 Tab');
});

test('이 화면에서 답한 뒤: 초점이 승인 칸에 있었으면 다음 카드로, 없으면 입력칸으로. 직접 쓴 답을 보낸 뒤와 ‹ › 로 넘길 때도 같음', async (t) => {
  const p = await open(t);
  await p.show({ id: 'h1' });
  p.focus(p.at('.own'));
  drafts.startAnswer('h1');
  await p.show({ id: 'h2' });
  assert.ok(p.active() === p.at('[data-request-id="h2"]'));
  p.focus(p.at('.yes'));
  await p.show({ id: 'h3', waiting: ['h2', 'h3'] });
  assert.ok(p.active() === p.at('[data-request-id="h3"]'), '넘겨 본 것(앞 요청은 아직 기다림)');
  p.focus(p.active());
  drafts.startAnswer('h3');
  await p.show({ id: null, waiting: [] });
  assert.ok(p.active() === p.at('textarea'));
});

test('다른 기기가 먼저 답하면: 답을 쓰던 칸이든 단추든 초점을 다음 카드나 입력칸으로 옮기지 않음(F1)', async (t) => {
  const p = await open(t);
  for (const [i, sel] of ['.own', '.yes'].entries()) {
    await p.show({ id: `r${i}` });
    p.focus(p.at(sel));
    await p.show({ id: `n${i}` });
    assert.ok(p.active() === p.at('textarea').ownerDocument.body, `${sel} → 다음 요청`);
    p.focus(p.at(sel));
    await p.show({ id: null, waiting: [] });
    assert.ok(p.active() === p.at('textarea').ownerDocument.body, `${sel} → 다음 요청 없음`);
  }
  // 내가 보낸 답이 늦어 받아들여지지 않았으면 다른 기기가 답한 것
  await p.show({ id: 'late' });
  p.focus(p.at('.own'));
  drafts.startAnswer('late');
  drafts.failAnswer('late');
  await p.show({ id: 'next' });
  assert.ok(p.active() !== p.at('[data-request-id="next"]'));
});

test('글을 쓰거나 다른 곳을 보던 사람의 초점은 옮기지 않음(폰에서 먼저 답함·대화를 바꿈)', async (t) => {
  const p = await open(t);
  await p.show({ id: 1 });
  p.focus(p.at('textarea'));
  await p.show({ id: 2 });
  assert.equal(p.active(), p.at('textarea'));
  p.focus(p.at('.yes'));
  p.focus(p.at('.else'));
  await p.show({ id: 3 });
  assert.equal(p.active(), p.at('.else'));
  p.focus(p.at('.yes'));
  p.down(p.at('.else'));
  p.active().blur();
  const body = p.active();
  await p.show({ id: 4 });
  assert.equal(p.active(), body, '빈 곳을 눌러 떠난 것');
  p.focus(p.at('.yes'));
  await p.show({ id: 9, scope: 'b' });
  assert.notEqual(p.active(), p.at('[data-request-id="9"]'), '다른 대화의 요청으로 옮기지 않음');
});

test('문서에 듣기를 겹쳐 달지 않음 · 목록과 다음 요청 제안이 Tab 을 먼저 씀 · 칸의 초점 선이 보임', async (t) => {
  const p = await open(t);
  await p.show({ id: 1 });
  await p.show({ id: 2 });
  assert.deepEqual([p.on.focusin.length, p.on.pointerdown.length], [1, 1]);
  const chat = read('src/components/AiChat.jsx');
  const keys = ['chooseMention(mentionShown[Math.min(', 'mentionPick.current = true; return;', 'setText(suggestion); focusEnd(suggestion); return;', 'if (tabToDock(e)) return;', 'if (chatKeys(e, true)'].map((x) => chat.indexOf(x));
  assert.ok(keys.every((x, i) => x > 0 && (!i || x > keys[i - 1])), String(keys));
  assert.match(chat, /useDockFocus\(\{ dockRef, input, id: dock\[dockAt\]\?\.id \?\? null, waiting: dock\.map\(\(d\) => d\.id\), scope: scopeKey \}\)/);
  assert.match(read('src/permit.css'), /\.ai-panel \.ai-dock \.pm\.ai-approval:focus-visible \{ box-shadow: var\(--ring\); \}/);
});

const QUESTION = { id: 101, roomId: 'solo:claude:a', ai: 'claude', kind: 'choice', choice: true, questions: [{ id: 'q', header: 'DB', question: 'Which DB?', multi: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] };
const COMMAND = { id: 102, roomId: 'solo:claude:a', ai: 'claude', tool: 'Bash', kind: 'command', summary: 'git push origin main', command: 'git push origin main', parts: [{ kind: 'command', command: 'git push origin main' }], cwd: '/w' };

const winOn = {}; // 누름 막기(pressGuard.js)는 처음 읽힐 때 한 번만 듣기를 달아 시험들이 함께 써요
/** 진짜 승인 칸(ApprovalDock)을 그려 글쇠를 눌러 봐요 */
async function realDock(t) {
  const m = await mountMini(t, act);
  const docOn = {};
  for (const [o, on] of [[m.doc, docOn], [m.view, winOn]]) {
    o.addEventListener = (k, f) => { (on[k] ||= []).push(f); };
    o.removeEventListener = (k, f) => { on[k] = (on[k] || []).filter((x) => x !== f); };
  }
  m.doc.contains = (el) => m.doc.body.contains(el);
  const make = m.doc.createElement;
  m.doc.createElement = (tag) => Object.assign(make(tag), { getBoundingClientRect: () => ({ top: 0, bottom: 20, left: 0, right: 100, width: 100, height: 20 }), scrollTop: 0, scrollHeight: 20, clientHeight: 20, clientWidth: 100, offsetWidth: 100, offsetHeight: 20, scrollIntoView() {}, scrollTo() {}, animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
  const had = {};
  for (const [k, v] of Object.entries({ requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, IntersectionObserver: class { observe() {} disconnect() {} unobserve() {} }, ResizeObserver: class { observe() {} disconnect() {} unobserve() {} } })) {
    had[k] = globalThis[k]; globalThis[k] ||= v; m.view[k] = globalThis[k];
  }
  t.after(() => { for (const [k, v] of Object.entries(had)) if (v === undefined) delete globalThis[k]; });
  m.view.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const answers = [];
  m.view.room = new Proxy({}, { get: (_o, k) => async (...a) => { if (k === 'respondApproval') answers.push(a); return true; } });
  const { ApprovalDock } = await server.ssrLoadModule('/src/components/AiParts.jsx');
  const { dockParts } = await server.ssrLoadModule('/src/lib/aiParts.js');
  function Page({ list }) {
    const dockRef = useRef(null); const input = useRef(null);
    const dock = dockParts(list, []);
    useDockFocus({ dockRef, input, id: dock[0]?.id ?? null, waiting: dock.map((d) => d.id), scope: 'solo:claude:a' });
    return h('div', { className: 'ai-panel' }, h(ApprovalDock, { list: dock, index: dock.length ? 0 : -1, onPick() {}, onToast() {}, dockRef }), h('textarea', { ref: input }));
  }
  const key = (e) => act(async () => { const ev = { type: 'keydown', metaKey: false, preventDefault() {}, stopPropagation() {}, target: m.doc.activeElement, ...e }; for (const type of ['keydown', 'keyup']) for (const f of [...(winOn[type] || [])]) f({ ...ev, type }); });
  return {
    m, answers, key, send: () => key({ key: 'Enter', metaKey: true }),
    show: (list) => m.render(h(Page, { list })),
    focus: (el) => { el.focus(); for (const f of docOn.focusin || []) f({ target: el }); },
    wait: (ms) => act(() => new Promise((r) => { setTimeout(r, ms); })),
    card: (id) => m.container.querySelector(`[data-request-id="${id}"]`),
  };
}

test('F1: 질문에 답을 쓰는 중에 폰이 먼저 답함 → 이어 누른 ⌘↵ 가 다음 명령을 승인하지 않음', async (t) => {
  const p = await realDock(t);
  await p.show([QUESTION, COMMAND]);
  p.focus(p.m.container.querySelector('input'));
  await p.wait(700);
  await p.show([COMMAND]);
  assert.ok(p.card(102), '다음 요청은 보임');
  assert.ok(p.m.doc.activeElement !== p.card(102), '초점은 그대로');
  await p.wait(700);
  await p.send();
  assert.deepEqual(p.answers, []);
});

test('이 화면에서 답한 뒤 뜬 카드: 바로 누른 ⌘↵·Enter 는 버리고, 자리 잡은 뒤 새로 누른 ⌘↵ 만 승인', async (t) => {
  const p = await realDock(t);
  await p.show([QUESTION, COMMAND]);
  p.focus(p.m.container.querySelector('input'));
  drafts.startAnswer(101);
  await p.show([COMMAND]);
  assert.ok(p.m.doc.activeElement === p.card(102));
  await p.send();
  await p.key({ key: 'Enter' });
  await p.wait(300);
  await p.send();
  assert.deepEqual(p.answers, [], '막 뜬 카드');
  await p.wait(700);
  await p.key({ key: 'Enter' });
  assert.deepEqual(p.answers, [], 'Enter 만으로는 승인되지 않음');
  await p.key({ key: 'a' });
  await p.send();
  assert.deepEqual(p.answers, [], '카드 위라도 글자는 치던 글(입력칸인 줄 알고 침)');
  await p.wait(1050);
  await p.send();
  assert.deepEqual(p.answers, [[102, 'once']]);
});

test('바뀐 창 가리기: 다른 기기의 답으로 바뀌었거나 닫힌 뒤 3초 안에 뜬 것. 내가 답했거나 내가 창만 닫은 것은 아님', () => {
  const { NONE_SHOWN, nextShown, startAnswer } = drafts;
  const first = nextShown(NONE_SHOWN, 201, [{ id: 201 }, { id: 202 }], 0);
  assert.equal(first.cold, false, '처음 뜬 창');
  const taken = nextShown(first, 202, [{ id: 202 }], 10);
  assert.equal(taken.cold, true);
  assert.equal(nextShown(taken, 202, [{ id: 202 }], 20), taken, '다시 그려도 그대로');
  const shut = nextShown(first, null, [], 10);
  assert.deepEqual([nextShown(shut, 203, [{ id: 203 }], 410).cold, nextShown(shut, 203, [{ id: 203 }], 9000).cold], [true, false], '창이 잠깐 비었다가 뜸');
  assert.equal(nextShown(first, 202, [{ id: 201 }, { id: 202 }], 10).cold, false, '내가 창만 닫음');
  startAnswer(201);
  assert.equal(nextShown(first, 202, [{ id: 202 }], 10).cold, false, '내가 답함');
  assert.equal(nextShown(nextShown(first, null, [], 10), 202, [{ id: 202 }], 20).cold, false);
});

const FORM = { id: 103, roomId: 'solo:claude:a', ai: 'claude', kind: 'form', form: true, server: 'db', message: 'Name?', fields: [{ key: 't', label: 'Name', type: 'text' }] };
const LINK = { ...FORM, id: 104, url: 'https://example.com', fields: [] };
const PLAN = { id: 105, roomId: 'solo:claude:a', ai: 'claude', kind: 'plan', tool: 'ExitPlanMode', detail: '# Plan', summary: '' };
/** 가운데 창(App.jsx 와 같은 짜임)을 띄워 진짜 글쇠를 눌러 봐요. 초점이 있는 단추에 친 띄어쓰기·Enter 는 브라우저처럼 누름이 돼요 */
async function realWindow(t) {
  const p = await realDock(t);
  const load = (f) => server.ssrLoadModule(f);
  const [{ PressGuard }, { default: Choice }, { default: Form }, { PlanDialog }, { default: Approval }] = await Promise.all(['/src/lib/pressGuard.js', '/src/dialogs/ChoiceDialog.jsx', '/src/dialogs/FormDialog.jsx', '/src/components/AiParts.jsx', '/src/dialogs/ApprovalDialog.jsx'].map(load));
  const press = (key, more = {}) => act(async () => {
    const target = p.m.doc.activeElement;
    let stopped = false;
    const e = { key, target, preventDefault() { stopped = true; }, stopPropagation() {}, ...more };
    for (const f of [...(winOn.keydown || [])]) f({ ...e, type: 'keydown' });
    const props = target[Object.keys(target).find((k) => k.startsWith('__reactProps$'))];
    if (!stopped && target.tagName === 'BUTTON' && !more.metaKey && (key === ' ' || key === 'Enter')) {
      const guard = p.m.container.querySelector('.press-guard');
      const click = { target, currentTarget: target, preventDefault() { stopped = true; }, stopPropagation() { stopped = true; } };
      guard[Object.keys(guard).find((k) => k.startsWith('__reactProps$'))].onClickCapture(click);
      if (!stopped && !props.disabled) await props.onClick(click);
    }
    for (const f of [...(winOn.keyup || [])]) f({ ...e, type: 'keyup' });
  });
  return {
    ...p, press, all: (sel) => p.m.doc.querySelectorAll(sel),
    ask: (req, pending = [req]) => p.m.render(h('div', null, h('textarea', { className: 'composer' }), h(PressGuard, { ids: req?.id, pending },
      req && h(req.choice ? Choice : req.form ? Form : req.kind === 'plan' ? PlanDialog : Approval, { key: req.id, req, onDismiss() {}, onToast() {}, onAnswer: (a) => p.answers.push([req.id, a]) })))),
    typeOn: async (text) => { for (const key of text) { await press(key); await p.wait(30); } },
  };
}

test('떠 있는 계획 카드의 시작할 방식이 바뀐 순간의 누름은 버리고, 바뀐 것을 본 뒤 누르면 그 방식으로 답함', async (t) => {
  const p = await realWindow(t);
  const card = (first) => ({ ...PLAN, ai: 'codex', planChoices: [[`plan-${first}`, first, ''], ['plan-auto', 'auto', '']] });
  const go = async () => { p.all('button').find((b) => b.closest('.pm-split')).focus(); await p.press('Enter'); };
  await p.ask(card('read-only'));
  await p.wait(1100);
  await p.ask(card('full-access'));
  await go();
  assert.deepEqual(p.answers, []);
  await p.wait(1100);
  await go();
  assert.deepEqual(p.answers, [[105, 'plan-full-access']]);
});

test('다른 칸에 글을 치는 사이에 뜬 네 창: 초점은 카드 머리, 이어 친 숫자·띄어쓰기·Enter·⌘↵ 로는 답하지 않음', async (t) => {
  for (const req of [QUESTION, LINK, FORM, PLAN, COMMAND]) {
    await t.test(`${req.kind} ${req.id}`, async (s) => {
      const p = await realWindow(s);
      await p.ask(null);
      p.all('.composer')[0].focus();
      await p.typeOn('run');
      await p.ask(req);
      assert.equal(p.m.doc.activeElement.getAttribute('data-request-id'), String(req.id), '초점');
      for (let i = 0; i < 6; i += 1) { await p.typeOn('on 1'); await p.wait(60); }
      const button = p.all('button').find((x) => x.closest('.pm-foot, .pm-bar, .ai-approval-foot'));
      assert.ok(button, '답하는 단추');
      button.focus(); // 치던 손의 Tab 이 단추에 닿음
      await p.press('Tab');
      await p.press(' ');
      await p.press('Enter');
      await p.press('Enter', { metaKey: true });
      assert.deepEqual(p.answers, []);
      assert.equal(p.all('[aria-checked="true"]').length, 0, '고른 보기 없음');
    });
  }
});

test('글을 치지 않던 사람: 창이 뜬 뒤 누른 숫자와 ⌘↵ 는 한 번에 받고, 질문에 쓴 답은 바로 보냄', async (t) => {
  t.after(drafts.forgetAllPromptDrafts);
  const p = await realWindow(t);
  await p.ask(null);
  await p.wait(2050); // 앞 시험이 치던 글쇠를 잊을 때까지(숫자는 2초까지 이어 봐요)
  await p.ask(QUESTION);
  await p.wait(650);
  await p.press('2');
  await p.press('Enter', { metaKey: true });
  assert.deepEqual(p.answers, [[101, { q: 'B' }]]);
  await p.ask({ ...QUESTION, id: 111 });
  await p.wait(650);
  const own = p.all('input')[0];
  own.focus();
  drafts.keepDraft(111, 'typed', { q: 'Postgres' });
  await p.ask({ ...QUESTION, id: 111 });
  await p.typeOn('Postgres');
  await p.press('Enter', { metaKey: true });
  assert.deepEqual(p.answers[1], [111, { q: 'Postgres' }]);
});

test('질문이 여럿인 창: 첫 답을 직접 쓰거나 보기를 눌러 넘어가면 초점이 카드에 남아, 둘째 질문의 숫자와 ⌘↵ 도 들음. 다른 칸으로 간 초점은 가져오지 않음', async (t) => {
  t.after(drafts.forgetAllPromptDrafts);
  const p = await realWindow(t);
  const two = (id) => ({ ...QUESTION, id, questions: [QUESTION.questions[0], { ...QUESTION.questions[0], id: 'q2', question: '둘째' }] });
  const at = () => p.m.doc.activeElement.getAttribute?.('data-request-id');
  const title = () => p.all('.pm-head')[0].childNodes[1].textContent;
  await p.ask(null);
  await p.wait(1050);
  await p.ask(two(131));
  await p.wait(1050);
  p.all('input')[0].focus();
  await p.typeOn('Mongo');
  drafts.keepDraft(131, 'typed', { q: 'Mongo' });
  await p.ask({ ...two(131) });
  await p.press('Enter', { metaKey: true });
  assert.equal(title(), '둘째');
  assert.equal(at(), '131', '직접 쓴 칸이 사라져도 카드에');
  await p.wait(650);
  await p.press('2');
  await p.wait(650);
  await p.press('Enter', { metaKey: true });
  assert.deepEqual(p.answers, [[131, { q: 'Mongo', q2: 'B' }]]);
  await p.ask(two(132));
  await p.wait(1050);
  p.all('.pm-opt')[0].focus();
  await act(async () => { reactOf(p.all('.pm-opt')[0]).onClick(); });
  await p.wait(250);
  assert.deepEqual([title(), at()], ['둘째', '132'], '누른 보기가 사라져도');
  drafts.startAnswer(132);
  await p.ask(two(133));
  await p.wait(1050);
  await p.press('1');
  p.all('.composer')[0].focus();
  await p.wait(250);
  assert.deepEqual([title(), p.m.doc.activeElement.className], ['둘째', 'composer']);
});

test('입력 요청 창: ⌘↵ 로 보내고, 맞지 않는 칸은 그 칸 아래에 알리고 초점을 옮기며, 범위를 미리 알려 줌(MA5b-15)', async (t) => {
  t.after(drafts.forgetAllPromptDrafts);
  const p = await realWindow(t);
  const req = { ...FORM, id: 141, fields: [{ key: 't', label: 'Name', type: 'string', required: true }, { key: 'n', label: 'Score', desc: '점수', type: 'integer', min: 1, max: 8, default: 3 }] };
  await p.ask(null);
  await p.wait(1050);
  await p.ask(req);
  await p.wait(650);
  assert.match(p.all('.ai-form-fields')[0].textContent, /점수 · 1~8/);
  const send = async () => { await p.press('Enter', { metaKey: true }); await p.wait(20); };
  const [name, score] = p.all('input');
  await send();
  assert.deepEqual(p.answers, []);
  assert.equal(p.m.doc.activeElement, name);
  assert.match(p.all('.bad')[0].textContent, /Name[\s\S]*채워 주세요/);
  assert.equal(p.all('[role="alert"]').length, 1);
  await act(async () => { reactOf(name).onChange({ target: { value: 'a' } }); reactOf(score).onChange({ target: { value: '9' } }); });
  assert.equal(p.all('.bad').length, 0, '고치면 표시를 거둠');
  await send();
  assert.equal(p.m.doc.activeElement, score);
  assert.match(p.all('.bad')[0].textContent, /범위/);
  await act(async () => { reactOf(score).onChange({ target: { value: '8' } }); });
  await send();
  assert.deepEqual(p.answers, [[141, { action: 'accept', content: { t: 'a', n: '8' } }]]);
});

const CHANGED = '다음 요청으로 바뀌었어요';
const reactOf = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
for (const [name, REQ] of Object.entries({ 명령: COMMAND, 질문: QUESTION, 입력: FORM, 계획: PLAN })) {
  test(`${name} 창이 다른 기기의 답으로 바뀜: 창(.modal)에 표시와 글이 보이고, 버려진 첫 글쇠 뒤에도 남음`, async (t) => {
    const p = await realWindow(t);
    const box = () => p.all('.modal')[0];
    const notes = () => box().querySelectorAll('.settle-note').map((x) => x.textContent);
    await p.ask({ ...REQ, id: 120 }, [{ id: 120 }, { id: 121 }]);
    await p.wait(650);
    assert.deepEqual([box().getAttribute('data-settling'), notes()], [null, []], '처음 뜬 창');
    await p.ask({ ...REQ, id: 121 }, [{ id: 121 }]);
    assert.deepEqual([box().getAttribute('data-settling'), notes()], ['changed', [CHANGED]]);
    await p.wait(1300);
    assert.deepEqual([box().getAttribute('data-settling'), notes()], ['mark', [CHANGED]], '사람이 무엇을 할 때까지');
    if (REQ === FORM || REQ === PLAN) return; // 답 글쇠가 없는 창
    const press = () => (REQ === QUESTION ? p.press('1') : p.press('Enter', { metaKey: true }));
    await press();
    assert.deepEqual([p.answers, box().getAttribute('data-settling'), notes()], [[], 'changed', [CHANGED]]);
    await p.wait(700);
    assert.deepEqual([box().getAttribute('data-settling'), notes()], ['mark', [CHANGED]], '버린 까닭이 계속 보임');
    await press();
    if (REQ === COMMAND) assert.deepEqual(p.answers, [[121, 'once']], '표시를 보고 다시 누른 것');
    assert.deepEqual([box().getAttribute('data-settling'), notes()], [null, []]);
  });
}

test('바뀐 창을 마우스로 누름: 누르기 시작할 때는 그대로(단추가 움직이지 않게), 눌리면 거둬짐. 묻는 작은 창에는 표시가 없음', async (t) => {
  const p = await realWindow(t);
  const guard = () => reactOf(p.m.container.querySelector('.press-guard'));
  const mark = () => p.all('.modal')[0].getAttribute('data-settling');
  await p.ask({ ...COMMAND, id: 122 }, [{ id: 122 }]);
  await p.ask({ ...COMMAND, id: 123 }, [{ id: 123 }]);
  await p.wait(1050);
  await act(async () => guard().onPointerDownCapture());
  assert.equal(mark(), 'mark');
  await act(async () => guard().onClickCapture({ target: { closest: () => null }, preventDefault() {}, stopPropagation() {} }));
  assert.equal(mark(), null, '답 단추가 아닌 자리(글)를 눌러도 거둬요');
  await p.press('Enter', { metaKey: true });
  assert.deepEqual(p.answers, [[123, 'once']]);
  const { PressGuard } = await server.ssrLoadModule('/src/lib/pressGuard.js');
  const { Modal } = await server.ssrLoadModule('/src/ui.jsx');
  const small = (id) => p.m.render(h(PressGuard, { ids: id, pending: [{ id }] }, h(Modal, { title: 'x', size: 'confirm' })));
  await small(1); await small(2);
  assert.equal(mark(), null);
});

test('입력칸 위 칸이 다른 기기의 답으로 바뀜: 카드 안에 같은 글이 남음. 창과 칸의 둘레·흐림은 같은 규칙', async (t) => {
  const p = await realDock(t);
  const notes = () => p.m.container.querySelectorAll('.settle-note').map((x) => [x.textContent, !!x.closest('[data-request-id]')]);
  await p.show([{ ...QUESTION, id: 91 }, COMMAND]);
  assert.deepEqual(notes(), []);
  await p.show([COMMAND]);
  await p.wait(700);
  assert.deepEqual(notes(), [[CHANGED, true]]);
  await p.send();
  await p.wait(650);
  assert.deepEqual([p.answers, notes()], [[], [[CHANGED, true]]]);
  const css = read('src/permit.css');
  assert.match(css, /\.modal\[data-settling\]:not\(\[data-settling="new"\]\)/, '창은 감싼 칸 밖(body)에 그려져 스스로 표시를 받음');
  assert.match(css, /\.ai-approval\.pending > \.ai-approval-foot \{ clip-path: inset\(0 1px 1px/, '아래 붙는 단추 줄이 둘레를 덮지 않음');
});

test('쓰던 답: 다른 기기가 먼저 답하면 그 작업의 입력칸으로 한 번만. 내가 답했거나 입력 양식의 값이면 남기지 않음', async (t) => {
  const { endPrompt, failAnswer, forgetAllPromptDrafts, forgetPromptDraft, keepDraft, keptDraft, startAnswer, useLeftAnswer } = drafts;
  t.after(forgetAllPromptDrafts);
  const m = await mountMini(t, act);
  const got = [];
  const asked = [{ id: 'q', question: '어느 DB 로 할까요?', options: [] }, { id: 'r', question: '몇 판으로 할까요?', options: [] }];
  const Box = ({ scope, wait = false }) => { useLeftAnswer(scope, (x) => got.push([scope, x]), wait); return null; };
  const show = (props) => m.render(h(Box, props));
  await show({ scope: 'solo:claude:a', wait: true });
  keepDraft(1, 'typed', { q: ' Postgres 16 ', r: '' });
  await act(async () => endPrompt(1, 'solo:claude:a', asked));
  assert.deepEqual([got, keptDraft(1, 'typed')], [[], undefined], '셸 명령을 쓰는 중에는 기다림');
  await show({ scope: 'solo:claude:b' });
  assert.deepEqual(got, [], '다른 작업에는 가지 않음');
  await show({ scope: 'solo:claude:a' });
  await show({ scope: 'solo:claude:b' });
  await show({ scope: 'solo:claude:a' });
  assert.deepEqual(got.splice(0), [['solo:claude:a', 'Postgres 16']]);
  // 내 답이 가는 중에 끝남: 받아들여졌으면 지우고, 늦었으면 남김
  for (const [id, took] of [[2, true], [3, false]]) {
    keepDraft(id, 'typed', { q: `mine ${id}` });
    startAnswer(id);
    await act(async () => endPrompt(id, 'solo:claude:a', asked));
    assert.deepEqual(got, []);
    await act(async () => (took ? forgetPromptDraft(id) : failAnswer(id)));
  }
  assert.deepEqual(got.splice(0), [['solo:claude:a', 'mine 3']]);
  keepDraft(4, 'vals', { token: 'x' });
  await act(async () => endPrompt(4, 'solo:claude:a'));
  assert.deepEqual([got, keptDraft(4, 'vals')], [[], undefined], '입력 양식의 값');
  // 로그아웃·계정 바꾸기: 아직 넘기지 않은 글도 비움
  keepDraft(5, 'typed', { q: 'old account' });
  await act(async () => endPrompt(5, 'solo:claude:z', asked));
  forgetAllPromptDrafts();
  await show({ scope: 'solo:claude:z' });
  assert.deepEqual(got, []);
  // 받을 수 없다고 하면(put 이 false) 남겨 뒀다가 다시 넘김
  let shell = true;
  const Late = ({ wait }) => { useLeftAnswer('solo:claude:y', (x) => (shell ? false : got.push(x)), wait); return null; };
  keepDraft(6, 'typed', { q: 'later' });
  await m.render(h(Late, { wait: false }));
  await act(async () => endPrompt(6, 'solo:claude:y', asked));
  assert.deepEqual(got, []);
  shell = false;
  await m.render(h(Late, { wait: true }));
  await m.render(h(Late, { wait: false }));
  assert.deepEqual(got, ['later']);
  assert.match(read('src/App.jsx'), /onApprovalCancel\(\(\{ id, drop \}\) => \{[^}]*?const ask = approvalsRef\.current\.find\(\(r\) => r\.id === id\);\n\s*if \(drop\) forgetPromptDraft\(id\);[^\n]*\n\s*else endPrompt\(id, ask\?\.roomId, ask\?\.questions\);/s);
  assert.match(read('src/lib/usePromptAnswer.js'), /startAnswer\(id\);[\s\S]*catch \(err\) \{\n\s*failAnswer\(id\);/);
});

test('쓰던 답: 비밀을 묻는 질문의 답은 옮기지 않고 버림. 같이 물은 다른 칸의 글도 그 답일 수 있어 함께 버림(정함 173·197)', async (t) => {
  const { endPrompt, failAnswer, forgetAllPromptDrafts, keepDraft, keptDraft, startAnswer, useLeftAnswer } = drafts;
  t.after(forgetAllPromptDrafts);
  const m = await mountMini(t, act);
  const got = [];
  const Box = () => { const [, redraw] = useState(0); useLeftAnswer('solo:claude:s', (x) => { got.push(x); redraw((n) => n + 1); }); return null; }; // 입력칸처럼 글을 받으면 다시 그려요
  await m.render(h(Box));
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const q = (id, question, more = {}) => ({ id, question, header: '', options: [], ...more });
  let id = 700;
  const lost = async (questions, typed, { late = false } = {}) => {
    id += 1;
    keepDraft(id, 'typed', typed);
    if (late) startAnswer(id);
    await act(async () => endPrompt(id, 'solo:claude:s', questions));
    if (late) await act(async () => failAnswer(id));
    assert.equal(keptDraft(id, 'typed'), undefined, '메모리에서도 지움');
    return got.splice(0);
  };
  const db = q('db', '어느 DB 로 할까요?');
  // 쓰다 만 값은 모양이 평범해도, 값이 아닌 말을 적었어도 옮기지 않아요
  for (const [ask, said] of [['DB 비밀번호를 알려 주세요', 'hun'], ['GitHub 토큰을 알려 주세요', 'ghp_ab'], ['쓰는 API 키가 있나요?', 'abcd'], ['OTP 6자리를 입력해 주세요', '48'], ['What is the database password?', 'correct horse battery staple and one more'],
    ['비밀번호를 알려 주세요', '환경 변수에 넣어 뒀어요'], ['값을 적어 주세요', 'x', 'DB 비밀번호']].map(([a, b, c]) => [q('s', a, { header: c || '' }), b])) {
    assert.deepEqual(await lost([ask], { s: said }), [], `${ask.question} / ${said}`);
    assert.deepEqual(await lost([ask, db], { s: said, db: 'Postgres 16' }), [], '함께 물은 칸의 글도');
    assert.deepEqual(await lost([ask, db], { db: 'Postgres 16' }), [], '비밀을 묻는 칸을 비워 두었어도');
  }
  assert.deepEqual(await lost([q('s', 'DB 비밀번호를 알려 주세요'), db], { s: 'hunter2', db: 'Postgres 16' }, { late: true }), [], '내 답이 늦은 때도');
  assert.deepEqual(await lost([db, q('n', '몇 판으로 할까요?')], { db: 'Postgres 16', n: '3' }), ['Postgres 16\n3'], '모두 보통 질문이면 그대로');
  assert.deepEqual(await lost([q('s', 'DB 비밀번호를 알려 주세요')], { s: 'hunter2' }, { late: true }), []);
  assert.deepEqual(await lost([q('how', '어떻게 연결할까요?')], { how: `토큰은 ${token} 예요` }), [], '무엇을 물었든 모양이 분명한 비밀값');
  // 비밀을 뜻하는 낱말이 질문·제목·보기 어디에든 있으면 무엇을 묻든 버려요(정함 186)
  for (const [ask, said, more] of [['이메일로 온 코드를 알려 주세요', '483920'], ['OPENAI_API_KEY 를 알려 주세요', 'Tiger2024x'], ['토큰 만료 기간은 얼마로 할까요?', '30'], ['무엇을 쓸까요?', 'abc', { header: 'API 키' }], ['어떻게 할까요?', 'abc', { options: [{ label: '비밀번호 넣기' }] }]]) assert.deepEqual(await lost([q('a', ask, more)], { a: said }), [], ask);
  assert.deepEqual(await lost([q('a', '브랜치 이름을 알려 주세요')], { a: 'release-2' }), ['release-2']);
  assert.deepEqual(await lost([db], { gone: 'x', db: 'y' }), [], '무엇을 물었는지 모르는 답이 있어도 모두 버림');
  assert.deepEqual(await lost([db], { gone: ' ', db: 'y' }), ['y']);
  assert.deepEqual(await lost(undefined, { db: 'y' }), []);
});

test('오른쪽 칸(MA5b-27): 닫으면 연 줄로, 그 줄이 없어졌으면 같은 칸의 입력칸으로. 그사이 다른 곳에 간 초점은 그대로', async (t) => {
  const { usePaneReturn } = await server.ssrLoadModule('/src/ui.jsx');
  const m = await mountMini(t, act);
  const raf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  t.after(() => { globalThis.requestAnimationFrame = raf; });
  function Side() { const box = useRef(null); usePaneReturn(box); return h('aside', { ref: box }, h('button', { className: 'x' }, 'x')); }
  const show = async (open, row = true) => { await m.render(h('div', null, row && h('button', { className: 'row' }, 'row'), h('button', { className: 'else' }, 'e'), h('textarea', { className: 'composer-input' }), open && h(Side))); await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const at = (sel) => m.container.querySelector(sel);
  for (const [row, leave, want] of [[true, '.x', '.row'], [false, '.x', '.composer-input'], [true, '.else', '.else']]) {
    await show(false);
    at('.row').getClientRects = () => [1];
    at('.row').focus();
    await show(true);
    at(leave).focus();
    await show(false, row);
    assert.equal(m.doc.activeElement, at(want), want);
  }
  for (const f of ['ReviewPane', 'AgentPane', 'FilePane']) {
    const src = read(`src/components/${f}.jsx`);
    assert.match(src, /usePaneReturn\(box\);/, f);
    assert.match(src, /useEscape\([^\n]+, !!onClose && escActive, 0\);/, `${f}: 옆에 놓였을 때도 Esc 로 닫힘(MA5b-29)`);
  }
});

test('모델 칸(MA5b-25·36·37): 모델을 알려 주지 않은 ACP 는 제목 아래에 그 말을, 새 작업 화면의 메뉴는 아래로, ACP 의 ↻ 는 목록을 새로 받음', async (t) => {
  const { default: AiOptionsPanel } = await server.ssrLoadModule('/src/components/AiOptionsPanel.jsx');
  const { I18nProvider } = await server.ssrLoadModule('/src/lib/i18n.jsx');
  const m = await mountMini(t, act);
  Object.assign(m.view, { innerWidth: 1200, innerHeight: 800 });
  const frames = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
  t.after(() => Object.assign(globalThis, frames));
  const setting = { id: 'x', name: '답 모양', options: [{ value: 'a', name: '짧게' }, { value: 'b', name: '길게' }] };
  const text = async (info) => {
    await m.render(h(I18nProvider, { locale: 'ko' }, h(AiOptionsPanel, { anchor: null, ai: 'kiro', agentName: 'Kiro', info, opts: { config: {} }, change() {}, setConfig() {}, onClose() {} })));
    return m.doc.body.textContent;
  };
  assert.match(await text({ state: 'live', models: [], settings: [setting] }), /모델 목록을 받지 못했어요\. 지금은 Kiro에 정해진 모델로 일해요\./);
  assert.doesNotMatch(await text({ state: 'live', models: [{ id: 'm', name: 'M' }], settings: [setting] }), /받지 못했어요/);
  assert.doesNotMatch(await text({ state: 'none', models: [], settings: [] }), /정해진 모델로/, '아직 받지 않은 목록은 [지금 받기]만');
  const chat = read('src/components/AiChat.jsx');
  assert.match(chat, /onReload=\{acp \? prepare : \(\) => load\(true\)\} reloading=\{loading \|\| preparing\} up=\{!platform\?\.menusDown\}/);
  assert.match(chat, /<Menu anchor=\{modeMenu\} up=\{!platform\?\.menusDown\}/);
  assert.match(read('src/components/Home.jsx'), /const platform = startPage \? \{[\s\S]{0,120}menusDown: true,/);
});

test('새 작업에서 플랫폼을 고르면(MA5b-24): 새 시작 탭이 시작 화면이 된 것을 나중에 알아도 칸이 이어서 열려요', async (t) => {
  const { AiMeter } = await server.ssrLoadModule('/src/components/AiChat.jsx');
  const { keepPanelOpen } = await server.ssrLoadModule('/src/components/AiOptionsPanel.jsx');
  const { I18nProvider } = await server.ssrLoadModule('/src/lib/i18n.jsx');
  const m = await mountMini(t, act);
  Object.assign(m.view, { innerWidth: 1200, innerHeight: 800, room: new Proxy({}, { get: (_o, k) => (/^on[A-Z]/.test(String(k)) ? () => () => {} : async () => null) }) });
  const had = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame, ResizeObserver: globalThis.ResizeObserver, getComputedStyle: globalThis.getComputedStyle };
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {}, ResizeObserver: class { observe() {} disconnect() {} }, getComputedStyle: () => ({ getPropertyValue: () => '' }) });
  t.after(() => Object.assign(globalThis, had));
  const items = () => [{ id: 'codex', label: 'Codex', on: true }];
  const show = (platform) => m.render(h(I18nProvider, { locale: 'ko' }, h(AiMeter, { ai: 'codex', scope: { key: 's2' }, onToast() {}, platform })));
  const chip = () => m.container.querySelector('.ai-chip').getAttribute('aria-expanded');
  keepPanelOpen('solo-start');
  await show({ key: 'solo:s2', locked: true }); // 작업 정보를 받기 전
  assert.equal(chip(), 'false');
  m.container.querySelector('.ai-chip').getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  await show({ key: 'solo-start', items });
  assert.equal(chip(), 'true');
  await show({ key: 'solo:s2', locked: true });
  await show({ key: 'solo-start', items });
  assert.equal(chip(), 'true', '한 번만 씀(다시 열지도, 닫지도 않음)');
});

test('새 작업: 플랫폼을 고른 뒤 칸을 닫고 곧바로 폴더를 고르면, 닫은 칸이 새 시작 화면에서 다시 열리지 않아요', async (t) => {
  const { AiMeter } = await server.ssrLoadModule('/src/components/AiChat.jsx');
  const { keepPanelOpen } = await server.ssrLoadModule('/src/components/AiOptionsPanel.jsx');
  const { I18nProvider } = await server.ssrLoadModule('/src/lib/i18n.jsx');
  const m = await mountMini(t, act);
  const keys = new Set();
  Object.assign(m.view, { innerWidth: 1200, innerHeight: 800, addEventListener: (type, fn) => { if (type === 'keydown') keys.add(fn); }, removeEventListener: (_, fn) => keys.delete(fn), room: new Proxy({}, { get: (_o, k) => (/^on[A-Z]/.test(String(k)) ? () => () => {} : async () => null) }) });
  const had = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame, ResizeObserver: globalThis.ResizeObserver, getComputedStyle: globalThis.getComputedStyle };
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {}, ResizeObserver: class { observe() {} disconnect() {} }, getComputedStyle: () => ({ getPropertyValue: () => '' }) });
  t.after(() => Object.assign(globalThis, had));
  const items = () => [{ id: 'codex', label: 'Codex', on: true }];
  const show = (key, platform) => m.render(h(I18nProvider, { locale: 'ko' }, h(AiMeter, { key, ai: 'codex', scope: { key }, onToast() {}, platform })));
  const chip = () => m.container.querySelector('.ai-chip');
  const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
  await show('a', { key: 'solo-start', items });
  chip().getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  await act(async () => props(chip()).onClick({ currentTarget: chip() }));
  keepPanelOpen('solo-start'); // 고름: 같은 칩이 그대로 남아 표시가 쓰이지 않음
  assert.equal(chip().getAttribute('aria-expanded'), 'true');
  await act(async () => { for (const fn of [...keys]) fn({ key: 'Escape', preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }); });
  assert.equal(chip().getAttribute('aria-expanded'), 'false', '닫음');
  await show('b', { key: 'solo-start', items }); // 폴더를 골라 새 시작 화면으로
  assert.equal(chip().getAttribute('aria-expanded'), 'false');
});

test('다른 창에서 쓴 답: 조합하는 중인 칸은 끝난 뒤에 바꾸고 나머지는 바로. 그사이 여기서 더 쓴 칸은 여기 것이 나중 글(P3-2)', async (t) => {
  const { forgetAllPromptDrafts, keepDraft, keptDraft, restorePromptDraft, usePromptDraft } = drafts;
  t.after(forgetAllPromptDrafts);
  const m = await mountMini(t, act);
  const heard = {};
  m.doc.addEventListener = (type, fn) => { (heard[type] ??= []).push(fn); };
  const Card = () => { usePromptDraft(9, 'typed', {}); return h('input', { className: 'own' }); };
  await m.render(h(Card));
  const box = m.container.querySelector('.own');
  const tell = (type) => act(async () => heard[type]?.forEach((fn) => fn({ type, target: box })));
  const other = (draft) => act(async () => restorePromptDraft(9, draft, true));
  const typed = () => keptDraft(9, 'typed');
  const mine = (text) => { box.value = text; keepDraft(9, 'typed', { ...typed(), a: text }); };
  mine('하');
  await tell('compositionstart');
  await other({ typed: { a: '하1', b: '둘' }, picked: { b: ['A'] } });
  assert.deepEqual([typed(), keptDraft(9, 'picked')], [{ a: '하', b: '둘' }, { b: ['A'] }], '조합하는 칸만 그대로');
  await tell('compositionend');
  assert.deepEqual(typed(), { a: '하1', b: '둘' }, '조합이 끝난 뒤');
  mine('가');
  await tell('compositionstart');
  await other({ typed: { a: '가1', b: '셋' } });
  mine('간');
  await tell('compositionend');
  assert.deepEqual(typed(), { a: '간', b: '셋' }, '여기서 더 쓴 칸');
  // 조합하던 칸이 사라지면 끝났다는 알림이 없어도 이어 감
  mine('나');
  await tell('compositionstart');
  await other({ typed: { a: '나1', b: '셋' } });
  await m.render(null);
  await act(async () => { await new Promise((r) => setTimeout(r, 260)); });
  assert.equal(typed().a, '나1');
});

test('⌘K 로 들어간 대화에 질문 창이 떠 있으면 초점은 창 안에 남고, 창을 닫으면 그 대화의 입력칸으로 감', async (t) => {
  const { Modal } = await server.ssrLoadModule('/src/ui.jsx');
  const { focusOrWait } = await server.ssrLoadModule('/src/lib/focusReturn.js');
  const { topModal } = await server.ssrLoadModule('/src/lib/noticeOwner.js');
  const line = read('src/components/Composer.jsx').match(/^ *(if \(focusOnOpen\) .*)$/m)[1]; // 입력칸이 대화를 열 때 초점을 잡는 줄 그대로
  const enter = new Function('focusOnOpen', 'input', 'focusOrWait', 'topModal', line);
  const m = await mountMini(t, act);
  m.doc.contains = (el) => m.doc.body.contains(el);
  globalThis.window.room = new Proxy({}, { get: () => () => () => {} });
  function Input({ room }) { const input = useRef(null); useEffect(() => { enter(true, input, focusOrWait, topModal); }, [room]); return h('textarea', { ref: input }); }
  const Page = ({ room, find, ask }) => h('div', null, h(Input, { room }),
    find && h(Modal, { key: 'find', title: '찾기', onClose() {} }, h('input', { className: 'find' })),
    ask && h(Modal, { key: 'ask', title: '질문', onClose() {} }, h('button', { className: 'pick' })));
  const show = (props) => m.render(h(Page, props));
  const at = (sel) => { const el = m.doc.querySelector(sel); assert.ok(el, sel); return el; };
  const isAt = (sel, why) => assert.ok(m.doc.activeElement === at(sel), why);
  await show({ room: 'a' }); isAt('textarea', '창이 없으면 바로 입력칸');
  await show({ room: 'a', find: true }); isAt('.find');
  // 찾기 창이 닫히는 것과 질문 창이 뜨는 것이 한 번에
  await show({ room: 'b', ask: true }); isAt('.pick', '질문 창 뒤 입력칸에 글이 써지지 않게');
  await show({ room: 'b' }); isAt('textarea', '답하거나 닫으면 들어온 대화의 입력칸');
  // 질문 창이 먼저 뜨고 찾기 창이 뒤늦게 닫힘: 연 곳(입력칸)으로 돌려주는 초점도 창 뒤로 가지 않음
  await show({ room: 'b', find: true });
  await show({ room: 'b', find: true, ask: true }); isAt('.pick');
  await show({ room: 'b', ask: true }); isAt('.pick', '찾기 창이 닫혀도 그대로');
  await show({ room: 'b' }); isAt('textarea');
});
