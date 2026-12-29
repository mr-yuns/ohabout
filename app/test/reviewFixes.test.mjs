// 2026-12 부품 반응(slideThumb·작은 반응) 독립 검토 지적의 재발 방지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dropSlot, tabGroupsOf } from '../src/lib/useSessionDrag.js';
import { isForeign, thumbStep } from '../src/lib/slideThumb.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const el = (...classes) => ({ classList: { contains: (c) => classes.includes(c) } });

test('[높음] 탭 끌기 자리: 탭 줄에 붙은 고른 표시·삽입선은 탭으로 세지 않음', () => {
  // 새 탭을 열면 React 가 표시 뒤에 붙여 [t1, t2, 표시, t3] 가 돼요. 진짜 탭만 남아야 t3 앞에 놓을 때 자리가 2예요.
  const t1 = el('desk-tab-group'); const t2 = el('desk-tab-group'); const t3 = el('desk-tab-group');
  const bar = { children: [t1, t2, el('slide-thumb', 'pill', 'on'), t3, el('session-tab-drop-marker')] };
  assert.deepEqual(tabGroupsOf(bar), [t1, t2, t3]);
  const tabs = [{ left: 0, width: 100 }, { left: 102, width: 100 }, { left: 204, width: 100 }];
  assert.deepEqual(dropSlot(tabs, 210), { to: 2, line: 204 }); // t3 앞(가운데 전)
  assert.deepEqual(dropSlot(tabs, 260), { to: 3, line: 304 }); // 줄 끝: 삽입선은 오른쪽 끝(예전에는 표시의 offsetLeft 0 때문에 왼쪽에 그려짐)
  assert.deepEqual(dropSlot(tabs, 10), { to: 0, line: 0 });
  assert.deepEqual(dropSlot([], 50), { to: 0, line: 0 });
  const drag = read('src/lib/useSessionDrag.js');
  assert.match(drag, /const tabs = tabGroupsOf\(bar\)\.filter\(\(group\) => !group\.contains\(drag\.source\)\)/);
  assert.match(drag, /const \{ to, line \} = dropSlot\(tabs, cursor\);/);
  assert.doesNotMatch(drag, /for \(const group of bar\.children\)/);
});

test('[중간] slideThumb: stop() 뒤에는 되살아나지 않음(멈춤 표시·리스너 제거)', () => {
  const lib = read('src/lib/slideThumb.js');
  assert.match(lib, /let stopped = false;/);
  assert.match(lib, /const tick = \(\) => \{\n\s+if \(stopped\) return;/);
  assert.match(lib, /queued = false;\n\s+if \(stopped \|\| !box\.isConnected\) return;/);
  assert.match(lib, /if \(stopped \|\| \(queued && cause !== 'resize'\)\) return;/);
  const stop = lib.slice(lib.indexOf('    stop() {'), lib.indexOf('thumb.remove();'));
  for (const s of ["stopped = true;", "box.removeEventListener('transitionend', ended);", "box.removeEventListener('animationend', ended);", "thumb.removeEventListener('transitionend', slid);", 'ro?.disconnect();', 'mo?.disconnect();']) assert.ok(stop.includes(s), s);
});

test('[중간] slideThumb: 따라가던 중 다른 항목을 고르면 .still 을 지우고 미끄러짐, 숨길 때는 크기 0', () => {
  const lib = read('src/lib/slideThumb.js');
  assert.equal(thumbStep({ el: 'a', rect: { x: 0, y: 0, w: 1, h: 1 }, hidden: false }, { el: 'b', rect: { x: 9, y: 0, w: 1, h: 1 } }), 'slide');
  assert.match(lib, /if \(step === 'slide' && thumb\.classList\.contains\('still'\)\) \{ thumb\.classList\.remove\('still'\); void getComputedStyle\(thumb\)\.transform; \}/);
  assert.match(lib, /if \(step === 'hide'\) \{ cancelAnimationFrame\(raf\); hide\(\);/);
  assert.match(lib, /for \(const k of \['--x', '--y', '--w', '--h'\]\) thumb\.style\.setProperty\(k, '0px'\);/);
  // 다시 생기면 그 자리에 바로(0 에서 자라나지 않음)
  assert.equal(thumbStep({ el: 'a', rect: { x: 0, y: 0, w: 0, h: 0 }, hidden: true }, { el: 'a', rect: { x: 9, y: 9, w: 9, h: 9 } }), 'still');
});

test('[중간] slideThumb: 렌더마다 재지 않음(새 묶음만), 움직임은 조상 사슬만, 삽입선 바뀜은 무시', () => {
  const lib = read('src/lib/slideThumb.js');
  assert.match(lib, /for \(const b of boxes\) \{\n\s+if \(ctl\.current\.has\(b\)\) continue;/);
  assert.doesNotMatch(lib, /document\.getAnimations/);
  assert.match(lib, /for \(let n = box; n; n = n\.parentElement\) \{/);
  assert.equal(isForeign(el('session-tab-drop-marker')), true);
  assert.equal(isForeign(el('desk-tab-group')), false);
  assert.equal(isForeign(null), false);
  assert.match(lib, /records\.every\(\(r\) => r\.target === thumb \|\| isForeign\(r\.target\)\)/);
});

test('[중간] 고른 강조색 견본의 키보드 포커스 고리, 펼침 칸 여유 8px', () => {
  const css = strip(read('src/interact.css'));
  assert.match(css, /\.accent-swatch:is\(\[aria-checked="true"\], \.on\):is\(:focus-visible, :has\(:focus-visible\)\) \{ box-shadow: [^}]*var\(--focus-ring\)/);
  assert.match(css, /\.set-advanced-body \{ overflow: clip; overflow-clip-margin: 8px; \}/);
});

test('[낮음] 작은 반응: 처음 그릴 때는 그대로, 끝난 뒤 값을 붙잡지 않음(backwards), 보내기는 48px 규칙', () => {
  const css = strip(read('src/interact.css'));
  for (const sel of ['.num.tick', '.badge.pop, .rail-badge.pop', '.reaction.enter', '.reaction .reaction-emoji.bump', '.menu-item .mi-check.pop', '.btn-done']) {
    const rule = css.slice(css.indexOf(`${sel} {`), css.indexOf('}', css.indexOf(`${sel} {`)));
    assert.match(rule, /backwards;/, sel);
  }
  assert.doesNotMatch(css, /var\(--spring-pop\) both/);
  // 고르기 칸 체크는 그린 뒤 켠 것만(가상 목록 굴림·범위 선택으로 다시 그린 칸은 그리지 않음)
  assert.match(css, /\.pick-box\.on\.pop svg path, \.menu-item \.mi-check\.pop path \{/);
  const ui = read('src/ui.jsx');
  assert.match(ui, /export function PickBox\(\{ state \}\) \{\n\s+const first = useRef\(state\);\n\s+const moved = useRef\(false\);\n\s+if \(state !== first\.current\) moved\.current = true;/);
  assert.ok(!/className=\{`pick-box/.test(read('src/components/Message.jsx') + read('src/components/Home.jsx')), '고르기 칸은 PickBox 하나로');
  // 보내기(30px)는 --spring, 그린 뒤 쓸 수 있게 된 때만(.pop)
  assert.match(css, /\.send\.ready\.pop \{ animation: i-ready var\(--dur-spring\) var\(--spring\); \}/);
  assert.match(read('src/components/Composer.jsx'), /className=\{`send\$\{sendable \? ' ready' : ''\}\$\{sendable && sendMoved\.current \? ' pop' : ''\}\$\{canSend && offlineQueue \? ' queued' : ''\}`\}/);
  // 반응 수가 알약 밖으로 비치지 않게 같이 잘림
  assert.match(css, /@keyframes i-num-clip \{ from \{ transform: translateY\(70%\); opacity: 0; clip-path: inset\(0 0 70% 0\); \} \}/);
  // 꺼진 Seg 칸이 골라져 있으면 고리도 흐리게
  assert.match(css, /\.seg:has\(> \.seg-item\.on:disabled\) > \.slide-thumb\.seat \{ opacity: \.55; \}/);
});

test('[낮음] 알림 줄은 종류가 바뀌면 새 줄, 단추 안 끝남 표시는 화면 읽기에도', () => {
  assert.match(read('src/App.jsx'), /slot: before && before\.tone === toastTone\(tone\) \? before\.slot : id/);
  assert.match(read('src/ui.jsx'), /\{doneText && <span className="sr-only" role="status" aria-live="polite">\{ok \? doneText : ''\}<\/span>\}/);
});
