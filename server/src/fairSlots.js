// 로그인 없는 받기 주소의 동시 자리 나누기(fix-review 12): 모든 IP 를 합쳐 soft 자리까지는 먼저 온 대로 받고,
// 차면 받는 중인 것이 없는 IP 묶음(server.js ipGroup, IPv6 는 /64)만 hard 자리까지 더 받아요.
// 몇 IP 가 느린 본문으로 자리를 다 채워도 다른 곳(GitHub 의 진짜 전달)은 들어올 수 있게. 순수 함수(시험: test/svcHookFair.test.js).
export function createFairSlots({ soft = 16, hard = 64 } = {}) {
  let total = 0;
  const by = new Map();
  return {
    /** group 의 자리 하나 → 놓는 함수(두 번 불러도 한 번만 놓음) | null(자리 없음) */
    take(group = 'unknown') {
      const mine = by.get(group) || 0;
      if (total >= hard || (total >= soft && mine > 0)) return null;
      total += 1;
      by.set(group, mine + 1);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        total -= 1;
        const left = (by.get(group) || 1) - 1;
        if (left > 0) by.set(group, left); else by.delete(group);
      };
    },
    get size() { return total; },
  };
}
