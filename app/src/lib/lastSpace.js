// 이 기기가 아는 마지막 워크스페이스 이름: 목록을 아직(또는 끊겨서) 받지 못한 동안 이름 자리를 비워 두지 않으려고 남겨요. Mac 위 막대와 폰 홈이 함께 써요.
// who 는 '<서버 주소>|<사용자 번호>'. 다른 계정의 이름은 보이지 않고, 로그아웃하면 지워요(Mac draftKey.js sessionKeys, 폰 MobileApp).
export const LAST_SPACE_NAME = 'lastSpaceName';

export const noteSpace = (who, { id, name, isDefault }) => JSON.stringify({ who, id, name, isDefault: !!isDefault });

/** 남겨 둔 글을 읽어요: { id, name, isDefault }. 다른 계정의 것이거나 잘못된 값이면 null. */
export function readSpaceNote(text, who) {
  try {
    const x = JSON.parse(text || 'null');
    return who && x?.who === who && typeof x.name === 'string' && x.name.trim() ? { id: x.id, name: x.name, isDefault: x.isDefault === true } : null;
  } catch { return null; }
}
