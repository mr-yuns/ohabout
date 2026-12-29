// 채널 둘러보기 목록(Mac 창·폰 화면이 함께 씀)

/** [참여]한 줄의 구성원 수를 나까지 센 수로. 참여한 답(out)에 구성원이 모두 있으면 그 수를 써요(그사이 다른 사람이 들어왔을 수 있음). */
export const withJoined = (result, roomId, out) => (result?.rooms ? {
  ...result,
  rooms: result.rooms.map((r) => (r.id === roomId ? { ...r, memberCount: Array.isArray(out?.members) && !out.membersLite ? out.members.length : r.memberCount + 1 } : r)),
} : result);
