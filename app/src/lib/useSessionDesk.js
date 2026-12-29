import { useCallback, useEffect, useLayoutEffect, useReducer } from 'react';
import { sessionDesk } from './sessionDesk.js';
import { bringBackTabs, captureClosedTab, putAwayTabs, restoreClosedTab } from './closedSessionTabs.js';
import { readDesk, writeDesk } from './sessionDeskStorage.js';

const load = key => ({ key, desk: readDesk(key), closed: [], put: [] }); // closed: 닫은 탭(⌘⇧T), put: 보관하며 닫은 탭 묶음([되돌리기])
const PUT_MAX = 20;
const forgetPut = (put, ids) => put.map(p => ({ ...p, records: p.records.filter(r => !ids.includes(r.tab.id)) })).filter(p => p.records.length); // 그 작업들의 자리만 잊어요

export function reduceSessionDesk(current, update) {
  if (update.scopeChange) return update.scopeChange;
  if (current.key !== update.key) return current;
  const { action } = update;
  if (action.type === 'restoreClosed') {
    if (!current.closed.includes(action.record)) return current; // 건너뛴 것(보관 중·읽지 못함)은 남겨, 해제하면 다시 열려요
    return { ...current, desk: restoreClosedTab(current.desk, action.record), closed: current.closed.filter(r => r !== action.record) };
  }
  if (action.type === 'putAway') {
    // ⌘⇧T 로는 사람이 닫은 탭과 같아요: 보관한 동안에는 건너뛰고(TerminalWorkspace), 해제한 뒤에는 다시 열려요
    let next = current;
    for (const id of action.ids) next = reduceSessionDesk(next, { key: current.key, action: { type: 'close', id, remember: true } });
    const { put } = putAwayTabs(current.desk, action.ids);
    return { ...next, put: [...forgetPut(current.put, action.ids), ...(put ? [put] : [])].slice(-PUT_MAX) };
  }
  if (action.type === 'bringBack') {
    const desk = action.undo ? current.put.reduceRight((d, p) => bringBackTabs(d, p, action.ids), current.desk) : current.desk;
    const opened = new Set(desk.tabs.map(tab => tab.id));
    return { ...current, desk, closed: current.closed.filter(r => !opened.has(r.tab.id)), put: forgetPut(current.put, action.ids) };
  }
  let closed = current.closed;
  let put = current.put;
  if (action.type === 'reset') closed = put = [];
  if (action.type === 'close') {
    const record = action.remember && captureClosedTab(current.desk, action.id);
    if (record || action.forget) closed = closed.filter(r => r.tab.id !== action.id);
    if (record) closed = [...closed, record].slice(-20);
    if (action.gone) put = forgetPut(put, [action.id]); // 삭제한 작업은 돌아오지 않아요
  }
  const desk = sessionDesk(current.desk, action);
  if (closed.length && desk.tabs !== current.desk.tabs && desk.tabs.length >= current.desk.tabs.length) {
    const opened = new Set(desk.tabs.map(tab => tab.id));
    closed = closed.filter(record => !opened.has(record.tab.id));
  }
  return desk === current.desk && closed === current.closed && put === current.put ? current : { key: current.key, desk, closed, put };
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
  return [state.desk, act, state.closed];
}

/**
 * 보관하거나 지운 작업의 탭을 닫고(보던 탭이면 옆 탭으로), 보관을 [되돌리기]하면 닫힌 탭을 제자리에 다시 열어요. 홈·폰 어디서 해도 메인이 끝 알림에 담아 줘요.
 * 쓰던 글은 탭이 아니라 작업마다 따로 있어(draftKeyOf) 다시 열면 그대로예요. 목록에서 보관을 해제한 것(undo 아님)은 탭을 열지 않아요.
 */
export function useManagedTabs(dispatch) {
  useEffect(() => window.room.onSoloManage?.((p) => {
    if (!p?.end) return;
    if (Array.isArray(p.closed) && p.gone) for (const id of p.closed) dispatch({ type: 'close', id, forget: true, gone: true });
    else if (Array.isArray(p.closed)) dispatch({ type: 'putAway', ids: p.closed });
    if (Array.isArray(p.back)) dispatch({ type: 'bringBack', ids: p.back, undo: p.undo === true });
  }), [dispatch]);
}
