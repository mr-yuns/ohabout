// 화면이 스스로 옮기는 초점(ui/softFocus.js): 손가락으로 쓰면 파란 테두리 없이, 붙인 키보드로 다니면 보이게.
import test from 'node:test';
import assert from 'node:assert/strict';
import { focusOptions } from '../src/ui/softFocus.js';

test('단추는 테두리 없이, 키보드로 다니는 중이거나 글 칸이면 원래대로', () => {
  const button = { nodeType: 1, tagName: 'BUTTON' };
  assert.deepEqual(focusOptions(button), { preventScroll: true, focusVisible: false });
  assert.deepEqual(focusOptions(button, true), { preventScroll: true });
  assert.deepEqual(focusOptions({ nodeType: 1, tagName: 'TEXTAREA' }), { preventScroll: true });
});
