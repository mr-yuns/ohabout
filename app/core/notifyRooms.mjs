// 설정 › 알림 › 채널별 알림 예외: 알림을 끈 대화(room.muted)를 한곳에 모으고, 더할 수 있는 대화를 고릅니다.
// 알림을 끈 대화도 멘션·질문·내 글의 댓글·키워드는 알려요(electron/notifyRules.mjs). 그래서 화면에는 "멘션만"으로 보여요.
const live = (r) => !!r && r.joined !== false && !r.archived;

/** 알림 예외 목록: 알림을 끈 대화. 채널을 먼저, 이름 순 */
export function mutedRooms(rooms) {
  return (Array.isArray(rooms) ? rooms : []).filter((r) => live(r) && r.muted)
    .sort((a, b) => Number(!!a.dm) - Number(!!b.dm) || String(a.title || '').localeCompare(String(b.title || ''), 'ko'));
}

/** 예외로 더할 수 있는 대화: 아직 알림을 끄지 않은 채널(다이렉트 메시지는 사이드바 메뉴에서) */
export function muteCandidates(rooms) {
  return (Array.isArray(rooms) ? rooms : []).filter((r) => live(r) && !r.muted && !r.dm)
    .sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'ko'));
}
