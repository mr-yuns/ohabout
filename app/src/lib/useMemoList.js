import { useEffect, useRef, useState } from 'react';
import { t as tNow } from '../../core/i18n/index.mjs';

// 계정별로 마운트된 홈에서 마지막으로 시작한 조회 결과만 표시해요.
export function useMemoList(room, subscribe) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const reader = useRef(null);
  useEffect(() => {
    let request = 0;
    let timer;
    const load = async () => {
      const mine = ++request;
      try {
        const rows = await room.memoList();
        if (mine !== request) return;
        setList(rows || []);
        setError('');
      } catch (e) {
        if (mine !== request) return;
        setList((prev) => prev || []);
        setError(e.message || tNow('misc.memo.loadFail'));
      }
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(load, 150); };
    const off = subscribe(room, (msg) => {
      if (msg?.type === 'memo.changed' || msg?.type === 'hello') later();
    }, later);
    reader.current = load;
    load();
    return () => {
      ++request;
      reader.current = null;
      clearTimeout(timer);
      off();
    };
  }, [room, subscribe]);
  return { list, error, reload: () => reader.current?.(), active: () => !!reader.current };
}
