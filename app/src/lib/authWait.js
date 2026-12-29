import { t as tNow } from '../../core/i18n/index.mjs';
// 가입 승인 대기 중 5초마다 하는 다시 로그인 확인. 로그인 화면에서 정한 "로그인 유지" 를 그대로 이어 줍니다.
// 돌려주는 값: { user }(들어감) · { wait: true }(아직 대기·잠깐 끊김) · { error }(로그인 화면으로 돌아가 보일 오류)
export async function checkWaiting(room, creds, keep) {
  try {
    return { user: await room.login(creds.email, creds.password, keep) };
  } catch (err) {
    if (['pending', 'offline', 'server_busy'].includes(err.code)) return { wait: true };
    return { error: { message: err.code === 'disabled' ? tNow('misc.auth.disabled') : err.message, code: err.code } };
  }
}
