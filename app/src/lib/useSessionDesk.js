import { useCallback, useLayoutEffect, useReducer } from 'react';
import { sessionDesk } from './sessionDesk.js';
import { captureClosedTab, restoreClosedTab } from './closedSessionTabs.js';
import { readDesk, writeDesk } from './sessionDeskStorage.js';

const load = key => ({ key, desk: readDesk(key), closed: [] });

export function reduceSessionDesk(current, update) {
  if (update.scopeChange) return update.scopeChange;
  if (current.key !== update.key) return current;
  const { action } = update;
  if (action.type === 'restoreClosed') {
    if (current.closed.at(-1) !== action.record) return current;
    return { ...current, desk: restoreClosedTab(current.desk, action.record), closed: current.closed.slice(0, -1) };
  }
  let closed = current.closed;
  if (action.type === 'reset') closed = [];
  if (action.type === 'close') {
    const record = action.remember && captureClosedTab(current.desk, action.id);
    if (record || action.forget) closed = closed.filter(r => r.tab.id !== action.id);
    if (record) closed = [...closed, record].slice(-20);
  }
  const desk = sessionDesk(current.desk, action);
  if (closed.length && desk.tabs !== current.desk.tabs && desk.tabs.length >= current.desk.tabs.length) {
    const opened = new Set(desk.tabs.map(tab => tab.id));
    closed = closed.filter(record => !opened.has(record.tab.id));
  }
  return desk === current.desk && closed === current.closed ? current : { key: current.key, desk, closed };
}

export function useSessionDesk(key) {
  const [state, dispatch] = useReducer(reduceSessionDesk, key, load);
  // config와 로그인 정보를 받은 뒤 복원합니다. 앞 계정의 배치가 새 계정의 첫 화면이나 저장소에 들어가지 않게 합니다.
  if (state.key !== key) dispatch({ scopeChange: load(key) });
  useLayoutEffect(() => {
    if (state.key === key) writeDesk(key, state.desk);
  }, [key, state]);
  useLayoutEffect(() => {
    if (!key) return;
    // 다른 창에서 '이 Mac의 내 자료 삭제'를 실행하면 열린 창도 해당 배치를 비웁니다.
    const onStorage = event => {
      if (event.storageArea === window.localStorage && event.key === key && event.newValue === null) {
        dispatch({ key, action: { type: 'reset' } });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);
  const act = useCallback(action => dispatch({ key, action }), [key]);
  return [state.desk, act, state.closed.at(-1)];
}
