// 답이 흐르는 동안 위로 올려 읽는 사람의 글을 지켜요(간단히 보기, Mac AiChat·폰 AiParts 가 함께 씀).
// 도구를 쓰면 앞의 말은 "명령 N개 실행" 한 줄로 접히는데, 그 말을 읽던 사람에게는 읽던 글이 사라지는 것이었어요.
//  · useReading: 맨 아래를 떠나 읽는 중인지  · useTurnHold: 읽는 동안 접지 않을 것(turnProgress.js holdTurn)
//  · ReadingSpot: 읽는 중에 답이 끝나 접힐 때, 보던 글이 같은 높이에 남게 스크롤을 맞춤
// 시험: test/turnHold.test.mjs
import { Component, useCallback, useEffect, useRef, useState } from 'react';
import { holdTurn } from './turnProgress.js';
import { anchorDelta } from './liveRows.js';

export const SETTLE_MS = 160; // 맨 아래에 닿고 스크롤이 이만큼 멎은 뒤에 접어요(손가락·관성으로 움직이는 중에 글이 줄지 않게)
const KEPT = 20;

/** stick: 맨 아래를 따라가는 중인지(ref). 그 값이 바뀌었을 수 있을 때마다 sync() 를 불러요. → [읽는 중인지, sync] */
export function useReading(stick, first = false) {
  const [reading, setReading] = useState(first);
  const late = useRef(0);
  const sync = useCallback(() => {
    clearTimeout(late.current);
    if (!stick.current) setReading(true);
    else late.current = setTimeout(() => setReading(!stick.current), SETTLE_MS);
  }, [stick]);
  useEffect(() => () => clearTimeout(late.current), []);
  return [reading, sync];
}

const kept = new Map(); // 차례 → 접지 않을 것. 다른 화면에 갔다 와도 읽던 글이 접혀 있지 않게
/** 다음 그리기의 접지 않을 것(순수에 가까움: at 과 kept 만 바꿈). at: { turn, segs, hold } 지난번에 그린 것 */
export function nextHold(at, { reading, turn, segs }) {
  const same = at.turn === turn;
  if (!turn || !reading) {
    if (same) kept.delete(turn); // 화면을 옮긴 첫 그리기(읽던 자리를 아직 되살리지 않음)에서는 지우지 않아요
    at.hold = null;
  } else if (!same || !at.hold) {
    at.hold = kept.get(turn) || holdTurn(same ? at.segs : segs); // 바로 전에 보이던 모습 그대로
    kept.set(turn, at.hold);
    while (kept.size > KEPT) kept.delete(kept.keys().next().value);
  }
  at.turn = turn;
  at.segs = segs;
  return at.hold;
}
/** turn: 도는 차례 번호(없으면 '') · segs: 그릴 조각 묶음들 → quietTurn 의 hold(읽는 중이 아니면 null) */
export function useTurnHold(p) {
  const at = useRef({ turn: '', segs: [], hold: null });
  return nextHold(at.current, p);
}

/**
 * 접힌 뒤 스크롤을 옮길 거리(순수). seen: 접히기 전에 보이던 글들 [{ text, top }](위에서부터) · after: 접힌 뒤의 글들 [{ text, top }] · fold: 접은 줄의 자리(없으면 null)
 * 보이던 글 가운데 남아 있는 첫 글이 같은 높이에 오게, 남은 글이 없으면 접은 줄이 화면 맨 위에 오게(읽던 글이 그 줄로 들어감)
 */
export function spotDelta(seen, after, fold = null) {
  for (const s of seen) {
    const d = anchorDelta(after.filter((a) => a.text.includes(s.text)).map((a) => a.top), s.top);
    if (d !== null) return d;
  }
  return fold === null ? null : fold - FOLD_GAP;
}
const FOLD_GAP = 8;

/** nodes 안의 글 마디와 자리(스크롤 칸 위 끝 기준 px). 짧은 글(8자 미만)은 다른 곳에도 있을 수 있어 빼요 */
function textSpots(el, nodes) {
  const lt = el.getBoundingClientRect().top;
  const out = [];
  for (const n of nodes) {
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    for (let x = w.nextNode(); x; x = w.nextNode()) {
      const text = x.data.trim();
      if (text.length < 8) continue;
      const range = document.createRange();
      range.selectNodeContents(x);
      const b = range.getBoundingClientRect();
      if (b.height > 0) out.push({ text, top: b.top - lt, bottom: b.bottom - lt });
    }
  }
  return out;
}

/**
 * 읽는 중에 답이 끝나면 앞의 말이 접혀 글이 짧아져요. 바뀌기 바로 전에 보이던 글을 적어 두고, 끝난 답이 그려지면 자리를 맞춰요.
 * list: 스크롤 칸 ref · turn: 도는 차례('' 면 없음) · done(turn): 그 차례의 답이 기록에 있는지 · reading(): 읽는 중인지 · live·past: 도는 답·끝난 답의 CSS · onMove(el): 옮긴 뒤
 */
export class ReadingSpot extends Component {
  getSnapshotBeforeUpdate(prev) {
    const { list, turn, reading, live } = this.props;
    const el = list.current;
    if (!prev.turn || prev.turn === turn || !el || !reading()) return null;
    const nodes = [...el.querySelectorAll(live)];
    // 도는 답이 화면 위 끝보다 아래에서 시작하면 그 위의 글을 읽는 중: 그 글은 움직이지 않아요
    if (!nodes.length || nodes[0].getBoundingClientRect().top >= el.getBoundingClientRect().top) return null;
    const h = el.clientHeight;
    const seen = textSpots(el, nodes).filter((x) => x.bottom > 0 && x.top < h).map((x) => ({ text: x.text.slice(0, 60), top: x.top }));
    return { turn: prev.turn, seen, at: performance.now() };
  }

  componentDidUpdate(prev, state, spot) {
    if (spot) this.spot = spot;
    const s = this.spot;
    if (!s) return;
    const { list, done, reading, past, onMove } = this.props;
    const el = list.current;
    if (!el || !reading() || performance.now() - s.at > 2000) { this.spot = null; return; }
    if (!done(s.turn)) return; // 답이 기록에 오면 그때(2초까지)
    const replies = [...el.querySelectorAll(past)].slice(-4);
    if (!replies.length) return;
    this.spot = null;
    const line = replies.at(-1).querySelector('.turn-fold-line');
    const d = spotDelta(s.seen, textSpots(el, replies), line ? line.getBoundingClientRect().top - el.getBoundingClientRect().top : null);
    if (d === null || Math.abs(d) < 1) return;
    el.scrollTop += d;
    onMove?.(el);
  }

  render() { return null; }
}
