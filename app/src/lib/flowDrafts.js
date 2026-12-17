// 흐름 판(FlowPanel.jsx)에서 쓰던 검토본(내 AI가 제안한 할 일·결과): 이 창에서만 유지하고, 방·계정 자료를 비우면 함께 지웁니다.
// 흐름 판은 필요할 때 따로 받으므로, 앱(App.jsx)이 지우는 함수는 이 작은 파일에 둬요.
export const planDrafts = new Map();
export const resultDrafts = new Map();
export function clearPlanDrafts(roomId) {
  for (const drafts of [planDrafts, resultDrafts]) {
    for (const [id, draft] of drafts) if (roomId == null || draft.roomId === roomId) drafts.delete(id);
  }
}
