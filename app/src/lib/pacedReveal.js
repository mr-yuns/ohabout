// 쓰는 중인 답 글을 고른 속도로 단어씩 드러내고, 막 드러난 단어만 짧게 나타나게(fade) 합니다(소유자 결정 2026-12-17, PERF-w7).
// - 드러내는 시계는 창 하나에 하나(requestAnimationFrame). 모든 세션이 같이 쓰고, 한 장면에 몇 개만 진행하며, 입력이 기다리면 양보해요.
// - 늦음 상한: 흐름이 빨라 뒤처지면 빨리 따라잡고, 흐름이 끝나면 짧게 마저 드러내요. 지난 기록·다시 연 답은 드러내지 않아요(처음부터 다 보임).
// - 움직임 줄이기(OS 설정·앱 html[data-reduced-motion])면 바로 다 보이고 나타남 효과도 없어요.
// Orca(MIT)의 생각(시계 하나·입력 양보·최근 꼬리만 요소로)을 참고했지만 코드는 우리 것이에요.
import { useEffect, useLayoutEffect, useReducer, useRef } from 'react';

export const REVEAL = {
  stepMs: 60, // 한 답을 이보다 자주 진행하지 않아요(묶음이 50ms 마다 오므로 더 자주 그려도 소용없음)
  minRate: 0.06, // 글자/ms: 흐름이 느려도 이 빠르기로는 드러내요(초당 60자)
  lagMs: 300, // 평소 늦음 목표: 남은 글을 이 시간 안에 드러낼 빠르기
  endMs: 200, // 흐름이 끝나면 남은 글을 이 시간 안에
  maxLag: 1200, // 이보다 많이 뒤처지면 바로 따라잡아요(남은 글자 수)
  fadeMs: 320, // 나타남 길이(--dur-slow 와 같음)
  fadeChars: 1500, // 나타남 요소로 감싸는 최근 꼬리 상한(그보다 앞은 늘 맨 글)
  busyShare: 0.25, // 한 답의 걸음 비용이 주 스레드의 이 몫을 넘지 않게 걸음 간격을 늘려요
  maxStepMs: 400, // 걸음 간격 상한(그 이상은 멈춘 것처럼 보임)
};

export function reducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement?.hasAttribute?.('data-reduced-motion')) return true;
  return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
}

// pos 가 단어 가운데·앞이면 그 단어 끝(다음 빈칸 앞)까지 넓혀요. 끝을 넘지 않아요.
export function wordEnd(text, pos) {
  if (pos >= text.length) return text.length;
  if (pos <= 0) return 0;
  if (/\s/.test(text[pos])) return pos;
  const rest = text.slice(pos).search(/\s/);
  return rest < 0 ? text.length : pos + rest;
}

/**
 * 한 걸음: 지금 보이는 글자 수(shown)에서 dt(ms) 뒤에 보일 글자 수. 늘 단어 끝에서 멈춰요.
 * 흐르는 동안: 남은 글에 비례한 빠르기(늦음이 lagMs 근처로 유지, 고른 흐름이면 고른 속도). 너무 뒤처지면(maxLag) 바로 따라잡아요.
 * endLeft: 흐름이 끝났으면 마저 드러낼 남은 시간(ms). 그 시간 안에 끝나게 남은 글을 나눠 드러내요(없으면 null).
 */
export function revealStep(text, shown, dt, endLeft = null, opt = REVEAL) {
  const target = text.length;
  if (shown >= target) return target;
  const lag = target - shown;
  if (lag > opt.maxLag) return wordEnd(text, target - Math.floor(opt.maxLag / 4));
  const span = Math.min(Math.max(dt, 0), 250);
  let step = Math.max(1, Math.round(Math.max(opt.minRate, lag / opt.lagMs) * span));
  if (endLeft != null) step = Math.max(step, endLeft <= span ? lag : Math.ceil(lag * (span / endLeft)));
  return wordEnd(text, shown + step);
}

/**
 * 나타나는 중인 걸음들(steps: [{ from, at }])에서 마지막 줄의 자르는 자리(col)를 구해요. 오래된(fadeMs 지남)·멀리 앞(fadeChars 밖) 걸음은 빼요.
 * 돌려주는 것: [{ col, key }] (col 오름차순, 같은 col 은 하나). key 는 걸음 시작 글자 자리라 걸음마다 그대로예요(요소가 다시 만들어지지 않음).
 */
export function fadeCuts(text, shown, steps, now, opt = REVEAL) {
  const lineStart = text.lastIndexOf('\n', Math.max(0, shown - 1)) + 1;
  const out = [];
  for (const s of steps) {
    if (now - s.at >= opt.fadeMs || shown - s.from > opt.fadeChars || s.from >= shown) continue;
    const col = Math.max(0, s.from - lineStart);
    if (out.length && out[out.length - 1].col >= col) continue;
    out.push({ col, key: s.from });
  }
  return out;
}

/**
 * 드러내는 시계 하나: add(item) 로 { tick(now), interval } 을 올리면 장면마다 때가 된 것을 오래 기다린 순으로 몇 개만 진행해요.
 * 입력이 기다리면(inputPending) 그 장면은 건너뛰어요(연달아 4번까지). 올린 것이 없으면 시계가 멈춰요.
 */
export function createRevealClock({ raf = (f) => globalThis.requestAnimationFrame(f), now = () => globalThis.performance.now(), inputPending = () => !!globalThis.navigator?.scheduling?.isInputPending?.(), perFrame = 2, frameBudgetMs = 4 } = {}) {
  const items = new Set();
  let running = false;
  let skips = 0;
  const frame = () => {
    if (!items.size) { running = false; return; }
    raf(frame);
    if (skips < 4 && inputPending()) { skips++; return; }
    skips = 0;
    const t = now();
    const due = [...items].filter((x) => x.due <= t).sort((a, b) => a.due - b.due);
    let n = 0;
    for (const x of due) {
      if (n >= perFrame || now() - t > frameBudgetMs) break;
      x.due = t + (x.interval || REVEAL.stepMs);
      x.tick(t);
      n++;
    }
  };
  return {
    add(item) {
      if (item.due == null) item.due = now();
      items.add(item);
      if (!running) { running = true; raf(frame); }
      return () => items.delete(item);
    },
    size: () => items.size,
  };
}

let shared = null;
const sharedClock = () => (shared ||= createRevealClock());

/**
 * 쓰는 중인 글을 고르게 드러내요. live: 지금 흐르는 조각인지(처음 그릴 때 이미 있던 글은 바로 다 보임).
 * 돌려주는 것: { text: 보일 글, fade: 마지막 줄의 나타남 자리([{ col, key }]) }.
 */
export function usePacedText(text, live, { clock = null, opt = REVEAL } = {}) {
  const [, bump] = useReducer((n) => n + 1, 0);
  const st = useRef(null);
  const reduce = reducedMotion();
  if (!st.current) st.current = { shown: text.length, at: 0, endAt: 0, steps: [], interval: opt.stepMs, renderAt: 0, text, item: null, off: null };
  const s = st.current;
  // 글이 이어 붙은 것이 아니면(다시 시작·바뀜) 드러낼 것 없이 다 보여요.
  // 오래(1초 넘게) 그리지 않던 사이 많이(200자 넘게) 늘었으면(숨은 탭을 다시 열었을 때) 지난 글로 보고 바로 다 보여요.
  const nowMs = globalThis.performance?.now?.() ?? 0;
  const stale = s.renderAt && nowMs - s.renderAt > 1000 && text.length - s.text.length > 200;
  if (reduce || stale || text.length < s.shown || text.slice(0, s.shown) !== s.text.slice(0, s.shown)) { s.shown = text.length; s.steps = []; }
  s.text = text;
  s.live = live;
  s.renderAt = nowMs;
  const behind = s.shown < text.length;
  useLayoutEffect(() => {
    // 걸음 비용(그리기 시작 → 붙이기)으로 걸음 간격을 정해요: 비싼 답일수록 드물게.
    const cost = (globalThis.performance?.now?.() ?? 0) - s.renderAt;
    s.interval = Math.min(opt.maxStepMs, Math.max(opt.stepMs, cost / opt.busyShare));
    if (!behind || reduce || s.item) return;
    const item = {
      interval: s.interval,
      tick(now) {
        const dt = s.at ? now - s.at : opt.stepMs;
        s.at = now;
        if (s.live) s.endAt = 0;
        else if (!s.endAt) s.endAt = now + opt.endMs;
        const next = revealStep(s.text, s.shown, dt, s.live ? null : Math.max(0, s.endAt - now), opt);
        if (next !== s.shown) {
          s.steps = s.steps.filter((x) => now - x.at < opt.fadeMs);
          s.steps.push({ from: s.shown, at: now });
          s.shown = next;
          bump();
        }
        item.interval = s.interval;
        if (s.shown >= s.text.length) { s.off?.(); s.item = null; s.off = null; s.at = 0; }
      },
    };
    s.item = item;
    s.off = (clock || sharedClock()).add(item);
  });
  useEffect(() => () => { s.off?.(); s.item = null; s.off = null; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const shownText = text.slice(0, s.shown);
  // 나타남 자리가 그대로면 같은 배열을 돌려줘요(묶음만 오고 드러낸 글이 그대로인 그림에서 글 부품을 다시 그리지 않게).
  const fade = reduce ? NO_FADE : fadeCuts(shownText, s.shown, s.steps, globalThis.performance?.now?.() ?? 0, opt);
  if (!sameCuts(fade, s.fade)) s.fade = fade.length ? fade : NO_FADE;
  return { text: shownText, fade: s.fade };
}

const NO_FADE = [];
const sameCuts = (a, b) => !!b && a.length === b.length && a.every((x, i) => x.col === b[i].col && x.key === b[i].key);
