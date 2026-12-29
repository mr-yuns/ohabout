/**
 * 잇달아 오는 알림을 모아 한 번만 불러요(목록 다시 읽기 등): 조용해지고 quiet 뒤에, 쉬지 않고 이어져도 처음 알림부터 most 안에는 꼭 한 번.
 * 알림마다 타이머만 다시 걸면 바쁜 곳에서는 끝없이 밀려 화면이 옛 모습에 멈춰요. 화면에서는 app/src/lib/useGather.js 로 써요.
 * @param {() => void} fn 읽을 일
 * @param {number} quiet 마지막 알림 뒤 기다리는 시간(ms)
 */
export function gather(fn, quiet, { most = 3000, now = () => Date.now(), set = (f, ms) => setTimeout(f, ms), clear = (t) => clearTimeout(t) } = {}) {
  let timer = null;
  let since = 0; // 모으기 시작한 때(처음 알림)
  return {
    run() {
      const at = now();
      if (timer !== null) clear(timer);
      if (timer === null || at < since) since = at; // at < since: 이 기기의 시계를 뒤로 맞춤
      timer = set(() => { timer = null; fn(); }, Math.max(0, Math.min(quiet, since + most - at)));
    },
    cancel() { if (timer !== null) clear(timer); timer = null; },
  };
}
