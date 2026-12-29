// 앱 전체 움직임 점검(2026-11): 다시 읽는 막대, 줄·탭 자리 옮김(FLIP), 새 탭·배지·상태 점, 누르기 반응
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { flipMoves } from '../src/lib/listMotion.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const cssFiles = () => readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.css'));
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const allCss = () => cssFiles().map((f) => stripComments(read(`src/${f}`))).join('\n');
const pos = (o) => new Map(Object.entries(o));

test('자리 옮김 계산: 옛 자리에서 새 자리까지의 거리, 처음 보이는 줄·1px 이하·너무 먼 줄은 뺌', () => {
  const prev = pos({ a: [0, 0], b: [0, 30], c: [0, 60], far: [0, 0] });
  const next = pos({ c: [0, 0], a: [0, 30], b: [0, 31], fresh: [0, 90], far: [0, 5000] });
  assert.deepEqual(flipMoves(prev, next, 800), [['c', 0, 60], ['a', 0, -30]]);
  // 앞 자리를 모르면(처음 그림·숨었다 다시 보임) 움직이지 않음
  assert.deepEqual(flipMoves(null, next), []);
  // 가로(탭을 닫아 옆 탭이 당겨짐)
  assert.deepEqual(flipMoves(pos({ t2: [120, 0] }), pos({ t2: [0, 0] })), [['t2', 120, 0]]);
});

test('자리 옮김 훅: 줄 차례가 바뀐 렌더에서만, 배치 위치(offset)로 재고, 토큰 길이·곡선, 움직임 줄이기·숨은 화면에서는 그대로', () => {
  const lib = read('src/lib/listMotion.js');
  assert.match(lib, /new Map\(\[\.\.\.nodes\]\.map\(\(\[k, n\]\) => \[k, \[n\.offsetLeft, n\.offsetTop\]\]\)\)/);
  assert.match(lib, /if \(lastOrder\.current === null \|\| lastOrder\.current === sig\) \{[^\n]*return; \}/);
  assert.match(lib, /if \(!enabled \|\| reduced\(\) \|\| document\.hidden\) return;/);
  assert.match(lib, /getPropertyValue\('--dur'\)/);
  assert.match(lib, /getPropertyValue\('--ease-out'\)/);
  // 쓰는 곳: 대화 목록·에이전트 목록(가상 목록은 전체 줄 차례로)·두 탭 줄
  assert.match(read('src/components/Sidebar.jsx'), /useFlip\(listRef, '\.room-row-wrap\[data-flip\]', 'data-flip', undefined, !motion\);/);
  assert.match(read('src/components/Home.jsx'), /useFlip\(box, '\.vrow\[data-vid\]', 'data-vid', items\.map\(\(it\) => it\.id\)\.join\('\\n'\), !motion\);/);
  assert.match(read('src/components/ChatDesk.jsx'), /useFlip\(content, '\.desk-tab-group\[data-flip\]', 'data-flip', undefined, visible\);/);
  assert.match(read('src/components/SessionDesk.jsx'), /useFlip\(tabBar, '\.desk-tab-group\[data-flip\]', 'data-flip', undefined, desk\.visible\);/);
});

test('에이전트 목록 다시 읽기: 사람이 기다리는 읽기만 머리 아래 막대, 창에 돌아옴·주기적·바뀜 알림·당겨서 새로 고침은 막대 없이', () => {
  const home = read('src/components/Home.jsx');
  assert.match(home, /const load = useCallback\(\(force = false, cached = false, quiet = false, pull = false\) => \{\n\s+if \(!quiet && !cached\) setReading\(true\);/);
  assert.match(home, /listRequest\.current = null;\n\s+setReading\(false\);/);
  assert.match(home, /if \(document\.hasFocus\(\)\) load\(false, false, true\);/);
  // D-08(2026-12-22 소유자): 앱에 돌아올 때마다 막대가 뜨지 않게. 막대는 목록 없이 처음 열 때만
  assert.match(home, /const onFocus = \(\) => load\(false, false, true\);\n\s+window\.addEventListener\('focus', onFocus\);/);
  assert.match(home, /if \(active\) load\(false, false, !!memo\.list\);/);
  assert.match(home, /void load\(false, cached, true\);/);
  // 2026-12-21 소유자: 목록 머리 아래 막대 대신 통합 검색창 아래 가장자리 막대 하나(lib/busyBar.js). 300ms 지연·500ms 최소는 TopBar 의 useShownWhile.
  // 당겨서 새로 고침의 읽기는 usePullRefresh 가 표를 올려요(놓으면 ↻ 는 바로 접힘). 위 막대가 없는 창(따로 띄운 창)만 머리 아래 예전 막대.
  assert.match(home, /useBusyHold\(hosted && loadShow\(\{ hasData: !!data, busy: reading \|\| \(!data && wanted\) \}\)\.bar\);/);
  assert.match(home, /\{!hosted && data && <div className=\{`load-bar\$\{headBar \? ' on' : ''\}`\} aria-hidden="true" \/>\}/);
  const motion = read('src/motion.css');
  assert.match(motion, /\.solo-list > \.load-bar \{ flex: none; margin: -2px 14px 0; z-index: 2; \}/);
  assert.doesNotMatch(motion, /top: 87px/);
  assert.match(motion, /\.tb-load:not\(\.on\)::after \{ animation-play-state: paused; \}/);
});

test('바뀌는 표시: 새 탭·배지·상태 점·확인 중 알약, 누르기 반응, 움직임 줄이기', () => {
  const motion = read('src/motion.css');
  assert.match(motion, /\.desk-tab-group \{ transition: background-color var\(--dur-fast\) var\(--ease-soft\), border-color var\(--dur\) var\(--ease-soft\), color var\(--dur-fast\) var\(--ease-soft\); \}/);
  assert.match(motion, /\.desk-tab-group\.tab-enter \{ animation: m-tab-in var\(--dur\) var\(--ease-out\) both; \}/);
  assert.match(motion, /\.chat-tab-badge \{ animation: m-badge var\(--dur\) var\(--ease-out\) both; \}/);
  assert.doesNotMatch(motion, /\.badge\.tick/); // 쓰는 곳이 없는 옛 규칙(배지 숫자는 interact.css 의 .num.tick)
  // 2026-11 불러오기 표시 통일: 확인 중 알약의 숨 쉬는 점을 작은 스피너로 바꿨어요(Settings.jsx 의 StatusPill).
  assert.doesNotMatch(motion, /pulse/);
  assert.match(read('src/dialogs/Settings.jsx'), /\{status\.checking \? <i className="spin sm" aria-hidden="true" \/> : <Dot tone=\{status\.tone\} \/>\}/);
  assert.match(motion, /\.solo-row:not\(\.editing\):active, \.solo-group:active, \.solo-platform:active, \.solo-more:active \{ transform: scale\(\.985\);/);
  // 튀는 곡선(1 을 넘는 cubic-bezier 의 y 값)은 쓰지 않음. 넘침은 작은 부품의 --spring* 토큰으로만(아래 시험)
  for (const m of allCss().matchAll(/cubic-bezier\(([^)]+)\)/g)) {
    const [, y1, , y2] = m[1].split(',').map(Number);
    assert.ok(y1 <= 1 && y2 <= 1 && y1 >= 0 && y2 >= 0, `튀는 곡선: ${m[0]}`);
  }
  // 새 탭만 떠오름: 그린 뒤 생긴 탭(lib/arrivals.js 로 가림)
  assert.match(read('src/components/SessionDesk.jsx'), /const tabArrival = useArrivals\(tabs\.map\(\(tab\) => tab\.id\), true\);/);
  assert.match(read('src/components/ChatDesk.jsx'), /\$\{tabArrival\(`\$\{pid\}:\$\{room\}`\) \? ' tab-enter' : ''\}/);
  // 배지는 처음 그릴 때가 아니라 그린 뒤 수가 바뀔 때만. 2026-12 부품 반응: 그린 뒤 생긴 배지는 톡(.pop), 바뀐 숫자는 아래에서 올라옴(.num.tick)
  const side = read('src/components/Sidebar.jsx');
  assert.match(side, /const firstUnread = useRef\(unread\);\n\s+const moved = useRef\(false\);\n\s+if \(unread !== firstUnread\.current\) moved\.current = true;[^\n]*\n\s+const tick = moved\.current;/);
  assert.match(side, /<span className=\{`badge\$\{firstUnread\.current \? '' : ' pop'\}`\}><span key=\{tick \? \(unread > 99 \? '99\+' : unread\) : 'n'\} className=\{`num\$\{tick \? ' tick' : ''\}`\}>/); // 99+ 뒤에는 보이는 글이 같아 다시 올라오지 않음
  // 확인하는 중 알약
  assert.match(read('src/dialogs/Settings.jsx'), /\{ text: '확인하는 중', tone: 'idle', checking: true \}/);
  // 움직임 줄이기: 누르기 줄어듦을 멈춤(전역 규칙은 styles.css 끝에서 스피너만 빼고 모두 멈춤)
  assert.match(motion, /@media \(prefers-reduced-motion: reduce\) \{\n  \.solo-row:active, \.solo-group:active, \.solo-platform:active, \.solo-more:active \{ transform: none; \}\n\}/);
  assert.match(read('src/styles.css'), /@media \(prefers-reduced-motion: reduce\) \{\n  \*:not\(\.spin\), \*::before, \*::after \{ animation-duration: \.01ms !important;/);
  // 2026-11 불러오기 표시 통일: 줄 위 빛 물결(solo-sheen)을 없앴어요. 빛 물결은 뼈대에만 쓰고 읽는 내용 위에는 흐르지 않아요.
  assert.doesNotMatch(read('src/components/Home.jsx'), /' reading'/);
  assert.doesNotMatch(motion, /solo-sheen|\.solo-list\.reading/);
});

// 2026-12 부품 반응(디자인 시안 ohabout-design.html): 넘치는 움직임은 작은 부품에만(docs/design/principles.md 8장).
// 48px 이하(고른 표시·스위치 손잡이·보내기 단추)는 --spring(넘침 4%), 24px 이하(반응·체크·배지 숫자·단추 안 끝남 표시)는 --spring-pop(넘침 12%).
// 창·옆 칸·설정 화면·메뉴 같은 큰 면은 쓰지 않아요. 쓰는 선택자는 아래 허용 목록에 든 작은 부품뿐이어야 해요.
// 선택자의 마지막 부분(대상 요소)이 허용한 작은 부품이어야 해요.
const last = (sel) => sel.split(/\s+|>/).filter(Boolean).pop();
const SPRING_OK = [
  (sel) => /^\.slide-thumb(\.[a-z-]+)*$/.test(last(sel)), // 고른 표시(lib/slideThumb.js)
  (sel) => /(^|\s)\.toggle[^\s]* i$/.test(sel), // 스위치 손잡이
  (sel) => /^\.send(\.[a-z-]+)*$/.test(last(sel)), // 보내기 단추(30px)
  (sel) => /^\.step-(knob|fill)$/.test(last(sel)), // 단계 막대의 손잡이(16px)·채움(4px 높이), ui/slide.css
];
const POP_PARTS = /^(\.(reaction|reaction-emoji|reaction-n|num|badge|rail-badge|chat-tab-badge|pick-box|mi-check|accent-swatch|btn-done|solo-cp)|input\[type="checkbox"\])([.:[][^\s]*)?$/;
const POP_OK = [(sel) => POP_PARTS.test(last(sel))]; // 반응·숫자·배지·체크·강조색 고리·단추 안 끝남 표시
const usesOf = (css, token) => {
  const out = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!new RegExp(`var\\(${token}\\)`).test(m[2])) continue;
    for (const sel of m[1].split(',').map((x) => x.trim()).filter(Boolean)) out.push(sel);
  }
  return out;
};

test('스프링 토큰: 시안과 같은 값, 넘침은 4%·12% 를 넘지 않음, 큰 면에는 쓰지 않음', () => {
  const motion = stripComments(read('src/motion.css'));
  const val = (name) => new RegExp(`${name}:\\s*([^;]+);`).exec(motion)?.[1].trim();
  assert.equal(val('--dur-spring'), '420ms');
  assert.equal(val('--dur-pop'), '480ms');
  const peak = (name) => Math.max(...val(name).replace(/^linear\(|\)$/g, '').split(',').map(Number));
  assert.ok(peak('--spring') > 1 && peak('--spring') <= 1.04, `--spring 넘침 ${peak('--spring')}`);
  assert.ok(peak('--spring-pop') > 1.1 && peak('--spring-pop') <= 1.13, `--spring-pop 넘침 ${peak('--spring-pop')}`);
  // linear() 곡선은 토큰 정의에만(규칙마다 따로 넘침을 만들지 않음)
  for (const f of cssFiles()) {
    const body = stripComments(read(`src/${f}`)).replace(/--spring(-pop)?:\s*linear\([^)]*\);/g, '');
    assert.doesNotMatch(body, /linear\(/, `${f}: 토큰 밖의 linear() 곡선`);
  }
  // 스프링 규칙은 interact.css 에만 모아요
  for (const f of cssFiles().filter((x) => x !== 'interact.css')) {
    const body = stripComments(read(`src/${f}`));
    assert.doesNotMatch(body, /var\(--(spring|spring-pop|dur-spring|dur-pop)\)/, `${f}: 스프링은 interact.css 에`);
  }
  // 고르는 부품의 공용 움직임(ui/slide.css, Mac·폰 공용)도 같은 허용 목록으로 봐요.
  const css = stripComments(read('src/interact.css')) + stripComments(read('src/ui/slide.css'));
  assert.ok(usesOf(css, '--spring').length >= 2 && usesOf(css, '--spring-pop').length >= 8, '허용 목록 검사가 실제 규칙을 봄');
  for (const sel of [...usesOf(css, '--spring'), ...usesOf(css, '--dur-spring')]) {
    assert.ok(SPRING_OK.some((ok) => ok(sel)), `--spring 은 48px 이하 부품에만: ${sel}`);
  }
  for (const sel of [...usesOf(css, '--spring-pop'), ...usesOf(css, '--dur-pop')]) {
    assert.ok(POP_OK.some((ok) => ok(sel)), `--spring-pop 은 24px 이하 부품에만: ${sel}`);
  }
  // 큰 면(창·메뉴·옆 칸·페이지·목록 칸·알림 줄 자체)은 스프링 금지
  for (const sel of [...usesOf(css, '--spring'), ...usesOf(css, '--spring-pop')]) {
    assert.doesNotMatch(last(sel), /^\.(modal|overlay|menu|pane|page|sidebar|solo-list|toast|palette|set-body)(?![-\w])/, `큰 면에 스프링: ${sel}`);
  }
  // 불러오는 차례: motion.css 다음, loading.css 앞(같은 이름의 옛 정의를 이 파일이 이김)
  const main = read('src/main.jsx');
  assert.ok(main.indexOf("import './motion.css';") < main.indexOf("import './interact.css';"));
});
