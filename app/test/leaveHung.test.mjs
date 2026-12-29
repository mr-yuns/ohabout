// 옆 요소에 붙어 뜨는 것(@이름·/명령 목록, 작업판, [맨 아래로])과 알림 판의 사라짐(MO-15·MO-16), 큰 그림을 다 푼 뒤 바꿔 끼우기(MO-02), 승인 창 머리의 초점(MR-22)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { mountMini } from './support/miniDom.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-leave-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const React = (await import('react')).default;
const { act } = await import('react');
fs.writeFileSync(path.join(dir, 'entry.jsx'), [
  `export { Leave } from ${JSON.stringify(src('ui.jsx'))};`,
  `export { useFileView } from ${JSON.stringify(src('components/FilePreview.jsx'))};`,
  `export { thumbOf } from ${JSON.stringify(src('lib/fileSource.js'))};`,
].join('\n'));
await build({ entryPoints: [path.join(dir, 'entry.jsx')], outfile: path.join(dir, 'out.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
const { Leave, useFileView, thumbOf } = await import(pathToFileURL(path.join(dir, 'out.mjs')).href);

/** 작은 문서에 복제·자리·계산된 position 을 더해요 */
async function stage(t, { position = 'absolute', reduce = false } = {}) {
  const page = await mountMini(t, act);
  const make = page.doc.createElement;
  page.doc.createElementNS = (_ns, tag) => page.doc.createElement(tag); // 그림(svg)도 복제돼요
  page.doc.createElement = (tag) => {
    const n = make(tag);
    n.getBoundingClientRect = () => ({ left: 40, top: 60, width: 230, height: 74 });
    n.cloneNode = () => { const c = page.doc.createElement(tag); Object.assign(c.attrs, n.attrs); for (const k of n.childNodes) if (k.nodeType === 1) c.appendChild(k.cloneNode(true)); return c; };
    return n;
  };
  const was = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ position });
  t.after(() => { if (was) globalThis.getComputedStyle = was; else delete globalThis.getComputedStyle; });
  page.view.matchMedia = () => ({ matches: reduce });
  const ghosts = () => page.doc.body.childNodes.filter((n) => /\bghost\b/.test(n.className || ''));
  t.after(() => new Promise((r) => { setTimeout(r, 300); })); // 복제본을 치우는 타이머까지
  return { ...page, ghosts };
}
const h = React.createElement;

test('붙어 뜬 것은 닫히면 지금 자리에 고정한 복제본으로 사라져요(메뉴와 같은 움직임)', async (t) => {
  const page = await stage(t);
  const show = (open) => page.render(h('div', { className: 'dock' }, open && h(Leave, { as: 'button', kind: 'menu', className: 'to-bottom', id: 'x', role: 'listbox' })));
  await show(true);
  assert.equal(page.container.querySelector('.to-bottom').tagName, 'BUTTON', 'as 로 고른 요소');
  assert.equal(page.ghosts().length, 0);
  await show(false);
  const [ghost, more] = page.ghosts();
  assert.equal(more, undefined);
  assert.match(ghost.className, /to-bottom ghost ghost-menu/);
  const { position, left, top, width, height, right, bottom, transform, maxWidth, maxHeight } = ghost.style;
  assert.deepEqual({ position, left, top, width, height, right, bottom, transform, maxWidth, maxHeight }, { position: 'fixed', left: '40px', top: '60px', width: '230px', height: '74px', right: 'auto', bottom: 'auto', transform: 'none', maxWidth: 'none', maxHeight: 'none' });
  assert.equal(ghost.getAttribute('id'), null);
  assert.equal(ghost.getAttribute('role'), null);
  assert.equal(ghost.getAttribute('aria-hidden'), 'true');
  await new Promise((r) => { setTimeout(r, 280); });
  assert.equal(page.ghosts().length, 0, '움직임이 끝나면 치움');
});

test('붙어 있던 화면까지 함께 사라지면(채널 바꾸기) 새 화면 위에 남기지 않아요. 원래 고정된 것(알림 판)은 그대로 남겨 사라져요', async (t) => {
  const page = await stage(t);
  const list = h(Leave, { kind: 'menu', className: 'mention-list' });
  await page.render(h('div', { key: 'a', className: 'dock' }, list));
  await page.render(h('div', { key: 'b', className: 'dock' }));
  assert.equal(page.ghosts().length, 0);
  globalThis.getComputedStyle = () => ({ position: 'fixed' });
  await page.render(h('div', { key: 'c' }, list));
  await page.render(h('div', { key: 'd' }));
  assert.equal(page.ghosts().length, 1);
  assert.equal(page.ghosts()[0].style.position, undefined, '제 규칙의 자리를 써요');
});

test('움직임 줄이기를 켜면 복제본을 만들지 않아요', async (t) => {
  const page = await stage(t, { reduce: true });
  await page.render(h('div', null, h(Leave, { kind: 'menu', className: 'mention-list' })));
  await page.render(h('div', null));
  assert.equal(page.ghosts().length, 0);
});

/** 문서 어디에 있든 남은 복제본 */
const left = (page) => page.doc.body.querySelectorAll('.ghost');
const pane = (key, { mode = 'overlay', cls = 'sinfo', rows = 0 } = {}) => h(Leave, { key, as: 'aside', kind: 'side', className: `${cls} ${cls}-${mode}` }, Array.from({ length: rows }, (_, i) => h('p', { key: i })));
const showIn = (page) => (p) => page.render(h('div', { className: 'solo-main' }, h('div', { key: 'chat' }), p));
/** 복제한 횟수를 세요(칸 자체만) */
const countCopies = (el) => { const was = el.cloneNode; let n = 0; el.cloneNode = (deep) => { n++; return was(deep); }; return () => n; };

test('대화 오른쪽에 겹쳐 뜬 칸: 닫으면 있던 자리에서 나간 쪽으로, 나란히 놓인 칸·화면째 바뀔 때는 움직이지 않아요', async (t) => {
  const page = await stage(t);
  const show = showIn(page);
  await show(pane('info'));
  await show(null);
  assert.equal(left(page).length, 1);
  assert.match(left(page)[0].className, /sinfo-overlay ghost ghost-side/);
  assert.equal(left(page)[0].parentNode.className, 'solo-main', '둘레의 모양 규칙이 그대로 듣게 같은 자리에');
  assert.equal(left(page)[0].style.position, undefined);
  await new Promise((r) => { setTimeout(r, 280); });
  assert.equal(left(page).length, 0);
  await show(pane('info'));
  await page.render(h('div', { key: 'gone' }));
  assert.equal(left(page).length, 0, '화면째 바뀌면 남기지 않음');
  await show(pane('info', { mode: 'dock' }));
  await show(null);
  assert.equal(left(page).length, 0, '나란히 놓인 칸');
});

test('같은 자리에 다른 칸이 들어오면 내용만 바뀜: 복제하지도, 들어오는 움직임을 하지도 않아요', async (t) => {
  const page = await stage(t);
  const show = showIn(page);
  await show(pane('info'));
  const copies = countCopies(page.container.querySelector('.sinfo-overlay'));
  await show(pane('review', { cls: 'review' }));
  assert.equal(copies(), 0);
  assert.equal(left(page).length, 0);
  assert.equal(page.container.querySelector('.review-overlay').dataset.enter, undefined);
});

test('닫고 열고 바로 다시 닫아도 움직여요(앞서 사라지는 중인 복제본을 새로 들어온 칸으로 보지 않음)', async (t) => {
  const page = await stage(t);
  const show = showIn(page);
  await show(pane('a'));
  await show(null);
  await show(pane('b'));
  assert.equal(page.container.querySelectorAll('.sinfo-overlay:not(.ghost)').length, 1);
  await show(null);
  assert.equal(left(page).length, 2);
});

test('안에 든 것이 많으면(1,500개 넘음) 복제하지 않고 바로 닫아요. 다른 칸으로 바뀌면 들어오는 움직임은 똑같이 빼요', async (t) => {
  const page = await stage(t);
  const show = showIn(page);
  await show(pane('few', { rows: 1500 }));
  await show(null);
  assert.equal(left(page).length, 1);
  await show(pane('many', { rows: 1501 }));
  const copies = countCopies(page.container.querySelector('.sinfo-overlay:not(.ghost)'));
  await show(null);
  assert.equal(copies(), 0);
  await show(pane('many', { rows: 1501 }));
  await show(pane('review', { cls: 'review' }));
  assert.equal(page.container.querySelector('.review-overlay').dataset.enter, undefined);
});

test('들어오는 움직임은 겹쳐 열릴 때 한 번만: 창을 좁혀 나란히 놓였던 칸이 겹쳐질 때는 다시 돌지 않아요', async (t) => {
  const page = await stage(t);
  const show = showIn(page);
  await show(pane('info'));
  const el = page.container.querySelector('.sinfo-overlay');
  assert.equal(el.dataset.enter, '');
  await show(pane('info', { mode: 'dock' })); // 열자마자 자리가 나서 나란히 놓임(움직임의 끝 신호가 오지 않음)
  await new Promise((r) => { setTimeout(r, 650); });
  await show(pane('info'));
  assert.equal(page.container.querySelector('.sinfo-overlay'), el);
  assert.equal(el.dataset.enter, undefined);
  await show(null);
  await show(pane('b', { mode: 'dock' }));
  await show(pane('b'));
  assert.equal(page.container.querySelector('.sinfo-overlay:not(.ghost)').dataset.enter, undefined);
  assert.match(read('src/motion.css'), /\n:is\(\.sinfo-overlay, \.review-overlay, \.review-sheet\)\[data-enter\] \{ animation: m-pane-r /);
});

test('움직임 줄이기: 겹쳐 연 칸은 들어오는 움직임도, 사라지는 복제본도 없이 바로 보이고 바로 닫혀요', async (t) => {
  const page = await stage(t, { reduce: true });
  const show = showIn(page);
  await show(pane('info'));
  assert.equal(page.container.querySelector('.sinfo-overlay').dataset.enter, undefined);
  await show(null);
  assert.equal(left(page).length, 0);
});

test('옆 칸이 열린 것은 그려지기 전에 알려요: 좁은 창에서 한 장면 겹쳤다가 나란히 놓이지 않게', () => {
  assert.match(read('src/components/Home.jsx'), /\n {2}useLayoutEffect\(\(\) => \{ onSideOpen\?\.\(/);
  assert.match(read('src/components/SessionInfo.jsx'), /\n {2}useLayoutEffect\(\(\) => \{ onOpenRef\.current\?\.\(/);
  assert.match(read('src/components/Home.jsx'), /new ResizeObserver\(\(\) => \{ if \(sideJust\.current\) flushSync\(sync\); else sync\(\); \}\)/, '목록이 접혀 넓어진 너비도 같은 장면에서');
});

test('복제본 속 그림의 색(그러데이션)은 제 번호로: 원본이 사라지거나 숨어도 그림이 먼저 없어지지 않아요', async (t) => {
  const page = await stage(t);
  const icon = h('svg', { id: 'pic' }, h('defs', null, h('linearGradient', { id: ':r1:' })), h('path', { fill: 'url(#:r1:)' }), h('path', { fill: 'url(#other)' }));
  await page.render(h('div', null, h(Leave, { kind: 'menu', className: 'mention-list' }, icon, h('p', { id: 'name' }))));
  await page.render(h('div', null));
  const [ghost] = page.ghosts();
  const id = ghost.querySelector('defs').children[0].getAttribute('id');
  assert.ok(id && id !== ':r1:', '원본과 겹치지 않는 번호');
  assert.deepEqual(ghost.querySelectorAll('path').map((p) => p.getAttribute('fill')), [`url(#${id})`, 'url(#other)']);
  assert.equal(ghost.querySelector('p').getAttribute('id'), null, '글의 번호는 지움(aria 로 두 번 읽히지 않게)');
});

test('쓰는 곳: 알림 판·작업판·맨 아래로 단추·입력칸 위 목록이 모두 메뉴와 같은 사라짐', () => {
  const at = (f, re, n = 1) => assert.equal((read(`src/components/${f}`).match(re) || []).length, n, `${f} ${re}`);
  at('AlertsBell.jsx', /useLeave\(ref, 'menu'\)/g);
  at('MentionList.jsx', /useLeave\(ref, 'menu'\)/g);
  at('AgentStatus.jsx', /<Leave kind="menu" className="ai-status-pop"/g);
  at('Composer.jsx', /<Leave kind="menu" className="mention-list/g, 2);
  at('AiChat.jsx', /<FitMenu className="mention-list/g, 3); // 넓은 쪽으로 여는 목록 칸: 안은 같은 Leave
  at('AgentSlash.jsx', /<Leave kind="menu" boxRef=\{box\} \{\.\.\.props\} \/>/g);
  at('AiChat.jsx', /<Leave as="button" type="button" kind="menu" className="(new-below|to-bottom)"/g, 2);
  at('Room.jsx', /<Leave as="button" type="button" kind="menu" className="(new-pill|to-bottom)"/g, 2);
  at('MarbleWindow.jsx', /useLeave\(box, 'menu'\)/g);
  at('TerminalFind.jsx', /useLeave\(bar, 'menu'\)/g);
  at('ReviewPane.jsx', /useLeave\(box, 'side'\)/g);
  for (const f of ['SessionInfo.jsx', 'AgentPane.jsx', 'FilePane.jsx']) at(f, /<Leave (?:boxRef=\{box\} )?as="aside" kind="side" className=\{`sinfo /g);
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /<Leave as="ul" kind="drop" className=\{`role-combo-list/, '대화상자의 스크롤 칸에 잘려 보이던 대로');
  assert.match(read('src/App.jsx'), /if \(!on\) leave\(document\.querySelector\('\.app > \.sidebar\[data-float\]:not\(\.ghost\)'\), 'list'\);/, '본문 위에 겹쳐 연 목록');
  for (const f of ['Composer.jsx', 'AiChat.jsx']) assert.doesNotMatch(read(`src/components/${f}`), /<div (ref=\{\w+\} )?className="mention-list/);
  const css = read('src/motion.css');
  assert.match(css, /\n\.mention-list \{ animation: menu-in var\(--dur-fast\) var\(--ease-out\); \}/);
  // 줄어드는 쪽은 붙어 있던 자리
  assert.match(css, /\.mention-list, \.ai-status-pop \{ --menu-origin: bottom left; \}\n\.mention-list\.below \{ --menu-origin: top left; \}\n\.alerts-pop \{ --menu-origin: top right; \}\n\.terminal-find \{ --menu-origin: top right; \}\n\.marble-win \{ --menu-origin: center; \}/);
  for (const sel of ['.role-combo-list, .terminal-find', '.marble-win']) assert.ok(css.includes(`\n${sel} { animation: `), `나타나는 움직임 ${sel}`);
});

test('큰 그림: 원본을 다 풀 때까지 대화의 작은 그림을 그대로 두고, 다 풀면 바꿔 끼워요. 작은 그림이 없으면 불러오는 중', async (t) => {
  const page = await mountMini(t, act);
  const waits = [];
  const was = globalThis.Image;
  globalThis.Image = class { decode() { return new Promise((ok, no) => { waits.push({ src: this.src, ok, no }); }); } };
  t.after(() => { if (was) globalThis.Image = was; else delete globalThis.Image; });
  const source = { key: 'room:1', thumb: async (f) => `small-${f.id}`, full: async (f) => `full-${f.id}` };
  let view;
  const Show = ({ file }) => { view = useFileView(file, source); return null; };
  const file = (id) => ({ id, image: true, name: `${id}.png` });
  await thumbOf(source, file('a'));
  await page.render(h(Show, { file: file('a') }));
  assert.equal(view.src, 'small-a', '원본을 받았어도 푸는 동안은 작은 그림');
  assert.deepEqual(waits.map((w) => w.src), ['full-a']);
  await act(async () => waits[0].ok());
  assert.equal(view.src, 'full-a');
  // 대화에서 아직 그리지 않은 그림: 불러오는 중으로 두었다가 다 풀리면. 풀지 못한 그림도 멈추지 않고 보여요(깨진 그림 표시는 전과 같게)
  await page.render(h(Show, { file: file('b') }));
  assert.equal(view, null);
  await act(async () => waits[1].no(new Error('EncodingError')));
  assert.equal(view.src, 'full-b');
  // 푸는 사이에 다른 파일로 옮기면 늦게 풀린 앞 그림이 끼어들지 않아요
  await page.render(h(Show, { file: file('c') }));
  await thumbOf(source, file('d'));
  await page.render(h(Show, { file: file('d') }));
  await act(async () => waits[2].ok());
  assert.equal(view.src, 'small-d');
  await act(async () => waits[3].ok());
  assert.equal(view.src, 'full-d');
});

test('승인 창의 머리·카드는 초점은 받되 테두리는 그리지 않아요', () => {
  assert.equal((read('src/dialogs/ApprovalDialog.jsx').match(/<div className="modal-head" tabIndex=\{-1\} data-autofocus>/g) || []).length, 2);
  assert.match(read('src/styles.css'), /\nhtml\[data-input\] \.modal :is\(\.modal-head, \.pm, \.da\)\[tabindex="-1"\]:focus-visible \{ outline: none; \}/);
});
