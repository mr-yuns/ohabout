// 아래에 단추 칸이 붙은 화면에서 키보드가 올라온 뒤에도 글 칸과 그 설명이 함께 보이는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPlugin } from '@capacitor/core';
import { load, phone, quietRoom } from './support/screen.mjs';

const heard = new Map();
registerPlugin('Keyboard', { web: { addListener: async (name, fn) => { heard.set(name, fn); return { remove: async () => heard.delete(name) }; } } });
const noop = () => {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 숫자는 실제 화면에서 잰 자리(full: 키보드가 없을 때 목록의 아래, left: 키보드와 단추 칸이 올라온 뒤)
for (const [name, size] of [['390×844', { top: 92, full: 737, left: 437, keyboard: 336, field: [617, 661], label: [585, 686] }], ['320×568·큰 글씨', { top: 84, full: 491, left: 237, keyboard: 260, field: [358, 421], label: [317, 483] }]]) {
  test(`새 채널: 키보드가 올라와 단추 칸이 따라 올라와도 링크 칸과 까닭이 함께 보여요(${name})`, async (t) => {
    const { GroupPick } = await load('ui/PeoplePick.jsx');
    const { followKeyboard } = await load('ui/keyboard.js');
    const s = await phone(t);
    const c = { room: quietRoom(), user: { id: 1, name: '나' }, spaces: [{ id: 1, name: '전체', isDefault: true }], space: null, shared: { favoritePeople: [] }, toast: noop, back: noop, go: noop, openRoom: noop, refreshAll: async () => {}, rooms: [] };
    await s.open(GroupPick, { c, start: 'details' });
    await s.press(/기능 개발/); await s.settle();
    let fitted = 0;
    s.doc.documentElement.style.setProperty = (k, v) => { if (k === '--kb-fit') fitted = parseInt(v, 10); };
    s.view.dispatchEvent = noop; s.view.scrollTo = noop; s.doc.addEventListener ||= noop; s.doc.removeEventListener ||= noop;
    const stop = followKeyboard(); await s.settle();
    const list = s.all('.new-chat')[0]; const link = s.all('input').find((x) => s.propsOf(x).type === 'url'); const label = link.closest('label');
    list.scrollTop = 0; list.getBoundingClientRect = () => ({ top: size.top, bottom: fitted ? size.left : size.full });
    const at = (el, [top, bottom]) => { el.getBoundingClientRect = () => ({ top: top - list.scrollTop, bottom: bottom - list.scrollTop, height: bottom - top }); };
    at(link, size.field); at(label, size.label);
    await s.run(() => link.focus());
    await s.run(async () => { heard.get('keyboardWillShow')({ keyboardHeight: size.keyboard }); await wait(350); });
    stop();
    assert.equal(fitted, size.keyboard);
    const seen = list.getBoundingClientRect();
    assert.ok(link.getBoundingClientRect().top >= seen.top, '칸의 위');
    assert.ok(label.getBoundingClientRect().bottom <= seen.bottom, `까닭의 아래 ${label.getBoundingClientRect().bottom} > ${seen.bottom}`);
  });
}

test('글 칸을 보이려고 목록을 옮기는 거리: 보이면 그대로, 다 들어가지 않으면 칸부터, 숨은 칸은 건드리지 않아요', async () => {
  const { fieldShift, showField } = await load('ui/keyboard.js');
  const r = (top, bottom) => ({ top, bottom, height: bottom - top });
  const view = r(100, 300);
  assert.equal(fieldShift(r(150, 190), r(120, 220), view), 0);
  assert.equal(fieldShift(r(290, 330), r(260, 360), view), 68, '아래로 가린 만큼과 8');
  assert.equal(fieldShift(r(40, 80), r(10, 110), view), -98, '위로 가리면 이름부터');
  assert.equal(fieldShift(r(290, 330), r(200, 420), view), 128, '이름까지 다 들어가지 않으면 칸과 설명');
  assert.equal(fieldShift(r(290, 330), r(260, 560), view), 190, '설명도 다 들어가지 않으면 칸 위를 목록 위에');
  assert.equal(fieldShift(r(50, 400), r(20, 420), view), 0, '목록보다 큰 칸은 쓰던 자리 그대로');
  const list = { scrollTop: 50, getBoundingClientRect: () => view };
  showField({ closest: (q) => (q === '.scroll' ? list : null), getBoundingClientRect: () => r(0, 0) });
  assert.equal(list.scrollTop, 50);
});

// 떠 있는 키보드에 알림이 겹쳐 올 때(같은 높이로 두 번, 낮아짐): 아직 옮기지 않은 칸은 잊지 않고 보이게 하고, 이미 옮긴 뒤에는 사람이 굴린 자리를 당기지 않아요.
async function onLink(t, act) {
  const { GroupPick } = await load('ui/PeoplePick.jsx');
  const { followKeyboard } = await load('ui/keyboard.js');
  const s = await phone(t);
  const c = { room: quietRoom(), user: { id: 1, name: '나' }, spaces: [{ id: 1, name: '전체', isDefault: true }], space: null, shared: { favoritePeople: [] }, toast: noop, back: noop, go: noop, openRoom: noop, refreshAll: async () => {}, rooms: [] };
  await s.open(GroupPick, { c, start: 'details' });
  await s.press(/기능 개발/); await s.settle();
  let fitted = 0; const on = {};
  s.doc.documentElement.style.setProperty = (k, v) => { if (k === '--kb-fit') fitted = parseInt(v, 10); };
  s.view.dispatchEvent = noop; s.view.scrollTo = noop; s.doc.addEventListener = (n, f) => { on[n] = f; }; s.doc.removeEventListener = noop;
  const stop = followKeyboard(); await s.settle();
  const list = s.all('.new-chat')[0]; const [title] = s.all('input'); const link = s.all('input').find((x) => s.propsOf(x).type === 'url'); const label = link.closest('label');
  list.scrollTop = 0; list.getBoundingClientRect = () => ({ top: 92, bottom: fitted ? 773 - fitted : 737 });
  const at = (el, top, bottom) => { el.getBoundingClientRect = () => ({ top: top - list.scrollTop, bottom: bottom - list.scrollTop, height: bottom - top }); };
  at(link, 617, 661); at(label, 585, 686); at(title, 130, 174); at(title.closest('label'), 100, 180);
  const show = (px) => heard.get('keyboardWillShow')({ keyboardHeight: px });
  const go = (el) => { el.focus(); on.focusin(); };
  await s.run(() => act({ list, link, title, show, go, on }));
  stop();
  return { list, seen: label.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom };
}
const TWICE = {
  '같은 높이로 20ms 뒤 한 번 더': async (x) => { x.go(x.link); x.show(336); await wait(20); x.show(336); await wait(400); },
  '떠 있는 채 링크 칸으로 옮긴 뒤 같은 높이': async (x) => { x.go(x.title); x.show(336); await wait(400); x.list.scrollTop = 190; x.go(x.link); await wait(15); x.show(336); await wait(400); },
  '떠 있는 채 링크 칸으로 옮긴 뒤 낮아짐': async (x) => { x.go(x.title); x.show(336); await wait(400); x.list.scrollTop = 190; x.go(x.link); await wait(15); x.show(310); await wait(400); },
};
for (const [name, act] of Object.entries(TWICE)) test(`키보드 알림이 겹쳐 와도 링크 칸과 까닭이 보여요: ${name}`, async (t) => assert.ok((await onLink(t, act)).seen));
for (const [name, again] of [['같은 높이', 336], ['낮아짐', 310]]) test(`이미 보인 뒤 사람이 굴린 자리는 알림이 또 와도 그대로예요: ${name}`, async (t) => {
  const { list } = await onLink(t, async (x) => { x.go(x.link); x.show(336); await wait(400); x.list.scrollTop = 900; x.show(again); await wait(400); });
  assert.ok(Math.abs(list.scrollTop - 900) <= 26, `배치가 준 만큼만(${list.scrollTop})`);
});
test('기다리는 사이 손으로 굴리면 그 자리가 먼저예요', async (t) => {
  const { list } = await onLink(t, async (x) => { x.go(x.title); x.show(336); await wait(400); x.go(x.link); x.list.scrollTop = 900; x.on.touchmove?.(); await wait(15); x.show(336); await wait(400); });
  assert.equal(list.scrollTop, 900);
});
// 추천 줄·이모지로 키보드가 높아질 때(336→380): 칸을 보인 뒤 손으로 굴렸으면 그 자리를 지키고, 굴리지 않았거나 다른 칸을 눌렀으면 다시 보여요.
test('칸을 보인 뒤 손으로 굴렸으면 키보드가 높아져도 다시 당기지 않아요', async (t) => {
  const { list } = await onLink(t, async (x) => { x.go(x.link); x.show(336); await wait(400); x.list.scrollTop = 900; x.on.touchmove?.(); x.show(380); await wait(450); });
  assert.ok(Math.abs(list.scrollTop - 900) <= 44, `배치가 준 만큼만(${list.scrollTop})`);
});
test('조금 굴려 칸이 아직 보이면 높아진 키보드 위로 다시 보여요', async (t) => {
  assert.ok((await onLink(t, async (x) => { x.go(x.link); x.show(336); await wait(400); x.list.scrollTop -= 4; x.on.touchmove?.(); x.show(380); await wait(450); })).seen);
});
test('굴리지 않았으면 높아진 키보드 위로 다시 보여요', async (t) => {
  assert.ok((await onLink(t, async (x) => { x.go(x.link); x.show(336); await wait(400); x.show(380); await wait(450); })).seen);
});
test('손으로 굴린 뒤 다른 칸을 누르면 그 칸은 다시 보여요', async (t) => {
  assert.ok((await onLink(t, async (x) => { x.go(x.title); x.show(336); await wait(400); x.on.touchmove?.(); x.go(x.link); x.show(380); await wait(450); })).seen);
});

test('보이는 자리보다 긴 메모는 칸의 가운데가 아니라 커서가 있는 줄을 키보드 위로 보여요', async () => {
  const { showCaret } = await load('ui/keyboard.js');
  const list = { scrollTop: 0, getBoundingClientRect: () => ({ top: 92, bottom: 470 }) };
  const memo = (top, bottom, tagName = 'TEXTAREA') => ({ tagName, closest: (q) => (q === '.scroll' ? list : null), getBoundingClientRect: () => ({ top, bottom }) });
  const at = (top) => () => ({ top, bottom: top + 26 });
  assert.equal(showCaret(memo(120, 1700), 468, at(172)), true);
  assert.equal(list.scrollTop, 0, '이미 보이는 줄은 그대로');
  showCaret(memo(120, 1700), 468, at(600));
  assert.equal(list.scrollTop, 166, '가린 줄은 키보드 위로');
  list.scrollTop = 500;
  showCaret(memo(-380, 1200), 468, at(40));
  assert.equal(list.scrollTop, 440, '머리 뒤의 줄은 아래로');
  assert.equal(showCaret(memo(300, 600), 468, at(580)), false, '다 들어가는 칸은 예전처럼');
  assert.equal(showCaret(memo(120, 1700, 'INPUT'), 468, at(600)), false);
});
