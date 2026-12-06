// 로그아웃 확인(시험: test/finalMacFixes.test.mjs). 늘 한 번 묻고, 취소하면 아무것도 끝내지 않아요(false).
export const logoutAskText = (working) => (working
  ? '로그아웃할까요? 작업 공간이 일하는 중이에요. 로그아웃하면 멈춰요.'
  : '로그아웃할까요? 이 Mac에서 쓰던 글은 지워져요. 다시 로그인하면 메시지는 그대로 있어요.');

/** confirm({ message, approve, danger, keys }) → { ok }, end() → 세션 끝내기. 돌려주는 값: true(로그아웃함) | false(취소) */
export async function runLogout({ working, confirm, end }) {
  const answer = await confirm({ message: logoutAskText(working), approve: '로그아웃', danger: true, keys: true });
  if (!answer?.ok) return false;
  await end();
  return true;
}
