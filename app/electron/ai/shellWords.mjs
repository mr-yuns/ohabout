// 셸 글을 명령마다 낱말로 나눠요(순수 함수). 되돌릴 수 없는 명령이 명령 자리에 왔는지 볼 때 써요(modeSwitch.mjs forcedRemove).
// 규칙은 하나예요: 확실히 나눌 수 있을 때만 나누고, 조금이라도 헷갈리면 null(부른 쪽이 물음). bash 와 zsh 가 다르게 읽는 모양도 헷갈리는 것이에요.
// 따옴표 안의 글·주석·입력으로 넘기는 글(<<)은 명령이 아니고, $( )·` `·<( ) 안은 따로 도는 명령이에요. 변수는 풀지 않아요.

/** 뒤에 명령이 이어지는 말과 변수 넣기 */
export const LEADS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{', 'time', 'coproc', 'noglob', 'nocorrect']);
export const ASSIGN = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/;
const leads = (word) => LEADS.has(word) || ASSIGN.test(word);

const UNSURE = Symbol('unsure');
const unsure = () => { throw UNSURE; };
const DEEP = 40;
const REDIRECT = /<<<|<<-?|<>|<&|>>|>&|>\||&>>|&>|[<>]/y;
const HEREDOC_END = /(?:[\w.,:@%+=/-]|\\[^\n]|'[^'\n]*'|"[^"\\$`\n]*")+(?=[\s<>|&;)]|$)/y;
const at = (re, text, i) => { re.lastIndex = i; return re.exec(text)?.[0] || ''; };

/** i 자리에서 시작하는 $( )·$(( ))·${ }·` `·<( )·>( ) 안의 명령을 out 에 더하고 끝 자리를 돌려줘요. 아니면 0 */
function nested(text, i, out, deep, quoted = false) {
  const c = text[i], n = text[i + 1];
  if (c === '`') {
    const stop = text.indexOf('`', i + 1), inner = text.slice(i + 1, stop);
    if (stop < 0 || inner.includes('\\')) unsure();
    read(inner, 0, '', out, deep + 1);
    return stop;
  }
  if (n === '(' && (c === '$' || (!quoted && (c === '<' || c === '>')))) return (c === '$' && text[i + 2] === '(' && sums(text, i + 3, out, deep)) || read(text, i + 2, ')', out, deep + 1);
  if (c === '$' && n === '{') return param(text, i + 2, out, deep, quoted);
  if (c === '$' && n === '[' && !quoted) unsure(); // 옛 산술
  return 0;
}

/** 산술 (( )) 의 끝 자리. 산술이 아니면(괄호 둘을 겹친 것) 0. many: for ((…;…;…)) */
function sums(text, from, out, deep, many = false) {
  let depth = 0, said = '';
  for (let i = from; i < text.length; i += 1) {
    const c = text[i], stop = c === '$' || c === '`' ? nested(text, i, out, deep) : 0;
    if (stop) { said += '1'; i = stop; continue; }
    if (c === '(') depth += 1;
    else if (c === ')' && (depth -= 1) < 0) {
      if (text[i + 1] !== ')') return 0;
      if (/[\w)\]]\s+[\w$]/.test(said)) unsure(); // 식이 아니라 명령처럼 생김
      return i + 1;
    }
    if (/['"\\{}]/.test(c) || (c === ';' && !many)) return unsure();
    said += c;
  }
  return unsure();
}

/** ${ } 의 끝 자리 */
function param(text, from, out, deep, quoted) {
  if (/[\s|]/.test(text[from] ?? '')) unsure(); // ${ 명령; }
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (c === '}') return i;
    if (c === '\\') i += 1;
    else if (c === '"') i = string(text, i + 1, '"', out, deep).stop;
    else if (c === "'") { if (quoted) unsure(); i = text.indexOf("'", i + 1); if (i < 0) unsure(); }
    else i = nested(text, i, out, deep, quoted) || i;
  }
  return unsure();
}

/** 큰따옴표 안(close '"')이나 넘기는 글(close '')을 읽어요 → { stop: 끝 자리, said } */
function string(text, from, close, out, deep) {
  let said = '';
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (c === close) return { stop: i, said };
    if (c === '\\') { i += 1; if (text[i] !== '\n') said += (/["$`\\]/.test(text[i] ?? '') ? '' : c) + (text[i] ?? ''); continue; }
    const stop = nested(text, i, out, deep, true);
    said += stop ? '$()' : c;
    if (stop) i = stop;
  }
  if (close) unsure();
  return { stop: text.length, said };
}

/** 줄바꿈(i) 뒤에 이어지는 넘기는 글을 건너뛰고 끝말 줄의 끝 자리를 돌려줘요 */
function skipDoc(text, i, { mark, tabs, plain }, out, deep) {
  for (let from = i + 1; from < text.length;) {
    const next = text.indexOf('\n', from), stop = next < 0 ? text.length : next, line = text.slice(from, stop);
    if ((tabs ? line.replace(/^\t+/, '') : line) === mark) {
      if (plain) string(text.slice(i + 1, from), 0, '', out, deep + 1); // 따옴표 없는 끝말: 셸이 $( ) 를 실행함
      return stop;
    }
    if (plain && /(?<!\\)(?:\\\\)*\\$/.test(line)) unsure(); // 다음 줄과 이어져 끝말인지 모름
    from = stop + 1;
  }
  return unsure(); // 끝말을 찾지 못함
}

/** from 부터 close(')' 또는 글의 끝)까지의 명령을 out 에 더하고 끝 자리를 돌려줘요 */
function read(text, from, close, out, deep) {
  if (deep > DEEP) unsure();
  const open = []; // 닫히지 않은 '(' 와 'case'
  let docs = []; // 다음 줄부터 이어질 << 의 끝말
  let words = [], word = null, bare = true, skip = false; // bare: 따옴표가 없는 낱말, skip: > 다음의 파일 이름
  const add = (s) => { word = (word ?? '') + s; };
  const head = () => words.find((w) => !leads(w));
  const cut = () => {
    end();
    if (skip) unsure();
    const cmd = head(), test = words.indexOf(']]');
    if (test >= 0 && test < words.length - 1) unsure(); // zsh: [[ ]] 뒤에 바로 온 명령
    if (cmd === 'case') open.push('case');
    if (cmd === 'esac' && open.pop() !== 'case') unsure();
    if (words.length) out.push(words);
    words = [];
  };
  function end() {
    if (word === null) return;
    const w = word, raw = bare, first = words.every(leads);
    word = null; bare = true;
    if (skip) { skip = false; return; }
    words.push(w);
    // 풀어 봐야 무엇인지 아는 명령 이름, 뒤에 다른 명령이 오는 말
    if (first && !leads(w) && (/^[-=]|\$/.test(w) || w === 'repeat' || (!/^\[\[?$/.test(w) && /[{*?[]/.test(w)))) unsure();
    if (raw && w === '{' && !first) { if (head() !== 'function') unsure(); cut(); } // function 이름 { 명령
  }
  /** 건너뛸 글(i~stop)에 줄바꿈이 있으면 << 의 글이 어디부터인지 헷갈림 */
  const over = (i, stop) => { if (docs.length && text.slice(i, stop + 1).includes('\n')) unsure(); return stop; };
  for (let i = from; i < text.length; i += 1) {
    const c = text[i], n = text[i + 1], stop = nested(text, i, out, deep);
    if (stop) { add('$()'); i = over(i, stop); }
    else if (c === '\\') { i = over(i, i + 1); if (n !== '\n') { add(n ?? c); bare = false; } }
    else if (c === "'" || (c === '$' && n === "'")) {
      let j = i + (c === '$' ? 2 : 1);
      add(''); bare = false;
      for (; j < text.length && text[j] !== "'"; j += 1) { if (c === '$' && text[j] === '\\') j += 1; add(text[j] ?? ''); }
      if (j >= text.length) unsure();
      i = over(i, j);
    } else if (c === '"' || (c === '$' && n === '"')) {
      const inner = string(text, i + (c === '$' ? 2 : 1), '"', out, deep);
      add(inner.said); bare = false;
      i = over(i, inner.stop);
    } else if (c === '#' && word === null) { if (skip) unsure(); while (i + 1 < text.length && text[i + 1] !== '\n') i += 1; }
    else if (c === '<' || c === '>' || (c === '&' && n === '>')) {
      if (c !== '&' && bare && /^\d+$/.test(word ?? '')) word = null;
      end();
      if (skip) unsure();
      const op = at(REDIRECT, text, i);
      i += op.length;
      if (op === '<<' || op === '<<-') {
        while (text[i] === ' ' || text[i] === '\t') i += 1;
        const raw = at(HEREDOC_END, text, i), mark = raw.replace(/\\(.)|'([^']*)'|"([^"]*)"/g, (_, a, b, d) => a ?? b ?? d);
        if (!mark) unsure();
        docs.push({ mark, tabs: op === '<<-', plain: raw === mark });
        i += raw.length;
      } else { if (/[<>|&!]/.test(text[i] ?? '')) unsure(); skip = true; }
      i -= 1;
    } else if (c === '\n') {
      cut();
      const waiting = docs;
      docs = [];
      for (const doc of waiting) i = skipDoc(text, i, doc, out, deep);
    } else if (c === '(') {
      const lead = words.every(leads), sum = word === null && n === '(' && (lead || head() === 'for') ? sums(text, i + 2, out, deep, !lead) : 0;
      if (sum) { i = over(i, sum); cut(); continue; }
      // 여기 말고 오는 괄호는 파일 이름 무늬(zsh)일 수 있음: 함수 이름( ) · 배열=( ) · 묶음( ) · case·for·function
      if (n !== ')' && (word !== null ? !(lead && ASSIGN.test(word)) : !lead && !['case', 'for', 'select', 'function'].includes(head()))) unsure();
      cut();
      open.push('(');
    } else if (c === ')') {
      cut();
      if (!open.length) { if (close !== ')' || docs.length) unsure(); return i; }
      if (open.at(-1) === '(') open.pop(); // 'case' 면 무늬의 끝
    } else if (c === ';' || c === '&' || c === '|') cut();
    else if (c === ' ' || c === '\t') end();
    else if (/[\s\0]/.test(c)) unsure();
    else if (c === '{' && word === null && n !== undefined && !/\s/.test(n) && words.every(leads)) unsure(); // {rm,-rf,a}
    else add(c);
  }
  cut();
  if (close || open.length || docs.length) unsure();
  return text.length;
}

/** 글 → [[낱말…]…]. 확실히 나눌 수 없으면 null */
export function shellCommands(input) {
  const out = [];
  try { read(String(input ?? ''), 0, '', out, 0); } catch (e) { if (e === UNSURE) return null; throw e; }
  return out;
}
