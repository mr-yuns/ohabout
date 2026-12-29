import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

// 2026-12-07 점검: 긴 글이 입력칸 밖으로 나감(H1), 키보드 때 높이 한도(H2), 시트 단추가 키보드에 가림(H5), 크기 조절 손잡이(M2).
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');
const parts = read('../src/ui/parts.jsx');

test('입력칸 둥글기는 한 줄 높이의 반(한 줄이면 알약, 여러 줄이면 모서리만 둥근 상자)이라 긴 글이 칸 밖으로 나가지 않는다', () => {
  assert.match(css, /\.composer-field \{[^}]*border-radius: calc\(var\(--composer-control\) \/ 2\)/);
  assert.doesNotMatch(css, /\.composer-field \{[^}]*border-radius: var\(--r-pill\)/);
  assert.doesNotMatch(css, /\.composer-field \{[^}]*overflow: hidden/); // 보내기 단추의 누르는 칸이 잘림
});

test('대화·AI 입력칸은 같은 자동 높이 훅을 쓰고, 키보드가 떠 있으면 한도를 줄인다', () => {
  for (const f of ['Composer.jsx', 'AiParts.jsx']) assert.match(read(`../src/ui/${f}`), /useAutoGrow\(input, text, composerMax\)/);
  assert.match(parts, /const composerCap = fieldMax\(0\.3, 160\);[^]*?export const composerMax = \(el\) => fieldRoom\(el, composerCap\(\)\);/);
  // 승인 띠는 글을 쓰는 중이라고 접지는 않아요: 시트가 저절로 열리지 않아 이 띠가 유일한 알림(PA5-34). 대화가 세 줄도 안 보일 때만 맨 마지막에(kb-room.test.mjs)
  assert.doesNotMatch(css, /\.kb \.ap-strip/);
});

test('크기 조절 손잡이는 없고, 늘어나는 칸은 AutoTextarea 를 쓴다', () => {
  assert.match(css, /^textarea \{ resize: none; \}/m);
  assert.doesNotMatch(css, /\.task-field textarea \{[^}]*resize/);
  assert.match(read('../src/ui/MobileMessageEdit.jsx'), /<AutoTextarea className="composer-input" rows=\{1\} max=\{composerMax\}/);
  assert.match(read('../src/ui/HomeMemo.jsx'), /<AutoTextarea className="memo-input" rows=\{1\}/);
});

test('시트 단추는 스크롤 밖 SheetFooter 에 둔다', () => {
  assert.match(parts, /<div className="sheet-footer" ref=\{setFoot\} hidden=\{look\.asking\} \/>/);
  // 자리(slot)가 생기기 전에는 아무것도 그리지 않아요(그 자리에 그렸다 옮기면 단추 상태가 초기화·깜박임)
  assert.match(parts, /createContext\(undefined\)/);
  assert.match(parts, /if \(slot === undefined\) return <>\{children\}<\/>;\n  return slot \? createPortal\(children, slot\) : null;/);
  for (const f of ['HomeAi.jsx', 'HomeMemo.jsx', 'Ask.jsx']) assert.match(read(`../src/ui/${f}`), /<SheetFooter>/);
  assert.match(css, /\.sheet-footer \{ flex: none;/);
});

test('긴 글을 붙여 넣어 뒤가 잘리는지 알아본다', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { pasteWillCut, fitField } = await server.ssrLoadModule('/src/ui/parts.jsx');
    const field = (value, start = value.length, end = value.length) => ({ value, selectionStart: start, selectionEnd: end });
    assert.equal(pasteWillCut(field('가'.repeat(100)), '나'.repeat(100), 20000), false);
    assert.equal(pasteWillCut(field('가'.repeat(100)), '나'.repeat(20000), 20000), true);
    assert.equal(pasteWillCut(field('가'.repeat(100), 0, 100), '나'.repeat(20001), 20000), false); // 고른 글을 바꿔 붙이면 그만큼 빼요
    // 높이: 한도까지만 늘고, 한도에 닿으면 스크롤을 켭니다.
    const el = (scrollHeight) => ({ value: 'x', scrollHeight, style: {} });
    const small = el(80); fitField(small, 160);
    assert.deepEqual([small.style.height, small.style.overflowY], ['80px', 'hidden']);
    const big = el(500); fitField(big, 160);
    assert.deepEqual([big.style.height, big.style.overflowY], ['160px', 'auto']);
    // 긴 글의 끝에 이어 쓰는 중이면 키보드가 올라와 칸이 낮아져도 쓰는 줄이 보임. 가운데를 고치거나 쓰는 중이 아니면 그 자리
    const long = (at, now = true) => { const x = { ...el(500), value: '가'.repeat(300), selectionStart: at, scrollTop: 340 }; globalThis.document = { activeElement: now ? x : null }; try { fitField(x, 122); } finally { delete globalThis.document; } return x.scrollTop; };
    assert.deepEqual([long(300), long(20), long(300, false)], [500, 340, 340]);
    // 재는 순간 겉칸이 줄면 위의 대화가 늘었다 줄며 맨 아래 글이 가려져요: 한 줄로 줄여 재는 동안 겉칸 높이를 붙들고, 끝나면 되돌려요.
    const box = { offsetHeight: 116, style: { minHeight: '' } };
    const seen = [];
    const typed = { value: 'x', parentElement: box, get scrollHeight() { seen.push([this.style.height, box.style.minHeight]); return 80; }, style: {} };
    fitField(typed, 160);
    assert.deepEqual(seen[0], ['auto', '116px']);
    assert.equal(box.style.minHeight, '');
    // 접어 둔(display: none) 칸은 재지 않아요: 0으로 재져 다시 보일 때 여러 줄 쓰던 글이 한 줄로 줄었어요. 비운 칸은 그대로 한 줄로.
    const folded = { ...el(0), style: { height: '120px' }, getClientRects: () => [] }; fitField(folded, 160);
    assert.equal(folded.style.height, '120px');
    const cleared = { ...folded, value: '', style: { height: '120px' } }; fitField(cleared, 160);
    assert.equal(cleared.style.height, 'auto');
  } finally {
    await server.close();
  }
});

test('every composer (channel, DM, thread, AI, workspace) shares one aligned control size and collapses an unused status row', () => {
  const roomCss = read('../src/ui/room.css');
  // 마지막 규칙이 이기므로 같은 선택자의 마지막 블록을 봄(입력창 하나: mobile.css '입력창 하나')
  function rule(src, selector) {
    const parts = src.split('\n' + selector + ' {');
    assert.ok(parts.length > 1, selector);
    return parts[parts.length - 1].split('}')[0];
  }
  assert.match(rule(roomCss, '.room-screen .status-line:empty'), /height: 0/);
  assert.match(rule(css, '.composer'), /--composer-control: clamp\(44px, 2\.75rem, 56px\)/);
  assert.match(rule(css, '.composer-attach'), /height: var\(--composer-control\)/);
  assert.match(rule(css, '.composer-field'), /padding: 0/);
  assert.match(rule(css, '.composer-field'), /min-height: var\(--composer-control\)/);
  const field = rule(css, '.composer textarea');
  assert.match(field, /font-size: var\(--fs-input\)/, '입력칸 글자는 16(iOS 확대 방지)');
  assert.match(field, /min-height: calc\(var\(--composer-control\) - 2px\)/);
  const send = rule(css, '.composer-field .composer-send');
  assert.match(send, /height: var\(--composer-control\)/);
  assert.match(send, /background-clip: content-box/);
  assert.doesNotMatch(roomCss, /\.room-screen \.composer-(attach|field|send)/, '방 화면만 다른 입력창 모양을 두지 않음');
});

test('찾기 칸과 입력칸은 보이는 칸 어디를 눌러도 글쓰기를 시작해요: 테두리 칸이 그 글 칸의 이름표(label)이거나 빈 곳을 받아요(S2M-09)', async () => {
  const from = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  // 테두리가 있는 찾기 칸은 모두 label(지우기 단추는 안에 있어도 따로 눌려요)
  for (const [f, cls] of [['../src/ui/tabParts.jsx', 'search'], ['../src/ui/AgentDetail.jsx', 'work-say'], ['../../app/src/components/PeoplePicker.jsx', 'search-field'], ['../../app/src/components/TargetMenu.jsx', 'menu-search'],
    ['../../app/src/components/InfoPanel.jsx', 'search-field'], ['../../app/src/components/WorkspacePanel.jsx', 'menu-search'], ['../../app/src/dialogs/ChatGroupDialog.jsx', 'search-field'], ['../../app/src/dialogs/RoomDialogs.jsx', 'search-field'], ['../../app/src/dialogs/Settings.jsx', 'search-field']]) {
    assert.match(from(f), new RegExp(`<label className="${cls}[ "]`), f);
    assert.doesNotMatch(from(f), new RegExp(`<div className="${cls}[ "]`), f);
  }
  for (const f of ['Search.jsx', 'RoomMessageSearch.jsx']) assert.match(from(`../src/ui/${f}`), /<label className=\{`ms-field/);
  for (const f of ['Composer.jsx', 'AiParts.jsx', 'SvcBots.jsx', 'Ask.jsx', 'MobileMessageEdit.jsx']) assert.match(from(`../src/ui/${f}`), /className=(?:"composer-card(?: line)?"|\{`composer-card[^`]*`\}) \{\.\.\.writeArea\}/, f);
  const { writeArea } = await import('../src/ui/focusZoom.js');
  let focused = 0;
  const card = { querySelector: (q) => (q === 'textarea' ? { focus: () => { focused += 1; } } : null), matches: () => false };
  const tap = (target) => { let kept = false; const e = { target, currentTarget: card, preventDefault: () => { kept = true; } }; focused = 0; writeArea.onMouseDown(e); writeArea.onClick(e); return [kept, focused]; };
  const part = (cls) => ({ matches: (sel) => sel.split(', ').some((x) => x.endsWith(cls)) });
  assert.deepEqual([tap(card), tap(part('.composer-tools')), tap(part('.grow')), tap(part('.composer-text'))], [[true, 1], [true, 1], [true, 1], [true, 1]], '쓰는 중이면 키보드가 내려갔다 올라오지 않게 초점도 지켜요');
  assert.deepEqual([tap(part('.icon-btn')), tap(part('.composer-input'))], [[false, 0], [false, 0]], '단추와 글 칸은 그대로');
});
