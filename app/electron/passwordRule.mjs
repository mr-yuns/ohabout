// 새로 정하는 비밀번호(가입·비밀번호 바꾸기·재설정 마무리)의 길이 규칙. 화면과 메인 프로세스가 같이 씁니다(순수 모듈).
// 방 서버는 비밀번호를 받지 않아(비밀번호로 계산한 로그인용 값만 감) 길이를 확인할 수 없습니다. 그래서 서버가 /api/health 의
// passwordMin 으로 알려 준 값(인터넷에 열린 공개 모드 서버는 10)을 앱이 씁니다. 기본값보다 짧게 알려 와도 기본값 아래로 내리지 않습니다.
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 200;
export function passwordMinOf(health) {
  const n = Number(health?.passwordMin);
  return Number.isInteger(n) ? Math.min(PASSWORD_MAX, Math.max(PASSWORD_MIN, n)) : PASSWORD_MIN;
}
/** 새로 정하는 비밀번호를 쓸 수 없는 까닭(사전 열쇠와 값). 쓸 수 있으면 null. 보내기 전에 화면이 먼저 봐요. e2ee.mjs 의 checkPassword 와 같은 규칙입니다(app/test/fieldHelp.test.mjs 가 확인) */
export function passwordProblem(password, email = '', min = PASSWORD_MIN) {
  const text = String(password ?? ''), least = passwordMinOf({ passwordMin: min });
  if (text.length < least) return { key: 'core.password.tooShort', params: { n: least } };
  if (text.length > PASSWORD_MAX) return { key: 'core.password.tooLong', params: { n: PASSWORD_MAX } };
  const mail = String(email || '').trim().toLowerCase();
  return mail && [mail, mail.split('@')[0]].includes(text.toLowerCase()) ? { key: 'core.password.sameAsEmail' } : null;
}
