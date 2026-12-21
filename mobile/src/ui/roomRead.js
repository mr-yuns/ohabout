// 이 폰이 방·스레드를 읽음으로 보냈다는 기억과 그 알림(Mac App.jsx 의 readSent 와 같은 쓰임).
// 서버가 내 읽음을 모든 내 기기에 되돌려 보내는데(type 'read'), 내가 방금 보낸 것이면 목록을 다시 받지 않고 그 자리에서 고쳐요.
import { rollbackSent } from '@app/lib/readSent.js';

const sent = new Map(); // 방 번호, 스레드는 't<번호>' → 보낸 마지막 글 번호
const done = new Set();
let threadView = null; // 지금 보고 있는 스레드 화면이 알려 주는 함수: () => ({ roomId, threadId, atEnd })

export const readKey = (roomId, threadId) => (threadId ? `t${threadId}` : Number(roomId));
export const readSentOf = (key) => sent.get(key) || 0;
export const clearReadSent = () => sent.clear();
/** 읽음 요청을 보내기 전에 기억해 두고, 실패하면 이전 값으로 되돌려요. */
export function sendRead(key, lastId, post, onDone) {
  const previous = sent.get(key);
  sent.set(key, lastId);
  return post().then(onDone, () => { rollbackSent(sent, key, lastId, previous); });
}
/** 읽음이 서버에 닿았을 때(방 본문이면 complete: 맨 아래까지 받은 상태) 목록 쪽에 알려요. */
export const readDone = (roomId, threadId, complete) => { for (const fn of done) fn(roomId, threadId, complete); };
export const onReadDone = (fn) => { done.add(fn); return () => done.delete(fn); };
/** 스레드 화면이 자기가 지금 맨 아래를 보는 중인지 알려 주는 함수를 등록해요(돌려받은 함수로 해제). */
export const setThreadView = (fn) => { threadView = fn; return () => { if (threadView === fn) threadView = null; }; };
export const threadViewNow = () => (threadView ? threadView() : null);
