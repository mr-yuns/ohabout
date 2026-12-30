import { useEffect, useMemo, useRef, useState } from 'react';
import { t as tNow } from '../../core/i18n/index.mjs';

// 계정별로 마운트된 메모 화면에서 마지막으로 시작한 조회 결과만 표시해요.
// put·cut: 막 저장하거나 지운 메모를 목록에 바로 넣고 빼요. 그 전에 물어본 목록이 늦게 와도 되돌리지 않게 버리고 다시 물어요. 처음 목록을 받기 전이면 넣지 않아요: 하나뿐인 목록을 온전한 목록으로 알지 않게.
export function useMemoList(room, subscribe) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const reader = useRef(null);
  useEffect(() => {
    let request = 0;
    let timer;
    const load = async (pull = false) => {
      const mine = ++request;
      clearTimeout(timer);
      try {
        const rows = await room.memoList();
        if (mine !== request) return;
        setList(rows || []);
        setError('');
      } catch (e) {
        if (mine !== request) return;
        setList((prev) => prev || []);
        setError(e.message || tNow('misc.memo.loadFail'));
        if (pull) throw e; // 당겨서 새로고침은 실패를 그쪽이 알려요
      }
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(() => load(), 150); };
    const change = (next) => { ++request; setList((prev) => prev && next(prev)); later(); };
    const off = subscribe(room, (msg) => {
      if (msg?.type === 'memo.changed' || msg?.type === 'hello') later();
    }, later);
    reader.current = { load, change };
    load();
    return () => {
      ++request;
      reader.current = null;
      clearTimeout(timer);
      off();
    };
  }, [room, subscribe]);
  const acts = useMemo(() => ({
    reload: (pull) => reader.current?.load(pull === true),
    active: () => !!reader.current,
    put: (memo) => reader.current?.change((rows) => (rows.some((m) => m.id === memo.id) ? rows.map((m) => (m.id === memo.id ? memo : m)) : [memo, ...rows])),
    cut: (id) => reader.current?.change((rows) => rows.filter((m) => m.id !== id)),
  }), []);
  return { list, error, ...acts };
}
