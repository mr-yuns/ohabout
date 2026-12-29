import { useLayoutEffect, useRef, useState } from 'react';

// 막대로 둘째 칸 목록을 바꿀 때(홈 · 채널 · 다이렉트 메시지 · 에이전트 · 알림, 한 작업 공간)의 교차 흐림.
// 사라지는 목록이 자기 머리 글자를 남겨 두고, 곧바로(SWAP_MS 안) 다른 목록이 나타나면 그 글자를 잠깐 겹쳐 흐려 내보내요. 머리 줄·단추·찾기 칸 테두리는 그 자리 그대로예요.
// 홈·채널·다이렉트 메시지·알림은 한 요소(Sidebar)가 kind 만 바꿔 그리고, 에이전트 목록은 다른 요소(portal 로 그리는 SessionList)예요.
// 같은 요소에서 kind 가 바뀌면 그리기 중에 이미 새 글자가 들어와 있으므로, 남겨 둘 글자는 화면에 그려졌던 값(shown)에서 가져와요.
// 접었다 펴거나 앱을 처음 켤 때는 움직이지 않아요(같은 종류이거나 오래전에 사라짐). 움직임 줄이기 설정이면 바로 바꿔요.
const SWAP_MS = 400;
export const SWAP_SHOW_MS = 240;
let last = null; // { kind, title, find, at }

const reduced = () => typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-reduced-motion'));

/** 지금 막 다른 종류의 목록에서 바뀌어 나타났으면 그 목록의 { title, find } (SWAP_SHOW_MS 동안), 아니면 null.
 * active: 지금 보이는지(에이전트 목록은 숨겨 두고 유지해요. 숨을 때 사라진 것으로, 다시 보일 때 나타난 것으로 봐요) */
export function useListSwap(kind, title, find, active = true) {
  const [from, setFrom] = useState(null);
  const now = useRef({ title, find });
  now.current = { title, find };
  const shown = useRef({ title, find }); // 마지막으로 화면에 그려진 글자(아래 정리 함수가 kind 가 바뀌기 전 값을 남기게)
  useLayoutEffect(() => {
    if (!active) return undefined;
    let timer = 0;
    const prev = last;
    if (prev && prev.kind !== kind && performance.now() - prev.at < SWAP_MS && !reduced()) {
      setFrom({ title: prev.title === now.current.title ? '' : prev.title, find: prev.find === now.current.find ? '' : prev.find });
      timer = setTimeout(() => setFrom(null), SWAP_SHOW_MS);
    }
    return () => { clearTimeout(timer); last = { kind, ...shown.current, at: performance.now() }; };
  }, [kind, active]);
  // 이 효과는 위 효과 뒤에 돌아서, 같은 그리기에서 위 정리 함수가 읽을 때는 아직 바뀌기 전 글자예요.
  useLayoutEffect(() => { shown.current = { title, find }; });
  return from;
}
