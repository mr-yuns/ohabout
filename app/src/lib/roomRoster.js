/**
 * 구성원이 많은 방의 멘션 명단(설계 H5, Mac 과 폰 @app/lib/roomRoster.js 가 함께 써요).
 *
 * 서버가 방 스냅숏을 `members=lite` 로 줄여 주면(구성원이 300명보다 많고 흐름 방·1:1 대화가 아님, `membersLite: true`)
 * snap.members 는 핵심 구성원뿐이에요. @ 목록·직접 친 이름 해석·칠할 이름은 구성원 모두가 필요해서,
 * 입력칸에 처음 초점이 가거나 @ 를 칠 때 `GET /api/rooms/:id/members?fields=mention&limit=1000` 을 끝까지(한 번에 한 쪽씩) 받아 방마다 둬요.
 * 찾기는 지금처럼 앱 안에서 해요(입력 중인 검색어를 서버로 보내지 않음: 대화 잠금 원칙).
 *
 * createRoomRoster({ request, limit, max })
 * - want(roomId): 끝까지 받기를 시작하거나 받는 중인 Promise 를 돌려줘요(끝까지 받았으면 바로). 실패하면 받은 데까지 두고 다음 want 가 이어 받아요.
 * - wait(roomId, ms): 끝까지 받을 때까지 최대 ms 기다려요(보내기 직전, 3초). 끝까지 받았으면 true.
 * - rows(roomId): 받은 줄(서버 순서: 들어온 순, 같은 시각이면 번호순) · done(roomId): 끝까지 받았는지(다시 연결 뒤에는 다시 받을 때까지 거짓)
 *   · full(roomId): 보여 주는 줄이 한 번이라도 끝까지 받은 명단인지(다시 연결 뒤에도 참, 사건으로 고쳐 온 값).
 * - member(roomId, member, left): member.changed 를 명단에도(받지 않은 방은 그대로). 들어온 사람은 끝에, 나간 사람은 빼요.
 * - stale(): 다시 연결: 끊긴 사이의 들어옴·나감을 놓쳤을 수 있어 모든 방을 '덜 받음'으로 내리고 처음부터 다시 받게 해요.
 *   받은 줄은 새로 끝까지 받을 때까지 그대로 보여요(그때 통째로 바꿈). 지금 받지는 않고 다음 want(입력칸 초점·@·구성원 칸)에 받아요(한꺼번에 몰리지 않게).
 *   받는 중이던 방만 그 자리에서 처음부터 다시 받아요.
 * - drop(roomId): 내가 그 방을 나가거나 내보내졌을 때 명단을 버려요.
 * - subscribe(fn): 명단이 바뀌면 fn(roomId). 돌려준 함수로 끊어요.
 * - close(): 계정이 바뀌면 버려요(늦게 온 답이 바꾸지 않게).
 * 방은 max 개까지만 둬요(오래 쓰지 않은 방부터 버림, 받는 중인 방은 남김).
 */
export const ROSTER_PAGE = 1000;
export const ROSTER_WAIT_MS = 3000;

/** 핵심 구성원(서버 스냅숏의 전체 줄)과 멘션 명단(가벼운 줄)을 합쳐요: 순서는 명단, 같은 사람은 핵심 구성원 줄, 명단에 없는 핵심 구성원은 끝에. */
export function mergeById(core, roster) {
  if (!roster?.length) return core;
  const byId = new Map(core.map((m) => [m.userId, m]));
  const seen = new Set();
  const out = [];
  for (const m of roster) {
    seen.add(m.userId);
    out.push(byId.get(m.userId) || m);
  }
  for (const m of core) if (!seen.has(m.userId)) out.push(m);
  return out;
}

export function createRoomRoster({ request, limit = ROSTER_PAGE, max = 6 } = {}) {
  if (typeof request !== 'function') throw new TypeError('createRoomRoster: request');
  // roomId → { rows·at(보여 주는 줄, id→자리), done, loading, used, pass(받는 차례: rows·at·cursor·left(받는 동안 나간 사람)·joined(받는 동안 들어오거나 고친 사람)), live }
  // live: 처음 받는 중이라 보여 주는 줄이 받는 차례의 줄이에요(쪽마다 늘어남). 다시 받는 중(stale 뒤)에는 지난 줄을 보여 주다 끝나면 바꿔요.
  const rooms = new Map();
  const newPass = () => ({ rows: [], at: new Map(), cursor: null, left: new Set(), joined: new Map() });
  const subs = new Set();
  let closed = false;
  let tick = 0;
  const notify = (roomId) => { for (const fn of subs) fn(roomId); };

  function entry(roomId, make = false) {
    let e = rooms.get(roomId);
    if (!e && make) {
      if (rooms.size >= max) {
        const old = [...rooms.entries()].filter(([, x]) => !x.loading).sort((a, b) => a[1].used - b[1].used)[0];
        if (old) rooms.delete(old[0]);
      }
      e = { rows: [], at: new Map(), done: false, loading: null, pass: newPass(), live: true };
      rooms.set(roomId, e);
    }
    if (e) e.used = ++tick;
    return e;
  }
  const put = (e, row) => {
    const i = e.at.get(row.userId);
    if (i === undefined) { e.at.set(row.userId, e.rows.length); e.rows.push(row); return; }
    e.rows[i] = row;
  };
  const remove = (e, userId) => {
    if (!e.at.has(userId)) return;
    e.rows = e.rows.filter((m) => m.userId !== userId);
    e.at = new Map(e.rows.map((m, i) => [m.userId, i]));
  };

  async function load(roomId, e) {
    try {
      while (!e.done) {
        const p = e.pass;
        const res = await request(`/api/rooms/${roomId}/members?fields=mention&limit=${limit}${p.cursor ? `&cursor=${encodeURIComponent(p.cursor)}` : ''}`);
        if (closed || rooms.get(roomId) !== e) return;
        if (e.pass !== p) continue; // 받는 사이 다시 연결(stale): 이 답은 버리고 처음부터
        // 받는 동안 고치거나 들어온 사람(member.changed)은 그 줄이 이겨요(쪽에서 오면 그 자리에, 끝까지 오지 않으면 끝에). 받는 동안 나간 사람은 넣지 않아요.
        for (const row of res?.members || []) {
          if (p.left.has(row.userId) || p.at.has(row.userId)) continue;
          put(p, p.joined.get(row.userId) || row);
          p.joined.delete(row.userId);
        }
        p.cursor = res?.next || null;
        if (!res?.hasMore || !p.cursor) {
          for (const row of p.joined.values()) put(p, row);
          e.rows = p.rows; e.at = p.at; e.pass = null; e.live = false; e.done = true; e.full = true;
          notify(roomId);
        } else if (e.live) notify(roomId);
      }
    } finally {
      if (rooms.get(roomId) === e) e.loading = null;
    }
  }

  const api = {
    want(roomId) {
      if (closed) return Promise.resolve();
      const e = entry(roomId, true);
      if (e.done) return Promise.resolve();
      if (!e.loading) e.loading = load(roomId, e);
      return e.loading;
    },
    async wait(roomId, ms = ROSTER_WAIT_MS) {
      const e = entry(roomId);
      if (e?.done) return true;
      let timer = null;
      const late = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
      try { await Promise.race([api.want(roomId).catch(() => {}), late]); } finally { clearTimeout(timer); }
      return !!rooms.get(roomId)?.done;
    },
    rows(roomId) { const e = rooms.get(roomId); return e ? (e.live ? e.pass.rows : e.rows) : null; },
    done(roomId) { return !!rooms.get(roomId)?.done; },
    full(roomId) { return !!rooms.get(roomId)?.full; },
    member(roomId, member, left = false) {
      const e = rooms.get(roomId);
      const id = member?.userId;
      if (!e || !id) return;
      const p = e.pass;
      if (left) {
        if (p) { p.left.add(id); p.joined.delete(id); remove(p, id); }
        if (!e.live) remove(e, id);
      } else {
        if (p) { p.left.delete(id); if (p.at.has(id)) put(p, member); else p.joined.set(id, member); } // 아직 받지 않은 자리면 쪽이 올 때 넣어요
        if (!e.live) put(e, member); // 보여 주는 줄(끝까지 받았던 명단)은 바로
      }
      notify(roomId);
    },
    stale() {
      for (const [roomId, e] of rooms) {
        if (e.live && e.pass) { e.rows = e.pass.rows; e.at = e.pass.at; e.live = false; } // 처음 받던 줄은 보여 주는 줄로 남겨요
        e.pass = newPass();
        e.done = false;
        notify(roomId);
      }
    },
    drop(roomId) { rooms.delete(roomId); notify(roomId); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    close() { closed = true; rooms.clear(); subs.clear(); },
  };
  return api;
}
