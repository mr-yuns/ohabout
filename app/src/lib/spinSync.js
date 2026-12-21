// 도는 표시(.spin)들의 칸 바뀜 박자를 하나로 맞춰요(Mac).
// .spin 은 0.8초에 48칸(loading.css, 약 16.7ms 마다 한 칸)이라 하나만 돌면 창을 초당 60번 다시 내보내요. 그런데 시작한 때가 제각각인 스피너가
// 여럿이면(세션 여러 개가 일할 때 목록 줄·탭·도구 줄) 칸 바뀜이 엇갈려 초당 120번 창 전체(유리 흐림 포함)를 다시 내보냈어요(PERF-w7: GPU 202 → 147 ms/s).
// 시작 시각을 문서 시계의 칸 경계(16.7ms 의 배수)로 반올림만 해요: 반 칸(약 3.75°) 안쪽으로만 움직여 모양·속도는 그대로예요.
// 멈춤(motionPause 의 animation-play-state)은 시작 시각을 바꿔도 그대로 따라요. 다시 돌기 시작하면 그때 한 번 더 맞춰요(realign).

export const SPIN_NAME = 'spin';
export const SPIN_MS = 800; // loading.css .spin 의 animation-duration
export const SPIN_STEPS = 48; // loading.css .spin 의 steps(48)
export const SPIN_STEP_MS = SPIN_MS / SPIN_STEPS;
// 'AI가 일하는 중' O 고리(loading.css F, .spin.work > b::before): 2초, 5% 마디(100ms)마다 steps(6) → 칸은 스피너와 같은 16.7ms 예요.
export const WORK_NAME = 'work-o';
export const WORK_MS = 2000;
// 맞추는 움직임과 그 길이: 길이가 다르면(다른 곳에서 같은 이름을 쓰면) 건드리지 않아요.
const ALIGN = new Map([[SPIN_NAME, SPIN_MS], [WORK_NAME, WORK_MS]]);

/** 시작 시각을 가장 가까운 칸 경계로(ms). */
export const alignedStart = (start, step = SPIN_STEP_MS) => Math.round(start / step) * step;

/** 도는 .spin 움직임의 시작 시각을 칸 경계로 옮겨요. 맞춘 수를 돌려줘요(아직 시작 시각이 없는 것은 건너뜀). */
export function alignSpins(anims) {
  let n = 0;
  for (const a of anims || []) {
    if (!ALIGN.has(a?.animationName) || a.playState !== 'running' || a.startTime == null) continue;
    if (Number(a.effect?.getComputedTiming?.().duration) !== ALIGN.get(a.animationName)) continue;
    const start = Number(a.startTime);
    const next = alignedStart(start);
    if (Math.abs(next - start) < 0.01) continue;
    a.startTime = next;
    n++;
  }
  return n;
}

/**
 * 새로 도는 스피너(animationstart)·한 바퀴 돈 스피너(animationiteration)·다시 도는 스피너(realign)를 맞춰요. 시작 시각은 첫 장면에 정해지므로 두 장면 뒤에 맞춰요.
 * 돌려주는 realign(el): el 의 스피너(없으면 문서 전체)를 맞춤. stop(): 듣기를 멈춤.
 */
export function installSpinSync({ doc = globalThis.document, raf = (f) => globalThis.requestAnimationFrame(f) } = {}) {
  if (!doc?.addEventListener) return { realign: () => {}, stop: () => {} };
  const later = (fn) => raf(() => raf(fn));
  const realign = (el = null) => later(() => {
    // O 고리의 점은 가상 요소(::before)라 subtree 로 읽어야 함께 나와요.
    try { alignSpins(el ? el.getAnimations?.({ subtree: true }) : doc.getAnimations?.()); } catch { /* 움직임을 못 읽으면 그대로 둬요(모양은 같음) */ }
  });
  const onStart = (e) => { if (ALIGN.has(e.animationName)) realign(e.target); };
  // 한 바퀴(0.8초)마다도 확인해요: 멈춘 채 시작했다가 다른 길로 다시 도는 스피너(실측: 채널 머리 흐름 칩)도 한 바퀴 안에 맞춰져요. 맞으면 아무것도 안 해요.
  const onIteration = (e) => {
    if (!ALIGN.has(e.animationName)) return;
    try { alignSpins(e.target.getAnimations?.({ subtree: true })); } catch { /* 그대로 둬요 */ }
  };
  const onVisible = () => { if (!doc.hidden) realign(); };
  doc.addEventListener('animationstart', onStart, true);
  doc.addEventListener('animationiteration', onIteration, true);
  doc.addEventListener('visibilitychange', onVisible);
  return {
    realign,
    stop: () => {
      doc.removeEventListener('animationstart', onStart, true);
      doc.removeEventListener('animationiteration', onIteration, true);
      doc.removeEventListener('visibilitychange', onVisible);
    },
  };
}
