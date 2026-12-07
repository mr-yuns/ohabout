import test from 'node:test';
import assert from 'node:assert/strict';
import { findTerminalMatches } from '../src/lib/terminalFind.js';

const cell = (text = '', width = 1) => ({ getChars: () => text, getWidth: () => width });
const wide = text => [cell(text, 2), cell('', 0)];
function buffer(rows, cols) {
  const lines = rows.map(([cells, isWrapped = false]) => {
    const normalized = Array.from({ length: cols }, (_, x) => typeof cells[x] === 'string' ? cell(cells[x]) : cells[x] || cell());
    return { isWrapped, getCell: x => normalized[x], translateToString(trim, start, end) {
      let stop = Math.min(end, cols);
      if (trim) while (stop > start && !normalized[stop - 1].getChars()) stop--;
      return normalized.slice(start, stop).filter(c => c.getWidth()).map(c => c.getChars() || ' ').join('');
    } };
  });
  return { getLine: y => lines[y], length: lines.length, getNullCell: cell };
}
const locate = (rows, width, query, sensitive) => {
  const hits = findTerminalMatches(buffer(rows, width), width, query, sensitive);
  return Array.from({ length: hits.length }, (_, i) => hits.at(i));
};
test('중간의 빈 셀은 공백이고 빈 검색과 마지막 빈 셀은 일치하지 않습니다', () => {
  const rows = [[['X', '', 'Y']]];
  assert.deepEqual(locate(rows, 8, 'x y'), [{ x: 0, y: 0, length: 3 }]);
  for (const q of ['', 'xy', 'Y ']) assert.deepEqual(locate(rows, 8, q), []);
  assert.deepEqual(locate(rows, 8, 'x', true), []);
});
test('자동으로 줄이 넘어간 두 칸 글자 앞의 빈 칸만 건너뛰고 실제 개행은 지킵니다', () => {
  const rows = [[['x', 'b', 'c']], [[...wide('界'), 'z'], true], [['q']]];
  assert.deepEqual(locate(rows, 4, 'c界z'), [{ x: 2, y: 0, length: 5 }]);
  assert.deepEqual(locate(rows, 4, 'zq'), []);
  assert.deepEqual(locate([[['x']], [['a'], true]], 4, 'x   a'), [{ x: 0, y: 0, length: 5 }]);
});
test('결합 문자·이모지·소문자 확장이 있어도 원래 표시 셀을 선택합니다', () => {
  assert.deepEqual(locate([[['İ', 'é', ...wide('🙂'), 'z']]], 8, 'É🙂Z'), [{ x: 1, y: 0, length: 4 }]);
  assert.deepEqual(locate([[['İ', 'x']]], 8, 'i\u0307'), [{ x: 0, y: 0, length: 1 }]);
  assert.deepEqual(locate([[[...wide('ᄒ'), ...wide('ᅡ'), ...wide('ᆫ')]]], 8, '한'), [{ x: 0, y: 0, length: 6 }]);
});
test('2만 건 넘는 결과도 처음·중간·마지막으로 이동합니다', () => {
  const line = [Array.from('a'.repeat(100))], rows = Array.from({ length: 203 }, () => line);
  const hits = findTerminalMatches(buffer(rows, 100), 100, 'a');
  assert.equal(hits.length, 20300);
  assert.deepEqual(hits.at(0), { x: 0, y: 0, length: 1 });
  assert.deepEqual(hits.at(10019), { x: 19, y: 100, length: 1 });
  assert.deepEqual(hits.at(-1), { x: 99, y: 202, length: 1 });
  assert.equal(hits.at(hits.length), undefined);
});

test('설치된 xterm에서 ANSI 색·커서 이동·대체 화면을 읽고 실제 셀 범위에 대응합니다', async () => {
  const { default: xterm } = await import('@xterm/xterm');
  const t = new xterm.Terminal({ cols: 8, rows: 4, scrollback: 10000 });
  const write = data => new Promise(done => t.write(data, done));
  const find = q => findTerminalMatches(t.buffer.active, t.cols, q);
  try {
    await write('abcdefg\x1b[31m한\x1b[0mxy\r\nA\x1b[3CB');
    assert.deepEqual(find('g한x').at(0), { x: 6, y: 0, length: 5 });
    assert.deepEqual(find('A   B').at(0), { x: 0, y: 2, length: 5 });
    await write('\x1b[?1049h\x1b[2J\x1b[H대체');
    assert.equal(find('g한x').length, 0);
    assert.equal(find('대체').at(0).length, 4);
    await write('\x1b[?1049l');
    assert.equal(find('대체').length, 0);
    assert.equal(find('g한x').length, 1);
  } finally { t.dispose(); }
});
