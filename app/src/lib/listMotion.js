import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// 둘째 칸(대화 목록·에이전트 목록) 여닫기 움직임(Codex 처럼).
// 여닫기 단추·⌘\ 로 열림 값이 바뀔 때만 움직이고(처음 그릴 때·화면을 바꿔 새로 그릴 때는 움직이지 않음), 움직임 줄이기를 켜면 바로 바뀝니다.
// 모양은 motion.css 의 .list-opening·.list-closing: 바탕·막대 색은 첫 프레임에 바로 바뀌고, 칸 너비만 0 ↔ 지금 너비로 움직이며
// 안의 내용은 제자리(최종 x)에 둔 채 잘려 드러나거나 가려지고 살짝 흐려집니다.

/** 움직임 길이(ms). motion.css 의 --list-dur 와 같게 둡니다. */
export const LIST_MS = 200;

const reduced = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

/**
 * open: 지금 목록이 열려 있는지. enabled 가 false 면(좁은 창에서 겹쳐 여는 목록 등) 움직이지 않습니다.
 * 돌려주는 값: [phase, end] — phase 는 'opening' | 'closing' | null, end() 는 움직임이 끝났을 때(animationend) 부릅니다.
 * 닫는 동안(phase 'closing')에는 목록을 지우지 말고 그려 두었다가, 끝나면(null) 지웁니다. 끝 신호가 오지 않아도 시간이 지나면 끝냅니다.
 */
export function useListMotion(open, enabled = true) {
  const [seen, setSeen] = useState(open);
  const [phase, setPhase] = useState(null);
  // 열림 값이 바뀐 렌더에서 바로 단계를 정해, 첫 프레임부터 바뀐 모양(바탕·막대 색)으로 그립니다.
  if (seen !== open) {
    setSeen(open);
    setPhase(enabled && !reduced() ? (open ? 'opening' : 'closing') : null);
  }
  useEffect(() => {
    if (!phase) return undefined;
    const t = setTimeout(() => setPhase(null), LIST_MS + 80);
    return () => clearTimeout(t);
  }, [phase]);
  return [phase, () => setPhase(null)];
}

/** 목록 칸(aside)의 animationend: 칸 자신의 너비 움직임이 끝났을 때만 end 를 부릅니다(안쪽 내용의 흐려짐 움직임은 무시). */
export const onListAnimEnd = (end) => (e) => { if (e.target === e.currentTarget) end(); };

// 자리 옮김(FLIP): 새 글로 줄 순서가 바뀌거나, 위 줄이 보관·삭제로 빠지거나, 탭을 닫아 옆 탭이 당겨질 때
// 줄이 툭 건너뛰지 않고 옛 자리에서 새 자리로 미끄러지게 합니다(대화 목록·에이전트 목록·두 탭 줄이 함께 씀).
// 줄의 배치 위치(offsetLeft·offsetTop, 움직임용 transform 과 스크롤에 흔들리지 않음)를 재 두었다가, 줄 키의 차례(order)가 바뀐 렌더에서만
// 자리가 바뀐 줄을 옛 자리에서 출발시킵니다(가상 목록이 스크롤로 줄을 바꿔 그리거나 높이를 다시 잴 때는 움직이지 않음).
// 차례가 그대로이거나 처음 그린 렌더에서는 그 자리에서 재지 않고 다음 장면에 재요: 방금 바뀐 화면(글 수천 개)의 배치를 그리기 도중에 강제로 계산하지 않게(PF-01).
// 처음 보이는 줄은 움직이지 않고(들어오는 움직임은 lib/arrivals.js), 화면 밖의 줄·한 화면보다 멀리 옮긴 줄도 바로 옮깁니다.
// 길이·곡선은 motion.css 의 --dur·--ease-out 토큰을 읽어 씁니다. 숨은 화면·움직임 줄이기에서는 움직이지 않습니다.

/** 자리 옮김에 쓰는 토큰(motion.css). 읽지 못하면 같은 값으로 */
function flipTiming() {
  try {
    const cs = getComputedStyle(document.documentElement);
    const ms = parseFloat(cs.getPropertyValue('--dur')) || 220;
    return { duration: ms, easing: cs.getPropertyValue('--ease-out').trim() || 'cubic-bezier(.16, 1, .3, 1)' };
  } catch { return { duration: 220, easing: 'cubic-bezier(.16, 1, .3, 1)' }; }
}

/**
 * 순수 계산: 옛 자리(prev)와 새 자리(next) — Map(key → [x, y]) — 에서 움직일 줄과 출발 거리를 고릅니다.
 * limit 보다 멀리(가로·세로 어느 쪽이든) 옮긴 줄과 1px 이하로 옮긴 줄은 뺍니다. → [[key, dx, dy], ...]
 */
export function flipMoves(prev, next, limit = Infinity) {
  const out = [];
  if (!prev) return out;
  for (const [k, [x, y]] of next) {
    const p = prev.get(k);
    if (!p) continue;
    const dx = p[0] - x, dy = p[1] - y;
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) continue;
    if (Math.abs(dx) > limit || Math.abs(dy) > limit) continue;
    out.push([k, dx, dy]);
  }
  return out;
}

/**
 * 다음 장면을 그린 바로 뒤에 fn 을 불러요(돌려준 함수로 그만두기). 자리 재기를 장면 안(requestAnimationFrame)에서 하면 그 장면의 배치를 앞당겨 하고
 * 뒤에 바뀐 것 때문에 한 번 더 하게 돼요. 그린 뒤에는 배치가 끝나 있어 읽기만 해요.
 */
export function afterPaint(fn) {
  let timer = 0;
  const frame = requestAnimationFrame(() => { timer = setTimeout(fn, 0); });
  return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
}

/**
 * box: 줄을 담은 칸의 ref, selector: 줄 요소, attr: 줄 키를 담은 속성.
 * order: 줄 키 차례(문자열, 바뀐 렌더에서만 움직임). 주지 않으면 그려진 줄의 키 차례를 씁니다(가상 목록이 아닌 목록).
 * enabled 가 false 면(목록 여닫기 움직임 중 등) 자리만 재 둡니다.
 */
export function useFlip(box, selector, attr, order, enabled = true) {
  const prev = useRef(null);
  const lastOrder = useRef(null);
  const soon = useRef(null); // 곧 잴 것을 그만두기
  const again = useRef(null);
  useEffect(() => {
    // 묶음이 접히고 펼쳐지면(fold.jsx) 다시 그리지 않고 줄 자리가 바뀌어요. 끝난 자리를 적어 두지 않으면 다음에 차례가 바뀔 때 옛 자리에서 미끄러져요.
    const el = box.current;
    const folded = () => again.current?.();
    el?.addEventListener('foldend', folded);
    return () => { soon.current?.(); el?.removeEventListener('foldend', folded); };
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    const nodes = new Map();
    for (const n of el?.querySelectorAll(selector) || []) { const k = n.getAttribute(attr); if (k != null) nodes.set(k, n); }
    const sig = order ?? [...nodes.keys()].join('\n');
    // 줄마다 자리를 잽니다. 숨은 화면이면 비워 두고, 돌아오면 새로 잽니다.
    const measure = () => {
      soon.current?.();
      soon.current = null;
      const seen = !!el && !!el.offsetParent && !!el.clientHeight;
      prev.current = seen ? new Map([...nodes].map(([k, n]) => [k, [n.offsetLeft, n.offsetTop]])) : null;
      lastOrder.current = seen ? sig : null;
      return seen;
    };
    again.current = measure;
    if (lastOrder.current === null || lastOrder.current === sig) { soon.current?.(); soon.current = afterPaint(measure); return; }
    const old = prev.current;
    if (!measure()) return;
    const next = prev.current;
    if (!enabled || reduced() || document.hidden) return;
    const view = el.getBoundingClientRect();
    const timing = flipTiming();
    for (const [k, dx, dy] of flipMoves(old, next, Math.max(view.height, view.width))) {
      const n = nodes.get(k);
      const r = n.getBoundingClientRect();
      if (r.bottom + Math.max(dy, 0) < view.top || r.top + Math.min(dy, 0) > view.bottom) continue; // 화면 밖
      // 앞 움직임이 도는 중이면 지금 보이는 자리에서 이어 갑니다.
      let cx = 0, cy = 0;
      if (n.__flip) {
        try { const m = new DOMMatrixReadOnly(getComputedStyle(n).transform); cx = m.m41; cy = m.m42; } catch {}
        n.__flip.cancel();
      }
      n.__flip = n.animate([{ transform: `translate(${dx + cx}px, ${dy + cy}px)` }, { transform: 'none' }], timing);
      n.__flip.onfinish = () => { n.__flip = null; };
    }
  });
}
