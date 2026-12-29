// 목록 끝이 보이는 동안 지난 쪽을 이어서 읽어요(폰 모아보기·Mac 채널 정보의 투표·게임).
// 새로 찾은 것 없이 몇 쪽을 읽었으면 그다음부터는 쉬어 가며 읽고, 스무 쪽을 읽어도 없으면 멈춰요(stopped). 그때는 목록 끝의 [더 보기]로 이어 읽어요.
// 사람이 보고 있을 때만 읽어요: 앱이 뒤로 가거나 다른 화면·시트·사진 보기가 목록을 덮으면 멈추고, 다시 보이면 그 자리에서 이어 읽어요.
import { useEffect, useRef, useState } from 'react';
import { topModal } from './noticeOwner.js';
import { dryOf, setDry } from './roomReads.js';

export const READ_ON_FAST = 5;
export const READ_ON_REST = 1000;
export const READ_ON_STOP = 20;
export const READ_ON_LOOK = 300; // 덮여 있는 동안 다시 보이는지 살피는 간격(앱이 뒤로 가 있으면 살피지 않음)
export const readOnWait = (dry) => (dry < READ_ON_FAST ? 0 : READ_ON_REST);

/** 목록이 맨 앞에 있는지: 앱이 앞에 있고, 덮인 화면(inert)이 아니고, 목록을 품지 않은 창(aria-modal)이 위에 없음 */
export function inFront(el, doc = globalThis.document) {
  if (doc?.hidden || el?.closest?.('[inert]')) return false;
  const top = doc?.querySelectorAll ? topModal(doc) : null;
  return !top || top.contains(el);
}

/**
 * id: '<채널>:<목록>'(찾은 것 없이 읽은 쪽 수를 기억해, 채널 정보를 다시 열 때마다 또 스무 쪽을 읽지 않아요) · more: 더 지난 쪽이 있음
 * count: 지금까지 찾은 수 · onMore: 한 쪽 더 읽고 끝나는 약속 → { end: 목록 끝에 달 ref, stopped: 멈췄음, again: 이어 읽기 }
 */
export function useReadOn({ id, more, loading, stop = false, count, onMore }) {
  const end = useRef(null);
  const [stopped, setStopped] = useState(() => dryOf(id) >= READ_ON_STOP);
  const [turn, setTurn] = useState(0); // 한 쪽을 다 읽을 때마다 바뀜: 답이 빨라 loading 이 그려지지 않아도 다음 쪽으로 이어 가요
  const found = useRef(count);
  const read = useRef(null);
  read.current = async () => { setDry(id, dryOf(id) + 1); try { await onMore(); } finally { setTurn((n) => n + 1); } };
  const again = () => { setDry(id, 0); setStopped(false); };
  useEffect(() => {
    if (found.current === count) return;
    found.current = count;
    again();
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!more || loading || stop || stopped || !end.current || typeof IntersectionObserver !== 'function') return undefined;
    const doc = globalThis.document;
    let timer = 0;
    let near = false;
    if (dryOf(id) >= READ_ON_STOP) { setStopped(true); return undefined; }
    const next = () => {
      if (inFront(end.current, doc)) void read.current();
      else if (!doc.hidden) timer = setTimeout(next, READ_ON_LOOK);
    };
    const plan = () => { clearTimeout(timer); if (near && !doc?.hidden) timer = setTimeout(next, readOnWait(dryOf(id))); };
    const seen = new IntersectionObserver((rows) => { near = rows.at(-1).isIntersecting; plan(); }, { rootMargin: '200px' });
    seen.observe(end.current);
    doc?.addEventListener('visibilitychange', plan);
    return () => { clearTimeout(timer); seen.disconnect(); doc?.removeEventListener('visibilitychange', plan); };
  }, [id, count, more, loading, stop, stopped, turn]);
  return { end, stopped: more && stopped, again };
}
