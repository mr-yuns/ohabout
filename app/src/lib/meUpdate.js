/**
 * 켜 둔 동안 서버에서 다시 받은 내 정보(앱 관리자·회사 관리자 지정 등)를 화면의 내 정보에 합쳐요(Mac·폰).
 * 달라진 것이 없으면 같은 객체를 돌려주고(다시 이어질 때마다 화면을 새로 그리지 않게), 로그아웃했거나 계정이 바뀐 뒤 온 답은 버려요.
 */
export function mergeMe(user, next) {
  if (!user || !next || user.id !== next.id) return user;
  const changed = Object.keys(next).some((k) => JSON.stringify(user[k]) !== JSON.stringify(next[k]));
  return changed ? { ...user, ...next } : user;
}
