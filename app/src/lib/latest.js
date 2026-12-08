import { t as tNow } from '../../core/i18n/index.mjs';
// 같은 것을 다시 읽는 요청이 겹칠 때, 어느 응답을 화면에 반영할지 정하는 번호표(순수 로직).
// - 마지막에 보낸 요청의 응답만 반영합니다(느린 옛 응답이 더 새로운 내용을 덮지 않게).
// - 마지막 요청이 실패하면, 그보다 앞서 성공한 가장 최근 응답을 반영합니다(화면이 낡은 채로 남지 않게).
// key 마다(방마다) 따로 셉니다.
export function latestGate() {
  const states = new Map(); // key → { last, applied, pending: Set<번호>, held: { n, value } | null }
  const of = (key) => {
    if (!states.has(key)) states.set(key, { last: 0, applied: 0, pending: new Set(), held: null });
    return states.get(key);
  };
  const laterPending = (st, n) => [...st.pending].some((p) => p > n);
  return {
    isLatest(key, n) { return states.get(key)?.last === n; },
    invalidate(key) {
      const state = states.get(key);
      if (!state) return;
      state.applied = ++state.last;
      state.pending.clear();
      state.held = null;
    },
    /** 요청을 보내기 전에 부릅니다. 이 요청의 번호를 돌려줍니다. */
    begin(key) {
      const st = of(key);
      st.last += 1;
      st.pending.add(st.last);
      return st.last;
    },
    /**
     * 요청이 성공했을 때. 지금 반영할 것이 있으면 { value }, 없으면 null.
     * 뒤에 보낸 요청이 아직 답을 기다리는 중이면 이 응답은 들고만 있습니다(그 요청이 실패하면 씁니다).
     */
    done(key, n, value) {
      const st = of(key);
      st.pending.delete(n);
      if (n < st.applied) return null; // 더 새로운 응답을 이미 반영함
      if (laterPending(st, n)) {
        if (!st.held || st.held.n < n) st.held = { n, value };
        return null;
      }
      st.applied = n;
      st.held = null;
      return { value };
    },
    /** 요청이 실패했을 때. 들고 있던 앞선 성공 응답을 지금 반영해야 하면 { value }, 아니면 null. */
    fail(key, n) {
      const st = of(key);
      st.pending.delete(n);
      const h = st.held;
      if (!h || h.n < st.applied || laterPending(st, h.n)) return null;
      st.held = null;
      st.applied = h.n;
      return { value: h.value };
    },
  };
}
// 목록의 값을 호출한 쪽도 사용합니다. 앞선 요청이 늦게 끝나면 목록을 적용하는 쪽과
// 기다리던 호출자 모두 가장 최근 요청의 결과를 받습니다.
export function latestListRead() {
  let latest;
  const read = (fetchList, apply, sameAccount) => {
    const settle = fn => {
      if (!sameAccount()) throw Object.assign(new Error(tNow('misc.latest.cancelled')), { code: 'cancelled' });
      return latest === request ? fn() : latest;
    };
    const request = Promise.resolve().then(fetchList).then(
      list => settle(() => apply(list, () => latest === request && sameAccount())),
      error => settle(() => { throw error; }),
    );
    latest = request;
    return request;
  };
  // 확정된 탈퇴 알림은 이전 목록 요청보다 최신입니다. 여러 채널에서 동시에 빠질 때
  // 화면을 먼저 고치고 서버 목록은 한 번만 다시 읽을 수 있게 합니다.
  read.replace = list => { latest = Promise.resolve(list); };
  return read;
}
