// xterm의 현재 버퍼를 검색합니다. 결과는 다음 출력·버퍼 전환·크기 변경 전까지 유효합니다.
const STRIDE = 128;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const ascii = /^[\x20-\x7e]*$/;
const fold = (s, sensitive) => sensitive ? s.normalize('NFC') : s.normalize('NFC').toLowerCase().replaceAll('ς', 'σ');

// NFC 조합이나 대소문자 변환으로 길이가 달라진 경우, 검색 위치를 원래 글자의 UTF-16 범위로 되돌립니다.
function originalRange(group, start, end, sensitive) {
  if (!group.original) return [start, end];
  let offset = 0, first = 0;
  for (const { segment, index } of graphemes.segment(group.original)) {
    const next = offset + fold(segment, sensitive).length;
    if (start >= offset && start < next) first = index;
    if (end <= next) return [first, index + segment.length];
    offset = next;
  }
  return [first, group.original.length];
}

function containing(items, value) {
  let low = 0, high = items.length;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (items[mid].start <= value) low = mid;
    else high = mid;
  }
  return items[low];
}

function cellOffset(buffer, cols, pieces, offset, end) {
  const part = containing(pieces, offset);
  const local = offset - part.start;
  const row = part.y * cols;
  if (part.ascii) return row + local + (end ? 1 : 0);
  const line = buffer.getLine(part.y);
  const scratch = buffer.getNullCell();
  let chars = 0;
  for (let x = 0; x < cols; x++) {
    const cell = line?.getCell(x, scratch);
    if (!cell || !cell.getWidth()) continue;
    chars += (cell.getChars() || ' ').length;
    if (chars > local) return row + x + (end ? cell.getWidth() : 0);
  }
  return row + cols;
}

export function findTerminalMatches(buffer, cols, query, caseSensitive = false) {
  const groups = [];
  let total = 0;
  const needle = fold(query, caseSensitive);
  for (let y = 0; needle && cols > 0 && y < buffer.length;) {
    const pieces = [], strings = [];
    let length = 0;
    do {
      const line = buffer.getLine(y), next = buffer.getLine(y + 1);
      // 두 칸 글자가 다음 줄로 밀릴 때 xterm이 남기는 맨 끝 빈 칸은 글자의 일부가 아닙니다.
      const filler = next?.isWrapped && next.getCell(0)?.getWidth() === 2 && line.getCell(cols - 1)?.getChars() === ''
        && line.getCell(cols - 1)?.getWidth() === 1;
      const chunk = line.translateToString(!next?.isWrapped, 0, filler ? cols - 1 : cols);
      if (chunk) {
        pieces.push({ y, start: length, ascii: ascii.test(chunk) });
        strings.push(chunk);
        length += chunk.length;
      }
      y++;
      if (!next?.isWrapped) break;
    } while (y < buffer.length);
    const original = strings.join('');
    const text = fold(original, caseSensitive);
    let at = text.indexOf(needle);
    if (at < 0) continue;
    // 한 글자가 수백만 번 반복돼도 모든 일치를 방문할 수 있게 128번째 위치만 기억합니다.
    const checkpoints = [], start = total;
    while (at >= 0) {
      if ((total - start) % STRIDE === 0) checkpoints.push(at);
      total++;
      at = text.indexOf(needle, at + needle.length);
    }
    const remap = text.length !== original.length || original.normalize('NFC') !== original;
    groups.push({ start, pieces, text, checkpoints, original: remap ? original : null });
  }
  return {
    length: total,
    at(index) {
      const i = index < 0 ? total + index : index;
      if (!Number.isInteger(i) || i < 0 || i >= total) return undefined;
      const group = containing(groups, i), local = i - group.start;
      let from = group.checkpoints[Math.floor(local / STRIDE)];
      for (let n = local % STRIDE; n > 0; n--) from = group.text.indexOf(needle, from + needle.length);
      const [a, b] = originalRange(group, from, from + needle.length, caseSensitive);
      const start = cellOffset(buffer, cols, group.pieces, a, false);
      const end = cellOffset(buffer, cols, group.pieces, b - 1, true);
      return { x: start % cols, y: Math.floor(start / cols), length: end - start };
    },
  };
}
