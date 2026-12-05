// 폰 알림(푸시)을 눌렀을 때 갈 곳(순수 함수, 시험: test/push-route.test.mjs). 알림의 값은 bridge/push.js pushTarget 이 모양을 본 것이에요.
//   · 서비스 봇이 확인을 기다림(svc_needs_owner): 에이전트 탭 › [서비스 봇] 칸으로 가서 그 실행의 승인 시트를 열어요(승인 목록이 오면).
//   · 내 봇을 남이 뺌(svc_bot_removed)·요청이 만료됨(svc_run_expired): 그 봇 자세히(둔 곳·실행하지 못한 요청 [다시 보내기]).
//     봇 번호가 없는 옛 서버의 알림이면 [서비스 봇] 칸으로.
//   · 그 밖에는 그 채널·다이렉트 메시지(스레드·글 위치까지).
//   · 목록 밖 외부 요청·고리 한도 멈춤(svc_ext_ask, PR 8): 그 봇 자세히의 내 확인 필요(외부 요청 카드)로.
export const SVC_PUSH_KINDS = ['svc_needs_owner', 'svc_bot_removed', 'svc_run_expired', 'svc_ext_ask'];

/** → { to: 'svcAsk', botId, runId } · { to: 'svcBot', botId } · { to: 'svc' } · { to: 'room', roomId, threadId, focusId } · null */
export function pushRoute(t) {
  if (!t) return null;
  if (SVC_PUSH_KINDS.includes(t.kind)) {
    if (t.kind === 'svc_needs_owner') return { to: 'svcAsk', botId: t.botId || null, runId: t.runId || null };
    return t.botId ? { to: 'svcBot', botId: t.botId } : { to: 'svc' };
  }
  return t.roomId ? { to: 'room', roomId: t.roomId, threadId: t.threadId || null, focusId: t.messageId || null } : null;
}

/** 승인 목록에서 알림이 가리킨 실행을 찾고, 실행 번호가 없는 옛 알림만 봇 번호로 찾습니다. */
export function svcAskFor(list = [], { botId = null, runId = null } = {}) {
  return (list || []).find((approval) => {
    const svcBot = approval?.svcBot;
    if (!svcBot || (botId && svcBot.botId !== botId)) return false;
    return runId ? svcBot.runId === runId : !!botId;
  }) || null;
}
