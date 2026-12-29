// 창의 최소 크기를 지키는 앱 본체 쪽(D-21). 필요한 크기는 화면이 알려 주고(ui:windowNeed, src/lib/windowNeed.js), 여기서는 그 창이 있는 모니터에 맞춰
// 최소 크기를 걸고(setMinimumSize), 모자라면 창을 넓히고, 모니터가 바뀌면 화면 안으로 들여요. 값은 core/windowSize.mjs.
// - 최소 크기는 모니터의 쓸 수 있는 크기(workArea)를 넘지 않아요: 작은 모니터에서도 창이 화면 밖으로 나가지 않게.
// - 전체 화면·화면 나눠 쓰기·창 정렬(화면 가장자리에 맞춰 둔 창)이면 창을 바꾸지 않고 그 사실만 알려요. 화면은 그때 왼쪽 목록을 접어요.
// - 창을 저절로 줄이지는 않아요(칸을 닫아도 그대로, 최소 크기만 작아짐). 모니터보다 큰 창만 모니터에 맞춰요.
import { WINDOW_FIRST } from '../core/windowSize.mjs';

const px = (v) => Math.max(0, Math.round(Number(v) || 0));
const near = (a, b, d) => Math.abs(a - b) <= d;

/** 그 모니터에서 걸 최소 크기: 기본 최소와 지금 필요한 크기 가운데 큰 쪽, 모니터의 쓸 수 있는 크기까지 */
export function minSize(base, need, area) {
  return { width: Math.min(Math.max(base.width, px(need?.width)), area.width), height: Math.min(Math.max(base.height, px(need?.height)), area.height) };
}

/** 최소 크기보다 작은 창을 넓힌 자리(오른쪽·아래로, 화면 밖으로 나가면 그만큼 왼쪽·위로). 이미 넉넉하면 null */
export function grownBounds(b, min, area) {
  const width = Math.max(b.width, min.width), height = Math.max(b.height, min.height);
  if (width === b.width && height === b.height) return null;
  return {
    x: width === b.width ? b.x : Math.min(b.x, area.x + area.width - width),
    y: height === b.height ? b.y : Math.min(b.y, area.y + area.height - height),
    width, height,
  };
}

/** 창을 그 모니터 안에 들인 자리: 최소보다 작으면 최소로, 모니터보다 크면 모니터 크기로 맞추고 벗어난 만큼 옮겨요. */
export function insideBounds(b, min, area) {
  const width = Math.min(Math.max(b.width, min.width), area.width), height = Math.min(Math.max(b.height, min.height), area.height);
  return {
    x: Math.max(area.x, Math.min(b.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(b.y, area.y + area.height - height)),
    width, height,
  };
}

const overlap = (b, a) => Math.max(0, Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x)) * Math.max(0, Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y));

/**
 * 지난번 창 크기 되살리기: 가장 많이 걸친 모니터 안에 들여요. 그 모니터가 없어졌으면(바깥 모니터를 뺌) 크기만 살려 주 모니터에 맞추고 자리는 macOS 에 맡겨요.
 * areas: 모니터마다 쓸 수 있는 자리(workArea), 첫째가 주 모니터
 */
export function restoredBounds(saved, areas, base) {
  const first = areas[0];
  const fit = (size) => ({ width: Math.min(Math.max(px(size.width), base.width), first.width), height: Math.min(Math.max(px(size.height), base.height), first.height) });
  if (!saved || !(saved.width > 0 && saved.height > 0)) return fit(WINDOW_FIRST);
  const placed = Number.isFinite(saved.x) && Number.isFinite(saved.y);
  const area = placed ? areas.map((a) => [overlap(saved, a), a]).sort((x, y) => y[0] - x[0])[0] : null;
  if (!area || area[0] <= 0) return fit(saved);
  return insideBounds({ x: Math.round(saved.x), y: Math.round(saved.y), width: px(saved.width), height: px(saved.height) }, minSize(base, null, area[1]), area[1]);
}

/**
 * 창 정렬 상태인지(macOS 창 정렬·창 정렬 앱). Electron 이 알려 주지 않아 자리로 가려요: 위아래로 꽉 찬 채 왼쪽·오른쪽 끝에 붙었거나 절반·1/3·1/4 너비,
 * 또는 네 귀퉁이에 붙은 1/4 크기. macOS 는 정렬한 창 둘레에 틈(8px)을 두기도 해서 그만큼 봐줘요. 모니터를 꽉 채운 창은 더 넓힐 수 없어 따로 가리지 않아요.
 */
export function looksTiled(b, area) {
  const gap = 18;
  const left = near(b.x, area.x, gap), right = near(b.x + b.width, area.x + area.width, gap);
  const top = near(b.y, area.y, gap), bottom = near(b.y + b.height, area.y + area.height, gap);
  if (left && right) return false;
  if (top && bottom) return left || right || [1 / 2, 1 / 3, 1 / 4, 2 / 3].some((part) => near(b.width, area.width * part, gap));
  return (top || bottom) && (left || right) && near(b.width, area.width / 2, gap) && near(b.height, area.height / 2, gap);
}

const GROW_MS = 200; // 창이 넓어지는 움직임(목록 여닫기 --list-dur 와 같은 길이)
const ease = (p) => 1 - (1 - p) ** 3;

/**
 * 창 하나의 최소 크기 지킴이. base: 기본 최소, screen: Electron screen, send(room): 화면에 커질 수 있는 크기를 알림, calm(): 움직임 줄이기를 켰는지,
 * zoom(): 보기 메뉴의 확대 배율(화면이 세는 크기는 창 크기 ÷ 배율이라 주고받을 때 맞춤. 기본 최소는 예전처럼 배율과 상관없음)
 * need(size): 화면이 알려 준 필요한 크기를 적용하고 지금 커질 수 있는 크기를 돌려줘요.
 */
export function watchWindowFit(window, { base, screen, send = () => {}, calm = () => false, zoom = () => 1, now = () => performance.now(), later = setTimeout }) {
  let want = null; // 화면이 알려 준 필요한 크기
  let told = '';
  let step = null; // 넓어지는 움직임의 다음 장면
  let moving = false; // 넓어지는 중(장면마다 부르는 setBounds 가 'moved' 를 그 안에서 바로 내므로, 그 이벤트로 움직임을 처음부터 다시 시작하지 않게)
  const gone = () => window.isDestroyed();
  const areaOf = (b) => screen.getDisplayMatching(b).workArea;
  const fixed = (b, area) => window.isFullScreen() || looksTiled(b, area);
  // 화면이 쓰는 값: 창이 커질 수 있는 가장 큰 크기. 창을 바꾸지 않는 상태면 지금 크기 그대로예요.
  const room = () => {
    const b = window.getBounds(), area = areaOf(b);
    const most = fixed(b, area) ? b : { width: Math.max(b.width, area.width), height: Math.max(b.height, area.height) }, by = zoom() || 1;
    return { maxWidth: Math.floor(most.width / by), maxHeight: Math.floor(most.height / by) };
  };
  const tell = () => {
    if (gone()) return;
    const next = room(), key = `${next.maxWidth}x${next.maxHeight}`;
    if (key !== told) { told = key; send(next); }
  };
  const stop = () => { clearTimeout(step); step = null; moving = false; };
  // done: 다 넓어진 뒤에 할 일. 최소 크기는 그때 걸어요: 먼저 걸면 macOS 가 첫 장면부터 창을 그 크기로 키워 움직임 없이 튀어요.
  function moveTo(to, done) {
    stop();
    if (calm() || !window.isVisible()) { done(); window.setBounds(to); return; }
    const from = window.getBounds(), start = now();
    moving = true;
    const frame = () => {
      if (gone() || window.isFullScreen()) { stop(); return; }
      const p = Math.min(1, (now() - start) / GROW_MS), k = ease(p);
      const at = (key) => Math.round(from[key] + (to[key] - from[key]) * k);
      window.setBounds({ x: at('x'), y: at('y'), width: at('width'), height: at('height') });
      if (p < 1) { step = later(frame, 8); return; }
      stop();
      done();
      tell();
    };
    frame();
  }
  // inside: 모니터가 바뀐 뒤처럼 창이 화면 밖에 있을 수 있을 때만 화면 안으로 들여요(사람이 일부러 걸쳐 둔 창은 그대로 둠).
  function apply({ inside = false } = {}) {
    if (gone() || window.isFullScreen()) return;
    const b = window.getBounds(), area = areaOf(b), min = minSize(base, want, area);
    const tiled = looksTiled(b, area);
    // 정렬해 둔 창은 지금 크기를 넘는 최소를 걸지 않아요(가장자리를 잡는 순간 창이 튀지 않게). 정렬을 풀면 아래 'resized'·'moved' 에서 다시 걸어요.
    const hold = () => window.setMinimumSize(tiled ? Math.min(min.width, b.width) : min.width, tiled ? Math.min(min.height, b.height) : min.height);
    const to = inside ? insideBounds(b, min, area) : tiled ? null : grownBounds(b, min, area);
    if (to && !inside) moveTo(to, hold);
    else {
      stop();
      hold();
      if (to && (to.x !== b.x || to.y !== b.y || to.width !== b.width || to.height !== b.height)) window.setBounds(to);
    }
    tell();
  }
  const settle = () => { if (!moving) apply(); };
  for (const name of ['resized', 'moved', 'leave-full-screen']) window.on(name, settle);
  window.on('enter-full-screen', tell);
  // 모니터를 빼거나 글자를 크게 보는 설정으로 바꾸면 macOS 가 창을 옮긴 뒤에 맞춰요.
  let soon = null;
  const displays = () => { clearTimeout(soon); soon = later(() => apply({ inside: true }), 300); };
  for (const name of ['display-metrics-changed', 'display-removed', 'display-added']) screen.on(name, displays);
  window.on('closed', () => { stop(); clearTimeout(soon); for (const name of ['display-metrics-changed', 'display-removed', 'display-added']) screen.removeListener(name, displays); });
  apply();
  return {
    need(size) {
      const by = zoom() || 1;
      want = { width: Math.ceil(px(size?.width) * by), height: Math.ceil(px(size?.height) * by) };
      apply();
      return gone() ? null : room();
    },
    room,
  };
}
