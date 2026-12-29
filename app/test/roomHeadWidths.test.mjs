// 나눈 화면의 채널 머리 줄(RM-03·10·13): 어느 폭에서도 채널 이름이 알아볼 만큼 남고, 칩·단추가 반쯤 잘리지 않아요.
// RoomHeader 를 실제로 그리고 폭은 스타일 파일의 값으로 셈해요(shell.css·styles.css 의 여백·틈·칩, 한글 14px·숫자 7px).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { loadMac, mac } from './support/macScreen.mjs';

const Mac = await loadMac({ RoomHeader: 'src/components/Room.jsx#RoomHeader' });
const noop = () => {};
const has = (el, c) => ` ${el.getAttribute?.('class') || ''} `.includes(` ${c} `);
const kidsOf = (el) => [...el.childNodes].filter((c) => c.nodeType === 1);
const chars = (s, px) => [...String(s || '')].reduce((n, c) => n + (/[가-힣]/.test(c) ? px : /\s/.test(c) ? px * 0.3 : px * 0.55), 0);
const lined = (list, gap) => list.reduce((n, x) => n + x, 0) + gap * Math.max(0, list.length - 1);
/** 눌리지 않을 때의 폭 */
function wide(el) {
  if (el.tagName === 'H1') return chars(el.textContent, 14);
  if (has(el, 'stage-chip')) return (has(el, 'n-only') ? 16 : 24) + lined(kidsOf(el).map((c) => (c.tagName.toLowerCase() === 'svg' ? 11 : has(c, 'stage-n') ? 12 : has(c, 'stage-count') ? chars(c.textContent, 12) : has(c, 'stage-label') ? chars(c.textContent, 12) : 7)), 4);
  if (has(el, 'notice-chip')) return 16 + 13 + 4 + chars(el.textContent, 12);
  if (has(el, 'svc-head-chip')) return (el.textContent ? 24 + 14 + 4 + chars(el.textContent, 12) : 30) + 4;
  if (has(el, 'room-title-edit')) return 24 - 4;
  if (has(el, 'head-meta')) return 14;
  if (has(el, 'chip')) return 16 + chars(el.textContent, 12);
  if (has(el, 'room-crumb')) return Math.min(120, chars(el.textContent, 14));
  if (has(el, 'room-crumb-sep')) return 6;
  return 28; // 도구 묶음의 그림 단추
}

/** 머리 줄 전체 폭이 width 인 칸에 그려요 */
async function head(t, width, { room = {}, info = {}, hidden = false, labelCut = false, ...props } = {}) {
  const s = await mac(t, Mac);
  const seen = new Set();
  let shown = !hidden;
  const row = () => s.doc.querySelector('.room-nrow');
  const tools = () => { const box = s.doc.querySelector('.room-tools'); return lined(kidsOf(box).map((c) => (has(c, 'room-tool-group') ? kidsOf(c).reduce((n, b) => n + wide(b), 0) : wide(c))), 8); };
  const space = () => (shown ? width - 28 - 16 - tools() - 40 : 0); // 여백 16+12, 제목과 도구 사이 16, 얼굴 30 + 틈 10
  const least = (h1) => { const min = /^min\(([\d.]+)px, 6em, 45%\)$/.exec(h1.style.minWidth || ''); return Math.min(min ? Number(min[1]) : Infinity, 84, space() * 0.45); };
  const need = () => lined(kidsOf(row()).map((c) => (c.tagName === 'H1' ? least(c) : wide(c))), 6);
  const make = s.doc.createElement.bind(s.doc);
  const measure = { clientWidth: (el) => (has(el, 'stage-label') ? (labelCut ? 21 : 40) : has(el, 'room-header') ? (shown ? width : 0) : has(el, 'room-nrow') ? space() : 0), scrollWidth: (el) => (has(el, 'stage-label') ? 40 : has(el, 'room-nrow') ? Math.max(space(), shown ? need() : 0) : 0) };
  s.doc.createElement = (tag) => {
    const el = make(tag);
    for (const [k, f] of Object.entries(measure)) Object.defineProperty(el, k, { configurable: true, get: () => f(el) });
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, height: 28, width: shown && el.tagName === 'H1' ? wide(el) : 0 });
    const find = el.querySelector.bind(el); // 작은 문서는 :scope 를 몰라요
    el.querySelector = (sel) => { const of = /^:scope > (\.?)([\w-]+)$/.exec(sel); return of ? kidsOf(el).find((c) => (of[1] ? has(c, of[2]) : c.tagName === of[2].toUpperCase())) || null : find(sel); };
    return el;
  };
  const had = { style: globalThis.getComputedStyle, ro: globalThis.ResizeObserver };
  globalThis.getComputedStyle = () => ({ paddingLeft: '16px', paddingRight: '12px', getPropertyValue: () => '' });
  // 진짜처럼: 지켜보기 시작하면 배치가 끝난 뒤 한 번, 그 뒤로는 폭이 바뀔 때 알려요
  globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe(el) { this.el = el; seen.add(this); } unobserve() {} disconnect() { seen.delete(this); } };
  t.after(() => { globalThis.getComputedStyle = had.style; globalThis.ResizeObserver = had.ro; });
  const told = new Set();
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) {
      const fresh = [...seen].filter((o) => !told.has(o));
      if (!fresh.length) return;
      await act(async () => { for (const o of fresh) { told.add(o); o.fn([{ contentRect: { width: Math.max(0, measure.clientWidth(o.el) - (has(o.el, 'room-header') ? 28 : 0)) } }]); } });
    }
    throw new Error('머리 줄이 멈추지 않고 다시 그려요');
  };
  const snap = { room: { id: 1, title: '결제 배포 준비', kind: 'feature', visibility: 'private', stage: 'build', ...room }, me: { role: 'owner' }, members: [] };
  await s.open(Mac.RoomHeader, { snap, user: { id: 1, name: '나' }, info: { id: 1, ...info }, online: new Set(), onPanel: noop, onRoomAction: noop, onStage: noop, onFlowOpen: noop, onGuideOpen: noop, onSearch: noop, onShowNotice: noop, onToast: noop, ...props });
  await settle();
  const name = () => { const list = kidsOf(row()); const h1 = list.find((c) => c.tagName === 'H1'); return Math.min(wide(h1), space() - lined([0, ...list.filter((c) => c !== h1).map(wide)], 6)); };
  return { ...s, space, need, name, row, show: async () => { shown = true; told.clear(); await settle(); }, chip: () => s.doc.querySelector('.stage-chip')?.textContent || '' };
}

const flowLine = { n: '③', tone: 'busy', counts: { done: 3, total: 5 }, countText: '할 일 3/5', aria: '③ 구현, 할 일 3/5' };
const full = { info: { favorite: true, muted: true }, flowLine, svcCount: 2, noticeCount: 1, spaceName: '플랫폼 팀' };
const cases = {
  '표시와 칩이 모두 있는 채널': full,
  '보관한 채널': { ...full, room: { archived: true } },
  '보통 채널': { flowLine, svcCount: 0 },
  '논의 채널': { room: { kind: 'talk' }, info: { favorite: true }, svcCount: 1 },
};
for (const [what, props] of Object.entries(cases)) {
  test(`나눈 화면(330~560px)의 모든 폭에서 채널 이름이 네 글자 넘게 남고 칩이 잘리지 않아요: ${what}`, async (t) => {
    for (let width = 330; width <= 560; width += 10) await t.test(`${width}px`, async (t) => {
      const h = await head(t, width, props);
      assert.ok(h.need() <= h.space() + 1, `넘침 ${Math.round(h.need() - h.space())}px: ${h.row().textContent}`);
      assert.ok(h.name() >= 56, `이름 ${Math.round(h.name())}px`);
    });
  });
}

test('가려진 칸(폭 0)에서 그려져도 보일 때 이름의 최소 폭을 다시 재요(RM-13: 화면을 나누면 이름이 "배." 한 글자)', async (t) => {
  const h = await head(t, 374, { ...full, hidden: true });
  const h1 = kidsOf(h.row()).find((c) => c.tagName === 'H1');
  assert.doesNotMatch(h1.style.minWidth || '', /min\(0px/);
  await h.show();
  assert.match(h1.style.minWidth, /^min\([1-9][\d.]*px, 6em, 45%\)$/);
  assert.ok(h.name() >= 56, `이름 ${Math.round(h.name())}px`);
});

test('진행 칩의 수는 진행 줄과 같은 말 "할 일 3/5"(RM-03)', async (t) => {
  const h = await head(t, 700, { flowLine });
  assert.match(h.chip(), /할 일 3\/5/);
});

test('채널 이름이 길어 단계 이름이 "구.."처럼 잘리면 단계 이름을 빼고 수만 남겨요. 도는 표시 옆에는 번호를 두지 않아요', async (t) => {
  for (const labelCut of [false, true]) await t.test(labelCut ? '잘림' : '다 들어감', async (t) => {
    const h = await head(t, 900, { flowLine, room: { title: '결제 화면 개편과 정산 자동화 준비 채널' }, labelCut });
    assert.equal(h.all('.stage-label').length, labelCut ? 0 : 1);
    assert.match(h.chip(), labelCut ? /^할 일 3\/5$/ : /^[^④]+할 일 3\/5$/);
  });
});

test('좁은 칸에서도 진행 칩에 글자가 남아요: 도는 표시와 "3/5"(그림 둘만 남으면 무슨 단추인지 알 수 없음)', async (t) => {
  await t.test('도는 중', async (t) => {
    const h = await head(t, 380, { flowLine });
    assert.equal(h.chip(), '3/5');
  });
  await t.test('할 일이 없고 멈춤', async (t) => {
    const h = await head(t, 380, { flowLine: { ...flowLine, tone: 'idle', counts: { done: 0, total: 0 }, countText: '' } });
    assert.equal(h.chip(), '④');
  });
});
test('좁아지면 칩의 ∨ 를 별·자물쇠보다 먼저 빼요', async (t) => {
  const seen = [];
  for (let width = 460; width >= 330; width -= 10) await t.test(`${width}px`, async (t) => {
    const h = await head(t, width, { flowLine, info: { favorite: true } });
    const marks = h.row().querySelectorAll('.head-meta').length, svgs = kidsOf(h.row()).find((c) => has(c, 'stage-chip')).querySelectorAll('svg').length;
    seen.push(`${marks}/${svgs}`);
    if (!marks) assert.equal(svgs, 0, '표시가 빠졌으면 ∨ 는 이미 없어요');
  });
  assert.ok(seen.includes('2/0'), `∨ 없이 별·자물쇠가 남는 폭이 있어요: ${seen.join(' ')}`);
});
