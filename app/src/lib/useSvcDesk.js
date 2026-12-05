import { useCallback, useLayoutEffect, useReducer } from 'react';
import { readSvcDesk, svcDesk, writeSvcDesk } from './svcDesk.js';

const load = (key) => ({ key, desk: readSvcDesk(key) });

export function reduceSvcDesk(current, update) {
  if (update.scopeChange) return update.scopeChange;
  if (current.key !== update.key) return current;
  const desk = svcDesk(current.desk, update.action);
  return desk === current.desk ? current : { key: current.key, desk };
}

// 서비스 봇 화면의 탭·분할 배치(이 Mac 의 계정마다 저장). 서버·계정이 바뀌면 그 계정의 배치를 읽고, 다른 창에서 이 Mac 의 내 자료를 지우면 비웁니다.
export function useSvcDesk(key) {
  const [state, dispatch] = useReducer(reduceSvcDesk, key, load);
  if (state.key !== key) dispatch({ scopeChange: load(key) });
  useLayoutEffect(() => {
    if (state.key === key) writeSvcDesk(key, state.desk);
  }, [key, state]);
  useLayoutEffect(() => {
    if (!key) return undefined;
    const onStorage = (event) => {
      if (event.storageArea === window.localStorage && event.key === key && event.newValue === null) dispatch({ key, action: { type: 'reset' } });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);
  const act = useCallback((action) => dispatch({ key, action }), [key]);
  return [state.desk, act];
}
