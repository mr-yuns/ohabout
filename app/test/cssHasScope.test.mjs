// :has() 뒤에 모든 자손(* 또는 ::스크롤 막대 같은 의사 요소)을 고르는 규칙 금지(2026-12 최적화 2차, Mac #5 첫 글자 85ms).
// Blink 는 :has 를 다시 볼 때 그 규칙의 대상(.app·html) 아래 전부를 다시 계산해요. 단추 하나의 disabled 가 바뀌어도
// 문서 전체(약 2만 요소) 스타일을 다시 계산해 첫 글자 입력이 85ms 걸렸어요. 넓게 바꿀 일은 body class 로 해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const cssFiles = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith('.css') ? [p] : [];
});

test('CSS: :has(...) 뒤에 모든 자손을 고르는 선택자가 없어요(Mac·폰)', () => {
  const bad = [];
  for (const f of [...cssFiles(new URL('../src', import.meta.url).pathname), ...cssFiles(new URL('../../mobile/src', import.meta.url).pathname)]) {
    const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]+)\{/g)) {
      for (const sel of m[1].split(',').map((s) => s.trim())) {
        if (!sel.includes(':has(') || !sel.includes(')')) continue;
        const after = sel.slice(sel.lastIndexOf(')') + 1); // 띄어쓰기 뒤 ::x 는 모든 자손, 붙은 ::after 는 그 요소 자신
        if (/(^|\s|>)\s*\*|\s::/.test(after)) bad.push(`${f.split('/src/')[1]}: ${sel}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('끌기 손가락·경계 위 스크롤 막대 숨김은 body class 로', () => {
  const layout = readFileSync(new URL('../src/workspace-layout.css', import.meta.url), 'utf8');
  assert.match(layout, /body\.work-resizing \.app, body\.work-resizing \.app \* \{ cursor: col-resize !important; user-select: none; \}/);
  assert.match(layout, /body\.work-resizing-rows \.app, body\.work-resizing-rows \.app \* \{ cursor: row-resize !important; \}/);
  const divider = readFileSync(new URL('../src/components/WorkDivider.jsx', import.meta.url), 'utf8');
  assert.match(divider, /document\.body\.classList\.add\(\.\.\.names\)/);
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /body\.split-hover ::-webkit-scrollbar-thumb, body\.resizing ::-webkit-scrollbar-thumb/);
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(ui, /onMouseEnter=\{\(\) => document\.body\.classList\.add\('split-hover'\)\}/);
});

// 말풍선 감싸개(.tip-wrap·.icon-tip)는 화면에 1,000개 넘게 있어요(긴 채널은 단추마다 하나씩).
// ':has(…) … .tip-wrap' 처럼 :has 뒤에 두면 Chrome 의 :has 무효화 묶음에 이 class 가 들어가, 글 목록에 줄 하나만 붙거나 빠져도
// 감싸개 전부를 다시 계산했어요(PERF-w6-mac: 480줄 채널에서 이전 글 불러오기 한 번에 2,047개·8~22ms). 감싸개에는 자기 class(IconButton tipClass, Tip className)를 붙여 골라요.
test('CSS: :has(...) 뒤에 말풍선 감싸개(.tip-wrap·.icon-tip)를 고르지 않아요(Mac·폰)', () => {
  const bad = [];
  for (const f of [...cssFiles(new URL('../src', import.meta.url).pathname), ...cssFiles(new URL('../../mobile/src', import.meta.url).pathname)]) {
    const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]+)\{/g)) {
      for (const sel of m[1].split(',').map((s) => s.trim())) {
        const at = sel.indexOf(':has(');
        if (at < 0) continue;
        // 첫 :has( 뒤 글에서 괄호 안(:has·:is 인자)은 빼고, 고르는 쪽 선택자만 봐요
        let depth = 0, outside = '';
        for (const ch of sel.slice(at)) { if (ch === '(') depth++; else if (ch === ')') depth--; else if (depth === 0) outside += ch; }
        const inIs = [...sel.slice(at).matchAll(/:is\(([^()]*)\)/g)].map((x) => x[1]).join(' ');
        if (/\.(tip-wrap|icon-tip)\b/.test(`${outside} ${inIs}`)) bad.push(`${f.split('/src/')[1]}: ${sel}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('옆 칸 닫기 감싸개·크기 칩 감싸개는 자기 class 로 숨겨요', () => {
  const shell = readFileSync(new URL('../src/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /\.pane:has\(\.side-tabs-close\) :is\(\.pane-head-close, \.pane-head-close-tip\) \{ display: none; \}/);
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /> \.ws-head \.ws-chip-tip-size \{ display: none; \}/);
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(ui, /className=\{`icon-tip\$\{tipClass \? ` \$\{tipClass\}` : ''\}`\}/);
  for (const f of ['InfoPanel.jsx', 'WorkspacePanel.jsx']) {
    assert.match(readFileSync(new URL(`../src/components/${f}`, import.meta.url), 'utf8'), /className="pane-head-close" tipClass="pane-head-close-tip"/);
  }
  assert.match(readFileSync(new URL('../src/components/WorkspaceParts.jsx', import.meta.url), 'utf8'), /className=\{`ws-chip-tip-\$\{c\.key\}`\}/);
});
