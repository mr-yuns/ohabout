// 쓰는 중인 답(진행 말풍선)의 줄 중 보이는 것만 그리는 칸(PERF-w7 순위 2). 계산은 lib/liveRows.js.
// - 줄마다 상자(.live-row) 하나: 쌓는 방식은 예전과 같아(flex 열) 모양이 그대로예요. 빈 줄은 상자가 숨어 자리·간격을 차지하지 않아요.
// - 높이는 ResizeObserver 의 borderBoxSize 로만 재요(그린 뒤 화면을 읽어 레이아웃을 강제하지 않음). 숨은 칸(탭)에서 온 0 은 버려요.
// - 맨 아래를 따라가는 동안은 그릴 때 화면을 읽지 않고 잰 높이로 보이는 자리를 셉니다. 자리는 스크롤 뒤 한 프레임에 한 번만 읽어요
//   (위로 올렸는지·코드가 다른 줄로 옮겼는지 알려고).
// - 찾는 말이 든 줄, 승인·질문 카드, 포커스가 있는 줄, 글을 고르는(선택) 동안 그려져 있던 줄은 화면 밖이어도 그려 둬요(찾기·복사·승인 이동이 그대로).
import React, { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { AFTER, BEFORE, LIVE_STEP, anchorShift, estimatePart, forgetUnrendered, liveWindow, pickAnchor, quantTop, rowUnit, spannedRows, viewTopIn } from '../lib/liveRows.js';
import { partMatches } from '../lib/chatFind.js';

const ALWAYS = new Set(['approval', 'question']);
const matches = (p, q) => (p.kind === 'run' ? (p.items || []).some((x) => partMatches(x, q)) : partMatches(p, q));

/**
 * items: 진행 목록 항목 · render(p, i): 한 줄을 그림 · scroll: { list, stick, sync, handoff }(AiChat 의 스크롤 칸, handoff: 기록으로 넘어갈 때 읽던 자리를 넘길 ref) · query: 대화 안 찾기의 찾는 말
 */
export default function LiveRows({ items, render, scroll, query = '' }) {
  const { list, stick, sync, handoff } = scroll;
  const box = useRef(null); // .parts (display: contents)
  const [, bump] = useReducer((n) => n + 1, 0);
  const st = useRef(null);
  if (!st.current) st.current = { units: new Map(), fresh: new Set(), gap: null, clientH: 0, width: 0, hidden: false, rows: new Map(), byEl: new Map(), held: new Set(), focus: null, laid: null, view: null, wasFollow: true, atEnd: null, raf: 0, read: null, rendered: [] };
  const s = st.current;
  const [view, setView] = useState(null); // 위로 올려 읽는 중 읽은 자리(답 맨 위 기준)
  s.view = view;

  const gap = s.gap ?? 8;
  const unit = (p) => (s.units.has(p.id) ? s.units.get(p.id) : estimatePart(p, gap));
  const keep = new Set(s.held);
  if (s.focus) { const f = items.find((p) => String(p.id) === s.focus); if (f) keep.add(f.id); } // data-row 는 글자
  for (const p of items) if (ALWAYS.has(p.kind) || (query && matches(p, query))) keep.add(p.id);
  // 맨 아래를 따라가는 중이고 마지막으로 본 자리도 답의 끝이면 화면을 읽지 않고 끝에서부터 셉니다.
  // 코드가 다른 곳(기록 줄·승인 칸)으로 옮겨 따라가기가 켜진 채 위를 보고 있으면 읽은 자리를 써요.
  const follow = !!stick.current && s.atEnd !== false;
  const win = liveWindow({ items, unit, follow, clientH: s.clientH, view: follow ? null : view, keep, gap });
  s.laid = { offsets: win.offsets, items, follow };
  s.wasFollow = follow;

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
      // 폭이 바뀌면 그려지지 않은 줄의 잰 높이는 버려 어림값으로 봐요(줄바꿈이 달라짐). 그려진 줄은 이 눈이 다시 재요.
      if (Math.abs(w - s.width) >= 1) { if (s.width) { s.fresh.clear(); forgetUnrendered(s.units, new Set(s.byEl.values())); } s.width = w; }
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
    if (!el || !box.current?.parentElement || s.hidden) return;
    // 답 상자(.ai-reply.live)의 위쪽 끝 = 답의 맨 위(0). 첫 줄이 빈 글이라 숨어도 같아요. 스크롤 칸 위쪽 끝이 답 안에서 어디인지(스크롤 뒤 한 프레임에 한 번).
    const top = viewTopIn(el, box.current.parentElement);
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

  // 포커스가 있는 줄과 고른 범위가 걸친 줄은 화면 밖으로 나가도 그려 둬요(입력 중인 칸·선택이 사라지지 않게).
  useEffect(() => {
    const node = box.current?.parentElement;
    if (!node) return undefined;
    const fin = (e) => { const id = e.target.closest?.('.live-row')?.dataset.row; if (id && id !== s.focus) { s.focus = id; bump(); } };
    const fout = (e) => { if (!node.contains(e.relatedTarget)) { s.focus = null; } };
    // 범위의 한 끝이 든 줄 id. 답 밖이면 답보다 앞(BEFORE)인지 뒤(AFTER)인지, 답 안 줄 밖(준비 줄 등)이면 dflt.
    const rowOf = (n, dflt) => {
      const el = n?.nodeType === 1 ? n : n?.parentElement;
      const row = el?.closest?.('.live-row');
      if (row && box.current?.contains(row)) return row.dataset.row;
      if (node.contains(n)) return dflt;
      return node.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_PRECEDING ? BEFORE : AFTER;
    };
    const sel = () => {
      const g = document.getSelection?.();
      const r = g && !g.isCollapsed && g.rangeCount ? g.getRangeAt(0) : null;
      const next = r && r.intersectsNode(node) ? spannedRows(s.laid?.items || [], rowOf(r.startContainer, BEFORE), rowOf(r.endContainer, AFTER)) : new Set();
      if (next.size === s.held.size && [...next].every((id) => s.held.has(id))) return;
      const grew = [...next].some((id) => !s.held.has(id));
      s.held = next;
      if (grew || !next.size) bump(); // 새로 붙잡은 줄은 바로 그리고, 놓은 줄은 다음 그릴 때 빠져요
    };
    node.addEventListener('focusin', fin);
    node.addEventListener('focusout', fout);
    document.addEventListener('selectionchange', sel);
    return () => { node.removeEventListener('focusin', fin); node.removeEventListener('focusout', fout); document.removeEventListener('selectionchange', sel); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 답이 끝나 기록으로 넘어갈 때(이 칸이 떨어짐): 위로 올려 읽던 중이면 읽던 글 마디와 그 자리를 넘겨요.
  // 그리지 않던 줄은 어림 높이였어서 기록이 실제 높이로 그려지면 자리가 바뀌어요(.ai-log 는 overflow-anchor: none). AiChat 이 같은 글을 찾아 스크롤을 맞춰요.
  // 떨어질 때 한 번만 화면을 읽어요(아직 붙어 있음).
  useLayoutEffect(() => () => {
    const el = list.current;
    if (!handoff || !el || s.wasFollow || s.hidden || !box.current) return;
    const lt = el.getBoundingClientRect().top;
    const nodes = [];
    for (const row of box.current.querySelectorAll('.live-row')) {
      const rr = row.getBoundingClientRect();
      if (rr.bottom <= lt) continue;
      if (rr.top - lt > (s.clientH || el.clientHeight)) break;
      const w = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) {
        if (t.data.trim().length < 8) continue;
        const range = document.createRange();
        range.selectNodeContents(t);
        const b = range.getBoundingClientRect();
        nodes.push({ text: t.data, top: b.top - lt, bottom: b.bottom - lt });
        if (b.bottom > lt) break;
      }
      if (nodes.length && nodes[nodes.length - 1].bottom > 0) break;
    }
    const a = pickAnchor(nodes);
    if (a) handoff.current = { ...a, at: performance.now() };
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
