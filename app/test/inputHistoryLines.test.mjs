// 내 AI 입력 기록 ↑·↓: 여러 줄(접힌 줄 포함)이면 맨 위·맨 아래 화면 줄에서만 기록을 부름
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caretAtEdge, historyDir } from '../src/lib/inputHistory.js';

const key = (k, mods = {}) => ({ key: k, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, isComposing: false, keyCode: k === 'ArrowUp' ? 38 : 40, ...mods });

test('historyDir: 꾸밈 키·한글 조합·열린 목록이면 기록을 부르지 않음', () => {
  assert.equal(historyDir(key('ArrowUp')), 'older');
  assert.equal(historyDir(key('ArrowDown')), 'newer');
  assert.equal(historyDir(key('ArrowLeft')), null);
  for (const mod of ['shiftKey', 'altKey', 'metaKey', 'ctrlKey', 'isComposing']) assert.equal(historyDir(key('ArrowUp', { [mod]: true })), null, mod);
  assert.equal(historyDir(key('ArrowUp', { keyCode: 229 })), null);
  assert.equal(historyDir(key('ArrowUp'), { menuOpen: true }), null);
});

// 가짜 입력칸: 한 화면 줄에 width 글자씩 접힌다고 보고 줄 위쪽(px)을 셈(줄 높이 20)
const field = (value, start, end = start) => ({ value, selectionStart: start, selectionEnd: end });
const wrapAt = (width) => (el, pos) => {
  let line = 0; let col = 0;
  for (let i = 0; i < pos; i++) {
    if (el.value[i] === '\n') { line++; col = 0; continue; }
    col++;
    if (col === width && i + 1 < el.value.length && el.value[i + 1] !== '\n') { line++; col = 0; }
  }
  return line * 20;
};

test('caretAtEdge: 줄 바꿈 없이 접힌 두 줄이면 아래 줄의 ↑ 는 커서만 옮기고, 맨 위 줄에서만 기록', () => {
  const measure = wrapAt(10);
  const long = 'abcdefghij' + 'klmnopqrst'; // 화면에서 두 줄
  assert.equal(caretAtEdge(field(long, long.length), 'older', measure), false); // 아래 줄: 커서 이동
  assert.equal(caretAtEdge(field(long, 15), 'older', measure), false);
  assert.equal(caretAtEdge(field(long, 3), 'older', measure), true); // 맨 위 줄: 지난 요청
  assert.equal(caretAtEdge(field(long, 3), 'newer', measure), false); // 위 줄의 ↓ 는 아래 줄로
  assert.equal(caretAtEdge(field(long, long.length), 'newer', measure), true);
});

test('caretAtEdge: 줄 바꿈("\\n") 줄, 빈 칸, 글을 고른 중', () => {
  const measure = wrapAt(80);
  assert.equal(caretAtEdge(field('ab\ncd', 4), 'older', measure), false);
  assert.equal(caretAtEdge(field('ab\ncd', 1), 'older', measure), true);
  assert.equal(caretAtEdge(field('ab\ncd', 1), 'newer', measure), false);
  assert.equal(caretAtEdge(field('ab\ncd', 4), 'newer', measure), true);
  assert.equal(caretAtEdge(field('', 0), 'older', measure), true);
  assert.equal(caretAtEdge(field('abc', 0, 2), 'older', measure), false);
});

test('AiChat: 기록 ↑·↓ 는 historyDir·caretAtEdge 를 거치고 열린 목록에서는 쓰지 않음', () => {
  const src = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(src, /menuOpen: slashOpen \|\| mentionOpen \|\| !!histSearch/);
  assert.match(src, /!caretAtEdge\(e\.currentTarget, dir\)/);
  assert.doesNotMatch(src, /onFirstLine\(el\.value/);
});
