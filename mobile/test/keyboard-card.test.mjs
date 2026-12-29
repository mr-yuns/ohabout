// 입력칸 위 질문 카드의 "직접 입력"과 채널 카드의 글 칸: 키보드가 다 올라온 뒤에도 쓰는 칸이 보이는지(S2I-03).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { registerPlugin } from '@capacitor/core';
import { load, phone } from './support/screen.mjs';

const heard = new Map();
registerPlugin('Keyboard', { web: { addListener: async (name, fn) => { heard.set(name, fn); return { remove: async () => heard.delete(name) }; } } });
const noop = () => {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const KB = 336;

// 작업 화면의 뼈대: 머리 아래 띠, 대화, 질문 카드, 입력칸. 자리는 iPhone 17 Pro(키 844 로 셈)에서 잰 것과 같은 비율이에요.
async function screenOf(t, { inRoom = false } = {}) {
  const { ApprovalCard } = await load('ui/Approvals.jsx');
  const { followKeyboard } = await load('ui/keyboard.js');
  let stop = noop;
  t.after(() => stop()); // 문서를 치우기 전에 그쳐요
  const s = await phone(t);
  const a = { id: 'q1', kind: 'choice', ai: 'claude', canRespond: true, createdAt: new Date().toISOString(), scope: { kind: 'solo', key: 'solo:claude:a' },
    questions: [{ id: 'q', question: '어느 폴더로 옮길까요?', options: ['가', '나', '다'].map((label) => ({ label })) }] };
  const h = React.createElement;
  const Page = () => h('div', { className: `screen${inRoom ? '' : ' ai-screen'}` },
    h('button', { className: 'ap-strip' }), h('button', { className: 'mac-row' }),
    h('div', { className: 'msg-area' }, h('div', { className: 'scroll' }, inRoom ? h('textarea', { className: 'decide-note' }) : null)),
    inRoom ? null : h('div', { className: 'ai-dock' }, h(ApprovalCard, { a, compact: true, onRespond: noop, onOpen: noop })),
    h('div', { className: 'composer' }, h('textarea', { className: 'composer-input' })));
  await s.open(Page, {});
  const root = s.doc.documentElement;
  let fitted = 0; const on = {};
  root.style.setProperty = (k, v) => { if (k === '--kb-fit') fitted = parseInt(v, 10); };
  s.view.dispatchEvent = noop; s.view.scrollTo = noop; s.doc.addEventListener = (n, f) => { on[n] = f; }; s.doc.removeEventListener = noop;
  stop = followKeyboard(); await s.settle();
  const one = (q) => s.all(q)[0];
  return { s, one, on, has: (c) => root.classList.contains(c), fitted: () => fitted,
    show: (px) => s.run(async () => { heard.get('keyboardWillShow')({ keyboardHeight: px }); await wait(400); }),
    hide: () => s.run(async () => { heard.get('keyboardWillHide')(); await wait(300); }),
    go: (el) => s.run(async () => { el.focus(); on.focusin(); await wait(120); }) };
}
const at = (el, top, bottom, by = () => 0) => { el.getBoundingClientRect = () => ({ top: top() - by(), bottom: bottom() - by(), height: bottom() - top() }); };

test('질문 카드의 직접 입력: 키보드가 멎으면 띠를 접고, 넘친 카드 안에서 쓰는 칸이 단추 위에 보여요', async (t) => {
  const x = await screenOf(t);
  const [card, own, btns, input] = ['.pm-card', '.pm-own', '.ap-btns', 'textarea'].map(x.one);
  card.scrollTop = 0;
  at(card, () => 261, () => (x.fitted() ? 463 : 700));
  at(own, () => 371, () => 421, () => card.scrollTop);
  at(btns, () => 0, () => 60);
  at(x.one('.ap-ask'), () => 300, () => 700, () => card.scrollTop);
  await x.s.run(() => input.focus());
  assert.equal(x.has('kb-ask'), false, '키보드가 오르기 전에는 그대로');
  await x.show(KB);
  assert.equal(x.has('kb-ask'), true);
  assert.ok(own.getBoundingClientRect().bottom <= 463 - 60, `칸의 아래 ${own.getBoundingClientRect().bottom} 이 단추 위 403 보다 아래예요`);
  assert.ok(own.getBoundingClientRect().top >= 261);
  // 아래 입력칸으로 옮기면 띠가 돌아오고, 다시 카드로 오면 다시 접어요
  await x.go(x.one('.composer-input'));
  assert.equal(x.has('kb-ask'), false);
  await x.go(input);
  assert.equal(x.has('kb-ask'), true);
  // 초점이 먼저 빠져도(키보드가 내려가기 전) 띠는 키보드와 함께 돌아와요
  await x.s.run(() => input.blur());
  assert.equal(x.has('kb-ask'), true);
  await x.hide();
  assert.equal(x.has('kb-ask'), false);
});

test('아래 입력칸에 쓸 때는 띠를 그대로 둬요', async (t) => {
  const x = await screenOf(t);
  await x.s.run(() => x.one('.composer-input').focus());
  await x.show(KB);
  assert.equal(x.has('kb-fit'), true);
  assert.equal(x.has('kb-ask'), false);
});

test('채널 카드의 글 칸(승인 의견 등): 입력칸이 따라 올라와도 목록을 굴려 보여요', async (t) => {
  const x = await screenOf(t, { inRoom: true });
  const [list, note] = [x.one('.scroll'), x.one('.decide-note')];
  list.scrollTop = 0;
  at(list, () => 100, () => (x.fitted() ? 420 : 740));
  at(note, () => 500, () => 560, () => list.scrollTop);
  await x.s.run(() => note.focus());
  await x.show(KB);
  assert.ok(note.getBoundingClientRect().bottom <= 420, `칸의 아래 ${note.getBoundingClientRect().bottom}`);
  assert.equal(x.has('kb-ask'), false);
});

// 큰 글씨: 머리·띠·카드·입력칸이 모두 커져 입력칸 아래가 화면 밖으로 나갔어요(accessibility-large 에서 약 70). 화면이 글자에 견줘 얼마나 낮은지를 html 에 알려 띠부터 접어요
test('큰 글씨에서 화면이 낮은 정도: 글자 크기와 키보드를 함께 봐요', async (t) => {
  const { tellTextRoom } = await load('ui/textSize.js');
  const x = await screenOf(t);
  const now = (rem, height) => { window.innerHeight = height; tellTextRoom({ rem }); return ['large-text', 'text-snug', 'text-tight'].filter(x.has).join(' '); };
  assert.deepEqual([now(17, 568), now(23, 874), now(28, 874)], ['', 'large-text', 'large-text'], '보통 글씨와 자리가 넉넉한 큰 글씨는 그대로');
  assert.deepEqual([now(33, 874), now(40, 932), now(53, 874)], ['large-text text-snug', 'large-text text-snug text-tight', 'large-text text-snug text-tight']);
  // iPhone 글자 크기 xL(19px)·xxL(21px): 큰 글씨의 모양은 아니지만 키보드가 뜨면 [보내기]가 가려져 띠는 접어요. 보통(17px)은 키보드가 떠도 그대로
  const typing = (rem, height, kb = 336) => { window.innerHeight = height; tellTextRoom({ rem, kb }); return ['large-text', 'text-snug', 'text-tight'].filter(x.has).join(' '); };
  assert.deepEqual([typing(19, 812), typing(21, 812), typing(21, 844), typing(21, 852), typing(21, 874), typing(19, 667, 260)],
    ['text-snug', 'text-snug text-tight', 'text-snug', 'text-snug', 'text-snug', 'text-snug text-tight']);
  assert.deepEqual([typing(17, 844), typing(17, 812), typing(17, 667, 260), typing(19, 932, 346)], ['', '', '', '']);
  assert.equal(typing(23, 844), 'large-text text-snug text-tight');
  tellTextRoom({ kb: 0 });
  now(33, 874);
  await x.s.run(() => x.one('.composer-input').focus());
  await x.show(KB);
  assert.equal(x.has('text-tight'), true, '키보드가 뜨면 남은 높이로');
  await x.hide();
  assert.equal(x.has('text-tight'), false);
  tellTextRoom({ rem: 0 });
  assert.equal(x.has('large-text'), false);
});

test('큰 글씨로 카드에 답할 때의 모양: 두 띠를 접고, 카드는 안에서 굴러가며 단추가 아래에 붙어 있어요', () => {
  const css = readFileSync(new URL('../src/ui/permit.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.text-tight \.ai-screen:has\(> \.ai-dock > \.pm-card\) > :is\(\.ap-strip, \.mac-row\) \{ display: none; \}/);
  assert.match(css, /\n\.text-snug \.ai-screen:has\(> \.ai-dock > \.pm-card\):has\(> :is\(\.mac-banner, \.limit-note, \.ai-limit-card, \.ai-todo-strip\)\) > :is\(\.ap-strip, \.mac-row\) \{ display: none; \}/);
  assert.match(css, /\n\.text-tight \.ai-dock > \.pm-card\.ask > \.ap-ask \{ display: contents; \}/, '단추 줄이 질문 칸이 아니라 카드에 붙어요');
  assert.match(css, /\n\.ai-dock > \.pm-card \{[^}]*overflow-y: auto;/);
});

test('키가 작은 폰에서 쓰는 동안: 띠가 셋이 되는 네 가지 모두에서 두 띠를 접어요', () => {
  const css = readFileSync(new URL('../src/ui/permit.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/^ *(\S*)[^\n]*\.ai-screen:has\(> \.ai-dock > \.pm-card\):has\(> :is\(([^)]*)\)\) > :is\(\.ap-strip, \.mac-row\) \{ display: none; \}/gm)];
  assert.deepEqual(rules.map((r) => r[1]), ['.text-snug', 'html.kb-fit']);
  for (const [, , bands] of rules) assert.equal(bands, '.mac-banner, .limit-note, .ai-limit-card, .ai-todo-strip'); // 한도 카드 2, 할 일 줄 11 넘쳤어요(667·17px)
});

test('보통 글씨: 키 812 까지의 폰은 띠가 둘 겹쳤을 때만 두 띠를 접어요', () => {
  const css = readFileSync(new URL('../src/ui/permit.css', import.meta.url), 'utf8');
  const bands = ':is(.mac-banner, .limit-note, .ai-limit-card, .ai-todo-strip)';
  assert.ok(css.includes(`@media (max-height: 812px) {\n  html.kb-fit .ai-screen:has(> .ai-dock > .pm-card):has(> ${bands} ~ ${bands}) > :is(.ap-strip, .mac-row) { display: none; }\n}`));
});

test('쓰는 동안의 모양: 띠를 접고 카드째 굴러가며 단추는 붙어 있어요', () => {
  const css = readFileSync(new URL('../src/ui/permit.css', import.meta.url), 'utf8');
  assert.match(css, /html\.kb-ask \.ai-screen :is\(\.ap-strip, \.mac-row\) \{ display: none; \}/);
  assert.match(css, /\n\.ai-dock > \.pm-card\.ask > \.ap-ask \{ flex: none; overflow: visible; \}/);
  assert.match(css, /\n\.ai-dock > \.pm-card\.ask > \.ap-ask > \.ap-btns \{ position: sticky; bottom: 0;/);
  // 목록(답을 기다리는 작업)의 카드에서 붙여 두면 단추가 보기와 입력칸을 덮어요
  for (const [, who] of css.matchAll(/\n([^\n{}]*ap-btns[^\n{}]*)\{ position: sticky/g)) assert.match(who, /^\.ai-dock > /);
});

test('카드에서 바로 답하는 질문은 끝까지 보이고, 시트를 여는 질문만 줄여요. 화면 틀은 칸을 보이려 할 때 굴러가지 않아요', () => {
  const css = readFileSync(new URL('../src/ui/permit.css', import.meta.url), 'utf8');
  const cut = [...css.matchAll(/^([^{}\n]*\.ap-card-head > b) \{[^}]*line-clamp/gm)].map((m) => m[1]);
  assert.deepEqual(cut, ['.pm-card.ask:not(:has(> .ap-ask)) .ap-card-head > b']);
  assert.match(css, /\n\.pm-card\.ask:not\(:has\(> \.ap-ask\)\) \.ap-card-head > \.ai-dock-pager ~ b \{ -webkit-line-clamp: 4; \}/, '넘기기 옆의 좁은 폭에서는 한 줄 더');
  assert.match(readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8'), /\n\.nav \{[^}]*overflow: clip;/);
});

test('움직임 줄이기: 키보드로 바뀐 배치가 한 장면 늦지 않고 바로 자리 잡아요', async (t) => {
  const x = await screenOf(t); const root = x.s.doc.documentElement; const on = [];
  Object.defineProperty(root, 'offsetHeight', { configurable: true, get: () => { on.push(['kb-now', 'kb-fit'].filter(x.has).join(' ')); return 0; } });
  await x.show(KB); assert.deepEqual(on, [], '움직임이 있으면 그대로');
  await x.hide();
  root.setAttribute('data-reduced-motion', '');
  await x.show(KB);
  assert.deepEqual([on, x.has('kb-now')], [['kb-now kb-fit'], false], '바꾼 자리를 셈할 때만');
  root.removeAttribute('data-reduced-motion');
  assert.match(readFileSync(new URL('../src/ui/motion.css', import.meta.url), 'utf8'), /\nhtml\.kb-now \*, html\.kb-now \*::before, html\.kb-now \*::after \{ transition: none !important; \}/);
});

test('질문의 직접 입력: 키보드의 완료를 누르면 키보드를 내림. 한글을 조합하는 중이거나 다른 글쇠면 그대로, Mac 은 그대로', async (t) => {
  const x = await screenOf(t), input = x.one('textarea'), props = x.s.propsOf(input);
  assert.equal(props.enterKeyHint, 'done');
  let down = 0; input.blur = () => { down += 1; };
  for (const e of [{ key: 'a' }, { key: 'Enter', nativeEvent: { isComposing: true } }, { key: 'Enter', keyCode: 229 }]) await x.s.on(input, 'onKeyDown', e);
  assert.equal(down, 0);
  await x.s.on(input, 'onKeyDown', { key: 'Enter' });
  assert.equal(down, 1);
  assert.doesNotMatch(readFileSync(new URL('../../app/src/dialogs/ChoiceDialog.jsx', import.meta.url), 'utf8'), /Field=/);
});

test('질문의 직접 입력: 여러 줄을 붙여 넣으면 한 줄로. 커서는 붙여 넣은 글 끝에', async (t) => {
  const x = await screenOf(t), input = x.one('textarea'); let at = '폴더만\n  2. 둘째\n'.length; const moved = [];
  Object.defineProperty(input, 'selectionStart', { configurable: true, get: () => at }); input.setSelectionRange = (from, to) => { moved.push([from, to]); at = from; };
  await x.s.type('textarea', '폴더만\n  2. 둘째\n그리고'); assert.equal(input.value, '폴더만 2. 둘째 그리고'); assert.deepEqual(moved, [['폴더만 2. 둘째 '.length, '폴더만 2. 둘째 '.length]]);
  await x.s.type('textarea', '한 줄은 그대로  두 칸'); assert.equal(input.value, '한 줄은 그대로  두 칸'); assert.equal(moved.length, 1);
});

test('질문의 직접 입력: 여러 줄은 손으로 친 것처럼 한 줄로 넣어 되돌리기가 이어짐. 한 줄이거나 한글을 조합하는 중이면 브라우저에 맡기고, 조합이 끝난 뒤 한 줄로', async (t) => {
  const x = await screenOf(t), input = x.one('textarea'), typed = [], carets = []; let ok = true; Object.assign(input, { selectionStart: 1, selectionEnd: 3, setSelectionRange: (...a) => { carets.push(a); } });
  x.s.doc.execCommand = (...a) => { typed.push(a); return ok; };
  const paste = async (text) => { let dropped = false; await x.s.on('textarea', 'onPaste', { target: input, clipboardData: { getData: (kind) => (kind === 'text/plain' ? text : '') }, preventDefault() { dropped = true; } }); return dropped; };
  assert.equal(await paste('첫\n둘'), true); assert.deepEqual(carets, [[0, 0], [1, 3]], '앞에 친 글과 따로 되돌려지게, 고른 글은 그대로 고른 채'); assert.equal(await paste('가 \r\n\r\n  나\r다'), true); assert.deepEqual(typed, [['insertText', false, '첫 둘'], ['insertText', false, '가 나 다']]);
  assert.equal(await paste('한 줄  그대로'), false); assert.equal(typed.length, 2);
  ok = false; assert.equal(await paste('첫\n둘'), false, '넣지 못했으면 브라우저가 넣고 값에서 한 줄로'); ok = true; typed.length = 0;
  await x.s.on('textarea', 'onCompositionStart'); assert.equal(await paste('첫\n둘'), false); assert.deepEqual(typed, []);
  await x.s.type('textarea', '가첫\n둘'); assert.equal(input.value, '가첫\n둘', '조합 중에 값을 건드림');
  await x.s.on('textarea', 'onCompositionEnd', { target: input }); assert.equal(input.value, '가첫 둘');
  await x.s.type('textarea', '받아\n쓰기'); assert.equal(input.value, '받아 쓰기');
});

test('질문의 직접 입력: 채팅 입력칸처럼 글에 따라 늘어나고(한도도 같음), 줄이 늘면 쓰는 줄이 카드 아래 단추 줄 뒤로 들어가지 않아요', async (t) => {
  const { composerMax } = await load('ui/parts.jsx');
  const x = await screenOf(t), [card, own, btns, input] = ['.pm-card', '.pm-own', '.ap-btns', 'textarea'].map(x.one);
  let lines = 1; const height = () => parseInt(input.style.height, 10) || 44, end = { get: () => input.value.length };
  input.getClientRects = () => [1];
  Object.defineProperties(input, { scrollHeight: { get: () => 21 + 23 * lines }, offsetHeight: { get: height }, selectionStart: end, selectionEnd: end });
  card.scrollTop = 0;
  at(card, () => 261, () => 463);
  at(own, () => 351, () => 351 + 8 + height(), () => card.scrollTop);
  at(btns, () => 0, () => 60);
  at(x.one('.ap-ask'), () => 300, () => 700, () => card.scrollTop);
  await x.s.run(() => input.focus());
  const write = async (n, text) => { lines = n; await x.s.type('textarea', text); await x.s.settle(); };
  await write(1, '폴더만');
  assert.deepEqual([height(), card.scrollTop], [44, 0], '한 줄이면 그대로');
  await write(3, '폴더만 먼저 나누고 나머지는 다음 주에 해요. 시험은 오늘 돌려요');
  assert.equal(height(), 90);
  assert.ok(own.getBoundingClientRect().bottom <= 403, `칸의 아래 ${own.getBoundingClientRect().bottom} 이 단추 위 403 보다 아래예요`);
  await write(40, '가'.repeat(900));
  assert.equal(height(), Math.floor(composerMax()), '채팅 입력칸과 같은 한도');
  assert.equal(input.style.overflowY, 'auto');
  assert.equal(own.getBoundingClientRect().bottom, 403, '보이는 자리보다 긴 칸은 끝줄이 단추 바로 위에');
  // 답을 비우면 다시 한 줄
  await write(1, '');
  assert.equal(input.style.height, 'auto');
});
