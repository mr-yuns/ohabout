// 말풍선 글을 나누는 규칙(markdown.jsx 가 그릴 때, mentions.js 가 부르기를 찾을 때 같이 씀): 멘션으로 읽는 글과 코드·주소·링크를 같은 눈으로 봐요.
// 맨 경로: 앞이 글자·경로 기호가 아니고(주소·이메일 안이 아님), 끝은 글자(문장 끝의 마침표는 빼고), 줄 번호가 붙을 수 있음
const PATH_CHAR = String.raw`[\p{L}\p{N}_.@+-]`;
const LINE_TAIL = String.raw`(?::\d+(?::\d+|-\d+)?|#L\d+(?:-L?\d+)?)?`;
const RELATIVE = String.raw`(?:${PATH_CHAR}+\/)+${PATH_CHAR}*\.[A-Za-z0-9]{1,8}`;
const BARE_PATH = String.raw`(?<![\p{L}\p{N}_@.:~/\\\]\)=-])(?:\/(?:${PATH_CHAR}+\/)+${PATH_CHAR}*[\p{L}\p{N}_@+-]|(?<!\+)${RELATIVE})${LINE_TAIL}`;

// 글 속 조각: 백슬래시 탈출(\*) · `코드` · ![그림](주소) · **굵게** · ~~취소~~ · [글](주소) · <주소> · 맨 주소 · www.주소 · *기울임* · _기울임_ · <br> ·
// 짧은 HTML 꾸밈(<kbd>·<sub>·<sup>·<u>·<b>·<strong>·<i>·<em>·<code>·<mark>·<small>, 안쪽에 태그 없는 한 줄만) · HTML 문자(&nbsp; &amp; &#39; 등) · 맨 파일 경로
// HTML 은 요소로 다시 만들 뿐 그대로 넣지 않아요(속성·다른 태그는 글자로 보임).
// 링크 주소 안의 괄호는 짝이 맞으면 주소에 넣습니다([글](https://…/a_(b))).
const LINK_TARGET = String.raw`\((?:[^\s()]|\([^\s()]*\))+(?:\s+"[^"\n]*")?\)`; // <…> 로 감싼 주소는 linkEnd 가 봐요
const INLINE = new RegExp([
  String.raw`\\[\\` + '`' + String.raw`*_{}\[\]()#+\-.!|~<>]`,
  '`[^`]+`',
  String.raw`!\[`, // 그림이 열리는 자리(닫히는지는 linkEnd 가 봐요)
  String.raw`\*\*[^*]+\*\*`,
  '~~[^~]+~~',
  String.raw`\[`, // 링크가 열리는 자리
  String.raw`<https?:\/\/[^\s<>]+>`,
  String.raw`https?:\/\/[^\s]+`,
  String.raw`(?<![\p{L}\p{N}_@./-])www\.[\w-]+(?:\.[\w-]+)+[^\s<]*`,
  String.raw`(?<![\w*])\*[^*\s][^*]*\*(?![\w*])`,
  String.raw`(?<![\p{L}\p{N}_])_[^_\s][^_\n]*_(?![\p{L}\p{N}_])`,
  String.raw`<br\s*\/?>`,
  String.raw`<(kbd|sub|sup|u|b|strong|i|em|code|mark|small)>[^<\n]*<\/\1>`,
  String.raw`&(?:nbsp|amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});`,
  BARE_PATH,
  String.raw`(?<=\+)(?=${PATH_CHAR})`, // + 뒤에서 상대 경로가 시작할 수 있는 자리(pathEnd 가 봐요)
].join('|'), 'gu');

// from 뒤의 첫 글자 자리(없으면 -1). from 이 뒤로만 가는 동안 같은 자리를 다시 읽지 않아요.
const finder = (text, ch) => { let at = -2; return (from) => (at === -1 || at >= from ? at : (at = text.indexOf(ch, from))); };
// 링크·그림이 끝나는 자리를 찾는 함수. 닫는 ] 와 > 를 기억해서, 닫지 않은 [ 가 가득한 글에서도 한 번만 훑어요(남이 보낸 글로 앱이 멈추지 않게).
function linkEnd(text) {
  const target = new RegExp(LINK_TARGET, 'yu');
  const label = finder(text, ']'), line = finder(text, '\n'), angle = finder(text, '>'), angleLine = finder(text, '\n');
  const inLine = (nl, at) => nl < 0 || nl > at;
  return (from, image) => { // from: 여는 [ 바로 뒤
    const close = label(from);
    if (close < 0 || !inLine(line(from), close) || text[close + 1] !== '(' || (!image && close === from)) return -1;
    if (text[close + 2] === '<') {
      const end = angle(close + 3);
      if (end > close + 3 && text[end + 1] === ')' && inLine(angleLine(close + 3), end)) return end + 2;
    }
    target.lastIndex = close + 1;
    return target.test(text) ? target.lastIndex : -1;
  };
}

// + 뒤에서 시작하는 상대 경로의 끝. 앞에서 못 찾은 이어진 글자 안에서는 다시 찾지 않아요("a+a+a…"의 + 마다 끝까지 읽지 않게).
function pathEnd(text) {
  const path = new RegExp(RELATIVE + LINE_TAIL, 'yu'), run = new RegExp(`${PATH_CHAR}+(?:/${PATH_CHAR}+)*`, 'yu');
  let none = 0;
  return (from) => {
    if (from < none) return -1;
    path.lastIndex = run.lastIndex = from;
    if (path.test(text)) return path.lastIndex;
    run.test(text);
    none = run.lastIndex;
    return -1;
  };
}

// 링크 대상에서 <…> 와 뒤의 제목("…")을 뗍니다.
export const linkTarget = (raw) => String(raw || '').trim().replace(/(?<!\s)\s+"[^"]*"$/, '').replace(/^<|>$/g, '');

/** 글 속 꾸밈 조각들을 앞에서부터: { 0: 조각, index: 자리, end: 끝 }. 받은 쪽이 end 를 뒤로 옮기면 거기서 이어 찾아요 */
export function* inlineMarks(text) {
  const re = new RegExp(INLINE.source, 'gu');
  let link = null, path = null;
  for (let m; (m = re.exec(text));) {
    const open = m[0];
    const end = !open ? (path ||= pathEnd(text))(m.index) : open === '[' || open === '![' ? (link ||= linkEnd(text))(re.lastIndex, open === '![') : re.lastIndex;
    if (end < 0) { re.lastIndex = m.index + (text.codePointAt(m.index) > 0xffff ? 2 : 1); continue; } // 두 자리 글자의 가운데로 가면 제자리를 돌아요
    const mark = { 0: text.slice(m.index, end), index: m.index, end };
    yield mark;
    re.lastIndex = mark.end;
  }
}

// 한 줄에서 멘션을 찾는 조각 [시작, 끝]. markdown.jsx 의 inline() 이 withMentions 를 부르는 자리와 같아요(시험: test/mentionAll.test.mjs 가 실제로 그려 견줌).
function linePieces(text, at, out) {
  let last = 0;
  for (const m of inlineMarks(text)) {
    const t = m[0];
    const from = m.index;
    if (from > last) out.push([at + last, at + from]);
    last = from + t.length;
    const mark = /^(?:\*\*|~~)/.test(t) ? 2 : /^[*_]/.test(t) ? 1 : 0;
    if (mark) linePieces(t.slice(mark, -mark), at + from + mark, out);
    else if (!/^(?:[\\\x60&]|!\[|\[|<br|<https?:|https?:\/\/|www\.)/i.test(t)) out.push([at + from, at + last]); // 꾸밈 태그·맨 경로는 글자 그대로
  }
  if (last < text.length) out.push([at + last, at + text.length]);
}

/** 글에서 멘션을 찾는 조각들 [시작, 끝]: 코드 블록·코드 글자·주소·링크·그림은 빼요. */
export function mentionPieces(text) {
  const out = [];
  let at = 0;
  let code = false;
  for (const line of String(text || '').split('\n')) {
    if (line.trim().startsWith('\x60\x60\x60')) code = !code;
    else if (!code && line.includes('@')) linePieces(line, at, out);
    at += line.length + 1;
  }
  return out;
}
