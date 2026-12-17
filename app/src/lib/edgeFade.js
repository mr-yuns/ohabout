// 가로로 넘치는 탭 줄(대화 .chat-tabs · 에이전트 .desk-tabs)의 양끝 흐림(최종 디자인 검토 취향 1, VS Code·Arc 방식).
// 탭이 넘칠 때만 양끝 16px 을 흐리게 하고, 맨 왼쪽·맨 오른쪽에 닿아 있으면 그쪽 흐림은 없애요.
// 흐림 모양은 CSS(home.css 의 [data-fade])가 그리고, 여기서는 어느 쪽을 흐릴지만 data-fade 에 적어요.
// 폰 칩 줄(mobile/src/ui/ChatGroups.jsx useFadeEdges)도 같은 판단(edgeFade)을 써요.

const EDGE = 1; // 소수점 스크롤 값(배율·확대)에서 끝에 닿았는데도 흐림이 남지 않게 둔 여유(px)

/**
 * 어느 쪽을 흐릴지: '' (넘치지 않음·흐림 없음), 'start', 'end', 'start end'.
 * start·end 는 글 방향 기준이에요. 오른쪽에서 왼쪽으로 쓰는 언어(dir=rtl)에서는 scrollLeft 가 0 에서 음수로 가므로 크기만 봐요.
 * @param {{ scrollLeft: number, scrollWidth: number, clientWidth: number }} box
 */
export function edgeFade({ scrollLeft = 0, scrollWidth = 0, clientWidth = 0 } = {}) {
  if (!(scrollWidth - clientWidth > EDGE)) return '';
  const moved = Math.abs(scrollLeft);
  const start = moved > EDGE;
  const end = moved + clientWidth < scrollWidth - EDGE;
  return [start && 'start', end && 'end'].filter(Boolean).join(' ');
}

/**
 * 탭 줄 하나를 지켜보며 data-fade 를 맞춰요: 넘길 때(scroll), 줄 크기가 바뀔 때(ResizeObserver), 탭을 열고 닫거나 이름·모양이 바뀔 때(MutationObserver).
 * React 19 의 ref 콜백으로 바로 쓸 수 있게 정리 함수를 돌려줘요(ref={watchEdgeFade}).
 * @param {HTMLElement | null} el
 * @returns {() => void}
 */
export function watchEdgeFade(el) {
  if (!el) return () => {};
  const update = () => {
    const next = edgeFade(el);
    if ((el.dataset.fade || '') === next) return;
    if (next) el.dataset.fade = next;
    else delete el.dataset.fade;
  };
  update();
  el.addEventListener('scroll', update, { passive: true });
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
  resize?.observe(el);
  const mutate = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
  mutate?.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] }); // 새 답변 굵은 이름처럼 class 로 너비가 바뀌는 탭도
  return () => {
    el.removeEventListener('scroll', update);
    resize?.disconnect();
    mutate?.disconnect();
  };
}
