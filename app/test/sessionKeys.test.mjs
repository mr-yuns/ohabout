import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionKey } from '../src/lib/sessionKeys.js';

test('한국어 입력기에서도 물리 키로 탭·분할을 선택하고 단독 터미널 제어 키는 전달', () => {
  const match = (code, mods = {}, key = '') => sessionKey({ code, key, metaKey:true, ...mods });
  for (const [code, op] of [['KeyP','switch'],['KeyT','new'], ['KeyW','close'], ['KeyD','columns'], ['Digit1','tab1'], ['Digit9','tab9']]) assert.equal(match(code,{},'ㅈ'), op);
  assert.equal(match('KeyD',{shiftKey:true}), 'rows');
  assert.equal(match('KeyT',{shiftKey:true}), 'reopen');
  assert.equal(match('Enter',{shiftKey:true}), 'zoom');
  assert.equal(match('BracketLeft',{shiftKey:true}), 'previous');
  assert.equal(match('BracketRight',{shiftKey:true}), 'next');
  for (const [code, op] of [['ArrowLeft','left'],['ArrowRight','right'],['ArrowUp','up'],['ArrowDown','down'],['Enter','unsplit'],['KeyT','shell'],['KeyY','next-request'],['KeyU','next-unread']]) assert.equal(match(code,{altKey:true}),op);
  assert.equal(match('Tab',{ctrlKey:true,metaKey:false}), 'next');
  assert.equal(match('Tab',{ctrlKey:true,metaKey:false,shiftKey:true}), 'previous');
  assert.equal(match('Slash',{altKey:true,shiftKey:true}), 'help');
  for (const [code, op] of [['ArrowLeft','swap-left'],['ArrowRight','swap-right'],['ArrowUp','swap-up'],['ArrowDown','swap-down']]) {
    assert.equal(match(code, { altKey:true, shiftKey:true }), op);
  }
  assert.equal(match('BracketLeft', { altKey:true, shiftKey:true }), 'move-prev');
  assert.equal(match('BracketRight', { altKey:true, shiftKey:true }), 'move-next');
  for (const [code, op] of [['BracketLeft','shrink'], ['BracketRight','grow'], ['Digit0','equalize']]) {
    assert.equal(match(code, { altKey:true }), op);
    assert.equal(match(code, { altKey:true, metaKey:false }), null);
  }
  for (const code of ['KeyP','KeyT','KeyW','KeyD','KeyC','ArrowLeft','Tab']) assert.equal(match(code,{metaKey:false}), null);
  assert.equal(match('KeyW',{ctrlKey:true,metaKey:false}),null);
  assert.equal(match('KeyW',{isComposing:true}),null);
  assert.equal(match('KeyW',{keyCode:229}),null);
  assert.equal(match('Digit0'),null);
});
