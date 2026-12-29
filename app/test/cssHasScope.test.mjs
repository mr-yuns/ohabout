// :has() 뒤에 모든 자손(* 또는 ::스크롤 막대 같은 의사 요소)을 고르는 규칙 금지(2026-12 최적화 2차, Mac #5 첫 글자 85ms).
// Blink 는 :has 를 다시 볼 때 그 규칙의 대상(.app·html) 아래 전부를 다시 계산해요. 단추 하나의 disabled 가 바뀌어도
// 문서 전체(약 2만 요소) 스타일을 다시 계산해 첫 글자 입력이 85ms 걸렸어요. 넓게 바꿀 일은 body class 로 해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { WINDOW_MIN } from '../core/windowSize.mjs';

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

test('끌기 손가락은 투명한 막 하나로, 경계 위 스크롤 막대 숨김은 body class 로', () => {
  const layout = readFileSync(new URL('../src/workspace-layout.css', import.meta.url), 'utf8');
  // 모든 요소에 거는 규칙(* { cursor })은 끌기를 시작하고 놓을 때마다 약 6천 개의 스타일을 다시 계산해 첫 장면이 멈춰요(PF-03).
  for (const css of [layout, readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')]) assert.doesNotMatch(css, /resizing[^{}]*\*[^{}]*\{[^}]*cursor/);
  const divider = readFileSync(new URL('../src/components/WorkDivider.jsx', import.meta.url), 'utf8');
  assert.match(divider, /dragVeil\(\{ x: e\.clientX, y: e\.clientY, rows \}\)/);
  assert.match(divider, /import \{ dragVeil \} from '\.\.\/lib\/dragVeil\.js';/);
  assert.doesNotMatch(divider, /classList/);
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /body\.split-hover :is\(\.thread, \.ai-log, \.review-scroll, [^)]*\)::-webkit-scrollbar-thumb \{ background: transparent; \}/);
  assert.match(styles, /\.drag-veil \{ position: fixed; inset: 0; z-index: \d+; cursor: col-resize;/);
  assert.match(styles, /\.drag-veil\.rows \{ cursor: row-resize; \}/);
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(ui, /onMouseEnter=\{\(\) => document\.body\.classList\.add\('split-hover'\)\}/);
});

// 말풍선 감싸개(.tip-wrap·.icon-tip)는 화면에 1,000개 넘게 있어요(긴 채널은 단추마다 하나씩).
// ':has(…) … .tip-wrap' 처럼 :has 뒤에 두면 Chrome 의 :has 무효화 묶음에 이 class 가 들어가, 글 목록에 줄 하나만 붙거나 빠져도
// 감싸개 전부를 다시 계산했어요(PERF-w6-mac: 480줄 채널에서 이전 글 불러오기 한 번에 2,047개·8~22ms). 감싸개에는 자기 class(IconButton tipClass, Tip className)를 붙여 골라요.
// 글 줄마다 있는 도구 막대(.msg-actions)와 글 안의 굵은 글자(b 태그)도 같아요: 옛 글을 붙이는 장면마다 이미 있던 480개를 다시 계산했어요(2026-12-24).
test('CSS: :has(...) 뒤에 말풍선 감싸개(.tip-wrap·.icon-tip)·글마다 있는 도구 막대·굵은 글자 태그를 고르지 않아요(Mac·폰)', () => {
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
        if (/\.(tip-wrap|icon-tip|msg-actions)\b|(^|[\s>+~])b(?![\w-])/.test(`${outside} ${inIs}`)) bad.push(`${f.split('/src/')[1]}: ${sel}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('옆 칸 닫기 감싸개는 자기 class 로 숨겨요', () => {
  const shell = readFileSync(new URL('../src/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /\.pane:has\(\.side-tabs-close\) :is\(\.pane-head-close, \.pane-head-close-tip\) \{ display: none; \}/);
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(ui, /className=\{`icon-tip\$\{tipClass \? ` \$\{tipClass\}` : ''\}`\}/);
  for (const f of ['InfoPanel.jsx', 'WorkspacePanel.jsx']) {
    assert.match(readFileSync(new URL(`../src/components/${f}`, import.meta.url), 'utf8'), /className="pane-head-close" tipClass="pane-head-close-tip"/);
  }
});

// ---- .app 아래 전부를 다시 계산시키는 규칙(변경 사항 200개를 연 채 목록을 접고 펼 때 한 번에 요소 10,429개 → 548개) ----
// 괄호 밖의 쉼표로 규칙을 나누고, 괄호 밖의 빈칸·결합 기호로 묶음을 나눠요.
const splitTop = (text, at) => {
  const out = [''];
  let depth = 0;
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (depth === 0 && ch === at) out.push(''); else out[out.length - 1] += ch;
  }
  return out.map((x) => x.trim()).filter(Boolean);
};
const macRules = (dirs = ['../src']) => dirs.flatMap((d) => cssFiles(new URL(d, import.meta.url).pathname)).flatMap((f) => {
  const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{};]+)\{/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith('@'))
    .flatMap((s) => splitTop(s.replace(/\s+/g, ' '), ',').map((sel) => ({ sel, where: `${f.split('/src/')[1]}: ${sel}` })));
});

test('CSS: :has(...) 뒤에 이름 없이 고르는 자손(:not(…) 만 있는 것)이 없어요(Mac·폰)', () => {
  // '.sheet-item:has(> .off) > :not(.off)' 는 대상이 모든 요소라, 화면 어디든 요소가 하나 붙거나 빠질 때마다 문서 전체를 다시 계산했어요
  // (폰에서 채널을 열 때 요소 2,396개를 세 번, 한 번에 95ms, S2P-10). 줄에 class 를 붙여 골라요.
  const nameless = (part) => !/[.#[]|^[a-z]/i.test(splitTop(part.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, ''), ' ').join(''));
  const bad = macRules(['../src', '../../mobile/src']).filter(({ sel }) => {
    const parts = splitTop(sel.replace(/\s*([>+~])\s*(?![^[]*\])/g, ' $1 '), ' ').filter((x) => !/^[>+~]$/.test(x));
    const at = parts.findIndex((x) => x.includes(':has('));
    return at >= 0 && parts.slice(at + 1).some(nameless);
  }).map((r) => r.where);
  assert.deepEqual(bad, []);
});

test('폰: 화면 층(.nav)의 :has 규칙은 이름 있는 것만 골라요. 움직임 줄이기에서 움직이지 않는 요소에 전환을 만들지 않아요', () => {
  // '.nav:has(> .layer.enter) :is(.bar, .day span)' 은 화면을 여닫을 때마다 모든 span 을 다시 계산했어요(채널 100개 목록에서 약 1,400개, S2P-10).
  const last = (x) => splitTop(x.replace(/\s*[>+~]\s*/g, ' '), ' ').at(-1);
  const bad = macRules(['../../mobile/src']).filter(({ sel }) => /^\.(nav|layer)\S*:has\(/.test(sel)).filter(({ sel }) => {
    const target = last(sel);
    const list = /^:is\((.*)\)$/.exec(target);
    return (list ? splitTop(list[1], ',').map(last) : [target]).some((x) => !/[.#[]/.test(x));
  }).map((r) => r.where);
  assert.deepEqual(bad, []);
  // 모든 요소의 transition-duration 을 1ms 로 두면, 전환을 정하지 않은 요소도 처음 값 'all' 때문에 물려받은 visibility·color 가 바뀔 때마다
  // 하나씩 전환을 만들어요(채널을 열어 목록이 가려질 때 1,169개, 100ms). 처음 값을 none 으로 두면 전환을 정한 요소만 움직여요.
  const motion = readFileSync(new URL('../../mobile/src/ui/motion.css', import.meta.url), 'utf8');
  assert.match(motion, /:where\(html\[data-reduced-motion\]\) \*, :where\(html\[data-reduced-motion\]\) \*::before, :where\(html\[data-reduced-motion\]\) \*::after \{ transition-property: none; \}/);
});

test('Mac: 움직임 줄이기에서 전환을 정하지 않은 요소에 전환을 만들지 않아요. 스스로 정한 전환은 그대로예요', () => {
  // 폰의 motion.css 와 같은 까닭: 처음 값 'all' 이 남으면 밝기를 바꿀 때 글자색을 물려받은 요소마다 전환이 생겨요(4,188개 → 185개).
  const block = /@media \(prefers-reduced-motion: reduce\) \{\s*\*:not\(\.spin\), \*::before, \*::after \{[^}]*transition-duration: \.01ms !important;[^}]*\}\s*\*, \*::before, \*::after \{ transition-property: none; \}/;
  assert.match(readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'), block);
  // 이 규칙은 세기가 0(::before 는 태그 하나)이라, 전환을 정하는 규칙은 그보다 세야 해요: ':where(…) { transition }' 처럼 쓰면 움직임 줄이기에서 조용히 져요.
  const weak = [];
  for (const f of cssFiles(new URL('../src', import.meta.url).pathname)) {
    for (const m of readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/(^|[;\s])transition(-property)?\s*:(?!\s*none)/.test(m[2])) continue;
      for (const sel of splitTop(m[1].trim(), ',')) if (!/[\w.#[]/.test(sel.replace(/:where\((?:[^()]|\([^()]*\))*\)|::?[\w-]+/g, ''))) weak.push(`${f.split('/src/')[1]}: ${sel}`);
    }
  }
  assert.deepEqual(weak, []);
});

test('CSS: 앱 바깥 틀(.app)을 :has 로 고르지 않아요', () => {
  // 별도 창(.app.popout)은 칸이 바로 아래에만 있어 괜찮아요. 주 창은 목록·칸 뒤의 형제(~)로 골라요.
  assert.deepEqual(macRules().filter(({ sel }) => /(^|\s)\.app(:where\(|:not\(|:is\()*:has\(/.test(sel)).map((r) => r.where), []);
});

test('CSS: 형제 규칙(+ ~)의 앞이나 뒤에는 이름이 있어요', () => {
  // 'li + li'·'* + *' 처럼 앞에 class·id·속성이 없으면 Blink 는 어느 요소가 들어오고 빠져도 그 부모 아래의 같은 태그(별표면 전부)를 다시 계산해요.
  // .app 바로 아래에 목록이 들어오고 빠지므로 화면 전체가 돼요. '* + *' 는 :where(:not(:first-child)) 로 바꾸면 뜻도 세기도 그대로예요.
  // 'p + p'·'li + li' 는 달라요: 다른 태그 뒤의 문단까지 걸리고 태그 하나만큼 세기가 낮아져요. 전과 같게 하려면 앞 요소에 이름을 주고 'p:where(.이름) + p' 로 써요.
  const named = (x) => /[.#[]/.test(x);
  const bad = macRules().filter(({ sel }) => {
    const parts = splitTop(sel.replace(/\s*([>+~])\s*(?![^[]*\])/g, ' $1 '), ' ');
    return parts.some((p, i) => (p === '+' || p === '~') && !named(parts[i - 1] || '') && !named(parts[i + 1] || ''));
  }).map((r) => r.where);
  assert.deepEqual(bad, []);
});

test('CSS: body 의 class 뒤에 이름 없는 자손(* 나 ::스크롤 막대)을 고르지 않아요', () => {
  // 'body.split-hover ::-webkit-scrollbar-thumb' 는 경계에 올리고 내릴 때마다 요소 10,477개를 다시 계산했어요(35ms, 목록 폭을 끌 때마다 끊김).
  // class 를 붙이고 떼는 요소 아래는 이름으로 골라야 그 이름만 다시 계산해요.
  const bad = macRules().filter(({ sel }) => /^(html|body)[.#[:]/.test(sel) && splitTop(sel, ' ').slice(1).some((p) => /^(\*|::)/.test(p))).map((r) => r.where);
  assert.deepEqual(bad, []);
});

test('CSS: 창 크기를 바꾸는 동안 지나는 값에는 @media 를 두지 않아요', () => {
  // 화면 CSS 는 한 파일로 묶여요. 그 안의 @media 하나가 켜지거나 꺼지면 파일 전체가 바뀐 것으로 쳐서 모든 요소(약 1만 개, 40ms)를 다시 계산해요.
  // 주 창은 1080×640 보다 작아지지 않으니(core/windowSize.mjs) 그보다 작은 값은 괜찮아요. 넘는 값은 그 화면에 @container 로 물어요(auth.css, settingsPage.css).
  const bad = cssFiles(new URL('../src', import.meta.url).pathname).flatMap((f) => {
    const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/@media([^{]*)\{/g)].filter(([, q]) => [...q.matchAll(/(width|height)[^)]*?(\d+)px/g)].some(([, k, n]) => Number(n) >= (k === 'width' ? WINDOW_MIN.width : WINDOW_MIN.height)))
      .map(([, q]) => `${f.split('/src/')[1]}: @media${q}`);
  });
  assert.deepEqual(bad, []);
});

test('로그인·설정 화면의 크기 규칙은 그 화면에 묶어요', () => {
  const auth = readFileSync(new URL('../src/auth.css', import.meta.url), 'utf8');
  assert.match(auth, /\.auth\.au-shell \{ container: auth \/ size; \}/);
  // 틀의 안쪽 크기 = 창 - 여백(좌우 16+16, 위 52 + 아래 16). 여백을 바꾸면 아래 값도 함께 바꿔요: 1440·1100, 860·960·760·720 이 그대로 문턱이게.
  assert.match(auth, /gap: 16px; padding: 16px; \}/);
  assert.match(auth, /\.auth\.au-shell, \.auth\.au-boot \{ padding-top: 52px; \}/);
  assert.deepEqual([...new Set([...auth.matchAll(/@container auth ([^{]+?) \{/g)].map((m) => m[1]))].sort(),
    [`(max-height: ${720 - 68}px)`, `(max-height: ${760 - 68}px)`, `(max-width: ${1100 - 32}px)`, `(min-height: ${860 - 68}px)`, `(min-width: ${1440 - 32}px)`, `(min-width: ${1440 - 32}px) and (min-height: ${960 - 68}px)`].sort());
  const settings = readFileSync(new URL('../src/settingsPage.css', import.meta.url), 'utf8');
  assert.match(settings, /\.page\.settings \{ container: settings \/ inline-size;/);
  assert.match(settings, /\.page\.settings \{ padding: 12px;/); // 안쪽 너비 = 창 - 24
  assert.match(settings, new RegExp(`@container settings \\(max-width: ${1100 - 24}px\\)`));
});

test('책상 안쪽은 그리기를 가둬요: 목록을 여닫아 책상이 움직여도 안쪽 글의 자리를 다시 적지 않게', () => {
  assert.match(readFileSync(new URL('../src/home.css', import.meta.url), 'utf8'), /\.desk-content \{ position: relative;[^}]*overflow: auto; contain: paint; \}/);
});

test('글 줄마다 자리 계산을 끊어요: 옛 글을 위에 붙여도 아래 줄 안쪽까지 자리를 다시 적지 않게. 넘치는 동작 단추 창은 자르지 않아요', () => {
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.thread-inner > :is\(\.msg, \.decision, \.event-line\) \{ contain: layout style; \}/); // paint 를 넣으면 줄 위로 나오는 .msg-actions 가 잘려요
  assert.match(styles, /\.msg\[data-raised\] \{ z-index: 1; \}/); // 줄 아래로 넘쳐 뜨는 것이 다음 줄에 가리지 않게(mentionBelow.test.mjs)
});

test('CSS: 인용 문단 사이·제목 뒤 여백은 이름을 붙이기 전과 같은 자리에만, 같은 세기로 걸려요', () => {
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.ai-text\.chat-prose blockquote p:where\(\.md-qp\) \+ p \{ margin-top: \.35em; \}/); // 인용 안 목록 뒤 문단에는 걸리지 않게
  assert.match(styles, /\.ai-text\.chat-prose > :is\(h1, h2, h3, h4, h5, h6\):where\(\.md-h\) \+ \* \{ margin-top: \.4em; \}/); // 생각 칸 제목(.part-think-text … h)이 뒤에서 이기게
  assert.match(readFileSync(new URL('../src/lib/markdown.jsx', import.meta.url), 'utf8'), /<p key=\{`p\$\{i\}`\} className="md-qp">/);
});
