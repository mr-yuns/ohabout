// 폰 알림(푸시)을 눌렀을 때 갈 곳(순수 함수, 시험: test/push-route.test.mjs). 알림의 값은 bridge/push.js pushTarget 이 모양을 본 것이에요.
//   · 그 채널·다이렉트 메시지(스레드·글 위치까지).
//   · 단계 담당자 지목(stage_nominated): 그 채널을 열고 진행 단계 시트(담당자 수락·거절)를 띄워요(Mac 도 진행 단계를 엶).
//   · 서비스 봇 알림: 확인 기다림은 그 봇 화면의 그 확인 카드, 끝내지 못한 실행은 그 봇 화면(실행 기록), 멈춘 되풀이는 그 봇의 자동 실행 시트. 그 밖(봇을 뺌·바깥 요청)이나 어느 봇인지 모르면 방이 실려 왔으면 그 방, 없으면 홈으로.
//   · 새 기기 로그인 요청(device_request): 설정 탭의 그 요청(승인·거절 시트).
//   · 내 에이전트 알림(agent_done·agent_needs_you): 그 세션(에이전트 탭의 작업 화면). 승인을 기다리면 그 화면의 승인 칸이 바로 보여요.
export const SVC_PUSH_KINDS = ['svc_needs_owner', 'svc_bot_removed', 'svc_run_expired', 'svc_schedule_broken', 'svc_ext_ask'];
const TO_BOT = ['svc_needs_owner', 'svc_run_expired', 'svc_schedule_broken'];

/** → { to: 'room', roomId, threadId, focusId, stage? } · { to: 'solo', key, ai, mac } · { to: 'svcBot', botId, runId, mac, autos } · { to: 'device' } · { to: 'home' } · null */
export function pushRoute(t) {
  if (!t) return null;
  if (t.solo && !t.roomId) return { to: 'solo', key: t.solo, ai: t.ai || '', mac: t.mac || '' };
  if (t.botId && TO_BOT.includes(t.kind)) return { to: 'svcBot', botId: t.botId, runId: t.runId || 0, mac: t.mac || '', autos: t.kind === 'svc_schedule_broken' };
  if (t.roomId) return { to: 'room', roomId: t.roomId, threadId: t.threadId || null, focusId: t.messageId || null, ...(t.kind === 'stage_nominated' ? { stage: true } : {}) };
  if (t.kind === 'device_request') return { to: 'device' };
  return SVC_PUSH_KINDS.includes(t.kind) ? { to: 'home' } : null;
}
