// 진짜 누름처럼 React 나무를 따라 흘려 보내요: 감싼 칸의 …Capture 가 먼저 받고(다른 곳에 그려진 창도 이어져 있어요) 막으면 단추에 닿지 않아요.
// 다른 시험의 press 는 단추의 onClick 을 바로 불러 이 문을 지나지 않아요. Mac·폰 시험이 함께 써요.
const keyed = (el, name) => el?.[Object.keys(el).find((k) => k.startsWith(name))];

/** el 에 type('Click'·'MouseDown'…)을 보내요. extra.detail: 손으로 누른 수(글쇠로 누른 것은 0) → 막았는지(prevented)와 끝났을 때(done)를 담은 이벤트 */
export function tap(el, type = 'Click', extra = {}) {
  const e = { target: el, type: type.toLowerCase(), detail: 1, button: 0, nativeEvent: {}, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...extra };
  const path = [], runs = [];
  for (let f = keyed(el, '__reactFiber$'); f; f = f.return) if (f.tag === 5) path.push(f.stateNode);
  const send = (nodes, name) => { for (const n of nodes) { if (e.stopped) return; e.currentTarget = n; runs.push(keyed(n, '__reactProps$')?.[name]?.(e)); } };
  send([...path].reverse(), `on${type}Capture`);
  send(path, `on${type}`);
  e.done = Promise.allSettled(runs);
  return e;
}

/** performance.now 를 손으로 돌려요: 뜬 직후의 누름(lib/pressGuard.js)을 볼 때. (ms) => 그만큼 지남 */
export function handClock(t) {
  let at = Math.ceil(performance.now()); // 정수로: 소수를 여러 번 더하면 600이 599.99…가 되어 문이 열리지 않을 때가 있어요
  Object.defineProperty(performance, 'now', { value: () => at, configurable: true, writable: true });
  t.after(() => { delete performance.now; });
  return (ms) => { at += ms; };
}
