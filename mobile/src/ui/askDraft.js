import { useMemo, useRef, useSyncExternalStore } from 'react';
import { askOf } from './aiState.js';

// 질문에 쓰던 답(고른 보기·직접 쓴 글·보던 차례). 화면을 나갔다 와도 남고, 대화·승인 시트·승인 목록의 같은 질문은 한 값을 함께 써요.
// 비밀번호를 묻는 질문일 수 있어 메모리에만 둬요(이 폰에 적지 않아요). 끝난 질문은 ApprovalQueue(aiFeed.js)가, 로그아웃·계정 바꿈은 MobileApp 이 지워요.
const drafts = new Map(); // "Mac:요청 번호" → { same, picked, typed, step }
const macs = new WeakMap(); // 요청 → 보낸 Mac(번호는 Mac 마다 따로 매겨요)
const over = new WeakSet(); // 끝난 요청: 닫히는 카드에서 늦게 온 값을 다시 적지 않아요
const subs = new Set();
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

const keyOf = (a) => (macs.has(a) ? `${macs.get(a)}:${a.id}` : a);
// Mac 앱을 다시 켜면 번호가 1부터 다시 쓰여요: 보낸 Mac 과 내용까지 같은 질문에만 되살려요
const sameOf = (a) => JSON.stringify([macs.get(a), a.createdAt, a.scope, a.ai, a.questions]);

/** 이 요청을 보낸 Mac 을 적어 둬요(카드가 그려지기 전에) */
export function askFrom(a, mac) { macs.set(a, mac || ''); return a; }

/** → [{ picked, typed, step }, 바꾸기(지금 값 → 바뀐 칸)] */
export function useAskDraft(shown) {
  const a = askOf(shown);
  const [key, same] = useMemo(() => [keyOf(a), sameOf(a)], [a]);
  const read = () => { const d = drafts.get(key); return d?.same === same ? d : null; };
  const now = useSyncExternalStore(subscribe, read, read);
  const last = useRef(null); // 답을 보내 지운 뒤에도, 닫히는 동안은 보낸 모습 그대로
  if (now) last.current = now;
  else if (last.current?.same !== same) last.current = { same, picked: {}, typed: {}, step: 0 };
  const put = (change) => {
    if (over.has(a)) return;
    const cur = read() || last.current;
    drafts.set(key, { ...cur, ...change(cur) });
    for (const fn of subs) fn();
  };
  return [last.current, put];
}

/** 끝난 질문(답함·멈춤·만료·다른 기기에서 답함) */
export function forgetAsk(mac, id, a = null) { drafts.delete(`${mac || ''}:${id}`); if (a) over.add(a); }
/** 그 Mac 에서 받은 목록에 없는 것은 못 보는 사이 끝난 질문이에요 */
export function keepAsks(mac, list) {
  const live = new Map(list.map((a) => [`${mac}:${a.id}`, sameOf(a)]));
  for (const [key, d] of drafts) if (typeof key === 'string' && key.startsWith(`${mac}:`) && live.get(key) !== d.same) drafts.delete(key);
}
export function forgetAllAsks() { drafts.clear(); }
