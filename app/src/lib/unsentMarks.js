// 보내지 못한 글이 있는 대화: Mac·폰의 대화 목록 줄과 스레드 줄이 빨간 느낌표로 알려요(ui/unsentMark.css).
// 글 자체는 보낼 줄(outbox.js)에 있고, 여기에는 어느 방·스레드에 몇 개가 남았는지만 둬요. 대화 안에서 ↻ | ✕ 가 보이는 줄만 세요(showsFailed):
// 연결되면 저절로 가는 글(queued), 보내는 중, 이미 갔는지 묻는 중인 글은 세지 않아요. 다시 보내거나 지우면 그 자리에서 사라져요.
import { useSyncExternalStore } from 'react';
import { showsFailed } from './outbox.js';

const NONE = Object.freeze({ n: 0, text: '', inThread: false, thread: 0, roots: Object.freeze({}) });
let marks = new Map();
const listeners = new Set();

/** 보낼 줄 → 방마다 { n: 남은 글 수, text: 가장 나중 글, inThread: 모두 답글인지, thread: 모두 답글이면 가장 나중 글의 스레드(줄을 누르면 여기를 열어요), roots: { 스레드 번호: 수 } } */
export function unsentMarks(items) {
  const out = new Map();
  for (const x of (items || []).filter(showsFailed).sort((a, b) => a.createdAt - b.createdAt)) {
    const cur = out.get(x.roomId) || { ...NONE, inThread: true };
    const inThread = cur.inThread && !!x.threadId;
    out.set(x.roomId, {
      n: cur.n + 1, text: x.text || '', inThread, thread: inThread ? x.threadId : 0,
      roots: x.threadId ? { ...cur.roots, [x.threadId]: (cur.roots[x.threadId] || 0) + 1 } : cur.roots,
    });
  }
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 보낼 줄이 바뀔 때마다 불러요. 달라진 방의 줄만 다시 그려요. */
export function publishUnsent(items) {
  const next = unsentMarks(items);
  for (const [id, v] of next) if (same(marks.get(id), v)) next.set(id, marks.get(id));
  if (next.size === marks.size && [...next].every(([id, v]) => marks.get(id) === v)) return;
  marks = next;
  for (const fn of [...listeners]) fn();
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const unsentIn = (roomId) => marks.get(roomId) || NONE;
export const useUnsent = (roomId) => useSyncExternalStore(subscribe, () => unsentIn(roomId), () => NONE);
/** 이 글의 스레드에 보내지 못한 답글 수. 수만 돌려줘, 다른 글의 줄은 다시 그리지 않아요. */
export const useUnsentReplies = (roomId, rootId) => useSyncExternalStore(subscribe, () => unsentIn(roomId).roots[rootId] || 0, () => 0);
/** 접은 묶음처럼 여러 방을 한 줄로 볼 때: 하나라도 있으면 true */
export const useAnyUnsent = (ids) => useSyncExternalStore(subscribe, () => ids.some((id) => marks.has(id)), () => false);
