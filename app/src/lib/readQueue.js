// 여러 파일을 한꺼번에 읽을 때의 줄: 한 번에 몇 개씩만, 화면에 보이는 것부터 읽어요(변경 보기의 [모두 펼치기]).
// 200개를 한꺼번에 읽으면 git 이 수백 개 떠서 앱 전체가 멈칫하고, 보고 있는 파일이 맨 뒤에 올 수 있어요. 시험: test/readQueue.test.mjs

/** 화면(top~bottom)에서 얼마나 떨어졌는지. 보이면 0, 아직 그려지지 않았으면 맨 뒤 */
export const farFrom = (box, view) => (!box ? Infinity : box.bottom < view.top ? view.top - box.bottom : box.top > view.bottom ? box.top - view.bottom : 0);

/**
 * run(key) → Promise · limit: 한 번에 읽는 수 · near(): 지금 화면에서의 거리를 재는 함수를 돌려줌(고를 때마다 새로 재서 굴리면 그 자리부터)
 * → { add(keys), drop(key), clear(), size }
 */
export function readQueue(run, { limit = 4, near = () => () => 0 } = {}) {
  let waiting = [];
  let active = 0;
  const pump = () => {
    while (active < limit && waiting.length) {
      const far = near();
      let at = 0;
      let best = far(waiting[0]);
      for (let i = 1; i < waiting.length && best > 0; i++) { const d = far(waiting[i]); if (d < best) { best = d; at = i; } }
      const [key] = waiting.splice(at, 1);
      active += 1;
      Promise.resolve().then(() => run(key)).catch(() => {}).then(() => { active -= 1; pump(); });
    }
  };
  return {
    add(keys) { const had = new Set(waiting); waiting.push(...keys.filter((k) => !had.has(k) && had.add(k))); pump(); },
    drop(key) { waiting = waiting.filter((k) => k !== key); },
    clear() { waiting = []; },
    get size() { return waiting.length + active; },
  };
}
