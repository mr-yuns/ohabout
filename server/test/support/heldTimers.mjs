// 정해진 때마다 도는 일(상태 확인 등)을 시간에 기대지 않고 시험에서 직접 불러요. 이 PC 가 바쁠 때도 겹치는 때를 똑같이 만들 수 있어요.
import { until } from './until.mjs';

// which: 붙잡을 함수의 이름(정규식), 그 ms 로 건 것(숫자, 이름 없는 함수의 시간 제한), 또는 (함수, ms) => 붙잡을지. 나머지 타이머는 그대로 돌아요. 끝나면 되돌려 놓아요.
export function heldTimers(t, which) {
  const { setTimeout: set, clearTimeout: clear } = globalThis;
  const mine = typeof which === 'function' ? which : typeof which === 'number' ? (_fn, ms) => ms === which : (fn) => which.test(fn.name);
  const held = new Set();
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (typeof fn !== 'function' || !mine(fn, ms)) return set(fn, ms, ...args);
    const one = { fn: () => fn(...args), ref: () => one, unref: () => one };
    held.add(one);
    return one;
  };
  globalThis.clearTimeout = (one) => { if (!held.delete(one)) clear(one); };
  const stop = () => { globalThis.setTimeout = set; globalThis.clearTimeout = clear; };
  t.after(stop);
  return {
    stop,
    get size() { return held.size; },
    /** 걸려 있는 것 하나를 불러요. 답을 기다리지는 않아요 */
    fire() { const [one] = held; if (!one) throw new Error('걸려 있는 것이 없어요'); held.delete(one); void one.fn(); },
  };
}
/** work 가 ms 이상 기다리지 않고 끝나는지: 그만큼 거는 타이머를 붙잡아 두어도 끝나야 해요. 컴퓨터가 바빠 늦는 것은 세지 않아요. work 의 값을 돌려줘요 */
export async function withoutWaiting(t, ms, work) {
  const held = heldTimers(t, (_fn, n) => n >= ms);
  let over = null;
  Promise.resolve().then(work).then((value) => { over = { value }; }, (error) => { over = { error }; });
  try { await until(() => over, `${ms}ms 이상 기다리지 않고 끝남`); } finally { held.stop(); }
  if (over.error) throw over.error;
  return over.value;
}
/** 밖에서 끝내는 약속 */
export const later = () => { let go; const p = new Promise((r) => { go = r; }); return Object.assign(p, { go }); };
