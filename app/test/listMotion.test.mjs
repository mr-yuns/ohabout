// 둘째 칸(대화·에이전트 목록) 여닫기 움직임: 단추·⌘\ 로 바꿀 때만, 200ms, 바탕은 첫 프레임에 바로, 내용은 제자리에서 잘려 드러나거나 가려짐
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIST_MS } from '../src/lib/listMotion.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('길이·곡선: LIST_MS 와 --list-dur 가 같은 200ms, Codex 녹화에 맞춘 곡선', () => {
  const motion = read('src/motion.css');
  assert.equal(LIST_MS, 200);
  assert.match(motion, new RegExp(`--list-dur: ${LIST_MS}ms;`));
  assert.match(motion, /--list-ease: cubic-bezier\(\.3, \.55, \.4, 1\);/);
});

test('움직임 모양: 칸 너비는 그대로, 오른쪽 여백과 잘라내기로 보이는 너비만 0 ↔ 지금 너비(내용이 다시 배치되지 않음)', () => {
  const motion = read('src/motion.css');
  assert.match(motion, /@keyframes m-list-open \{ from \{ margin-right: calc\(-1 \* var\(--side-w\)\); clip-path: inset\(0 100% 0 0\); \} to \{ margin-right: 0; clip-path: inset\(0 0 0 0\); \} \}/);
  assert.match(motion, /@keyframes m-list-close \{ from \{ margin-right: 0; clip-path: inset\(0 0 0 0\); \} to \{ margin-right: calc\(-1 \* var\(--side-w\)\); clip-path: inset\(0 100% 0 0\); \} \}/);
  assert.doesNotMatch(motion, /@keyframes m-list-(open|close) \{[^\n]*width:/);
  // 닫을 때는 첫 프레임부터 본문 바탕·경계선 없음, 내용은 150ms 에 흐려짐. 열 때 내용은 120ms 에 나타남
  assert.match(motion, /:is\(\.sidebar, \.solo-list\)\.list-closing \{ animation: m-list-close var\(--list-dur\) var\(--list-ease\) both; background: var\(--bg\); border-right-color: transparent; \}/);
  assert.match(motion, /:is\(\.sidebar, \.solo-list\)\.list-opening > \* \{ animation: m-fade 120ms linear both; \}/);
  assert.match(motion, /:is\(\.sidebar, \.solo-list\)\.list-closing > \* \{ animation: m-list-out 150ms linear both; \}/);
  // 접힌 탭 줄의 왼쪽 여백(펼치기 단추 자리)도 같은 시간·곡선으로
  // 접힌 탭 줄의 왼쪽 여백은 움직이지 않고 첫 프레임에 최종값(칸 바깥만 움직임)
  assert.doesNotMatch(motion, /transition: padding-left var\(--list-dur\)/);
  // 화면을 바꿀 때마다 들어오던 예전 미끄러짐은 없음
  assert.doesNotMatch(motion, /\.sidebar \{ animation: m-pane-l/);
});

test('언제 움직이나: 열림 값이 바뀔 때만, 좁은 창·움직임 줄이기·화면 전환에서는 바로, 끝 신호가 없어도 시간이 지나면 끝냄', () => {
  const lib = read('src/lib/listMotion.js');
  assert.match(lib, /if \(seen !== open\) \{\n\s+setSeen\(open\);\n\s+setPhase\(enabled && !reduced\(\) \? \(open \? 'opening' : 'closing'\) : null\);/);
  assert.match(lib, /prefers-reduced-motion: reduce/);
  assert.match(lib, /setTimeout\(\(\) => setPhase\(null\), LIST_MS \+ 80\)/);
  const app = read('src/App.jsx');
  assert.match(app, /const \[sideMotion, endSideMotion\] = useListMotion\(!sideHidden, !homeShownBefore\.current\);/);
  assert.match(app, /homeShownBefore\.current = config\.windowRoomId \? !!homeShown : list === 'agent';/);
  const home = read('src/components/Home.jsx');
  // 에이전트 목록이 둘째 칸 자리(listSlot, 한 작업 공간)에 있으면 에이전트 책상이 숨어 있어도 목록은 보여 움직여요.
  assert.match(home, /const \[listMotion, endListMotion\] = useListMotion\(listOpen, !narrow && \(active \|\| \(!!listSlot && listShown\)\)\);/);
  assert.match(home, /const listEl = \(listOpen \|\| listMotion === 'closing'\) && <SessionList shown=\{!listSlot \|\| listShown\} beside=\{!!work\?\.canBeside\?\.\('agent'\)\} motion=\{listMotion\} onMotionEnd=\{endListMotion\}/);
});

test('닫히는 동안: 누를 수 없고 Tab·읽기 프로그램에서 빠짐(막대 칸은 목록 유무와 상관없이 같은 면)', () => {
  const side = read('src/components/Sidebar.jsx');
  assert.match(side, /data-list=\{motion === 'closing' \? 'closed' : 'open'\} inert=\{motion === 'closing' \|\| undefined\} aria-hidden=\{motion === 'closing' \|\| undefined\}/);
  assert.match(side, /onAnimationEnd=\{onListAnimEnd\(onMotionEnd\)\}/);
  const home = read('src/components/Home.jsx');
  // 2026-11 불러오기 표시 통일: 줄 위 빛 물결(.solo-list.reading)을 없애 목록에 ' reading' 클래스가 붙지 않아요(읽는 내용 위에는 아무것도 흐르지 않음).
  assert.match(home, /<aside className=\{`solo-list\$\{motion \? ` list-\$\{motion\}` : ''\}\$\{swapFrom \? ' list-swap-in' : ''\}`\} inert=\{motion === 'closing' \|\| undefined\} aria-hidden=\{motion === 'closing' \|\| undefined\}/);
  assert.match(home, /solo-body\$\{listOpen \? '' : ' list-closed'\}/);
  assert.doesNotMatch(read('src/styles.css'), /\.app:not\(:has\(> \.sidebar:not\(\[data-list="closed"\]\),[^\n]*> \.rail/);
});
