// 답을 받지 못한 질문: 줄이 아니라 입력칸에 남아 있어요. 서버에 이미 갔는지 보낼 때의 번호로 물어, 갔으면 입력칸을 비우고 아니면 그대로 둡니다.
// 두 번 묻는 규칙은 보낼 줄·폰과 같아요(lib/outbox.js toAsk·noAnswer). 저절로 다시 보내지는 않습니다.
import { useEffect, useRef, useState } from 'react';
import { uncertainPost } from '../../electron/postReceipt.mjs';
import { ASK_AGAIN_MS, noAnswer, toAsk } from './outbox.js';

/**
 * 보내지 못한 질문을 물을 것으로. 서버가 분명히 거절했으면 null(보내는 사이 계정을 바꿨으면 답을 버렸을 뿐이라 물음).
 * was: 보낸 때의 { ask: 받는 사람·판정·인용(heldAskKey), opts: 선택지, files: 첨부 번호 }, text·rest: 입력칸에 돌려놓은 글과 그 가운데 보내는 사이 새로 친 글
 */
export const askLater = (error, cid, was, text, rest) => (uncertainPost(error) || error.code === 'session_changed' ? { cid, state: 'failed', back: true, ...was, text, rest } : null);

/** 앱을 껐다 켜거나 계정을 바꿨다 돌아왔을 때: 적어 둔 번호(saved)가 지금 초안의 것이면 물을 것으로. 질문 설정은 남지 않아 글과 첨부만 견줘요. */
export function askSaved(saved, draft) {
  let q = null;
  try { q = JSON.parse(saved || 'null'); } catch {}
  return q?.cid && draft && String(q.text).trim() === draft.trim() ? { cid: q.cid, state: 'failed', back: true, text: draft, rest: String(q.rest || ''), files: Array.isArray(q.files) ? q.files : [], ask: '', opts: '', saved: true } : null;
}

/** 지금 입력칸(now: { text, ask, opts, files })이 물은 질문 그대로인지. 고쳤으면 새 글이라 지우지 않아요. */
export const sameQuestion = (q, now) => q.text === now.text && q.ask === now.ask && q.opts === now.opts
  && (q.saved ? now.files.every((id) => q.files.includes(id)) : q.files.join() === now.files.join());

/**
 * @param {{ connected: boolean, sent: (cid: string) => Promise<boolean|null>, onSent: (q: object) => void, onChange: (q: object|null) => void }} o
 *   sent: 번호로 물음(true 갔음 · false 없음 · null 모름), onChange: 물을 것이 바뀜(기억·디스크에 적기)
 * @returns {[{ current: object|null }, (q: object|null, quiet?: boolean) => void]} [지금 물을 것, 바꾸기(quiet: 적어 둔 것을 되살림)]
 */
export function useAskedQuestion({ connected, sent, onSent, onChange }) {
  const [q, setQ] = useState(null);
  const now = useRef(null); // 다시 그리기 전에도 지금 값을 봄
  const tired = useRef(null); // 두 번 물어도 알 수 없던 것: 다음 연결 때 다시
  const calls = useRef(null);
  calls.current = { sent, onSent, onChange };
  const put = (next, quiet = false) => {
    if (now.current === next) return;
    now.current = next;
    setQ(next);
    if (!quiet) calls.current.onChange(next);
  };
  useEffect(() => {
    if (!connected) tired.current = null;
    if (!connected || !q || tired.current === q) return undefined;
    let live = true;
    const timer = setTimeout(async () => {
      if (now.current !== q) return;
      const yes = await calls.current.sent(q.cid);
      if (!live || now.current !== q) return; // 그사이 끊겼거나, 다시 보냈거나, 다른 대화로 옮김
      if (yes) { put(null); calls.current.onSent(q); return; }
      const [next] = noAnswer([q], q.cid, yes === false);
      if (next.back && !next.asked) tired.current = next;
      put(next.back ? next : null);
    }, toAsk(q) ? 0 : q.asked + ASK_AGAIN_MS + 50 - Date.now());
    return () => { live = false; clearTimeout(timer); };
  }, [q, connected]);
  return [now, put];
}
