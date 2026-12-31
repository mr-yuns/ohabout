// 도구 화면의 움직이는 자료(Mac·폰 함께): 목록이 큰 마켓에서 찾기, 보이는 만큼씩 이어 그리기.
import { useEffect, useRef, useState } from 'react';
import { ROWS_STEP } from './tools.js';

export const SEARCH_WAIT = 280;

/** 목록이 큰 마켓(MCP Registry)에서 찾기: 치는 동안은 기다렸다가 멈춘 말로만 물어요 */
export function useRemoteSearch(store, market, q, on) {
  const [got, setGot] = useState({ at: '', items: [], cursor: '', error: null });
  const [more, setMore] = useState(false);
  const [again, setAgain] = useState(0);
  const at = on ? `${market}\n${q.trim()}` : '';
  const live = useRef(at);
  live.current = at;
  useEffect(() => {
    if (!at) return undefined;
    const timer = setTimeout(() => {
      store.search({ market, q: q.trim(), cursor: '' }).then((r) => { if (live.current === at) setGot({ at, ...r, error: null }); }, (error) => { if (live.current === at) setGot({ at, items: [], cursor: '', error }); });
    }, q.trim() ? SEARCH_WAIT : 0);
    return () => clearTimeout(timer);
  }, [at, again]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadMore = async () => {
    if (more || !got.cursor) return;
    setMore(true);
    try {
      const r = await store.search({ market, q: q.trim(), cursor: got.cursor });
      if (live.current === at) setGot((g) => ({ ...g, items: [...g.items, ...r.items.filter((x) => !g.items.some((y) => y.key === x.key))], cursor: r.cursor }));
    } finally { setMore(false); }
  };
  return { items: got.items, fresh: got.at === at, loading: !!at && got.at !== at, cursor: got.at === at ? got.cursor : '', error: got.at === at ? got.error : null, loadMore, more, retry: () => { setGot({ at: '', items: [], cursor: '', error: null }); setAgain((n) => n + 1); } };
}

/** 줄이 많은 목록: ROWS_STEP 줄씩, end(목록 끝의 빈 칸)가 가까워지면 이어서 그려요 */
export function useGrow(count, from = ROWS_STEP) {
  const [rows, setRows] = useState(from);
  const end = useRef(null);
  const left = count > rows;
  useEffect(() => {
    if (!left || typeof IntersectionObserver !== 'function') return undefined;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setRows((n) => n + ROWS_STEP); }, { rootMargin: '600px' });
    io.observe(end.current);
    return () => io.disconnect();
  }, [left, rows]);
  return { rows, end, left };
}
