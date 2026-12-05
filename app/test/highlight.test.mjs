// 코드 문법 강조: 조각을 다시 이으면 원문과 같아야 하고, 키워드·문자열·주석·숫자가 구분되어야 합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlight, langOf, langLabel } from '../src/lib/highlight.js';

const types = (tokens, type) => tokens.filter((t) => t.type === type).map((t) => t.text);
const joined = (tokens) => tokens.map((t) => t.text).join('');

test('문법 강조: 자바스크립트의 키워드·문자열·주석·숫자', () => {
  const code = "// 합계\nconst total = items.reduce((a, b) => a + b, 0x10); /* 끝 */\nreturn `합: ${total}` + 'x\\'y' + 3.5;";
  const t = highlight(code, 'ts');
  assert.equal(joined(t), code);
  assert.deepEqual(types(t, 'com'), ['// 합계', '/* 끝 */']);
  assert.deepEqual(types(t, 'kw'), ['const', 'return']);
  assert.deepEqual(types(t, 'num'), ['0x10', '3.5']);
  assert.deepEqual(types(t, 'str'), ['`합: ${total}`', "'x\\'y'"]);
});

test('문법 강조: 파이썬·SQL·셸·JSON·YAML·HTML', () => {
  const py = highlight('def f(x):  # 주석\n    return """여러\n줄""" if x else None', 'python');
  assert.deepEqual(types(py, 'kw'), ['def', 'return', 'if', 'else', 'None']);
  assert.deepEqual(types(py, 'com'), ['# 주석']);
  assert.deepEqual(types(py, 'str'), ['"""여러\n줄"""']);
  const sql = highlight("SELECT name FROM users WHERE id = 42 -- 한 명\n AND note = 'a''b'", 'sql');
  assert.deepEqual(types(sql, 'kw'), ['SELECT', 'FROM', 'WHERE', 'AND']);
  assert.deepEqual(types(sql, 'num'), ['42']);
  assert.deepEqual(types(sql, 'com'), ['-- 한 명']);
  const sh = highlight('if [ $# -gt 0 ]; then echo "색 #fff"; fi # 끝', 'bash');
  assert.deepEqual(types(sh, 'com'), ['# 끝']); // $# 와 문자열 안의 # 은 주석이 아님
  assert.deepEqual(types(sh, 'str'), ['"색 #fff"']);
  const json = highlight('{"name": "ohabout", "n": 3, "ok": true}', 'json');
  assert.deepEqual(types(json, 'prop'), ['"name"', '"n"', '"ok"']);
  assert.deepEqual(types(json, 'str'), ['"ohabout"']);
  assert.deepEqual(types(json, 'kw'), ['true']);
  const yaml = highlight('server-port: 8080\nname: "방" # 이름\n- item: yes', 'yml');
  assert.deepEqual(types(yaml, 'prop'), ['server-port', 'name', 'item']);
  assert.deepEqual(types(yaml, 'num'), ['8080']);
  const html = highlight('<a href="/x" class=\'b\'>글 "따옴표"</a><!-- 주석 -->', 'html');
  assert.deepEqual(types(html, 'prop'), ['href', 'class']);
  assert.deepEqual(types(html, 'str'), ['"/x"', "'b'"]); // 태그 밖의 따옴표는 문자열로 칠하지 않음
  assert.deepEqual(types(html, 'com'), ['<!-- 주석 -->']);
});

test('문법 강조: 모르는 언어·언어 없음·아주 긴 코드는 그대로 둠, 닫히지 않은 따옴표로 멈추지 않음', () => {
  assert.equal(highlight('x = 1', ''), null);
  assert.equal(highlight('x = 1', 'brainfuck'), null);
  assert.equal(highlight('a'.repeat(40000), 'js'), null);
  const open = "const a = 'unterminated\nconst b = 2;";
  assert.equal(joined(highlight(open, 'js')), open);
  assert.deepEqual(types(highlight(open, 'js'), 'kw'), ['const', 'const']);
  assert.equal(langOf('TypeScript'), 'js');
  assert.equal(langLabel('tsx'), 'TypeScript');
  assert.equal(langLabel('mermaid'), 'mermaid');
});
