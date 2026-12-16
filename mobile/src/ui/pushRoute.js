// 폰 알림(푸시)을 눌렀을 때 갈 곳(순수 함수, 시험: test/push-route.test.mjs). 알림의 값은 bridge/push.js pushTarget 이 모양을 본 것이에요.
//   · 그 채널·다이렉트 메시지(스레드·글 위치까지).
//   · 서비스 봇 알림(svc_*): 폰에는 서비스 봇 화면이 없어요(결정 D2). 방이 실려 왔으면 그 방, 없으면 홈으로.
export const SVC_PUSH_KINDS = ['svc_needs_owner', 'svc_bot_removed', 'svc_run_expired', 'svc_ext_ask'];

/** → { to: 'room', roomId, threadId, focusId } · { to: 'home' } · null */
export function pushRoute(t) {
  if (!t) return null;
  if (t.roomId) return { to: 'room', roomId: t.roomId, threadId: t.threadId || null, focusId: t.messageId || null };
  return SVC_PUSH_KINDS.includes(t.kind) ? { to: 'home' } : null;
}
