// 접속 사건 모으기(설계 H3b, P9): 서버가 접속 알림을 묶음(presence.batch)으로 보내면 Mac 본체가 풀어 사건마다 따로 화면에 넘겨요.
// 화면은 같은 차례(setTimeout 0 전)에 온 사건을 모아 접속 집합(setOnline)을 한 번만 고쳐요(한순간에 최대 100번 다시 그리지 않게).
// 사람마다 마지막 값만 남기는데, 하나씩 고칠 때와 결과가 같아요(한 사람의 접속 여부는 그 사람의 마지막 사건으로 정해짐).
// 접속 집합을 통째로 다시 받으면(clear) 그 전에 온 사건은 버려요(하나씩 고칠 때도 다시 받은 값이 덮었음).
// clear 는 잡아 둔 차례(setTimeout)도 거둬요: 계정이 바뀌거나 화면이 내려갈 때도 불러 앞 계정의 사건이 늦게 반영되지 않게 해요.
// 시험: test/presenceQueue.test.mjs
export function applyPresence(cur, changes) {
  const next = new Set(cur);
  for (const [id, on] of changes) if (on) next.add(id); else next.delete(id);
  return next;
}

export function createPresenceQueue(apply, schedule = (fn) => setTimeout(fn, 0), cancel = clearTimeout) {
  let pending = null;
  let timer = null;
  return {
    push(userId, online) {
      if (!pending) {
        pending = new Map();
        timer = schedule(() => {
          const changes = pending;
          pending = null;
          timer = null;
          if (changes?.size) apply(changes);
        });
      }
      pending.set(userId, !!online);
    },
    clear() {
      if (timer !== null) cancel(timer);
      pending = null;
      timer = null;
    },
  };
}
