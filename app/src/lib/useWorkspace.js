import { useCallback, useLayoutEffect, useReducer } from 'react';
import { workReduce } from './workspace.js';
import { readWorkspace, writeWorkspace } from './workspaceStorage.js';

const load = (key) => ({ key, work: readWorkspace(key) });

export function reduceWorkspace(current, update) {
  if (update.scopeChange) return update.scopeChange;
  if (current.key !== update.key) return current;
  const work = workReduce(current.work, update.action);
  return work === current.work ? current : { key: current.key, work };
}

// 작업 공간의 목록·보임 상태(계정마다 저장). 서버·계정을 안 뒤에 그 계정의 값을 읽고(앞 계정의 값이 새 계정에 들어가지 않게),
// 다른 창에서 '이 Mac의 내 자료 삭제'를 하면 열린 창도 처음 값으로 돌아갑니다(useChatDesk 와 같은 모양).
export function useWorkspace(key) {
  const [state, dispatch] = useReducer(reduceWorkspace, key, load);
  if (state.key !== key) dispatch({ scopeChange: load(key) });
  useLayoutEffect(() => {
    if (state.key === key) writeWorkspace(key, state.work);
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
  return [state.work, act];
}
