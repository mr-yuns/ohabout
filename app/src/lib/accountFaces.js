// 이 기기에 로그인해 둔 계정의 사진(로그인 화면·계정 바꾸기 목록). 그 계정으로 쓰는 동안 받아 둔 사진을 로그인 화면에서도 같은 얼굴로 보여 줘요.
// 로그인하지 않은 계정의 사진은 서버에서 받을 수 없어, 앱을 켜 둔 동안 메모리에만 두고 파일로 쓰지 않아요. 앱을 다시 켜면 이름 글자로 돌아가요.
const faces = new Map(); // `${서버 주소}#${사람 번호}` → data URL
const keyOf = (a) => `${a?.serverUrl || ''}#${a?.userId}`;

/** 그 계정에서 나오기 직전에 부릅니다. 사진이 없으면(지웠으면) 남긴 것도 버려요. */
export function keepFace(account, src) {
  if (typeof src === 'string' && src.startsWith('data:image/')) faces.set(keyOf(account), src);
  else faces.delete(keyOf(account));
}
export const faceOf = (account) => faces.get(keyOf(account)) || '';
/** 목록에 없는(로그아웃했거나 뺀) 계정의 사진은 버립니다. */
export function onlyFaces(accounts) {
  const stay = new Set(accounts.map(keyOf));
  for (const key of faces.keys()) if (!stay.has(key)) faces.delete(key);
}
