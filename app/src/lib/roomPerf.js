// 방 전환 시간 재기(개발 실행에서만). 방 클릭 → 첫 그림(캐시·뼈대·받은 내용) → 최신 맞춤 완료를 performance.mark 로 남기고,
// 결과를 window.__roomPerf 에 쌓습니다(개발 도구에서 performance.getEntriesByType('measure') 로도 봄). 설치본에서는 아무것도 하지 않습니다.
const ON = (() => { try { return !!import.meta.env?.DEV && typeof performance !== 'undefined'; } catch { return false; } })();
const runs = new Map(); // 방 번호 → { start, first, kind }

const done = () => (typeof window !== 'undefined' ? (window.__roomPerf ||= []) : []);

/** 방을 누른 순간. 같은 방을 이어서 부르면 처음 것만 씁니다. */
export function perfStart(id) {
  if (!ON || id == null) return;
  const cur = runs.get(id);
  if (cur && !cur.fresh && performance.now() - cur.start < 1000) return;
  runs.set(id, { start: performance.now() });
  performance.mark(`ohabout:room:${id}:click`);
}

/** 그 방이 처음 화면에 그려짐(kind: cache | skeleton | load). 다음 프레임이 그려진 뒤에 적습니다. */
export function perfShown(id, kind) {
  if (!ON || id == null) return;
  const run = runs.get(id);
  if (!run || run[kind] !== undefined) return;
  run[kind] = -1;
  requestAnimationFrame(() => setTimeout(() => {
    run[kind] = performance.now() - run.start;
    performance.mark(`ohabout:room:${id}:${kind}`);
    try { performance.measure(`ohabout:room:${id}:click→${kind}`, `ohabout:room:${id}:click`, `ohabout:room:${id}:${kind}`); } catch {}
  }, 0));
}

/** 뒤에서 받은 최신 내용까지 반영함. */
export function perfFresh(id) {
  if (!ON || id == null) return;
  const run = runs.get(id);
  if (!run || run.fresh !== undefined) return;
  run.fresh = performance.now() - run.start;
  performance.mark(`ohabout:room:${id}:fresh`);
  try { performance.measure(`ohabout:room:${id}:click→fresh`, `ohabout:room:${id}:click`, `ohabout:room:${id}:fresh`); } catch {}
  run.id = id;
  done().push(run); // 첫 그림 시간이 뒤늦게 적혀도 보이게 같은 기록을 둡니다.
}
