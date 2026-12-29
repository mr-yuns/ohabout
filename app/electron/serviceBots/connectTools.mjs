// 서비스 봇 실행의 ohabout 연결 도구(서비스 봇 설계안 4.4·6.4, 9절 PR 8): 원본에 답하기(ohabout_reply).
// 에이전트는 어떤 연결 토큰도 보지 않아요. 실행기가 결과를 받은 뒤 이 파일로 서버에 보내고(POST /api/svc-bots/runs/:run/reply),
// 서버가 연결 비밀값으로 GitHub·GitLab·Jira·Slack 에 써요(server/src/svcConnect.js replyRun: 60줄·"ohabout에서 열기"·429 재시도).
//   언제 답하나(결정 27): 직접 부르기(call)는 늘, 이벤트 규칙은 트리거의 [원본에도 답 달기]를 켰을 때만.
//   나가기 전 검사: 비밀값 검사(post.screen, 이미 실행기가 함) + 경로·Mac 이름·사용자 이름·메일 주소(extGuard.outboundProblem). 걸리면 주인 확인.
// 공급자 PR(Gmail 초안·보내기, Calendar, Slack 다른 채널 글)은 여기에 도구를 더하고, 바깥 쓰기는 extGuard.FORCED_TOOLS 로 강제 승인해요.
import { outboundCodes, outboundLabel } from './extGuard.mjs';
import { koT } from '../../core/i18n/index.mjs';

/** 이 실행이 원본에 답해야 하나: 외부 출처이고, 부르기거나 [원본에도 답 달기]를 켠 이벤트 규칙 */
export function shouldReply(item, payload, trigger) {
  if (item?.kind !== 'ext' || !item.ext) return false;
  if (payload?.kind === 'event') return !!trigger?.replySource;
  return true;
}

/** 답 자체가 부른 사람의 글에 달리는 출처(GitHub 댓글·GitLab 토론 답글·Slack 스레드)는 "요청" 줄이 필요 없어요(4.4). Jira 댓글은 붙여요 */
export const THREADED_SOURCES = ['github', 'gitlab', 'slack'];
/** 원본 답에 붙이는 한 줄(부른 사람이 주인이 아니면 "△△님의 요청 · 봇 이름", 4.4) */
export function replyText(text, { botName = '', asker = '', ownerAsked = true, source = '' } = {}) {
  const t = String(text || '').trim();
  return ownerAsked || !asker || THREADED_SOURCES.includes(source) ? t : `${t}\n\n— ${asker}님의 요청 · ${botName}`; // hangul-ok: text posted to the service with the bot answer
}

/**
 * 원본에 답 보내기. → { state: 'sent'|'failed'|'held', reason?, repeated?(서버가 이미 보냈거나 보내는 중이라고 답함) }
 * @param {object} o
 * @param {(m:string,p:string,b?:any)=>Promise<any>} o.api
 * @param {number} o.runId
 * @param {string} o.text 비밀값 검사를 지난 결과 글
 * @param {{ paths?: string[], macName?: string, userName?: string }} o.guard 나가는 글 검사에 쓸 것
 * @param {(problems: string[]) => Promise<boolean>} o.confirm 걸렸을 때 주인에게 물음(허용이면 true). problems 는 걸린 것의 코드(extGuard.outboundCodes)
 * @param {object} [o.extra] 본문에 더할 칸(임대 토큰 leaseToken, 보안 리뷰 M1)
 * @param {boolean} [o.always] 걸린 것이 없어도 늘 주인에게 물음(남이 시작한 실행의 원본 답, 보안 리뷰 M3)
 */
export async function replyBack({ api, runId, text, guard = {}, confirm = async () => false, extra = {}, always = false }) {
  const body = String(text || '').trim();
  if (!body) return { state: 'failed', reason: 'empty' };
  const problems = outboundCodes(body, guard);
  // reason 은 실행 기록에 남는 글이라 한국어로, params.problems 는 걸린 것의 코드(받는 쪽이 자기 언어로 그림)
  if ((problems.length || always) && !(await confirm(problems))) return { state: 'held', reason: problems.map((c) => outboundLabel(c, koT)).join(', ') || '주인 확인', code: problems.length ? 'outboundProblems' : 'ownerCheck', params: problems.length ? { problems: problems.join(',') } : {} }; // hangul-ok: reason stored in the run record
  try {
    await api('POST', `/api/svc-bots/runs/${runId}/reply`, { body, ...extra });
    return { state: 'sent' };
  } catch (e) {
    if (e?.code === 'svc_reply_done') return { state: 'sent', repeated: true }; // 앞 시도가 이미 보냄(서버가 실행마다 한 번만 보내요)
    return { state: 'failed', reason: e?.code || 'send' };
  }
}
