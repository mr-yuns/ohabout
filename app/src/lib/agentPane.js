// 보조 에이전트 상세 창의 열림(설계 agent-activity P4): 범위마다 하나. 대화 안 보조 에이전트 줄의 [자세히], 상태 줄 목록의 보조 에이전트 줄,
// "‘X’ 끝남" 줄이 열고, 창을 그리는 쪽(Home 의 SoloView·채널 작업 공간의 AiChat)이 구독해요. lib/review.js 의 변경 사항 창과 같은 방식.
// ref: { taskId?(작업판 번호), toolUseId?(대화의 도구 호출 번호), thread?(Codex 자식 대화), partId?(대화 조각 번호), title? }
import { useEffect, useRef, useState } from 'react';
import { stepLabel } from '../../electron/ai/toolSteps.mjs';

const events = new EventTarget();
const openBy = new Map(); // 범위 키 → { ...ref, n }
let seq = 0;
const send = (key) => events.dispatchEvent(new CustomEvent('agent', { detail: { key } }));
const id = (v) => (typeof v === 'string' && /^[\w.:-]{1,120}$/.test(v) ? v : '');

export function openAgentPane(key, ref = {}) {
  if (key === undefined || key === null || key === '') return;
  const r = { taskId: id(ref.taskId), toolUseId: id(ref.toolUseId), thread: id(ref.thread), partId: String(ref.partId || '').slice(0, 160), title: String(ref.title || '').slice(0, 200) };
  if (!r.taskId && !r.toolUseId && !r.thread && !r.partId) return;
  openBy.set(key, { ...r, n: ++seq });
  send(key);
}
export function closeAgentPane(key) {
  if (!openBy.delete(key)) return;
  send(key);
}
export const agentPaneOpen = (key) => openBy.get(key) || null;

/** 상세 창의 [차례로 가기]: 그 범위의 대화가 그 보조 에이전트 줄로 내려가요(task: { id, toolUseId, taskId }). */
export function goAgentTurn(key, task) {
  if (key === undefined || key === null || key === '' || !task) return;
  events.dispatchEvent(new CustomEvent('turn', { detail: { key, task } }));
}
/** 그 범위의 [차례로 가기]를 받아요(대화 쪽). fn 은 늘 마지막 것을 불러요. */
export function useAgentTurn(key, fn) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const on = (e) => { if (e.detail.key === key) latest.current?.(e.detail.task); };
    events.addEventListener('turn', on);
    return () => events.removeEventListener('turn', on);
  }, [key]);
}

/** 대화 조각(보조 에이전트 줄) → 여는 값 */
export const agentRefOf = (p) => ({ partId: p?.id, toolUseId: p?.ref || p?.id, taskId: p?.task?.id, thread: p?.thread, title: p?.target || stepLabel(p || {}) }); // 폰 기록 줄은 번호가 p1… 라 원래 번호(ref)를 써요
/** 작업판 줄 → 여는 값 */
export const agentRefOfTask = (x) => ({ taskId: x?.id, toolUseId: x?.toolUseId, partId: x?.toolUseId, title: x?.title || '' });

/** 그 범위의 열림(닫혀 있으면 null)과 닫기 */
export function useAgentPane(key) {
  const [ref, setRef] = useState(() => agentPaneOpen(key));
  useEffect(() => {
    setRef(agentPaneOpen(key));
    const fn = (e) => { if (e.detail.key === key) setRef(agentPaneOpen(key)); };
    events.addEventListener('agent', fn);
    return () => events.removeEventListener('agent', fn);
  }, [key]);
  return [ref, () => closeAgentPane(key)];
}
