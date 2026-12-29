import { t } from '../../core/i18n/index.mjs';
// 셸 명령 글을 낱말로 나누기(bash·zsh 문법의 흔한 부분). 서비스 봇 강제 승인 검사(extGuard.forcedCommand)가 써요.
// 따옴표('…', "…", $'…')·이스케이프·줄 이음을 풀고, 명령 나눔(; & && || | 줄바꿈)·리다이렉트·heredoc 을 가려요.
// 셸이 실행할 때에야 정해지는 것(변수·명령 치환·글롭·중괄호 펼침)은 낱말에 dynamic 표시를 달고, 치환 안의 글은 subs 에 담아요.
// 이 파일이 다 풀 수 없는 모양(하위 셸·묶음·프로세스 치환·함수 정의·닫히지 않은 따옴표 등)은 problems 에 이름을 남겨요.
// 판정은 하지 않아요(extGuard 몫). 셸을 부르지 않는 순수 함수예요. 시험: test/svcShellGuard.test.mjs
//
// 결과: { commands: [{ words: Word[], piped: boolean, redirects: [{ op, target: Word }], heredocs: [{ body, quoted }] }], problems: string[] }
//   Word = { text, dynamic, glob, quoted, subs: string[] }   text 는 따옴표를 푼 글(변수는 그대로 '$x' 꼴로 남음)

const SPACE = new Set([' ', '\t']);
const STOP = new Set([' ', '\t', '\n', ';', '&', '|', '(', ')', '<', '>']);

const ANSI = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

/** $'…' 안의 이스케이프 풀기(\xHH·\NNN·\uHHHH·\n 등) */
function ansiC(body) {
  return body.replace(/\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|c.|.)/g, (_, e) => {
    if (e[0] === 'x' || e[0] === 'u' || e[0] === 'U') {
      try { return String.fromCodePoint(parseInt(e.slice(1), 16)); } catch { return ''; }
    }
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8) & 0xff);
    if (e[0] === 'c') return String.fromCharCode(e.charCodeAt(1) & 0x1f);
    return ANSI[e] ?? `\\${e}`;
  });
}

/**
 * s[i] 가 '(' 인 자리에서 짝이 맞는 ')' 의 다음 자리(따옴표·안쪽 괄호·$( 를 건너뜀). 못 찾으면 -1.
 */
function closeParen(s, i) {
  let depth = 0;
  const docs = []; // 이 줄이 끝나면 건너뛸 heredoc 끝 표시
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === '\\') { k++; continue; }
    if (c === '<' && s[k + 1] === '<' && s[k + 2] !== '<') {
      const m = /^<<-?\s*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s;&|()<>'"]+))/.exec(s.slice(k));
      if (m) { docs.push({ delim: m[1] ?? m[2] ?? m[3], strip: m[0][2] === '-' }); k += m[0].length - 1; continue; }
    }
    if (c === '\n' && docs.length) {
      // heredoc 본문(따옴표·괄호가 있어도 글)을 건너뛰어요
      let p = k + 1;
      for (const d of docs) {
        for (;;) {
          if (p >= s.length) return -1;
          const nl = s.indexOf('\n', p);
          const line = s.slice(p, nl < 0 ? s.length : nl);
          p = nl < 0 ? s.length : nl + 1;
          if ((d.strip ? line.replace(/^\t+/, '') : line) === d.delim) break;
        }
      }
      docs.length = 0;
      k = p - 1;
      continue;
    }
    if (c === "'") { const e = s.indexOf("'", k + 1); if (e < 0) return -1; k = e; continue; }
    if (c === '"') {
      let e = k + 1;
      for (; e < s.length && s[e] !== '"'; e++) if (s[e] === '\\') e++;
      if (e >= s.length) return -1;
      k = e;
      continue;
    }
    if (c === '`') { let e = k + 1; for (; e < s.length && s[e] !== '`'; e++) if (s[e] === '\\') e++; if (e >= s.length) return -1; k = e; continue; }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return k + 1; }
  }
  return -1;
}

/** s[i] 가 '`' 인 자리에서 닫는 '`' 까지의 안쪽 글과 다음 자리. 못 찾으면 null */
function backtick(s, i) {
  let out = '';
  for (let k = i + 1; k < s.length; k++) {
    if (s[k] === '\\' && k + 1 < s.length) { out += ['`', '\\', '$'].includes(s[k + 1]) ? s[k + 1] : `\\${s[k + 1]}`; k++; continue; }
    if (s[k] === '`') return { inner: out, next: k + 1 };
    out += s[k];
  }
  return null;
}

export function parseShell(src) {
  const s = String(src ?? '');
  const out = { commands: [], problems: [] };
  const problem = (p) => { if (!out.problems.includes(p)) out.problems.push(p); };
  const newCmd = (piped) => ({ words: [], piped, redirects: [], heredocs: [] });
  let cmd = newCmd(false);
  let pending = []; // 이 줄이 끝나면 읽을 heredoc { delim, quoted, strip, cmd }
  const end = (pipeNext) => {
    if (cmd.words.length || cmd.redirects.length || cmd.heredocs.length) out.commands.push(cmd);
    else if (pipeNext) problem(t('main.shellWords.emptyPipe'));
    cmd = newCmd(pipeNext);
  };

  // $ 다음(i 는 $ 의 자리). → 다음 자리. w 에 글·표시를 더해요.
  function dollar(i, w, inDq) {
    const n = s[i + 1];
    if (n === "'" && !inDq) {
      let e = i + 2;
      let body = '';
      for (; e < s.length && s[e] !== "'"; e++) { if (s[e] === '\\' && e + 1 < s.length) { body += s[e] + s[e + 1]; e++; } else body += s[e]; }
      if (e >= s.length) problem(t('main.shellWords.unclosedQuote'));
      w.text += ansiC(body);
      w.quoted = true;
      return e + 1;
    }
    if (n === '"' && !inDq) return i + 1; // $"…" 는 "…" 와 같게(다음 자리에서 " 를 읽음)
    if (n === '(') {
      if (s[i + 2] === '(') {
        // 산술 $(( … )): 값은 알 수 없고, 안에 명령 치환이 있으면 따로 봐요
        const e = closeParen(s, i + 1);
        if (e < 0) { problem(t('main.shellWords.unclosedParenthesis')); return s.length; }
        const inner = s.slice(i + 3, e - 2);
        if (/\$\(|`/.test(inner)) w.subs.push(inner);
        w.dynamic = true;
        w.text += '$((…))';
        return e;
      }
      const e = closeParen(s, i + 1);
      if (e < 0) { problem(t('main.shellWords.unclosedParenthesis')); return s.length; }
      w.subs.push(s.slice(i + 2, e - 1));
      w.dynamic = true;
      w.text += '$(…)';
      return e;
    }
    if (n === '{') {
      const e = s.indexOf('}', i + 2);
      if (e < 0) { problem(t('main.shellWords.unclosedParenthesis')); return s.length; }
      const inner = s.slice(i + 2, e);
      if (/\$\(|`/.test(inner)) w.subs.push(inner);
      w.dynamic = true;
      w.text += `\${${inner}}`;
      return e + 1;
    }
    const m = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(s.slice(i + 1));
    if (m) { w.dynamic = true; w.text += `$${m[0]}`; return i + 1 + m[0].length; }
    w.text += '$';
    return i + 1;
  }

  // 낱말 하나 읽기. → { word, next }
  function word(i) {
    const w = { text: '', dynamic: false, glob: false, quoted: false, subs: [] };
    while (i < s.length && !STOP.has(s[i])) {
      const c = s[i];
      if (c === '\\') {
        if (s[i + 1] === '\n') { i += 2; continue; }
        if (i + 1 < s.length) { w.text += s[i + 1]; w.quoted = true; }
        i += 2;
        continue;
      }
      if (c === "'") {
        const e = s.indexOf("'", i + 1);
        if (e < 0) { problem(t('main.shellWords.unclosedQuote')); w.text += s.slice(i + 1); i = s.length; break; }
        w.text += s.slice(i + 1, e);
        w.quoted = true;
        i = e + 1;
        continue;
      }
      if (c === '"') {
        w.quoted = true;
        let k = i + 1;
        for (; k < s.length && s[k] !== '"';) {
          const d = s[k];
          if (d === '\\') {
            const nx = s[k + 1];
            if (nx === '\n') { k += 2; continue; }
            if (['$', '`', '"', '\\'].includes(nx)) { w.text += nx; k += 2; continue; }
            w.text += d;
            k++;
            continue;
          }
          if (d === '$') { k = dollar(k, w, true); continue; }
          if (d === '`') {
            const b = backtick(s, k);
            if (!b) { problem(t('main.shellWords.unclosedQuote')); k = s.length; break; }
            w.subs.push(b.inner);
            w.dynamic = true;
            w.text += '`…`';
            k = b.next;
            continue;
          }
          w.text += d;
          k++;
        }
        if (k >= s.length) problem(t('main.shellWords.unclosedQuote'));
        i = k + 1;
        continue;
      }
      if (c === '$') { i = dollar(i, w, false); continue; }
      if (c === '`') {
        const b = backtick(s, i);
        if (!b) { problem(t('main.shellWords.unclosedQuote')); i = s.length; break; }
        w.subs.push(b.inner);
        w.dynamic = true;
        w.text += '`…`';
        i = b.next;
        continue;
      }
      if (c === '*' || c === '?' || c === '[') w.glob = true;
      if (c === '{' && /,|\.\./.test(/^\{([^{}\s]*)\}/.exec(s.slice(i))?.[1])) w.glob = true; // 중괄호 펼침 {a,b}·{1..3}
      w.text += c;
      i++;
    }
    return { word: w, next: i };
  }

  function heredocBodies(i) {
    // i 는 줄바꿈 다음 자리
    for (const h of pending) {
      let body = '';
      let found = false;
      while (i < s.length) {
        const nl = s.indexOf('\n', i);
        const line = s.slice(i, nl < 0 ? s.length : nl);
        i = nl < 0 ? s.length : nl + 1;
        const cmpLine = h.strip ? line.replace(/^\t+/, '') : line;
        if (cmpLine === h.delim) { found = true; break; }
        body += `${line}\n`;
      }
      if (!found) problem(t('main.shellWords.unclosedHeredoc'));
      const doc = { body, quoted: h.quoted, subs: [] };
      if (!h.quoted) {
        // 따옴표 없는 heredoc 본문은 셸이 펼쳐요: 안의 $( )·` ` 는 실행돼요
        const probe = parseShell(`x "${body.replace(/["\\]/g, (m) => `\\${m}`)}"`);
        doc.subs = probe.commands[0]?.words[1]?.subs || [];
        doc.dynamic = !!probe.commands[0]?.words[1]?.dynamic;
      }
      h.cmd.heredocs.push(doc);
    }
    pending = [];
    return i;
  }

  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (SPACE.has(c)) { i++; continue; }
    if (c === '\\' && s[i + 1] === '\n') { i += 2; continue; }
    if (c === '\n') { end(false); i = heredocBodies(i + 1); continue; }
    if (c === '#' && (i === 0 || SPACE.has(s[i - 1]) || s[i - 1] === '\n' || s[i - 1] === ';')) {
      const nl = s.indexOf('\n', i);
      i = nl < 0 ? s.length : nl;
      continue;
    }
    if (c === ';') { if (s[i + 1] === ';') problem(t('main.shellWords.caseStatement')); end(false); i += s[i + 1] === ';' ? 2 : 1; continue; }
    if (c === '&' && s[i + 1] === '&') { end(false); i += 2; continue; }
    if (c === '|' && s[i + 1] === '|') { end(false); i += 2; continue; }
    if (c === '|') { end(true); i += s[i + 1] === '&' ? 2 : 1; continue; }
    if (c === '(' || c === ')') {
      problem(cmd.words.length && c === '(' ? t('main.shellWords.functionDefinition') : t('main.extGuard.subshellGrouping'));
      i++;
      continue;
    }
    // 리다이렉트: [숫자]> >> >| >& < << <<- <<< <> <& &> &>>
    const red = /^(?:\d+)?(?:&>>|&>|>>|>\||>&|<<<|<<-|<<|<>|<&|>|<)/.exec(s.slice(i));
    if ((c === '<' || c === '>' || c === '&' || /\d/.test(c)) && red && (c !== '&' || /^&>/.test(red[0])) && (!/^\d/.test(red[0]) || /\D/.test(red[0]))) {
      const op = red[0].replace(/^\d+/, '');
      i += red[0].length;
      if ((op === '<' || op === '>') && s[i] === '(') { problem(t('main.shellWords.processSubstitution')); const e = closeParen(s, i); i = e < 0 ? s.length : e; continue; }
      while (SPACE.has(s[i])) i++;
      const r = word(i);
      i = r.next;
      if (op === '<<' || op === '<<-') {
        const raw = r.word.text;
        if (!raw) { problem('heredoc'); continue; }
        pending.push({ delim: raw, quoted: r.word.quoted, strip: op === '<<-', cmd });
        continue;
      }
      cmd.redirects.push({ op, target: r.word });
      continue;
    }
    if (c === '&') { end(false); i++; continue; }
    if (c === '<' || c === '>') { i++; continue; }
    const r = word(i);
    if (r.next === i) { i++; continue; }
    i = r.next;
    cmd.words.push(r.word);
  }
  end(false);
  if (pending.length) heredocBodies(s.length);
  return out;
}

/** 낱말이 펼침 없이 정해진 글인지(따옴표는 풀림) */
export const fixed = (w) => !!w && !w.dynamic && !w.glob;

/** 배열(argv)을 낱말 꼴로: 셸을 거치지 않아 모두 정해진 글 */
export const argvWords = (argv) => argv.map((a) => ({ text: String(a ?? ''), dynamic: false, glob: false, quoted: true, subs: [] }));
