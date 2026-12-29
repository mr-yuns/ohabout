// 키보드와 입력칸 위 승인·질문 카드(S2M-07): 카드가 오면 빈 입력칸의 키보드를 내리고, 자리가 옮겨진 직후의 누름은 답이 아니에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { registerPlugin } from '@capacitor/core';
import { load, phone } from './support/screen.mjs';

const heard = new Map();
registerPlugin('Keyboard', { web: { addListener: async (name, fn) => { heard.set(name, fn); return { remove: async () => heard.delete(name) }; } } });
const noop = () => {};
const h = React.createElement;
const scope = { kind: 'solo', key: 'solo:claude:a' };
const base = { ai: 'claude', canRespond: true, createdAt: '2026-12-26T00:00:00Z', scope };
const TOOL = { ...base, id: 1, kind: 'tool', tool: 'Bash', act: 'command', detail: 'npm test', parts: [{ kind: 'command', text: 'npm test' }] };
const ASK = { ...base, id: 2, kind: 'choice', questions: [{ id: 'q', question: '어느 폴더로 옮길까요?', options: [{ label: '가' }, { label: '나' }] }] };

/** 작업 화면의 뼈대: 진짜 승인 칸(AiDock)과 진짜 키보드 따라가기. 시계는 손으로 돌려요 */
async function world(t) {
  const { AiDock, useDock } = await load('ui/AiSteps.jsx');
  const { followKeyboard, KEYBOARD_MS } = await load('ui/keyboard.js');
  let stop = noop;
  t.after(async () => { stop(); await new Promise((r) => setTimeout(r, 350)); }); // 문서를 치우기 전에 남은 움직임까지 마쳐요
  const s = await phone(t);
  const sent = [];
  let list = []; let redraw = noop;
  const approvals = { respond: async (a, v) => { sent.push([a.id, v]); }, open: noop };
  const NONE = [];
  const Page = () => {
    const [, set] = React.useState(0);
    redraw = () => set((n) => n + 1);
    const now = { ...approvals, list };
    const dock = useDock(now, scope, NONE);
    return h('div', { className: 'screen ai-screen' }, h('div', { className: 'msg-area' }, h('div', { className: 'scroll' })),
      h(AiDock, { dock, approvals: now }), h('div', { className: 'composer' }, h('textarea', { className: 'composer-input' })));
  };
  // 작은 문서에 없는 것: html 의 값과 window·document 의 사건
  const vars = {}; const style = s.doc.documentElement.style;
  style.setProperty = (k, v) => { vars[k] = v; }; style.getPropertyValue = (k) => vars[k] || '';
  const on = {};
  const bus = (target) => {
    target.addEventListener = (n, f) => { (on[n] ||= new Set()).add(f); };
    target.removeEventListener = (n, f) => { on[n]?.delete(f); };
  };
  bus(s.view); bus(s.doc);
  s.view.dispatchEvent = (e) => { for (const f of on[e.type] || []) f(e); return true; };
  s.view.scrollTo = noop;
  await s.open(Page, {});
  await s.run(() => { stop = followKeyboard(); });
  let time = 10_000;
  t.mock.method(performance, 'now', () => time);
  const kb = async (px) => { await s.run(async () => { heard.get(px ? 'keyboardWillShow' : 'keyboardWillHide')({ keyboardHeight: px }); }); };
  return {
    s, sent, kb, KEYBOARD_MS, input: () => s.all('.composer-input')[0], pass: (ms) => { time += ms; }, tell: (type) => { for (const f of on[type] || []) f({ type }); },
    arrive: async (...asks) => { list = asks; await s.run(() => redraw()); },
    /** 손가락으로 단추를: 감싼 칸이 버리면 닿지 않아요 */
    tap: async (name) => {
      const b = s.button(name);
      assert.ok(b, `단추 없음: ${name}`);
      assert.equal(!!s.propsOf(b).disabled, false, `흐린 단추: ${name}`);
      let dropped = false;
      const e = { target: b, currentTarget: b, preventDefault() { dropped = true; }, stopPropagation() {}, nativeEvent: {} };
      await s.run(async () => { s.propsOf(s.all('.ai-dock')[0]).onClickCapture(e); if (!dropped) await s.propsOf(b).onClick(e); });
      return !dropped;
    },
  };
}

test('빈 입력칸에 키보드를 둔 채 카드가 오면 키보드를 내려요. 쓰던 글이 있거나 글자를 조합하는 중이면 그대로', async (t) => {
  for (const [name, before, blurred] of [
    ['비었음', () => {}, true],
    ['쓰던 글', (w) => { w.input().value = '그리고'; }, false],
    ['조합하는 중', (w) => w.tell('compositionstart'), false],
    ['조합을 마침', (w) => { w.tell('compositionstart'); w.tell('compositionend'); }, true],
  ]) await t.test(name, async (t) => {
    const w = await world(t);
    await w.s.run(() => w.input().focus());
    await w.kb(336);
    await w.s.run(() => before(w));
    await w.arrive(TOOL);
    assert.equal(w.s.doc.activeElement === w.input(), !blurred);
    // 카드가 있는 동안 다시 쓰려고 누르면 막지 않아요
    await w.s.run(() => w.input().focus());
    await w.arrive(TOOL, { ...TOOL, id: 5 });
    assert.equal(w.s.doc.activeElement === w.input(), true, '뒤에 더 온 요청은 보던 카드를 바꾸지 않아요');
  });
});

for (const [what, ask, go, answer] of [['승인', TOOL, '이번만 승인', 'once'], ['질문', ASK, '건너뛰기', {}]]) {
  test(`${what} 카드: 뜬 직후와 키보드가 내려가 옮겨진 직후의 누름은 답이 아니고, 움직임이 끝나고 0.6초 뒤부터 받아요`, async (t) => {
    const w = await world(t);
    await w.s.run(() => w.input().focus());
    await w.kb(336);
    await w.arrive(ask);
    w.pass(300);
    assert.equal(await w.tap(go), false, '막 뜬 카드');
    // 키보드는 카드보다 조금 늦게 내려가요. 이때부터 다시 세요
    w.pass(200);
    await w.kb(0);
    w.pass(150);
    assert.equal(await w.tap(go), false, '카드가 뜬 지 0.65초지만 아직 내려오는 중');
    w.pass(w.KEYBOARD_MS + 300 - 150);
    assert.equal(await w.tap(go), false, '다 내려온 지 0.3초');
    assert.deepEqual(w.sent, []);
    w.pass(310);
    assert.equal(await w.tap(go), true);
    assert.deepEqual(w.sent, [[ask.id, answer]]);
  });
}

test('카드를 한참 보다가 키보드를 올리거나 내려도 그 직후의 누름은 답이 아니에요', async (t) => {
  const w = await world(t);
  await w.arrive(TOOL);
  w.pass(60_000);
  await w.s.run(() => w.input().focus());
  await w.kb(336);
  w.pass(200);
  assert.equal(await w.tap('이번만 승인'), false);
  w.pass(60_000);
  await w.kb(0);
  w.pass(500);
  assert.equal(await w.tap('이번만 승인'), false);
  w.pass(400);
  assert.equal(await w.tap('이번만 승인'), true);
});

test('여러 줄을 쓴 채 키보드를 내려도 맨 아래 글은 입력칸 위에 그대로예요(재검토 P3-1)', async (t) => {
  const w = await world(t);
  const { KEYBOARD_EVENT } = await load('ui/keyboard.js');
  const [list] = w.s.all('.scroll');
  const fitted = () => parseInt(w.s.doc.documentElement.style.getPropertyValue('--kb-fit'), 10) || 0;
  // 입력칸은 키보드가 움직이기 시작할 때 한도가 바뀌어 먼저 커지고(두 줄 → 네 줄), 목록 칸은 다 움직인 뒤에 커져요
  let field = 124; let up = false; let top = 1e6;
  w.s.view.addEventListener(KEYBOARD_EVENT, () => { up = !up; field = up ? 68 : 124; });
  const height = () => 560 - fitted() - field;
  const max = () => 2000 - height();
  Object.defineProperties(list, {
    clientHeight: { get: height }, offsetHeight: { get: height }, scrollHeight: { get: () => 2000 },
    scrollTop: { get: () => { top = Math.min(top, max()); return top; }, set: (v) => { top = Math.max(0, Math.min(v, max())); } },
  });
  const settle = () => w.s.run(() => new Promise((r) => setTimeout(r, w.KEYBOARD_MS + 60)));
  await w.s.run(() => w.input().focus());
  for (const px of [336, 0, 336, 0]) {
    await w.kb(px);
    assert.equal(max() - list.scrollTop, 0, `움직이기 시작할 때(${px})`);
    await settle();
    assert.equal(fitted(), px);
    assert.equal(max() - list.scrollTop, 0, `다 움직인 뒤(${px})`);
  }
  list.scrollTop = 900; // 위를 읽던 중이면 내렸다 올려도 그 글이 그 자리
  await w.kb(336); await settle(); await w.kb(0); await settle();
  assert.equal(list.scrollTop, 900);
});

test('질문 카드: 키보드가 내려간 직후에도 보기는 바로 골라지고, [답 보내기]만 흐린 채 잠깐 기다려요(S5P-64)', async (t) => {
  const w = await world(t);
  await w.arrive(ASK);
  w.pass(60_000);
  await w.s.run(() => w.input().focus());
  await w.kb(336);
  w.pass(60_000);
  await w.kb(0);
  w.pass(100);
  const dock = () => w.s.propsOf(w.s.all('.ai-dock')[0])['data-settling'];
  assert.equal(await w.tap('나'), true, '고른 것이 버려짐');
  assert.equal(dock(), 'slid');
  assert.equal(await w.tap('답 보내기'), false);
  assert.deepEqual(w.sent, []);
  w.pass(w.KEYBOARD_MS + 610 - 100);
  assert.equal(await w.tap('답 보내기'), true);
  assert.equal(w.sent[0][0], ASK.id);
  // 막 온 질문의 보기는 그대로 막아요
  await w.arrive({ ...ASK, id: 9 });
  assert.equal(await w.tap('가'), false);
  assert.equal(dock(), 'changed');
  // 막 바뀐 질문이면 키보드가 내려가도 보기까지 흐리고 바뀐 표시가 남아요
  await w.kb(336); w.pass(300); await w.kb(0);
  assert.equal(dock(), 'changed');
  assert.equal(await w.tap('가'), false);
  await new Promise((r) => { setTimeout(r, 900); }); // 흐린 표시가 걷힐 때까지
});

test('승인 시트와 승인 목록도 키보드가 옮긴 직후의 누름을 받지 않고, 쓰는 동안 카드가 있으면 다른 작업의 띠를 접어요', () => {
  const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
  const src = read('Approvals.jsx');
  assert.match(src, /function SheetOf\([^\n]*\n[^\n]*\n  useKeyboardHold\(usePressGate\(\)\);/);
  assert.match(src, /const \{ bind, gate \} = usePressGuard\(list\.map[^\n]*\n  useKeyboardHold\(gate\);/);
  assert.match(read('permit.css'), /\nhtml\.kb-fit \.ai-screen:has\(> \.ai-dock > \.pm-card\) > :is\(\.ap-strip, \.mac-row, \.limit-note\) \{ display: none; \}/);
});
