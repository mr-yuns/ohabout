// 채널·다이렉트 메시지 목록의 글씨는 에이전트 목록(ui/tasks.css)과 같은 공통 글씨 단계(--fs-*)를 써요.
// 픽셀 값으로 박으면 화면마다 크기가 달라지고, 폰의 기본 글씨 크기(rem)를 따라 함께 움직이지 않아요(사용자 확정: 에이전트 목록 크기가 기준).
// 물음표 같은 장식 글자만 빼요. 검색·입력칸과 그 안내 글도 같은 단계를 써요(포커스 때 확대는 focusZoom.js 가 막음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = (rel) => readFileSync(new URL(`../src/ui/${rel}`, import.meta.url), 'utf8');
// 주석을 지우고 규칙 하나씩(선택자 { … }) 나눠 font-size·font 축약의 px 값을 찾아요(한 줄에 규칙이 여럿이어도).
const pxSizes = (src) => [...src.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .flatMap(([, sel, body]) => [...body.matchAll(/font(?:-size)?:[^;]*?(\d*\.?\d+)px/g)].map((m) => `${sel.trim()} ${m[1]}px`));
const ALLOWED = [/\.home-q-mark /, /\.home-group \.room-row \.avatar\.lg /];

test('채널·다이렉트 메시지 목록 글씨는 픽셀 값이 아니라 공통 글씨 단계를 써요', () => {
  const left = [...pxSizes(css('home.css')), ...pxSizes(css('chatsFidelity.css')), ...pxSizes(css('sidePanel.css'))].filter((s) => !ALLOWED.some((re) => re.test(s)));
  assert.deepEqual(left, []);
});

test('목록 줄의 이름·미리보기·시각은 에이전트 목록의 제목·보조 줄·시각과 같은 단계예요', () => {
  const tasks = css('tasks.css');
  const home = css('home.css');
  const step = (src, sel) => {
    const v = new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*font-size:\\s*(var\\(--fs-[a-z0-9]+\\))`).exec(src)?.[1];
    assert.ok(v, `${sel} 의 글씨 단계를 찾지 못했어요(선택자가 바뀌었으면 시험도 고쳐 주세요)`);
    return v;
  };
  assert.equal(step(home, '.home-screen .home-group .room-name'), step(tasks, '.task-text strong'));
  assert.equal(step(home, '.home-screen .home-group .room-preview'), step(tasks, '.task-text small'));
  assert.equal(step(home, '.home-screen .home-group .room-when'), step(tasks, '.task-trailing'));
  assert.equal(step(home, '.home-ask-main .task-text strong'), step(tasks, '.task-text strong'));
});

// 입력칸(쓰는 글·안내 글)은 글씨 크기 설정(작게·보통·크게)과 iOS 기본 글씨를 함께 따라, 목록 이름 줄과 같은 크기로 보여요.
test('입력칸과 검색 칸 글씨는 픽셀로 박거나 16px 아래를 막지 않고 목록 이름 줄과 같은 단계예요', async () => {
  const { readdirSync } = await import('node:fs');
  const files = ['../mobile.css', ...readdirSync(new URL('../src/ui/', import.meta.url)).filter((f) => f.endsWith('.css'))];
  const fieldRule = /(^|[\s,>(])(input|textarea|select)\b|\.(memo-input|m-find|m-in|ms-field|ms-cancel|search|accent-hex|ak-handoff|invite-field|composer-wait-text)\b/;
  const bad = files.flatMap((f) => [...css(f).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(([, sel, body]) => fieldRule.test(sel) && /font(?:-size)?:[^;]*(\d+(?:\.\d+)?px|max\(16px)/.test(body))
    .map(([, sel]) => `${f} ${sel.trim()}`));
  assert.deepEqual(bad, []);
  // 입력칸 글자는 --fs-input(1rem) 하나(SPEC 2.3): 글씨 크기 설정을 따르고, 16px 아래로 내려가 iOS 가 화면을 확대하지 않게
  assert.match(css('../mobile.css'), /--fs-input: 1rem;/);
  assert.match(css('../mobile.css'), /input, textarea, select \{[^}]*font-size: var\(--fs-input\)/);
  assert.match(css('home.css'), /\.memo-input \{[^}]*font-size: var\(--fs-input\)/);
  // 홈 맨 위 찾기 칸은 머리의 🔍 아이콘으로 바뀌었어요(B2)
  assert.doesNotMatch(css('home.css'), /\.m-find\b/);
});

test('내 메모 쓰기 칸은 채널 입력칸 모양: 알약 칸 안 오른쪽 둥근 [저장], 글이 있을 때만 눌려요', () => {
  const src = readFileSync(new URL('../src/ui/HomeMemo.jsx', import.meta.url), 'utf8');
  assert.match(src, /<div className="composer-field memo-field">\s*<AutoTextarea className="memo-input" rows=\{1\}/);
  assert.match(src, /<Busy className=\{`composer-send memo-save\$\{text\.trim\(\) \? ' ready' : ''\}`\} disabled=\{!text\.trim\(\)\} aria-label=\{t\('common\.save'\)\}/);
  assert.doesNotMatch(src, /memo-new-foot/);
  assert.match(css('home.css'), /\.memo-new \{ --composer-control: clamp\(44px, 2\.75rem, 56px\);/);
  // 칸 안 글은 채널 입력칸 글과 같은 자리·줄 간격
  assert.match(css('home.css'), /\.memo-input \{[^}]*padding: 8px 4px 8px 12px;[^}]*line-height: var\(--lh-long\)/);
});


test('폰 화면 글자 크기는 기기 기본 글씨와 함께 바뀌어요', async () => {
  const { readdirSync } = await import('node:fs');
  const files = ['../mobile.css', ...readdirSync(new URL('../src/ui/', import.meta.url)).filter((f) => f.endsWith('.css'))];
  // 자리가 정해진 그림 위 배지, 고리 안 숫자만 기기 글씨를 따르다가 상한에서 멈춰요(iOS 탭 막대와 같은 방식, DP-115)
  const CAPPED = /^\.(tab-badge|icon-badge|usage-ring > span|usage-ring\.full > span) \d+px$/;
  assert.deepEqual(files.flatMap((f) => pxSizes(css(f)).filter((rule) => !CAPPED.test(rule)).map((rule) => f + ' ' + rule)), []);
  for (const sel of ['.tab-badge', '.icon-badge']) assert.match(css('../mobile.css'), new RegExp(`\\n${sel.replace('.', '\\.')} \\{[^}]*font-size: min\\(var\\(--fs-`), sel);
});
