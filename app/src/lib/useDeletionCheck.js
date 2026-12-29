// 계정 삭제를 요청했는데 답을 받지 못했을 때(연결이 끊김·앱을 껐다 켬): 앱이 같은 요청 번호로 결과만 물어요. 삭제 요청은 다시 보내지 않아요. Mac·폰이 같이 써요.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuietRetry } from './appNotice.js';

const WAITS = [0, 2_000, 5_000]; // 바로 → 2초 → 5초 뒤에도 모르면 모른다고 말해요

/**
 * @param {boolean} on 답을 모르는 요청이 있는지
 * @param {() => Promise<{ state: string } | null>} check null 이면 물을 요청이 없음(로그인이 끝남)
 * @param {(result: { state: string } | null) => void} onNotReceived 요청이 서버에 닿지 않았음(다시 삭제할 수 있음). 삭제됐으면 앱이 로그인 화면으로 가요
 * @returns {{ error: Error|null, again: () => Promise<void> }} error: 여러 번 물어도 모를 때
 */
export function useDeletionCheck(on, check, onNotReceived) {
  const [error, setError] = useState(null);
  const latest = useRef(null);
  latest.current = { check, onNotReceived };
  const ask = useCallback(async () => {
    const result = await latest.current.check();
    setError(null);
    if (!result || result.state === 'not_received') latest.current.onNotReceived(result);
    return true;
  }, []);
  useEffect(() => {
    setError(null);
    if (!on) return undefined;
    let live = true; let timer = null; let n = 0;
    const next = () => {
      timer = setTimeout(async () => {
        try { await ask(); return; } catch (e) { if (live && n >= WAITS.length - 1) setError(e); }
        n += 1;
        if (live && n < WAITS.length) next();
      }, WAITS[n]);
    };
    next();
    return () => { live = false; clearTimeout(timer); };
  }, [on, ask]);
  const again = useCallback(async () => { try { await ask(); } catch (e) { setError(e); } }, [ask]);
  useQuietRetry(!!error, again); // 그 뒤로도 뒤에서 이어 묻고 다시 연결되면 바로 물어, 알게 되면 화면이 저절로 바뀌어요
  return { error, again };
}
