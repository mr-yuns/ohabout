// 지금 보이는 자리에서 이어 움직이기: 들어오던 화면을 되돌리거나 손가락으로 잡아도, 닫히던 시트를 다시 열어도 처음 자리로 튀지 않아요(2026-12-22 QA MO-04~07).
// CSS animation 은 되돌리면 정해 둔 첫 장면부터 다시 시작해요. 그래서 폰의 화면 쌓기(Nav.jsx)·밀려 들어오는 화면·시트(parts.jsx)와 두 앱의 대화 목록은 요소에 직접 움직임을 얹고,
// 새로 움직일 때마다 화면에 보이는 값을 읽어 거기서 시작해요. transform·opacity 만 움직여 그리는 일은 합성만 해요.
const SLACK_MS = 120; // 끝났다는 신호가 오지 않을 때(숨은 화면)만 이 여유를 더한 시각에 끝내요
const live = new WeakMap(); // 요소 → 지금 얹혀 있는 움직임

const tokens = new Map();
/** 움직임 길이(ms)·곡선은 CSS 한 곳(ui/motion.css 의 --dur-*, --ease-*)에만 적어 두고 여기서 읽어요. */
export function motionToken(name) {
  if (!tokens.has(name)) {
    const v = globalThis.getComputedStyle?.(document.documentElement).getPropertyValue(name).trim();
    if (!v) return undefined;
    tokens.set(name, /^[\d.]+m?s$/.test(v) ? parseFloat(v) * (v.endsWith('ms') ? 1 : 1000) : v);
  }
  return tokens.get(name);
}

/** 지금 화면에 보이는 자리·크기·투명도 → { x, y, scale, opacity }(x·y 는 px). */
export function seen(el) {
  const s = globalThis.getComputedStyle?.(el);
  if (!s) return { x: 0, y: 0, scale: 1, opacity: 1 };
  const m = s.transform && s.transform !== 'none' ? new DOMMatrixReadOnly(s.transform) : null;
  return { x: m ? m.m41 : 0, y: m ? m.m42 : 0, scale: m ? m.m11 : 1, opacity: Number(s.opacity) };
}

const len = (v) => (typeof v === 'number' ? `${v}px` : v);
const frame = (to, v) => ({
  ...('x' in to || 'y' in to ? { transform: `translate(${len(v.x ?? 0)}, ${len(v.y ?? 0)})` } : 'scale' in to ? { transform: `translate(${len(v.x ?? 0)}, ${len(v.y ?? 0)}) scale(${v.scale ?? 1})` } : {}),
  ...('opacity' in to ? { opacity: v.opacity } : {}),
});

/** 얹은 움직임을 떼요(CSS·인라인이 정한 자리로). */
export function letGo(...els) {
  for (const el of els) { if (el) { live.get(el)?.cancel(); live.delete(el); } }
}
export const gliding = (el) => !!el && live.has(el);

/** 손가락이 옮기는 자리에 붙들어요. CSS animation 이 걸린 요소(파일 보기·게임 전체 화면)도 이 자리가 이겨요. 놓으면 glide 가 여기서 이어 가요. */
export function pin(el, to) {
  const next = el.animate([frame(to, to), frame(to, to)], { duration: 1, fill: 'both' });
  live.get(el)?.cancel();
  live.set(el, next);
}

/**
 * 여러 요소를 함께 옮겨요. parts: [{ el, from?, to, ms?, ease?, hold? }], 값은 { x, y, scale, opacity }(x·y 는 px 수나 '100%').
 * 움직이던 요소는 늘 지금 보이는 모습에서 시작하고, 가만히 있던 요소는 from(없으면 지금 모습)에서 시작해요.
 * 끝나면 움직임을 떼고 done 을 한 번 불러요. hold: 끝 모습 그대로 두어요(곧 지울 화면·시트가 지워지기 전에 제자리로 비치지 않게).
 * 도중에 다른 움직임(손가락·새 glide)이 첫 요소를 이어받으면 이 움직임의 끝(done)은 오지 않아요.
 * → { stop } : 끝을 기다리지 않아요(보이는 모습은 다음 glide 나 letGo 까지 그대로 이어짐).
 */
export function glide(parts, { ms, ease = 'ease-out', done } = {}) {
  const list = parts.filter((p) => p.el);
  const starts = list.map(({ el, from, to }) => frame(to, from && !live.has(el) ? from : seen(el))); // 모두 읽은 뒤에 얹어요
  let over = false;
  let timer = 0;
  const finish = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    const mine = list.map((p, i) => live.get(p.el) === made[i]);
    letGo(...list.filter((p, i) => mine[i] && !p.hold).map((p) => p.el));
    if (mine[0] !== false) done?.();
  };
  const made = list.map(({ el, to, ms: own = ms, ease: curve = ease }, i) => {
    const next = el.animate([starts[i], frame(to, to)], { duration: own, easing: curve, fill: 'both' });
    live.get(el)?.cancel();
    live.set(el, next);
    return next;
  });
  timer = setTimeout(finish, ms + SLACK_MS);
  if (made[0]) made[0].onfinish = finish; else finish();
  return { stop: () => { over = true; clearTimeout(timer); } };
}

/** 글 줄들이 놓인 칸. Mac 의 대화·스레드는 스크롤 칸 안에 한 겹이 더 있고, 폰은 스크롤 칸에 바로 놓여요. */
export const rowsBox = (box) => box.querySelector?.('.thread-inner, .thread-body') || box;

/** 스크롤 칸(box)에서 지금 보이거나 pad 안쪽에 있는 줄들. 칸을 통째로 옮기면 칸 밖이 잘리고 긴 목록 전체를 다시 그리니, 이 줄들만 옮겨요. */
export function rowsInView(box, pad = 0) {
  const view = box.getBoundingClientRect();
  return [...rowsBox(box).children].filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > view.top - pad && r.top < view.bottom + pad; });
}

/**
 * 스크롤 칸의 줄들을 y(px)만큼 밀린 자리에서 제자리로. 옮기던 중이면 그만큼 더 밀린 자리에서 이어 가요.
 * y: 모든 줄에 같은 값이거나 줄마다 다른 값(줄 → px). rows: 이미 찾아 둔 줄(없으면 찾음). still: 줄과 함께 가지 않고 제자리에 있을 것 [{ el, y }](그 줄이 밀린 만큼 거꾸로) · ms·ease: 기본(--dur·--ease-out)과 다르게 움직일 때
 */
export function slideRows(box, y, { rows = rowsInView(box, Math.abs(y)), still = [], ms = motionToken('--dur'), ease = motionToken('--ease-out'), done } = {}) {
  const by = typeof y === 'function' ? y : () => y;
  const parts = rows.map((el) => ({ el, from: { y: by(el) + (gliding(el) ? seen(el).y : 0) }, to: { y: 0 } })).filter((p) => p.from.y);
  const list = rowsBox(box);
  letGo(...rows);
  const turn = (slides.get(box) || 0) + 1;
  slides.set(box, turn);
  sliding.set(box, performance.now() + ms + SLACK_MS);
  // 아래로 밀린 줄이 안쪽 칸 밖으로 나가 스크롤 길이를 늘리지 않게(Mac): 늘면 맨 아래를 지키는 곳들이 그 길이로 맞춰 튀어요. 폰은 아래 endOf 가 맡아요.
  if (list !== box) list.style.overflow = 'clip';
  return glide([...parts, ...still.map(({ el, y: up }) => ({ el, from: { y: up }, to: { y: 0 } }))], { ms, ease, done: () => {
    if (list !== box && slides.get(box) === turn) list.style.overflow = '';
    done?.();
  } });
}
const slides = new WeakMap(); // 스크롤 칸 → 줄을 몇 번 옮겼는지
/** 줄을 옮긴 횟수. 전에 적어 둔 값과 다르면 그사이 다른 까닭(새 글)으로 이미 옮기고 있어요. */
export const slidesOf = (box) => slides.get(box) || 0;

/** 맨 아래를 보던 대화가 새 글에 밀려 올라간 만큼(y px) 아래에서 제자리로 미끄러져요. 한 화면 넘게 밀렸으면(한꺼번에 많이 옴) 옮기지 않아요. */
export function slideUp(box, y) {
  if (!(y > 0) || y >= box.clientHeight || document.hidden || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  slideRows(box, y);
}

const sliding = new WeakMap(); // 줄을 옮기는 스크롤 칸 → 끝나는 때
/** 스크롤 칸의 진짜 끝. 아래로 밀린 줄이 옮겨지는 동안은 scrollHeight 가 그만큼 늘어나 있어, 그 값으로 맨 아래를 맞추면 한 번 튀어요. */
export function endOf(box) {
  if (!(sliding.get(box) > performance.now())) return box.scrollHeight;
  const last = [...box.children].findLast((el) => el.offsetHeight > 0);
  if (!last) return box.scrollHeight;
  const bottom = last.getBoundingClientRect().bottom - (gliding(last) ? seen(last).y : 0) - box.getBoundingClientRect().top + box.scrollTop;
  return Math.min(box.scrollHeight, Math.round(bottom + (parseFloat(getComputedStyle(box).paddingBottom) || 0) + (parseFloat(getComputedStyle(last).marginBottom) || 0)));
}
/** 맨 아래에서 얼마나 올라와 있는지(px) */
export const fromEnd = (box) => endOf(box) - box.scrollTop - box.clientHeight;
