import { useEffect, useState } from 'react';

// 흐름 판(FlowPanel.jsx)에서 쓰던 검토본(내 AI가 제안한 할 일·결과): 이 창에서만 유지하고, 방·계정 자료를 비우면 함께 지웁니다.
// 흐름 판은 필요할 때 따로 받으므로, 앱(App.jsx)이 지우는 함수는 이 작은 파일에 둬요.
export const planDrafts = new Map();
export const resultDrafts = new Map();
// 협의: 보낼 초안에서 고친 글·받는 사람·기한, 받은 협의에서 고른 답과 한 줄(FlowReview·Message 의 ConsultCard.jsx)
export const consultDrafts = new Map();
export const consultAnswers = new Map();
// 한 칸짜리 쓰던 글(할 일 수정·넘길 내용, 받은 일·답 카드, 방향 줄 고치기·반대 이유): 카드를 접거나 옆 칸을 닫아도 남아요(useKept)
export const keptTexts = new Map();
export function clearPlanDrafts(roomId) {
  for (const drafts of [planDrafts, resultDrafts, consultDrafts, consultAnswers, keptTexts]) {
    for (const [id, draft] of drafts) if (roomId == null || draft.roomId === roomId) drafts.delete(id);
  }
}

/** useState 와 같지만 화면이 사라져도 값이 남아요(이 창에서만). null 로 바꾸거나 forgetKept 하면 지워요. → [값, 바꾸기] */
export function useKept(id, roomId, init = null) {
  const [value, setValue] = useState(() => keptTexts.get(id)?.value ?? init);
  useEffect(() => { if (value == null) keptTexts.delete(id); else keptTexts.set(id, { roomId, value }); }, [id, roomId, value]);
  return [value, setValue];
}
/** 보냈거나 버리기로 한 글을 지워요(카드가 곧 사라질 때). */
export const forgetKept = (id) => keptTexts.delete(id);
