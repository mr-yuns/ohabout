// core/roomTerms.mjs 의 글을 보는 사람의 언어로 그리기(Task 4.4a): 영어는 한글이 섞이지 않고, 한국어는 t 를 주지 않은 글과 같다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { backTo, goneRoom, infoTitle, openLabel, roomPlace, roomWord, sharedChip, shareLabel, switchTo, thatRoom, thisRoom, unnamed } from '../core/roomTerms.mjs';

const en = createI18n('en').t;
const ko = createI18n('ko').t;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;

test('영어: 채널·다이렉트 메시지·모름의 단추와 제목', () => {
  assert.equal(infoTitle(false, en), 'Channel info');
  assert.equal(infoTitle(true, en), 'Direct message info');
  assert.equal(infoTitle(null, en), 'Info');
  assert.equal(shareLabel(true, en), 'Share to direct message');
  assert.equal(sharedChip(false, en), 'Shared to channel');
  assert.equal(backTo(false, en), 'Back to channel');
  assert.equal(switchTo(true, en), 'Switch to this direct message');
  assert.equal(openLabel(null, en), 'Open');
  assert.equal(goneRoom(false, en), 'Inaccessible channel');
  assert.equal(unnamed(false, en), 'Unnamed channel');
});

test('영어: 문장 속 말은 한국어 조사를 따르지 않는다', () => {
  assert.equal(thisRoom(false, '에서', en), 'this channel');
  assert.equal(thatRoom(true, '의', en), 'that direct message');
  assert.equal(roomWord(null, '을/를', en), 'channel or direct message');
  assert.equal(roomPlace({ kind: 'chat' }, '배포', '이/가', en), 'the "배포" channel'); // 이름은 사용자 글이라 그대로
  assert.equal(roomPlace(true, 'Dana', '이/가', en), 'your direct message with Dana');
  assert.equal(roomPlace(false, '', '', en), 'the channel');
});

test('영어 글에는 한글이 없다', () => {
  for (const x of [true, false, null]) {
    for (const f of [infoTitle, shareLabel, sharedChip, backTo, switchTo, openLabel, goneRoom, unnamed]) assert.ok(!HANGUL.test(f(x, en)), `${f.name} ${x}`);
    for (const f of [thisRoom, thatRoom, roomWord]) assert.ok(!HANGUL.test(f(x, '에서', en)), `${f.name} ${x}`);
    assert.ok(!HANGUL.test(roomPlace(x, '', '의', en)));
  }
});

test('한국어: t 를 주지 않은 글과 한국어 t 로 그린 글이 같다', () => {
  for (const x of [true, false, null]) {
    for (const f of [infoTitle, shareLabel, sharedChip, backTo, switchTo, openLabel, goneRoom, unnamed]) assert.equal(f(x, ko), f(x), `${f.name} ${x}`);
    for (const f of [thisRoom, thatRoom, roomWord]) for (const p of ['', '의', '에서', '으로/로', '을/를']) assert.equal(f(x, p, ko), f(x, p), `${f.name} ${x} ${p}`);
    for (const title of ['', '배포 준비']) assert.equal(roomPlace(x, title, '이/가', ko), roomPlace(x, title, '이/가'));
  }
  assert.equal(infoTitle(true, ko), '다이렉트 메시지 정보');
});
