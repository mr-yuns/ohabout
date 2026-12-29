import { onBot, useSvcRead } from '../lib/svcRead.js';

// GitLab·Jira·Slack 연결 자료(서비스 봇 설계안 4.3). 서버는 server/src/connectors/gitlab.js 예요.
// 연결하는 창은 SvcConnect.jsx, 연결한 것의 화면은 SvcConnList.jsx, 내 연결은 ConnectedServices.jsx, 손으로 넣는 웹훅은 ServiceBotHook.jsx 예요.

/** 내 GitLab 연결(GET /api/svc-connect/gitlab) */
export function useGitlab(enabled) {
  return useSvcRead('gitlab', () => window.room.api('GET', '/api/svc-connect/gitlab'), { on: enabled });
}
/** 봇의 공급자 자료(GET /api/svc-bots/:id/<gitlab|jira|slack>): 내 연결·이 봇의 웹훅 상태(Slack 은 봇 앱과 채널)·손으로 만들기 안내 */
export function useProviderBot(provider, bot, on = true) {
  return useSvcRead(`${provider}:${bot.id}`, () => window.room.api('GET', `/api/svc-bots/${bot.id}/${provider}`), { on, watch: onBot(bot.id) });
}
