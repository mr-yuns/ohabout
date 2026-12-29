// 불러오기·처리 중 표시 규칙(lib/loadPhase.js)과 공용 모양(loading.css)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHOW_DELAY_MS, SHOW_MIN_MS, SHOWN_IDLE, loadIndicator, shownWhile } from '../src/lib/loadPhase.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// 입력(켜짐/꺼짐)을 시각 순서대로 넣고 마지막 상태를 돌려줘요.
const run = (steps, opts = {}) => steps.reduce((s, [now, active]) => shownWhile(s, { active, now, ...opts }), SHOWN_IDLE);

test('기본 시간: 지연 300ms·최소 500ms', () => {
  assert.equal(SHOW_DELAY_MS, 300);
  assert.equal(SHOW_MIN_MS, 500);
});

test('지연 안에 끝나면 끝까지 보이지 않음', () => {
  const on = shownWhile(SHOWN_IDLE, { active: true, now: 1000 });
  assert.equal(on.shown, false);
  assert.equal(on.wakeAt, 1300, '300ms 뒤에 다시 보면 됨');
  const early = shownWhile(on, { active: true, now: 1299 });
  assert.equal(early.shown, false);
  const off = shownWhile(early, { active: false, now: 1250 });
  assert.deepEqual(off, SHOWN_IDLE, '꺼지면 바로 처음 상태, 깨울 일도 없음');
});

test('지연이 지나면 보이고, 보였으면 꺼져도 최소 500ms 남음', () => {
  const shown = run([[1000, true], [1300, true]]);
  assert.equal(shown.shown, true);
  assert.equal(shown.shownSince, 1300);
  assert.equal(shown.wakeAt, null, '켜져 있는 동안은 깨울 일 없음');
  const off = shownWhile(shown, { active: false, now: 1400 });
  assert.equal(off.shown, true, '100ms 만에 끝나도 남음');
  assert.equal(off.wakeAt, 1800, '보인 때부터 500ms');
  const still = shownWhile(off, { active: false, now: 1799 });
  assert.equal(still.shown, true);
  assert.deepEqual(shownWhile(still, { active: false, now: 1800 }), SHOWN_IDLE);
  // 오래 보였으면 꺼지자마자 사라짐
  assert.deepEqual(run([[1000, true], [1300, true], [2500, false]]), SHOWN_IDLE);
});

test('늦게 불러도 지난 시간으로 판단(지연을 넘긴 첫 확인에서 바로 보임)', () => {
  const s = run([[1000, true], [1900, true]]);
  assert.equal(s.shown, true);
  assert.equal(s.shownSince, 1900, '보이기 시작한 때는 실제로 보인 때');
});

test('다시 켜짐: 남아 있는 동안 다시 켜지면 지연 없이 이어 보이고, 다 사라진 뒤면 지연부터 다시 셈', () => {
  // 보였다가 꺼져 남아 있는 동안 다시 켜짐 → 그대로 보임
  const again = run([[1000, true], [1300, true], [1350, false], [1400, true]]);
  assert.equal(again.shown, true);
  assert.equal(again.shownSince, 1300, '최소 시간은 처음 보인 때부터');
  assert.equal(again.wakeAt, null);
  // 그 뒤 다시 꺼지면 처음 보인 때부터 500ms 까지만
  const off = shownWhile(again, { active: false, now: 1500 });
  assert.equal(off.shown, true);
  assert.equal(off.wakeAt, 1800);
  // 사라진 뒤 다시 켜지면 지연부터 다시
  const fresh = run([[1000, true], [1300, true], [2000, false], [2100, true]]);
  assert.equal(fresh.shown, false);
  assert.equal(fresh.wakeAt, 2400);
  // 지연 안에 껐다 켜면 지연을 새로 셈(빠른 일이 이어져도 깜빡이지 않음)
  const flicker = run([[1000, true], [1200, false], [1250, true], [1500, true]]);
  assert.equal(flicker.shown, false);
  assert.equal(flicker.wakeAt, 1550);
});

test('지연·최소 시간을 바꿀 수 있음(단추처럼 바로 켜기: 지연 0)', () => {
  const now = shownWhile(SHOWN_IDLE, { active: true, now: 1000, delay: 0, min: 400 });
  assert.equal(now.shown, true);
  const off = shownWhile(now, { active: false, now: 1100, delay: 0, min: 400 });
  assert.equal(off.wakeAt, 1400);
  assert.equal(shownWhile(undefined, { active: false, now: 0 }).shown, false, '이전 상태가 없어도 됨');
});

test('우선순위 표: 한 영역에 표시 하나', () => {
  const cases = [
    // [입력, 기대]
    [{}, 'skeleton'],
    [{ hasData: false, refreshing: true }, 'skeleton'],
    [{ hasData: false, failed: true }, 'error'],
    [{ hasData: false, failed: true, pullBusy: true }, 'error'],
    [{ hasData: true, failed: true }, 'none'],
    [{ hasData: true, failed: true, refreshing: true }, 'bar'],
    [{ hasData: true, pullBusy: true }, 'pull'],
    [{ hasData: true, pullBusy: true, refreshing: true }, 'pull'],
    [{ hasData: false, pullBusy: true }, 'pull'],
    [{ hasData: true, refreshing: true }, 'bar'],
    [{ hasData: true, refreshing: true, offline: true }, 'none'],
    [{ hasData: true, offline: true }, 'none'],
    [{ hasData: true }, 'none'],
  ];
  for (const [input, want] of cases) assert.equal(loadIndicator(input), want, JSON.stringify(input));
  assert.equal(loadIndicator(), 'skeleton');
});

test('폰도 그대로 가져다 씀: 브라우저·Electron 전용 API 에 기대지 않음', () => {
  const src = read('../src/lib/loadPhase.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(src, /\b(window|document|navigator|localStorage|matchMedia|room|roomBridge|require)\b/);
  assert.match(src, /^import \{ useLayoutEffect, useRef, useState \} from 'react';$/m);
});

test('공용 모양(loading.css): 표시 넷과 키프레임 여섯, 움직임 줄이기에서 스피너는 멈춘 점 셋, 두 앱이 불러옴', () => {
  const css = read('../src/loading.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.deepEqual([...css.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]), ['spin', 'work-o', 'load-bar', 'sk-sheen', 'ai-shimmer', 'ai-shimmer-text']); // 반짝 글씨는 띠와 그 안의 글이 짝으로 움직여요, work-o 는 일하는 중 O 고리
  assert.match(css, /animation: spin \.8s steps\(48\) infinite;/); // 초당 60번만 바뀌게(120Hz 화면에서 창 전체 다시 내보내기를 반으로)
  assert.match(css, /\.spin\.sm \{ --spin-s: 12px; --spin-w: 1\.5px; \}/);
  assert.match(css, /\.spin\.md \{ --spin-s: 16px; --spin-w: 2px; \}/);
  assert.match(css, /\.spin\.lg \{ --spin-s: 22px; --spin-w: 2\.5px; \}/);
  assert.match(css, /\.spin\.accent \{ color: var\(--accent\); \}/);
  assert.match(css, /\.load-bar\.on \{ opacity: 1; \}/);
  assert.match(css, /animation-delay: calc\(300ms \+ var\(--sk-i, 0\) \* 110ms\);/, '뼈대 빛 물결은 300ms 뒤부터');
  // 빛은 덩어리보다 분명히 밝게: 기본 빛은 --chip 에 흰색을 섞고(밝은 85%·어두운 14%), 예전처럼 거의 같은 --line-soft 를 쓰지 않아요.
  assert.doesNotMatch(css, /--line-soft/);
  assert.match(css, /--sk-glow: color-mix\(in srgb, var\(--chip\), #fff 85%\);/);
  assert.match(css, /:root\[data-theme="dark"\] \.sk \{ --sk-glow: color-mix\(in srgb, var\(--chip\), #fff 14%\); \}/);
  // 움직임 줄이기: 두 방식 모두에서 모두 멈춤
  // 2026-11 Mac 작업(M-7·M-9·M-10)으로 아이콘·단추를 돌리던 옛 .spin 을 없애, 막아 두던 :where(:not(button, svg))를 지웠어요.
  assert.doesNotMatch(css, /:where\(:not\(button, svg\)\)/);
  assert.match(css, /\n\.spin \{\n  --spin-s: 16px;/);
  const media = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  // 2026-12-17 소유자 결정: 움직임 줄이기에서는 스피너도 멈추고, 같은 자리에 멈춘 점 셋(…)을 그려 '일하는 중'은 읽히게 해요.
  assert.match(media, /\n  \.spin \{ animation: none !important; \}/);
  assert.match(media, /html\[data-reduced-motion\] \.spin \{ animation: none !important; \}/);
  for (const sel of [/\n {2}\.spin:not\(\.icon-spin\) \{/, /html\[data-reduced-motion\] \.spin:not\(\.icon-spin\) \{/]) {
    const at = media.search(sel);
    assert.ok(at > 0, sel);
    const rule = media.slice(at, media.indexOf('}', at + 5));
    assert.match(rule, /border: 0;/, '도는 호(테두리) 대신');
    assert.match(rule, /radial-gradient\(circle closest-side, currentColor [^)]*\) 0 50% \/ 33\.334% 100% repeat-x;/, '같은 칸에 점 셋, 글자색');
  }
  assert.doesNotMatch(media, /animation-iteration-count: infinite/);
  assert.match(media, /\n  \.ai-shimmer-band \{ display: none; \}/);
  assert.match(media, /:where\(html\[data-reduced-motion\]\) \.ai-shimmer-band \{ display: none; \}/);
  for (const sel of ['\\.sk::after', '\\.load-bar::after']) { // 뼈대 빛 띠는 ::after(transform) 라 거기서 멈춰요
    assert.match(media, new RegExp(`\\n  ${sel} \\{ animation: none;`), `@media ${sel}`);
    assert.match(media, new RegExp(`:where\\(html\\[data-reduced-motion\\]\\) ${sel} \\{ animation: none;`), `폰 ${sel}`);
  }
  // 색은 두 앱에 모두 있는 토큰만
  const macTokens = read('../src/styles.css') + read('../src/motion.css') + read('../src/theme/tokens.css');
  const phoneTokens = read('../../mobile/src/mobile.css') + read('../../mobile/src/ui/motion.css') + read('../src/theme/tokens.css');
  for (const t of new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))) {
    // --sk-base·--sk-shine 은 쓰는 쪽이 줄 수 있는 덩어리·빛 색, --sk-glow 는 .sk 안에서 정하는 기본 빛이에요(없으면 --chip·--ink 로 만들어요).
    // 2026-11: 예전 기본 빛(--line-soft)이 덩어리(--chip)와 거의 같아 빛 물결이 보이지 않아 더했어요.
    // --wo-r·--wo-d 는 .spin.work 안에서 정하는 고리 반지름·점 지름, --a·--k·--dl 은 WorkSpin 이 점마다 주는 각도·흩어짐·늦춤이에요.
    if (['--spin-s', '--spin-w', '--sk-i', '--ease-soft', '--sk-base', '--sk-shine', '--sk-glow', '--wo-r', '--wo-d', '--a', '--k', '--dl'].includes(t)) continue;
    assert.match(macTokens, new RegExp(`${t}:`), `Mac 에 ${t}`);
    assert.match(phoneTokens, new RegExp(`${t}:`), `폰에 ${t}`);
  }
  // Mac 은 같은 이름 옛 정의(motion.css 의 load-bar)보다 뒤에, 폰은 mobile.css 뒤·ui/motion.css 앞에 불러옴
  const mac = read('../src/main.jsx');
  assert.ok(mac.indexOf("import './motion.css';") < mac.indexOf("import './loading.css';"));
  const phone = read('../../mobile/src/main.jsx');
  const at = phone.indexOf("import '@app/loading.css';");
  assert.ok(phone.indexOf("import './mobile.css';") < at && at < phone.indexOf("import './ui/motion.css';"));
});
