import assert from 'node:assert/strict';
import test from 'node:test';
import { chatFontPercent, chatFontSize, chatFontShortcut, nextChatFont } from '../electron/chatFont.mjs';

test('기본 글자 크기와 단계 조절, 저장값, 상하한, 기본값 복원', () => {
  for (const value of [undefined, null, '', 'bad', NaN, 30, -2]) assert.equal(chatFontSize(value), 14);
  assert.equal(chatFontSize('18'), 18);
  assert.equal(nextChatFont(14, 'chatFontDown'), 13);
  assert.equal(nextChatFont(13, 'chatFontUp'), 14);
  assert.equal(nextChatFont(10, 'chatFontDown'), 10);
  assert.equal(nextChatFont(28, 'chatFontUp'), 28);
  assert.equal(nextChatFont(28, 'chatFontReset'), 14);
});

test('글자 크기 단축키는 +/-와 숫자패드를 지원하고 입력 중인 글자나 다른 조합을 가로채지 않습니다', () => {
  const key = (key, extra = {}) => ({type:'keyDown', key, meta:true, ...extra});
  for (const [input, action] of [[key('-'),'chatFontDown'],[key('='),'chatFontUp'],[key('+',{shift:true}),'chatFontUp'],[key('Add',{code:'NumpadAdd'}),'chatFontUp'],[key('Subtract',{code:'NumpadSubtract'}),'chatFontDown'],[key('0'),'chatFontReset']]) {
    assert.equal(chatFontShortcut(input,'darwin'), action);
  }
  for (const input of [key('-',{meta:false}),key('0',{shift:true}),key('-',{control:true}), key('+',{alt:true}),key('-',{isComposing:true}),key('-',{type:'keyUp'}),key('_',{shift:true})]) {
    assert.equal(chatFontShortcut(input,'darwin'), null);
  }
  assert.equal(chatFontShortcut(key('-',{meta:false,control:true}),'win32'),'chatFontDown');
});

test('대화 배율은 실제 적용된 크기를 기본 14px 기준의 정수 퍼센트로 표시합니다', () => {
  for (const [size, percent] of [[10, 71], [13, 93], [14, 100], [15, 107], [16, 114], [21, 150], [28, 200]]) {
    assert.equal(chatFontPercent(size), percent);
  }
});
