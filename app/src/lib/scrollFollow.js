// 내 AI 창처럼 답이 쓰이는 동안 맨 아래를 따라가는 목록: "사용자가 위로 올렸는지"를 사용자 입력으로만 가립니다.
// 내용이 늘거나 접히며 브라우저가 스크롤 자리를 몇 px 옮긴 것(스크롤 고정·잘림)을 "위로 올림"으로 오판하지 않게 합니다(시험: test/uxFix.test.mjs).
import { useCallback, useEffect, useRef } from 'react';

/** 휠·터치·키·스크롤바 끌기 뒤 이만큼 안의 스크롤은 사용자가 한 것으로 봅니다. */
export const USER_SCROLL_MS = 800;
/** 바닥과 이만큼 가까우면 맨 아래를 따라갑니다. */
export const NEAR_BOTTOM = 48;
const NAV_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ']);

/**
 * 스크롤 한 번 뒤 맨 아래를 계속 따라갈지.
 * @param {{ follow: boolean, gap: number, up: boolean, user: boolean, near?: number }} p
 *   follow: 지금 따라가는 중인지, gap: 바닥과의 간격(px), up: 스크롤 자리가 줄었는지, user: 사용자 입력 직후인지
 */
export function keepFollowing({ follow, gap, up, user, near = NEAR_BOTTOM }) {
  if (user && up && gap > 2) return false; // 사용자가 위로 올림
  if (gap <= near) return true; // 바닥 가까이: 따라감
  return follow; // 사용자 입력 없이 생긴 움직임(내용이 늘거나 접힘)은 그대로
}

/** 내가 펼치거나 접은 뒤 이만큼 안에 바뀐 높이는 새 내용이 아니라 내가 연 것이에요. */
export const OPENED_MS = 500;
/** 누른 것이 내용을 그 자리에서 펼치거나 접는 단추인지(메뉴·판을 여는 단추는 아님). 맨 아래에서 펼쳐도 누른 줄이 밀려 올라가지 않게 가려요. */
export const opensInPlace = (target) => !!target?.closest?.('[aria-expanded]:not([aria-haspopup]), summary, .turn-more, .turn-all');
/** 내용이나 칸의 높이가 바뀐 뒤: 'bottom' 맨 아래로 · 'hold' 보던 자리 그대로 · 'new' 아래에 새 내용이 있다고 알림 · '' 그대로 */
export const afterResize = ({ follow, grew, opened }) => (opened ? 'hold' : follow ? 'bottom' : grew ? 'new' : '');

/**
 * 스크롤 목록에 붙여 사용자 입력을 지켜보는 훅. judge(el) 는 스크롤 이벤트에서 부르고, sync(el) 은 코드가 자리를 옮긴 뒤 부릅니다.
 * @param {{ current: HTMLElement|null }} ref 스크롤 목록
 * @param {unknown[]} deps 목록이 다시 그려지는 계기(방 번호 등)
 */
export function useScrollFollow(ref, deps = []) {
  const lastInput = useRef(0);
  const down = useRef(false);
  const lastTop = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const mark = () => { lastInput.current = Date.now(); };
    const press = (e) => { if (e.target === el) down.current = true; mark(); }; // 목록 자체(스크롤바)를 누름
    const release = () => { if (down.current) { down.current = false; mark(); } };
    const key = (e) => { if (NAV_KEYS.has(e.key) && (el.contains(document.activeElement) || document.activeElement === document.body)) mark(); };
    el.addEventListener('wheel', mark, { passive: true });
    el.addEventListener('touchmove', mark, { passive: true });
    el.addEventListener('pointerdown', press);
    window.addEventListener('pointerup', release);
    window.addEventListener('keydown', key, true);
    return () => {
      el.removeEventListener('wheel', mark);
      el.removeEventListener('touchmove', mark);
      el.removeEventListener('pointerdown', press);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('keydown', key, true);
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  const judge = useCallback((el, follow) => {
    const top = el.scrollTop;
    const up = top < lastTop.current - 1;
    lastTop.current = top;
    const user = down.current || Date.now() - lastInput.current < USER_SCROLL_MS;
    return keepFollowing({ follow, gap: el.scrollHeight - top - el.clientHeight, up, user });
  }, []);
  const sync = useCallback((el) => { lastTop.current = el?.scrollTop || 0; }, []);
  return { judge, sync };
}
