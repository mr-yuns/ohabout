// iOS 입력칸 확대 막기(ui/focusZoom.js)와 홈 숫자 카드가 누를 수 있는 단추인지
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FOCUS_LOCK, guardFocusZoom, isTextField, lockedContent, textFieldOf } from '../src/ui/focusZoom.js';

const BASE = 'width=device-width, initial-scale=1, viewport-fit=cover';

function fakeDoc() {
  const listeners = {};
  let content = BASE;
  const meta = { getAttribute: () => content, setAttribute: (_k, v) => { content = v; } };
  const doc = {
    activeElement: null,
    querySelector: () => meta,
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    removeEventListener: (t, fn) => { listeners[t] = (listeners[t] || []).filter((f) => f !== fn); },
    fire: (t, e) => (listeners[t] || []).forEach((fn) => fn(e)),
    get content() { return content; },
    set content(v) { content = v; },
  };
  return doc;
}
const el = (tagName, extra = {}) => ({ nodeType: 1, tagName, parentElement: null, ...extra });

test('글 입력칸만 고르고 체크·단추·사용 안 함 칸은 빼요', () => {
  assert.equal(isTextField(el('INPUT', { type: 'text' })), true);
  assert.equal(isTextField(el('INPUT', { type: 'search' })), true);
  assert.equal(isTextField(el('TEXTAREA')), true);
  assert.equal(isTextField(el('INPUT', { type: 'checkbox' })), false);
  assert.equal(isTextField(el('INPUT', { type: 'text', disabled: true })), false);
  assert.equal(isTextField(el('DIV', { isContentEditable: true })), true);
  assert.equal(isTextField(el('BUTTON')), false);
  const input = el('INPUT', { type: 'text' });
  const span = el('SPAN', { parentElement: el('LABEL', { control: input }) });
  assert.equal(textFieldOf(span), input);
});

test('viewport 확대 한도는 한 번만 더하고, 이미 묶여 있으면 건드리지 않아요', () => {
  assert.equal(lockedContent(BASE), `${BASE}, ${FOCUS_LOCK}`);
  assert.equal(lockedContent(`${BASE}, maximum-scale=1, user-scalable=no`), null);
  assert.equal(lockedContent(`${BASE}, maximum-scale=1.5`), `${BASE}, maximum-scale=1.5, ${FOCUS_LOCK}`);
});

test('입력칸을 누르면 확대를 묶고, 포커스가 글 입력칸 밖으로 나가면 되돌려요', () => {
  const doc = fakeDoc();
  const off = guardFocusZoom(doc);
  const input = el('TEXTAREA');
  doc.fire('touchstart', { target: input });
  assert.equal(doc.content, `${BASE}, ${FOCUS_LOCK}`);
  doc.fire('focusin', { target: input });
  doc.fire('focusout', { target: input, relatedTarget: el('INPUT', { type: 'text' }) }); // 다음 칸으로: 그대로 묶음
  assert.equal(doc.content, `${BASE}, ${FOCUS_LOCK}`);
  doc.fire('focusout', { target: input, relatedTarget: null });
  assert.equal(doc.content, BASE);
  // 이미 이미지 보기가 묶어 둔 viewport 에는 더하지도 빼지도 않아요
  doc.content = `${BASE}, maximum-scale=1, user-scalable=no`;
  doc.fire('focusin', { target: input });
  doc.fire('focusout', { target: input, relatedTarget: null });
  assert.equal(doc.content, `${BASE}, maximum-scale=1, user-scalable=no`);
  off();
});

test('입력칸 확대 한도 위에 이미지 보기 잠금이 겹쳐도, 어느 쪽이 먼저 풀려도 영구히 잠기지 않아요', () => {
  const VIEWER = ', maximum-scale=1, user-scalable=no';
  // 포커스 빠짐 → 보기 닫힘: 내 조각만 빠지고 보기 조각은 남았다가 보기가 닫히며 풀려요
  let doc = fakeDoc();
  let off = guardFocusZoom(doc);
  const input = el('TEXTAREA');
  doc.activeElement = input;
  doc.fire('focusin', { target: input });
  doc.content += VIEWER; // 이미지 보기가 위에 붙임
  doc.fire('focusout', { target: input, relatedTarget: null });
  assert.equal(doc.content, BASE + VIEWER);
  doc.content = doc.content.replace(VIEWER, ''); // 보기 닫힘(자기 조각만 뺌)
  assert.equal(doc.content, BASE);
  off();
  // 보기가 먼저 닫힘: 내 조각이 남았다가 포커스가 빠지면 풀려요
  doc = fakeDoc();
  off = guardFocusZoom(doc);
  doc.fire('focusin', { target: input });
  doc.content += VIEWER;
  doc.content = doc.content.replace(VIEWER, '');
  assert.equal(doc.content, `${BASE}, ${FOCUS_LOCK}`);
  doc.fire('focusout', { target: input, relatedTarget: null });
  assert.equal(doc.content, BASE);
  off();
  // 다른 곳이 붙인 조각은 보존해요
  doc = fakeDoc();
  off = guardFocusZoom(doc);
  doc.fire('focusin', { target: input });
  doc.content += ', interactive-widget=resizes-content';
  doc.fire('focusout', { target: input, relatedTarget: null });
  assert.equal(doc.content, `${BASE}, interactive-widget=resizes-content`);
  off();
});

test('칸이 DOM 에서 빠져 focusout 이 안 와도, 포커스가 글 입력칸이 아니면 visibilitychange 로 풀어요', () => {
  const doc = fakeDoc();
  const off = guardFocusZoom(doc);
  const input = el('TEXTAREA', { isConnected: true });
  doc.activeElement = input;
  doc.fire('focusin', { target: input });
  doc.fire('visibilitychange', {});
  assert.equal(doc.content, `${BASE}, ${FOCUS_LOCK}`, '포커스가 아직 있으면 그대로');
  doc.activeElement = null; // 칸이 사라져 포커스가 body 로
  doc.fire('visibilitychange', {});
  assert.equal(doc.content, BASE);
  off(); // 타이머도 함께 정리돼 프로세스가 끝나요
});

test('앱 시작에서 iOS 에만 붙이고, 평소 viewport 는 두 손가락 확대를 그대로 받아요', () => {
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /if \(Capacitor\.getPlatform\(\) === 'ios'\) guardFocusZoom\(document\);/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /maximum-scale/);
  // 입력칸 글씨는 16px 아래로도 내려가요(글씨 크기 설정을 따름): 포커스 때 확대는 이 장치가 막아요.
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\[contenteditable\] \{ -webkit-text-size-adjust: 100%; \}/);
});

test('홈 숫자 카드는 누르면 그 대상으로 가는 단추예요', () => {
  const src = readFileSync(new URL('../src/ui/Home.jsx', import.meta.url), 'utf8');
  assert.match(src, /<button type="button" className="home-stat-c"[^>]*onClick=\{\(\) => \{ haptic\('tap'\); openWaiting\(\); \}\}/);
  assert.match(src, /<button type="button" className="home-stat-c"[^>]*onClick=\{\(\) => \{ haptic\('tap'\); c\.go\('homeUnread'\); \}\}/);
  // Mac 홈과 같은 4장(PR-05): 답을 기다리는 작업 → 승인 목록(없으면 에이전트 탭), 나에게 온 질문 → 판정·질문 목록
  assert.match(src, /const openWaiting = \(\) => \(asks\.length \? c\.go\('approvals'\) : onTab\('ai'\)\);/);
  assert.match(src, /if \(decisions\.length && !questions\.length\) return c\.go\('decisions'\);/);
  assert.match(src, /if \(questions\.length && !decisions\.length\) return c\.go\('questions'\);/);
  assert.match(src, /onClick=\{\(\) => \{ haptic\('tap'\); openAsks\(\); \}\}/);
});
