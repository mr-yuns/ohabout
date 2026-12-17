// 로그인 전 화면·처음 설정처럼 머리줄 없이 스크롤하는 화면의 상태 막대 자리(맨 위 안전 영역) 바탕.
// 탭 화면 머리줄(tabParts.jsx BigHead)과 같은 판(--glass-strong-solid)과 가는 선이 스크롤한 만큼 짙어져,
// 스크롤된 내용이 시계·Dynamic Island 뒤로 비치지 않게 해요(authm.css 의 .m-auth::before 가 --collapse 를 씀).
import { useEffect } from 'react';

/** 맨 위 판이 다 짙어지는 스크롤 거리(px): 내용이 상태 막대 자리에 닿기 시작하는 여백(.m-auth 위 여백 8px)과 같아요. */
export const TOP_BACKDROP_PX = 8;

/** 스크롤 위치를 판의 짙기(0~1, 소수 둘째 자리)로 */
export const backdropOf = (scrollTop, span = TOP_BACKDROP_PX) => {
  const c = scrollTop / span;
  return c <= 0 ? 0 : c >= 1 ? 1 : Math.round(c * 100) / 100;
};

/** ref 의 스크롤 요소에 --collapse 를 써요(한 장면에 한 번, 배치는 바꾸지 않음). 스크롤 요소가 바뀔 수 있으면 그때 바뀌는 값을 which 로 줘요. */
export function useTopBackdrop(ref, which) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let frame = 0;
    let last = -1;
    const apply = () => {
      frame = 0;
      const c = backdropOf(el.scrollTop);
      if (c === last) return;
      last = c;
      el.style.setProperty('--collapse', String(c));
    };
    const check = () => { if (!frame) frame = requestAnimationFrame(apply); };
    apply();
    el.addEventListener('scroll', check, { passive: true });
    return () => { cancelAnimationFrame(frame); el.removeEventListener('scroll', check); };
  }, [ref, which]);
}
