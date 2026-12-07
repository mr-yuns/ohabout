// 새로 정하는 비밀번호(가입·비밀번호 바꾸기·재설정 마무리)의 길이 규칙. 화면과 메인 프로세스가 같이 씁니다(순수 모듈).
// 방 서버는 비밀번호를 받지 않아(비밀번호로 계산한 로그인용 값만 감) 길이를 확인할 수 없습니다. 그래서 서버가 /api/health 의
// passwordMin 으로 알려 준 값(인터넷에 열린 공개 모드 서버는 10)을 앱이 씁니다. 기본값보다 짧게 알려 와도 기본값 아래로 내리지 않습니다.
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 200;
export function passwordMinOf(health) {
  const n = Number(health?.passwordMin);
  return Number.isInteger(n) ? Math.min(PASSWORD_MAX, Math.max(PASSWORD_MIN, n)) : PASSWORD_MIN;
}
