// 달력과 메모장 화면이 쓰는 메모(Mac 홈·폰 내 메모): 서버의 목록에 아직 저장하지 않은 글을 얹어 보여 주고, 저장은 계정마다 하나인 saver(lib/memoSaver.js)가 해요.
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useMemoList } from './useMemoList.js';
import { withHeld } from './memoSaver.js';
import { memoLines } from './memoDays.js';

/**
 * onClash('stale'|'gone', 글의 첫 줄): 화면에 없는 메모가 다른 기기에서 먼저 바뀌었거나 지워짐
 * hold: 계정을 바꾸는 중(그동안 보내지 않음) · onRemoved(되돌리기 함수): 다 지워 메모가 없어졌음 · onFail(오류): 그 메모가 화면에 없을 때 저장하지 못했거나, 고정·삭제·되돌리기를 하지 못했음
 * → { list: 보일 메모(null 이면 처음 읽는 중), error, reload, pin(메모), saver }
 */
export function useMemoBook({ room, subscribe, saver, hold = false, onRemoved, onFail, onClash }) {
  const { list, error, reload, put, cut } = useMemoList(room, subscribe);
  const now = () => saver.version;
  const version = useSyncExternalStore(useCallback((f) => saver.subscribe(f), [saver]), now, now);
  const tell = useRef(null);
  tell.current = { onRemoved, onFail, onClash };
  useEffect(() => {
    const seen = (id) => id && document.querySelector(`[data-memo="${id}"]`); // 보고 있는 메모는 그 자리가 알려요
    const mine = {
      saved: put,
      stale: reload,
    };
    Object.assign(saver.on, mine, {
      removed: (m, asked) => { cut(m.id); if (!asked && !m.locked) tell.current.onRemoved(() => saver.restore(m)); },
      failed: (e, id) => { if (!seen(id)) tell.current.onFail(e); },
      clash: (id, state, text) => { if (!seen(id)) tell.current.onClash(state, memoLines(text)[0]); },
    });
    return () => { for (const k of Object.keys(mine)) if (saver.on[k] === mine[k]) delete saver.on[k]; void saver.flushAll(); }; // 나머지는 남겨요: 화면을 떠난 뒤의 실패·겹침과 [되돌리기]도 알리게
  }, [room, saver, put, cut, reload]);
  useEffect(() => { if (list && !error) saver.sync(list); }, [saver, list, error]);
  useEffect(() => { if (!hold) void saver.flushPending(); }, [saver, hold]);
  useEffect(() => { // 앱이 뒤로 가거나 창을 닫음: 손을 멈출 때까지 기다리지 않고 지금 보내요(가지 못해도 글은 기기에 있어요)
    const send = () => { if (document.hidden) void saver.flushPending(); };
    document.addEventListener('visibilitychange', send);
    return () => document.removeEventListener('visibilitychange', send);
  }, [saver]);
  const shown = useMemo(() => list && withHeld(list, saver.entries(), saver.news()), [list, saver, version]);
  const pin = useCallback((m) => room.memoPin(m.id, !m.pinned).then(put, (e) => { reload(); if (e?.code !== 'no_memo') tell.current.onFail(e); }), [room, put, reload]);
  return { list: shown, error, reload, pin, saver };
}
