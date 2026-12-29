// 흉내 시계: 실제 시간을 기다리지 않고 setTimeout·Date·performance.now 를 1ms 씩 밀어요. 몇 ms 뒤에 올 것들의 차례가 이 컴퓨터가 바쁜지와 상관없이 늘 같아요.
// AbortSignal.timeout 도 함께 밀어요(setInterval 은 실제 그대로).
// 파일·네트워크·다른 프로세스를 기다리는 시험에는 쓰지 않아요(그것들은 이 시계를 따르지 않아요).
import { AsyncResource } from 'node:async_hooks';
import { mock } from 'node:test';

/** work 가 끝날 때까지 시계를 밀고 그 값을 돌려줘요. 1ms 마다 그때 할 일을 모두 마친 뒤에 넘어가요 */
export async function onFakeTime(work) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2027-01-01T00:00:00.000Z') });
  const later = globalThis.setTimeout, limit = AbortSignal.timeout;
  let gone = 0; // performance.now 는 벽시계(Date)를 바꿔도 그대로 흘러요
  // 실제 setTimeout 처럼: 걸어 둔 쪽의 AsyncLocalStorage 를 이어 주고, ms 가 없거나 1보다 작으면 1ms 로 봐요(흉내 시계는 ms 가 없는 것을 먼저 걸린 것 뒤에 세워, 몇 초 뒤에야 불렀어요)
  globalThis.setTimeout = (fn, ms, ...rest) => later(AsyncResource.bind(fn), ms >= 1 ? Number(ms) : 1, ...rest);
  AbortSignal.timeout = (ms) => { const ac = new AbortController(); globalThis.setTimeout(() => ac.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms); return ac.signal; };
  const own = Object.getOwnPropertyDescriptor(performance, 'now');
  performance.now = () => gone;
  try {
    let over = false;
    const done = (async () => work())().finally(() => { over = true; });
    done.catch(() => {});
    while (!over) { await new Promise((r) => { setImmediate(r); }); mock.timers.tick(1); gone += 1; }
    return await done;
  } finally { globalThis.setTimeout = later; AbortSignal.timeout = limit; if (own) Object.defineProperty(performance, 'now', own); else delete performance.now; mock.timers.reset(); }
}
