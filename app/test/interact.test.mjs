// 부품 반응(2026-12, 디자인 시안 ohabout-design.html): 반응·배지 숫자·체크·보내기·처리 끝남·말풍선 이어 보기·단축키 글쇠·알림 줄·펼치는 칸
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitKeys, tipWarm, TIP_WARM_MS } from '../src/lib/tip.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('src/interact.css');

test('단축키 글을 키마다 나눔: 바꿈 키·↵ 는 한 글자씩, Ctrl·이름 키는 한 덩어리', () => {
  assert.deepEqual(splitKeys('⌘K'), ['⌘', 'K']);
  assert.deepEqual(splitKeys('⌘⇧H'), ['⌘', '⇧', 'H']);
  assert.deepEqual(splitKeys('⌘⇧Enter'), ['⌘', '⇧', 'Enter']);
  assert.deepEqual(splitKeys('Ctrl↵'), ['Ctrl', '↵']);
  assert.deepEqual(splitKeys('⌘↵'), ['⌘', '↵']);
  assert.deepEqual(splitKeys(''), []);
});

test('말풍선 이어 보기: 다른 말풍선이 떠 있거나 방금(350ms 안) 닫혔으면 바로, 아니면 0.2초 기다림', () => {
  assert.equal(tipWarm(-Infinity, 1000, 0), false);
  assert.equal(tipWarm(900, 1000, 0), true);
  assert.equal(tipWarm(1000 - TIP_WARM_MS - 1, 1000, 0), false);
  assert.equal(tipWarm(-Infinity, 1000, 1), true);
  const ui = read('src/ui.jsx');
  assert.match(ui, /setWarm\(now\);\n\s+timer\.current = setTimeout\(\(\) => \{ if \(!behindDialog\(box\.current\)\) setOpen\(true\); \}, now \? 0 : delay\);/);
  assert.match(ui, /className=\{`tip\$\{warm \? ' warm' : ''\}`\}/);
  assert.match(css, /\.tip\.warm \{ animation: none; \}/);
  // 말풍선 끝 단축키는 키마다 글쇠
  assert.match(ui, /\{kbd && <Kbd keys=\{kbd\} className="tip-kbd" \/>\}/);
  assert.match(ui, /<kbd key=\{i\} className="kbd">\{k\}<\/kbd>/);
});

test('반응: 처음 그릴 때는 그대로, 그린 뒤 새로 붙으면 톡·내가 누르면 이모지가 튐·수는 아래에서 올라옴', () => {
  const msg = read('src/components/Message.jsx');
  assert.match(msg, /if \(!first\.current\) first\.current = new Map\(/);
  assert.match(msg, /if \(!first\.current\.has\(r\.emoji\)\) first\.current\.set\(r\.emoji, \{ n, mine, fresh: true \}\);/);
  assert.match(msg, /className=\{`reaction\$\{mine \? ' mine' : ''\}\$\{was\.fresh \? ' enter' : ''\}`\}/);
  assert.match(msg, /if \(n !== was\.n\) was\.moved = true;\n\s+if \(mine !== was\.mine\) was\.toggled = true;/);
  assert.match(msg, /<span key=\{bump \? 'mine' : 'other'\} className=\{`reaction-emoji\$\{bump \? ' bump' : ''\}`\}>/);
  assert.match(msg, /<span key=\{tick \? n : 'n'\} className=\{`reaction-n num\$\{tick \? ' tick' : ''\}`\}>\{num\(n\)\}<\/span>/);
  assert.match(css, /\.reaction\.enter \{ animation: i-pop var\(--dur-pop\) var\(--spring-pop\) backwards; \}/);
  assert.match(css, /\.reaction \.reaction-emoji\.bump \{ animation: i-em var\(--dur-pop\) var\(--spring-pop\) backwards; \}/);
  assert.match(css, /\.num\.tick \{ animation: i-num var\(--dur-pop\) var\(--spring-pop\) backwards; \}/);
  assert.match(css, /@keyframes i-num \{ from \{ transform: translateY\(70%\); opacity: 0; \} \}/);
});

test('막대 배지: 그린 뒤 생기면 톡, 수가 바뀌면 숫자가 올라옴(처음 그릴 때는 그대로)', () => {
  const rail = read('src/components/Rail.jsx');
  assert.match(rail, /const firstBadge = useRef\(badge\);\n\s+const moved = useRef\(false\);\n\s+if \(badge !== firstBadge\.current\) moved\.current = true;[^\n]*\n\s+const tick = moved\.current;/);
  assert.match(rail, /<span key=\{tick \? count : 'n'\} className=\{`num\$\{tick \? ' tick' : ''\}`\}>\{count\}<\/span>/);
  assert.match(css, /\.badge\.pop, \.rail-badge\.pop \{ animation: i-pop/);
});

test('스위치 손잡이 --spring, 체크는 공용 모양(선이 그려지며 차고 누르면 톡), 메뉴 체크·강조색 고리', () => {
  assert.match(css, /\.toggle i \{ transition: transform var\(--dur-spring\) var\(--spring\)/);
  assert.match(css, /input\[type="checkbox"\] \{\n\s+appearance: none;/);
  assert.match(css, /input\[type="checkbox"\]:checked::after \{ clip-path: inset\(0 0 0 0\); \}/);
  assert.match(css, /input\[type="checkbox"\]:indeterminate::after/);
  assert.match(css, /input\[type="checkbox"\]:enabled:active \{ transform: scale\(\.86\);/);
  // 메뉴를 연 뒤에 켠 체크만 톡
  assert.match(read('src/ui.jsx'), /const firstChecked = useRef\(checked\);/);
  assert.match(read('src/ui.jsx'), /<Icon\.Check size=\{14\} className=\{`mi-check\$\{firstChecked\.current \? '' : ' pop'\}`\} \/>/);
  assert.match(css, /\.accent-swatch:is\(\[aria-checked="true"\], \.on\)::after \{ opacity: 1; transform: none; \}/);
});

test('보내기: 쓸 수 있게 되면 톡, 보내면 화살표가 위로 빠짐(클래스 대신 속성이라 React 가 지우지 않음)', () => {
  const comp = read('src/components/Composer.jsx');
  assert.match(comp, /if \(!scheduleAt\) flySend\(sendBtn\.current\);/);
  assert.match(comp, /<button ref=\{sendBtn\} className=\{`send\$\{sendable \? ' ready' : ''\}\$\{sendable && sendMoved\.current \? ' pop' : ''\}\$\{canSend && offlineQueue \? ' queued' : ''\}`\}/);
  assert.match(comp, /btn\.setAttribute\('data-fly', ''\);/);
  assert.match(css, /\.send\.ready\.pop \{ animation: i-ready var\(--dur-spring\) var\(--spring\); \}/);
  assert.match(css, /\.send\[data-fly\] svg \{ animation: i-fly 360ms var\(--ease-out\); \}/);
});

test('처리 중 → 끝남: doneText 를 준 단추만, 성공한 Promise 뒤 단추 안에서 체크 + 글로 1.5초', () => {
  const ui = read('src/ui.jsx');
  assert.match(ui, /export function BusyButton\(\{ busy = false, busyText = '', doneText = '', why = '', onClick,/);
  assert.match(ui, /const run = doneText && onClick \? \(e\) => \{/);
  assert.match(ui, /if \(v !== false && alive\.current\) setDone\(true\);/);
  assert.match(ui, /\{shown && busyText \? busyText : ok \? doneText : children\}/);
  assert.match(ui, /export const BUSY_DONE_MS = 1500;/);
});

test('주 단추 윗선 밝은 면은 ui/glass.css 한 곳에서만(MX-033: 그림자 정의 3벌 → 1)', () => {
  assert.doesNotMatch(css, /\.btn\.primary \{ box-shadow:/);
  assert.match(read('src/ui/glass.css'), /\.btn\.primary:not\(:disabled\) \{ box-shadow: inset 0 1px 0 var\(--on-accent-line\)/);
});

test('알림 줄: 떠 있는 줄에 새 알림이 오면 줄은 그대로(같은 key) 두고 글만 바뀜', () => {
  const app = read('src/App.jsx');
  assert.match(app, /slot: before && before\.tone === toastTone\(tone\) \? before\.slot : id/);
  assert.match(app, /<Leave kind="toast" key=\{toast\.slot \?\? toast\.id\}/);
  assert.match(app, /<button key=\{toast\.id\} className=\{`toast-body\$\{toast\.slot !== toast\.id \? ' swap' : ''\}`\}/);
});

test('펼치는 칸: 실제 높이만큼 열림(interpolate-size + @starting-style)', () => {
  assert.match(css, /:root \{ interpolate-size: allow-keywords; \}/);
  assert.match(css, /@starting-style \{ \.ai-tools-body, \.set-advanced-body \{ height: 0; opacity: 0; \} \}/);
  assert.doesNotMatch(css, /\binfinite\b/);
});

test('키캡(.kbd): 둥글기 4, 테두리 없이 아래 1px 안쪽 그림자, 글자색을 따라 옅게 칠함, 채운 단추 위에서는 선만', () => {
  const rule = css.match(/\nkbd, \.kbd \{[^}]*\}/)[0]; // 맨 kbd 도 같은 키캡
  assert.match(rule, /border-radius: var\(--r-key\)/);
  assert.match(rule, /border: 0;/);
  assert.match(rule, /background: color-mix\(in srgb, currentColor 9%, transparent\)/);
  assert.match(rule, /box-shadow: inset 0 -1px 0 color-mix\(in srgb, currentColor 24%, transparent\)/);
  assert.match(css, /\.btn\.primary \.kbd, \.btn\.danger-solid \.kbd \{ background: transparent; box-shadow: inset 0 0 0 1px/);
});

test('배지: 개수는 무채색, 내 차례 수는 어디서나 빨간 숫자, --ease-out 은 공용 토큰 한 곳', () => {
  const styles = read('src/styles.css');
  assert.match(styles, /\n\.badge \{[^}]*background: var\(--chip\); color: var\(--sub\);/);
  // 내 승인·답을 기다리는 수는 어디서나 빨간 숫자 하나(CountBadge): 목록의 결정 대기·메시지 보기 요청, 서비스 봇 [홈] 탭
  assert.doesNotMatch(styles, /\.badge\.accent/);
  const side = read('src/components/Sidebar.jsx');
  assert.match(side, /<CountBadge n=\{r\.openRequests\} /);
  assert.match(side, /<CountBadge n=\{keyAsks\} \/>/);
  assert.match(side, /k\.kind === 'wait' \? <i className="solo-status turn" \/>/, '기다림 표시는 에이전트 목록과 같은 점');
  assert.doesNotMatch(styles.match(/\n\.btn\.primary \{[^}]*\}/)[0], /box-shadow/, '주 단추에 색 그림자 없음');
  assert.match(styles, /\n\.rail-badge \{[^}]*background: var\(--badge\); color: var\(--badge-ink\);/, '막대 배지는 기본이 빨강(따로 accent 색조 없음)');
  assert.doesNotMatch(styles, /\.rail-badge\.accent/);
  assert.match(read('src/chatDesk.css'), /\.chat-tab-badge \{[^}]*background: var\(--badge\); color: var\(--badge-ink\);/);
  assert.doesNotMatch(read('src/shell.css'), /\.room-badges \.badge[^{]*\{ background: var\(--accent\)/);
  assert.doesNotMatch(read('src/motion.css').replace(/\/\*[\s\S]*?\*\//g, ''), /--ease-out:/);
  assert.match(read('src/theme/tokens.css'), /--ease-out: cubic-bezier\(\.22, 1, \.36, 1\);/);
});
