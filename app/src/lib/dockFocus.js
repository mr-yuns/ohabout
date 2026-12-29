import { useEffect, useRef } from 'react';
import { answeredHere } from './promptDraft.js';
import { topModal } from './noticeOwner.js';

/**
 * 쓰던 답(said)을 입력칸의 적던 글 앞에 돌려놓은 뒤: 그 답 칸이 사라져 초점이 아무 데도 없으면 돌려놓은 글의 끝에 둬요(이어 치는 글자를 잃지 않게).
 * 초점이 다른 칸에 있거나 위에 창이 떠 있으면 그대로예요. 답 칸은 글을 받은 조금 뒤에 사라질 수 있어, 초점이 그대로인 동안 몇 프레임 기다려요.
 */
export function toInputIfLost(input, said, frames = 10) {
  const was = document.activeElement;
  if (was && was === input.current) return; // 적는 중이면 커서는 글을 그릴 때 함께 밀어요(AiChat.jsx caretTo)
  const look = (left) => requestAnimationFrame(() => {
    const el = input.current;
    const at = document.activeElement;
    if (!el) return;
    if (at && at !== document.body) { if (at === was && left > 0) look(left - 1); return; }
    const top = topModal();
    if (top && !top.contains(el)) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(said.length, said.length);
  });
  look(frames);
}

/**
 * 입력칸과 그 위 승인 칸 사이의 키보드 초점(MA5b-07).
 * - 입력칸에서 Tab: 승인 카드로 가요(카드의 단추는 그다음 Tab). 카드에서 Tab 으로 막 돌아왔으면 원래대로 다음 단추로 보내, 둘 사이에 갇히지 않아요.
 * - 이 화면에서 답했거나 ‹ › 로 넘겨 카드가 바뀌면: 초점이 승인 칸에 있었을 때만 다음 카드로, 없으면 입력칸으로. 글을 쓰거나 다른 곳을 보고 있으면 그대로 둬요.
 * - 다른 기기가 먼저 답해서 사라지면 다음 카드로 옮기지 않아요(쓰던 글이 있었으면 그 글과 함께 입력칸으로, toInputIfLost): 질문에 답을 쓰던 손의 ⌘↵ 가 읽지 않은 다음 요청을 승인하지 않게.
 * 초점은 단추가 아니라 카드에 둬요: 이어 누른 Enter 가 다음 요청에 답하지 않게.
 * id: 지금 보이는 요청(없으면 null) · waiting: 아직 기다리는 요청들 · scope: 보고 있는 대화. 대화를 바꿔 카드가 달라진 것은 답한 것이 아니라 옮기지 않아요.
 */
export function useDockFocus({ dockRef, input, id, waiting = [], scope }) {
  const inside = useRef(false); // 마지막 초점이 승인 칸에 있었는지(카드가 사라지면 브라우저는 초점을 잃기만 하고 알려 주지 않아요)
  const back = useRef(false); // 승인 칸에서 막 입력칸으로 돌아왔는지
  const last = useRef({ id, scope });
  useEffect(() => {
    const within = (el) => !!dockRef.current?.contains(el);
    const onFocus = (e) => { const was = inside.current; inside.current = within(e.target); back.current = was && e.target === input.current; };
    const onDown = (e) => { inside.current = within(e.target); back.current = false; };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onDown, true);
    return () => { document.removeEventListener('focusin', onFocus); document.removeEventListener('pointerdown', onDown, true); };
  }, [dockRef, input]);
  const card = () => dockRef.current?.querySelector('[data-request-id]') || null;
  useEffect(() => {
    const was = last.current;
    last.current = { id, scope };
    if (was.scope !== scope) { inside.current = false; return; }
    if (was.id === null || was.id === id || !inside.current) return;
    if (!waiting.includes(was.id) && !answeredHere(was.id)) { inside.current = false; return; }
    const at = document.activeElement;
    if (at && at !== document.body && !dockRef.current?.contains(at)) return;
    const to = id === null ? null : card();
    inside.current = !!to;
    (to || input.current)?.focus({ preventScroll: true });
  }, [id, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  /** 입력칸의 키 처리에서 불러요. 승인 카드로 갔으면 true(그 키는 여기서 끝) */
  return (e) => {
    if (e.key !== 'Tab') { if (e.key !== 'Shift') back.current = false; return false; }
    if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || back.current) return false;
    const to = card();
    if (!to) return false;
    e.preventDefault();
    to.focus({ preventScroll: true });
    return true;
  };
}
