// 도움말 말풍선의 자리(lib/tip.js): 기준 아래, 창 아래로 넘치면 위로, 좌우는 창 안으로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tipPlace, focusOpensTip, firstFocusTarget, NAV_KEYS } from '../src/lib/tip.js';

const view = { width: 560, height: 900 };
const tip = { width: 300, height: 80 };
const at = (left, top, w = 100, h = 20) => ({ left, top, right: left + w, bottom: top + h });

test('기본: 기준 바로 아래(6px), 왼쪽 끝을 맞춤', () => {
  assert.deepEqual(tipPlace(at(40, 100), tip, view), { left: 40, top: 126, above: false });
});

test('오른쪽 끝에 가까우면 창 안으로 들임(오른쪽 여백 8px)', () => {
  assert.deepEqual(tipPlace(at(480, 100), tip, view), { left: 252, top: 126, above: false });
});

test('아래로 넘치면 위로 뒤집음, 위에도 자리가 없으면 아래에서 창 안으로 끌어올림', () => {
  assert.deepEqual(tipPlace(at(40, 850), tip, view), { left: 40, top: 764, above: true });
  assert.deepEqual(tipPlace(at(40, 60), tip, { width: 560, height: 160 }), { left: 40, top: 72, above: false });
});

test('창보다 넓은 말풍선도 왼쪽 여백은 지킴', () => {
  assert.equal(tipPlace(at(10, 100), { width: 600, height: 80 }, view).left, 8);
});

test('말풍선은 키보드로 옮긴 포커스(방금 Tab·화살표)일 때만 열고, 창이 준 포커스로는 열지 않음', () => {
  assert.equal(focusOpensTip({ focusVisible: true, sinceNavKey: 5 }), true); // Tab 으로 ? 에 옴
  assert.equal(focusOpensTip({ focusVisible: true, sinceNavKey: Infinity }), false); // 창이 열리며 준 포커스(키를 누른 적 없음)
  assert.equal(focusOpensTip({ focusVisible: true, sinceNavKey: 800 }), false); // 한참 전의 Tab 뒤 프로그램이 준 포커스
  assert.equal(focusOpensTip({ focusVisible: false, sinceNavKey: 5 }), false); // 마우스로 누름
  assert.ok(NAV_KEYS.has('Tab') && !NAV_KEYS.has('Enter'));
});

test('창의 처음 포커스는 닫기(×)·도움말(?) 아이콘을 건너뛰고 첫 칸으로', () => {
  const el = (...cls) => ({ classList: { contains: (c) => cls.includes(c) } });
  const help = el('help-icon');
  const x = el('icon-btn', 'modal-x');
  const role = el('seg-item');
  assert.equal(firstFocusTarget([x, help, role]), role); // '내 역할과 AI': 역할 옆 ? 가 첫 단추
  assert.equal(firstFocusTarget([help, el('help-icon'), el('input')]).classList.contains('input'), true);
  assert.equal(firstFocusTarget([help, x]), null); // 고를 칸이 없으면 창 자체
  const auto = el('btn');
  assert.equal(firstFocusTarget([help, role], auto), auto); // data-autofocus 가 먼저
  // 모든 창(새 방·방 설정·설정·공간·내 역할과 AI 등)이 쓰는 Modal 의 포커스 가두기가 이 규칙을 쓰고, Tip 은 키보드 포커스만 받음
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(ui, /firstFocusTarget\(\[\.\.\.box\.querySelectorAll\(FOCUSABLE\)\], box\.querySelector\('\[data-autofocus\]'\)\)/);
  assert.match(ui, /onFocus=\{\(e\) => \{ if \(keyboardFocus\(e\.target\)\) show\(\); \}\}/);
  assert.doesNotMatch(ui, /onFocus=\{show\}/);
});
