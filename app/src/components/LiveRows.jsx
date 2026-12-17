// 쓰는 중인 답(진행 말풍선)의 줄 중 보이는 것만 그리는 칸(PERF-w7 순위 2). 계산은 lib/liveRows.js.
// - 줄마다 상자(.live-row) 하나: 쌓는 방식은 예전과 같아(flex 열) 모양이 그대로예요. 빈 줄은 상자가 숨어 자리·간격을 차지하지 않아요.
// - 높이는 ResizeObserver 의 borderBoxSize 로만 재요(그린 뒤 화면을 읽어 레이아웃을 강제하지 않음). 숨은 칸(탭)에서 온 0 은 버려요.
// - 맨 아래를 따라가는 동안은 그릴 때 화면을 읽지 않고 잰 높이로 보이는 자리를 셉니다. 자리는 스크롤 뒤 한 프레임에 한 번만 읽어요
//   (위로 올렸는지·코드가 다른 줄로 옮겼는지 알려고).
// - 찾는 말이 든 줄, 승인·질문 카드, 포커스가 있는 줄, 글을 고르는(선택) 동안 그려져 있던 줄은 화면 밖이어도 그려 둬요(찾기·복사·승인 이동이 그대로).
import React, { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { LIVE_STEP, anchorShift, estimatePart, liveWindow, quantTop, rowUnit } from '../lib/liveRows.js';
import { partMatches } from '../lib/chatFind.js';

const ALWAYS = new Set(['approval', 'question']);
const matches = (p, q) => (p.kind === 'run' ? (p.items || []).some((x) => partMatches(x, q)) : partMatches(p, q));

/**
 * items: 진행 목록 항목 · render(p, i): 한 줄을 그림 · scroll: { list, stick, sync }(AiChat 의 스크롤 칸) · query: 대화 안 찾기의 찾는 말
 */
export default function LiveRows({ items, render, scroll, query = '' }) {
  const { list, stick, sync } = scroll;
  const box = useRef(null); // .parts (display: contents)
  const [, bump] = useReducer((n) => n + 1, 0);
  const st = useRef(null);
  if (!st.current) st.current = { units: new Map(), fresh: new Set(), gap: null, clientH: 0, width: 0, hidden: false, rows: new Map(), byEl: new Map(), held: new Set(), focus: null, selecting: false, laid: null, view: null, wasFollow: true, atEnd: null, raf: 0, read: null, rendered: [] };
  const s = st.current;
  const [view, setView] = useState(null); // 위로 올려 읽는 중 읽은 자리(답 맨 위 기준)
  s.view = view;

  const gap = s.gap ?? 8;
  const unit = (p) => (s.units.has(p.id) ? s.units.get(p.id) : estimatePart(p, gap));
  const keep = new Set(s.held);
  if (s.focus) keep.add(s.focus);
  for (const p of items) if (ALWAYS.has(p.kind) || (query && matches(p, query))) keep.add(p.id);
  // 맨 아래를 따라가는 중이고 마지막으로 본 자리도 답의 끝이면 화면을 읽지 않고 끝에서부터 셉니다.
  // 코드가 다른 곳(기록 줄·승인 칸)으로 옮겨 따라가기가 켜진 채 위를 보고 있으면 읽은 자리를 써요.
  const follow = !!stick.current && s.atEnd !== false;
  const win = liveWindow({ items, unit, follow, clientH: s.clientH, view: follow ? null : view, keep, gap });
  s.laid = { offsets: win.offsets, items, follow };
  s.wasFollow = follow;
  s.rendered = win.parts.filter((p) => p.i !== undefined).map((p) => items[p.i].id);
  if (s.selecting) for (const id of s.rendered) s.held.add(id);

  // 줄 상자를 재는 눈 하나(스크롤 칸 크기도 같이). 첫 붙음의 높이도 여기서 옵니다(그린 프레임의 레이아웃 뒤, 칠하기 전).
  const ro = useRef(null);
  const onSizes = useCallback((entries) => {
    const el = list.current;
    let relayout = false;
    for (const e of entries) {
      if (e.target !== el) continue;
      const b = e.borderBoxSize?.[0];
      const h = b ? b.blockSize : e.contentRect.height;
      const w = b ? b.inlineSize : e.contentRect.width;
      s.hidden = !(h > 0);
      if (s.hidden) continue;
      if (Math.abs(w - s.width) >= 1) { if (s.width) s.fresh.clear(); s.width = w; } // 폭이 바뀌면 그려지지 않은 줄의 기억은 어림값으로 봐요
      if (h !== s.clientH) { s.clientH = h; relayout = true; } // 테두리·가로 스크롤 막대가 없어 보이는 높이와 같아요
    }
    if (s.hidden) return; // 숨은 칸(탭): 0 으로 재지 않아요
    if (s.gap === null) {
      const reply = box.current?.parentElement;
      s.gap = reply ? parseFloat(getComputedStyle(reply).rowGap) || 0 : 8;
    }
    const laid = s.laid;
    const index = new Map(laid.items.map((p, i) => [p.id, i]));
    const changes = [];
    for (const e of entries) {
      if (e.target === el) continue;
      const id = s.byEl.get(e.target);
      if (id === undefined) continue;
      const b = e.borderBoxSize?.[0];
      const size = b ? b.blockSize : e.contentRect.height;
      const has = e.target.firstChild !== null;
      // 내용이 있는데 0 이면 상자가 잠시 그려지지 않은 것(숨은 조상·display 바뀜)이라 재지 않은 것으로 둬요. 0 으로 두면 보이는 자리 셈이 무너져요.
      if (has && !(size > 0)) continue;
      const u = rowUnit(size, has, s.gap);
      const before = s.units.has(id) ? s.units.get(id) : null;
      const fresh = !s.fresh.has(id);
      s.fresh.add(id);
      if (before !== null && Math.abs(u - before) < 0.01) continue;
      s.units.set(id, u);
      const i = index.get(id);
      if (i !== undefined) changes.push({ i, d: u - (before ?? estimatePart(laid.items[i], s.gap)), fresh });
      relayout = true;
    }
    if (!relayout) return;
    // 위로 올려 읽는 중: 보던 자리 위의 줄이 처음 잰 값으로 바뀐 만큼 스크롤을 옮겨 보던 글이 움직이지 않게(.ai-log 는 overflow-anchor: none)
    const top = s.view ? s.view.top : null;
    const shift = el ? anchorShift(changes, laid.offsets, top, s.wasFollow) : 0;
    if (shift) { el.scrollTop += shift; sync(el); }
    bump();
  }, [list, stick, sync]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ro.current && typeof ResizeObserver !== 'undefined') ro.current = new ResizeObserver((e) => onSizes(e));
  useEffect(() => {
    const r = ro.current;
    const el = list.current;
    if (r && el) r.observe(el);
    return () => r?.disconnect();
  }, [list]);
  // 줄 상자 붙음·떨어짐: ref 콜백으로 눈에 넣고 빼요(재기 위해 화면을 읽지 않음).
  const refFor = (id) => {
    let f = s.rows.get(id);
    if (!f) {
      f = (node) => {
        const r = ro.current;
        if (node) { s.byEl.set(node, id); r?.observe(node, { box: 'border-box' }); return; }
        for (const [n, x] of s.byEl) if (x === id) { r?.unobserve(n); s.byEl.delete(n); s.fresh.delete(id); }
      };
      s.rows.set(id, f);
    }
    return f;
  };

  // 스크롤마다 한 프레임에 한 번 답의 자리를 읽어요. 따라가는 중이고 끝을 보고 있으면 그릴 때 끝에서부터 세고, 아니면 읽은 자리로 그려요.
  s.read = () => {
    s.raf = 0;
    const el = list.current;
    const first = box.current?.firstElementChild;
    if (!el || !first || s.hidden) return;
    // 답의 첫 상자(빈 칸 또는 첫 줄)의 위쪽 끝 = 답의 맨 위(0). 스크롤 칸 위쪽 끝이 답 안에서 어디인지(스크롤 뒤 한 프레임에 한 번).
    const top = el.getBoundingClientRect().top - first.getBoundingClientRect().top;
    const height = s.clientH || el.clientHeight;
    const total = s.laid?.offsets?.[s.laid.offsets.length - 1] ?? 0;
    s.atEnd = top + height >= total - LIVE_STEP * 3; // 화면 아래 끝이 답의 끝 근처(아래 조종 줄 몫 포함)
    if (stick.current && s.atEnd) { if (!s.wasFollow) bump(); return; }
    const v = { top: quantTop(top), height };
    setView((cur) => (cur && cur.top === v.top && cur.height === v.height && !s.wasFollow ? cur : v));
  };
  const later = () => { if (!s.raf) s.raf = requestAnimationFrame(() => s.read()); };
  useEffect(() => {
    const el = list.current;
    if (!el) return undefined;
    el.addEventListener('scroll', later, { passive: true });
    return () => { el.removeEventListener('scroll', later); cancelAnimationFrame(s.raf); s.raf = 0; };
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  // 포커스가 있는 줄·글을 고르는 동안 그려져 있던 줄은 화면 밖으로 나가도 그려 둬요(입력 중인 칸·선택이 사라지지 않게).
  useEffect(() => {
    const node = box.current?.parentElement;
    if (!node) return undefined;
    const fin = (e) => { const id = e.target.closest?.('.live-row')?.dataset.row; if (id && id !== s.focus) { s.focus = id; bump(); } };
    const fout = (e) => { if (!node.contains(e.relatedTarget)) { s.focus = null; } };
    const sel = () => {
      const g = document.getSelection?.();
      const on = !!g && !g.isCollapsed && (node.contains(g.anchorNode) || node.contains(g.focusNode));
      if (on === s.selecting) return;
      s.selecting = on;
      if (on) for (const id of s.rendered || []) s.held.add(id); // 고르기 시작할 때 그려져 있던 줄은 고르는 동안 그대로 둬요
      else { s.held.clear(); bump(); }
    };
    node.addEventListener('focusin', fin);
    node.addEventListener('focusout', fout);
    document.addEventListener('selectionchange', sel);
    return () => { node.removeEventListener('focusin', fin); node.removeEventListener('focusout', fout); document.removeEventListener('selectionchange', sel); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 위로 올린 채 처음 그릴 때(읽은 자리가 아직 없음): 다음 프레임에 자리를 읽어요.
  useLayoutEffect(() => { if (!follow && !view) later(); });

  return (
    <div className="parts" ref={box}>
      {win.parts.map((x, k) => (x.gap !== undefined
        ? <div key={`gap${k}`} className="live-spacer" aria-hidden="true" style={{ height: x.gap }} />
        : <div key={items[x.i].id} ref={refFor(items[x.i].id)} className="live-row" data-row={items[x.i].id}>{render(items[x.i], x.i)}</div>))}
    </div>
  );
}
