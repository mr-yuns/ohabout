// 대화 보기인데 열린 대화가 없을 때 오른쪽 빈 칸의 안내(U-018). 왼쪽 목록과 어긋나지 않게 목록 종류·비었는지로 정해요.
// - 알림 목록: 알림이 있으면 '알림을 선택하면 여기에 열려요', 없으면 '새 알림이 오면 여기서 열려요.'(고를 것이 없는데 고르라고 하지 않게)
// - 채널 목록이 비었으면 '아직 참여한 채널이 없어요' + [새 채널] 하나, 다이렉트 메시지 목록이 비었으면 '아직 다이렉트 메시지가 없어요' + [새 다이렉트 메시지] 하나
// - 목록이 있으면 '열어 둔 것이 없어요 · 왼쪽 목록에서 …' + 그 목록에 맞는 단추 하나
// 목록을 아직 받지 못했으면(roomsLoad 가 ready 가 아님) 비었다고 하지 않아요.
// 시험: test/macShellUnify.test.mjs

/** @returns {{ kind: 'alerts'|'alertsEmpty'|'noChannels'|'noDms'|'pick', action: 'new'|'dm'|null }} */
export function emptyPane({ list = 'channel', rooms = [], roomsLoad = 'ready', alertsN = 0 } = {}) {
  if (list === 'alerts') return { kind: alertsN > 0 ? 'alerts' : 'alertsEmpty', action: null };
  const dm = list === 'dm';
  const action = dm ? 'dm' : 'new';
  const shown = rooms.filter((r) => r && !r.archived && (dm ? !!r.dm : !r.dm));
  if (roomsLoad === 'ready' && !shown.length) return { kind: dm ? 'noDms' : 'noChannels', action };
  return { kind: 'pick', action };
}
