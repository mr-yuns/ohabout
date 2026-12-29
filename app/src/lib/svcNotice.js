import { t } from '../../core/i18n/index.mjs';
// 서비스 봇 실행기 안내(svcBots:notice)를 알림 줄로 바꿔요(electron/serviceBots/runner.mjs 가 kind 를 붙여 보냄).
// security(남이 부른 실행 뒤 기억이 바뀜·진입 파일을 되돌림): 경고 톤 + [기억 탭 열기]. info(제안을 남김): [봇 홈 열기].
export function svcNoticeToast(n) {
  if (!n || typeof n.text !== 'string' || !n.text || !Number.isSafeInteger(n.botId)) return null;
  const security = n.kind === 'security';
  return {
    text: n.text,
    tone: security ? 'warning' : 'info',
    action: { svc: { botId: n.botId, tab: security ? 'memory' : 'home' }, label: t(security ? 'bots.notice.openMemory' : 'bots.notice.openHome') },
  };
}
