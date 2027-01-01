// 공식 서버인데 앱이 바로 로그인할 수 없는 서비스들(출처 → 다르게 할 것). 2026-12-31 공개 로그인 정보와 공식 문서로 확인했어요.
//   · Figma: 원격 서버는 승인한 앱만 받고(등록 요청에 403) 개인 토큰도 받지 않아요. Figma 앱이 이 Mac 에서 여는 서버로 이어요(로그인 없음).
//     https://developers.figma.com/docs/figma-mcp-server/local-server-installation/
//   · Slack: 앱 등록을 받지 않아요. 우리 회사용 Slack 앱에서 받은 사용자 토큰으로 이어요. https://docs.slack.dev/ai/slack-mcp-server/
//   · GitHub: 앱 등록을 받지 않아요. 개인 액세스 토큰으로 이어요.
export const SERVICES = {
  'https://mcp.figma.com': { local: 'http://127.0.0.1:3845/mcp', error: 'figmaApp' },
  'https://mcp.slack.com': { hint: 'slackHint' },
  'https://api.githubcopilot.com': { hint: 'githubHint' },
};
const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
export const serviceOf = (def, table = SERVICES) => (def?.url ? table[originOf(def.url)] : null) || null;
/** 실제로 이을 정의: 이 Mac 의 앱이 여는 서버가 있으면 그 주소로(원격에 보낼 헤더·토큰·머리글 명령은 넘기지 않음) */
export function reachable(def, table) {
  const s = serviceOf(def, table);
  return s?.local ? { ...def, type: 'http', url: s.local, headers: {}, token: '', helper: undefined, refused: s.error } : def;
}
