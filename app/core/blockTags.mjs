// AI 답의 <ohabout-이름 …> 표지를 앞에서부터 한 번만 훑어요. 남의 파일·글(1MB 까지)에도 돌아서, 긴 공백이나 닫지 않은 표지가
// 많아도 걸리는 시간이 길이만큼만 늘어야 해요(앞 공백 [ \t]* 와 닫는 표지까지의 게으른 찾기를 한 식에 쓰면 제곱으로 늘어요).
// 순수 모듈입니다. 시험: test/blockTags.test.mjs
const HEAD = '<\\s*';
const LEAD = `(?:(?<![ \\t])[ \\t]+)?${HEAD}`; // 표지와 그 앞 공백. 공백의 가운데에서는 다시 찾지 않아요

/** 글의 줄 끝 공백을 빼요 */
export const trimLineEnds = (text) => text.replace(/(?<![ \t])[ \t]+\n/g, '\n');

/**
 * <ohabout-이름 …>글</ohabout-이름> 블록을 each 가 돌려준 글로 바꿔요(짝이 없는 표지는 그대로 둠).
 * @param {(attrs: string, body: string) => string} each
 * @param {{ bare?: boolean, once?: boolean, lead?: boolean, line?: boolean }} [o] bare: 글 없이 닫힌 표지(<ohabout-이름 …/>)도 블록이에요 · once: 처음 하나만
 *   · lead: 블록 앞의 공백도 함께(false 면 남김) · line: 블록 뒤의 공백과 줄 바꿈 하나도 함께
 */
export function replaceBlocks(text, name, each, { bare = false, once = false, lead = true, line = false } = {}) {
  if (!new RegExp(`ohabout-${name}`, 'i').test(text)) return text;
  const open = new RegExp(`${lead ? LEAD : HEAD}ohabout-${name}\\b`, 'gi');
  const closes = [...text.matchAll(new RegExp(`<\\s*/\\s*ohabout-${name}\\s*>`, 'gi'))];
  let out = '', done = 0, end = -1, slash = -1, next = 0;
  for (let m; (m = open.exec(text));) {
    const from = open.lastIndex;
    if (end < from) { // 여는 표지의 끝. 끝이 같은 여는 표지가 많아도 한 번만 찾아요
      end = text.indexOf('>', from);
      if (end < 0) break;
      const head = bare ? text.slice(from, end).trimEnd() : '';
      slash = head.endsWith('/') ? from + head.length - 1 : -1;
    }
    let stop, body;
    if (slash >= 0) stop = end + 1;
    else {
      while (next < closes.length && closes[next].index <= end) next++;
      if (next === closes.length) { if (bare) continue; break; }
      body = text.slice(end + 1, closes[next].index);
      stop = closes[next].index + closes[next][0].length;
    }
    if (line) { while (text[stop] === ' ' || text[stop] === '\t') stop++; if (text[stop] === '\n') stop++; }
    out += text.slice(done, m.index) + each(text.slice(from, slash >= 0 ? slash : end), body);
    done = open.lastIndex = stop;
    if (once) break;
  }
  return out + text.slice(done);
}

/** 어느 이름이든 <ohabout-…> 표지 하나하나와, 짝이 맞지 않는 닫는 표지·끝까지 닫지 않은 표지를 빼요 */
export function cutTags(text, each = () => {}) {
  const open = new RegExp(`${LEAD}ohabout-([a-z-]+)\\b`, 'gi');
  let out = '', done = 0;
  for (let m; (m = open.exec(text));) {
    const end = text.indexOf('>', open.lastIndex);
    if (end < 0) break;
    each(text.slice(m.index, end + 1), m[1].toLowerCase());
    out += text.slice(done, m.index);
    done = open.lastIndex = end + 1;
  }
  out = (out + text.slice(done)).replace(new RegExp(`${LEAD}/\\s*ohabout-[a-z-]+\\s*>`, 'gi'), '');
  open.lastIndex = out.lastIndexOf('>') + 1;
  const left = open.exec(out);
  return left ? out.slice(0, left.index) : out;
}

/** 여는 표지든 닫는 표지든 <ohabout-…> 하나하나를 빼요. 끝까지 닫지 않은 표지는 남아요. lead: 표지 앞의 공백도 함께 */
export function dropTags(text, { lead = true } = {}) {
  const open = new RegExp(`${lead ? LEAD : HEAD}(?:/\\s*)?ohabout-[a-z-]`, 'gi');
  let out = '', done = 0;
  for (let m; (m = open.exec(text));) {
    const end = text.indexOf('>', open.lastIndex);
    if (end < 0) break;
    out += text.slice(done, m.index);
    done = open.lastIndex = end + 1;
  }
  return out + text.slice(done);
}

/** <ohabout-이름 …> 표지가 있는지 */
export function hasTag(text, name) {
  const m = new RegExp(`${HEAD}ohabout-${name}\\b`, 'i').exec(text);
  return !!m && text.includes('>', m.index + m[0].length);
}

/** 속성 없는 <ohabout-이름>글</ohabout-이름> 가운데 처음 것의 글(없으면 null) */
export function firstBlock(text, name) {
  const open = new RegExp(`${HEAD}ohabout-${name}\\s*>`, 'i').exec(text);
  if (!open) return null;
  const from = open.index + open[0].length;
  const close = new RegExp(`${HEAD}/\\s*ohabout-${name}\\s*>`, 'gi');
  close.lastIndex = from;
  const end = close.exec(text);
  return end && text.slice(from, end.index);
}

/**
 * 여는 식(g)부터 가장 가까운 닫는 식(g)까지를 each 가 돌려준 글로 바꿔요. 여는[\s\S]*?닫는 한 식과 같고, 닫지 않은 표지가 이어져도 한 번만 훑어요.
 * @param {(body: string, whole: string) => string} each
 */
export function replaceSpans(text, open, close, each = () => '') {
  let out = '', done = 0;
  open.lastIndex = 0;
  for (let m; (m = open.exec(text));) {
    const from = close.lastIndex = m.index + m[0].length;
    const c = close.exec(text);
    if (!c) break;
    const end = c.index + c[0].length;
    out += text.slice(done, m.index) + each(text.slice(from, c.index), text.slice(m.index, end));
    done = open.lastIndex = end;
  }
  return out + text.slice(done);
}

/** <이름>글</이름> 가운데 처음 것의 글(앞뒤 공백은 빼요. 없으면 null) */
export function innerText(text, tag) {
  const from = text.search(new RegExp(`<${tag}>`, 'i')) + tag.length + 2;
  const size = from < tag.length + 2 ? -1 : text.slice(from).search(new RegExp(`</${tag}>`, 'i'));
  return size < 0 ? null : text.slice(from, from + size).trim();
}
