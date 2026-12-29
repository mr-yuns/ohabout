// 이미지 보기(ImageViewer.jsx)의 확대·이동 계산. 화면에 그리지 않는 순수 함수만 둡니다(시험: mobile/test/image-viewer.test.mjs).
// 좌표는 모두 보기 칸 가운데를 (0, 0)으로 둔 CSS 픽셀이고, 그림은 칸에 꼭 맞춘 크기(fit)를 1배로 봅니다.
// 그림의 변환은 translate(x, y) scale(s) 이고 기준점은 그림 가운데예요.

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 5;
export const ZOOM_TAP = 2.5; // 두 번 눌러 키울 때의 배율

/** 배율을 1배~5배 안으로. 숫자가 아니면 1배. */
export function clampZoom(s, min = ZOOM_MIN, max = ZOOM_MAX) {
  if (!Number.isFinite(s)) return min;
  return Math.min(max, Math.max(min, s));
}

/** 그림(가로 w·세로 h)을 칸(가로 W·세로 H)에 비율을 지켜 꼭 맞춘 크기. 크기를 모르면 0. */
export function fitSize(W, H, w, h) {
  if (!(W > 0 && H > 0 && w > 0 && h > 0)) return { width: 0, height: 0 };
  const k = Math.min(W / w, H / h);
  return { width: w * k, height: h * k };
}

/**
 * 이동을 그림 가장자리 안으로: 키운 그림이 칸보다 크면 가장자리가 칸 안으로 들어오지 않을 만큼만, 작으면 가운데에 둡니다.
 * @param {{x:number,y:number}} t 이동 @param {number} s 배율 @param {{width:number,height:number}} fit 1배 크기 @param {number} W @param {number} H 칸 크기
 */
export function clampPan(t, s, fit, W, H) {
  const mx = Math.max(0, (fit.width * s - W) / 2);
  const my = Math.max(0, (fit.height * s - H) / 2);
  const c = (v, m) => (Number.isFinite(v) ? Math.min(m, Math.max(-m, v)) : 0) || 0; // -0 은 0 으로
  return { x: c(t.x, mx), y: c(t.y, my) };
}

/**
 * 한 점(p, 칸 가운데 기준)을 손가락 아래에 그대로 둔 채 배율을 s0 → s1 로 바꿀 때의 새 이동.
 * 그 점이 가리키는 그림 위 자리 = (p - t0) / s0 이고, 새 이동은 p - 그 자리 × s1.
 */
export function zoomAt(p, t0, s0, s1) {
  return { x: p.x - ((p.x - t0.x) / s0) * s1, y: p.y - ((p.y - t0.y) / s0) * s1 };
}

/**
 * 두 손가락 벌리기·오므리기: 처음(start: 두 점 거리 d·가운데 m·배율 s·이동 t)과 지금(d·m)으로 새 배율·이동.
 * 처음 가운데 아래 있던 그림 자리가 지금 가운데를 따라오므로 두 손가락으로 옮기는 것도 함께 됩니다.
 */
export function pinch(start, now, fit, W, H) {
  const s = clampZoom(start.s * (now.d / (start.d || 1)));
  const raw = { x: now.m.x - ((start.m.x - start.t.x) / start.s) * s, y: now.m.y - ((start.m.y - start.t.y) / start.s) * s };
  return { s, t: clampPan(raw, s, fit, W, H) };
}

/** 두 번 누름: 키워져 있으면 1배로, 아니면 누른 자리를 중심으로 ZOOM_TAP 배로. */
export function doubleTap(p, view, fit, W, H) {
  if (view.s > ZOOM_MIN + 0.01) return { s: ZOOM_MIN, t: { x: 0, y: 0 } };
  const s = ZOOM_TAP;
  return { s, t: clampPan(zoomAt(p, view.t, view.s, s), s, fit, W, H) };
}

/** 두 번 누름으로 볼지: 앞의 누름을 뗀 뒤 350ms 안, 30px 안. */
export function isDoubleTap(prev, now, { ms = 350, px = 30 } = {}) {
  if (!prev || !now) return false;
  return now.at - prev.at <= ms && Math.hypot(now.x - prev.x, now.y - prev.y) <= px;
}

/** 1배에서 아래로 끌어 닫을지: 120px 넘게 내렸거나, 40px 넘게 빠르게(0.6px/ms) 내렸으면. */
export function shouldDismiss(dy, ms) {
  if (!(dy > 0)) return false;
  return dy > 120 || (dy > 40 && dy / Math.max(1, ms) > 0.6);
}

/** 끝에서 더 끌 때의 자리: 끌수록 무거워지고 칸 가로를 넘지 않아요(iOS 스크롤과 같은 식) */
export function rubber(x, W) {
  if (!(W > 0)) return 0;
  return Math.sign(x) * (1 - 1 / ((Math.abs(x) * 0.55) / W + 1)) * W;
}

/** 키운 그림이 이미 그쪽 끝까지 가 있는지 → { prev, next }. 끝에서 바깥으로 끌면 옆 사진으로 넘어가요 */
export function atEdges(view, fit, W) {
  const m = Math.max(0, (fit.width * view.s - W) / 2);
  return { prev: view.t.x >= m - 1, next: view.t.x <= 1 - m };
}

const FLICK = 0.3; // 빠르게 쓸었다고 보는 속도(px/ms)
/**
 * 옆으로 끌다 놓았을 때 어디로 갈지 → 1(다음)·-1(앞)·0(제자리).
 * x: 줄이 놓인 자리, dx: 이번에 끈 거리(움직이던 것을 잡았으면 x 와 달라요), speed: 놓을 때 속도(오른쪽이 +), can: { prev, next }
 */
export function stepBy(x, dx, speed, W, can) {
  const ok = (go) => (go && (go < 0 ? can.prev : can.next) ? go : 0);
  const caught = x !== dx;
  if (caught && Math.abs(dx) < 10) return 0; // 움직이는 것을 짚기만 함: 가던 대로
  if (Math.abs(speed) > FLICK && Math.abs(dx) > 20) {
    if (Math.sign(speed) === Math.sign(dx)) return ok(speed < 0 ? 1 : -1);
    if (!caught) return 0; // 끌던 쪽과 반대로 되돌림
  }
  return Math.abs(x) > W / (caught ? 2 : 4) ? ok(x < 0 ? 1 : -1) : 0;
}

/**
 * 눌린 작은 그림(spot: 가로·세로와 칸 가운데 기준 가운데 x·y)에 겹치는 변환. 작은 그림은 칸을 채워 잘려 보이므로(object-fit: cover)
 * 큰 쪽에 맞춘 배율과, 넘치는 만큼 가릴 비율(cx·cy, 한쪽 %)을 함께 줘요. 크기를 모르면 null.
 */
export function spotView(spot, fit) {
  if (!(spot?.width > 0 && spot?.height > 0 && fit?.width > 0 && fit?.height > 0)) return null;
  const s = Math.max(spot.width / fit.width, spot.height / fit.height);
  const cut = (box, full) => Math.max(0, (1 - box / (full * s)) * 50);
  return { s, x: spot.x, y: spot.y, cx: cut(spot.width, fit.width), cy: cut(spot.height, fit.height) };
}
