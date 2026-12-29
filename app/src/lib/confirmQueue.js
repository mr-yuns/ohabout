// 메인 프로세스가 보낸 확인 질문을 한 번에 하나씩 보여 주기 위한 순수 함수(시험: test/confirmGate.test.mjs).
// 질문은 { id, message, checkbox?, dismissable? } 모양이고, 같은 번호는 한 번만 줄 세웁니다.

export function addConfirm(queue, req) {
  if (!req || typeof req.id !== 'string' || !req.id) return queue;
  const old = queue.find((r) => r.id === req.id);
  // 고를 것이 줄었으면(메시지 보기 요청, 메인의 confirmGate.update) 그 줄만 바꿔요
  if (old && req.person) return queue.map((r) => (r.id === req.id ? { ...r, person: req.person, force: r.force || req.force === true } : r));
  if (old) return req.force && !old.force ? queue.map((r) => (r.id === req.id ? { ...r, force: true } : r)) : queue;
  return [...queue, { id: req.id, message: String(req.message || ''), checkbox: req.checkbox ? String(req.checkbox) : '', dismissable: req.dismissable === true, force: req.force === true, ...(Array.isArray(req.person?.places) ? { person: req.person } : {}), ...(typeof req.approve === 'string' && req.approve ? { approve: req.approve.slice(0, 40), danger: req.danger === true } : {}), ...(typeof req.reject === 'string' && req.reject ? { reject: req.reject.slice(0, 40) } : {}), ...(req.later === true ? { later: true } : {}), ...(req.keys === true ? { keys: true } : {}) }];
}

/** 지금 띄울 질문: 닫을 수 있는 물음(작업 흐름의 넘기기·참여 물음)은 다른 대화상자가 열려 있는 동안 미루고, 꼭 답해야 하는 확인은 바로 띄웁니다. */
export const nextConfirm = (queue, dialogOpen) => (queue || []).find((r) => !((r.dismissable || r.later) && dialogOpen && !r.force)) || null;

export const dropConfirm = (queue, id) => (queue.some((r) => r.id === id) ? queue.filter((r) => r.id !== id) : queue);

/** 단추·Esc 가 메인 프로세스에 보낼 답. Esc·바깥 누르기는 "닫기"가 필요한 질문이면 dismissed, 아니면 취소입니다. */
export function confirmReply(req, action, checked = false, picked = []) {
  if (action === 'approve' && req.person) return { id: req.id, ok: true, checked: false, picked };
  if (action === 'approve') return { id: req.id, ok: true, checked: !!req.checkbox && checked === true };
  if (action === 'close' && req.dismissable) return { id: req.id, ok: false, checked: false, dismissed: true };
  return { id: req.id, ok: false, checked: false };
}

/** 내 AI 의 도구 실행 권한 확인: "같은 요청 계속 허용" 체크박스가 켜져 있으면 이 방에서 계속, 아니면 한 번만 허용합니다. */
export const approvalAnswer = (remember) => (remember ? 'room' : 'once');
