// 알림 목록과 막대 알림 단추의 수가 함께 쓰는 자료(같은 것을 세도록 한곳에서 받아요, lib/readAlerts.js freshCount).
// - 새 답글이 있는 스레드: 방 서버 GET /api/my-threads/unread(폰과 같은 API, lib/unreadThreads.js). 이 Mac 에서 숨긴 스레드(electron/threads.mjs)만 걸러요.
// - 새 답변이 있는 에이전트 작업과 마지막 차례가 끝나지 못한 작업: 이 Mac 의 기록(electron/soloStore.mjs).
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadUnreadThreads, threadsEvent, throttle } from './unreadThreads.js';
import { t } from '../../core/i18n/index.mjs';
import { failure } from './failure.js';

/**
 * 새 답글이 있는 스레드. active 일 때만 받고(로그인 뒤), 읽음·새 답글·지움 사건(내가 볼 수 있는 방, canSee)이 오면 1.5초에 한 번까지 다시 받아요.
 * key: 지금 계정(user id). 계정을 바꾸면 active 가 계속 true 여도 이전 계정의 목록을 비우고 새로 받아요(늦게 온 이전 계정 응답은 버림).
 * → { items: null(처음 읽는 중)|목록, error, retry, hide(item) }
 */
export function useThreads({ active = true, key = null, canSee = () => true, onToast } = {}) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const canSeeRef = useRef(canSee);
  canSeeRef.current = canSee;
  const toastRef = useRef(onToast);
  toastRef.current = onToast;

  // pull: 당겨서 새로고침(U-013)이 부를 때. 실패하면 보이던 목록은 그대로 두고 throw 해요(실패는 짧은 알림 줄).
  const load = useCallback(async ({ pull = false } = {}) => {
    const mine = ++seq.current;
    try {
      const hidden = await (window.room.threadHidden?.() || []);
      const list = await loadUnreadThreads((method, path) => window.room.api(method, path), { hidden });
      if (mine !== seq.current) return;
      setItems(list);
      setError('');
    } catch (e) {
      if (mine !== seq.current) return;
      if (pull) throw e;
      setItems((cur) => cur || []);
      setError(failure(e, 'alerts.sources.loadFailed'));
    }
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    setItems(null);
    setError('');
    load();
    const again = throttle(load, 1500);
    const offThreads = window.room.onThreads?.(() => again.run());
    const offEvents = window.room.onEvent?.((m) => { if (threadsEvent(m, (id) => canSeeRef.current(id))) again.run(); });
    return () => { seq.current += 1; again.cancel(); offThreads?.(); offEvents?.(); };
  }, [active, key, load]);

  async function hide(item) {
    try {
      await window.room.threadUnfollow(item.roomId, item.threadId);
      setItems((cur) => (cur || []).filter((x) => x.roomId !== item.roomId || x.threadId !== item.threadId));
    } catch (e) {
      toastRef.current?.(e.message || t('alerts.sources.hideFailed'), null, 'error');
    }
  }
  return { items, error, retry: () => load(), refresh: () => load({ pull: true }), hide };
}

// 새 답변이 있는 에이전트 작업(이 Mac 의 기록, failed 면 마지막 차례가 끝나지 못한 작업). 작업을 보면(탭으로 열어 화면에 보이면) 읽음이 되어 빠져요. 목록이 바뀌면(soloList 알림) 0.5초에 한 번까지 다시 읽어요.
// key: 지금 계정(user id). 바뀌면 이전 계정의 줄을 비우고 다시 읽어요.
// 당겨서 새로고침(U-013)은 reloadAgentUnread() 로 마운트된 목록을 다시 읽어요(실패하면 throw, 보이던 줄은 그대로).
const agentLoaders = new Set();
export const reloadAgentUnread = () => Promise.all([...agentLoaders].map((load) => load(true)));
export function useAgentUnread({ active = true, key = null, failed = false } = {}) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    setRows([]);
    if (!active) return undefined;
    let alive = true;
    const load = (pull = false) => ((failed ? window.room.soloFailedRows?.() : window.room.soloUnreadReplies?.()) || Promise.resolve([])).then((list) => { if (alive) setRows(Array.isArray(list) ? list : []); }, (e) => { if (pull) throw e; });
    load();
    agentLoaders.add(load);
    const again = throttle(load, 500);
    const off = window.room.onSoloList?.(() => again.run());
    return () => { alive = false; agentLoaders.delete(load); again.cancel(); off?.(); };
  }, [active, key, failed]);
  return rows;
}
