// 시트가 겹쳤다 풀릴 때 초점이 어디로 가는지. 작은 문서는 어디든 초점을 받으므로, 여기서는 브라우저처럼 숨은 시트·inert 안에서는 받지 않게 해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone } from './support/screen.mjs';

const h = React.createElement;
const noop = () => {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** late: 숨김이 풀린 뒤에도 초점을 받지 못하는 횟수('움직임 줄이기'의 1ms 전환) */
function browserFocus(s, late = 0) {
  const { createElement } = s.doc; const misses = new Map(); const log = [];
  const shut = (el) => { for (let n = el; n?.nodeType === 1; n = n.parentNode) if (n.inert === true || n.hasAttribute('inert') || / covered\b/.test(n.getAttribute('class') || '')) return n; return null; };
  const wasCovered = new Set();
  s.doc.createElement = (tag) => {
    const el = createElement(tag); const set = el.setAttribute.bind(el);
    el.setAttribute = (k, v) => { if (k === 'class' && / covered\b/.test(v)) wasCovered.add(el); set(k, v); };
    el.focus = () => {
      if (!el.isConnected || shut(el)) { log.push(['no', el.textContent]); return; }
      const back = el.closest('.sheet-back');
      if (back && wasCovered.has(back)) { const n = misses.get(back) || 0; if (n < late) { misses.set(back, n + 1); log.push(['late', el.textContent]); return; } }
      s.doc.activeElement = el; log.push(['ok', el.textContent]);
    };
    return el;
  };
  return log;
}
const sheetOf = (s) => s.doc.activeElement?.closest?.('.sheet')?.getAttribute('aria-label');
async function stack(t, late) {
  const parts = await load('ui/parts.jsx');
  const s = await phone(t); browserFocus(s, late);
  const Page = ({ ask = false, below = true, extra = null }) => h(React.Fragment, null,
    h(parts.Sheet, { open: below, onClose: noop, title: '공지' }, h(parts.SheetAction, { onClick: noop }, '내리기')),
    h(parts.ConfirmSheet, { open: ask, onClose: noop, onConfirm: noop, title: '공지를 내릴까요?' }), extra);
  return { s, parts, show: async (p) => { await s.open(Page, p); await s.run(() => wait(60)); } };
}

for (const late of [0, 3]) {
  test(`확인 시트를 닫으면 아래 시트로 초점이 돌아가요(숨김이 ${late}번 늦게 풀려도)`, async (t) => {
    const { s, show } = await stack(t, late);
    await show({});
    assert.equal(sheetOf(s), '공지');
    await show({ ask: true });
    assert.equal(sheetOf(s), '공지를 내릴까요?');
    await show({});
    assert.equal(sheetOf(s), '공지');
    assert.ok(!s.doc.activeElement.closest('[inert]'));
  });
}

test('숨김이 풀리기를 기다리는 동안 다른 곳이 초점을 가져가면 빼앗지 않아요', async (t) => {
  const { s, show } = await stack(t, 5);
  await show({}); await show({ ask: true });
  const other = s.doc.createElement('input'); s.doc.body.appendChild(other);
  t.after(() => other.remove());
  const { requestAnimationFrame: raf } = globalThis; let first = true;
  globalThis.requestAnimationFrame = (fn) => { if (first) { first = false; other.focus(); } return raf(fn); };
  await show({});
  assert.equal(first, false);
  assert.equal(s.doc.activeElement, other);
});

test('확인과 아래 시트가 함께 닫히면 닫힌 시트로 초점을 보내지 않아요', async (t) => {
  const { s, show } = await stack(t, 3);
  await show({}); await show({ ask: true }); await show({ below: false });
  assert.ok(!s.doc.activeElement?.closest?.('.sheet') || s.doc.activeElement.closest('[inert]'), sheetOf(s));
});

test('사진 보기가 시트 위에 떠 있으면 아래에서 확인이 닫혀도 초점은 사진 보기에 남아요', async (t) => {
  const { default: ImageViewer } = await load('ui/ImageViewer.jsx');
  const { s, show } = await stack(t, 3);
  await show({}); await show({ ask: true });
  const extra = h(ImageViewer, { src: 'data:,', alt: '사진', title: '사진', onClose: noop });
  await show({ ask: true, extra });
  const inViewer = () => !!s.doc.activeElement?.closest?.('.iv') || /iv-/.test(s.doc.activeElement?.getAttribute?.('class') || '');
  assert.ok(inViewer(), s.doc.activeElement?.getAttribute?.('class'));
  await show({ extra });
  assert.ok(inViewer(), s.doc.activeElement?.getAttribute?.('class'));
});

test('승인 시트가 위에 떠 있으면 아래에서 확인이 닫혀도 아래 시트가 초점을 가져가지 않아요', async (t) => {
  const { ApprovalSheet } = await load('ui/Approvals.jsx');
  const { s, show } = await stack(t, 0);
  await show({}); await show({ ask: true });
  const a = { id: 'a1', kind: 'exec', tool: 'Bash', title: '명령', command: 'npm test', canRespond: true, expiresAt: Date.now() + 6e5 };
  const extra = h(ApprovalSheet, { a, list: [a], onClose: noop, onRespond: async () => {} });
  await show({ ask: true, extra });
  await show({ extra });
  assert.notEqual(sheetOf(s), '공지');
  await show({});
  assert.equal(sheetOf(s), '공지', '승인 시트까지 닫히면 남은 시트로');
  await s.run(() => wait(750)); // 승인 시트의 이어 누름 막기(pressGuard) 시계가 시험 뒤로 넘어가지 않게
});

test('봇 화면: 매크로를 지울까 묻다 그만두면 초점은 숨지 않은 화면에 있어요', async (t) => {
  const { parts, s } = await stack(t, 3);
  const Page = ({ ask, edit }) => h(parts.FormScreen, { title: '봇', open: true, onClose: noop, onSave: noop }, h('button', { type: 'button' }, '지우기'),
    h(parts.ConfirmSheet, { open: ask, onClose: noop, onConfirm: noop, title: '매크로를 지울까요?' }), h(parts.Sheet, { open: edit, onClose: noop, title: '매크로 고치기' }, h('p', null, '글')));
  const show = async (p) => { await s.open(Page, { ask: false, edit: false, ...p }); await s.run(() => wait(60)); };
  await show({}); await s.run(() => s.button('지우기').focus());
  await show({ ask: true });
  assert.equal(sheetOf(s), '매크로를 지울까요?');
  await show({});
  assert.equal(s.doc.activeElement, s.button('지우기'));
  await show({ edit: true });
  assert.equal(sheetOf(s), '매크로 고치기');
  await show({});
  assert.equal(s.doc.activeElement, s.button('지우기'));
});

test('승인 시트: 글 칸에서 열리면 시트가 초점을 받고, 뜬 채로 요청이 바뀌면 앞 요청의 단추와 답 칸에 초점을 남기지 않아요', async (t) => {
  const { ApprovalSheet } = await load('ui/Approvals.jsx');
  const s = await phone(t); browserFocus(s);
  const ask = (id, more = {}) => ({ id, kind: 'tool', tool: 'Bash', title: '명령', command: `npm run ${id}`, canRespond: true, expiresAt: Date.now() + 6e5, ...more });
  const [a, b] = [ask('a1'), ask('b2')];
  const c = ask('c3', { kind: 'choice', questions: [{ question: '어디로 할까요?', options: [{ label: '서울' }, { label: '부산' }] }] });
  const Page = ({ now }) => h(React.Fragment, null, h('textarea', { id: 'draft' }), h(ApprovalSheet, { a: now, list: now ? [now] : [], onClose: noop, onRespond: async () => {} }));
  const show = async (now) => { await s.open(Page, { now }); await s.run(() => wait(60)); };
  const onSheet = (why) => assert.equal(s.doc.activeElement?.getAttribute?.('role'), 'dialog', `${why}: ${s.doc.activeElement?.tagName}`);
  await show(null);
  await s.run(() => s.all('#draft')[0].focus());
  await show(a); onSheet('글 칸에서 열림');
  const inSheet = (tag) => s.all(tag).filter((x) => x.closest('.ap-btns') || (tag !== 'button' && x.closest('.sheet')));
  await s.run(() => inSheet('button').at(-1).focus());
  assert.equal(s.doc.activeElement.tagName, 'BUTTON');
  await show(b); onSheet('단추에 초점이 있던 채 바뀜');
  await s.run(() => inSheet('button').at(-1).focus());
  await show(c); onSheet('답을 고르는 요청으로 바뀜');
  await s.run(() => [...inSheet('textarea'), ...inSheet('input')].at(-1).focus());
  await show(a); onSheet('답 칸에 쓰던 채 바뀜');
  await s.run(() => wait(750));
});

test('스스로 초점을 잡은 글 칸은 시트가 제목으로 빼앗지 않고, 커서는 글 끝에. 글 칸이 없는 시트는 제목부터', async (t) => {
  const { s, parts } = await stack(t, 0);
  const Name = () => { const at = React.useRef(null); React.useLayoutEffect(() => { at.current.setSelectionRange = (...a) => { at.current.picked = a; }; at.current.focus(); }, []); return h('input', { ref: at, defaultValue: '기획 모음', className: 'nm' }); };
  await s.open(() => h(parts.Sheet, { open: true, onClose: noop, title: '이름 바꾸기' }, h(Name)), {});
  await s.run(() => wait(60));
  const field = s.all('.nm')[0]; field.value = '기획 모음';
  assert.ok(s.doc.activeElement === field, s.doc.activeElement?.nodeName);
  assert.equal(field.picked?.length, 2);
  await s.open(() => h(parts.Sheet, { open: true, onClose: noop, title: '고르기' }, h(parts.SheetAction, { onClick: noop }, '복사')), {});
  await s.run(() => wait(60));
  assert.equal(s.doc.activeElement.nodeName.toLowerCase(), 'h2');
});

test('시트를 닫으면 뒤에 남은 글자 선택을 풀어요. 글 칸에서 고른 글은 그대로', async (t) => {
  const { s, show } = await stack(t, 0);
  let picked = 0; const at = { type: 'Range', anchorNode: s.doc.body, removeAllRanges() { picked += 1; } };
  s.doc.getSelection = () => at;
  await show({}); await show({ below: false });
  assert.equal(picked, 1);
  at.type = 'Caret';
  await show({}); await show({ below: false });
  assert.equal(picked, 1);
});
