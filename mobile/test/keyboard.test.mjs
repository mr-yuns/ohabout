import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('키보드가 오르내릴 때 대화 목록은 맨 아래 글을 입력칸 위에 붙여 두고, 글이 적으면 움직이지 않는다', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { listShift } = await server.ssrLoadModule('/src/ui/keyboard.js');
    // 긴 목록: 맨 아래를 보던 중이든 위를 보던 중이든 줄어든 만큼 내용을 올립니다.
    assert.equal(listShift({ scrollTop: 2000, scrollHeight: 2600, clientHeight: 600 }, 300), 300);
    assert.equal(listShift({ scrollTop: 500, scrollHeight: 2600, clientHeight: 600 }, 300), 300);
    // 짧은 목록: 줄어든 칸에도 다 들어가면 그대로, 조금 넘치면 넘친 만큼만 올립니다.
    assert.equal(listShift({ scrollTop: 0, scrollHeight: 200, clientHeight: 600 }, 300), 0);
    assert.equal(listShift({ scrollTop: 0, scrollHeight: 400, clientHeight: 600 }, 300), 100);
    // 내려갈 때: 늘어난 만큼 내용을 내리되 맨 위를 넘지 않습니다.
    assert.equal(listShift({ scrollTop: 2300, scrollHeight: 2600, clientHeight: 300 }, -300), -300);
    assert.equal(listShift({ scrollTop: 100, scrollHeight: 400, clientHeight: 300 }, -300), -100);
    assert.equal(listShift({ scrollTop: 0, scrollHeight: 200, clientHeight: 300 }, -300), 0);
  } finally {
    await server.close();
  }
});

test('키보드가 내려갈 때 웹뷰가 밀려 있으면 화면 종류와 관계없이 맨 위로 되돌린다', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/ui/keyboard.js', import.meta.url), 'utf8');
  assert.match(src, /const restoreScroll = \(\) => \{ if \(window\.scrollX \|\| window\.scrollY\) window\.scrollTo\(0, 0\); \};/);
  assert.match(src, /if \(to === 0\) \{ screen = null; restoreScroll\(\); giveBack\(\); \}/);
  assert.doesNotMatch(src, /!p && to === 0/);
});

// 2026-12-23: 대화방 입력칸이 '고치는 동안 숨기는 칸'(display: contents) 안에 들어간 뒤로 화면 바로 아래에서만 찾던 코드가 입력칸을 못 찾아,
// 키보드가 올라올 때 입력칸이 툭 튀고 맨 아래 글이 가려졌어요. 상태 줄·할 일 줄도 입력칸과 함께 올라가야 해요.
// 맨 아래를 보던 중에 키보드가 내려가면 목록 칸이 커지면서 브라우저가 스크롤을 끝에 맞춰 스스로 당겨요. 거기서 또 당겨 맨 아래 글이 300px 아래로 숨었어요.
test('키보드가 내려갔다 올라와도 맨 아래 글은 입력칸 위에 그대로', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { fitList, listShift } = await server.ssrLoadModule('/src/ui/keyboard.js');
    let top = 1527;
    const list = { scrollHeight: 1761, clientHeight: 234, get scrollTop() { top = Math.min(top, this.scrollHeight - this.clientHeight); return top; }, set scrollTop(v) { top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); } };
    const end = () => list.scrollHeight - list.clientHeight - list.scrollTop;
    fitList(list, listShift(list, -301), () => { list.clientHeight = 535; });
    assert.equal(end(), 0, '내려간 뒤에도 맨 아래');
    fitList(list, listShift(list, 301), () => { list.clientHeight = 234; });
    assert.equal(end(), 0, '다시 올라온 뒤에도 맨 아래');
    fitList(list, listShift(list, -301), () => { list.clientHeight = 263; }); // 카드가 함께 커져 목록 칸은 조금만 늘어남(S2I-03)
    assert.equal(end(), 0, '카드가 커져도 맨 아래');
    list.clientHeight = 234;
    list.scrollTop = 900; // 위를 읽던 중이면 읽던 글이 입력칸과 함께
    fitList(list, listShift(list, -301), () => { list.clientHeight = 535; });
    assert.equal(list.scrollTop, 599);
  } finally {
    await server.close();
  }
});

test('키보드를 따라 올라갈 것을 찾는다: 껍데기 안의 입력칸, 목록과 입력칸 사이의 줄, 고치기 카드', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { partsOf } = await server.ssrLoadModule('/src/ui/keyboard.js');
    const el = (cls, { display = 'block', position = 'static', children = [] } = {}) => ({ cls, style: { display, position }, children, isConnected: true, classList: { contains: (c) => cls.split(' ').includes(c) },
      querySelector(sel) { const c = sel.replace(':scope > .', ''); return children.find((x) => x.cls.split(' ').includes(c)) || null; } });
    const styleOf = (x) => x.style;
    const list = el('scroll messages');
    const down = el('to-bottom');
    const composer = el('composer');
    const room = (extra) => el('screen', { children: [el('bar'), el('msg-area', { children: [list, down] }), el('status-line'), el('sr-only', { position: 'absolute' }), ...extra, el('sheet-back', { position: 'fixed' })] });
    const names = (p) => p.under.map((x) => x.cls);

    const open = partsOf(room([el('', { display: 'contents', children: [composer] })]), styleOf);
    assert.equal(open?.dock, composer, '껍데기 안의 입력칸');
    assert.equal(open.list, list);
    assert.equal(open.float, down);
    assert.deepEqual(names(open), ['status-line', 'composer'], '상태 줄도 입력칸과 함께, 시트와 숨은 줄은 빼고');

    const edit = partsOf(room([el('composer composer-edit'), el('', { display: 'none', children: [composer] })]), styleOf);
    assert.equal(edit?.dock.cls, 'composer composer-edit', '고치는 동안에는 고치기 카드');

    const pick = partsOf(el('screen', { children: [el('bar'), el('scroll'), el('dock-action')] }), styleOf);
    assert.deepEqual(names(pick), ['dock-action'], '목록 칸이 없는 화면은 아래 단추만');
    assert.equal(partsOf(el('screen', { children: [el('bar')] }), styleOf), null);
    assert.equal(partsOf(null, styleOf), null);
  } finally {
    await server.close();
  }
});

// ＋ 를 누르면 키보드 자리에 판이 올라와야 해요(D-13). 키보드가 내려간다는 알림은 시트가 올라오기 시작한 뒤에 와서, 판이 키보드 위까지 솟았다가 내려왔어요.
test('키보드가 떠 있을 때 여는 시트는 처음부터 바닥에서 올라오고, 닫히는 시트는 올라오는 키보드에 끌려 올라가지 않는다', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { sheetsOf } = await server.ssrLoadModule('/src/ui/keyboard.js');
    const back = (cls = '') => ({ style: {}, clientHeight: 500, classList: { contains: (c) => cls.split(' ').includes(c) }, querySelector: () => ({ offsetHeight: 300, classList: { contains: () => false } }) });
    const opening = back();
    const under = back();
    const going = back('closing');
    assert.deepEqual(sheetsOf(300, 0, opening, [opening, under]).map((x) => [x.back === under, x.plan]), [[true, 'move']], '지금 여는 시트는 빼고 아래 시트만 키보드와 함께');
    assert.deepEqual(opening.style, {}, '여는 시트의 자리는 건드리지 않음(--kb 가 0 이라 처음부터 바닥)');
    assert.deepEqual(sheetsOf(0, 300, null, [going]).map((x) => x.plan), ['stay']);
    assert.equal(going.style.bottom, '0px', '닫히는 시트는 있던 자리에 묶어 둠');
  } finally {
    await server.close();
  }
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/ui/parts.jsx'), /if \(isTextField\(before\) && !isTextField\(document\.activeElement\)\) keyboardLeaves\(back\.current\);/, '글 칸에서 연 시트는 초점을 가져온 순간 키보드가 내려가기 시작한 것으로');
  assert.match(read('../src/ui/keyboard.js'), /leaves = \(skip\) => \{ if \(!height\) return; const was = height; move\(0, skip\); guessed = was; \};/);
});
