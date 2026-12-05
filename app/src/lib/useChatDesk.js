import { useCallback, useLayoutEffect, useReducer } from 'react';
import { captureClosedChat, chatDesk, chatRooms, restoreClosedChat } from './chatDesk.js';
import { readChatDesk, writeChatDesk } from './chatDeskStorage.js';

const load = key => ({ key, desk: readChatDesk(key), closed: [] });

// 닫은 탭은 직접 닫은 것(remember)만 다시 열 목록에 둡니다. 다시 열리면(어디서든) 목록에서 뺍니다.
export function reduceChatDesk(current, update) {
  if (update.scopeChange) return update.scopeChange;
  if (current.key !== update.key) return current;
  const { action } = update;
  if (action.type === 'restoreClosed') {
    const record = current.closed.at(-1);
    if (!record) return current;
    return { ...current, desk: restoreClosedChat(current.desk, record), closed: current.closed.slice(0, -1) };
  }
  let closed = current.closed;
  if (action.type === 'reset') closed = [];
  if (action.type === 'close' && action.remember) {
    const record = captureClosedChat(current.desk, action.room);
    if (record) closed = [...closed.filter(r => r.room !== action.room), record].slice(-20);
  }
  const desk = chatDesk(current.desk, action);
  if (closed.length && desk !== current.desk) {
    const open = new Set(chatRooms(desk));
    if (closed.some(r => open.has(r.room))) closed = closed.filter(r => !open.has(r.room));
  }
  if (action.type === 'prune' && closed.some(r => !action.keep(r.room))) closed = closed.filter(r => action.keep(r.room));
  return desk === current.desk && closed === current.closed ? current : { key: current.key, desk, closed };
}

export function useChatDesk(key) {
  const [state, dispatch] = useReducer(reduceChatDesk, key, load);
  // 서버·계정을 안 뒤에 그 계정의 배치를 읽습니다. 앞 계정의 배치가 새 계정에 들어가지 않게 합니다.
  if (state.key !== key) dispatch({ scopeChange: load(key) });
  useLayoutEffect(() => {
    if (state.key === key) writeChatDesk(key, state.desk);
  }, [key, state]);
  useLayoutEffect(() => {
    if (!key) return undefined;
    // 다른 창에서 '이 Mac의 내 자료 삭제'를 하면 열린 창도 배치를 비웁니다.
    const onStorage = event => {
      if (event.storageArea === window.localStorage && event.key === key && event.newValue === null) dispatch({ key, action: { type: 'reset' } });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);
  const act = useCallback(action => dispatch({ key, action }), [key]);
  return [state.desk, act, state.closed.length > 0];
}
