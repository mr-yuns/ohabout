// 봇 기본 플랫폼 고르기 목록(Mac 설정 › 봇, 폰 설정 › 봇이 함께 써요): 연결한 플랫폼만 보이고,
// 지금 고른 플랫폼은 연결이 끊겼어도 남겨 둬요(고른 값이 조용히 사라지지 않게).
/**
 * @param {string[]} ids  고를 수 있는 플랫폼 id 들(표시 순서)
 * @param {(id: string) => boolean} isConnected  그 플랫폼이 이 Mac 에 연결돼 있는지
 * @param {string} current  지금 고른 플랫폼('' · 'none' · id)
 * @returns {string[]}
 */
export const pickablePlatformIds = (ids, isConnected, current) => ids.filter((id) => isConnected(id) || id === current);

/** 폰: Mac 정보(remote.info().ais)로 연결 여부를 가려요.  */
export const connectedInInfo = (ais) => (id) => (Array.isArray(ais) ? ais : []).some((a) => a?.id === id && a.connected === true);

/** 폰 봇 플랫폼 시트에 보일 목록: Mac 정보를 받는 중(null)·Mac 꺼짐('off')이면 고른 것만, 받았으면 연결한 것 + 고른 것. */
export const sheetPlatformIds = (ids, macAis, current) => pickablePlatformIds(ids, macAis === 'off' || macAis === null ? (id) => id === current : connectedInInfo(macAis), current);

/** 지금 고른 플랫폼이 실제 플랫폼인데 이 Mac 에 연결돼 있지 않은지(둘 다 이 경우 '연결 끊김'으로 보여 줘요). 연결 여부를 아직 모르면(isConnected 가 null) 아니라고 봐요. */
export const platformDisconnected = (current, isConnected) => !!isConnected && !!current && current !== 'none' && !isConnected(current);

/** Mac 설정: checkAi 결과로 연결 여부를 가려요. 아직 못 받았거나 읽기에 실패했으면(check.failed) null = 모름(끊김으로 보지 않아요). */
export const connectedInCheck = (check) => (!check || check.failed ? null : (id) => check[id]?.connected === true);
