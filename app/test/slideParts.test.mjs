// 고르는 부품의 공용 움직임(ui/slide.jsx·ui/slide.css, Mac·폰 공용, 2026-12).
// 소유자: "모델·추론 강도를 고를 때 고른 표시가 툭 옮겨 가요. 밝기처럼 고른 바탕이 옆으로 미끄러지게, Mac·폰 모두 같게."
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-slide-parts-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const read = (p) => fs.readFileSync(src(p), 'utf8');
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, `export { SLIDE_ITEM, SlideGroup, StepRange } from ${JSON.stringify(src('ui/slide.jsx'))};`);
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;
const draw = (node) => renderToStaticMarkup(node);

test('SlideGroup: 묶음에 slide-group·모양 클래스, 나머지 속성은 그대로, 고른 항목 선택자는 표시 자신을 빼요', () => {
  const html = draw(h(m.SlideGroup, { className: 'svc-filters', role: 'radiogroup', 'aria-label': 'x' }, h('button', { className: 'on', role: 'radio', 'aria-checked': true }, 'a')));
  assert.match(html, /^<div class="slide-group slide-fill svc-filters" role="radiogroup" aria-label="x">/);
  assert.match(draw(h(m.SlideGroup, { as: 'span', variant: 'ring' })), /^<span class="slide-group slide-ring"><\/span>$/);
  // 켜진 표시도 .on 을 가져서, 고른 항목 선택자가 표시를 고르면 표시가 제 자리를 재요
  assert.match(m.SLIDE_ITEM, /^:scope > :is\(\.on, \[aria-checked="true"\], \[aria-selected="true"\]\):not\(\.slide-thumb\)$/);
});

test('StepRange: 보이는 길·채움·손잡이는 따로, 기본 range 는 누르기만, --fill 은 고른 단계의 비율', () => {
  const calls = [];
  const html = draw(h(m.StepRange, { value: 2, max: 4, onChange: (i) => calls.push(i), 'aria-label': '추론 강도', 'aria-valuetext': '높음' }));
  assert.match(html, /^<div class="step-range" style="--fill:0\.5">/);
  assert.match(html, /<span class="step-track" aria-hidden="true"><span class="step-fill"><\/span><\/span><span class="step-lane" aria-hidden="true"><i class="step-knob"><\/i><\/span>/);
  assert.match(html, /<input type="range" min="0" max="4" step="1" aria-label="추론 강도" aria-valuetext="높음" value="2"\/>/);
  assert.match(draw(h(m.StepRange, { value: 0, max: 3, noThumb: true, dim: true, onChange() {} })), /class="step-range dim no-thumb" style="--fill:0"/);
  assert.match(draw(h(m.StepRange, { value: 0, max: 0, onChange() {} })), /style="--fill:0"/, '단계 하나뿐이면 0');
});

test('공용 CSS: 표시·손잡이·채움은 같은 스프링(--dur-spring·--spring), 움직임 줄이기면 바로', () => {
  const css = read('ui/slide.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.slide-thumb \{[^}]*transition: transform var\(--dur-spring\) var\(--spring\), width var\(--dur-spring\) var\(--spring\), height var\(--dur-spring\) var\(--spring\), opacity var\(--dur-fast\) var\(--ease-soft\);/);
  // 손잡이는 너비 0 인 점을 left 로 옮겨요(길 너비 막대를 transform 으로 밀면 바깥으로 넘쳐 폰 시트가 옆으로 밀렸어요)
  assert.match(css, /\.step-knob \{[^}]*left: calc\(var\(--fill, 0\) \* 100%\); top: 0; width: 0; height: 0; transition: left var\(--dur-spring\) var\(--spring\);/);
  assert.doesNotMatch(css, /\.step-knob \{[^}]*transform/);
  assert.match(css, /\.step-fill \{[^}]*transition: width var\(--dur-spring\) var\(--spring\);/);
  // 기본 range 의 손잡이는 움직임을 줄 수 없어 투명하게(누르는 자리만)
  assert.match(css, /\.step-range input\[type=range\]::-webkit-slider-thumb \{[^}]*background: transparent; box-shadow: none;/);
  // iOS 가 기본 손잡이 자리에 흰 상자를 그리지 않게 range 자체를 숨겨요(누르기·끌기·키보드는 그대로)
  assert.match(css, /\.step-range input\[type=range\] \{[^}]*opacity: 0;/);
  // 표시가 켜지면 고른 항목의 원래 바탕(fill·seat)·고리(ring)는 지워 두 번 그리지 않음
  assert.match(css, /\.slide-group:is\(\.slide-fill, \.slide-seat\):has\(> \.slide-thumb\.on\) > :is\(\.on, \[aria-checked="true"\], \[aria-selected="true"\]\):not\(\.slide-thumb\) \{ background: transparent; box-shadow: none; \}/);
  assert.match(css, /\.slide-group\.slide-ring:has\(> \.slide-thumb\.on\) > :is\(\.on, \[aria-checked="true"\], \[aria-selected="true"\]\):not\(\.slide-thumb\) \{ border-color: transparent; box-shadow: none; \}/);
  // 움직임 줄이기: Mac 시스템 설정과 폰 html[data-reduced-motion] 둘 다
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.step-fill, \.step-knob, \.toggle i, \.switch::after \{ transition: none !important; \}\n\}/);
  assert.match(css, /:where\(html\[data-reduced-motion\]\) :is\(\.step-fill, \.step-knob, \.toggle i\), :where\(html\[data-reduced-motion\]\) \.switch::after \{ transition: none !important; \}/);
  assert.match(read('lib/slideThumb.js'), /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches \|\| document\.documentElement\.hasAttribute\('data-reduced-motion'\)/);
});

test('Mac·폰이 같은 부품과 같은 CSS 를 불러요', () => {
  assert.match(read('ui.jsx'), /export \{ SLIDE_ITEM, SlideGroup, StepRange \} from '\.\/ui\/slide\.jsx';/);
  assert.match(fs.readFileSync(new URL('../../mobile/src/ui/parts.jsx', import.meta.url), 'utf8'), /export \{ SLIDE_ITEM, SlideGroup, StepRange \} from '@app\/ui\/slide\.jsx';/);
  const main = read('main.jsx');
  assert.ok(main.indexOf("import './interact.css';") < main.indexOf("import './ui/slide.css';"), 'Mac: 묶음 모양(interact.css) 다음');
  const phone = fs.readFileSync(new URL('../../mobile/src/main.jsx', import.meta.url), 'utf8');
  assert.ok(phone.indexOf("import './ui/motion.css';") < phone.indexOf("import '@app/ui/slide.css';"), '폰: 움직임 토큰(ui/motion.css) 다음');
  // 이 파일은 Mac 전용 모듈을 부르지 않아요(폰 묶음에 끌려 들어가지 않게)
  assert.deepEqual([...read('ui/slide.jsx').matchAll(/from '([^']+)'/g)].map((x) => x[1]), ['react', '../lib/slideThumb.js']);
});

// 소유자: "추론 강도를 고를 때 손잡이가 툭 옮겨 가요." 기본 range 의 손잡이는 움직임을 줄 수 없어 StepRange 로 그려요.
test('AI 설정의 추론 강도 막대는 StepRange(손잡이·채움이 미끄러짐), 옛 range 손잡이 CSS 는 없음', () => {
  // 막대는 입력칸 칩이 여는 모델·추론 강도 칸(AiOptionsPanel.jsx)에 있어요
  const panel = read('components/AiOptionsPanel.jsx');
  const bar = panel.slice(panel.indexOf('export function EffortBar'), panel.indexOf('export default function AiOptionsPanel'));
  assert.ok(bar.length > 0);
  assert.match(bar, /<StepRange value=\{idx\} max=\{steps\.length - 1\} aria-label=\{label\}/);
  assert.doesNotMatch(bar, /dim=|effort-reset/, '"기본값" 흐림·[기본값으로] 없음(2026-12-18)');
  assert.match(bar, /noThumb=\{!value\}/, '플랫폼이 쓰는 단계를 모르면 손잡이 없이(단계를 지어내지 않음)');
  assert.match(bar, /onChange=\{\(i\) => onChange\(effortAt\(steps, i\), true\)\}/);
  assert.match(bar, /onPointerUp=\{\(e\) => !stored && onChange\(effortAt\(steps, e\.currentTarget\.value\)\)\}/, '고르지 않은 채 맨 위 단계 자리를 눌러도 그 단계를 저장');
  assert.doesNotMatch(bar, /<input type="range"/);
  assert.doesNotMatch(read('styles.css'), /\.effort-slider[^{]*::-webkit-slider-thumb|--fill-w/);
});

test('Mac 분할·탭 묶음: 고른 칸 받침·밑줄 하나가 미끄러지고(SlideGroup), 모양은 원래 고른 칸 그대로', () => {
  const comp = (p) => read(`components/${p}`);
  assert.match(comp('Onboarding.jsx'), /<SlideGroup className="seg" variant="seat" role="radiogroup">\{\[\[false,/);
  assert.match(comp('Onboarding.jsx'), /<SlideGroup className="seg" variant="seat" role="radiogroup">\{HOURS\.map\(/);
  assert.match(comp('Composer.jsx'), /<SlideGroup className="mini-seg kind-pick" role="radiogroup"/);
  assert.match(comp('Composer.jsx'), /<SlideGroup className="mini-seg due-pick" role="group"/);
  assert.match(comp('ServiceBots.jsx'), /<SlideGroup className="svc-tabs" variant="line" line=\{2\} role="tablist"/);
  assert.match(comp('ServiceBotTriggers.jsx'), /<SlideGroup className="svc-filters" role="radiogroup"/);
  assert.match(comp('ServiceBotTriggers.jsx'), /<SlideGroup className="svc-subtabs" role="tablist">/);
  assert.match(comp('ServiceBotGoogle.jsx'), /<SlideGroup className="gg-modes" role="radiogroup"/);
  // 폰과 같이 쓰는 게임 부품은 Mac 전용 ui.jsx 대신 공용 파일에서
  assert.match(comp('GameSpeed.jsx'), /import \{ SlideGroup \} from '\.\.\/ui\/slide\.jsx';/);
  assert.match(comp('GameSpeed.jsx'), /<SlideGroup as="span" className=\{`speed-pick/);
  assert.match(comp('WordGames.jsx'), /import \{ SlideGroup \} from '\.\.\/ui\/slide\.jsx';/);
  assert.match(comp('WordGames.jsx'), /<SlideGroup className="word-seg" role="radiogroup"/);
  // 받침 모양 = 원래 고른 칸(.on)
  const svc = read('components/serviceBots.css');
  assert.match(svc, /\.svc-filter\.on \{ background: var\(--surface\);[^}]*box-shadow: var\(--shadow-soft\); \}\n\.svc-filters \{ --slide-bg: var\(--surface\); --slide-shadow: var\(--shadow-soft\); --slide-radius: var\(--r-chip\); \}/);
  assert.match(svc, /\.gg-mode\.on \{[^}]*box-shadow: 0 1px 2px rgb\(0 0 0 \/ 0\.08\); \}\n\.gg-modes \{ --slide-bg: var\(--surface\); --slide-shadow: 0 1px 2px rgb\(0 0 0 \/ 0\.08\); --slide-radius: var\(--r-chrome\); \}/);
  assert.match(svc, /\.svc-tabs:has\(> \.slide-thumb\.on\) > \.svc-tab\.on::after \{ display: none; \}/, '밑줄이 켜지면 탭의 원래 밑줄은 지움');
  assert.match(read('styles.css'), /\.mini-seg \{ --slide-bg: var\(--seg-on\); --slide-shadow: var\(--shadow-soft\); --slide-radius: var\(--r-chip\); \}/);
});

// 소유자가 예로 든 설정 › 화면 › 밝기: 고른 타일의 고리가 옆으로 미끄러져요. 카드 고르기는 모두 같은 움직임(고리 하나, 카드 위).
test('Mac 카드 고르기: 고른 카드의 강조 고리 하나가 미끄러지고(SlideGroup ring), 고리 모양은 원래 고른 카드 그대로', () => {
  const comp = (p) => read(p);
  assert.match(comp('dialogs/Settings.jsx'), /<SlideGroup className="set-ttiles set-modes" variant="ring" role="radiogroup" aria-label=\{t\('settings\.appearance\.mode'\)\}>/);
  assert.match(comp('dialogs/Settings.jsx'), /<SlideGroup className="set-ttiles" variant="ring" role="radiogroup" aria-label=\{t\('settings\.language\.title'\)\}>/);
  assert.match(comp('components/Onboarding.jsx'), /<SlideGroup className="ttiles" variant="ring">\{MODES\.map\(/);
  // 승인 방식(four)은 대화 칩으로 옮겨 누가 부를 수 있나(three) 하나만 남아요(2026-12-16)
  assert.equal((comp('components/ServiceBotSettings.jsx').match(/<SlideGroup className="svc-choices (four|three)" variant="ring" role="radiogroup"/g) || []).length, 1);
  assert.match(comp('components/ServiceBotGithub.jsx'), /<SlideGroup className="gh-who" variant="ring" role="radiogroup"/);
  assert.match(comp('components/ServiceBotDialogs.jsx'), /<SlideGroup className="svc-tmpl-pick" variant="ring" role="radiogroup"/);
  assert.match(comp('components/Message.jsx'), /<SlideGroup className="decision-ai-outcomes" variant="ring" role="radiogroup"/);
  assert.match(comp('components/Presets.jsx'), /<SlideGroup className="preset-grid" variant="ring" role="radiogroup"/);
  assert.match(read('settingsPage.css'), /\.set-ttile\.on \{ border-color: var\(--accent\); box-shadow: var\(--ring\);[^}]*\}\n[^\n]*\n\.set-ttiles \{ --slide-ring: inset 0 0 0 1px var\(--accent\), var\(--ring\); --slide-radius: var\(--r-ctl\); \}/);
  assert.match(read('components/serviceBots.css'), /\.svc-choices \{ --slide-ring: inset 0 0 0 2px var\(--accent\); --slide-radius: var\(--r-ctl\); \}/);
  // 고리는 카드 위에(카드가 제 바탕을 가짐), 옅은 강조 바탕은 카드에 남음
  const css = read('ui/slide.css');
  assert.match(css, /\.slide-thumb\.ring \{ z-index: 1; background: transparent;/);
});

test('Mac 칩 거르기 줄: 묶음 칩·작업 이어 가기 플랫폼 칩도 고른 칩 받침 하나가 미끄러짐', () => {
  assert.match(read('components/Sidebar.jsx'), /<SlideGroup ref=\{strip\} className="side-groups c-groups" item="\.c-gchip\.on" data-fade=\{fade \|\| undefined\} role="group"/);
  assert.match(read('components/WorkspacePanel.jsx'), /<SlideGroup className="adopt-plats solo-strip-sc" role="group"/);
  const css = read('chatFidelity.css');
  assert.match(css, /\.c-groups \{ --slide-bg: var\(--tray-on\); --slide-shadow: var\(--tray-on-shadow\); --slide-radius: var\(--r-ctl\); \}/);
  assert.match(css, /\.c-groups:has\(> \.slide-thumb\.on\) \.c-gchip\.on \{ background: transparent; box-shadow: none; \}/);
});
