import { useCallback, useEffect, useState } from 'react';
import { onlyFaces } from './accountFaces.js';

/**
 * 이 Mac 에 로그인해 둔 계정 목록. ended: 로그인이 만료돼 비밀번호를 다시 넣어야 하는 계정('다시 로그인' 표시).
 * on: 목록이 보이는 동안만 읽어요. ask: 세워 둔 계정의 로그인이 이미 끝났는지 서버에도 물어요(목록 화면만).
 * @returns {[object[], () => Promise<object[]|undefined>]} 목록과 다시 읽기(읽은 목록을 돌려줌)
 */
export function useSavedAccounts({ on = true, ask = false } = {}) {
  const [list, setList] = useState([]);
  const [asked, setAsked] = useState({});
  const load = useCallback(() => window.room.accounts?.().then((r) => { const rows = Array.isArray(r) ? r : []; if (Array.isArray(r)) onlyFaces(rows); setList(rows); return rows; }).catch(() => {}), []);
  useEffect(() => {
    if (!on) return undefined;
    load();
    if (ask) window.room.accountsExpired?.().then((r) => setAsked(r || {})).catch(() => {});
    return window.room.onAccountsChanged?.(load);
  }, [on, ask, load]);
  return [list.map((a) => ({ ...a, ended: !!(a.ended || asked[a.id]) })), load];
}
