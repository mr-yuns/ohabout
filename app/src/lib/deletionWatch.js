// 계정 삭제를 요청한 뒤 결과를 모르는 채 로그인 화면에 있을 때(앱이 꺼졌거나 서버가 처리하는 중): 결과를 알 때까지 앱이 되풀이해 물어요. Mac·폰이 같이 써요.
// 물어보지 못하면(끊김) 화면은 그대로 두고 조금 더 있다가 다시 물어요.
export const DELETION_FIRST_MS = 5_000;
export const DELETION_SLOWEST_MS = 60_000;
const KNOWN = { server_removed: 'deletion_removed', processing: 'deletion_processing' };

/** check(): { state } 또는 null(닿지 않은 요청) · onResult('deletion_removed' | 'deletion_processing' | 'deletion_not_received'). 돌려주는 함수를 부르면 그만둬요. */
export function watchDeletion({ check, onResult }) {
  let on = true; let timer = null; let wait = DELETION_FIRST_MS;
  const next = () => {
    timer = setTimeout(async () => {
      let reason = '';
      try { reason = KNOWN[(await check())?.state] || 'deletion_not_received'; } catch { /* 아직 모름 */ }
      if (!on) return;
      if (reason) onResult(reason);
      if (reason && reason !== 'deletion_processing') return;
      wait = Math.min(wait * 2, DELETION_SLOWEST_MS);
      next();
    }, wait);
  };
  next();
  return () => { on = false; clearTimeout(timer); };
}
