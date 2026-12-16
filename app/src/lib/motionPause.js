// 계속 도는 표시(스피너·뼈대 빛 띠·가는 막대·반짝 글씨)를 보이지 않을 때 멈춰요(Mac·폰 공용).
// - 창·앱이 숨으면(document.hidden) <html data-page-hidden> → loading.css 가 모두 멈춰요.
// - 표시 하나가 화면 밖(스크롤로 밀려남, 접힌 칸)이면 그 요소에 data-offscreen → 그 요소만 멈춰요.
// 멈춤은 animation-play-state 라 다시 보이면 그 자리에서 이어 돌아요(모양·속도는 그대로).
// 화면 안에서 도는 동안 비용은 합성뿐이지만, 한 장면마다 창 전체(유리 흐림 판 포함)를 다시 내보내야 해서
// 보이지 않는 표시가 도는 것만으로 GPU 를 크게 써요(2026-12-16 측정: 스피너 하나에 GPU 43%).

export const MOTION_SELECTOR = '.spin, .sk, .load-bar, .ai-shimmer';

// 추가·삭제된 노드 목록에서 지켜볼 표시만 골라요(노드 자신 + 안쪽). 순수 함수라 시험에서 바로 써요.
export function collectTargets(nodes, selector = MOTION_SELECTOR) {
  const out = [];
  for (const n of nodes || []) {
    if (!n || n.nodeType !== 1) continue;
    if (n.matches?.(selector)) out.push(n);
    const inner = n.querySelectorAll?.(selector);
    if (inner) for (const el of inner) out.push(el);
  }
  return out;
}

export function installMotionPause({ doc = globalThis.document, IO = globalThis.IntersectionObserver, MO = globalThis.MutationObserver } = {}) {
  if (!doc?.documentElement) return () => {};
  const root = doc.documentElement;
  const syncHidden = () => root.toggleAttribute('data-page-hidden', !!doc.hidden);
  syncHidden();
  doc.addEventListener('visibilitychange', syncHidden);
  let io = null, mo = null;
  if (IO && MO && doc.body) {
    io = new IO((entries) => {
      for (const e of entries) e.target.toggleAttribute('data-offscreen', !e.isIntersecting);
    });
    for (const el of collectTargets([doc.body])) io.observe(el);
    mo = new MO((records) => {
      for (const r of records) {
        if (r.type === 'attributes') {
          // className 이 바뀌어 표시가 되거나(예: 'part-label' → 'part-label ai-shimmer') 표시가 아니게 된 요소
          const el = r.target;
          if (el.matches?.(MOTION_SELECTOR)) io.observe(el);
          else if (el.hasAttribute?.('data-offscreen')) { io.unobserve(el); el.removeAttribute('data-offscreen'); }
          continue;
        }
        for (const el of collectTargets(r.removedNodes)) io.unobserve(el);
        for (const el of collectTargets(r.addedNodes)) io.observe(el);
      }
    });
    mo.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  return () => {
    doc.removeEventListener('visibilitychange', syncHidden);
    mo?.disconnect(); io?.disconnect();
    root.removeAttribute('data-page-hidden');
  };
}
