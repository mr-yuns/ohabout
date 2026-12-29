// 조건을 기다리는 손. 앱·폰 시험도 app/test/support/until.mjs 를 거쳐 이것을 써요(서버 시험은 도커에서 server 폴더만 보고 돌아 여기 두었어요).
export const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
/**
 * 조건이 참이 될 때까지 기다리고 그 값을 돌려줘요. 정해 둔 시간을 기다리는 대신 써요. limit(ms)은 끝내 되지 않을 때 시험을 멈추는 선일 뿐이에요.
 * 한 번 도는 것을 많아야 100ms 로 셈해, 컴퓨터가 오래 멈칫했다 깨어나도 되던 일을 마저 할 틈이 있어요
 */
export async function until(cond, what = '조건', limit = 30e3) {
  for (let left = limit; ;) {
    const at = performance.now(), got = await cond();
    if (got) return got;
    if (left <= 0) throw new Error(`기다렸지만 되지 않음: ${what}`);
    await sleep(5);
    left -= Math.min(performance.now() - at, 100);
  }
}
