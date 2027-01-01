// [스레드] 목록의 상태(Mac dialogs/ThreadsDialog.jsx, 폰 mobile/src/ui/Threads.jsx 가 함께 씀). 자료 처리는 myThreads.js
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { renamePerson } from '../../core/people.mjs';
import { addThreads, firstThreads, holdOrder, joinThreads, loadThreadPage, orderOf, reloadThreads, restAfter, threadKey, threadsChange } from './myThreads.js';
import { scrollParentOf } from './usePullRefresh.js';

const NONE = [];
/** 빠진 줄을 뺀 쪽. gone: (줄 → 참·거짓) 의 목록 */
const without = (page, gone) => (gone.length ? { ...page, items: page.items.filter((x) => !gone.some((is) => is(x))) } : page);

/** Mac 의 자료 자리(폰은 mobile/src/ui/Threads.jsx) */
export const macThreads = {
  api: (method, path) => window.room.api(method, path),
  hidden: () => window.room.threadHidden?.() || NONE,
  subscribe: (run) => {
    const offs = [window.room.onThreads?.(() => run()), window.room.onEvent?.(run)];
    return () => { for (const off of offs) off?.(); };
  },
};

/**
 * active: 목록이 보이는 동안만 서버에 물어요. 닫거나 덮여도 받은 줄은 남아, 다시 보이면 바로 보이고 새로 읽어요. 보이지 않는 동안에도 나간 채널·차단한 사람의 줄은 빼요.
 * key: 내 사용자 번호. 바뀌면 비워요(앞사람의 줄은 바뀐 첫 그림에도 없어요)
 * api(method, path) · subscribe(run): 서버 알림마다 run(알림), 그냥 다시 읽을 때 run() 을 부르고 끄는 함수를 돌려줘요 · hidden(): 이 기기에서 숨긴 스레드([{ roomId, threadId }])
 * → { items: null(아직)|목록, all, error, more, loading, moreError, loadMore, retry, refresh, drop }
 */
export function useMyThreads({ api, subscribe, hidden = null, active = true, key = null }) {
  const [page, setPage] = useState(null); // { items, next, all }
  const [off, setOff] = useState(NONE);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [moreError, setMoreError] = useState(null);
  // seq: 새로 읽기의 차례(더 늦은 것이 있으면 앞의 답은 버림) · gen: 이어 받기를 버릴 때 · turn: 받아 둔 줄을 믿을 수 없게 하는 알림의 수, done: 그 가운데 다시 받은 데까지(다르면 다음 읽기는 처음부터)
  // busy: 새로 읽는 중 · later: 그 도중에 알림이 옴 · free: 알림으로 다시 읽어도 되는 때 · flights: 아직 답이 오지 않은 물음마다 그 뒤에 빠진 줄(줄 → 참·거짓)
  const now = useRef({ page: null, seq: 0, gen: 0, old: false, turn: 0, done: 0, busy: false, later: false, free: 0, timer: null, flights: new Set() });
  const fns = useRef(null);
  fns.current = { api, subscribe, hidden, key, active };
  const put = useCallback((next) => { now.current.page = next && { ...next, key: fns.current.key }; setPage(now.current.page); }, []);

  const load = useCallback(async ({ pull = false, auto = false } = {}) => {
    const st = now.current;
    const mine = ++st.seq;
    const live = () => mine === st.seq;
    const { turn, old } = st;
    const again = turn !== st.done;
    clearTimeout(st.timer);
    Object.assign(st, { busy: true, later: false, timer: null });
    const from = Date.now();
    let asks = 0;
    const ask = (...a) => { asks += 1; return fns.current.api(...a); };
    const gone = [];
    st.flights.add(gone);
    try {
      const read = again ? reloadThreads(ask, { count: () => st.page?.items.length || 0, old, live }) : firstThreads(ask, { cur: st.page, old, live });
      const [got, hid] = await Promise.all([read, fns.current.hidden?.() || NONE]);
      if (!live()) return;
      st.done = turn;
      st.old = !got.all;
      const kept = without(got, gone);
      put(again ? kept : joinThreads(st.page, kept));
      setOff(hid);
      setError(null); setMoreError(null);
    } catch (e) {
      if (!live()) return;
      if (pull) throw e;
      setError(e || true);
    } finally {
      st.flights.delete(gone);
      if (live()) {
        st.busy = false;
        st.free = from + (auto || asks > 5 ? restAfter(asks) : 0); // 열거나 당겨서 읽은 뒤의 첫 알림에는 바로 읽어요(많이 묻지 않았으면)
        if (st.later) soon.current();
      }
    }
  }, [put]);
  // 알림으로 다시 읽기: 보이는 동안만, 읽는 중이면 그것을 그린 뒤에 한 번 더(도중의 답을 버리면 알림이 잦은 동안 목록이 멈춰요)
  const soon = useRef(null);
  soon.current = () => {
    const st = now.current;
    if (!fns.current.active) return;
    if (st.busy) { st.later = true; return; }
    if (st.timer) return;
    const wait = st.free - Date.now();
    if (wait > 0) st.timer = setTimeout(() => { st.timer = null; soon.current(); }, wait);
    else void load({ auto: true });
  };

  const loadMore = useCallback(async () => {
    const st = now.current;
    const cur = st.page;
    if (!cur?.next) return;
    const { gen } = st;
    const gone = [];
    st.flights.add(gone);
    setLoading(true); setMoreError(null);
    try {
      const got = await loadThreadPage(fns.current.api, { before: cur.next, live: () => gen === st.gen });
      if (gen === st.gen && st.page?.next === cur.next) put(addThreads(st.page, without(got, gone))); // 그사이 새로 읽어 끝이 바뀌었으면 버려요(끝이 보이면 다시 받음)
    } catch (e) { if (gen === st.gen) setMoreError(e || true); }
    finally { st.flights.delete(gone); if (gen === st.gen) setLoading(false); }
  }, [put]);

  useEffect(() => { Object.assign(now.current, { old: false, done: now.current.turn, free: 0 }); put(null); setOff(NONE); setError(null); }, [key, put]);
  useEffect(() => fns.current.subscribe((m) => {
    const what = m ? threadsChange(m, fns.current.key) : {};
    if (!what) return;
    const st = now.current;
    // 이름이 바뀐 사람: 이어 받아 둔 지난 줄까지 바로(첫 쪽은 곧 다시 읽어요)
    if (m?.event === 'member.changed' && st.page) { const next = renamePerson(st.page, m.data?.member ?? m.data?.renamed); if (next !== st.page) put(next); }
    if (what.back) { Object.assign(st, { old: false, seq: st.seq + 1, gen: st.gen + 1, busy: false }); setLoading(false); } // 그사이 서버가 새것이 됐을 수 있고, 끊긴 동안의 물음에는 답이 오지 않을 수 있어요
    if (what.again) st.turn += 1;
    if (what.gone) {
      for (const gone of st.flights) gone.push(what.gone); // 이미 묻던 것은 빠지기 전의 답일 수 있어요
      if (st.page?.items.some(what.gone)) put(without(st.page, [what.gone]));
    }
    soon.current();
  }), [key, put]);
  useEffect(() => {
    if (!active) return undefined;
    load();
    return () => {
      const st = now.current;
      clearTimeout(st.timer);
      Object.assign(st, { seq: st.seq + 1, gen: st.gen + 1, busy: false, later: false, timer: null });
      setLoading(false);
    };
  }, [active, key, load]);

  const mine = page?.key === key ? page : null; // 비우는 일은 그린 다음이라, 바뀐 첫 그림에서는 앞사람의 것을 보지 않아요
  const items = useMemo(() => {
    if (!mine) return null;
    const no = new Set((off || NONE).map(threadKey));
    return no.size ? mine.items.filter((x) => !no.has(threadKey(x))) : mine.items;
  }, [mine, off]);
  const drop = useCallback((x) => setOff((cur) => [...cur, x]), []);
  const refresh = useCallback(() => load({ pull: true }), [load]);
  return { items, all: mine?.all !== false, error, more: !!mine?.next, loading, moreError, loadMore, retry: load, refresh, drop };
}

const TOP = 8; // 이만큼 안이면 맨 위를 보는 것(px)
/** 아래로 굴려 보는 동안 줄의 차례를 지켜요(holdOrder). → [그릴 줄, 목록 요소에 달 ref, 이미 보이던 줄의 자리가 바뀔 때마다 달라지는 글(useRowGuard 에)] */
export function useSteadyThreads(items) {
  const [list, setList] = useState(null);
  const [held, setHeld] = useState(false);
  const was = useRef(null);
  useEffect(() => {
    const box = list && scrollParentOf(list);
    if (!box) { setHeld(false); return undefined; }
    const look = () => setHeld(box.scrollTop > TOP);
    look();
    box.addEventListener('scroll', look, { passive: true });
    return () => box.removeEventListener('scroll', look);
  }, [list]);
  const turn = useRef(0);
  const rows = useMemo(() => {
    const next = items && holdOrder(was.current, items, held);
    if (next && was.current && !was.current.keys.every((k, i) => next[i] && threadKey(next[i]) === k)) turn.current += 1; // 끝에 이어 붙은 것은 세지 않아요
    return next;
  }, [items, held]);
  useLayoutEffect(() => { was.current = rows?.length ? orderOf(rows, was.current, held) : null; }, [rows, held]);
  return [rows, setList, String(turn.current)];
}
