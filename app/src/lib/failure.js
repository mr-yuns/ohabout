// 실패 글을 상태에 둘 때 쓰는 도우미: 서버·시스템이 준 글(message)이 있으면 그대로, 없으면 번역 열쇠를 두고 그릴 때 번역해요.
// 그래서 실패한 뒤에 언어를 바꿔도 글이 따라가요(상태에는 번역된 글을 넣지 않아요).
export const failure = (error, key, params) => ({ message: error?.message || '', code: error?.code || '', status: error?.status || 0, key, params });
export const failureText = (t, value) => (!value ? '' : typeof value === 'string' ? value : value.message || t(value.key, value.params));

// 연결이나 서버 사정이라 그냥 다시 해 보면 되는 실패(까닭을 적어도 사용자가 할 일이 없음)
const JUST_RETRY = new Set(['server_busy', 'server_error', 'timeout', 'not_room_server', 'too_fast', 'upload_failed', 'download_failed']);
/** 불러오지 못한 자리(LoadFail)에 덧붙일 까닭 한 줄: 사용자가 할 수 있는 일이 있을 때만. 서버에 닿지 않으면 "인터넷 연결을 확인해 주세요", 그 밖의 서버 사정은 ''(내 Mac 이 꺼진 까닭은 폰 parts.jsx ErrorState 가 먼저 봐요).
 *  화면이 정해 둔 글(문자열)은 그대로. */
export function failWhy(t, error) {
  if (typeof error === 'string') return error;
  const code = typeof error?.code === 'string' ? error.code : ''; // 브라우저 오류(DOMException)의 숫자 code 는 까닭으로 쓰지 않아요
  if (code === 'offline') return t('common.checkNet');
  return !code || JUST_RETRY.has(code) || error?.status >= 500 ? '' : failureText(t, error);
}

/** 이 Mac 의 읽기 실패를 FailRow·LoadFail 에 줄 모양으로: 메인이 쓴 까닭(local: 보내기 전 작업, 폴더 없음 등)이면 그 글만 보이고 단추를 두지 않아요(다시 해도 같음).
 *  그 밖(시간 초과 등)은 시스템 글을 버려 "불러오지 못했어요"와 다시 하기로 보여요. */
export const macFail = (e) => (e?.local === true && e.message ? { message: e.message, code: e.code || 'error', denied: true } : { message: '', code: '' });

// 서버가 '볼 수 없다·없다'고 답한 것(로그인 끝남·권한 없음·나감·지워짐)과 열 수 없는 파일(unreadable). 다시 읽어도 같아요.
const SETTLED = new Set([401, 403, 404, 410]);
const SETTLED_CODE = new Set(['unauthorized', 'forbidden', 'not_member', 'no_room', 'no_message', 'unreadable']);
/** 다시 해도 같은 실패인지. 그러면 실패한 자리(LoadFail·FailRow)는 까닭만 적고, 단추도 스스로 다시 읽기도 "연결되면 보여 드려요"도 두지 않아요.
 *  denied: 화면이 이미 볼 수 없다고 판단한 것. 앞단(프록시)이 준 404 처럼 방 서버의 답이 아닌 것은 잠깐일 수 있어 넣지 않아요. */
export const settled = (error) => !!error && typeof error === 'object'
  && (error.denied === true || SETTLED_CODE.has(error.code) || (SETTLED.has(error.status) && typeof error.code === 'string' && !!error.code && !JUST_RETRY.has(error.code)));
