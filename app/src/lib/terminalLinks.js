// 터미널 글에서 누를 수 있는 곳(⌘클릭): http·https 주소와 파일 경로. 파일이 정말 이 터미널의 폴더 안에 있는지는 메인이 봅니다(electron/main.mjs terminal:files).
// 순수 함수(시험: test/terminalLinks.test.mjs). 줄이 접힌 긴 주소도 한 줄로 이어 봅니다.

import { URL_MAX, particleCuts, trimUrlEnd } from './externalLink.js';

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const PATH_RE = /[^\s"'`<>()[\]{}|,;=]+/g;
const FILES_MAX = 20; // 한 줄에서 확인할 파일 수
const PATH_MAX = 1000;
const ROWS_MAX = 40; // 이어 볼 접힌 줄 수

// 문장 끝의 부호·조사와 짝이 없는 닫는 괄호는 주소가 아니에요(조사는 대화 글의 링크와 같은 규칙)
const trimUrl = (raw) => trimUrlEnd(raw, '.,;:!?\'"…。、', { ')': '(', ']': '[', '}': '{' });

// 파일로 볼 낱말 → { target: "src/a.js:12", length } 또는 null
function fileWord(word) {
  const [, path, line] = /^(.*?)(?::(\d+)(?::\d+)?)?$/.exec(word);
  if (!path || path.length > PATH_MAX || /^[-~]/.test(path) || !(/[^/]\/[^/]|^\/[^/]/.test(path) || /[^.]\.[A-Za-z][A-Za-z0-9]{0,9}$/.test(path))) return null;
  return { target: line ? `${path}:${line}` : path, length: word.length, line };
}

/**
 * 한 줄의 글 → [{ kind: 'url'|'file', target, start, end, alts }] (end 는 그 다음 자리). 파일의 target 은 "src/a.js:12"(줄 번호까지).
 * alts: 조사까지 붙어 읽힌 파일("src/a.js를")에서 조사를 뗀 것들 [{ target, end }], 적게 뗀 것부터. 그대로인 파일이 없을 때 차례로 봐요(realLinks)
 */
export function findLinks(text) {
  const out = [];
  let rest = String(text ?? '');
  for (const m of rest.matchAll(URL_RE)) {
    if (m[0].length > URL_MAX) continue; // 한 줄로 나온 base64 등
    const url = trimUrl(m[0]);
    if (!/^https?:\/\/[^/?#]/i.test(url)) continue;
    out.push({ kind: 'url', target: url, start: m.index, end: m.index + url.length });
  }
  rest = rest.replace(/[a-z][a-z0-9+.-]{0,30}:\/\/\S+/gi, (s) => ' '.repeat(s.length)); // 다른 주소(file:·ssh:)의 뒷부분을 파일로 보지 않게
  let files = 0;
  for (const m of rest.matchAll(PATH_RE)) {
    if (files >= FILES_MAX) break;
    if (m[0].length > PATH_MAX + 20) continue;
    const word = m[0].replace(/[.:!?…。、]+$/, '');
    const cuts = particleCuts(word).map(fileWord).filter(Boolean);
    const hit = fileWord(word) || (cuts.length && { target: word, length: word.length });
    if (!hit) continue;
    let { target } = hit;
    let end = m.index + hit.length;
    const paren = !hit.line && /^\((\d+)(?:,\d+)?\)/.exec(rest.slice(end, end + 30)); // 타입 검사기의 "a.ts(12,5)"
    if (paren) { target += `:${paren[1]}`; end += paren[0].length; }
    out.push({ kind: 'file', target, start: m.index, end, ...(cuts.length && !paren ? { alts: cuts.map((c) => ({ target: c.target, end: m.index + c.length })) } : {}) });
    files += 1;
  }
  return out.sort((a, b) => a.start - b.start);
}

/** xterm 버퍼의 row(0부터)가 든 한 줄(접힌 줄까지) → { text, cells: 글자마다 { x, y }(1부터) }. 전각 글자는 두 칸이라 글자와 칸의 자리가 달라요 */
export function wholeLine(buffer, row) {
  let top = row;
  while (top > 0 && row - top < ROWS_MAX && buffer.getLine(top)?.isWrapped) top -= 1;
  let text = '';
  const cells = [];
  let y = top;
  for (; y < top + ROWS_MAX * 2; y++) {
    const line = buffer.getLine(y);
    if (!line || (y > top && !line.isWrapped)) break;
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x);
      if (!cell || cell.getWidth() === 0) continue;
      // 전각 글자가 줄 끝 한 칸에 못 들어가 다음 줄로 넘어가면 그 빈 칸은 글이 아니에요
      if (!cell.getChars() && x === line.length - 1 && buffer.getLine(y + 1)?.isWrapped && buffer.getLine(y + 1).getCell(0)?.getWidth() === 2) continue;
      const chars = cell.getChars() || ' ';
      for (let i = 0; i < chars.length; i++) cells.push({ x: x + 1, y: y + 1, wide: cell.getWidth() });
      text += chars;
    }
  }
  // 앞이나 뒤가 더 이어지면 그 끝에 걸린 주소는 잘린 것이라 빈칸으로 지워요(잘린 주소나 주소 속의 https:// 가 열리지 않게)
  const blank = (s) => ' '.repeat(s.length);
  const next = buffer.getLine(y);
  if (buffer.getLine(top)?.isWrapped && buffer.getLine(top - 1)?.getCell(buffer.getLine(top).length - 1)?.getChars() !== ' ') text = text.replace(/^[^\s<>"'`]*https?:\/\/[^\s<>"'`]+/i, blank);
  if (next?.isWrapped && next.getCell(0).getChars().trim()) text = text.replace(/https?:\/\/[^\s<>"'`]+$/i, blank);
  return { text, cells };
}

/** 찾은 자리를 xterm 의 범위로(끝 칸 포함) */
export function linkRange(cells, { start, end }) {
  const a = cells[start];
  const b = cells[end - 1];
  return { start: { x: a.x, y: a.y }, end: { x: b.x + b.wide - 1, y: b.y } };
}

/** 확인할 파일 이름들(조사를 뗀 것까지) */
export const filesOf = (links) => [...new Set(links.filter((f) => f.kind === 'file').flatMap((f) => [f.target, ...(f.alts || []).map((a) => a.target)]))];

/** 누를 수 있는 것만: 주소와, 있는 것으로 확인된 파일(has). 그대로인 파일이 없으면 조사를 뗀 이름으로 */
export function realLinks(links, has) {
  return links.flatMap(({ alts = [], ...f }) => {
    if (f.kind === 'url' || has(f.target)) return [f];
    const alt = alts.find((a) => has(a.target));
    return alt ? [{ ...f, ...alt }] : [];
  });
}

/** xterm 버퍼의 그 칸(row 는 0부터, x 는 1부터)에 있는 누를 수 있는 것. 없으면 null */
export function linkAt(buffer, row, x, has = () => false) {
  const { text, cells } = wholeLine(buffer, row);
  const i = cells.findIndex((c) => c.y === row + 1 && x >= c.x && x < c.x + c.wide);
  return i < 0 ? null : realLinks(findLinks(text), has).find((f) => i >= f.start && i < f.end) || null;
}
