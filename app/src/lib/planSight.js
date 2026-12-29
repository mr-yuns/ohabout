// 계획에 답하는 단추 줄은 계획 글이 화면에 보인 뒤에만 [진행하기]를 둬요(Mac 승인 칸·폰 승인 칸이 함께 씀).
// 앞 요청에 답해 칸이 저절로 계획으로 바뀌었거나 맨 아래를 보고 있었으면 그 글로 한 번 데려가고,
// 사람이 위로 올려 읽거나 글을 쓰는 중이면 화면을 뺏지 않고 [계획 보기]를 줘요. 글이 화면에 없으면(그리지 못함) 칸이 글까지 함께 보여요.
import { useCallback, useEffect, useRef, useState } from 'react';
import { showPlan } from './aiParts.js';

const PRESSED_MS = 3000; // 승인 칸을 누른 지 이만큼 안에 바뀌었으면 사람이 여기를 보고 있던 것
const NEAR = 80;         // 바닥과 이만큼 가까우면 맨 아래를 보는 중
const ENOUGH = 120;      // 글이 이만큼(짧은 글은 전부) 보이면 보인 것
const GO_MS = 1200;      // 데려갔는데도 이 안에 보이지 않으면 칸이 글까지 보여요
/** 보인 만큼을 다시 재는 눈금(글 높이에 견준 비율): 아주 긴 글도 ENOUGH 를 넘을 때 한 번은 재도록 작은 쪽을 촘촘히 */
export const STEPS = [0, 0.001, 0.0025, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 0.9, 0.97, 1];

/** 보인 높이와 글 전체 높이 → 화면에 보인 것으로 칠지 */
export const planShown = (visible, height) => visible > 0 && visible >= Math.min(ENOUGH, height - 1);
/** 계획이 답할 차례가 됐을 때 할 일: 'seen' 이미 보임 · 'go' 그 글로 데려감 · 'offer' 그대로 두고 [계획 보기] · 'none' 글이 화면에 없음 */
export function planMove({ found, shown, pressed, bottom, writing }) {
  if (!found) return 'none';
  if (shown) return 'seen';
  return !writing && (pressed || bottom) ? 'go' : 'offer';
}
/** 글을 쓰는 중: 초점이 있는 입력칸에 쓴 글이 있음 */
export function isWriting(at) {
  if (!at || !(at.isContentEditable || /^(?:INPUT|TEXTAREA)$/.test(at.tagName || ''))) return false;
  return !!String((at.isContentEditable ? at.textContent : at.value) || '').trim();
}

/** 승인 칸(box)과 같은 대화 안의 그 계획 글(없으면 null) */
function findPlan(box, id) {
  let at = box?.parentElement;
  for (let up = 0; at && up < 3; up += 1, at = at.parentElement) { const plan = at.querySelector(`[data-plan="${id}"]`); if (plan) return plan; }
  return null;
}
/** 글이 굴러가는 칸 */
function scrollerOf(el) {
  for (let at = el?.parentElement; at; at = at.parentElement) if (/^(?:auto|scroll|overlay)$/.test(getComputedStyle(at).overflowY)) return at;
  return null;
}

/**
 * id: 지금 답할 계획의 요청 번호(계획이 아니거나 칸이 글까지 보이면 null). onShow(id): 그 글로 데려간 직후(맨 아래 따라가기를 멈추게)
 * gate: 칸의 누름 문(pressGuard.js). [계획 보기] 자리에 [진행하기]가 오는 순간의 누름이 답이 되지 않게 잠깐 닫아요
 * → { sight, go }  sight: '' 아직 재지 못함 · 'seen' 보였음(한 번 보였으면 그대로) · 'away' 화면 밖 · 'none' 대화에 글이 없음
 */
export function usePlanSight(dockRef, id, { onShow = null, gate = null } = {}) {
  const [state, setState] = useState({ id: null, sight: '' });
  const seen = useRef(new Set());
  const pressed = useRef(0);
  const show = useRef(onShow);
  show.current = onShow;
  const door = useRef(gate);
  door.current = gate;
  const late = useRef(0);
  const go = useCallback(() => {
    door.current?.hold(null);
    const none = () => { door.current?.hold(null); setState({ id, sight: 'none' }); };
    if (!showPlan(dockRef?.current, id)) return void none();
    show.current?.(id);
    clearTimeout(late.current);
    late.current = setTimeout(() => { if (!seen.current.has(id)) none(); }, GO_MS);
  }, [dockRef, id]);
  // 승인 칸을 누른 때(⌘↵ 는 칸 밖에서도 답해요)
  useEffect(() => {
    const mark = (e) => { if ((e.type === 'keydown' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) || dockRef?.current?.contains(e.target)) pressed.current = Date.now(); };
    window.addEventListener('pointerdown', mark, true);
    window.addEventListener('keydown', mark, true);
    return () => { window.removeEventListener('pointerdown', mark, true); window.removeEventListener('keydown', mark, true); };
  }, [dockRef]);
  useEffect(() => {
    if (id === null || id === undefined) return undefined;
    if (seen.current.has(id)) { setState({ id, sight: 'seen' }); return undefined; }
    let io = null;
    let first = true;
    const set = (sight) => { if (!first) door.current?.hold(null); if (sight === 'seen') { seen.current.add(id); clearTimeout(late.current); io?.disconnect(); } setState((cur) => (cur.id === id && cur.sight === sight ? cur : { id, sight })); };
    // 승인 칸 높이가 바뀌어 대화 칸이 다시 맞춰진 다음에 재요
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      const plan = findPlan(dockRef?.current, id);
      if (!plan || typeof IntersectionObserver === 'undefined') { set('none'); return; }
      io = new IntersectionObserver((list) => {
        const e = list.at(-1);
        const shown = planShown(e.intersectionRect.height, e.boundingClientRect.height);
        if (!first) { if (shown) set('seen'); return; }
        const box = scrollerOf(plan);
        const act = planMove({ found: true, shown, pressed: Date.now() - pressed.current < PRESSED_MS, writing: isWriting(document.activeElement), bottom: !!box && box.scrollHeight - box.scrollTop - box.clientHeight < NEAR });
        set(act === 'seen' ? 'seen' : 'away');
        first = false;
        if (act === 'go') go();
      }, { threshold: STEPS });
      io.observe(plan);
    }); });
    return () => { cancelAnimationFrame(frame); clearTimeout(late.current); io?.disconnect(); };
  }, [id, dockRef, go]);
  return { sight: state.id === id ? state.sight : '', go };
}

/**
 * 계획 글로 데려간 동안은 맨 아래를 따라가지 않다가, 그 계획에 답하면 다시 따라가게 해요(그사이 사람이 멀리 옮겨 읽고 있으면 그대로).
 * 사람이 옮겼는지는 굴림 자리가 아니라 계획 글이 칸 안에서 옮겨진 만큼으로 재요: 답하면 글이 한 줄로 접혀 굴림 자리도 함께 바뀌어요.
 * ids: 기다리는 요청 번호들 → took(id): 데려간 직후에 부르는 함수
 */
export function usePlanReturn(list, ids, toBottom) {
  const held = useRef(null);
  const drop = useCallback(() => { const h = held.current; held.current = null; h?.el.removeEventListener('scroll', h.onScroll); return h; }, []);
  useEffect(() => { if (held.current && !ids.includes(held.current.id) && !drop().moved) toBottom(); }, [ids.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => drop, [drop]);
  return useCallback((id) => {
    drop();
    const el = list.current;
    const plan = el?.querySelector(`[data-plan="${id}"]`);
    if (!plan) return;
    const at = () => plan.getBoundingClientRect().top - el.getBoundingClientRect().top;
    const from = at();
    const h = { id, el, moved: false, onScroll: () => { if (plan.isConnected) h.moved = Math.abs(at() - from) > el.clientHeight / 2; } };
    el.addEventListener('scroll', h.onScroll, { passive: true });
    held.current = h;
  }, [list, drop]);
}
