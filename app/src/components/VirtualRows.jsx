// 긴 기록의 보이는 줄만 그리는 칸(AiChat 의 History 가 줄이 VIRTUAL_MIN 보다 많을 때 씀). 계산은 lib/virtualHistory.js·lib/virtualList.js.
// - 줄 높이는 그린 뒤 잽니다: 줄 상자는 display: contents 라 자기 크기가 없어서, 이웃한 두 줄의 첫 요소 위쪽 끝의 차이(= 높이 + 줄 사이 gap)를 그 줄의 unit 으로 삼아요.
// - 그리지 않는 줄 묶음은 높이만 가진 빈 칸. 스크롤이 위쪽 줄이 실제 높이로 바뀌는 만큼 어긋나지 않게(.ai-log 는 overflow-anchor: none) 보던 자리를 그만큼 옮깁니다(맨 아래를 따라가는 중이면 AiChat 이 맨 아래를 지킴).
// - 찾는 말이 든 줄·찾기로 가려는 줄·포커스가 있는 줄·읽음 확인이 가려는 줄(ai-reveal 사건)은 화면 밖이어도 그려 둬서, ⌘F 의 강조·이동이 그대로 맞습니다.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Heights } from '../lib/virtualList.js';
import { UNIT_GAP, entryLayout, estimateEntry, virtualParts } from '../lib/virtualHistory.js';

const STEP = 40; // 스크롤 자리를 이만큼 단위로만 알려 다시 그리는 횟수를 줄입니다.

// 줄 상자의 첫 흐름 요소(display: contents 면 그 안의 첫 요소). 아무것도 안 그리는 줄이면 null.
const flexItem = (box) => (getComputedStyle(box).display === 'contents' ? box.firstElementChild : box);

/**
 * entries: 기록 · row(e, i): 한 줄을 그리는 함수(key·data-eid 가 든 상자를 돌려줌) · keep: 늘 그릴 줄 이름 집합
 * scroll: { list, stick, sync } 스크롤 칸 ref · 맨 아래를 따라가는 중인지 ref · 코드가 옮긴 자리를 알리는 함수 · scopeKey: 대화(범위)가 바뀌면 높이 기억을 비움
 */
export default function VirtualRows({ entries, row, keep, scroll, scopeKey }) {
  const { list, stick, sync } = scroll;
  const wrap = useRef(null);
  const heights = useMemo(() => new Heights(estimateEntry), [scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [, bump] = useReducer((n) => n + 1, 0);
  const [gap, setGap] = useState(UNIT_GAP);
  const held = useRef(new Set()); // 포커스가 있던 줄·읽음 확인이 부른 줄
  const layoutRef = useRef(null);
  const { offsets, total } = entryLayout(entries, heights);
  layoutRef.current = { offsets, entries };
  // 처음(또 범위가 바뀐 뒤)에는 맨 아래를 보고 있다고 어림합니다: 맨 아래를 따라가는 것이 기본이라서요.
  const [view, setView] = useState(() => ({ top: Math.max(0, total - 1000), height: 1000 }));

  const readView = useCallback(() => {
    const el = list.current;
    const box = wrap.current;
    if (!el || !box) return null;
    const off = box.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    return { top: Math.max(0, Math.floor((el.scrollTop - off) / STEP) * STEP), height: el.clientHeight };
  }, [list]);
  const refresh = useCallback(() => {
    const v = readView();
    if (v) setView((cur) => (cur.top === v.top && cur.height === v.height ? cur : v));
  }, [readView]);

  // 스크롤·창 크기: 한 프레임에 한 번만 다시 잽니다.
  useEffect(() => {
    const el = list.current;
    if (!el) return undefined;
    let raf = 0;
    const on = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; refresh(); }); };
    el.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => { el.removeEventListener('scroll', on); window.removeEventListener('resize', on); cancelAnimationFrame(raf); };
  }, [list, refresh, scopeKey]);

  // 읽음 확인 등이 화면 밖의 줄로 가려 할 때: 그 줄을 그려 둡니다(요청한 쪽이 곧 다시 찾음).
  useEffect(() => {
    const on = (ev) => {
      const id = ev.detail?.id;
      if (id == null || held.current.has(String(id))) return;
      held.current.add(String(id));
      bump();
    };
    window.addEventListener('ai-reveal', on);
    return () => window.removeEventListener('ai-reveal', on);
  }, []);

  // 그린 뒤 줄 높이 재기(+ 위쪽 줄이 바뀐 만큼 자리 옮기기). 렌더마다, 그리고 크기가 바뀔 때마다.
  const measure = useCallback(() => {
    const box = wrap.current;
    const el = list.current;
    if (!box || !el) return;
    const g = parseFloat(getComputedStyle(box).rowGap) || UNIT_GAP;
    const kids = [...box.children];
    const tops = kids.map((k) => {
      if (k.dataset.eid === undefined) return k.getBoundingClientRect().top;
      const it = flexItem(k);
      return it ? it.getBoundingClientRect().top : null;
    });
    const bottom = box.getBoundingClientRect().bottom;
    const byId = new Map();
    layoutRef.current.entries.forEach((e, i) => byId.set(String(e.id), i));
    const { offsets: was } = layoutRef.current;
    const v = readView();
    let shift = 0;
    let changed = false;
    kids.forEach((k, at) => {
      if (k.dataset.eid === undefined) return;
      const i = byId.get(k.dataset.eid);
      if (i === undefined) return;
      let unit = 0;
      if (tops[at] !== null) {
        let next = null;
        for (let j = at + 1; j < kids.length && next === null; j += 1) next = tops[j];
        unit = next !== null ? next - tops[at] : bottom - tops[at] + g;
      }
      const e = layoutRef.current.entries[i];
      const before = heights.get(e, i);
      heights.set(e, unit, i);
      const d = unit - before;
      if (Math.abs(d) >= 1) {
        changed = true;
        // 보이는 자리 위쪽에 통째로 있는 줄이 실제 높이로 바뀌면 그만큼 보던 자리를 옮겨요(맨 아래를 따라가는 중이면 AiChat 이 따로 맨 아래를 지킴).
        if (v && was[i + 1] <= v.top) shift += d;
      }
    });
    if (g !== gap && Math.abs(g - gap) >= 1) setGap(g);
    if (shift && !stick.current) { el.scrollTop += shift; sync(el); }
    // 포커스가 줄 안에 있으면 그 줄은 화면 밖으로 나가도 그려 둡니다(입력 중이던 칸·열어 둔 메뉴가 사라지지 않게).
    const active = document.activeElement;
    const mine = active && box.contains(active) ? active.closest?.('[data-eid]')?.dataset.eid : undefined;
    if (mine !== undefined && !held.current.has(mine)) {
      if (held.current.size >= 12) held.current = new Set(); // 오래 쌓이지 않게
      held.current.add(mine);
      changed = true;
    }
    if (changed) bump();
  }, [heights, list, readView, stick, sync, gap]);
  useLayoutEffect(() => { measure(); });
  useEffect(() => {
    const box = wrap.current;
    if (!box || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { measure(); refresh(); });
    ro.observe(box);
    return () => ro.disconnect();
  }, [measure, refresh]);
  // 대화(범위)가 바뀌면 처음처럼 맨 아래부터.
  useLayoutEffect(() => { held.current = new Set(); setView({ top: Math.max(0, total - 1000), height: 1000 }); refresh(); }, [scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const keepAll = held.current.size ? new Set([...keep, ...held.current]) : keep;
  const { parts } = virtualParts(entries, offsets, view, keepAll, gap);
  return (
    <div className="ai-history-virtual" ref={wrap}>
      {parts.map((p, k) => (p.gap !== undefined
        ? <div key={`gap${k}`} className="ai-vspacer" aria-hidden="true" style={{ height: p.gap }} />
        : row(entries[p.i], p.i)))}
    </div>
  );
}
