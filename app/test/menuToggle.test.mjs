import assert from 'node:assert/strict';
import test from 'node:test';
import { listenForMenuDismissal } from '../src/lib/menuNav.js';

test('메뉴 안은 열린 채 두고 트리거 아이콘을 다시 누르면 click 하나로 닫습니다', () => {
  const root = new EventTarget(), button = new EventTarget();
  button.matches = () => true;
  button.closest = () => button;
  button.contains = target => target === button || target === icon;
  const icon = { closest: () => button };
  const option = {};
  const menu = { contains: target => target === option };
  let count = 0;
  const cleanup = listenForMenuDismissal(menu, button, () => count++, root);
  const down = target => {
    const event = new Event('mousedown');
    Object.defineProperty(event, 'target', { value: target });
    root.dispatchEvent(event);
  };
  down(button); down(icon); down(option);
  assert.equal(count, 0);
  const click = new Event('click', { cancelable: true });
  Object.defineProperties(click, { target: { value: icon }, button: { value: 0 } });
  button.dispatchEvent(click);
  assert.ok(click.defaultPrevented);
  assert.equal(count, 1);
  down({});
  assert.equal(count, 2);
  cleanup();
  down({}); button.dispatchEvent(click);
  assert.equal(count, 2);
});

test('좌표로 연 메뉴는 다른 곳을 눌러 닫을 수 있습니다', () => {
  const root = new EventTarget();
  let closed = false;
  const dispose = listenForMenuDismissal({ contains: () => false }, { getBoundingClientRect() {} }, () => { closed = true; }, root);
  root.dispatchEvent(new Event('mousedown'));
  assert.ok(closed);
  dispose();
});

test('keep 선택자 안(접속자 목록 실패의 앱 맨 위 안내 띠 ↻)을 누르면 메뉴를 닫지 않고, 그 밖은 닫습니다', () => {
  const root = new EventTarget();
  let closed = 0;
  const dispose = listenForMenuDismissal({ contains: () => false }, null, () => { closed += 1; }, root, '.app-notice');
  const down = (target) => {
    const event = new Event('mousedown');
    Object.defineProperty(event, 'target', { value: target });
    root.dispatchEvent(event);
  };
  down({ closest: (sel) => (sel === '.app-notice' ? {} : null) });
  assert.equal(closed, 0);
  down({ closest: () => null });
  assert.equal(closed, 1);
  dispose();
});
