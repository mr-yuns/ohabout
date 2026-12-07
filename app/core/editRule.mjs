// 메시지 수정 규칙: Mac·폰 앱과 서버가 같은 값을 씁니다(암호 계산·다른 모듈 없음).
// 이 파일의 사본이 server/src/editRule.mjs 에 있습니다(app/test/editRule.test.mjs 가 같은지 봅니다). 고치면 함께 맞춥니다.
//  - AI 가 쓴 메시지("○○님의 AI", authorIsAi)는 사람이 본문을 수정할 수 없습니다. 삭제는 그대로 됩니다.
//  - 본문 수정은 보낸 뒤 5분까지만입니다. 서버가 서버 시각과 created_at 으로 판단하고, 앱의 판단은 메뉴를 감추는 표시용입니다.

/** 보낸 뒤 본문을 수정할 수 있는 시간(밀리초) */
export const EDIT_WINDOW_MS = 5 * 60 * 1000;

/** 5분이 지난 메시지를 수정하려 할 때의 안내(서버 거절 문구, 앱 안내에도 씀) */
export const EDIT_WINDOW_TEXT = '보낸 지 5분이 지난 메시지는 수정할 수 없어요.'; // hangul-ok: 시험·옛 호출자용 한국어 문구(화면·서버 응답은 errors.edit_window_passed 로 그림)

/** AI 가 쓴 메시지를 수정하려 할 때의 안내 */
export const AI_EDIT_TEXT = '봇이 작성한 메시지는 수정할 수 없어요. 삭제는 할 수 있어요.'; // hangul-ok: 시험·옛 호출자용 한국어 문구(화면에는 쓰지 않음)

/** 보낸 시각(createdAt, ISO 문자열)에서 now(밀리초)까지 아직 수정할 수 있는 시간 안인지 */
export function editWindowOpen(createdAt, now = Date.now()) {
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && now - at < EDIT_WINDOW_MS;
}

/** 수정할 수 있는 남은 시간(밀리초, 지났으면 0) */
export function editWindowLeft(createdAt, now = Date.now()) {
  const at = Date.parse(createdAt);
  return Number.isFinite(at) ? Math.max(0, at + EDIT_WINDOW_MS - now) : 0;
}
