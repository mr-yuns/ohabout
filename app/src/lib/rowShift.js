// 글 아래에 반응 줄이 처음 붙거나 없어질 때, 그 높이만큼 다른 글이 한 프레임에 튀지 않고 미끄러져요(2026-12-23 QA, Mac·폰 함께).
// 맨 아래를 보던 중이면 위쪽 글이 밀려 올라가고, 위로 올려 읽던 중이면 아래쪽 글이 밀려 내려가요. 움직인 줄만, 움직인 만큼만 옮겨요.
// 화면 위로 지나간 글이 바뀌면 보이는 글은 아예 움직이지 않아요: 그만큼 스크롤을 옮겨요(iPhone 은 미끄러짐이 끊기지 않게 여백을 거쳐서, hold).
import { Component } from 'react';
import { endOf, rowsBox, rowsInView, slideRows, slidesOf } from './glide.js';

const BOX = '.thread, .thread-scroll, .messages';
const reduced = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const open = new WeakMap(); // 스크롤 칸 → 이번에 바뀌는 줄들(한 번에 여러 글에 반응이 붙어도 한 번만 옮겨요)

// iOS(26 까지)는 스크롤 자리를 스스로 맞추지 않고, 손을 뗀 뒤 미끄러지는 동안 scrollTop 을 바꾸면 그 자리에서 뚝 멈춰요.
export const STILL_MS = 120; // 이만큼 스크롤이 그대로면 멈춘 것
const anchors = () => !!globalThis.CSS?.supports?.('overflow-anchor', 'auto');
let fingers = 0;
for (const type of ['touchstart', 'touchend', 'touchcancel']) globalThis.addEventListener?.(type, (e) => { fingers = e.touches.length; }, { passive: true, capture: true });
const holds = new WeakMap(); // 스크롤 칸 → { el: 여백을 둔 첫 줄, base: 원래 여백, by: 맞춘 양, shown: 화면에 적은 양, show }

/** 커진 만큼(by) 첫 줄의 여백을 줄여 보이는 글을 바로 제자리에 두고, 멈추고 손을 뗀 뒤에 스크롤로 바꿔요(그때도 보이는 자리는 같음).
 * 그 전에 맨 위에 가까워지면 여백을 남은 거리만큼으로 조금씩 돌려놓아요: 첫 줄이 잘리거나 위가 비어 보이지 않아요. */
export function hold(box, by) {
  let h = holds.get(box);
  if (!h?.el.isConnected) {
    const el = rowsBox(box).firstElementChild;
    if (!el) return;
    holds.set(box, h = { el, base: parseFloat(getComputedStyle(el).marginTop) || 0, by: 0 });
    h.show = () => {
      const left = Math.max(0, box.scrollTop);
      if (Math.abs(h.by) > left) h.by = Math.sign(h.by) * left;
      if (h.by !== h.shown) h.el.style.marginTop = `${h.base - (h.shown = h.by)}px`;
    };
    box.addEventListener?.('scroll', h.show, { passive: true });
    const done = () => box.removeEventListener?.('scroll', h.show);
    let last = box.scrollTop;
    const wait = () => setTimeout(() => {
      if (holds.get(box) !== h) { done(); return; }
      if (fingers || box.scrollTop !== last) { last = box.scrollTop; wait(); return; }
      holds.delete(box);
      done();
      if (!h.el.isConnected) return;
      h.el.style.marginTop = '';
      box.scrollTop = last + h.by;
    }, STILL_MS);
    wait();
  }
  h.by += by;
  h.show();
}

/** 바뀌기 직전의 모습을 적어요: 스크롤 자리와 그 글 줄의 높이 */
export function look(row) {
  const box = row?.closest?.(BOX);
  if (!box || typeof ResizeObserver === 'undefined') return null;
  const list = rowsBox(box);
  let top = row;
  while (top && top.parentNode !== list) top = top.parentNode; // 고르기 줄(.pick-wrap)처럼 한 겹 더 감싼 글
  if (!top) return null;
  let was = open.get(box);
  if (!was) open.set(box, was = { box, top: box.scrollTop, slides: slidesOf(box), rows: new Map(), passed: new Set(), added: [] });
  if (!was.rows.has(top)) {
    was.rows.set(top, top.offsetHeight);
    if (top.getBoundingClientRect().bottom <= box.getBoundingClientRect().top) was.passed.add(top); // 화면 위로 지나간 글
  }
  return was;
}

/** 줄마다 얼마나 밀렸는지(px, 아래가 +). scrolled: 스크롤이 내려간 양 · grown: 줄 → 늘어난 높이. 바뀐 줄은 머리를 기준으로 세요. */
export function shifts(rows, scrolled, grown) {
  let above = 0;
  return new Map(rows.map((row) => { const y = scrolled - above; above += grown.get(row) || 0; return [row, y]; }));
}

/** 바뀐 뒤, 화면에 그리기 전에: 대화가 맨 아래로 따라 내려가는 것까지 끝난 자리를 보고 옮겨요(ResizeObserver 는 만든 차례로 불러 대화의 것이 먼저예요). */
export function settle(was, added = null) {
  if (added) was.added.push(added);
  if (was.watch) return;
  was.watch = new ResizeObserver(() => { was.watch.disconnect(); open.delete(was.box); move(was); });
  was.watch.observe(was.box);
}

function move({ box, top, slides, rows, passed, added }) {
  const grown = new Map([...rows].map(([row, h]) => [row, row.isConnected ? row.offsetHeight - h : 0]));
  const unseen = [...passed].reduce((sum, row) => sum + grown.get(row), 0);
  let scrolled = box.scrollTop - top;
  if (unseen && anchors()) { if (!scrolled) { box.scrollTop = top + unseen; scrolled = unseen; } } // 브라우저가 이미 맞췄으면 그대로
  else if (unseen && endOf(box) - box.clientHeight - box.scrollTop > 2) { hold(box, unseen); scrolled = unseen; } // 맨 아래를 따라가던 중이면 이미 끝까지 내려가 있음
  if (slidesOf(box) !== slides || document.hidden || reduced()) return; // 같은 때 새 글이 와서 이미 옮기고 있거나, 보는 사람이 없거나, 움직임 줄이기
  const by = shifts([...rowsBox(box).children], scrolled, grown);
  const far = Math.max(...[...by.values()].map(Math.abs));
  if (!far || far >= box.clientHeight) return;
  // 새로 붙은 것과 그 아래는 줄과 함께 끌려오지 않고 제자리에서 나타나요(반응은 톡 붙고, 말풍선이 비켜 줘요).
  const still = [];
  for (const el of added) {
    const row = [...rows.keys()].find((r) => r.contains(el));
    const y = -(by.get(row) || 0);
    for (let e = el; row && y && e; e = e.nextElementSibling) still.push({ el: e, y });
  }
  slideRows(box, (row) => by.get(row) || 0, { rows: rowsInView(box, far), still });
}

/**
 * 글 아래 줄 하나를 감싸요. on: 지금 보이는지 · row: 글 줄(ref) · find: 그 줄을 찾는 말(글 줄 안에서).
 * 처음 그릴 때와 대화를 나갈 때는 아무것도 재지 않아요(바뀔 때만, React 가 화면을 고치기 직전에 한 번).
 */
export class RowShift extends Component {
  getSnapshotBeforeUpdate(prev) { return prev.on === this.props.on ? null : look(this.props.row.current); }

  componentDidUpdate(prev, state, was) {
    if (was) settle(was, this.props.on ? this.props.row.current?.querySelector(this.props.find) : null);
  }

  render() { return this.props.children ?? null; }
}
