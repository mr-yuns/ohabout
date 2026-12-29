// 그 채널의 작업 공간 대화가 지금 화면에 보이는지: 채널의 옆 칸(분할한 다른 칸 포함)과 에이전트 화면의 작업 칸이 스스로 적어요.
// 보고 있는 답을 알림 줄로 또 알리지 않으려고 App 의 "작업 공간에서 답했어요"(lib/aiRooms.js aiDoneToast)가 봐요.
import { useLayoutEffect } from 'react';

const shown = new Map(); // 채널 번호 → 보이는 칸 수
export const workspaceShown = (roomId) => shown.has(roomId);

export function useWorkspaceShown(roomId, visible) {
  useLayoutEffect(() => {
    if (!visible || !roomId) return undefined;
    shown.set(roomId, (shown.get(roomId) || 0) + 1);
    return () => { const n = shown.get(roomId) - 1; if (n > 0) shown.set(roomId, n); else shown.delete(roomId); };
  }, [roomId, visible]);
}
