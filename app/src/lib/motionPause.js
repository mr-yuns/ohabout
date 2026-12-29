// 계속 도는 표시(스피너·뼈대 빛 띠·가는 막대·반짝 글씨)를 보이지 않을 때 멈춰요(Mac·폰 공용).
// - 창·앱이 숨으면(document.hidden) <html data-page-hidden> → loading.css 가 모두 멈춰요.
// - 표시 하나가 화면 밖(스크롤로 밀려남, 접힌 칸)이면 그 요소에 data-offscreen → 그 요소만 멈춰요.
// 멈춤은 animation-play-state 라 다시 보이면 그 자리에서 이어 돌아요(모양·속도는 그대로).
// 화면 안에서 도는 동안 비용은 합성뿐이지만, 한 장면마다 창 전체(유리 흐림 판 포함)를 다시 내보내야 해서
// 보이지 않는 표시가 도는 것만으로 GPU 를 크게 써요(2026-12-16 측정: 스피너 하나에 GPU 43%).

export const MOTION_SELECTOR = '.spin, .sk, .load-bar, .ai-shimmer';

// 몇 ms 뒤에 한 번 훑을지: DOM 이 바뀔 때마다 바로 훑지 않고 모아서 한 번에(긴 방 하나 열 때 노드 수천 개가 붙어요).
export const SCAN_MS = 300;

// 지켜보던 것(watched)과 지금 있는 것(now)의 차이: 새로 지켜볼 것·놓을 것. 순수 함수라 시험에서 바로 써요.
export function diffTargets(watched, now) {
  const add = [], drop = [];
  for (const el of now) if (!watched.has(el)) add.push(el);
  for (const el of watched) if (!now.has(el)) drop.push(el);
  return { add, drop };
}

// onShown(el): 화면 밖에서 멈췄던 표시가 다시 보여 돌기 시작할 때(선택, Mac 은 스피너 박자 맞춤 lib/spinSync.js 에 씀).
export function installMotionPause({ doc = globalThis.document, IO = globalThis.IntersectionObserver, MO = globalThis.MutationObserver, later = (f, ms) => setTimeout(f, ms), cancel = (t) => clearTimeout(t), onShown = null } = {}) {
  if (!doc?.documentElement) return () => {};
  const root = doc.documentElement;
  const syncHidden = () => root.toggleAttribute('data-page-hidden', !!doc.hidden);
  syncHidden();
  doc.addEventListener('visibilitychange', syncHidden);
  let io = null, mo = null, timer = null;
  const watched = new Set();
  // 2026-12-17 2차 측정: 예전에는 문서 전체의 모든 추가 노드·class 바뀜마다 바로 querySelectorAll 을 돌리고 class 도 지켜봐서
  // 폰에서 긴 방 열기 스크립트가 54 → 111 ms 로 늘었어요. 이제 바뀜이 있으면 표시만 해 두고 SCAN_MS 뒤 한 번 문서를 훑어요.
  // class 만 바뀌어 표시가 된 요소(예: 반짝 글씨)는 다음 훑기 때 잡혀요(그 사이에는 그냥 돌아요, 모양은 같음).
  const scan = () => {
    timer = null;
    const { add, drop } = diffTargets(watched, new Set(doc.body.querySelectorAll(MOTION_SELECTOR)));
    for (const el of drop) { io.unobserve(el); watched.delete(el); el.removeAttribute?.('data-offscreen'); }
    for (const el of add) { io.observe(el); watched.add(el); }
  };
  if (IO && MO && doc.body) {
    io = new IO((entries) => {
      for (const e of entries) {
        if (!watched.has(e.target)) continue;
        const was = e.target.hasAttribute('data-offscreen');
        e.target.toggleAttribute('data-offscreen', !e.isIntersecting);
        if (was && e.isIntersecting) onShown?.(e.target);
      }
    });
    scan();
    mo = new MO(() => { if (timer === null) timer = later(scan, SCAN_MS); });
    mo.observe(doc.body, { childList: true, subtree: true });
  }
  return () => {
    doc.removeEventListener('visibilitychange', syncHidden);
    if (timer !== null) cancel(timer);
    mo?.disconnect(); io?.disconnect();
    root.removeAttribute('data-page-hidden');
  };
}
