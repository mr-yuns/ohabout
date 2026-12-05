// 작은 문법 강조: 코드를 { type, text } 조각으로 나눕니다(자주 쓰는 언어 몇 가지만).
// type: kw(키워드) · str(문자열) · com(주석) · num(숫자) · prop(키·속성 이름) · 없음(그대로)
const words = (s) => new Set(s.split(' '));
const C_LIKE = { line: ['//'], block: [['/*', '*/']], strings: ['"', "'"] };

const LANGS = {
  js: { ...C_LIKE, strings: ['"', "'", '`'], kw: words('async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield interface type enum implements private public protected readonly as namespace declare') },
  json: { strings: ['"'], kw: words('true false null'), keys: true },
  py: { line: ['#'], strings: ['"""', "'''", '"', "'"], kw: words('and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self') },
  java: { ...C_LIKE, strings: ['"""', '"', "'"], kw: words('abstract boolean break byte case catch char class const continue default do double else enum extends false final finally float for if implements import instanceof int interface long native new null package private protected public record return short static super switch synchronized this throw throws transient true try var void volatile while fun val when object companion data override suspend is in') },
  go: { ...C_LIKE, strings: ['"', "'", '`'], kw: words('break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var string int int64 error bool byte') },
  c: { ...C_LIKE, kw: words('auto bool break case catch char class const continue default delete do double else enum extern false float for if include inline int long namespace new nullptr private protected public return short signed sizeof static struct switch template this throw true try typedef union unsigned using virtual void volatile while fn let mut pub impl trait use match mod crate self') },
  sh: { line: ['#'], strings: ['"', "'"], kw: words('if then else elif fi for while until do done case esac in function return exit export local readonly echo cd set unset source alias sudo') },
  sql: { line: ['--'], block: [['/*', '*/']], strings: ["'", '"'], nocase: true, kw: words('select from where and or not null is in like between join left right inner outer full cross on as group by order having limit offset insert into values update set delete create alter drop table index view primary key foreign references unique default distinct union all exists case when then else end count sum avg min max asc desc with if begin commit rollback true false') },
  yaml: { line: ['#'], strings: ['"', "'"], kw: words('true false null yes no on off'), keys: true },
  css: { block: [['/*', '*/']], strings: ['"', "'"], kw: words('important media import supports keyframes from to'), keys: true },
  html: { block: [['<!--', '-->']], strings: ['"', "'"], tags: true },
  kotlin: { ...C_LIKE, strings: ['"""', '"', "'"], kw: words('abstract as break by catch class companion const continue data do else enum false final finally for fun if import in init inline interface internal is lateinit null object open operator out override package private protected public return sealed super suspend this throw true try typealias val var vararg when where while') },
  ruby: { line: ['#'], strings: ['"', "'"], kw: words('alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_accessor attr_reader attr_writer puts lambda proc private protected public') },
  php: { line: ['//', '#'], block: [['/*', '*/']], strings: ['"', "'"], kw: words('abstract and array as break case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new null false true or print private protected public readonly require require_once return static switch throw trait try unset use var while yield') },
  toml: { line: ['#'], strings: ['"""', "'''", '"', "'"], kw: words('true false'), keys: true, keySep: '=' },
  dockerfile: { line: ['#'], strings: ['"', "'"], nocase: true, kw: words('from as run cmd label maintainer expose env add copy entrypoint volume user workdir arg onbuild stopsignal healthcheck shell') },
  diff: { diff: true },
};
const ALIAS = {
  javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', typescript: 'js', node: 'js',
  jsonc: 'json', json5: 'json', python: 'py', python3: 'py', kotlin: 'java', kt: 'java', golang: 'go',
  cpp: 'c', 'c++': 'c', h: 'c', hpp: 'c', cs: 'c', csharp: 'c', rust: 'c', rs: 'c', swift: 'c',
  bash: 'sh', zsh: 'sh', shell: 'sh', console: 'sh', yml: 'yaml', scss: 'css', less: 'css', xml: 'html', vue: 'html', svg: 'html',
  kt: 'kotlin', kts: 'kotlin', rb: 'ruby', gemspec: 'ruby', rake: 'ruby', patch: 'diff', docker: 'dockerfile', containerfile: 'dockerfile', md: null,
};
const LABEL = { js: 'JavaScript', json: 'JSON', py: 'Python', java: 'Java', go: 'Go', c: 'C', sh: 'Shell', sql: 'SQL', yaml: 'YAML', css: 'CSS', html: 'HTML', kotlin: 'Kotlin', ruby: 'Ruby', php: 'PHP', toml: 'TOML', dockerfile: 'Dockerfile', diff: 'Diff' };

// 파일 이름 → 강조할 언어(미리보기 창): 확장자로, 확장자 없는 이름(Dockerfile·Gemfile 등)은 이름으로. 모르면 null.
const FILE_LANG = { dockerfile: 'dockerfile', containerfile: 'dockerfile', gemfile: 'ruby', rakefile: 'ruby', makefile: 'sh', '.zshrc': 'sh', '.bashrc': 'sh', '.gitignore': 'sh', '.env.example': 'sh' };
export function langOfFile(name) {
  const base = String(name || '').split('/').pop().toLowerCase();
  if (FILE_LANG[base]) return FILE_LANG[base];
  if (/^dockerfile\./.test(base)) return 'dockerfile';
  const ext = (/\.([a-z0-9+]{1,12})$/.exec(base) || [])[1];
  return ext ? langOf(ext) : null;
}

export function langOf(name) {
  const key = String(name || '').trim().toLowerCase();
  return LANGS[key] ? key : ALIAS[key] || null;
}
// 코드 블록 머리에 보여 줄 이름. 강조하지 않는 언어는 적힌 이름을 그대로 보여 줍니다.
export function langLabel(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return '';
  const id = langOf(key);
  if (!id) return key;
  return { ts: 'TypeScript', tsx: 'TypeScript', typescript: 'TypeScript', rust: 'Rust', rs: 'Rust', cpp: 'C++', 'c++': 'C++', cs: 'C#', csharp: 'C#', swift: 'Swift', xml: 'XML', scss: 'SCSS' }[key] || LABEL[id];
}

const MAX_LENGTH = 30000; // 아주 긴 코드는 강조하지 않습니다(화면이 느려지지 않게).

export function highlight(code, name) {
  const id = langOf(name);
  const src = String(code ?? '');
  if (!id || src.length > MAX_LENGTH) return null;
  const lang = LANGS[id];
  // diff: 줄마다 넣은 줄(ins)·지운 줄(del)·묶음 머리(@@, kw)·파일 머리(com)
  if (lang.diff) {
    return src.split('\n').map((l, i, all) => ({ type: /^(\+\+\+|---)( |$)|^(diff |index )/.test(l) ? 'com' : l.startsWith('@@') ? 'kw' : l.startsWith('+') ? 'ins' : l.startsWith('-') ? 'del' : undefined, text: l + (i < all.length - 1 ? '\n' : '') })).filter((t) => t.text);
  }
  const out = [];
  const push = (type, text) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let inTag = false; // html: < 와 > 사이
  while (i < src.length) {
    const rest = src.slice(i);
    // 주석
    const block = (lang.block || []).find(([open]) => rest.startsWith(open));
    if (block) {
      const end = src.indexOf(block[1], i + block[0].length);
      const stop = end < 0 ? src.length : end + block[1].length;
      push('com', src.slice(i, stop));
      i = stop;
      continue;
    }
    const line = (lang.line || []).find((mark) => rest.startsWith(mark));
    // '#' 은 줄 맨 앞이나 공백 뒤에서만 주석으로 봅니다($#, 색 값 #fff 같은 것을 주석으로 칠하지 않게).
    if (line && (line !== '#' || i === 0 || /\s/.test(src[i - 1]))) {
      const end = src.indexOf('\n', i);
      const stop = end < 0 ? src.length : end;
      push('com', src.slice(i, stop));
      i = stop;
      continue;
    }
    // 문자열(html 은 태그 안에서만)
    const quote = (!lang.tags || inTag) && lang.strings.find((mark) => rest.startsWith(mark));
    if (quote) {
      let j = i + quote.length;
      const multi = quote.length > 1 || quote === '`';
      while (j < src.length) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src.startsWith(quote, j)) { j += quote.length; break; }
        if (src[j] === '\n' && !multi) break; // 닫히지 않은 따옴표는 그 줄까지만
        j++;
      }
      j = Math.min(j, src.length);
      const text = src.slice(i, j);
      // JSON·YAML 의 "키": 는 키로 칠합니다.
      push(lang.keys && (lang.keySep === '=' ? /^\s*=/ : /^\s*:/).test(src.slice(j)) ? 'prop' : 'str', text);
      i = j;
      continue;
    }
    if (lang.tags) {
      const tag = /^<\/?[A-Za-z][\w:-]*/.exec(rest);
      if (tag) { push('kw', tag[0]); i += tag[0].length; inTag = true; continue; }
      if (inTag && rest[0] === '>') { push('kw', '>'); i++; inTag = false; continue; }
      if (inTag) {
        const attr = /^[A-Za-z_:@][\w:.-]*(?=\s*=)/.exec(rest);
        if (attr) { push('prop', attr[0]); i += attr[0].length; continue; }
      }
      push(undefined, src[i]);
      i++;
      continue;
    }
    // 숫자
    const num = /^(0[xX][\da-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)/.exec(rest);
    if (num && (i === 0 || !/[\w$]/.test(src[i - 1]))) {
      push('num', num[0]);
      i += num[0].length;
      continue;
    }
    // 이름: 키워드인지, 키(이름 뒤에 :)인지 봅니다.
    const word = /^[A-Za-z_$@][\w$-]*/.exec(rest);
    if (word) {
      let text = word[0];
      // 빼기 기호를 이름에 넣는 것은 CSS·YAML 뿐입니다.
      if (!lang.keys || id === 'json') text = /^[A-Za-z_$@][\w$]*/.exec(text)[0];
      const key = lang.nocase ? text.toLowerCase() : text.replace(/^@/, '');
      const lineStart = src.lastIndexOf('\n', i - 1) + 1;
      const isKey = lang.keys && id !== 'json' && (lang.keySep === '=' ? /^\s*=/ : /^\s*:(\s|$)/).test(src.slice(i + text.length)) && /^[\s-]*$/.test(src.slice(lineStart, i));
      push(isKey ? 'prop' : lang.kw.has(key) ? 'kw' : undefined, text);
      i += text.length;
      continue;
    }
    push(undefined, src[i]);
    i++;
  }
  return out;
}

/** 강조한 조각을 줄마다 나눕니다(미리보기 창의 줄 번호 칸용). 강조하지 않으면 글자만 든 조각으로. → [[{ type, text }], …] */
export function highlightLines(code, name) {
  const src = String(code ?? '');
  const tokens = highlight(src, name) || [{ text: src }];
  const lines = [[]];
  for (const t of tokens) {
    const pieces = t.text.split('\n');
    pieces.forEach((piece, i) => {
      if (i > 0) lines.push([]);
      if (piece) lines.at(-1).push({ type: t.type, text: piece });
    });
  }
  return lines;
}
