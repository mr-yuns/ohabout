// 초점 없는 칸의 단추를 한 번에 누르기(MSP-12): 칸이 실제 대화로 바뀐 뒤 같은 자리·같은 이름의 단추를 꼭 한 번 눌러요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pressThrough } from '../src/lib/pressThrough.js';

const button = (name, left, extra = {}) => {
  const b = { name, clicks: 0, isConnected: true, disabled: false, textContent: name, getAttribute: () => null, closest: () => null,
    getBoundingClientRect: () => ({ left, right: left + 30, top: 10, bottom: 40, width: 30, height: 30 }), click() { b.clicks++; }, ...extra };
  return b;
};
const pane = (...list) => ({ querySelectorAll: () => list });
function rig() {
  const on = {};
  const frames = [];
  const win = { addEventListener: (t, f) => { (on[t] ||= new Set()).add(f); }, removeEventListener: (t, f) => on[t]?.delete(f) };
  return { win, frame: (f) => frames.push(f), run: (n = 1) => { for (let i = 0; i < n; i++) frames.splice(0).forEach((f) => f()); }, left: () => frames.length,
    fire: (t, e) => [...(on[t] || [])].forEach((f) => f({ pointerId: 1, ...e })), listening: () => [...Object.values(on)].reduce((n, s) => n + s.size, 0) };
}
const down = (list, x, extra = {}) => ({ button: 0, pointerId: 1, isPrimary: true, clientX: x, clientY: 20, currentTarget: pane(...list), ...extra });

test('누른 단추가 사라지면, 손을 뗀 뒤 실제 대화의 같은 단추를 한 번만 누름', () => {
  const r = rig();
  const before = [button('메시지 검색', 0), button('더 보기', 40)];
  const real = [button('메시지 검색', 0), button('더 보기', 40)];
  let live = null;
  assert.equal(pressThrough(down(before, 50), () => live, r), true);
  for (const b of before) b.isConnected = false; // 칸이 바뀌는 중
  r.run(3);
  assert.equal(real[1].clicks, 0); // 떼기 전에는 누르지 않음
  r.fire('pointerup', { clientX: 52, clientY: 22 });
  r.run(3); // 아직 실제 대화가 아님
  live = pane(...real);
  r.run(5);
  assert.deepEqual(real.map((b) => b.clicks), [0, 1]);
  assert.equal(r.left(), 0);
  r.fire('pointerup', { clientX: 52, clientY: 22 });
  r.run(5);
  assert.equal(real[1].clicks, 1);
  assert.equal(r.listening(), 0);
});

test('누르지 않는 경우: 단추 밖에서 뗌·단추가 그대로 남음(브라우저가 누름)·이름이 다름·쓸 수 없음·끝내 안 그려짐', () => {
  const go = (real, { x = 10, keep = false } = {}) => {
    const r = rig();
    const old = button('메시지 검색', 0);
    pressThrough(down([old], 10), () => (real ? pane(real) : null), r);
    old.isConnected = keep;
    r.fire('pointerup', { clientX: x, clientY: 20 });
    r.run(100);
    assert.equal(r.left(), 0);
    return real?.clicks ?? 0;
  };
  assert.equal(go(button('메시지 검색', 0)), 1);
  assert.equal(go(button('메시지 검색', 0), { x: 90 }), 0);
  assert.equal(go(button('메시지 검색', 0), { keep: true }), 0);
  assert.equal(go(button('나가기', 0)), 0);
  assert.equal(go(button('메시지 검색', 60)), 0);
  assert.equal(go(button('메시지 검색', 0, { disabled: true })), 0);
  assert.equal(go(null), 0);
  // 단추가 아닌 자리, 오른쪽 단추·Ctrl 클릭(메뉴)은 맡지 않음
  const r = rig();
  assert.equal(pressThrough(down([button('메시지 검색', 0)], 200), () => null, r), false);
  assert.equal(pressThrough(down([button('메시지 검색', 0)], 10, { button: 2 }), () => null, r), false);
  assert.equal(pressThrough(down([button('메시지 검색', 0)], 10, { ctrlKey: true }), () => null, r), false);
  assert.equal(r.listening(), 0);
});

test('화면 연결: 초점 없는 칸에서만, 칸을 바꾸기 전에 눌린 단추를 적어 둠. 글 안의 단추는 맡지 않음', () => {
  const desk = readFileSync(new URL('../src/components/ChatDesk.jsx', import.meta.url), 'utf8');
  assert.match(desk, /const pressed = !focused && pressThrough\(e, [^\n]*\n\s*focusPane\(pid\);\n\s*if \(toInput && !pressed\) \{ e\.preventDefault\(\); caretInto\(index\); \}/);
  const lib = readFileSync(new URL('../src/lib/pressThrough.js', import.meta.url), 'utf8');
  assert.match(lib, /const PREVIEW = '\.chat-preview \.room-header button, \.chat-preview \.preview-strips button, \.chat-preview \.composer-row button:not\(\.send, \[data-acts\]\)';/);
  // 바로 일을 하는 [다듬기]는 미리보기에서 맡지 않음(표지는 미리보기 입력칸에만 있으면 됨)
  const shell = readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8').split('export function ComposerShell')[1];
  assert.match(shell, /<ToolIcon fold data-acts="" label=\{t\('composer\.polish'\)\}/);
});
